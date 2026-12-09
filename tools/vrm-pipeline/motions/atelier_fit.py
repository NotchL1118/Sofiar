"""Fit the eight body motions to the atelier cuffs, bow and skirt."""

from math import radians

from rig import add, blend_quaternions, inverse, lerp, product, rotation, sub, unit


def smoothstep(t):
    t = max(0., min(1., t))
    return t*t*t*(10. + t*(6.*t - 15.))


def lifted(t, start, raised, lowered, end):
    return smoothstep((t-start)/(raised-start)) * (1-smoothstep((t-lowered)/(end-lowered)))


def fit_arm(name, side, sign, t, arm, target, pole, hand):
    if name in ('think', 'crossed_arms'):
        from atelier_folded_arms import folded_arm
        return folded_arm(name, side, sign, t, arm, target, pole, hand)
    # Bend the elbow outward to keep the fingertips clear of the skirt.
    # The raised portion of a gesture follows its own wrist and elbow targets.
    strength = 1.
    if name == 'wave' and side == 'right':
        strength -= lifted(t, .015, .27, .77, .99)
    elif name == 'stretch':
        strength -= lifted(t, .045, .43, .69, .985)
    elif name == 'flinch':
        strength -= lifted(t, .025, .21, .28, .76)
    wrist = add(target, (sign*.135*arm*strength, .20*arm*strength, .025*arm*strength))
    elbow_blend = 1. if name == 'flinch' else strength
    elbow = lerp(pole, (sign, -.35, .10), elbow_blend)
    return wrist, elbow, hand


def hanging_target(name, side, sign, t, arm, target, pole, hand):
    # Seat the wrists beside the skirt and direct the bend of the elbows
    # backward, letting the front silhouette fall naturally below each shoulder.
    wrist = add(target, (sign * .0247 * arm, .17445 * arm, -.22504 * arm))
    return wrist, (sign * .81133, -.38, -1.80477), hand


def relax_arms(name, t, parents, rest, pose, body_pose):
    if name in ('crossed_arms', 'think'):
        return
    # The breathing loop and sigh retain their measured hand/shoulder motion.
    source = name if name in ('drowsy', 'sigh') else 'idle'
    phase = t if name in ('idle', 'sigh', 'drowsy') else 0.
    home = body_pose(source, phase, parents, rest, hanging_target)
    for side, sign in (('left', 1), ('right', -1)):
        upper, lower, hand = (side + joint for joint in ('UpperArm', 'LowerArm', 'Hand'))
        # Rotate the sleeve around the real humerus, compensating at the elbow
        # so the palm and wrist keep the intended position and facing.
        twist = radians(-108.37 if side == 'left' else 92.07)
        axis = unit(sub(rest[lower], rest[upper]))
        q = rotation(axis, twist)
        home[upper] = product(home[upper], q)
        home[lower] = product(inverse(q), home[lower])
        standing = 1.
        if name == 'wave' and side == 'right':
            standing -= lifted(t, 0., .20, .77, 1.)
        elif name == 'stretch':
            standing -= lifted(t, 0., .32, .71, 1.)
        elif name == 'flinch':
            standing -= lifted(t, 0., .145, .60, 1.)
        for bone in (upper, lower, hand):
            pose[bone] = blend_quaternions(pose[bone], home[bone], standing)
