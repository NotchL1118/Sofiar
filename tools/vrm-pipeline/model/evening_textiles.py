"""Peacock faille, a midnight velvet skirt and original couched gold embroidery."""

from copy import deepcopy
from math import pi

import numpy as np
from PIL import Image, ImageDraw


GOLD = (195, 153, 93)
PALE = (238, 210, 155)
BRONZE = (101, 76, 54)
DULL = (151, 115, 74)
TAU = 2 * pi


def bezier(start, control_a, control_b, end, samples=30):
    t = np.linspace(0, 1, samples)[:, None]
    return (
        (1 - t) ** 3 * start + 3 * (1 - t) ** 2 * t * control_a + 3 * (1 - t) * t * t * control_b + t**3 * end
    )


class Needle:
    """Draw in normalised garment UVs, with U around the body and V down the pattern.

    Stroke widths are measured in texture pixels."""

    def __init__(self, image):
        self.size = np.array(image.size)
        self.pen = ImageDraw.Draw(image)

    def atlas_pixels(self, uv):
        return [tuple(pair) for pair in np.rint(np.asarray(uv) * self.size).astype(int)]

    def line(self, uv, color, width):
        self.pen.line(self.atlas_pixels(uv), fill=color, width=width, joint="curve")

    def couch(self, uv, width=6, glint=True):
        # The darker seat and offset light strand read as laid embroidery thread.
        p = np.asarray(uv)
        self.line(p + np.array([0, 0.0008]), BRONZE, width + 2)
        self.line(p, GOLD, width)
        if glint and width >= 3:
            self.line(p - np.array([0.0002, 0.00055]), PALE, max(1, width // 3))

    def polygon(self, uv, color):
        self.pen.polygon(self.atlas_pixels(uv), fill=color)

    def curve(self, transform, points, width=5, color=None):
        controls = np.asarray(points, float)
        path = transform(bezier(*controls))
        if color:
            self.line(path, color, width)
        else:
            self.couch(path, width)

    def leaf(self, transform, base, tip, width, light=True):
        a, b = np.array(base), np.array(tip)
        delta = b - a
        perpendicular = np.array([-delta[1], delta[0]]) / max(np.linalg.norm(delta), 1e-6)
        bend = perpendicular * width
        top = bezier(a, a + 0.23 * delta + bend, b - 0.32 * delta + 0.56 * bend, b, 16)
        bottom = bezier(b, b - 0.31 * delta - 0.29 * bend, a + 0.19 * delta - 0.76 * bend, a, 16)
        self.polygon(transform(np.vstack((top, bottom))), BRONZE)
        self.polygon(transform(np.vstack((top, a + 0.39 * delta, b, a))), PALE if light else GOLD)
        self.polygon(transform(np.vstack((bottom, b, a + 0.39 * delta, a))), GOLD if light else DULL)
        self.line(transform([a + 0.12 * delta, a + 0.50 * delta + 0.08 * bend, b - 0.17 * delta]), BRONZE, 1)

    def star(self, transform, x, y, rx, ry):
        outer = np.array(
            [
                (x, y - ry),
                (x + rx * 0.21, y - ry * 0.20),
                (x + rx, y),
                (x + rx * 0.21, y + ry * 0.20),
                (x, y + ry),
                (x - rx * 0.21, y + ry * 0.20),
                (x - rx, y),
                (x - rx * 0.21, y - ry * 0.20),
            ]
        )
        for i in range(8):
            self.polygon(transform([outer[i], outer[(i + 1) % 8], (x, y)]), PALE if i % 2 else GOLD)

    def acanthus(self, transform):
        # Curved, lobed leaves grow out of the main scroll. Unlike an outline
        # alone, this small mass of satin stitches holds its shape at a distance.
        outline = np.array(
            [
                (0.271, 0.857),
                (0.317, 0.846),
                (0.389, 0.817),
                (0.413, 0.779),
                (0.405, 0.789),
                (0.386, 0.790),
                (0.386, 0.790),
                (0.423, 0.771),
                (0.438, 0.745),
                (0.427, 0.717),
                (0.423, 0.740),
                (0.408, 0.747),
                (0.392, 0.753),
                (0.402, 0.734),
                (0.401, 0.722),
                (0.390, 0.706),
                (0.389, 0.744),
                (0.354, 0.764),
                (0.351, 0.786),
                (0.343, 0.801),
                (0.313, 0.835),
                (0.271, 0.857),
            ]
        )
        path = np.vstack([bezier(*outline[i : i + 4], samples=13) for i in range(0, len(outline) - 1, 3)])
        self.polygon(transform(path), DULL)
        vein = np.array([(0.271, 0.857), (0.333, 0.824), (0.362, 0.783), (0.407, 0.746)])
        self.couch(transform(bezier(*vein)), 4)
        for p in [
            [(0.345, 0.806), (0.360, 0.792), (0.382, 0.786), (0.396, 0.781)],
            [(0.355, 0.788), (0.364, 0.777), (0.371, 0.757), (0.377, 0.744)],
        ]:
            self.curve(transform, p, 2, PALE)


def cloth(base, light, shimmer):
    rgb = np.array(base, dtype="float32") + light[:, :, None] * np.array(shimmer, dtype="float32")
    return Image.fromarray(np.rint(np.clip(rgb, 0, 255)).astype("uint8"))


def skirt_texture():
    w, h = 2048, 1152
    y, x = np.mgrid[:h, :w].astype("float32")
    u, v = x / w, y / h
    azimuth = TAU * (u - 0.5)
    # The cut pattern maps centre front to u=.5 and centre back to u=0 (repeat).
    # Six radial gores and their velvet nap align with the source skirt's drape.
    pleat = (
        0.37 * np.cos(6 * azimuth + 0.3 * v)
        + 0.28 * np.cos(8 * azimuth + 0.48 * v)
        + 0.17 * np.sin(5 * azimuth - 0.52 * v)
    ) * (0.36 + 0.64 * v)
    velvet = 0.47 - 0.13 * v + 0.16 * np.sin(pi * v) + pleat
    velvet += 0.05 * np.sin(3 * azimuth - 0.5 * v) + 0.015 * np.cos(1.5 * x + 2.1 * y)
    image = cloth((20, 34, 54), velvet, (23, 48, 52))
    pen = Needle(image)

    def band(vertical, color, width):
        pen.line([(0, vertical), (1, vertical)], color, width)

    # Tonal gores anchor the large border. The fine side stitch disappears at
    # the first branches, as it would on a skirt embroidered after assembly.
    for i in range(7):
        seam = i / 6 + 1 / 12
        vertical = np.linspace(0, 0.787, 80)
        horizontal = seam + 0.006 * np.sin(pi * vertical) * np.sin(TAU * seam)
        for offset, color, width in [(0, (24, 43, 57), 5), (0.0014, (57, 91, 91), 2)]:
            pen.line(np.stack((horizontal + offset, vertical), axis=1), color, width)
    # A tonal woven spray occupies the centre of each upper gore. The long
    # uninterrupted velvet between sprays gives the gold hem room to stand out.
    for repeat in range(-1, 8):
        center = repeat / 6
        mid = 0.44 if repeat % 2 else 0.34
        for sign in [-1, 1]:

            def brocade(points):
                p = np.asarray(points)
                return np.stack((center + sign * p[..., 0] / 6, mid + p[..., 1]), axis=-1)

            for controls in [
                [(0, 0.10), (0.04, 0.055), (0.30, 0.036), (0.238, -0.045)],
                [(0.238, -0.045), (0.216, -0.074), (0.128, -0.068), (0.14, -0.035)],
                [(0.14, -0.035), (0.145, -0.021), (0.187, -0.020), (0.175, -0.041)],
                [(0.044, 0.078), (0.084, 0.033), (0.078, -0.015), (0.019, -0.060)],
            ]:
                pen.curve(brocade, controls, 3, (49, 77, 85))
            pen.curve(brocade, [(0, 0.10), (0.026, 0.068), (0.048, 0.053), (0.031, 0.023)], 3, (56, 84, 89))
            pen.curve(
                brocade, [(0.160, 0.015), (0.255, 0.010), (0.290, -0.009), (0.293, -0.023)], 2, (58, 85, 90)
            )
    for vertical, color, width in [
        (0.976, BRONZE, 13),
        (0.974, GOLD, 5),
        (0.986, DULL, 4),
        (0.952, (44, 78, 80), 3),
    ]:
        band(vertical, color, width)
    # A continuous shallow gold swag leads the eye from one plume to the next.
    swag_u = np.linspace(-0.01, 1.01, 650)
    for offset, width in [(0, 5), (0.010, 2)]:
        pen.couch(np.stack((swag_u, 0.903 + 0.027 * np.cos(TAU * 6 * swag_u) + offset), axis=-1), width)
    # Draw complete repeats beyond both atlas edges so the back seam is invisible.
    for repeat in range(-1, 8):
        center = repeat / 6
        tall = repeat % 2 == 1
        for sign in [-1, 1]:

            def motif(points):
                p = np.asarray(points)
                return np.stack((center + sign * p[..., 0] / 6, p[..., 1]), axis=-1)

            pen.curve(motif, [(0, 0.913), (0.10, 0.889), (0.36, 0.867), (0.39, 0.784)], 7)
            pen.curve(motif, [(0.39, 0.784), (0.43, 0.699), (0.25, 0.702), (0.239, 0.754)], 6)
            pen.curve(motif, [(0.239, 0.754), (0.229, 0.784), (0.317, 0.795), (0.322, 0.754)], 4)
            pen.acanthus(motif)
            pen.leaf(motif, (0.315, 0.753), (0.343, 0.724), 0.013)
            pen.leaf(motif, (0.302, 0.840), (0.393, 0.820), 0.016)
            pen.leaf(motif, (0.270, 0.854), (0.341, 0.899), 0.022, False)
            pen.leaf(motif, (0.210, 0.868), (0.253, 0.809), 0.025)
            pen.leaf(motif, (0.135, 0.888), (0.179, 0.931), 0.020, False)
            pen.leaf(motif, (0.100, 0.894), (0.112, 0.846), 0.022)
            # Paired lance leaves fan from the throat of the central palmette.
            pen.curve(motif, [(0.012, 0.896), (0.055, 0.856), (0.123, 0.828), (0.120, 0.777)], 4)
            pen.leaf(motif, (0.078, 0.842), (0.163, 0.786), 0.031)
            pen.leaf(motif, (0.036, 0.858), (0.071, 0.772), 0.029)
            pen.curve(motif, [(0.355, 0.799), (0.418, 0.815), (0.465, 0.843), (0.501, 0.865)], 3)
            pen.leaf(motif, (0.435, 0.832), (0.481, 0.800), 0.017, False)
            # Low, almost self-coloured damask climbs just above the border.
            pen.curve(motif, [(0.11, 0.748), (0.10, 0.702), (0.23, 0.690), (0.22, 0.641)], 2, (55, 85, 88))
            pen.curve(motif, [(0.22, 0.641), (0.217, 0.621), (0.19, 0.613), (0.17, 0.628)], 2, (55, 85, 88))

        def front(points):
            p = np.asarray(points)
            return np.stack((center + p[..., 0] / 6, p[..., 1]), axis=-1)

        tip = 0.633 if tall else 0.682
        pen.curve(front, [(0, 0.920), (-0.027, 0.848), (0.031, 0.786), (0, tip + 0.022)], 5)
        for side in (-1, 1):
            pen.leaf(front, (0, 0.765), (side * 0.091, 0.708 if tall else 0.729), 0.018, side > 0)
        pen.star(front, 0, tip, 0.075, 0.036 if tall else 0.028)
        pen.star(front, 0.5, 0.866, 0.037, 0.017)
    # Modulate thread along the same broad folds as the underlying velvet.
    result = np.asarray(image, dtype="float32")
    result *= 1 + 0.115 * pleat[:, :, None]
    return Image.fromarray(np.rint(np.clip(result, 0, 255)).astype("uint8"))


def bodice_texture():
    w, h = 1536, 1024
    y, x = np.mgrid[:h, :w].astype("float32")
    u, v = x / w, y / h
    angle = TAU * (u - 0.5)
    front = np.maximum(0, np.cos(angle))
    side = np.abs(np.sin(angle))
    light = 0.57 + 0.17 * np.cos(angle) - 0.25 * side**3 - 0.09 * v + 0.12 * np.sin(pi * v)
    light += front * (
        0.13 * np.exp(-(((np.abs(u - 0.5) - 0.064) / 0.030) ** 2))
        - 0.10 * np.exp(-(((np.abs(u - 0.5) - 0.127) / 0.017) ** 2))
    )
    for where, pitch in [(0.74, 0.16), (0.84, -0.11), (0.93, 0.08)]:
        dist = v - where - pitch * (side - 0.66)
        light += (
            (0.15 * np.exp(-(((dist + 0.016) / 0.025) ** 2)) - 0.25 * np.exp(-((dist / 0.017) ** 2)))
            * side**3
            * front**0.35
        )
    # Small-scale faille ribs remain quiet at desktop size.
    light += 0.013 * np.cos(1.15 * x + 0.21 * np.sin(y / 40)) + 0.009 * np.cos(0.29 * y)
    image = cloth((12, 47, 63), light, (34, 65, 61))
    pen = Needle(image)
    # A curved fitted front panel picks up the waist and opens into the yoke.
    # The applied ivory collar and wine bow cover the central uppermost 25%.
    for root in [0, 0.5, 1]:
        for sign in [-1, 1]:

            def panel(points):
                p = np.asarray(points)
                return np.stack((root + sign * p[..., 0], p[..., 1]), axis=-1)

            if root == 0.5:
                edge = bezier(*np.array([(0.134, 0.18), (0.137, 0.405), (0.069, 0.69), (0.084, 0.975)]))
                pen.line(panel(edge), BRONZE, 7)
                pen.line(panel(edge), GOLD, 3)
                pen.line(panel(edge + (0.005, 0)), (71, 129, 123), 3)
                pen.curve(panel, [(0.0, 0.445), (0.035, 0.430), (0.090, 0.344), (0.136, 0.287)], 5)
                pen.curve(panel, [(0.0, 0.463), (0.042, 0.447), (0.095, 0.362), (0.138, 0.308)], 2)
                for px, py in [(0.033, 0.425), (0.058, 0.393), (0.084, 0.356), (0.108, 0.327)]:
                    pen.leaf(panel, (px, py), (px + 0.014, py - 0.044), 0.005)
                pen.curve(panel, [(0.082, 0.817), (0.070, 0.775), (0.059, 0.725), (0.045, 0.724)], 3)
                pen.leaf(panel, (0.062, 0.752), (0.057, 0.697), 0.005)
                for start in [0.50, 0.62]:
                    pen.curve(
                        panel,
                        [
                            (0.031, start + 0.1),
                            (0.033, start + 0.062),
                            (0.071, start + 0.064),
                            (0.066, start + 0.030),
                        ],
                        3,
                        (49, 105, 108),
                    )
                    pen.curve(
                        panel,
                        [
                            (0.066, start + 0.030),
                            (0.065, start + 0.013),
                            (0.048, start + 0.017),
                            (0.053, start + 0.034),
                        ],
                        2,
                        (58, 113, 114),
                    )
            else:
                pen.curve(panel, [(0.0, 0.29), (0.04, 0.29), (0.09, 0.225), (0.14, 0.19)], 3)
                pen.curve(
                    panel, [(0.046, 0.955), (0.048, 0.69), (0.112, 0.47), (0.116, 0.26)], 2, (72, 113, 112)
                )

    def identity(points):
        return np.asarray(points)

    pen.star(identity, 0.5, 0.477, 0.009, 0.027)
    for yy in [0.565, 0.643, 0.719]:
        pen.star(identity, 0.5, yy, 0.0045, 0.011)
    return image


def tint_loafers(g, by_name):
    # Keep the original loafer's buckle, stitching, alpha and leather shading.
    # A restrained oxblood cast echoes the grosgrain in the neckline and waist.
    material = g.j["materials"][by_name["F00_001_01_Shoes_01_CLOTH"]]
    texture_index = material["pbrMetallicRoughness"]["baseColorTexture"]["index"]
    image_index = g.j["textures"][texture_index]["source"]
    pixels = np.asarray(g.image(image_index)).copy()
    rgb = pixels[:, :, :3].astype("float32")
    ink = rgb @ np.array([0.25, 0.60, 0.15])
    leather = np.clip((104.0 - ink) / 54.0, 0.0, 1.0) * np.clip(
        (rgb[:, :, 0] - rgb[:, :, 2] - 3.0) / 19.0, 0.0, 1.0
    )
    tint = np.array([8.0, -3.0, 7.0]) * leather[:, :, None]
    pixels[:, :, :3] = np.rint(np.clip(rgb + tint, 0, 255)).astype("uint8")
    g.set_image(image_index, Image.fromarray(pixels))


def sleeve_texture():
    size = 1024
    y, x = np.mgrid[:size, :size].astype("float32")
    u, v = x / size, y / size
    azimuth = u * TAU
    light = 0.53 + 0.15 * np.cos(azimuth - 0.54) - 0.10 * v
    for val, phase in [(0.29, 0.3), (0.56, 1.6), (0.77, 0.7), (0.865, 2.2)]:
        dist = v - val - 0.050 * np.sin(azimuth + phase)
        light += (0.17 * np.exp(-(((dist + 0.013) / 0.023) ** 2)) - 0.23 * np.exp(-((dist / 0.014) ** 2))) * (
            0.49 + 0.51 * np.cos(azimuth + phase) ** 2
        )
    light += 0.014 * np.cos(1.2 * x + 0.45 * np.sin(y / 40))
    image = cloth((12, 47, 63), light, (34, 65, 61))
    pen = Needle(image)
    coords = np.linspace(-0.01, 1.01, 400)
    for delta, width in [(0, 5), (0.012, 2)]:
        pen.couch(np.stack((coords, 0.849 + 0.020 * np.cos(TAU * 5 * coords) + delta), axis=1), width)
    for i in range(-1, 7):
        center = i / 5

        def unit(points):
            p = np.asarray(points)
            return np.stack((center + p[..., 0] / 5, p[..., 1]), axis=-1)

        for s in [-1, 1]:
            pen.curve(unit, [(0, 0.848), (s * 0.08, 0.832), (s * 0.30, 0.833), (s * 0.44, 0.807)], 3)
            pen.leaf(unit, (s * 0.21, 0.831), (s * 0.32, 0.791), 0.024, s > 0)
            pen.leaf(unit, (s * 0.08, 0.837), (s * 0.10, 0.812), 0.018)
        pen.star(unit, 0, 0.805, 0.076, 0.019)
        # A self-coloured, isolated sprig on the upper sleeve echoes the cuff.
        for s in [-1, 1]:
            pen.curve(
                unit, [(0, 0.43), (s * 0.05, 0.35), (s * 0.36, 0.37), (s * 0.33, 0.29)], 3, (62, 104, 108)
            )
            pen.curve(
                unit,
                [(s * 0.33, 0.29), (s * 0.29, 0.25), (s * 0.18, 0.27), (s * 0.20, 0.29)],
                2,
                (69, 110, 111),
            )
    return image


def cuff_texture():
    w, h = 640, 160
    y, x = np.mgrid[:h, :w].astype("float32")
    u, v = x / w, y / h
    light = 0.36 + 0.13 * np.cos(TAU * u) - 0.11 * np.cos(TAU * v) + 0.05 * np.cos(x * 0.91)
    image = cloth((15, 48, 59), light, (37, 58, 59))
    pen = Needle(image)
    for val, width in [(0.08, 4), (0.17, 2), (0.83, 2), (0.92, 4)]:
        pen.couch([(0, val), (1, val)], width)
    for j in range(-1, 11):
        cx = j / 10

        def repeat(points):
            p = np.asarray(points)
            return np.stack((cx + p[..., 0] / 10, p[..., 1]), axis=-1)

        pen.star(repeat, 0, 0.5, 0.19, 0.18)
        for s in [-1, 1]:
            pen.curve(repeat, [(s * 0.18, 0.5), (s * 0.3, 0.47), (s * 0.36, 0.32), (s * 0.48, 0.33)], 2)
    return image


def style_evening_textiles(g):
    """Restyle only the prepared Sample A outfit's materials and colour maps."""
    materials = g.j["materials"]
    by_name = {m["name"]: i for i, m in enumerate(materials)}

    def replace(old, new, image):
        material = materials[by_name[old]]
        material["name"] = new
        texture_index = material["pbrMetallicRoughness"]["baseColorTexture"]["index"]
        g.set_image(g.j["textures"][texture_index]["source"], image)
        toon = material["extensions"]["VRMC_materials_mtoon"]
        toon.update(shadeColorFactor=[0.76, 0.83, 0.87], shadingToonyFactor=0.60, shadingShiftFactor=-0.1)
        return material

    replace("Oatmeal knit", "Peacock silk knit • embroidered bodice", bodice_texture())
    replace("Oatmeal knit • gathered sleeve", "Peacock silk knit • embroidered sleeve", sleeve_texture())
    replace(
        "Indigo denim • felled seams and ochre topstitch",
        "Midnight velvet • gold palmette border",
        skirt_texture(),
    )
    tint_loafers(g, by_name)
    # The shared rib material covers collar, waist and cuffs. Give the narrow
    # cuff chart its own image and sampler transform without changing the mesh UVs.
    rib = materials[by_name["Ribbing"]]
    rib["name"] = "Peacock ribbing • neckline and waist"
    rib["pbrMetallicRoughness"]["baseColorFactor"] = [0.045, 0.145, 0.155, 1]
    rib["extensions"]["VRMC_materials_mtoon"]["shadeColorFactor"] = [0.034, 0.108, 0.127]
    trim = deepcopy(rib)
    trim["name"] = "Peacock ribbing • couched wristbands"
    cuff_texture_index = g.texture(trim["name"], cuff_texture(), True)
    # Original cuffs occupy exactly 0–.28 horizontally and 0–.14 vertically.
    slot = {
        "index": cuff_texture_index,
        "extensions": {"KHR_texture_transform": {"scale": [1 / 0.28, 1 / 0.14]}},
    }
    trim["pbrMetallicRoughness"].update(baseColorFactor=[1, 1, 1, 1], baseColorTexture=slot)
    trim["extensions"]["VRMC_materials_mtoon"].update(
        shadeColorFactor=[0.77, 0.81, 0.81], shadeMultiplyTexture=deepcopy(slot)
    )
    if "KHR_texture_transform" not in g.j["extensionsUsed"]:
        g.j["extensionsUsed"].append("KHR_texture_transform")
    cuff_material = len(materials)
    materials.append(trim)
    for mesh in g.j["meshes"]:
        if mesh["name"] in ("Sofia • left ribbed cuff", "Sofia • right ribbed cuff"):
            for p in mesh["primitives"]:
                p["material"] = cuff_material
