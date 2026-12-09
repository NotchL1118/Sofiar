"""Seven interactive gestures authored against Sofia’s standing pose and costume rig."""

import json
import struct
from math import asin, atan2, cos, degrees, isfinite, pi, sin, sqrt

from rig import (
    FORWARD,
    IDENTITY,
    PALM,
    ZERO,
    add,
    blend_quaternions,
    dot,
    euler,
    frame,
    from_to,
    inverse,
    lerp,
    mul,
    norm,
    pose_fk,
    product,
    project,
    rotate,
    rotation,
    solve_arm,
    sub,
    unit,
)

DURATIONS = {
    "peek": 5.6,
    "nod": 1.5,
    "shake_head": 1.8,
    "tilt_head": 2.2,
    "headpat_enjoy": 2.2,
    "shy_fidget": 2.6,
    "cheer": 2.2,
}
SIDES = (("left", 1), ("right", -1))
TAU = 2 * pi


def smooth(t):
    t = min(1.0, max(0.0, t))
    return t * t * t * (10 + t * (-15 + 6 * t))


def keys(t, points):
    for (a, x), (b, y) in zip(points, points[1:]):
        if t <= b:
            return x + (y - x) * smooth((t - a) / (b - a))
    return points[-1][1]


def held(t, arrive, leave):
    return smooth(t / arrive) * (1 - smooth((t - leave) / (1 - leave)))


def read_idle_pose(data):
    """Read the baked first frame including float32 rounding and static fingers."""
    magic, version, size, json_size, tag = struct.unpack_from("<4sIII4s", data)
    if (magic, version, size, tag) != (b"glTF", 2, len(data), b"JSON"):
        raise ValueError("Invalid idle.vrma header")
    doc = json.loads(data[20 : 20 + json_size])
    reference = doc["extensions"]["VRMC_vrm_animation"]["humanoid"]["humanBones"]
    bones = {value["node"]: name for name, value in reference.items()}
    # The flattened reference has identity rotations. Rotation tracks are
    # normalized-bone rotations as three-vrm-animation will play them.
    if any(n.get("rotation", list(IDENTITY)) != list(IDENTITY) or "matrix" in n for n in doc["nodes"]):
        raise ValueError("Expected a flat reference rig for idle")
    result = {}
    (animation,) = doc["animations"]
    for channel in animation["channels"]:
        target = channel["target"]
        if target["path"] != "rotation":
            raise ValueError("Idle should have only normalized rotations")
        key = animation["samplers"][channel["sampler"]]["output"]
        accessor = doc["accessors"][key]
        if (accessor["componentType"], accessor["type"]) != (5126, "VEC4"):
            raise ValueError("Expected floating-point idle quaternions")
        view = doc["bufferViews"][accessor["bufferView"]]
        offset = 28 + json_size + view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        result[bones[target["node"]]] = unit(struct.unpack_from("<4f", data, offset))
    for name in ("neck", "leftUpperArm", "rightLowerArm", "leftHand", "rightIndexDistal"):
        if name not in result:
            raise ValueError("Missing idle rotation: " + name)
    return result


def upper_body(name, t):
    """Neck initiates each gesture; head, shoulders and thorax contribute distinct amounts."""
    pulse = TAU * t
    rotation = {"head": IDENTITY}
    height = ZERO
    effort = 0.0
    if name == "peek":
        inhale, sway = sin(pulse), cos(pulse + 0.48)
        rotation.update(
            spine=euler(6.1 + 0.8 * inhale, 0.8 * sway, 1.4 * sway),
            chest=euler(5.4 + 0.7 * inhale, -1.2 * sway, 0.45 * sway),
            upperChest=euler(2.1 - 0.5 * inhale),
            neck=euler(3.5 + 0.75 * inhale, -2.8 + 2 * sway, 0.8 * sway),
            head=euler(-8.2 + 0.55 * inhale, -1.9 + 2.6 * sway, -1.1 + 0.85 * sway),
        )
        height = (0.0065 * sway, -0.0047 + 0.0018 * inhale, -0.004 + 0.001 * sway)
        effort = 1.0
    elif name == "nod":
        swing = keys(
            t, [(0, 0), (0.105, -2.6), (0.285, 15.2), (0.462, -2.5), (0.671, 12.7), (0.832, -1.4), (1, 0)]
        )
        rotation.update(head=euler(0.58 * swing), neck=euler(0.34 * swing), chest=euler(0.08 * swing))
    elif name == "shake_head":
        swing = keys(t, [(0, 0), (0.215, -20.2), (0.474, 19.1), (0.705, -12.4), (0.865, 4.1), (1, 0)])
        lift = 1 - cos(TAU * t)
        rotation.update(
            head=euler(-0.60 * lift, 0.60 * swing, -0.055 * swing),
            neck=euler(-0.34 * lift, 0.34 * swing, -0.022 * swing),
            chest=euler(0, 0.06 * swing),
        )
    elif name == "tilt_head":
        tilt = keys(t, [(0, 0), (0.105, -0.06), (0.394, 1), (0.649, 1), (0.782, 0.76), (1, 0)])
        rotation.update(
            head=euler(-2.8 * tilt, 4.5 * tilt, -14.5 * tilt),
            neck=euler(-0.65 * tilt, 2.4 * tilt, -7.9 * tilt),
            chest=euler(0.6 * tilt, 0, -1.35 * tilt),
            leftShoulder=euler(0, -1.7 * tilt, 4.5 * tilt),
        )
    elif name == "headpat_enjoy":
        nestle = held(t, 0.32, 0.70)
        rub = keys(t, [(0, 0), (0.28, -0.23), (0.435, 1), (0.615, -0.72), (0.759, 0.20), (1, 0)])
        rotation.update(
            head=euler(2.1 * nestle + 2.7 * rub, 3.3 * rub, 10 * nestle + 2.8 * rub),
            neck=euler(1.8 * nestle + 1.1 * rub, 1.5 * rub, 6.2 * nestle + 1.8 * rub),
            upperChest=euler(1.5 * nestle, 0.7 * rub, 1.4 * nestle),
        )
        for side, sign in SIDES:
            rotation[side + "Shoulder"] = euler(0, -sign * 3.2 * nestle, -sign * 3.4 * nestle)
    elif name == "shy_fidget":
        effort = held(t, 0.36, 0.70)
        sway = sin(TAU * (t - 0.14) * 1.12) * effort
        rotation.update(
            spine=euler(2.8 * effort, 0.8 * sway, 1.8 * sway),
            chest=euler(2.1 * effort, 0.9 * sway, 1.3 * sway),
            neck=euler(5.6 * effort, -2.4 * effort, 1.6 * sway),
            head=euler(5.2 * effort, -2.3 * effort, 1.55 * sway),
        )
    elif name == "cheer":
        effort = held(t, 0.31, 0.73)
        dip = keys(t, [(0, 0), (0.135, 1), (0.335, 0), (0.480, 0.58), (0.640, 0.07), (0.77, 0.33), (1, 0)])
        lift = keys(
            t, [(0, 0), (0.13, -0.48), (0.333, 1), (0.488, -0.18), (0.650, 0.61), (0.797, 0.11), (1, 0)]
        )
        rotation.update(
            spine=euler(3.2 * dip - 2 * lift),
            chest=euler(2.3 * dip - 2.1 * lift, 0, 0.9 * lift),
            neck=euler(2.3 * dip - 2.1 * lift, 0, -0.65 * lift),
            head=euler(1.9 * dip - 2.4 * lift),
        )
        height = (0.0022 * lift, -0.015 * dip, -0.0038 * dip)
    return rotation, height, effort


def plant_feet(rest, pose, side, delta):
    """Bend the knees with the hip shift while retaining both sole positions and orientations."""
    upper, lower, foot = (side + b for b in ("UpperLeg", "LowerLeg", "Foot"))
    if norm(delta) < 1e-10:
        pose.update({upper: IDENTITY, lower: IDENTITY, foot: IDENTITY})
        return
    thigh = sub(rest[lower], rest[upper])
    shin = sub(rest[foot], rest[lower])
    old_line = add(thigh, shin)
    line = sub(old_line, delta)
    axis = unit(line)
    pole = unit(project(thigh, unit(old_line)))
    dist = min(norm(thigh) + norm(shin) - 1e-7, norm(line))
    along = (norm(thigh) ** 2 - norm(shin) ** 2 + dist**2) / (2 * dist)
    knee = add(
        mul(axis, along), mul(unit(project(pole, axis)), sqrt(max(0.0, norm(thigh) ** 2 - along**2)))
    )
    thigh_q = from_to(thigh, knee)
    shin_q = from_to(shin, sub(mul(axis, dist), knee))
    pose.update({upper: thigh_q, lower: product(inverse(thigh_q), shin_q), foot: inverse(shin_q)})


class Performance:
    def __init__(self, parents, rest, idle):
        self.parents, self.rest, self.idle = parents, rest, idle
        self.idle_points, self.idle_rotations = pose_fk(parents, rest, idle)

    def arm(self, name, t, pose, side, sign, effort):
        rest = self.rest
        upper, lower, hand = (side + b for b in ("UpperArm", "LowerArm", "Hand"))
        length = norm(sub(rest[lower], rest[upper])) + norm(sub(rest[hand], rest[lower]))
        breath, sway = sin(TAU * t), cos(TAU * t + 0.48)
        if name == "peek":
            shoulder = euler(0, sign * (5.7 + 0.5 * breath), -sign * (2.8 + 0.45 * sway))
            dest = (
                sign * 0.051 - rest[upper][0],
                (-0.62 + 0.013 * sign + 0.008 * breath) * length,
                (-0.415 + 0.025 * sign + 0.008 * sway) * length,
            )
            pole = (sign * 1.30, -0.70, -0.85)
            direction, palm = (-sign * 0.65, -0.72, 0.10), (0, -0.12, 1)
            flex = (0.29, 0.39, 0.45, 0.47)
        elif name == "shy_fidget":
            tick = sin(TAU * (t - 0.29) * 2.15) * effort
            shoulder = euler(0, -sign * 4.7 * effort, sign * 2.0 * effort)
            dest = (
                sign * (0.100 + 0.004 * tick) - rest[upper][0],
                (-0.393 + 0.006 * sign + 0.006 * tick) * length,
                (0.45 + 0.009 * sign) * length,
            )
            pole = (sign * 1.13, -0.70, 1.04)
            direction, palm = (-sign * 0.86, 0.41 + 0.08 * sign * tick, 0.06), (-sign * 0.53, 0.15, -0.81)
            flex = (0.04 + 0.15 * (1 + sign * tick) / 2, 0.37 + 0.12 * (1 - sign * tick) / 2, 0.54, 0.68)
        else:
            pump = keys(
                t, [(0, 0), (0.15, -0.43), (0.335, 1), (0.488, -0.28), (0.65, 0.66), (0.80, -0.07), (1, 0)]
            )
            shoulder = euler(-1.6 * effort, -sign * 4.2 * effort, sign * (3.2 + 3.2 * pump) * effort)
            dest = (
                sign * (0.135 + 0.004 * pump) - rest[upper][0],
                (-0.275 + 0.095 * pump + 0.009 * sign) * length,
                (0.461 + 0.018 * pump + 0.016 * sign) * length,
            )
            pole = (sign * 1.60, -0.68, 0.67)
            direction, palm = (-sign * 0.12, 0.91, -0.13), (-sign * 0.55, -0.17, -0.82)
            flex = (0.92, 0.98, 1.02, 1.04)
        pose[side + "Shoulder"] = shoulder
        home_wrist = sub(self.idle_points[hand], self.idle_points[upper])
        home_elbow = sub(self.idle_points[lower], self.idle_points[upper])
        home_pole = unit(project(home_elbow, unit(home_wrist)))
        arc = sin(pi * effort) * length * (0.16 if name == "shy_fidget" else 0.12)
        wrist = add(lerp(home_wrist, dest, effort), (sign * arc, 0, 0.60 * arc))
        elbow = lerp(home_pole, pole, effort)
        hand_q = blend_quaternions(
            self.idle_rotations[hand], frame((sign, 0, 0), PALM, direction, palm), effort
        )
        solve_arm(rest, pose, side, shoulder, wrist, elbow, hand_q)
        # Match the actual encoded standing pose as the hands leave or return.
        # The main reach follows the costume rig's measured joint positions.
        bridge = smooth(effort / 0.24)
        for bone in (upper, lower, hand):
            pose[bone] = blend_quaternions(self.idle[bone], pose[bone], bridge)
        if name in ("cheer", "shy_fidget") and side == "left":
            # Retain the hanging sleeve's outward facing as the left elbow
            # starts to bend. Compensate downstream to preserve the hand path.
            opening = sin(pi * sqrt(effort)) ** 2
            axis = unit(sub(rest[lower], rest[upper]))
            twist = rotation(axis, -65 * pi / 180 * opening)
            pose[upper] = product(pose[upper], twist)
            pose[lower] = product(inverse(twist), pose[lower])
        for digit, curl in zip(("Index", "Middle", "Ring", "Little"), flex):
            for joint, bend in [("Proximal", 49), ("Intermediate", 55), ("Distal", 30)]:
                bone = side + digit + joint
                pose[bone] = blend_quaternions(self.idle[bone], euler(0, 0, -sign * bend * curl), effort)
        thumb = side + "ThumbProximal"
        pose[thumb] = blend_quaternions(
            self.idle[thumb], euler(10 * flex[0], sign * 12 * flex[1], -sign * 17 * flex[0]), effort
        )

    def bake(self, name, count):
        frames, translations = [], []
        rooted = name in ("cheer", "peek")
        for i in range(count + 1):
            t = i / count
            changes, shift, effort = upper_body(name, t)
            pose = self.idle | changes
            if rooted:
                translations.append(add(self.rest["hips"], shift))
            for side, sign in SIDES:
                if name in ("peek", "cheer", "shy_fidget"):
                    self.arm(name, t, pose, side, sign, effort)
                elif name == "headpat_enjoy":
                    # Let the clavicles settle under the touch. Counter the
                    # rotation at the upper arms so hanging sleeves keep their
                    # clearance instead of swinging in against the bodice.
                    upper = side + "UpperArm"
                    hanging = product(inverse(pose[side + "Shoulder"]), self.idle[upper])
                    ease = held(t, 0.32, 0.70)
                    pose[upper] = product(euler(roll=sign * 3 * ease), hanging)
                if rooted:
                    plant_feet(self.rest, pose, side, shift)
            frames.append(pose)
        self.verify(name, frames, translations)
        return frames, translations

    def verify(self, name, frames, translations):
        def check(ok, description):
            if not ok:
                raise ValueError(f"{name}: {description}")

        for bone in frames[0]:
            quats = [f[bone] for f in frames]
            check(
                all(isfinite(norm(q)) and abs(norm(q) - 1) < 1e-5 for q in quats), bone + " unit rotations"
            )
            check(abs(dot(quats[0], quats[-1])) > 1 - 1e-8, bone + " endpoints")
            if name == "peek":
                into = product(inverse(quats[-2]), quats[-1])
                out = product(inverse(quats[0]), quats[1])
                check(abs(dot(into, out)) > 1 - 1e-6, bone + " continuous loop velocity")
            else:
                check(abs(dot(quats[0], self.idle.get(bone, IDENTITY))) > 1 - 1e-8, bone + " idle pose")
        if translations:
            check(norm(sub(translations[0], translations[-1])) < 1e-8, "hips seam")
            if name == "cheer":
                check(norm(sub(translations[0], self.rest["hips"])) < 1e-8, "hips rest translation")
        fk = [pose_fk(self.parents, self.rest, pose) for pose in frames]
        world = [p for p, _ in fk]
        forward = [rotate(q["head"], FORWARD) for _, q in fk]
        up = [rotate(q["head"], (0, 1, 0)) for _, q in fk]
        pitch = [degrees(asin(-v[1])) for v in forward]
        yaw = [degrees(atan2(v[0], v[2])) for v in forward]
        roll = [degrees(atan2(-v[0], v[1])) for v in up]

        def middle(series, t):
            return series[round(t * (len(series) - 1))]

        if name == "nod":
            peaks = [v for a, v, b in zip(pitch, pitch[1:], pitch[2:]) if a < v >= b and v > 7.0]
            check(len(peaks) == 2, "two separate downward nods")
        elif name == "shake_head":
            check(
                middle(yaw, 0.215) < -16 and middle(yaw, 0.474) > 16 and middle(yaw, 0.705) < -9,
                "alternating denial",
            )
        elif name == "tilt_head":
            check(
                middle(roll, 0.40) < -18 and abs(middle(roll, 0.40) - middle(roll, 0.64)) < 0.7,
                "held one-sided tilt",
            )
        elif name == "headpat_enjoy":
            check(
                max(roll) > 17 and middle(yaw, 0.435) - middle(yaw, 0.615) > 6,
                "lateral lean with a reversing rub",
            )
        elif name == "shy_fidget":
            mid = middle(world, 0.52)
            hand_gap = norm(sub(mid["leftIndexDistal"], mid["rightIndexDistal"]))
            check(
                hand_gap < 0.085 and min(mid[s + "Hand"][2] for s, _ in SIDES) > 0.14,
                "hands meet in front of bodice",
            )
            check(max(pitch) > 11 and max(roll) - min(roll) > 3, "bashful dip and sway")
        elif name == "peek":
            check(
                all(p[s + "Hand"][2] < p["hips"][2] - 0.095 for p in world for s, _ in SIDES),
                "both hands behind hips",
            )
            check(
                min(p["head"][2] - self.idle_points["head"][2] for p in world) > 0.045,
                "observant forward lean",
            )
        elif name == "cheer":
            mid = middle(world, 0.335)
            check(
                all(
                    mid["chest"][1] < mid[s + "Hand"][1] < mid["neck"][1]
                    and mid[s + "Hand"][1] - self.idle_points[s + "Hand"][1] > 0.20
                    for s, _ in SIDES
                ),
                "two chest-height fists",
            )
            check(
                max(p[1] for p in translations) - min(p[1] for p in translations) > 0.012,
                "spring through the knees",
            )
        if translations:
            for p, hips in zip(world, translations):
                delta = sub(hips, self.rest["hips"])
                for side, _ in SIDES:
                    foot = side + "Foot"
                    check(norm(sub(add(p[foot], delta), self.rest[foot])) < 0.0009, "planted feet")
