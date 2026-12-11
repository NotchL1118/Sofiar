"""Cut and sew the gown: bodice with set-in sleeves, skirt, waistband, neck finish, cuffs and collar."""
from math import pi

import numpy as np
from scipy import sparse

from bodice import (COLUMNS, CUFF, EASE, HOLE, LOOP, RINGS, ROWS, TAU, armhole_loop, armhole_points,
                    grid_quads, mirrored, neckline, sleeve, smoothstep, torso, waistline)
from dress_form import DressForm

# The sash covers this band; bodice, waistband and skirt share weights that depend only on height.
WAISTBAND = (1.046, 1.005)
SKIRT_TOP = 1.030


def vertex_normals(points, quads):
    """Area-weighted normals, welded across every UV and material seam."""
    tri = np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])
    face = np.cross(points[tri[:, 1]]-points[tri[:, 0]], points[tri[:, 2]]-points[tri[:, 0]])
    place, welded = np.unique(points.round(6), axis=0, return_inverse=True)
    total = np.zeros(place.shape)
    for k in range(3):
        np.add.at(total, welded.ravel()[tri[:, k]], face)
    total /= np.maximum(np.linalg.norm(total, axis=1, keepdims=True), 1e-12)
    return total[welded.ravel()]


def sew(g, form, name, points, uv, weights, panels):
    """Store one garment. `panels` lists the quads of each material in primitive order."""
    mesh, = (m for m in g.j['meshes'] if m['name'] == name)
    skeleton = [g.j['nodes'][n]['name'] for n in g.j['skins'][0]['joints']]
    joint_of = np.array([skeleton.index(b) for b in form.bones])
    top = np.argsort(-weights, axis=1, kind='stable')[:, :4]
    ws = np.take_along_axis(weights, top, 1)
    ws = np.where(ws < .004, 0, ws)
    ws /= ws.sum(1, keepdims=True)
    js = np.where(ws.astype('f4') > 0, joint_of[top], 0)
    normals = vertex_normals(points, np.concatenate(panels))
    attributes = mesh['primitives'][0]['attributes']
    for key, values in [('POSITION', points), ('NORMAL', normals), ('TEXCOORD_0', uv), ('JOINTS_0', js), ('WEIGHTS_0', ws)]:
        g.replace_accessor(attributes[key], values)
    for primitive, quads in zip(mesh['primitives'], panels, strict=True):
        if primitive['attributes'] != attributes:
            raise ValueError('Panels of a garment must share their vertices')
        g.replace_accessor(primitive['indices'], np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]], 1).reshape(-1, 3))


class Waist:
    """Skin weights as a function of height alone, so stacked layers bend together."""

    def __init__(self, form):
        self.y = np.linspace(.90, 1.16, 53)
        rows = []
        for y in self.y:
            w = form.skin(waistline(form, y, .002)).mean(0)
            w = (w + w[form.mirror])/2
            # Only the spine shapes a waist; stray thigh influence would pull the sash apart.
            keep = np.array([b.startswith('J_Bip_C_') for b in form.bones])
            rows.append(w*keep/(w*keep).sum())
        self.rows = np.array(rows)

    def __call__(self, y):
        return np.stack([np.interp(y, self.y, self.rows[:, k]) for k in range(self.rows.shape[1])], -1)


def mirror_weights(form, w):
    return w[..., form.mirror]


def blouse(g, form, waist):
    p, ids, used, quads, average, _ = torso(form)
    seam = armhole_points(form)
    rings, travel = sleeve(form, seam)
    sleeve_points = rings.reshape(-1, 3)
    n, m = len(p), len(sleeve_points)
    everything = np.concatenate([p, sleeve_points, sleeve_points*[-1, 1, 1]])
    tube = grid_quads(RINGS, LOOP)
    # Weld both sleeves to the armholes while the weights relax over the whole garment.
    weld = np.arange(n+2*m)
    for k, (r, c) in enumerate(armhole_loop()):
        weld[n+k] = ids[r, c]
        weld[n+m+k] = ids[r, mirrored(c)]
    faces = weld[np.concatenate([quads, tube+n, tube+n+m])]
    edges = np.unique(np.sort(np.concatenate([faces[:, [i, (i+1) % 4]] for i in range(4)]), 1), axis=0)
    link = sparse.coo_matrix((np.ones(len(edges)), edges.T), (n+2*m,)*2).tocsr()
    link = link+link.T
    mean = sparse.diags(1/np.maximum(np.asarray(link.sum(1)).ravel(), 1)) @ link
    present = np.unique(faces)
    weights = np.zeros((n+2*m, len(form.bones)))
    weights[present] = form.skin(everything[present])
    for _ in range(14):
        weights[present] = .5*weights[present] + .5*(mean @ weights)[present]
    # Loose cloth turns an elbow in a wider arc than the joint inside it.
    elbow = np.exp(-((np.abs(everything[:, 0])-.322)/.055)**4)[:, None]
    elbow[:n] = 0
    for _ in range(26):
        weights[present] = (weights + .6*elbow*(mean @ weights - weights))[present]
    t = smoothstep((1.115-everything[:, 1])/.060)[:, None]
    weights[:n] = weights[:n]*(1-t[:n]) + waist(everything[:n, 1])*t[:n]
    # Both halves are the same pattern piece.
    half = ids[:, (-np.arange(COLUMNS)) % COLUMNS].ravel()
    weights[:n] = (weights[:n] + mirror_weights(form, weights[half]))/2
    left = (weights[n:n+m] + mirror_weights(form, weights[n+m:]))/2
    weights[n:n+m], weights[n+m:] = left, mirror_weights(form, left)
    weights = weights[weld]

    # Lay out the sewing pattern: duplicate the column at each seam.
    out_p, out_uv, out_w, sleeve_quads = [], [], [], []
    # V follows the true cloth length down the centre front.
    drop = np.linalg.norm(np.diff(p[ids[:, 0]], axis=0), axis=1)
    v = np.concatenate([[0], np.cumsum(drop)])/drop.sum()
    columns = np.arange(COLUMNS+1)
    grid = ids[:, columns % COLUMNS]
    out_p.append(p[grid].reshape(-1, 3))
    out_w.append(weights[:n][grid].reshape(-1, weights.shape[1]))
    out_uv.append(np.stack(np.broadcast_arrays(.5+columns/COLUMNS, v[:, None]), -1).reshape(-1, 2))
    q = grid_quads(ROWS, COLUMNS, closed=False)
    a, b, top, bottom = HOLE['first'], HOLE['last'], HOLE['top'], HOLE['bottom']
    r, c = np.divmod(np.arange(len(q)), COLUMNS)
    hole = (r >= top) & (r < bottom) & (((c >= a) & (c < b)) | ((c >= COLUMNS-b) & (c < COLUMNS-a)))
    # The collar stand covers the raw neck edge except where its two halves part at the throat.
    tucked = (r == 0) & (c >= 4) & (c < COLUMNS-4)
    body_quads = q[~hole & ~tucked]
    base = len(out_p[0])
    start = LOOP//2 + (HOLE['last']-HOLE['first'])//2
    order = (start + np.arange(LOOP+1)) % LOOP
    for offset, flip in [(n, False), (n+m, True)]:
        index = offset + np.arange(m).reshape(RINGS+1, LOOP)[:, order]
        out_p.append(everything[index].reshape(-1, 3))
        out_w.append(weights[index].reshape(-1, weights.shape[1]))
        out_uv.append(np.stack(np.broadcast_arrays(.1+np.arange(LOOP+1)/LOOP, travel[:, None]), -1).reshape(-1, 2))
        s = grid_quads(RINGS, LOOP, closed=False) + base
        sleeve_quads.append(s[:, ::-1] if flip else s)
        base += (RINGS+1)*(LOOP+1)
    points, uv, weights = map(np.concatenate, (out_p, out_uv, out_w))
    sleeves = np.concatenate(sleeve_quads)
    used_ids, flat = np.unique(np.concatenate([body_quads, sleeves]), return_inverse=True)
    flat = flat.reshape(-1, 4)
    panels = [flat[:len(body_quads)], flat[len(body_quads):]]
    sew(g, form, 'Sofia • seamless relaxed-shoulder pullover', points[used_ids], uv[used_ids], weights[used_ids], panels)


def tube(rows):
    """Stack rings (already closed) into a strip with outward faces for downward rows."""
    return grid_quads(len(rows)-1, rows.shape[1]-1, closed=False)


def ring(points):
    return np.concatenate([points, points[:1]])


def skirt(g, form, waist):
    """Carry the skirt up to the natural waist and let it round over the hips into its old folds."""
    data = form.skirt
    old, v = data['points'], data['v']
    angle = TAU*np.linspace(0, 1, 97)
    direction = np.stack([np.sin(angle), 0*angle, np.cos(angle)], 1)
    hem_y = old[:, :, 1].mean(1)
    rows, weights = [], []
    for i, t in enumerate(v):
        y = SKIRT_TOP + (hem_y[-1]-SKIRT_TOP)*t
        # Same longitude of the old drape at this new height.
        drape = np.stack([np.interp(-y, -hem_y, old[:, c, k]) for c in range(97) for k in (0, 2)]).reshape(97, 2)
        old_w = np.stack([np.interp(-y, -hem_y, data['weights'][:, c, b]) for c in range(97)
                          for b in range(len(form.bones))]).reshape(97, -1)
        point = np.concatenate([drape[:, :1], np.full((97, 1), y), drape[:, 1:]], 1)
        if t == 1:
            point = old[-1].copy()
        elif y < .60:
            point[:, 1] += np.stack([np.interp(-y, -hem_y, old[:, c, 1]-hem_y) for c in range(97)])
        if y > .74:
            ease = np.interp(y, [.74, .86, .97, SKIRT_TOP], [.030, .017, .0095, .0075])
            fitted = form.cast(np.tile([0., y, .012 + .022*smoothstep((y-.88)/.12)], (97, 1)), direction, np.full(97, ease), .30)
            mix = smoothstep((y-.74)/.14)
            point = point*(1-mix) + fitted*mix
        rows.append(point)
        s = smoothstep((y-.905)/.06)
        weights.append(old_w*(1-s) + waist(np.full(97, y))*s)
    rows = np.array(rows)
    # Fair the new profile without disturbing the hem.
    for _ in range(6):
        rows[1:9] = .5*rows[1:9] + .25*(rows[:8]+rows[2:10])
    uv = np.stack(np.broadcast_arrays(np.linspace(.5, 1.5, 97), v[:, None]), -1)
    sew(g, form, 'Sofia • six-gore denim skirt', rows.reshape(-1, 3), uv.reshape(-1, 2),
        np.concatenate(weights), [tube(rows)])


def waistband(g, form, waist):
    """Inner belt under the sash. Its UV rows are the guide from which the sash is wrapped."""
    v = np.array([0., .035, .07, .105, .14])
    y = np.interp(v, [0, .14], WAISTBAND)
    rows = np.array([ring(waistline(form, h, EASE+.0010)) for h in y])
    uv = np.stack(np.broadcast_arrays(np.linspace(0, 1, 97), v[:, None]), -1)
    sew(g, form, 'Sofia • ribbed waistband', rows.reshape(-1, 3), uv.reshape(-1, 2), waist(rows[:, :, 1]).reshape(-1, len(form.bones)), [tube(rows)])


def neck_finish(g, form):
    """A ribbed stay sits under the collar roll; an ivory lining closes the gap to her neck."""
    base = neckline(form)
    angle = TAU*np.arange(COLUMNS)/COLUMNS
    inward = -np.stack([np.sin(angle), 0*angle, np.cos(angle)], 1)
    chest = np.zeros((COLUMNS, len(form.bones)))
    chest[:, form.bones.index('J_Bip_C_UpperChest')] = 1
    w = form.skin(base)*.5 + chest*.5
    w = (w + mirror_weights(form, w[(-np.arange(COLUMNS)) % COLUMNS]))/2
    for name, profile in [
            ('Sofia • ribbed crew neck', [(-.0010, -.0040), (-.0014, -.0040), (-.0018, -.0046), (-.0026, -.0070)]),
            ('Sofia • inset cotton collar', [(.0120, -.0030), (.0082, .0035), (.0054, .0076)])]:
        rows = np.array([ring(base + inward*i + [0, lift, 0]) for i, lift in profile])
        v = np.linspace(0, .14, len(profile))
        uv = np.stack(np.broadcast_arrays(np.linspace(0, 1, 97), v[:, None]), -1)
        sew(g, form, name, rows.reshape(-1, 3), uv.reshape(-1, 2), np.tile(ring(w), (len(profile), 1)), [tube(rows)])


def cuffs(g, form):
    phi = TAU*np.linspace(0, 1, 33)
    centre = np.array([0, 1.2335, .0172])
    profile = [(CUFF-.006, .0265, .0315), (CUFF-.001, .0262, .0310), (CUFF+.014, .0236, .0288),
               (CUFF+.029, .0232, .0284), (CUFF+.031, .0208, .0258)]
    v = np.linspace(0, .14, len(profile))
    uv = np.stack(np.broadcast_arrays(np.linspace(0, .28, 33), v[:, None]), -1)
    for side, sign in (('left', 1), ('right', -1)):
        rows = np.array([np.stack([np.full(33, x), centre[1]+a*np.sin(phi), centre[2]+b*np.cos(phi)], 1) for x, a, b in profile])
        w = np.zeros((rows.shape[0]*33, len(form.bones)))
        w[:, form.bones.index(f'J_Bip_{side[0].upper()}_LowerArm')] = 1
        quads = tube(rows)
        rows = rows*[sign, 1, 1]
        sew(g, form, f'Sofia • {side} ribbed cuff', rows.reshape(-1, 3), uv.reshape(-1, 2), w, [quads[:, ::-1] if sign < 0 else quads])


def trim_hidden_skin(g, form):
    """Drop the skin that the gown always covers, so no pose can push it through the cloth."""
    for mesh in g.j['meshes']:
        for primitive in mesh['primitives']:
            if g.j['materials'][primitive['material']]['name'] != 'F00_000_00_Body_00_SKIN':
                continue
            p = g.read(primitive['attributes']['POSITION'])
            faces = g.read(primitive['indices']).reshape(-1, 3)
            c = p[faces].mean(1)
            throat = (c[:, 0]/.056)**2 + ((c[:, 2]+.001)/.047)**2 < 1
            arm = (np.abs(c[:, 0]) > .10) & (np.abs(c[:, 0]) < CUFF-.012)
            trunk = (np.abs(c[:, 0]) <= .10) & (c[:, 1] > .86) & ~(throat & (c[:, 1] > 1.235)) & (c[:, 1] < 1.30)
            g.replace_accessor(primitive['indices'], faces[~(arm & (c[:, 1] > 1.1) | trunk)])


def cut_gown(g):
    form = DressForm()
    waist = Waist(form)
    blouse(g, form, waist)
    skirt(g, form, waist)
    waistband(g, form, waist)
    neck_finish(g, form)
    cuffs(g, form)
    trim_hidden_skin(g, form)
    return form
