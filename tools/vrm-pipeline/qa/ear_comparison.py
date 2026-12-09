"""Crop the same cheek and ear from two sets of head-review renders."""
from argparse import ArgumentParser
from pathlib import Path

from PIL import Image, ImageDraw
from reference_portrait import header_font


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("previous", type=Path)
    parser.add_argument("current", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    font, labels = header_font(None)
    chinese = labels[0] == "目标立绘"
    # Both source sheets use the same camera and the same six 640 × 652 views.
    # Keep the near eye, cheek, ear root and jaw in frame at each yaw angle.
    views = [
        ("head-turnaround.png", 2, (130, 189, 570, 515), "35° · 发型与脸颊", "35° with hair"),
        ("bare-head-diagnostic.png", 5, (130, 226, 570, 552), "65° · 去发观察耳前", "65° with hair hidden"),
    ]
    width, height, margin, band = 440, 326, 4, 50
    sheet = Image.new("RGB", (2*width+margin, 2*(height+band)+margin), "#e1dbd6")
    draw = ImageDraw.Draw(sheet)
    for row, (filename, tile, bounds, cn, en) in enumerate(views):
        x = (tile % 3) * 643
        y = (tile // 3) * 701 + 46
        box = (x+bounds[0], y+bounds[1], x+bounds[2], y+bounds[3])
        top = row * (height+band+margin)
        for col, folder in enumerate((args.previous, args.current)):
            left = col * (width+margin)
            with Image.open(folder / filename) as image:
                if image.size != (1926, 1399):
                    raise ValueError(f"Expected an unscaled head-review sheet at {folder / filename}")
                sheet.paste(image.crop(box), (left, top+band))
            draw.rectangle((left, top, left+width-1, top+band-1), fill="#f8f5f1")
            version = (("上一版", "新版") if chinese else ("Previous", "Current"))[col]
            draw.text((left+16, top+band/2), f"{version}   {cn if chinese else en}",
                      font=font, fill="#393338", anchor="lm")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(args.output)


if __name__ == "__main__":
    main()
