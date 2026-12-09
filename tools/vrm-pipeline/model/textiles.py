"""Continuous original knit and denim maps. UV origin follows glTF (top left)."""
import numpy as np
from PIL import Image, ImageDraw


def fabric(base, signal):
    colors = np.asarray(base)[None, None, :] + signal[:, :, None]
    return Image.fromarray(np.clip(colors, 0, 255).astype('uint8'))


def knit(rib=False):
    size = 768
    y, x = np.mgrid[:size, :size]/size
    columns, rows = (104, 78) if rib else (116, 96)
    c, r = x*columns, y*rows
    thread = np.cos(2*np.pi*(r+0.91*np.abs(c % 1-.5)))
    fiber = np.cos(2*np.pi*c) * (2.8 if rib else 1.15)
    grain = np.random.default_rng(17).normal(0, 0.7, x.shape)
    shade = fiber + 1.25*thread + grain
    if not rib:
        # Slim braided cables flanked by columns of ordinary stockinette.
        repeat = x*18
        for side in [-1, 1]:
            center = .5 + side*.14*np.sin(y*2*np.pi*8)
            d = (repeat % 1-center)/.047
            shade += 3.7*np.exp(-d*d)-2.5*np.exp(-((d-1.15)/.9)**2)
    return fabric((235, 213, 188) if not rib else (228, 204, 177), shade)


def denim():
    width, height = 1536, 1024
    y, x = np.mgrid[:height, :width]
    rng = np.random.default_rng(54)
    signal = 1.35*np.cos((x*.73+y)*2*np.pi/4.8)+rng.normal(0, 1.6, x.shape)
    signal += 1.4*np.cos(2*np.pi*x/width*8)+1.1*np.sin(y/height*np.pi)
    # Drape runs from the waistband into broader, alternating light and shaded gores.
    a = (x/width-.5)*2*np.pi
    drop = y/height
    signal += (.27+.73*drop**.7)*(6.0*np.cos(8*a+.4*drop)+3.8*np.sin(5*a-.65*drop))
    signal -= 7.0*(1-np.abs(np.cos(a)))**1.5
    signal -= 4*np.exp(-((drop-.06)/.033)**2)
    img = fabric((78, 86, 107), signal)
    pen = ImageDraw.Draw(img)

    def line(path, col, w=1):
        pen.line([(round(u*width), round(v*height)) for u, v in path], fill=col, width=w)

    def stitched(path):
        pts = np.asarray(path)*[width, height]
        for a, b in zip(pts, pts[1:]):
            span = np.linalg.norm(b-a)
            if span < 1:
                continue
            direction = (b-a)/span
            for distance in np.arange(0, span, 6.5):
                pen.line([tuple(a+distance*direction), tuple(a+min(distance+3.8, span)*direction)],
                         fill=(158, 133, 104), width=1)
    for u in (.25, .5, .75):
        line([(u, 0), (u, 1)], (62, 70, 90), 4)
        stitched([(u+.002, 0), (u+.002, 1)])
        stitched([(u-.002, 0), (u-.002, 1)])
    for v in (.052, .977, .983):
        stitched([(0, v), (1, v)])
    for sign in [-1, 1]:
        for delta in (0, .003):
            t = np.linspace(0, 1, 26)
            path = [(.5+sign*(.071+.098*np.sin(q*np.pi/2)+delta), .054+.122*(1-np.cos(q*np.pi/2))) for q in t]
            line(path, (68, 75, 96), 2)
            stitched(path)
    fly = [(.514, .054), (.514, .147), (.51, .169), (.5, .177)]
    stitched(fly)
    return img


def pullover():
    """Broad asymmetric folds follow the drawn hem and armholes in the sewing pattern."""
    size = 1024
    base = np.asarray(knit().resize((size, size), Image.Resampling.BILINEAR)).astype(float)
    v, u = np.mgrid[:size, :size]/size
    angle = (u-.5)*2*np.pi
    x = np.sin(angle)
    front = np.clip(np.cos(angle), 0, 1)
    light = -11.5*(1-np.abs(np.cos(angle)))**1.4-3*v

    def ridge(distance, width, power):
        return power*(.42*np.exp(-((distance+width*1.1)/(width*1.25))**2) -
                      np.exp(-(distance/width)**2))
    # Lower body: fabric settling above the ribbed hem. Each valley tapers out before centre.
    for side, yy, curve, start, span, depth in [
        (-1, .79, .13, .66, .29, 21), (1, .84, .12, .63, .35, 21), (-1, .66, .19, .85, .20, 14),
            (1, .69, .19, .88, .23, 16), (-1, .90, -.05, .41, .38, 13), (1, .93, .03, .56, .40, 11)]:
        q = x*side
        path = yy+curve*(.7-q)+.08*(q-.75)**2
        light += front**.45*ridge(v-path, .010+(1-np.clip(q, 0, 1))*.008, depth)*np.exp(-((q-start)/span)**2)
    for side in [-1, 1]:
        q = side*x
        light += front**.6*ridge(v-(.33+.18*(1-q)), .012, 14)*np.exp(-((q-.91)/.17)**2)
        light += front**.6*ridge(v-(.36+.2*(1-q)), .010, 10)*np.exp(-((q-.88)/.16)**2)
    # A hint of occlusion directly under the neck binding.
    light -= 5*np.exp(-((v-.11)/.035)**2)*front*(1-np.abs(x))
    return Image.fromarray(np.clip(base+light[:, :, None], 0, 255).astype('uint8'))


def sleeve_knit():
    size = 768
    v, u = np.mgrid[:size, :size]/size
    base = np.asarray(knit()).astype(float)
    angle = 2*np.pi*u
    light = -4+3*np.cos(angle)
    for t, depth, phase in [(.29, 8, .25), (.49, 13, 1.2), (.55, 15, 2.2), (.78, 9, .7), (.85, 19, 2.3), (.90, 21, .5)]:
        dist = v-t-.065*np.sin(angle+phase)-.013*np.cos(2*angle-phase)
        weight = .07+.93*np.exp(-((np.cos(angle+phase)-.16)/.52)**2)
        light += depth*weight*(.38*np.exp(-((dist+.012)/.016)**2)-np.exp(-(dist/.014)**2))
    return Image.fromarray(np.clip(base+light[:, :, None], 0, 255).astype('uint8'))
