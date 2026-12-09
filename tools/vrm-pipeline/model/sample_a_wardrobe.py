"""Fit Sofia's original crewneck and denim skirt pattern to AvatarSample_A."""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from wardrobe import sweater, skirt, socks


def legs_and_socks(g, body):
    skin = next(p for p in body['primitives'] if 'Body_00_SKIN' in g.j['materials'][p['material']]['name'])
    triangles = g.read(skin['indices']).reshape(-1,3)
    p = g.read(skin['attributes']['POSITION'])
    below_skirt = p[triangles,:,][...,1].mean(axis=1)<.735
    # Reuse the original A leg positions, weights and normals. Only the exposed
    # calf's textile/skin colour changes from tights to a bare knee and sock.
    calf = dict(skin,attributes=dict(skin['attributes']))
    calf['indices'] = g.accessor(triangles[below_skirt],'SCALAR',5123)
    skin['indices'] = g.accessor(triangles[~below_skirt],'SCALAR',5123)
    v,u=np.mgrid[:768,:320]
    height=.75*(1-v/767)
    angle=u/320
    cotton=np.array([234.,227.,204.])
    complexion=np.array([251.,215.,184.])
    rib=.65*np.cos(2*np.pi*angle*47)+.30*np.cos(height*2100)
    warmth=np.exp(-((height-.49)/.048)**2)*(.5+.5*np.cos(2*np.pi*(angle-.5)))**2
    tone=np.clip((height-.180)/.002,0,1)
    rgb=cotton[None,None,:]+rib[:,:,None]+tone[:,:,None]*(complexion-cotton-rib[:,:,None])
    rgb+=warmth[:,:,None]*np.array([0,-5.,-7.])+np.cos(2*np.pi*(angle-.50))[:,:,None]*1.3
    tex=g.texture('Sofia • Sample A lower leg and ivory socks',Image.fromarray(np.rint(np.clip(rgb,0,255)).astype('uint8')))
    calf['material']=g.material('Sofia • bare calves and cotton socks',[1,1,1],[.94,.85,.77],tex,.00030)
    uv=np.stack((.5+np.arctan2(p[:,0]-np.sign(p[:,0])*.044,p[:,2]+.006)/(2*np.pi),1-p[:,1]/.75),axis=1)
    calf['attributes']['TEXCOORD_0']=g.accessor(uv,'VEC2')
    body['primitives'].append(calf)
    socks(g)


def conceal_underlayers(g, body):
    """Mask A's camisole under the closed garment; retain the original skin geometry."""
    prim=next(p for p in body['primitives'] if 'Body_00_SKIN' in g.j['materials'][p['material']]['name'])
    mat=g.j['materials'][prim['material']]
    tex=mat['pbrMetallicRoughness']['baseColorTexture']['index']
    image_id=g.j['textures'][tex]['source']
    image=g.image(image_id)
    tris=g.read(prim['indices']).reshape(-1,3)
    positions=g.read(prim['attributes']['POSITION'])
    uv=g.read(prim['attributes']['TEXCOORD_0'])
    x,y,z=positions[tris].mean(axis=1).T
    collar=(y>1.263)&((x/.053)**2+((z+.005)/.054)**2<1.16)
    covered=(y>.875)&(y<1.309)&(abs(x)<.534)&~collar
    mask=Image.new('L',image.size)
    draw=ImageDraw.Draw(mask)
    for tri in tris[covered]:
        draw.polygon([tuple(v) for v in uv[tri]*np.array(image.size)],fill=255)
    hidden=np.asarray(mask.filter(ImageFilter.MaxFilter(3)))
    pixels=np.array(image)
    pixels[:,:,3][hidden>0]=0
    g.set_image(image_id,Image.fromarray(pixels))


def dress_sample_a(g):
    body = next(m for m in g.j['meshes'] if m['name'].startswith('Body'))
    removed = {'F00_006_01_Tops_01_CLOTH', 'F00_008_01_Bottoms_01_CLOTH'}
    original = {g.j['materials'][p['material']]['name'] for p in body['primitives']}
    if not removed.issubset(original):
        raise ValueError('Expected the cardigan and shorts on AvatarSample_A.')
    body['primitives'] = [p for p in body['primitives'] if g.j['materials'][p['material']]['name'] not in removed]
    # Keep A's own tights and buckled shoes beneath the new hem.
    conceal_underlayers(g,body)
    first = len(g.j['meshes'])
    sweater(g)
    skirt(g)
    bones = g.matrices()
    def bone(name):
        return bones[g.bones[name]][:3,3]
    reference_y = [.1029,.5176,.8698,.9097,.9626,1.0766,1.2007,1.3153,1.3876]
    target_y = [bone(name)[1] for name in ['leftFoot','leftLowerLeg','leftUpperLeg','hips','spine','chest','upperChest','neck','head']]
    ref_x = [0,.065,.14,.22,.3274,.541,.72]
    target_x = [0,.059,.126,.209,bone('leftLowerArm')[0],bone('leftHand')[0],.748]
    def fit(points):
        x,y,z = points.T
        # The skirt and body ease have their own width. Sleeve stations track
        # the sample's narrower shoulder span and slightly longer forearms.
        arm=np.clip((y-1.12)/.1,0,1)
        sleeve=np.sign(x)*np.interp(abs(x),ref_x,target_x)
        xx=(1-arm)*x*.91+arm*sleeve
        yy=np.interp(y,reference_y,target_y)
        cuff=np.clip((abs(x)-.15)/.32,0,1)*arm
        zz=z*(.93+.04*cuff)+.0015*cuff
        return np.stack((xx,yy,zz),axis=-1)
    transformed={}
    for mesh in g.j['meshes'][first:]:
        for primitive in mesh['primitives']:
            # Body and sleeve share an original position/normal buffer and the
            # pattern generator's attribute dictionary. Fit that buffer once.
            a=dict(primitive['attributes'])
            primitive['attributes']=a
            key=(a['POSITION'],a['NORMAL'])
            if key not in transformed:
                p=g.read(key[0]); n=g.read(key[1]); target=fit(p)
                # Inverse-transpose of the pattern's local fit preserves the
                # smooth normals across sewn UV seams and the folded cuff.
                delta=.00005
                jac=np.stack([(fit(p+direction*delta)-fit(p-direction*delta))/(2*delta) for direction in np.eye(3)],axis=-1)
                norm=np.linalg.solve(jac.transpose(0,2,1),n[:,:,None])[:,:,0]
                norm/=np.maximum(np.linalg.norm(norm,axis=1,keepdims=True),1e-8)
                transformed[key]=(g.accessor(target,'VEC3',bounds=True),g.accessor(norm,'VEC3'))
            a['POSITION'],a['NORMAL']=transformed[key]
    legs_and_socks(g,body)
