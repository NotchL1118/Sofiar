"""Rest mouth, smile and independently tintable cheek layer for the Sofia rig."""
from copy import deepcopy
import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps


def cheek_layer(g, mesh, original):
    p = g.read(original['attributes']['POSITION'])
    normals = g.read(original['attributes']['NORMAL'])
    uv = g.read(original['attributes']['TEXCOORD_0'])
    tris = g.read(original['indices']).reshape(-1, 3)
    size = 1024
    alpha = np.zeros((size, size), 'uint8')
    for tri in tris:
        pts = p[tri]
        if pts[:, 1].max() < 1.405 or pts[:, 1].min() > 1.439 or pts[:, 2].max() < .04:
            continue
        corners = uv[tri]*size-.5
        xmin, ymin = np.maximum(np.floor(corners.min(0)).astype(int), 0)
        xmax, ymax = np.minimum(np.ceil(corners.max(0)).astype(int), size-1)
        if xmax < xmin or ymax < ymin:
            continue
        gx, gy = np.meshgrid(np.arange(xmin, xmax+1), np.arange(ymin, ymax+1))
        v1, v2 = corners[1]-corners[0], corners[2]-corners[0]
        det = v1[0]*v2[1]-v1[1]*v2[0]
        if abs(det) < 1e-7:
            continue
        dx, dy = gx-corners[0, 0], gy-corners[0, 1]
        b = (dx*v2[1]-dy*v2[0])/det
        c = (v1[0]*dy-v1[1]*dx)/det
        a = 1-b-c
        inside = (a >= -.002) & (b >= -.002) & (c >= -.002)
        xyz = a[:, :, None]*pts[0]+b[:, :, None]*pts[1]+c[:, :, None]*pts[2]
        x = np.abs(xyz[:, :, 0])
        y = xyz[:, :, 1]
        dawn = np.exp(-((x-.061)/.021)**2-((y-1.421)/.0086)**2)
        strokes = 0
        for off in [-.010, -.004, .002, .008]:
            v = y-1.420-(x-.06)*.17
            u = x-.060-off-.42*v
            strokes += np.exp(-(u/.00080)**2-(v/.0036)**4)
        opacity = np.clip((.50*dawn+.62*strokes)*255, 0, 255).astype('uint8')
        region = alpha[ymin:ymax+1, xmin:xmax+1]
        region[inside] = np.maximum(region[inside], opacity[inside])
    rgba = np.zeros((size, size, 4), 'uint8')
    rgba[:, :, :3] = [239, 130, 108]
    rgba[:, :, 3] = alpha
    tex = g.texture('Sofia • warm blush strokes', Image.fromarray(rgba))
    mat_id = g.material('Sofia • independent cheek flush', [1, 1, 1], [.9, .83, .80], tex, 0)
    mat = g.j['materials'][mat_id]
    mat['alphaMode'] = 'BLEND'
    mat['doubleSided'] = False
    mat['pbrMetallicRoughness']['baseColorFactor'][3] = .15
    mat['extensions']['VRMC_materials_mtoon']['renderQueueOffsetNumber'] = 1
    overlay = deepcopy(original)
    overlay['attributes']['POSITION'] = g.accessor(p+normals*.00034, 'VEC3', bounds=True)
    overlay['material'] = mat_id
    # Keep only cheek triangles so even a transparent fragment cannot reach the silhouette.
    keep = [tri for tri in tris if p[tri, 1].max() > 1.404 and p[tri, 1].min() <
            1.439 and p[tri, 2].max() > .042]
    overlay['indices'] = g.accessor(keep, 'SCALAR', 5123)
    mesh['primitives'].append(overlay)
    return mat_id


def oral_palette(g, material):
    # The source atlas contains real upper/lower dental arches, tongue, and the
    # inner mouth in separate islands. Give each surface its own painted value.
    tex = material['pbrMetallicRoughness']['baseColorTexture']['index']
    image_id = g.j['textures'][tex]['source']
    pixel = np.array(g.image(image_id))
    rows, cols = pixel.shape[:2]
    y, x = np.mgrid[:rows, :cols]
    u, v = (x + .5) / cols, (y + .5) / rows
    source_red = pixel[:, :, 0].astype(float)
    rgb = pixel[:, :, :3].astype(float)
    teeth = (u < .50) & (v < .50)
    tongue = (u >= .50) & (v < .50)
    cavity = v >= .50
    # On the upper tongue the long U axis runs from the throat to the tip.
    # Curve its color boundary back at the centre to suggest the rounded tip.
    lateral = np.clip(np.abs(v - .341) / .145, 0, 1)
    t = np.clip((u - .628 - .045 * lateral**2) / .117, 0, 1)
    t = t*t*(3 - 2*t)
    rgb[tongue] = np.array([165, 97, 84]) + t[tongue, None] * [79, 84, 78]
    t = np.clip((source_red - 78) / 75, 0, 1)
    rgb[cavity] = (np.array([93, 53, 48]) + t[cavity, None] * [50, 28, 27])
    tooth_light = np.clip((source_red - 184) / 70, 0, 1)
    rgb[teeth] = (np.array([222, 196, 177]) + tooth_light[teeth, None] * [30, 42, 45])
    pixel[:, :, :3] = rgb.round().clip(0, 255).astype('uint8')
    g.set_image(image_id, Image.fromarray(pixel))
    material.pop('normalTexture', None)
    material['extensions']['VRMC_materials_mtoon']['shadeColorFactor'] = [.93, .87, .83]


def oral_surfaces(g, primitive):
    attr = primitive['attributes']
    base = g.read(attr['POSITION'])
    uv = g.read(attr['TEXCOORD_0'])
    tongue = (uv[:, 0] > .50) & (uv[:, 1] < .50)
    upper = (uv[:, 0] < .50) & (uv[:, 1] < .25)
    lower = (uv[:, 0] < .50) & (uv[:, 1] > .25) & (uv[:, 1] < .50)
    front_lower = lower & (base[:, 2] > np.quantile(base[lower, 2], .72))
    roll = np.clip((base[:, 2] - .053) / .032, 0, 1)
    central = np.exp(-(base[:, 0] / .021) ** 4)
    def offset(pose):
        opening = np.clip((base[front_lower, 1] - pose[front_lower, 1]).mean() / .016, 0, 1)
        result = np.zeros_like(pose)
        # The tongue follows the lower lip. A small rise as the jaw opens lets
        # the tip read in a smile while staying behind the teeth at rest.
        result[tongue, 1] = (.0005 + .0055 * opening) * roll[tongue] * central[tongue]
        result[tongue, 2] = (.0005 + .004 * opening) * roll[tongue]
        result[upper, 1] = -(.00035 + .0028 * opening) * central[upper]
        result[lower, 1] = -(.00015 + .0022 * opening) * central[lower]
        return result
    rest_offset = offset(base)
    attr['POSITION'] = g.accessor(base + rest_offset, 'VEC3', bounds=True)
    for target in primitive.get('targets', []):
        if 'POSITION' in target:
            original = g.read(target['POSITION'])
            difference = offset(base + original) - rest_offset
            if np.max(np.abs(difference)) > 1e-8:
                target['POSITION'] = g.accessor(original + difference, 'VEC3', bounds=True)


def paint_skin(g, material):
    texture = material['pbrMetallicRoughness']['baseColorTexture']['index']
    image_id = g.j['textures'][texture]['source']
    pixels = np.array(g.image(image_id))
    rgb = pixels[:, :, :3].astype(float)
    h, w = pixels.shape[:2]
    y, x = np.mgrid[:h, :w]
    u, v = (x + .5) / w, (y + .5) / h

    # Repaint the rest lip over the old saturated orange line and white gloss.
    patch = np.exp(-((u - .5) / .064) ** 8 - ((v - .757) / .019) ** 8)[:, :, None]
    local_skin = .5 * (rgb[int(.732 * h)] + rgb[int(.785 * h)])
    # Reuse the authored lip boundary so that the pigment follows the physical
    # rim even as the lip rolls inwards during speech. Drop the old white gloss.
    pigment = np.clip((local_skin[None, :, 1] - rgb[:, :, 1]) / 109, 0, 1)
    rgb = rgb * (1 - patch) + local_skin[None, :, :] * patch
    lip_edge = np.exp(-((v - .756) / .0037) ** 2)
    seam = .76 * patch * (pigment ** 1.35 * lip_edge)[:, :, None]
    rgb += seam * (np.array([137, 75, 67]) - rgb)
    lower = np.exp(-((u - .5) / .034) ** 4 - ((v - .762) / .0048) ** 2)
    rgb -= lower[:, :, None] * [2, 14, 13]

    # The donor paints a vertical black mark across the nose tip. Reconstruct
    # that patch from the skin on either side before painting the alar folds.
    blend = np.clip((u - .46) / .08, 0, 1)[:, :, None]
    skin = (1 - blend) * rgb[:, int(.46*w):int(.46*w)+1] + blend * rgb[:, int(.54*w):int(.54*w)+1]
    mask = np.exp(-((u-.5)/.038)**6 - ((v-.661)/.047)**6)[:, :, None]
    rgb += mask * (skin - rgb)
    distance = np.abs(u-.5)
    bridge = np.exp(-((distance-.015)/.010)**2 - ((v-.65)/.026)**2)
    underside = np.exp(-((u-.5)/.021)**4 - ((v-.683)/.007)**2)
    nostril = np.exp(-((distance-.014)/.0052)**2 - ((v-.683+.24*(distance-.014))/.0032)**2)
    tip = np.exp(-((u-.502)/.0085)**2 - ((v-.666)/.0068)**2)
    rgb -= bridge[:, :, None]*[2, 7, 8] + underside[:, :, None]*[5, 13, 14]
    rgb -= nostril[:, :, None]*[24, 37, 34]
    rgb += tip[:, :, None]*[8, 10, 8]

    # Soften the baked creases above the two upper lids. The animated brow and
    # lash meshes provide the moving lines when Sofia looks up or smiles.
    brow = np.exp(-((distance-.110)/.040)**4 - ((v-.481+(.110-distance)*.32)/.015)**2)[:, :, None]
    clear_skin = rgb[int(.44*h):int(.44*h)+1]
    rgb += .66 * brow * (clear_skin-rgb)
    # Keep the exposed skin warm beside the amber eyes and indigo fringe.
    rgb += [4, 2, 0]
    if 'normalTexture' in material:
        material['normalTexture']['scale'] = .45
    pixels[:, :, :3] = rgb.round().clip(0, 255).astype('uint8')
    g.set_image(image_id, Image.fromarray(pixels))
    toon = material['extensions']['VRMC_materials_mtoon']
    toon.update(outlineWidthFactor=.00048, outlineColorFactor=[.15, .071, .047], outlineLightingMixFactor=.26)


def soften_ear_outlines(g):
    # Face and Body meet in front of the ear. The inverted hull on their shared
    # boundary can show through the cheek when the camera turns or Sofia smiles.
    # Mask the outline in the UVs of that patch while keeping the jaw and hands.
    materials = g.j['materials']
    for mesh in g.j['meshes']:
        for prim in mesh['primitives']:
            material = materials[prim['material']]
            if not any(key in material['name'] for key in ('Face_00_SKIN', 'Body_00_SKIN')):
                continue
            toon = material['extensions']['VRMC_materials_mtoon']
            texture = toon.get('outlineWidthMultiplyTexture')
            size = (256, 256)
            if texture:
                source = g.j['textures'][texture['index']]['source']
                width = g.image(source).convert('RGB').resize(size, Image.Resampling.BILINEAR)
            else:
                width = Image.new('RGB', size, 'white')
            attr = prim['attributes']
            vertices = g.read(attr['POSITION'])
            uvs = g.read(attr['TEXCOORD_0'])
            tris = g.read(prim['indices']).reshape(-1, 3)
            x, y, z = vertices.T
            side = (np.abs(x) > .049) & (y > 1.372) & (y < 1.501) & (z > -.070) & (z < .087)
            mask = Image.new('L', size)
            draw = ImageDraw.Draw(mask)
            for tri in tris[side[tris].any(axis=1)]:
                draw.polygon([tuple(pt) for pt in uvs[tri] * size], fill=255)
            mask = mask.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(.7))
            width = ImageChops.multiply(width, ImageOps.invert(mask).convert('RGB'))
            tex = g.texture(material['name'] + ' • ear outline mask', width)
            toon['outlineWidthMultiplyTexture'] = {'index': tex}


def face(g):
    j = g.j
    mi = next(i for i, m in enumerate(j['meshes']) if 'face' in m['name'].lower())
    node = next(i for i, n in enumerate(j['nodes']) if n.get('mesh') == mi)
    mesh = j['meshes'][mi]
    mouth = next(p for p in mesh['primitives'] if 'FaceMouth' in j['materials'][p['material']]['name'])
    oral_surfaces(g, mouth)
    # Relax the rest mouth into a gentle closed smile. Full-strength emotion and
    # viseme targets still arrive at their original authored shapes.
    names = mesh['extras']['targetNames']
    for p in mesh['primitives']:
        targets = p['targets']
        base = g.read(p['attributes']['POSITION'])
        x, y, z = base.T
        # A slight curve where the lips meet makes the resting mouth readable.
        # Move the two rims together and feather the adjustment into the cheeks.
        corners = np.exp(-((np.abs(x+.0003)-.014)/.009)**2 - ((y-1.3875)/.008)**2)
        corners *= np.clip((z-.067)/.018, 0, 1)
        soft = np.zeros_like(base)
        soft[:, 0] = .0029 * np.tanh((x+.0003)/.009) * corners
        soft[:, 1] = .0019 * corners
        for suffix, amount in [('MTH_Fun', .10), ('MTH_Up', .065)]:
            key = next(i for i, n in enumerate(names) if n.endswith(suffix))
            if 'POSITION' in targets[key]:
                soft += amount*g.read(targets[key]['POSITION'])
        if np.max(np.abs(soft)) < 1.e-7:
            continue
        p['attributes']['POSITION'] = g.accessor(base+soft, 'VEC3', bounds=True)
        for name, target in zip(names, targets):
            if ('_MTH_' in name or '_ALL_' in name) and 'POSITION' in target:
                target['POSITION'] = g.accessor(g.read(target['POSITION'])-soft, 'VEC3', bounds=True)
    expressions = g.vrm['expressions']
    targets = mesh['extras']['targetNames']

    def binds(controls):
        return [{'node': node, 'index': next(i for i, n in enumerate(targets) if n.endswith(name)), 'weight': w} for name, w in controls]

    def expression(weights):
        return {'isBinary': False, 'overrideBlink': 'none', 'overrideMouth': 'none', 'overrideLookAt': 'none', 'morphTargetBinds': binds(weights)}
    expressions['preset']['neutral'] = expression([('MTH_Up', .11)])
    expressions['preset']['happy'] = expression([
        ('MTH_Joy', .48), ('MTH_Fun', .66), ('MTH_A', .05),
        ('EYE_Joy', .20), ('BRW_Fun', .18),
    ])
    custom = expressions.setdefault('custom', {})
    custom.update(shy=expression([('BRW_Sorrow', .35), ('EYE_Natural', .40), ('MTH_Up', .26)]),
                  sleepy=expression([('EYE_Close', .62), ('BRW_Sorrow', .12), ('MTH_Neutral', .17)]),
                  smug=expression([('EYE_Joy_R', .40), ('BRW_Fun', .35), ('MTH_Up', .60)]))
    for m in j['materials']:
        if 'FaceMouth' in m['name']:
            oral_palette(g, m)
        if 'Face_00_SKIN' in m['name']:
            paint_skin(g, m)
    orig = next(p for p in mesh['primitives'] if 'Face_00_SKIN' in j['materials'][p['material']]['name'])
    material = cheek_layer(g, mesh, orig)
    custom['blush'] = {'isBinary': False, 'overrideBlink': 'none', 'overrideLookAt': 'none', 'overrideMouth': 'none',
                       'materialColorBinds': [{'material': material, 'type': 'color', 'targetValue': [1, 1, 1, 1]}]}


def skin_and_shoes(g):
    j = g.j
    m = next(m for m in j['meshes'] if m['name'].startswith('Body'))
    m['primitives'] = [p for p in m['primitives'] if not any(x in j['materials'][p['material']]['name']
                                                             for x in ['Tops_', 'AccessoryNeck', 'Bottoms_'])]
    body = next(p for p in m['primitives'] if 'Body_00_SKIN' in j['materials'][p['material']]['name'])
    p = g.read(body['attributes']['POSITION'])
    tr = g.read(body['indices']).reshape(-1, 3)
    center = p[tr].mean(axis=1)
    exposed = (center[:, 1] > 1.306) | (np.abs(center[:, 0]) > .516) | (center[:, 1] < .89)
    calf = (center[:, 1] < .68)
    body['indices'] = g.accessor(tr[exposed & ~calf], 'SCALAR', 5123)
    # The source uniform includes painted stockings. The replacement uses a neutral skin
    # gradient below the skirt, with footless ribbing from the shoe opening to the ankle.
    h, w = 768, 320
    y, x = np.mgrid[:h, :w]
    world_y = .69*(1-y/(h-1))
    rgba = np.zeros((h, w, 3), 'uint8')
    sock = world_y < .185
    glow = 7*np.exp(-((world_y-.46)/.12)**2)+2*np.cos(2*np.pi*x/w)
    for k, (a, b) in enumerate(zip((237, 198, 171), (237, 224, 200))):
        rgba[:, :, k] = np.clip(np.where(sock, b+1.8*np.cos(2*np.pi*x/w*40) +
                                         3*np.exp(-((world_y-.181)/.002)**2)-6*np.exp(-((world_y-.170)/.0017)**2), a+glow), 0, 255)
    tex = g.texture('Sofia • ankle socks and knees', Image.fromarray(rgba), True)
    legs = deepcopy(body)
    legs['material'] = g.material('Sofia • skin and cream socks', [1, 1, 1], [.87, .76, .71], tex, .00038)
    legs['indices'] = g.accessor(tr[calf], 'SCALAR', 5123)
    # Cylindrical coordinates keep the sock band level as the calf bends.
    coords = np.stack((.5+np.arctan2(p[:, 0]-np.sign(p[:, 0])*.052,
                      p[:, 2]+.004)/(2*np.pi), 1-p[:, 1]/.69), axis=-1)
    legs['attributes']['TEXCOORD_0'] = g.accessor(coords, 'VEC2')
    m['primitives'].append(legs)
    shoe = next(mat for mat in j['materials'] if 'Shoes_' in mat['name'])
    tid = shoe['pbrMetallicRoughness']['baseColorTexture']['index']
    im_id = j['textures'][tid]['source']
    im = np.array(g.image(im_id))
    light = im[:, :, :3].mean(axis=2)
    for k, (base, slope) in enumerate([(65, 1.40), (44, 1.13), (37, .98)]):
        im[:, :, k] = np.clip(base+slope*light, 0, 255)
    g.set_image(im_id, Image.fromarray(im))
