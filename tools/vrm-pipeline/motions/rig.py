"""Normalized VRM 1.0 (+Z forward) reference rig and rotation math; metres, xyzw."""
from math import atan2, cos, radians, sin, sqrt
import json
import struct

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


def reference():
    parents = {}
    points = {}

    def bone(name, parent, xyz):
        parents[name] = parent
        points[name] = xyz

    bone("hips", None, (0, .88, 0))
    for name, parent, y in (("spine", "hips", 1.01), ("chest", "spine", 1.16),
                            ("upperChest", "chest", 1.29), ("neck", "upperChest", 1.39),
                            ("head", "neck", 1.45)):
        bone(name, parent, (0, y, 0))
    for side, s in (("left", 1), ("right", -1)):
        def limb(name, parent, x, y, z=0):
            bone(side + name, parent, (s*x, y, z))
        limb("Eye", "head", .034, 1.54, .08)
        limb("Shoulder", "upperChest", .058, 1.337)
        limb("UpperArm", side+"Shoulder", .167, 1.35)
        limb("LowerArm", side+"UpperArm", .422, 1.35)
        limb("Hand", side+"LowerArm", .655, 1.35)
        limb("UpperLeg", "hips", .08, .855)
        limb("LowerLeg", side+"UpperLeg", .08, .47)
        limb("Foot", side+"LowerLeg", .08, .09)
        limb("Toes", side+"Foot", .08, .034, .132)
        for digit, z, size in (("Index", .027, 1), ("Middle", .008, 1.09),
                               ("Ring", -.012, 1.01), ("Little", -.03, .83)):
            parent = side+"Hand"
            for phalanx, x in (("Proximal", .072), ("Intermediate", .106), ("Distal", .128)):
                limb(digit + phalanx, parent, .655 + x*size, 1.35, z)
                parent = side+digit+phalanx
        parent = side+"Hand"
        for phalanx, x, z in (("Metacarpal", .028, .021), ("Proximal", .049, .042),
                              ("Distal", .064, .057)):
            limb("Thumb"+phalanx, parent, .655+x, 1.35, z)
            parent = side+"Thumb"+phalanx
    return parents, points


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
    parents, _ = reference()
    return parents, {name: points[mapping[name]['node']] for name in parents}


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
