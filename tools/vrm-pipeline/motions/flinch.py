"""Sofia recoils, brings her forearms up, then releases back into her standing pose."""
from math import cos, radians

from atelier_fit import envelope
from rig import dot, euler, inverse, norm, pose_fk, product, sub


SIDES = (('left', 1), ('right', -1))


def articulate(pose, side, sign, upper_lift, upper_spread, forearm_lift, forearm_spread):
    """Lift the humerus and forearm from rest in the chest's sagittal plane."""
    shoulder, upper, lower = (side + bone for bone in ('Shoulder', 'UpperArm', 'LowerArm'))
    rest_upper = pose[upper]
    rest_lower = product(rest_upper, pose[lower])
    raised_upper = product(euler(-upper_lift, 0., sign * upper_spread), rest_upper)
    raised_lower = product(euler(-forearm_lift, 0., sign * forearm_spread), rest_lower)
    pose[upper] = product(inverse(pose[shoulder]), raised_upper)
    pose[lower] = product(inverse(raised_upper), raised_lower)


def fingers(pose, side, sign, amount):
    for finger, curl in (('Index', 6.), ('Middle', 10.), ('Ring', 14.), ('Little', 18.)):
        for joint, share in (('Proximal', 1.), ('Intermediate', .83), ('Distal', .53)):
            bone = side + finger + joint
            pose[bone] = product(pose[bone], euler(roll=-sign * curl * share * amount))


def flinch(pose, t):
    recoil = envelope(t, 0., .13, .24, .65)
    tuck = envelope(t, .015, .18, .34, .76)
    exhale = envelope(t, .36, .65, .71, .98)
    pose.update(
        spine=euler(-5.2 * recoil + 1.8 * exhale, -1.8 * recoil),
        chest=euler(-4.5 * recoil + 2.8 * exhale, -3.8 * recoil, 2.3 * recoil),
        upperChest=euler(-1.8 * recoil, -1.7 * recoil),
        neck=euler(13.5 * tuck + 1.8 * exhale, 5.8 * tuck, -4.2 * tuck),
    )
    for side, sign in SIDES:
        # The right hand recoils first. The elbows stay low while the forearms
        # fold towards the sternum, then the fingers release before the hands drop.
        delay = .027 if side == 'left' else 0.
        guard = envelope(t, .015 + delay, .230 + delay, .325 + delay, .91 + delay)
        elbow = envelope(t, .020 + delay, .255 + delay, .36 + delay, .975)
        shoulder = envelope(t, .004 + delay, .15 + delay, .28 + delay, .68 + delay)
        pose[side + 'Shoulder'] = euler(0., -sign * 6.5 * shoulder, sign * 8. * shoulder)
        articulate(pose, side, sign, (14. if sign > 0 else 20.) * guard, 4. * guard,
                   (119. if sign > 0 else 128.) * elbow, -(42. if sign > 0 else 47.) * elbow)
        fingers(pose, side, sign, .65 * envelope(t, .04 + delay, .21 + delay, .32, .65))
    return pose


def verify_flinch(frames, parents, rest, require):
    points = [pose_fk(parents, rest, frame)[0] for frame in frames]
    guard = points[round(.30 * (len(points) - 1))]
    held_frame = round(.34 * (len(points) - 1))
    held = points[held_frame]
    min_dot = cos(radians(15.) / 2.)
    for side, _ in SIDES:
        shoulder, elbow, wrist = (side + bone for bone in ('UpperArm', 'LowerArm', 'Hand'))
        require(all(p[shoulder][1] - p[elbow][1] > .14 for p in points), side + ' elbow flares upward')
        require(guard[wrist][1] - guard[elbow][1] > .12, side + ' forearm guards chest')
        require(guard['chest'][1] < guard[wrist][1] < guard[shoulder][1] + .025, side + ' guard height')
        require(guard[wrist][2] - guard['chest'][2] > .08, side + ' guard stays in front of chest')
        require(abs(held[wrist][1] - guard[wrist][1]) < .025, side + ' holds the recoil')

        wrist_steps = [norm(sub(b[wrist], a[wrist])) for a, b in zip(points, points[1:])]
        require(max(wrist_steps) < .065, side + ' wrist trajectory jumps')
        require(max(wrist_steps[held_frame:]) < .65 * max(wrist_steps[:held_frame]),
                side + ' should release more slowly than it recoils')
        for bone in (shoulder, elbow, wrist):
            require(all(abs(dot(a[bone], b[bone])) > min_dot for a, b in zip(frames, frames[1:])),
                    bone + ' rotation jumps')
