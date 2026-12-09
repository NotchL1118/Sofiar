"""Amber irises, tapered lashes and lids painted for Sofia's existing eye UVs."""
import numpy as np
from PIL import Image, ImageDraw, ImageOps


def smooth(a, b, v):
    t = np.clip((v-a)/(b-a), 0., 1.)
    return t*t*(3-2*t)


def amber_iris(source):
    src = np.array(source)
    h, w = src.shape[:2]
    yy, xx = np.mgrid[:h, :w//2]
    for eye in range(2):
        patch = src[:, eye*w//2:(eye+1)*w//2]
        rows, cols = np.nonzero(patch[:, :, 3] > 127)
        x = (xx - .5*(cols.min()+cols.max())) / (.5 * np.ptp(cols))
        y = (yy - .5*(rows.min()+rows.max())) / (.5 * np.ptp(rows))
        r = np.hypot(x, y)
        phi = np.arctan2(y, x)
        # The donor atlas maps both eyes left-to-right, so the key light belongs
        # at the same x offset in both irises. The glint travels with the eye.
        pigment = smooth(-.64, .87, y)[:, :, None]
        upper, lower = np.array([73, 49, 38]), np.array([222, 162, 114])
        rgb = upper + pigment*(lower-upper)
        lower_half = smooth(-.30, .72, y) * (1-smooth(.86, 1., r))
        ochre = np.exp(-((r-.74)/.26)**2) * lower_half
        facets = np.sin(6*phi+.37) + .44*np.sin(11*phi-.8) + .22*np.sin(23*phi+.4)
        rgb += (ochre*(14 + 6*facets))[:, :, None] * np.array([1., .72, .38])
        # Short amber brush marks sit below the pupil, unevenly spaced just
        # inside the edge. Their softness also survives a small overlay viewport.
        strokes = np.zeros_like(x)
        for xx0, yy0, slope, brightness in [(-.46, .48, -.47, 21.), (-.22, .69, -.24, 13.),
                                              (.16, .72, .24, 16.), (.55, .40, .48, 24.)]:
            d = (x-xx0) - slope*(y-yy0)
            strokes += brightness*np.exp(-(d/.063)**2-((y-yy0)/.16)**2)
        rgb += strokes[:, :, None]*np.array([1., .75, .45])
        side_light = np.exp(-((x+.56)/.20)**2-((y+.30)/.27)**2)[:, :, None]
        rgb += .73*side_light*(np.array([169, 129, 92])-rgb)
        rim = smooth(.87, 1.01, r)[:, :, None]
        rgb += rim*(np.array([76, 52, 43]) - rgb)
        # A softly oval pupil inside a round iris keeps the resting gaze warm.
        pupil = np.hypot(x/.41, (y+.13)/.47)
        pigment = (1 - smooth(.88, 1.12, pupil))[:, :, None]
        rgb += pigment*(np.array([52, 36, 31]) - rgb)
        # One warm, almost round catchlight and its soft amber edge.
        glint = np.hypot((x-.143)/.151, (y+.49)/.148)
        halo = (1-smooth(.94, 1.20, glint))[:, :, None]
        rgb += halo*(np.array([191, 155, 124])-rgb)
        catchlight = (1-smooth(.89, 1.02, glint))[:, :, None]
        rgb += catchlight*(np.array([252, 247, 237])-rgb)
        patch[:, :, :3] = np.clip(rgb, 0, 255).astype('uint8')
        # Scale the colored iris and its alpha together, about its optical centre.
        # The original skinned corneal surface still rotates with the eye bones.
        cx, cy = .5*(cols.min()+cols.max()), .5*(rows.min()+rows.max())
        scale = .90
        image = Image.fromarray(patch).transform((w//2, h), Image.Transform.AFFINE,
            (1/scale, 0, cx*(1-1/scale), 0, 1/scale, cy*(1-1/scale)),
            resample=Image.Resampling.BICUBIC)
        patch[:] = np.asarray(image)
    return Image.fromarray(src)


def bezier(start, *segments):
    points = [start]
    for control1, control2, end in segments:
        p = np.array(points[-1])
        a, b, c = map(np.array, (control1, control2, end))
        for t in np.linspace(0, 1, 36)[1:]:
            points.append(tuple((1-t)**3*p+3*(1-t)**2*t*a+3*(1-t)*t*t*b+t**3*c))
    return points


def ink_atlas(part):
    # The UV strip is curved around the lid by the skinned mesh. Draw in its
    # flattened space; the left half runs from the outer to the inner corner.
    scale = 4
    im = Image.new('RGBA', (512*scale, 256*scale))
    draw = ImageDraw.Draw(im)

    def shape(fill, path):
        draw.polygon([(round(x*scale), round(y*scale)) for x, y in path], fill=fill)

    if part == 'eyeline':
        shape((62, 40, 35, 255), bezier((90, 106),
              ((104, 105), (116, 99), (136, 94)),
              ((201, 88), (258, 77), (325, 84)),
              ((393, 90), (450, 103), (478, 117)),
              ((427, 112), (357, 117), (280, 117)),
              ((219, 117), (166, 119), (133, 115)),
              ((121, 114), (103, 110), (90, 106))))
    elif part == 'lashes':
        shape((72, 49, 43, 255), bezier((61, 75),
              ((77, 84), (99, 94), (126, 111)),
              ((139, 120), (143, 126), (137, 130)),
              ((109, 116), (80, 94), (61, 75))))
        shape((81, 53, 46, 255), bezier((101, 67),
              ((119, 82), (149, 101), (165, 120)),
              ((166, 128), (157, 129), (150, 123)),
              ((131, 108), (113, 86), (101, 67))))
    else:
        shape((84, 67, 66, 255), bezier((76, 156),
              ((135, 141), (228, 118), (298, 122)),
              ((344, 124), (379, 134), (410, 151)),
              ((379, 145), (352, 142), (325, 139)),
              ((234, 133), (138, 154), (76, 156))))
    half = im.resize((512, 256), Image.Resampling.LANCZOS)
    atlas = Image.new('RGBA', (1024, 256))
    atlas.paste(half)
    atlas.paste(ImageOps.mirror(half), (512, 0))
    return atlas


def shape_eye_openings(g, mesh):
    iris = next(p for p in mesh['primitives'] if 'EyeIris_' in g.j['materials'][p['material']]['name'])
    points = g.read(iris['attributes']['POSITION'])
    cx = np.mean(np.abs(points[:, 0]))
    cy = (points[:, 1].min() + points[:, 1].max()) * .5

    def offset(p):
        x, y, z = p.T
        a = np.abs(x)
        front = smooth(.027, .051, z)
        height = np.exp(-((y-cy)/.021)**4)
        outer = smooth(cx+.003, cx+.023, a) * (1-smooth(cx+.031, cx+.050, a))
        inner = (1-smooth(cx-.018, cx-.004, a)) * smooth(.007, .016, a)
        dx = np.sign(x) * height * front * (.0046*outer - .0014*inner)
        upper = np.exp(-((a-cx)/.027)**4 - ((y-cy-.010)/.016)**4)
        dy = .0007*upper*smooth(cy-.003, cy+.008, y)*front
        # A slightly lifted outer canthus keeps the opening almond-shaped when
        # the brow is neutral. The sclera and both lid edges share this field.
        dy += .0013 * outer * height * front
        dv = np.zeros_like(p)
        dv[:, 0], dv[:, 1] = dx, dy
        return dv

    for primitive in mesh['primitives']:
        label = g.j['materials'][primitive['material']]['name']
        if not any(key in label for key in ('EyeWhite_', 'FaceEyeline_', 'FaceEyelash_', 'Face_00_SKIN', 'cheek flush')):
            continue
        attrs = primitive['attributes']
        base = g.read(attrs['POSITION'])
        shift = offset(base)
        if np.max(np.abs(shift)) < 1.e-7:
            continue
        attrs['POSITION'] = g.accessor(base+shift, 'VEC3', bounds=True)
        # Apply the same continuous warp to every expression endpoint. A fully
        # closed lid still meets its lower edge, including unilateral blinks.
        for target in primitive.get('targets', ()):
            if 'POSITION' not in target:
                continue
            delta = g.read(target['POSITION'])
            difference = offset(base+delta) - shift
            if np.max(np.abs(difference)) > 1.e-7:
                delta += difference
                target['POSITION'] = g.accessor(delta, 'VEC3', bounds=True)


def style_eyes(g):
    materials = g.j['materials']
    mesh = next(m for m in g.j['meshes'] if any('EyeIris_' in materials[p['material']]['name'] for p in m['primitives']))
    shape_eye_openings(g, mesh)
    mesh['primitives'] = [p for p in mesh['primitives'] if 'EyeHighlight_' not in materials[p['material']]['name']]
    for p in mesh['primitives']:
        m = materials[p['material']]
        name = m['name']
        if not any(s in name for s in ('EyeIris_', 'FaceEyeline_', 'FaceEyelash_', 'FaceBrow_')):
            continue
        if 'FaceBrow_' in name:
            # Drop the whole mesh, keeping its authored one-sided brow morphs.
            # The forehead recedes about a millimetre over this six-millimetre span.
            attrs = p['attributes']
            brow = g.read(attrs['POSITION'])
            brow[:, 1] -= .006
            brow[:, 2] -= .00085
            attrs['POSITION'] = g.accessor(brow, 'VEC3', bounds=True)
        surface = m['pbrMetallicRoughness']
        tex = g.j['textures'][surface['baseColorTexture']['index']]
        original = g.image(tex['source'])
        if 'EyeIris_' in name:
            image = amber_iris(original)
        else:
            part = 'eyeline' if 'Eyeline_' in name else 'lashes' if 'Eyelash_' in name else 'brow'
            image = ink_atlas(part)
        g.set_image(tex['source'], image)
        # Linear mipmaps keep the thin ink legible at desktop companion scale.
        source_sampler = g.j['samplers'][tex['sampler']]
        sampler = dict(source_sampler, minFilter=9987, magFilter=9729)
        if sampler not in g.j['samplers']:
            g.j['samplers'].append(sampler)
        tex['sampler'] = g.j['samplers'].index(sampler)
        surface['baseColorFactor'] = [1., 1., 1., 1.]
        toon = m['extensions']['VRMC_materials_mtoon']
        toon['shadeColorFactor'] = [.85, .79, .76]
        m['alphaMode'] = 'MASK'
        m['alphaCutoff'] = .38
