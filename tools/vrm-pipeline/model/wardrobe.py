"""Sofia's original three-dimensional crewneck and paneled A-line skirt."""
from math import sin, cos, pi, atan2, exp
import numpy as np
from textiles import knit, denim, pullover, sleeve_knit

TAU = 2*pi


def unit(v):
    a = np.array(v, dtype=float)
    return a/max(1e-10, np.linalg.norm(a))


def linear_weights(y, stops):
    for (a, ba), (b, bb) in zip(stops, stops[1:]):
        if y <= b:
            t = float(np.clip((y-a)/(b-a), 0, 1))
            return {ba: 1-t, bb: t}
    return {stops[-1][1]: 1}


class Surface:
    def __init__(self, g, name):
        self.g, self.name = g, name
        self.p, self.uv, self.skin, self.tris = [], [], [], []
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
                ind = g.bones[joint] if isinstance(joint, str) else joint
                js[i, k] = self.joints.index(ind)
                ws[i, k] = weight
        ws /= ws.sum(axis=1)[:, None]
        # Discard unreferenced vertices in the two sleeve openings.
        used, tri = np.unique(tris.ravel(), return_inverse=True)
        attrs = {name: g.accessor(values[used], kind, typ, bounds=name == 'POSITION') for name, values, kind, typ in [
            ('POSITION', pos, 'VEC3', 5126), ('NORMAL', normals, 'VEC3',
                                              5126), ('TEXCOORD_0', np.array(self.uv), 'VEC2', 5126),
            ('JOINTS_0', js, 'VEC4', 5123), ('WEIGHTS_0', ws, 'VEC4', 5126)]}
        mesh = {'name': self.name, 'primitives': [
            {'attributes': attrs, 'indices': g.accessor(tri, 'SCALAR', 5123), 'material': material}]}
        mi = len(g.j['meshes'])
        g.j['meshes'].append(mesh)
        g.j['scenes'][g.j.get('scene', 0)]['nodes'].append(len(g.j['nodes']))
        g.j['nodes'].append({'name': self.name, 'mesh': mi, 'skin': 0})


def torso_weights(y, x=0):
    base = linear_weights(y, [(.9, 'hips'), (1.01, 'spine'), (1.14, 'chest'), (1.23, 'upperChest')])
    shoulder = np.clip((abs(x)-.065)/.085, 0, 1)*np.clip((y-1.16)/.11, 0, 1)*.58
    if shoulder:
        base = {k: v*(1-shoulder) for k, v in base.items()}
        base[('left' if x > 0 else 'right')+'UpperArm'] = shoulder
    return base


def sweater(g):
    knit_map = g.texture('Oatmeal • braided stockinette', pullover(), True)
    rib_map = g.texture('Oatmeal • narrow rib', knit(True), True)
    wool = g.material('Oatmeal knit', [1, 1, 1], [.78, .73, .69], knit_map, 0)
    rib = g.material('Ribbing', [1, 1, 1], [.77, .72, .69], rib_map, .00028)
    tee = g.material('Ivory undershirt binding', [.92, .85, .73], [.72, .67, .62], outline=.0002)
    # y, width, front reach, back reach; shoulder openings are cut out below the yoke.
    rows = [(.943, .129, .109, .089), (.956, .131, .111, .091), (.976, .134, .114, .092),
            (.981, .142, .126, .102), (.998, .151, .133, .11), (1.027, .146, .133, .106),
            (1.07, .137, .129, .103), (1.11, .132, .132, .097), (1.15, .134, .142, .090),
            (1.177, .138, .146, .086), (1.205, .146, .144, .083), (1.24, .155, .129, .082),
            (1.271, .161, .102, .077), (1.294, .159, .083, .069), (1.307, .149, .069, .062),
            (1.317, .113, .056, .056), (1.323, .083, .048, .052), (1.328, .061, .038, .048)]
    n = 64
    main = Surface(g, 'Sofia • seamless relaxed-shoulder pullover')
    rings = []
    for i, (y, rx, front, back) in enumerate(rows):
        ring = []
        for k in range(n+1):
            a = TAU*k/n
            c = cos(a)
            s = sin(a)
            depth = (front+back)*.5
            center = (front-back)*.5
            folds = (.0038*sin(8*a+(y-1)*10)+.0024*sin(11*a-y*13))*(.3+.7*exp(-((y-1.02)/.10)**2))
            Y = y
            if 9 <= i <= 14:
                # Round the four corners of the armhole into the gathered sleeve.
                edge = np.exp(-((abs(s)-.83)/.085)**2)
                Y += edge*(.004*np.exp(-((i-9)/1.1)**2)-.002*np.exp(-((i-14)/1.2)**2))
            if i > 13:
                Y -= max(0, c)*(.032*(i-13)/4)
            if i < 6:
                Y += .003*sin(3*a+1)+.002*sin(6*a+.3)
            X = (rx+folds)*s
            Z = center+(depth+folds)*c
            ring.append(main.pt((X, Y, Z), (.5+k/n, 1-(y-.94)/.40), torso_weights(Y, X)))
        rings.append(ring)
    low, high = 9, 14
    for i in range(len(rows)-1):
        for k in range(n):
            if low <= i < high and (10 <= k < 22 or 42 <= k < 54):
                continue
            main.quad(rings[i][k], rings[i][k+1], rings[i+1][k+1], rings[i+1][k])
    body_triangles = len(main.tris)
    # Both sleeves start exactly at the shoulder opening, so the yoke bends with the upper arm.

    def arm_skin(x, side):
        f = 'left' if side == 1 else 'right'
        return linear_weights(x, [(.125, 'upperChest'), (.185, f+'UpperArm'), (.275, f+'UpperArm'), (.38, f+'LowerArm'), (.56, f+'LowerArm')])
    for side, k0, k1 in [(1, 10, 22), (-1, 42, 54)]:
        edge = ([rings[low][k] for k in range(k0, k1)]+[rings[i][k1] for i in range(low, high)] +
                [rings[high][k] for k in range(k1, k0, -1)]+[rings[i][k0] for i in range(high, low, -1)])
        base = np.array([main.p[v] for v in edge])
        center = (base.min(0)+base.max(0))/2
        angles = np.arctan2((base[:, 1]-center[1])/.068, (base[:, 2]-center[2])/.069)
        sleeve = [(.191, .062, .062), (.219, .061, .062), (.24, .058, .057), (.263, .056, .054),
                  (.29, .052, .052), (.316, .052, .051), (.34, .053, .051), (.363, .053, .051),
                  (.39, .051, .050), (.42, .049, .046), (.45, .049, .046), (.47, .048, .044),
                  (.485, .048, .046), (.494, .044, .041), (.503, .034, .033), (.51, .030, .030),
                  (.525, .028, .028), (.539, .025, .025)]
        # The torso and sleeve have separate sewing/UV patterns. A coincident
        # edge shares normals and bone weights without interpolating across charts.
        prev = [main.pt(main.p[v], (idx/len(edge), 0), main.skin[v])
                for idx, v in enumerate(edge+[edge[0]])]
        for ax, ry, rz in sleeve:
            ring = []
            for idx, a in enumerate(list(angles)+[angles[0]]):
                sag = -.004-(ax-.20)*.012
                Y = 1.268+sag+ry*sin(a)
                Z = .004+.012*(ax-.20)/.34+rz*cos(a)
                gather = .0032*sin(a*5+.6+ax*40)*exp(-((ax-.47)/.09)**2)
                Y += gather*sin(a)
                Z += gather*cos(a)
                x = ax+.0025*cos(a*3+1)*exp(-((ax-.47)/.1)**2)
                ring.append(main.pt((side*x, Y, Z), (idx/len(edge), (ax-.143)/.397), arm_skin(ax, side)))
            for k in range(len(edge)):
                main.quad(prev[k], prev[k+1], ring[k+1], ring[k])
            prev = ring
    main.store(wool)
    shell = g.j['meshes'][-1]['primitives'][0]
    indices = g.read(shell['indices']).ravel()
    sleeve_mat = g.material('Oatmeal knit • gathered sleeve', [1, 1, 1], [.78, .73, .69],
                            g.texture('Sofia • gathered sleeve knit', sleeve_knit(), True), 0)
    for material in (wool, sleeve_mat):
        toon = g.j['materials'][material]['extensions']['VRMC_materials_mtoon']
        toon.update(shadingToonyFactor=.50, shadeColorFactor=[.83, .78, .75])
    arm = dict(shell, material=sleeve_mat, indices=g.accessor(indices[body_triangles*3:], 'SCALAR', 5123))
    shell['indices'] = g.accessor(indices[:body_triangles*3], 'SCALAR', 5123)
    g.j['meshes'][-1]['primitives'].append(arm)
    # Raised rib bands wrap the knitted shell at the hem and the inside of the neckline.

    def elliptical(name, rowdata, material):
        sf = Surface(g, name)
        rr = []
        for i, (y, rx, fr, bk, dip) in enumerate(rowdata):
            ring = []
            for k in range(n+1):
                a = TAU*k/n
                Y = y-dip*max(cos(a), 0)
                if y < 1.:
                    Y += .003*sin(3*a+1)+.002*sin(6*a+.3)
                x = rx*sin(a)
                z = (fr-bk)/2+(fr+bk)/2*cos(a)
                ring.append(sf.pt((x, Y, z), (k/n, (1-i/(len(rowdata)-1))*.14), torso_weights(Y, x)))
            rr.append(ring)
        for lo, hi in zip(rr, rr[1:]):
            for k in range(n):
                sf.quad(lo[k], lo[k+1], hi[k+1], hi[k])
        sf.store(material)
    elliptical('Sofia • ribbed waistband', [
               (.941, .130, .111, .091, 0), (.945, .132, .113, .093, 0), (.976, .138, .120, .099, 0), (.98, .139, .122, .099, 0)], rib)
    elliptical('Sofia • ribbed crew neck', [(1.325, .076, .048, .056, .03), (1.33, .073, .046, .054, .03),
                                            (1.337, .06, .035, .046, .028), (1.338, .057, .034, .044, .027)], rib)
    elliptical('Sofia • inset cotton collar', [(1.338, .057, .035, .045, .027), (1.34, .054, .032, .044, .025),
                                               (1.342, .049, .030, .043, .024)], tee)
    for side in (1, -1):
        sf = Surface(g, 'Sofia • '+('left' if side == 1 else 'right')+' ribbed cuff')
        rr = []
        for i, (x, rad) in enumerate([(.502, .0348), (.506, .032), (.52, .030), (.537, .0265), (.540, .026)]):
            row = []
            for k in range(33):
                a = TAU*k/32
                y = 1.264-(x-.2)*.012+rad*sin(a)
                z = .004+.012*(x-.20)/.34+rad*cos(a)
                row.append(sf.pt((side*x, y, z), (k/32*.28, i*.035), arm_skin(x, side)))
            rr.append(row)
        for lo, hi in zip(rr, rr[1:]):
            for k in range(32):
                sf.quad(lo[k], lo[k+1], hi[k+1], hi[k], side == 1)
        sf.store(rib)


def skirt(g):
    mat = g.material('Indigo denim • felled seams and ochre topstitch', [
                     1, 1, 1], [.72, .72, .78], g.texture('Sofia • indigo twill panels', denim(), True), .00062)
    sf = Surface(g, 'Sofia • six-gore denim skirt')
    n = 96
    profile = [(.425, .274, .188), (.43, .275, .188), (.445, .271, .186), (.468, .266, .181), (.50, .258, .175),
               (.54, .247, .164), (.59, .235, .153), (.65, .218, .145), (.71, .201, .138), (.77, .183, .128),
               (.83, .170, .124), (.88, .159, .127), (.92, .149, .118), (.95, .135, .106), (.969, .13, .100), (.975, .129, .098)]
    rr = []
    for y, rx, rz in profile:
        t = (y-.425)/.55
        ring = []
        for k in range(n+1):
            a = TAU*k/n
            fl = (1-t)**1.3*(.009*cos(8*a+.3)+.006*sin(5*a-.4)+.003*sin(13*a))
            x = (rx+fl)*sin(a)
            z = .01+(rz+fl)*cos(a)
            yy = y+(1-t)*(.006*cos(6*a+.3)+.003*sin(4*a-1))
            left = np.clip(.5+x/.22, 0, 1)
            mix = .45*(1-t)**.8
            weights = {'hips': 1-mix, 'leftUpperLeg': mix*left, 'rightUpperLeg': mix*(1-left)}
            ring.append(sf.pt((x, yy, z), (.5+k/n, 1-t), weights))
        rr.append(ring)
    for lo, hi in zip(rr, rr[1:]):
        for k in range(n):
            sf.quad(lo[k], lo[k+1], hi[k+1], hi[k])
    sf.store(mat)


def socks(g):
    """Build the folded rib bands directly around the source leg cross-sections."""
    mesh = next(m for m in g.j['meshes'] if m['name'].startswith('Body'))
    leg = mesh['primitives'][-1]
    vertices = g.read(leg['attributes']['POSITION'])
    faces = g.read(leg['indices']).reshape(-1, 3)
    tex = np.asarray(knit(True)).astype(float)
    tex = np.clip(tex+np.array([9, 17, 20]), 0, 255).astype('uint8')
    from PIL import Image
    mat = g.material('Sofia • folded cotton socks', [1, 1, 1], [.83, .78, .72],
                     g.texture('Sofia • ivory sock rib', Image.fromarray(tex), True), .00025)
    for sign, side in [(1, 'left'), (-1, 'right')]:
        rings = []
        sf = Surface(g, 'Sofia • '+side+' folded ankle sock')
        for i, (y, padding) in enumerate([(.155, .0008), (.158, .0025), (.165, .0023), (.171, .0015), (.177, .0034),
                                          (.181, .0038), (.185, .0028), (.187, .0017), (.1873, .0005)]):
            tri = vertices[faces]
            tri = tri[(tri[:, :, 0].mean(1)*sign > 0) & (tri[:, :, 1].min(1) <= y) & (tri[:, :, 1].max(1) >= y)]
            segments = []
            for t in tri:
                points = []
                for a, b in zip(t, np.roll(t, -1, axis=0)):
                    if (a[1] < y) != (b[1] < y):
                        points.append((a+(b-a)*(y-a[1])/(b[1]-a[1]))[[0, 2]])
                if len(points) == 2:
                    segments.append(points)
            seg = np.array(segments)
            center = (seg.min(axis=(0, 1))+seg.max(axis=(0, 1)))/2
            ring = []
            for k in range(33):
                a = TAU*k/32
                ray = np.array([sin(a), cos(a)])
                edges = seg[:, 1]-seg[:, 0]
                src = seg[:, 0]-center
                det = ray[0]*edges[:, 1]-ray[1]*edges[:, 0]
                with np.errstate(divide='ignore', invalid='ignore'):
                    dist = (src[:, 0]*edges[:, 1]-src[:, 1]*edges[:, 0])/det
                    t = (src[:, 0]*ray[1]-src[:, 1]*ray[0])/det
                good = (dist > 0) & (t >= -1.e-5) & (t <= 1.00001)
                radius = np.max(dist[good])+padding
                xx, zz = center+ray*radius
                ring.append(sf.pt((xx, y+.0007*cos(3*a), zz), (k/32*.32, i*.017), {side+'LowerLeg': 1}))
            rings.append(ring)
        for a, b in zip(rings, rings[1:]):
            for k in range(32):
                sf.quad(a[k], a[k+1], b[k+1], b[k])
        sf.store(mat)
