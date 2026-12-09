"""Build the distributable VRM from the converted CC0 Sendagaya Shibu rig."""
from argparse import ArgumentParser
from pathlib import Path
from PIL import Image
import numpy as np
from glb import GLB
from face import face, skin_and_shoes, soften_ear_outlines
from eyes import style_eyes
from sculpt_face import sculpt_face
from wardrobe import sweater, skirt, socks
from hair import style_hair


def drop_unused_resources(g):
    j = g.j
    prims = [p for mesh in j['meshes'] for p in mesh['primitives']]
    groups = g.vrm['expressions']
    binds = [b for group in groups.values() for e in group.values() for key in ['materialColorBinds', 'textureTransformBinds']
             for b in e.get(key, [])]
    refs = prims+binds
    keep = sorted({r['material'] for r in refs})
    materials = {i: k for k, i in enumerate(keep)}
    for r in refs:
        r['material'] = materials[r['material']]
    j['materials'] = [j['materials'][i] for i in keep]

    def texture_refs(obj):
        for k, v in obj.items():
            if isinstance(v, dict):
                if k.endswith('Texture') and 'index' in v:
                    yield v
                yield from texture_refs(v)
    txrefs = [r for m in j['materials'] for r in texture_refs(m)]
    ids = sorted({r['index'] for r in txrefs})
    mapping = {old: i for i, old in enumerate(ids)}
    for r in txrefs:
        r['index'] = mapping[r['index']]
    j['textures'] = [j['textures'][i] for i in ids]
    used = {t['source'] for t in j['textures']}
    meta = g.vrm['meta']
    if 'thumbnailImage' in meta:
        used.add(meta['thumbnailImage'])
    ids = sorted(used)
    mapping = {old: i for i, old in enumerate(ids)}
    for t in j['textures']:
        t['source'] = mapping[t['source']]
    if 'thumbnailImage' in meta:
        meta['thumbnailImage'] = mapping[meta['thumbnailImage']]
    j['images'] = [j['images'][i] for i in ids]


def clean_skin_weights(g):
    """Clear unused joint indices on sparse skin influences before delivery."""
    joint_buffers = {}
    for mesh in g.j['meshes']:
        for primitive in mesh['primitives']:
            attr = primitive['attributes']
            if 'JOINTS_0' in attr:
                key = (attr['JOINTS_0'], attr['WEIGHTS_0'])
                if key not in joint_buffers:
                    indices = g.read(key[0])
                    unused = g.read(key[1]) == 0
                    joint_buffers[key] = key[0]
                    if np.any(indices[unused] != 0):
                        indices[unused] = 0
                        joint_buffers[key] = g.accessor(indices, 'VEC4', 5123)
                attr['JOINTS_0'] = joint_buffers[key]


def build(args):
    g = GLB(args.base)
    skin_and_shoes(g)
    sculpt_face(g)
    face(g)
    soften_ear_outlines(g)
    style_hair(g)
    sweater(g)
    skirt(g)
    socks(g)
    for m in g.j['materials']:
        toon = m['extensions']['VRMC_materials_mtoon']
        if m.get('alphaMode') == 'BLEND' and 'independent cheek' not in m['name']:
            m['alphaMode'] = 'MASK'
            m['alphaCutoff'] = .35
        if 'independent cheek' not in m['name']:
            toon['renderQueueOffsetNumber'] = 0
        if any(word in m['name'] for word in ('SKIN', 'FaceEye', 'Mouth_', 'EyeWhite', 'EyeIris', 'FaceBrow', 'Shoes_')):
            toon.pop('matcapTexture', None)
            toon['matcapFactor'] = [0, 0, 0]
            toon['shadingToonyFactor'] = .72
            toon['shadingShiftFactor'] = -.10
            if 'SKIN' in m['name']:
                toon['shadeColorFactor'] = [.96, .86, .79]
    style_eyes(g)
    meta = g.vrm['meta']
    meta.update(name='Sofia', version='1.2', authors=['Sofia project', 'VRoid Project / pixiv Inc. (CC0 base)'],
                copyrightInformation='Sofia character and wardrobe: Sofia project. Sendagaya Shibu base: VRoid Project, CC0.',
                references=['https://vroid.pixiv.help/hc/en-us/articles/360012381793'])
    meta.pop('otherLicenseUrl', None)
    meta.pop('thumbnailImage', None)
    if args.thumbnail:
        im = Image.open(args.thumbnail).convert('RGBA')
        # The smile portrait includes a solid backdrop, while the neutral
        # day portrait has transparent margins. Crop both at the face.
        alpha = im.getchannel('A')
        if im.width == 900 and im.height == 1000 and alpha.getextrema() == (255, 255):
            im = im.crop((100, 15, 800, 715))
        elif im.width != im.height and (box := alpha.getbbox()):
            left, top, right, bottom = box
            side = min(im.width, round(im.height*.52))
            cx = (left+right)//2
            im = im.crop((cx-side//2, max(0, top-8), cx+side//2, max(0, top-8)+side))
        im.thumbnail((384, 384), Image.Resampling.LANCZOS)
        tex = g.texture('Sofia • portrait', im)
        meta['thumbnailImage'] = g.j['textures'][tex]['source']
    clean_skin_weights(g)
    drop_unused_resources(g)
    g.save(args.output)


if __name__ == '__main__':
    root = Path(__file__).resolve().parents[3]
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('base', type=Path)
    parser.add_argument('--output', type=Path, default=root/'design/vrm/sofia/model.vrm')
    parser.add_argument('--thumbnail', type=Path)
    build(parser.parse_args())
