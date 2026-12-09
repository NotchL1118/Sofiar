"""Lay out an illustration and a rendered portrait at equal interpupillary scale."""

import argparse
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parents[3]
DESIGN = ROOT / "design/vrm"
PREVIEWS = DESIGN / "sofia/previews"
WIDTH, HEIGHT = 650, 660
PUPIL_SPACING = 145
EYE_LINE = 315


def scaled_marks(source_size, native_size, marks):
    return tuple(value * source_size[i % 2] / native_size[i % 2] for i, value in enumerate(marks))


def aligned_crop(image, eyes):
    x1, y1, x2, y2 = eyes
    distance = math.hypot(x2 - x1, y2 - y1)
    if not (1 < distance < image.width):
        raise ValueError(f"Invalid pupil centres: {eyes}")
    pixels_per_output_pixel = distance / PUPIL_SPACING
    x = (x1 + x2) / 2 - WIDTH / 2 * pixels_per_output_pixel
    y = (y1 + y2) / 2 - EYE_LINE * pixels_per_output_pixel
    box = (x, y, x + WIDTH * pixels_per_output_pixel, y + HEIGHT * pixels_per_output_pixel)
    if box[0] < 0 or box[1] < 0 or box[2] > image.width or box[3] > image.height:
        raise ValueError(f"Crop outside {image.size} image: {box}. Supply pupil centres for this frame.")
    return image.resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS, box=box), distance


def header_font(custom_font):
    fonts = [
        custom_font,
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "C:/Windows/Fonts/msyh.ttc",
    ]
    for font in fonts:
        if font and Path(font).is_file():
            return ImageFont.truetype(str(font), 25), ("目标立绘", "3D 模型")
    try:
        fallback = ImageFont.truetype("DejaVuSans.ttf", 25)
    except OSError:
        fallback = ImageFont.load_default()
    return fallback, ("Illustration", "3D model")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference", type=Path, default=DESIGN / "sofia-denim-relaxed-shoulders.png")
    parser.add_argument("--portrait", type=Path, default=PREVIEWS / "portrait.png")
    parser.add_argument("--out", type=Path, default=PREVIEWS / "reference-comparison.png")
    parser.add_argument("--reference-eyes", type=float, nargs=4, metavar=("X1", "Y1", "X2", "Y2"))
    parser.add_argument("--portrait-eyes", type=float, nargs=4, metavar=("X1", "Y1", "X2", "Y2"))
    parser.add_argument("--font", type=Path, help="Optional CJK TrueType or OpenType font")
    args = parser.parse_args()
    font, labels = header_font(args.font)
    header, gap = 56, 4
    sheet = Image.new("RGB", (WIDTH * 2 + gap, HEIGHT + header), "#f8f5f1")
    draw = ImageDraw.Draw(sheet)
    draw.rectangle((WIDTH, 0, WIDTH + gap - 1, sheet.height), fill="#dbd4cf")
    inputs = [
        (args.reference, args.reference_eyes, (1024, 1536), (475, 199, 547, 196)),
        (args.portrait, args.portrait_eyes, (900, 1000), (358, 360.8, 518.1, 354.4)),
    ]
    for index, (path, eyes, native_size, default_marks) in enumerate(inputs):
        with Image.open(path) as image:
            eyes = eyes or scaled_marks(image.size, native_size, default_marks)
            portrait, distance = aligned_crop(image.convert("RGB"), eyes)
        left = index * (WIDTH + gap)
        sheet.paste(portrait, (left, header))
        draw.text((left + 20, header / 2), labels[index], fill="#393338", font=font, anchor="lm")
        print(f"{path}: pupil spacing {distance:.1f} source px, {PUPIL_SPACING} output px")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(args.out)
    print(args.out)


if __name__ == "__main__":
    main()
