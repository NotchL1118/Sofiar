"""Normalized VRM 1.0 (+Z forward) reference rig and rotation math; metres, xyzw."""
from math import atan2, cos, radians, sin, sqrt
import json
import struct
from pathlib import Path

ZERO = (0., 0., 0.)
IDENTITY = (0., 0., 0., 1.)
FORWARD = (0., 0., 1.)
PALM = (0., -1., 0.)


def add(a, b):
    return tuple(x + y for x, y in zip(a, b, strict=True))


def sub(a, b):
    return tuple(x - y for x, y in zip(a, b, strict=True))


def mul(v, k):
    return tuple(x * k for x in v)


def dot(a, b):
    return sum(x*y for x, y in zip(a, b, strict=True))


def cross(a, b):
    x, y, z = a
    u, v, w = b
    return (y*w - z*v, z*u - x*w, x*v - y*u)


def norm(v):
    return sqrt(dot(v, v))


def unit(v):
    return mul(v, 1/norm(v))


def lerp(a, b, t):
    return add(a, mul(sub(b, a), t))


def project(v, axis):
    return sub(v, mul(axis, dot(v, axis)))


def product(a, b):
    av, bv = a[:3], b[:3]
    return (*add(add(mul(av, b[3]), mul(bv, a[3])), cross(av, bv)), a[3]*b[3] - dot(av, bv))


def inverse(q):
    return (*mul(q[:3], -1), q[3])


def rotate(q, v):
    c = mul(cross(q[:3], v), 2)
    return add(v, add(mul(c, q[3]), cross(q[:3], c)))


def rotation(axis, angle):
    return (*mul(axis, sin(angle/2)), cos(angle/2))


def euler(pitch=0, yaw=0, roll=0):
    x, y, z = (radians(n) for n in (pitch, yaw, roll))
    return product(rotation((0, 1, 0), y), product(rotation((1, 0, 0), x), rotation((0, 0, 1), z)))


def from_to(a, b):
    a, b = unit(a), unit(b)
    cosine = dot(a, b)
    if cosine < -0.999999999:
        ortho = (0, 1, 0) if abs(a[1]) < .8 else (0, 0, 1)
        return (*unit(cross(a, ortho)), 0.)
    return unit((*cross(a, b), 1 + cosine))


def frame(long_axis, twist_axis, direction, twist_direction):
    """Map both the longitudinal axis and a perpendicular reference onto the posed limb."""
    q = from_to(long_axis, direction)
    axis = unit(direction)
    a = unit(project(rotate(q, twist_axis), axis))
    b = unit(project(twist_direction, axis))
    return product(rotation(axis, atan2(dot(axis, cross(a, b)), dot(a, b))), q)


def blend_quaternions(a, b, t):
    if dot(a, b) < 0:
        b = mul(b, -1)
    # Normalized shortest-arc interpolation is sufficient for an eased hand target.
    return unit(lerp(a, b, t))


# Each row defines a bone, its parent and its local bind offset in metres.
# The shared authoring rig gives the eight body clips a stable retargeting basis.
with Path(__file__).with_name('authoring_rig.json').open(encoding='utf-8') as rig_file:
    authoring_joints = json.load(rig_file)
HUMAN_PARENTS = {name: parent for name, parent, *_ in authoring_joints}
BODY_BIND_OFFSETS = {name: offset for name, _, *offset in authoring_joints}


def model_reference(path):
    """Flatten the model's real bind transforms to a VRMA rest rig with identity rotations."""
    with path.open('rb') as f:
        magic, version, _size, length, chunk = struct.unpack('<4sIII4s', f.read(20))
        if (magic, version, chunk) != (b'glTF', 2, b'JSON'):
            raise ValueError(f'Not a GLB: {path}')
        doc = json.loads(f.read(length))
    nodes = doc['nodes']
    mapping = doc['extensions']['VRMC_vrm']['humanoid']['humanBones']
    points = {}
    index_parent = {child: i for i, node in enumerate(nodes) for child in node.get('children', ())}
    required = set()
    for joint in mapping.values():
        i = joint['node']
        while i is not None and i not in required:
            required.add(i)
            i = index_parent.get(i)

    def visit(i, xyz, q, scale):
        if i not in required:
            return
        node = nodes[i]
        if 'matrix' in node:
            raise ValueError('VRM humanoid bind rig requires TRS nodes')
        p = add(xyz, rotate(q, mul(node.get('translation', ZERO), scale)))
        quat = product(q, node.get('rotation', IDENTITY))
        sx, sy, sz = node.get('scale', (1, 1, 1))
        if max(abs(sx - sy), abs(sx - sz)) > 1e-5:
            raise ValueError(f'Nonuniform rest scale at {node.get("name", i)}')
        points[i] = p
        for child in node.get('children', ()):
            visit(child, p, quat, scale*sx)

    for root in doc['scenes'][doc.get('scene', 0)]['nodes']:
        visit(root, ZERO, IDENTITY, 1.)
    return HUMAN_PARENTS, {name: points[mapping[name]['node']] for name in HUMAN_PARENTS}


def pose_fk(parents, rest, pose):
    """Return posed world positions and rotations for the normalized reference skeleton."""
    positions, rotations = {}, {}
    for name, parent in parents.items():
        if parent is None:
            positions[name] = rest[name]
            rotations[name] = pose.get(name, IDENTITY)
            continue
        positions[name] = add(positions[parent], rotate(rotations[parent], sub(rest[name], rest[parent])))
        rotations[name] = product(rotations[parent], pose.get(name, IDENTITY))
    return positions, rotations


def solve_arm(rest, pose, side, shoulder, wrist, elbow_pole, hand_rotation):
    """Two-bone IK in the moving shoulder frame; spread forearm twist toward the palm."""
    upper, lower, hand = (side + b for b in ('UpperArm', 'LowerArm', 'Hand'))
    a = sub(rest[lower], rest[upper])
    b = sub(rest[hand], rest[lower])
    upper_len, lower_len = norm(a), norm(b)
    axis = unit(wrist)
    dist = min(upper_len + lower_len - 0.001, max(abs(upper_len - lower_len) + 0.001, norm(wrist)))
    wrist = mul(axis, dist)
    along = (upper_len**2 - lower_len**2 + dist**2)/(2*dist)
    offset = sqrt(max(0., upper_len**2 - along**2))
    elbow = add(mul(axis, along), mul(unit(project(elbow_pole, axis)), offset))
    forearm = sub(wrist, elbow)
    upper_q = frame(a, FORWARD, elbow, forearm)
    # The reference direction at the elbow remains in the same hinge plane.
    lower_q = frame(b, FORWARD, forearm, mul(elbow, -1))
    axis = unit(forearm)
    old_normal = unit(project(rotate(lower_q, PALM), axis))
    new_normal = project(rotate(hand_rotation, PALM), axis)
    if norm(new_normal) > .15:
        new_normal = unit(new_normal)
        twist = atan2(dot(axis, cross(old_normal, new_normal)), dot(old_normal, new_normal))
        lower_q = product(rotation(axis, .62 * twist), lower_q)
    pose[upper] = product(inverse(shoulder), upper_q)
    pose[lower] = product(inverse(upper_q), lower_q)
    pose[hand] = product(inverse(lower_q), hand_rotation)
