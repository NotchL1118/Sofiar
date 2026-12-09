"""Paint the two sides of Sofia's pinnae into the existing head texture islands."""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter


def curve_distance(u, v, controls):
    # Catmull-Rom interpolation keeps the painted cartilage tangent-continuous.
    pts = np.asarray(controls)
    padded = np.pad(pts, ((1, 1), (0, 0)), mode='edge')
    best = np.full_like(u, np.inf)
    for i in range(len(pts)-1):
        a, b, c, d = padded[i:i+4]
        previous = b
        for t in np.arange(1, 9)/8:
            point = .5*((2*b)+(-a+c)*t+(2*a-5*b+4*c-d)*t*t+(-a+3*b-3*c+d)*t**3)
            dx, dy = point - previous
            vx, vy = u-previous[0], v-previous[1]
            f = np.clip((vx*dx+vy*dy)/(dx*dx+dy*dy), 0, 1)
            best = np.minimum(best, (vx-f*dx)**2+(vy-f*dy)**2)
            previous = point
    return np.sqrt(best)


def match_ear_seams(g, primitive, atlas):
    # The visible skin uses one chart for the face, two for the pinna, and a
    # different texture for the back of the head. At a UV cut, sample the same
    # physical edge on both sides, then fade the correction into the ear chart.
    h,w = atlas.shape[:2]
    edge_map = {}
    body = next(p for m in g.j['meshes'] for p in m['primitives']
                if 'Body_00_SKIN' in g.j['materials'][p['material']]['name'])
    body_tex = g.j['materials'][body['material']]['pbrMetallicRoughness']['baseColorTexture']['index']
    body_image = np.asarray(g.image(g.j['textures'][body_tex]['source']))
    for part, image in ((primitive,atlas),(body,body_image)):
        pos = g.read(part['attributes']['POSITION'])
        uv = g.read(part['attributes']['TEXCOORD_0'])
        # The map matches duplicated surface vertices on both charts to 0.01mm.
        xyz = np.round(pos*1.e5).astype(int)
        triangles=g.read(part['indices']).reshape(-1,3)
        for ids in triangles:
            centre=pos[ids].mean(0)
            if abs(centre[0]) < .055 or not 1.390<centre[1]<1.480 or not -.050<centre[2]<.012:
                continue
            u,v=uv[ids].mean(0)
            chart = 0 if part is body else (2 if v<.16 else 3 if v>.885 and abs(u-.5)>.24 else 1)
            for i in range(3):
                a,b,c = ids[[i,(i+1)%3,(i+2)%3]]
                ka,kb = tuple(xyz[a]),tuple(xyz[b])
                if ka>kb:
                    ka,kb = kb,ka
                    a,b = b,a
                if ka!=kb:
                    edge_map.setdefault((ka,kb),[]).append((chart,uv[[a,b,c]],image))

    accum=np.zeros((h,w,3))
    weight=np.zeros((h,w))
    strength=np.zeros_like(weight)
    def pixel_at(image,uv):
        iy,ix=np.round(uv[::-1] * image.shape[:2] - .5).astype(int)
        return image[iy%image.shape[0],ix%image.shape[1],:3].astype(float)
    for entries in edge_map.values():
        if len({item[0] for item in entries})<2:
            continue
        chart, ref, reference = min(entries,key=lambda item:item[0])
        for other, uv, _ in entries:
            if other < 2 or other == chart:
                continue
            count = max(3,int(np.linalg.norm((uv[1]-uv[0])*[w,h])/2))
            for f in np.linspace(0,1,count):
                point = uv[0]*(1-f)+uv[1]*f
                source = ref[0]*(1-f)+ref[1]*f
                inward = ref[2]-source
                # Stay on the reference island even where the importer's gutter
                # contains a sharply different color or the neighboring ear UV.
                source = source + inward * min(.15,.0016/max(np.linalg.norm(inward),1.e-8))
                color = pixel_at(reference,source)
                if chart == 0:
                    color -= [4,2,0]  # The face's final skin grade adds this tint.
                delta = color - pixel_at(atlas,point+.025*(uv[2]-point))
                x,y = point*[w,h]-.5
                radius = 14 if chart<=1 else 8
                x0,x1=max(0,int(x)-2*radius),min(w,int(x)+2*radius+1)
                y0,y1=max(0,int(y)-2*radius),min(h,int(y)+2*radius+1)
                yy,xx=np.mgrid[y0:y1,x0:x1]
                d2=((xx-x)**2+(yy-y)**2)/radius**2
                kernel=np.exp(-1.8*d2)
                sl=np.s_[y0:y1,x0:x1]
                accum[sl] += kernel[:,:,None]*delta
                weight[sl] += kernel
                strength[sl] = np.maximum(strength[sl],np.exp(-d2))
    rgb = atlas[:,:,:3].astype(float) + accum/np.maximum(weight[:,:,None],1.e-8)*strength[:,:,None]
    atlas[:,:,:3] = np.clip(np.round(rgb),0,255).astype('uint8')


def paint_ears(g, primitive):
    material = g.j['materials'][primitive['material']]
    texture = material['pbrMetallicRoughness']['baseColorTexture']['index']
    image_id = g.j['textures'][texture]['source']
    atlas = np.array(g.image(image_id))
    h, w = atlas.shape[:2]
    uv = g.read(primitive['attributes']['TEXCOORD_0'])
    p = g.read(primitive['attributes']['POSITION'])
    triangles = g.read(primitive['indices']).reshape(-1,3)
    # The front and rear pinna occupy separate corners of the face atlas, with
    # forehead and cheek UVs passing very close to both. Rasterize the actual
    # triangle islands and dilate the color into their tiny filtering gutters.
    ear = (np.abs(p[:,0])>.058) & (p[:,2]<.006) & (p[:,1]>1.397) & (p[:,1]<1.476)
    normals = None
    if 'normalTexture' in material:
        normal_id = g.j['textures'][material['normalTexture']['index']]['source']
        normals = g.image(normal_id)
    for front in (True, False):
        valid = ear & ((uv[:,1] < .16) if front else (uv[:,1] > .885))
        mask = Image.new('L',(w,h))
        draw = ImageDraw.Draw(mask)
        for ids in triangles[valid[triangles].all(axis=1)]:
            draw.polygon([tuple(x) for x in uv[ids]*[w,h]],fill=255)
        mask = mask.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.GaussianBlur(.8))
        if normals is not None:
            normals.paste((128,128,255,255), (0,0,*normals.size), mask.resize(normals.size))
        for side in (0,1):
            y0,y1 = (0,int(.17*h)) if front else (int(.88*h),h)
            x0,x1 = (0,w//4) if side == 0 else (w-w//4,w)
            gy,gx = np.mgrid[y0:y1,x0:x1]
            u,v = .5+abs((gx+.5)/w-.5), (gy+.5)/h
            weight=np.asarray(mask)[y0:y1,x0:x1,None]/255
            def fade(a,b,value):
                t=np.clip((value-a)/(b-a),0,1)
                return t*t*(3-2*t)
            old = atlas[y0:y1,x0:x1,:3].astype(float)
            if front:
                # The root/lobule is at the left of this UV chart, and the
                # superior helix is at the right. The ear canal opens forward.
                base = np.empty_like(old)
                root = 1 - fade(.785,.884,u)*fade(.010,.069,v)
                base[:] = [246,214,197] - root[:,:,None]*[5,16,18]
                concha = np.exp(-((u-.907)/.031)**2-((v-.075)/.022)**2)
                canal = np.exp(-((u-.907)/.009)**2-((v-.061)/.008)**2)
                fossa = np.exp(-((u-.952)/.018)**2-((v-.078)/.018)**2)
                base -= concha[:,:,None]*[21,44,38] + canal[:,:,None]*[19,27,23] + fossa[:,:,None]*[9,18,16]
                helix = [(.932,.040),(.951,.043),(.970,.050),(.979,.065),(.973,.085),
                         (.955,.104),(.930,.117),(.905,.124),(.883,.124),(.866,.113)]
                antihelix = [(.866,.091),(.881,.099),(.899,.099),(.918,.093),
                             (.936,.086),(.951,.091)]
                crus = [(.923,.091),(.935,.079),(.944,.064),(.951,.062)]
                tragus = [(.886,.048),(.895,.052),(.899,.062),(.895,.069)]
                for path, groove, ridge in [(helix,.0042,.0041),(antihelix,.0037,.0041),
                                             (crus,.0026,.0033),(tragus,.0035,.0036)]:
                    d=curve_distance(u,v,path)
                    highlight=curve_distance(u+.0018,v-.0030,path)
                    base -= np.exp(-(d/groove)**2)[:,:,None]*[11,23,21]
                    base += np.exp(-(highlight/ridge)**2)[:,:,None]*[7,12,11]
            else:
                # A soft postauricular sulcus on the reverse side. The inherited
                # orange ear-back shadow was visible through the lateral contour.
                warmth = np.clip((.982-v)/.089,0,1)
                base = np.array([245,211,193]) - warmth[:,:,None]*[5,10,9]
            atlas[y0:y1,x0:x1,:3] = np.clip(old+(base-old)*weight,0,255).round().astype('uint8')
    match_ear_seams(g,primitive,atlas)
    g.set_image(image_id,Image.fromarray(atlas))
    if normals is not None:
        g.set_image(normal_id,normals)
