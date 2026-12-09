"""Build the peacock-blue outfit from the released oatmeal Sofia VRM."""
import argparse
from pathlib import Path

from PIL import Image

from build import clean_skin_weights, drop_unused_resources
from evening_textiles import style_evening_textiles
from evening_trim import add_evening_trim
from glb import GLB


def build(base, output, thumbnail=None):
    if base.resolve() == output.resolve():
        raise ValueError('Choose a separate destination for the new outfit.')
    model = GLB(base)
    meta = model.vrm['meta']
    if meta.get('name') != 'Sofia (AvatarSample_A)':
        raise ValueError('Expected the released Sofia AvatarSample_A in the oatmeal outfit.')

    add_evening_trim(model)
    style_evening_textiles(model)
    meta.update(name='Sofia · 孔雀蓝星绣礼装', version='1.1')
    thumbnail_index = meta.pop('thumbnailImage', None)
    if thumbnail:
        with Image.open(thumbnail) as render:
            side = min(render.size)
            left = (render.width - side) // 2
            portrait = render.crop((left, 0, left + side, side))
            portrait.thumbnail((384, 384), Image.Resampling.LANCZOS)
            if thumbnail_index is None:
                texture = model.texture('Sofia · 孔雀蓝礼装', portrait)
                thumbnail_index = model.j['textures'][texture]['source']
            else:
                model.set_image(thumbnail_index, portrait)
            meta['thumbnailImage'] = thumbnail_index
    clean_skin_weights(model)
    drop_unused_resources(model)
    output.parent.mkdir(parents=True, exist_ok=True)
    model.save(output)


if __name__ == '__main__':
    design = Path(__file__).resolve().parents[3] / 'design/vrm'
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', type=Path, default=design / 'sofia-sample-a/model.vrm')
    parser.add_argument('--output', type=Path, default=design / 'sofia-atelier/model.vrm')
    parser.add_argument('--thumbnail', type=Path)
    args = parser.parse_args()
    build(args.base, args.output, args.thumbnail)
