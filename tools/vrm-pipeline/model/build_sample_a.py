"""Prepare Sofia from the converted stable AvatarSample_A and retain pixiv's terms."""
import argparse
from pathlib import Path

from PIL import Image

from build import clean_skin_weights, drop_unused_resources
from glb import GLB
from sample_a import style_sample_a
from sample_a_runtime import apply_runtime


def build(args):
    model = GLB(args.base)
    meta = model.vrm['meta']
    if meta.get('name') != 'AvatarSample_A' or '4402394424089' not in meta.get('otherLicenseUrl', ''):
        raise ValueError('Expected AvatarSample_A with its official sample terms. Use convert_sample_a.py first.')
    apply_runtime(model)
    style_sample_a(model)
    if args.outfit == 'sofia':
        from sample_a_wardrobe import dress_sample_a
        dress_sample_a(model)
    meta['name'] = 'Sofia (AvatarSample_A)'
    meta['version'] = '1.0'
    meta['authors'].append('Sofia project')
    # A's original embedded portrait shows the brown-haired sample.
    thumbnail_index = meta.pop('thumbnailImage', None)
    if args.thumbnail:
        with Image.open(args.thumbnail) as render:
            side = min(render.size)
            left = (render.width - side) // 2
            portrait = render.crop((left, 0, left + side, side))
            portrait.thumbnail((384, 384), Image.Resampling.LANCZOS)
            if thumbnail_index is None:
                tex = model.texture('Sofia portrait', portrait)
                thumbnail_index = model.j['textures'][tex]['source']
            else:
                model.set_image(thumbnail_index, portrait)
            meta['thumbnailImage'] = thumbnail_index
    clean_skin_weights(model)
    drop_unused_resources(model)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    model.save(args.output)


if __name__ == '__main__':
    root = Path(__file__).resolve().parents[3]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', type=Path)
    parser.add_argument('--output', type=Path, default=root / 'design/vrm/sofia-sample-a/model.vrm')
    parser.add_argument('--thumbnail', type=Path)
    parser.add_argument('--outfit', choices=['sofia', 'sample'], default='sofia')
    build(parser.parse_args())
