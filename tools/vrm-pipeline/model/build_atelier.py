"""Refresh the existing Atelier outfit from its embedded sewing patterns."""
import argparse
from pathlib import Path
from tempfile import NamedTemporaryFile

from PIL import Image

from evening_textiles import refresh_embroidery
from evening_trim import rebuild_evening_trim
from glb import GLB
from gown import cut_gown


def refresh(source, thumbnail=None):
    model = GLB(source)
    meta = model.j['extensions']['VRMC_vrm']['meta']
    if meta.get('name') != 'Sofia · 孔雀蓝星绣礼装':
        raise ValueError('Expected the released Sofia Atelier model')
    form = cut_gown(model)
    rebuild_evening_trim(model, form)
    refresh_embroidery(model)
    if thumbnail:
        with Image.open(thumbnail) as render:
            side = min(render.size)
            left = (render.width - side) // 2
            portrait = render.crop((left, 0, left + side, side))
            portrait.thumbnail((384, 384), Image.Resampling.LANCZOS)
            model.replace_image(meta['thumbnailImage'], portrait)
    return model.encode()


def main():
    root = Path(__file__).resolve().parents[3]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--model', type=Path, default=root/'design/vrm/sofia-atelier/model.vrm')
    parser.add_argument('--thumbnail', type=Path, help='Use this portrait for the embedded thumbnail')
    parser.add_argument('--check', action='store_true', help='Check that regeneration reproduces the model without writing')
    args = parser.parse_args()

    path = args.model.resolve()
    source = path.read_bytes()
    updated = refresh(source, args.thumbnail)
    if source == updated:
        print('Atelier outfit is current.')
        return
    if args.check:
        parser.exit(1, 'Atelier outfit differs from the current sewing patterns or embroidery.\n')
    # Serialize completely before replacing the sole master. Keep its existing permissions.
    tmp = NamedTemporaryFile(dir=path.parent, prefix=path.name+'.', suffix='.building', delete=False)
    temporary = Path(tmp.name)
    try:
        with tmp:
            tmp.write(updated)
        temporary.chmod(path.stat().st_mode)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)
    print(f'Updated {path}')


if __name__ == '__main__':
    main()
