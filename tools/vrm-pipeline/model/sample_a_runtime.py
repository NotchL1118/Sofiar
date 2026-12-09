"""Additive runtime bindings for the VRM 1.0 conversion of VRoid AvatarSample_A."""
from copy import deepcopy

import numpy as np
from PIL import Image


def _blush(g, node, mesh, skin, iris, world):
    # Eye joints pivot behind the eyeballs. Use the actual rendered irises to
    # locate the cheeks and scale the paint to this face's pupil separation.
    def world_points(primitive):
        p = g.read(primitive['attributes']['POSITION'])
        return p @ world[node][:3, :3].T + world[node][:3, 3]

    eyes = world_points(iris)[np.unique(g.read(iris['indices']))]
    mid_x = world[g.bones['head']][0, 3]
    centers = [eyes[eyes[:, 0] < mid_x].mean(0), eyes[eyes[:, 0] > mid_x].mean(0)]
    distance = np.linalg.norm(centers[1] - centers[0])
    if not np.isfinite(distance) or distance <= 0:
        raise ValueError('Could not locate the two rendered irises on Sample A')
    x, y, z = ((world_points(skin) - np.mean(centers, axis=0)) / distance).T
    # Each cheek samples the same small texture in mirror image. Limit the
    # duplicate surface to face triangles inside the eye-to-mouth region.
    u, v = (abs(x) - .69) / .68 + .5, .5 - (y + .36) / .28
    tris = g.read(skin['indices']).reshape(-1, 3)
    mask = (u[tris].max(1) >= 0) & (u[tris].min(1) <= 1)
    mask &= (v[tris].max(1) >= 0) & (v[tris].min(1) <= 1) & (z[tris].min(1) > -.43)
    if not mask.any():
        raise ValueError('No cheek triangles inside the face paint region')

    yy, xx = (np.indices((160, 256)) + .5) / np.array([160, 256])[:, None, None] * 2 - 1
    rim = np.maximum(0, 1 - xx**2 - yy**2)
    paint = .43 * rim**2
    for center in (-.35, -.13, .09, .31):
        paint += .34 * np.exp(-((xx - center - .12*yy) / .036)**2 - (yy / .28)**4) * rim
    rgba = np.empty((160, 256, 4), dtype='uint8')
    rgba[:, :, :3] = (233, 117, 105)
    rgba[:, :, 3] = np.rint(255 * np.clip(paint, 0, 1))
    tex = g.texture('Sofia • blush', Image.fromarray(rgba))
    material = g.material('Sofia • independent cheek flush', [1, 1, 1], [.94, .84, .80], tex, 0)
    mat = g.j['materials'][material]
    mat.update(alphaMode='BLEND', doubleSided=False)
    mat['pbrMetallicRoughness']['baseColorFactor'][3] = 0
    mat['extensions']['VRMC_materials_mtoon']['renderQueueOffsetNumber'] = 1

    # Reuse all original skin weights and expression targets, including blinks
    # and the mouth, so the decal follows speech and asymmetric facial poses.
    layer = deepcopy(skin)
    attributes = layer['attributes']
    offset = g.read(attributes['NORMAL']) * (.004 * distance)
    attributes['POSITION'] = g.accessor(g.read(attributes['POSITION']) + offset, 'VEC3', bounds=True)
    attributes['TEXCOORD_0'] = g.accessor(np.column_stack((u, v)), 'VEC2')
    layer['indices'] = g.accessor(tris[mask], 'SCALAR', g.j['accessors'][skin['indices']]['componentType'])
    layer['material'] = material
    mesh['primitives'].append(layer)
    return {'materialColorBinds': [{'material': material, 'type': 'color', 'targetValue': [1, 1, 1, 1]}]}


def _shoulders(g, world):
    # Sample A already has fitted spheres on the head, neck, upper chest and
    # upper arms. Its narrow ends use the same 10 mm hit radius as broad roots.
    physics = g.j['extensions']['VRMC_springBone']
    head_tree = set()
    def collect(index):
        head_tree.add(index)
        for child in g.j['nodes'][index].get('children', []):
            collect(child)
    collect(g.bones['head'])
    hair = [s for s in physics['springs'] if s['joints'][0]['node'] in head_tree]
    if not hair:
        raise ValueError('Sample A is missing its head hair springs')
    for spring in hair:
        joints = spring['joints']
        if len(joints) >= 3:
            # Radius applies at the child end of this segment. Narrow the
            # pointed tips where they pass between the neck and collar.
            tip = joints[-2]
            tip['hitRadius'] *= .16
    for side in ('left', 'right'):
        shoulder = g.bones[side + 'Shoulder']
        # Express a small clavicle capsule in the parent shoulder's coordinates.
        shoulder_to_arm = np.linalg.solve(world[shoulder], world[g.bones[side + 'UpperArm']][:, 3])[:3]
        capsule = {'offset': (.44 * shoulder_to_arm).tolist(), 'tail': (.94 * shoulder_to_arm).tolist(),
                   'radius': .36 * np.linalg.norm(shoulder_to_arm)}
        collider = len(physics['colliders'])
        physics['colliders'].append({'node': shoulder, 'shape': {'capsule': capsule}})
        group = len(physics['colliderGroups'])
        physics['colliderGroups'].append({'name': 'Sofia • ' + side + ' clavicle', 'colliders': [collider]})
        for spring in hair:
            spring.setdefault('colliderGroups', []).append(group)


def apply_runtime(g):
    """Extend the converted sample's native presets, lookAt, rig and springs."""
    expressions = g.vrm['expressions']
    node = expressions['preset']['happy']['morphTargetBinds'][0]['node']
    mesh = g.j['meshes'][g.j['nodes'][node]['mesh']]
    names = mesh['extras']['targetNames']
    def expression(weights):
        return {'morphTargetBinds': [
            {'node': node, 'index': next(i for i, n in enumerate(names) if n.endswith(suffix)), 'weight': weight}
            for suffix, weight in weights]}

    def primitive(tag):
        return next(p for p in mesh['primitives'] if tag in g.j['materials'][p['material']]['name'])

    world = g.matrices()
    custom = expressions.setdefault('custom', {})
    custom.update(shy=expression([('BRW_Sorrow', .34), ('EYE_Natural', .24), ('MTH_Up', .20)]),
                  sleepy=expression([('EYE_Close', .62), ('BRW_Sorrow', .11)]),
                  smug=expression([('EYE_Joy_R', .38), ('BRW_Fun', .31), ('MTH_Up', .54)]),
                  blush=_blush(g, node, mesh, primitive('Face_00_SKIN'), primitive('EyeIris'), world))
    if 'neutral' not in expressions['preset']:
        expressions['preset']['neutral'] = expression([('ALL_Neutral', 1)])
    _shoulders(g, world)
