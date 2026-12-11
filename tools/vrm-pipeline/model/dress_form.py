"""Sofia's body as a dress form: a smooth fitting surface and her original skin weights."""
from pathlib import Path

import numpy as np
from scipy import ndimage
from scipy.spatial import ConvexHull, cKDTree

STEP = .0025
ORIGIN = np.array([-.14, .82, -.17])
NECK = 1.284
EXTENT = np.array([.72, .52, .34])


class DressForm:
    """Cloth spans hollows of the body, so the fitting surface is its morphological closing.

    Everything is measured on the left half and mirrored, which keeps the garment symmetrical.
    """

    def __init__(self, path=Path(__file__).with_name('body_form.npz')):
        data = np.load(path)
        self.points = data['points'].astype(float)
        self.triangles = data['triangles'].astype(int)
        self.bones = [str(b) for b in data['bones']]
        self.weights = np.zeros((len(self.points), len(self.bones)))
        np.add.at(self.weights, (np.arange(len(self.points))[:, None], data['joints']), data['weights'])
        # Cloth hangs over the bust; it must not swing with the skin's own spring bones.
        chest = self.bones.index('J_Bip_C_UpperChest')
        for i, bone in enumerate(self.bones):
            if 'Bust' in bone:
                self.weights[:, chest] += self.weights[:, i]
                self.weights[:, i] = 0
        self.mirror = [self.bones.index(b.replace('_L_', '_#_').replace('_R_', '_L_').replace('_#_', '_R_'))
                       for b in self.bones]
        drape = np.zeros((*data['skirt_weights'].shape[:2], len(self.bones)))
        drape[:, :, data['skirt_bones']] = data['skirt_weights']
        self.skirt = {'points': data['skirt_points'].astype(float), 'v': data['skirt_v'].astype(float), 'weights': drape}
        self._sample_skin()
        self._measure()

    def _sample_skin(self):
        corners = self.points[self.triangles]
        n = 5
        bary = np.array([(i, j, n-i-j) for i in range(n+1) for j in range(n+1-i)]) / n
        self.skin_tree = cKDTree(np.einsum('kc,tcd->tkd', bary, corners).reshape(-1, 3))
        self.skin_weights = np.einsum('kc,tcb->tkb', bary, self.weights[self.triangles]).reshape(-1, len(self.bones))

    def _measure(self):
        size = np.rint(EXTENT/STEP).astype(int)
        xs, ys, zs = (ORIGIN[k] + STEP*np.arange(size[k]) for k in range(3))
        # Ray parity along z. A small offset keeps rays away from the symmetric vertex columns.
        toggles = np.zeros((*size[:2], size[2]+1), 'i4')
        for a, b, c in self.points[self.triangles]:
            lo = np.minimum(np.minimum(a, b), c)
            hi = np.maximum(np.maximum(a, b), c)
            i0, i1 = np.searchsorted(xs + 1.7e-5, [lo[0], hi[0]])
            j0, j1 = np.searchsorted(ys + 2.3e-5, [lo[1], hi[1]])
            if i0 == i1 or j0 == j1:
                continue
            gx, gy = np.meshgrid(xs[i0:i1] + 1.7e-5, ys[j0:j1] + 2.3e-5, indexing='ij')
            det = (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])
            if abs(det) < 1e-14:
                continue
            v = ((gx-a[0])*(c[1]-a[1]) - (gy-a[1])*(c[0]-a[0])) / det
            w = ((b[0]-a[0])*(gy-a[1]) - (b[1]-a[1])*(gx-a[0])) / det
            hit = (v >= 0) & (w >= 0) & (v+w <= 1)
            if not hit.any():
                continue
            depth = a[2] + v*(b[2]-a[2]) + w*(c[2]-a[2])
            k = np.clip(np.ceil((depth-ORIGIN[2])/STEP).astype(int), 0, size[2])
            i, j = np.nonzero(hit)
            np.add.at(toggles, (i+i0, j+j0, k[i, j]), 1)
        solid = (np.cumsum(toggles, axis=2)[:, :, :-1] % 2).astype(bool)
        solid = ndimage.binary_opening(ndimage.binary_fill_holes(solid), iterations=1)
        # End the form at the base of the neck, like a tailor's stand. Otherwise the closing
        # climbs the throat and lifts the neckline away from the shoulders.
        solid[:, ys > NECK] = False

        # Taut cloth bridges the bust and the small of the back in each cross-section.
        torso = np.abs(xs) <= .105
        for j in np.flatnonzero(ys < 1.19):
            i, k = np.nonzero(solid[:, j] & torso[:, None])
            outline = np.concatenate([np.stack([xs[i], zs[k]], 1), np.stack([-xs[i], zs[k]], 1)])
            if len(outline) > 8:
                hull = ConvexHull(outline).equations
                grid = np.stack(np.meshgrid(xs, zs, indexing='ij'), -1)
                solid[:, j] |= np.all(grid @ hull[:, :2].T + hull[:, 2] <= 1e-9, axis=-1)

        def outside(mask):
            return ndimage.distance_transform_edt(~mask) * STEP

        def closing(mask, radius):
            grown = outside(mask) <= radius
            return ndimage.distance_transform_edt(grown) * STEP > radius

        filled = closing(solid, .045)
        field = outside(filled) - ndimage.distance_transform_edt(filled)*STEP
        self.field = ndimage.gaussian_filter(field, .006/STEP)
        self.gradient = np.stack(np.gradient(self.field, STEP), axis=-1)

    def _lookup(self, grid, p):
        q = np.array(p, float)
        q[..., 0] = np.abs(q[..., 0])
        return ndimage.map_coordinates(grid, ((q-ORIGIN)/STEP).reshape(-1, 3).T, order=1,
                                       mode='nearest').reshape(q.shape[:-1])

    def distance(self, p):
        return self._lookup(self.field, p)

    def normal(self, p):
        n = np.stack([self._lookup(self.gradient[..., k], p) for k in range(3)], axis=-1)
        n[..., 0] *= np.where(np.asarray(p)[..., 0] < 0, -1, 1)
        return n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-9)

    def seat(self, p, ease, rounds=4):
        """Move points along the surface normal until they float `ease` metres off the form."""
        p = np.array(p, float)
        for _ in range(rounds):
            p -= (self.distance(p) - ease)[..., None] * self.normal(p)
        return p

    def cast(self, start, direction, ease, reach=.3):
        """First crossing of the eased surface, walking outwards from inside the body."""
        t = np.arange(0, reach, .0005)
        path = start[..., None, :] + t[:, None]*direction[..., None, :]
        gap = self.distance(path) - np.asarray(ease)[..., None]
        first = np.argmax(gap >= 0, axis=-1)
        if not np.all(np.take_along_axis(gap, first[..., None], -1) >= 0):
            raise ValueError('Cast never left the dress form')
        return start + t[first][..., None]*direction

    def skin(self, p, neighbours=12):
        d, i = self.skin_tree.query(p, k=neighbours)
        near = 1/(d+.002)**2
        w = np.einsum('...k,...kb->...b', near/near.sum(-1, keepdims=True), self.skin_weights[i])
        return w / w.sum(-1, keepdims=True)
