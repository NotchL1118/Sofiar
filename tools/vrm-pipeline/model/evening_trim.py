"""Tailored collar, bow, waist fastening and flounce fitted to Sofia's sewn pattern."""
from math import cos, pi, sin

import numpy as np
from PIL import Image



TAU = 2 * pi


def unit(v):
    a = np.array(v, dtype=float)
    return a/max(1e-10, np.linalg.norm(a))



class Surface:
    def __init__(self, g, name):
        self.g, self.name = g, name
        self.p, self.uv, self.skin, self.tris = [], [], [], []
        self.mesh, = (m for m in g.j['meshes'] if m['name'] == name)
        self.primitive, = self.mesh['primitives']
        self.joints = g.j['skins'][0]['joints']

    def pt(self, point, uv, weights):
        self.p.append(point)
        self.uv.append(uv)
        self.skin.append(weights)
        return len(self.p)-1

    def quad(self, a, b, c, d, reverse=False):
        self.tris.extend([(a, c, b), (a, d, c)] if reverse else [(a, b, c), (a, c, d)])

    def store(self, material):
        g = self.g
        pos = np.array(self.p)
        tris = np.array(self.tris)
        normals = np.zeros(pos.shape)
        pn = np.cross(pos[tris[:, 1]]-pos[tris[:, 0]], pos[tris[:, 2]]-pos[tris[:, 0]])
        for k in range(3):
            np.add.at(normals, tris[:, k], pn)
        # Smooth the duplicate vertices on UV seams.
        loc, rev = np.unique(pos.round(6), axis=0, return_inverse=True)
        smooth = np.zeros(loc.shape)
        np.add.at(smooth, rev, normals)
        smooth /= np.maximum(np.linalg.norm(smooth, axis=1)[:, None], 1e-12)
        normals = smooth[rev]
        empty = np.linalg.norm(normals, axis=1) < .1
        normals[empty] = [0, 1, 0]
        js = np.zeros((len(pos), 4), 'uint16')
        ws = np.zeros((len(pos), 4))
        for i, weights in enumerate(self.skin):
            for k, (joint, weight) in enumerate(sorted(weights.items(), key=lambda x: -x[1])[:4]):
                js[i, k] = self.joints.index(joint)
                ws[i, k] = weight
        ws /= ws.sum(axis=1)[:, None]
        js[ws.astype('float32') == 0] = 0
        used, indices = np.unique(tris.ravel(), return_inverse=True)
        for name, values in [('POSITION', pos), ('NORMAL', normals), ('TEXCOORD_0', np.asarray(self.uv)),
                             ('JOINTS_0', js), ('WEIGHTS_0', ws)]:
            g.replace_accessor(self.primitive['attributes'][name], values[used])
        g.replace_accessor(self.primitive['indices'], indices)
        self.primitive['material'] = material


class Pattern:
    """Sample the existing garment in its sewing UVs, including its skin weights."""

    def __init__(self, g, name):
        mesh = next(mesh for mesh in g.j['meshes'] if mesh['name'] == name)
        primitive = mesh['primitives'][0]
        attributes = primitive['attributes']
        triangles = g.read(primitive['indices']).reshape(-1, 3)
        self.points = g.read(attributes['POSITION'])[triangles]
        self.bones = np.array(g.j['skins'][0]['joints'])[g.read(attributes['JOINTS_0'])[triangles]]
        self.weights = g.read(attributes['WEIGHTS_0'])[triangles]
        uv = g.read(attributes['TEXCOORD_0'])[triangles].astype(float)
        self.first_u = uv[:, :, 0].min()
        self.uv = uv
        self.edges = self.project(uv)

    @staticmethod
    def project(triangles):
        origin = triangles[:, 0]
        ab = triangles[:, 1] - origin
        ac = triangles[:, 2] - origin
        det = ab[:, 0] * ac[:, 1] - ab[:, 1] * ac[:, 0]
        return origin, ab, ac, det

    @staticmethod
    def intersections(edges, query):
        origin, ab, ac, det = edges
        dx, dy = (query - origin).T
        significant = abs(det) > 1e-12
        b = np.divide(dx * ac[:, 1] - dy * ac[:, 0], det,
                      out=np.full_like(det, -2.), where=significant)
        c = np.divide(ab[:, 0] * dy - ab[:, 1] * dx, det,
                      out=np.full_like(det, -2.), where=significant)
        hits = np.flatnonzero((b >= -2e-5) & (c >= -2e-5) & (b + c <= 1.00002))
        return hits, np.stack([1-b-c, b, c], axis=-1)

    def sample(self, angle, row):
        query = np.array([self.first_u + (angle / TAU) % 1.0, row])
        hits, barycentric = self.intersections(self.edges, query)
        if len(hits) == 0:
            raise ValueError(f'Trim missed garment UV {query.tolist()}')
        face = hits[0]
        bary = barycentric[face]
        influences = {}
        for ids, weights, fraction in zip(self.bones[face], self.weights[face], bary):
            for bone, weight in zip(ids, weights):
                contribution = float(fraction * weight)
                if contribution > 0:
                    influences[bone] = influences.get(bone, 0.) + contribution
        return bary @ self.points[face], influences

    def radial_depth(self, angle, y, center_z):
        radial = np.array([sin(angle), cos(angle)])
        tangent = np.array([cos(angle), -sin(angle)])
        plane = self.points[:, :, [0, 2]] - [0, center_z]
        perpendicular = plane @ tangent
        xy = np.stack([perpendicular, self.points[:, :, 1]], axis=2)
        hits, bary = self.intersections(self.project(xy), np.array([0., y]))
        if len(hits) == 0:
            return -np.inf
        radius = plane[hits] @ radial
        return np.max(np.sum(radius * bary[hits], axis=1))


def mix_samples(a, b, t):
    point_a, weight_a = a
    point_b, weight_b = b
    weights = {bone: (1-t)*weight_a.get(bone, 0.) + t*weight_b.get(bone, 0.)
               for bone in weight_a.keys() | weight_b.keys()}
    return point_a*(1-t) + point_b*t, weights


def strip(surface, grid, reverse=False):
    indices = []
    for row_index, row in enumerate(grid):
        v = row_index / (len(grid) - 1)
        indices.append([surface.pt(point, (column / (len(row) - 1), v), weights)
                        for column, (point, weights) in enumerate(row)])
    for lower, upper in zip(indices, indices[1:]):
        for i in range(len(lower)-1):
            surface.quad(lower[i], lower[i+1], upper[i+1], upper[i], reverse)


def piping(surface, path, radius, sides=6):
    """Roll a small circular cord along the sewn edge using its actual weights."""
    rows = [[] for _ in range(sides+1)]
    for i, (point, weights) in enumerate(path):
        tangent = unit(path[min(i+1, len(path)-1)][0] - path[max(i-1, 0)][0])
        normal = unit(np.cross(tangent, [0., 1., 0.]))
        if np.linalg.norm(normal) < .1:
            normal = unit(np.cross(tangent, [1., 0., 0.]))
        up = unit(np.cross(tangent, normal))
        for k, row in enumerate(rows):
            angle = TAU * k / sides
            row.append((point + radius * (cos(angle)*normal + sin(angle)*up), weights))
    strip(surface, rows, reverse=True)


def color(g, name, rgb, shade, outline=0):
    def linear(channels):
        srgb = np.array(channels) / 255.
        return np.where(srgb <= .04045, srgb/12.92, ((srgb+.055)/1.055)**2.4).tolist()
    index, material = g.named_material(name)
    material['pbrMetallicRoughness']['baseColorFactor'] = [*linear(rgb), 1]
    toon = material['extensions']['VRMC_materials_mtoon']
    toon.update(shadeColorFactor=linear(shade), outlineWidthFactor=outline,
                outlineWidthMode='worldCoordinates' if outline else 'none')
    return index


def collar(g, torso, binding, crew, ivory, ecru, gold):
    top = Surface(g, 'Sofia • ivory rounded evening collar')
    facing = Surface(g, 'Sofia • collar underlap')
    cord = Surface(g, 'Sofia • antique gold collar piping')
    for side in (-1, 1):
        # The front pair opens beneath the brooch. The longest part of each
        # lobe falls over the clavicle, narrowing to a shallow collar at the nape.
        angles = np.linspace(.022, pi-.006, 53) * side
        # Project all three fitted garments along the direction that lifts the
        # silk off the chest. The knit rises over its seam before turning down;
        # its high point falls between the nominal collar stations.
        support = []
        for angle in angles:
            outward = unit([.6*sin(angle), 1., .75*cos(angle)])
            tangent = unit([cos(angle), 0., -sin(angle)])
            plane = np.stack([tangent, unit(np.cross(outward, tangent))], axis=1)
            envelope = [(Pattern.project(pattern.points @ plane), pattern.points @ outward)
                        for pattern in (torso, crew, binding)]
            support.append((outward, plane, envelope))
        upper_rows, facing_rows = [], []
        for layer, rows in [('facing', facing_rows), ('top', upper_rows)]:
            for width in (0., .12, .22, .34, .43, .47, .53, .58, .62, .70, .80, .90, 1.):
                row = []
                for angle, (outward, plane, envelope) in zip(angles, support):
                    front = max(0., cos(angle))
                    lobe = sin(min(abs(angle)/.58, 1.) * pi/2)**.90
                    armhole = np.clip((.975 - abs(angle)) / .24, 0., 1.)
                    armhole = armhole * armhole * (3 - 2*armhole)
                    hem = .065 + .222 * front**3 * (.23+.77*lobe) * armhole
                    hem += (.007 if layer == 'facing' else 0.)
                    # Following the cross-section through the raised crew seam
                    # keeps the separate collar seated when the shoulders move.
                    if width < .22:
                        sample = binding.sample(angle, .1399 * width/.22)
                    elif width < .47:
                        sample = crew.sample(angle, .1399 * (width-.22)/.25)
                    elif width < .62:
                        end = torso.sample(angle, .060)
                        sample = mix_samples(crew.sample(angle, .1399), end, (width-.47)/.15)
                    else:
                        sample = torso.sample(angle, .060 + (hem-.060)*(width-.62)/.38)
                    point, weights = sample
                    start_depth = point @ outward
                    front_depth = start_depth
                    for edges, depths in envelope:
                        hits, bary = Pattern.intersections(edges, point @ plane)
                        if len(hits):
                            intersections = np.sum(depths[hits] * bary[hits], axis=1)
                            local = intersections[intersections < start_depth + .022]
                            if len(local):
                                front_depth = max(front_depth, local.max())
                    lift = (.00225 if layer == 'top' else .0009) + .0012*sin(pi*width)
                    row.append((point + (front_depth-start_depth+lift)*outward, weights))
                rows.append(row)
        strip(top, upper_rows, reverse=side==1)
        strip(facing, facing_rows, reverse=side==1)
        piping(cord, upper_rows[-1], .0011)
        # The collar opens cleanly above the knot. Piping ends at its tips.
    facing.store(ecru)
    top.store(ivory)
    cord.store(gold)


def gem(surface, center, weights, radius_x, radius_y, height, slope, sides=12):
    """Faceted oval cabochon. Its axis follows the tilt of its mounting."""
    rows = []
    for radius, lift in [(1., 0.), (.95, .18), (.72, .74), (.25, 1.)]:
        row = []
        for angle in np.linspace(0, TAU, sides+1):
            dx, dy = radius_x*radius*cos(angle), radius_y*radius*sin(angle)
            row.append((center + [dx, dy, lift*height-slope*dy], weights))
        rows.append(row)
    strip(surface, rows)
    center_id = surface.pt(center+[0, 0, height*1.035], (.5, .5), weights)
    last_ring = len(surface.p)-sides-2
    for i in range(sides):
        surface.tris.append((last_ring+i, last_ring+i+1, center_id))


def silk_texture(g):
    height, width = 192, 384
    rows, columns = np.mgrid[:height, :width]
    roll = TAU * (columns+.5) / width
    cross = 2 * (rows+.5) / height - 1
    reach = (1-np.cos(roll))*.5
    folds = .20 + .80*np.sin(pi*np.minimum(1., reach*.94))
    # Two sharp folds emerge from the knot and soften as the ribbon fans out.
    ridge_a = -.29 + .18*reach + .11*np.sin(roll)
    ridge_b = .30 + .16*reach - .07*np.sin(roll)
    ridge = np.exp(-((cross-ridge_a)/(.07+.09*reach))**2)
    ridge += .75*np.exp(-((cross-ridge_b)/(.055+.09*reach))**2)
    valley = np.exp(-((cross-ridge_a-.16)/(.09+.12*reach))**2)
    valley += .65*np.exp(-((cross-ridge_b-.15)/(.09+.14*reach))**2)
    turn = np.exp(-((np.cos(roll)+.98)/.14)**2) * (1-cross**2)
    weave = .7*np.cos(columns*TAU/4) + .45*np.cos(rows*TAU/3)
    rgb = np.array([136,42,64]) + (folds*ridge)[:,:,None]*[42,22,24]
    rgb -= (folds*valley)[:,:,None]*[32,15,17]
    rgb += turn[:,:,None]*[16,10,8] + weave[:,:,None]
    material, _ = g.named_material('Sofia • garnet silk loop faces')
    g.replace_base_color_image(material, Image.fromarray(np.clip(rgb,0,255).round().astype('uint8')))
    return material


def amber_highlight(g, center, weights, rx, ry, slope):
    facets = Surface(g, 'Sofia • hand-cut amber facets')
    glint = Surface(g, 'Sofia • polished amber glint')
    def face(surface, vertices):
        ids = [surface.pt(center+[rx*x,ry*y,z-slope*ry*y], (.5,.5), weights)
               for x,y,z in vertices]
        surface.tris.append(tuple(ids))
    # The jewellery has an octagonal table. These two differently angled
    # cuts and a single reflected highlight sit inside the physical bezel.
    face(facets, [(-.77,.16,.0025), (-.50,.58,.00315), (-.28,.13,.0041)])
    face(facets, [(-.50,.58,.00315), (.00,.63,.0032), (-.28,.13,.0041)])
    face(glint, [(-.56,.27,.00378), (-.43,.47,.00385), (-.18,.47,.00415)])
    face(glint, [(-.56,.27,.00378), (-.18,.47,.00415), (-.38,.25,.00425)])
    facets.store(color(g,'Sofia • amber facet', (249,182,80), (218,135,54)))
    glint.store(color(g,'Sofia • amber polish', (255,238,185), (249,210,136)))


def bow(g, torso, wine, wine_edge, gold, amber):
    silk = Surface(g, 'Sofia • folded garnet silk bow')
    tails = Surface(g, 'Sofia • split garnet ribbon tails')
    selvage = Surface(g, 'Sofia • wine ribbon selvedge')
    bezel = Surface(g, 'Sofia • brooch gold setting')
    stone = Surface(g, 'Sofia • honey amber cabochon')
    anchor, weights = torso.sample(0, .16)
    center = np.array([0., anchor[1]+.008, anchor[2]+.0055])

    def front(x, y, relief):
        # Local tangent of the upper chest. The central silk and brooch use the
        # same anchor weights, keeping the knot closed in every shoulder pose.
        return center + [x, y, -.80*y - .0046*(x/.051)**2 + relief]

    for side in (-1, 1):
        rows = []
        for cross in np.linspace(-1, 1, 9):
            row = []
            for roll in np.linspace(0, TAU, 31):
                reach = (1-cos(roll))*.5
                x = side*(.004+.044*reach + (.0045-.008*cross**2)*reach**3)
                halfwidth = .003 + .0109*reach**.7
                y = .0070*reach + .0036*sin(roll) + halfwidth*cross
                # A rounded turnover returns the cloth behind each loop. The
                # centre crease is narrow at the knot and opens at the rim.
                relief = .0055 + .007*sin(roll) + .0032*(1-cross**2) + .0011*cos(TAU*cross)*reach
                row.append((front(x,y,relief),weights))
            rows.append(row)
        strip(silk, rows, reverse=side==1)
        piping(selvage, rows[0], .00072)
        piping(selvage, rows[-1], .00072)
        tail_rows = []
        for t in np.linspace(0, 1, 10):
            row = []
            for cross in np.linspace(-1, 1, 7):
                x = side*(.005 + .017*t + .004*sin(pi*t) + cross*(.003+.004*t))
                notch = .0055*(1-abs(cross))*t**7
                y = -.002 - (.038 if side == 1 else .032)*t + notch
                relief = .004 + .0018*sin(pi*t) + .0015*cos(pi*cross)*t
                row.append((front(x, y, relief), weights))
            tail_rows.append(row)
        strip(tails, tail_rows, reverse=side==1)
    gem(bezel, front(0,0,.014), weights, .0085,.0108,.0035,.80)
    gem(stone, front(0,0,.017), weights, .0057,.0080,.0039,.80)
    silk.store(silk_texture(g))
    tails.store(wine)
    selvage.store(wine_edge)
    bezel.store(gold)
    stone.store(amber)
    amber_highlight(g, front(0,0,.017), weights, .0057, .0080, .80)


def waist(g, band, torso, skirt, leather, gold, amber):
    sash = Surface(g, 'Sofia • cordovan evening sash')
    cord = Surface(g, 'Sofia • gold sash edging')
    clasp = Surface(g, 'Sofia • filigree waist fastening')
    stone = Surface(g, 'Sofia • amber waist fastening')
    rows = []
    for row_v in [.125, .118, .108, .042, .034, .028]:
        row = []
        for angle in np.linspace(0, TAU, 97):
            point, weights = band.sample(angle, row_v)
            radial = np.array([sin(angle), 0., cos(angle)])
            spine = np.array([0., point[1], .010])
            radius = (point-spine) @ radial
            outside = max(radius, torso.radial_depth(angle, point[1], .010),
                          skirt.radial_depth(angle, point[1], .010))
            bulge = .0016 if .034 <= row_v <= .118 else .0006
            row.append((point + radial*(outside-radius+bulge), weights))
        rows.append(row)
    strip(sash, rows)
    piping(cord, rows[1], .00080)
    piping(cord, rows[-2], .00080)
    center, weights = mix_samples(rows[1][0], rows[-2][0], .5)
    center += [0.,0.,.0026]
    # Two open oval gold loops read against the wine leather, with a central
    # amber stud. The back rim follows the actual belly of the waistband.
    for side in (-1, 1):
        path = []
        for angle in np.linspace(0, TAU, 37):
            x = side*(.0083 + .0107*cos(angle))
            y = .0052*sin(angle)
            path.append((center+[x, y, .0009-.002*(x/.022)**2 + .12*y], weights))
        piping(clasp, path, .00115)
    gem(clasp, center+[0,0,.0013], weights, .0042,.0052,.0018, -.12)
    gem(stone, center+[0,0,.0027], weights, .0028,.0038,.0015, -.12)
    sash.store(leather)
    cord.store(gold)
    clasp.store(gold)
    stone.store(amber)


def petticoat(g, skirt, ivory, ecru):
    flounce = Surface(g, 'Sofia • softly pleated ivory petticoat')
    hem = Surface(g, 'Sofia • petticoat turned hem')
    rows = []
    for drop, inset, fullness in [(-.011, -.014, .15), (.000, -.009, .5),
                                  (.010, -.006, .85), (.0185, -.003, 1.),
                                  (.0205, -.0035, 1.)]:
        row = []
        for angle in np.linspace(0, TAU, 193):
            point, weights = skirt.sample(angle, 1.)
            # Each gather and its hem share the exact outer panel weights at
            # this longitude, including its blend into both moving upper legs.
            pleat = .0037*cos(24*angle+.15*sin(4*angle))
            edge = .0015*cos(24*angle) + .0011*sin(6*angle)
            radial = np.array([sin(angle),0.,cos(angle)])
            position = point + radial*(inset+fullness*pleat) - [0.,drop+edge*fullness,0.]
            row.append((position,weights))
        rows.append(row)
    strip(flounce, rows[:-1], reverse=True)
    strip(hem, rows[-2:], reverse=True)
    flounce.store(ivory)
    hem.store(ecru)


def rebuild_evening_trim(g):
    torso = Pattern(g, 'Sofia • seamless relaxed-shoulder pullover')
    skirt = Pattern(g, 'Sofia • six-gore denim skirt')
    band = Pattern(g, 'Sofia • ribbed waistband')
    crew = Pattern(g, 'Sofia • ribbed crew neck')
    binding = Pattern(g, 'Sofia • inset cotton collar')
    ivory = color(g, 'Sofia • warm ivory silk', (246,236,215), (225,204,179))
    ecru = color(g, 'Sofia • shaded silk facing', (221,199,163), (182,151,119))
    gold = color(g, 'Sofia • antique gold braid', (220,178,99), (170,126,66))
    wine = color(g, 'Sofia • garnet grosgrain', (135,43,63), (84,25,43), .00020)
    wine_edge = color(g, 'Sofia • wine satin edge', (167,66,82), (111,39,60))
    leather = color(g, 'Sofia • cordovan sash leather', (105,48,56), (71,32,46))
    amber = color(g, 'Sofia • amber cabochon', (214,132,45), (157,80,25))
    collar(g, torso, binding, crew, ivory, ecru, gold)
    bow(g, torso, wine, wine_edge, gold, amber)
    waist(g, band, torso, skirt, leather, gold, amber)
    petticoat(g, skirt, ivory, ecru)
