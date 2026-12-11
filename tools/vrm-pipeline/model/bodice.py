"""A set-in-sleeve bodice cut on the dress form.

The torso grid keeps the embroidery's sewing coordinates: U runs around the body from the
centre back, V down the pattern. Each armhole is a real opening in that grid and the
sleeve shares its edge loop, so cloth around the shoulder bends over rings of quads.
"""
from math import pi

import numpy as np
from scipy import sparse
from scipy.sparse.linalg import spsolve

TAU = 2*pi
COLUMNS, ROWS = 96, 24
# Armhole opening on the left half (centre front is column 0, left side column 24).
HOLE = dict(first=16, last=32, top=3, bottom=12)
LOOP = 2*(HOLE['last']-HOLE['first'] + HOLE['bottom']-HOLE['top'])
WAIST = 1.020
EASE = .0055


def smoothstep(t):
    t = np.clip(t, 0, 1)
    return t*t*(3-2*t)


def armhole_loop():
    """Grid vertices around the left opening: along the top, down the back, underarm, up the front."""
    a, b, top, bottom = HOLE['first'], HOLE['last'], HOLE['top'], HOLE['bottom']
    return ([(top, c) for c in range(a, b)] + [(r, b) for r in range(top, bottom)] +
            [(bottom, c) for c in range(b, a, -1)] + [(r, a) for r in range(bottom, top, -1)])


def mirrored(column):
    return (-column) % COLUMNS


def arm_angles():
    """Angle about the arm for every loop vertex; zero is up, positive turns to the front."""
    span = HOLE['last']-HOLE['first']
    return TAU*(span/2 - np.arange(LOOP))/LOOP


def armhole_points(form):
    phi = arm_angles()
    # The seam crosses the shoulder point and swings out around the armpit.
    out = .093 + .017*smoothstep((1-np.cos(phi))/2)
    start = np.stack([out, np.full(LOOP, 1.222), np.full(LOOP, .002)], 1)
    direction = np.stack([0*phi, np.cos(phi), np.sin(phi)], 1)
    return form.cast(start, direction, np.full(LOOP, EASE))


def neckline(form):
    angle = TAU*np.arange(COLUMNS)/COLUMNS
    x, z = .052*np.sin(angle), -.001 + .041*np.cos(angle)
    start = np.stack([x, np.full(COLUMNS, 1.225), z], 1)
    return form.cast(start, np.tile([0., 1., 0.], (COLUMNS, 1)), np.full(COLUMNS, EASE))


def waistline(form, y=WAIST, ease=EASE):
    angle = TAU*np.arange(COLUMNS)/COLUMNS
    start = np.tile([0., y, .036], (COLUMNS, 1))
    return form.cast(start, np.stack([np.sin(angle), 0*angle, np.cos(angle)], 1), np.full(COLUMNS, ease))


def torso(form):
    a, b, top, bottom = HOLE['first'], HOLE['last'], HOLE['top'], HOLE['bottom']
    ids = np.arange((ROWS+1)*COLUMNS).reshape(ROWS+1, COLUMNS)
    used = np.ones(ids.shape, bool)
    used[top+1:bottom, a+1:b] = False
    used[top+1:bottom, COLUMNS-b+1:COLUMNS-a] = False
    quads = []
    for r in range(ROWS):
        for c in range(COLUMNS):
            hole = top <= r < bottom and (a <= c < b or COLUMNS-b <= c < COLUMNS-a)
            if not hole:
                n = (c+1) % COLUMNS
                quads.append((ids[r, c], ids[r+1, c], ids[r+1, n], ids[r, n]))
    quads = np.array(quads)
    p = np.zeros((ids.size, 3))
    fixed = np.zeros(ids.size, bool)
    p[ids[0]], p[ids[-1]] = neckline(form), waistline(form)
    fixed[ids[0]] = fixed[ids[-1]] = True
    for (r, c), q in zip(armhole_loop(), armhole_points(form)):
        p[ids[r, c]] = q
        p[ids[r, mirrored(c)]] = q*[-1, 1, 1]
        fixed[ids[r, c]] = fixed[ids[r, mirrored(c)]] = True

    edges = np.unique(np.sort(np.concatenate([quads[:, [0, 1]], quads[:, [1, 2]], quads[:, [2, 3]], quads[:, [3, 0]]]), 1), axis=0)
    n = ids.size
    link = sparse.coo_matrix((np.ones(len(edges)), edges.T), (n, n)).tocsr()
    link = link + link.T
    degree = np.asarray(link.sum(1)).ravel()
    average = sparse.diags(1/np.maximum(degree, 1)) @ link
    live = used.ravel() & ~fixed
    # A membrane stretched between the sewn edges gives the first drape.
    system = (sparse.eye(n) - average)[live][:, live]
    p[live] = spsolve(system.tocsc(), average[live][:, fixed] @ p[fixed])
    p[live] = outward_seat(form, p[live])
    for _ in range(400):
        p[live] += .6*((average @ p)[live] - p[live])
        p[live] = form.seat(p[live], EASE, 1)
    p[live] = form.seat(p[live], EASE, 4)
    return p, ids, used, quads, average, fixed


def outward_seat(form, p):
    core = np.stack([p[:, 0]*.25, np.clip(p[:, 1], 1.0, 1.235), .03+0*p[:, 0]], 1)
    d = p-core
    return form.cast(core, d/np.linalg.norm(d, axis=1)[:, None], np.full(len(p), EASE), .4)


RINGS = 34
CUFF = .520


def sleeve(form, loop_points):
    """A gathered sleeve head narrowing to the elbow and filling again above the cuff.

    Ring zero is the armhole itself, shared vertex for vertex with the bodice."""
    phi = arm_angles()
    # Rings crowd the shoulder and elbow, where the cloth has to bend.
    s = np.linspace(0, 1, RINGS+1)
    density = 1 + 1.1*np.exp(-(s/.16)**2) + .9*np.exp(-((s-.53)/.10)**2)
    travel = np.concatenate([[0], np.cumsum((density[1:]+density[:-1])/2)])
    travel /= travel[-1]
    centre_x = np.array([.10, .16, .24, .322, .40, .48, .56])
    centre_y = np.array([1.232, 1.2365, 1.2365, 1.2355, 1.2365, 1.2360, 1.2340])
    centre_z = np.array([.000, -.001, -.001, -.004, .002, .010, .016])
    rings = np.zeros((RINGS+1, LOOP, 3))
    rings[0] = loop_points
    up, front = np.cos(phi), np.sin(phi)
    for r in range(1, RINGS+1):
        t = travel[r]
        x = loop_points[:, 0] + (CUFF-loop_points[:, 0])*t
        along = (x-.10)/(CUFF-.10)
        cy, cz = np.interp(x, centre_x, centre_y), np.interp(x, centre_x, centre_z)
        radius = np.interp(along, [0, .10, .22, .38, .53, .70, .86, .955, 1.],
                           [.0430, .0475, .0440, .0385, .0385, .0420, .0455, .0400, .0290])
        # The head rises over the shoulder; gathers fade out before the elbow.
        crown = smoothstep((up+.15)/1.15)
        radius = radius + .0050*crown*np.exp(-((along-.085)/.085)**2)
        # Little cloth lies between the arm and the ribs.
        radius = radius - .0100*smoothstep(-up/.8)*np.exp(-((along-.21)/.17)**2)
        gather = np.exp(-((along-.05)/.11)**2)*crown + .9*np.exp(-((along-.97)/.085)**2)
        radius = radius*(1 + .022*gather*np.cos(13*phi))
        # Gravity and wear: cloth settles below the arm and breaks softly at the elbow.
        radius = radius + .0022*np.maximum(0, -up)*np.sin(pi*np.clip(along, 0, 1))
        radius = radius + .0016*np.exp(-((along-.53)/.07)**2)*np.cos(TAU*(along-.53)/.045)*np.maximum(0, front)
        # Wrists are wider than deep, so the gathered end settles into an oval.
        oval = smoothstep((along-.90)/.10)
        free = np.stack([x, cy + radius*(1-.10*oval)*up, cz + radius*(1+.07*oval)*front], 1)
        # Leave the seam in the direction of the bodice before rounding into a tube.
        straight = loop_points.copy()
        straight[:, 0] = x
        blend = smoothstep((x-loop_points[:, 0])/.052)[:, None]
        rings[r] = straight*(1-blend) + free*blend
    # Relax the first rings against their neighbours to remove the kink at the seam.
    for _ in range(12):
        inner = rings[1:8]
        around = (np.roll(inner, 1, 1)+np.roll(inner, -1, 1))/2
        rings[1:8] = .55*inner + .25*(rings[0:7]+rings[2:9])/2 + .20*around
    return rings, travel


def grid_quads(rows, columns, closed=True):
    r, c = np.mgrid[:rows, :columns]
    n = (c+1) % columns if closed else c+1
    stride = columns if closed else columns+1
    return np.stack([r*stride+c, (r+1)*stride+c, (r+1)*stride+n, r*stride+n], -1).reshape(-1, 4)
