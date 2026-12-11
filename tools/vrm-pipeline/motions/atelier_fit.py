"""Pose Sofia's resting arms."""

from rig import IDENTITY, from_to, inverse, product, rotate, sub


def smoothstep(t):
    t = max(0., min(1., t))
    return t*t*t*(10. + t*(6.*t - 15.))


def envelope(t, start, raised, lowered, end):
    return smoothstep((t-start)/(raised-start)) * (1-smoothstep((t-lowered)/(end-lowered)))


def pose_arm(side, sign, rest, pose):
    shoulder = pose[side + 'Shoulder']
    upper, lower, hand = (side + joint for joint in ('UpperArm', 'LowerArm', 'Hand'))
    # Lower the upper arm from its bind direction without twisting it. Let the
    # forearm fall slightly forward and the palm follow the forearm.
    upper_swing = from_to(sub(rest[lower], rest[upper]), (sign * .35, -1., 0.))
    forearm_direction = rotate(inverse(upper_swing), (sign * .36, -1., .20))
    lower_swing = from_to(sub(rest[hand], rest[lower]), forearm_direction)
    # The shoulder can rise and fall with a breath while the arm hangs down.
    upper_local = product(inverse(shoulder), upper_swing)
    for bone, hanging in ((upper, upper_local), (lower, lower_swing), (hand, IDENTITY)):
        pose[bone] = hanging
