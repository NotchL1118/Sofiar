#!/usr/bin/env python3
"""Bake eight original gestures to VRMC_vrm_animation. Uses only the Python standard library."""
import argparse
import json
import struct
from math import atan2, cos, isfinite, pi, sin, sqrt
from pathlib import Path

from rig import (FORWARD, IDENTITY, PALM, add, cross, dot, euler, frame, inverse, lerp,
                 model_reference, mul, norm, pose_fk, product, project, reference, rotate,
                 rotation, blend_quaternions, sub, unit)

OUTPUT = Path(__file__).resolve().parents[3] / 'design/vrm/sofia/motions'
LOOPS = {'idle': 6., 'think': 7.2, 'crossed_arms': 5.4, 'drowsy': 6.4}
GESTURES = {'wave': 2.8, 'stretch': 4., 'sigh': 3., 'flinch': 1.2}
FPS = 30
SIDES = (('left', 1), ('right', -1))


def ease(t):
    t = min(1., max(0., t))
    return t*t*t*(t*(t*6 - 15) + 10)


def envelope(t, start, up, down, end):
    return ease((t-start)/(up-start)) * (1-ease((t-down)/(end-down)))


def flat_reference(parents, rest):
    names = [n for n in parents if not n.endswith('Eye')]
    nodes = []
    for name in names:
        parent = parents[name]
        xyz = sub(rest[name], rest[parent]) if parent else rest[name]
        node = {'name': name, 'translation': list(xyz)}
        children = [i for i, n in enumerate(names) if parents[n] == name]
        if children:
            node['children'] = children
        nodes.append(node)
    return names, nodes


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


def sample(name, t, parents, rest):
    phase = t*2*pi
    loop = name in LOOPS
    breath = sin(phase) if loop else 0.
    shift = .72*sin(phase) + .28*sin(2*phase) if loop else 0.
    # The upper spine and neck carry the intention. The head, eyes and expressions
    # remain available to the application for additive cursor tracking and speech.
    think = float(name == 'think')
    crossed = float(name == 'crossed_arms')
    nod = (.5 - .5*cos(phase))**2 if name == 'drowsy' else 0.
    sleepy = float(name == 'drowsy')
    wave = envelope(t, .015, .27, .77, .99) if name == 'wave' else 0.
    stretch = envelope(t, .045, .43, .69, .985) if name == 'stretch' else 0.
    inhale = envelope(t, .02, .26, .30, .51) if name == 'sigh' else 0.
    exhale = envelope(t, .31, .60, .70, .99) if name == 'sigh' else 0.
    jolt = envelope(t, .025, .21, .28, .76) if name == 'flinch' else 0.
    settle = envelope(t, .36, .69, .72, .99) if name == 'flinch' else 0.
    sweep = wave * envelope(t, .24, .32, .70, .78) * sin(2*pi*2.15*(t-.28)/.48)
    pose = {
        'spine': euler(.8*breath + 2.5*sleepy + 3.4*exhale - 4*jolt, 1.1*shift, .9*shift),
        'chest': euler(-.9*breath + 2*crossed - 3.3*stretch - 2.5*inhale + 6*exhale - 8*jolt + 1.6*settle,
                       2.3*think - 2*crossed - 3.5*wave, -2*think + 2*wave + 1.7*nod),
        'upperChest': euler(-.5*breath - 2*stretch + 3*nod - 2*jolt, -.5*shift, .6*shift),
        'neck': euler(1.3*think + 4.3*sleepy + 12*nod + .7*breath - 3.6*stretch
                      - 2.4*inhale + 7.9*exhale - 4*jolt + 2*settle,
                      -8*think + 4*crossed + 2.3*wave + 1.2*shift,
                      -6.5*think - 3*crossed + 3.6*nod + 1.4*wave)
    }
    # Compute one torso-local coordinate system for the elbow and hand targets.
    positions, orientations = pose_fk(parents, rest, pose)
    torso = orientations['upperChest']
    for side, sign in SIDES:
        shoulder_q = euler(0, -sign*(1.8*crossed + 1.8*exhale),
                           sign*(1.2*breath + 3*inhale - 3.8*exhale + 4*jolt
                                 + 10*stretch + (5*wave if sign < 0 else 0)))
        pose[side+'Shoulder'] = shoulder_q
        shoulder = add(positions[side+'Shoulder'],
                       rotate(product(torso, shoulder_q), sub(rest[side+'UpperArm'], rest[side+'Shoulder'])))
        front_eye = positions[side+'Eye']
        eye = rotate(inverse(torso), sub(front_eye, shoulder))
        upper, lower, hand = (rest[side+k] for k in ('UpperArm', 'LowerArm', 'Hand'))
        arm = norm(sub(lower, upper)) + norm(sub(hand, lower))
        width = abs(sub(rest['leftUpperArm'], rest['rightUpperArm'])[0])
        outward = (sign, 0, 0)
        base_wrist = (sign*(.21 + .013*shift)*arm, -.955*arm, (.08+.016*breath)*arm)
        base_pole = (sign*.25, -.55, -.75)
        base_hand = frame(outward, PALM, (sign*.01, -1, .16), (-sign, -.03, .02))
        target = base_wrist
        pole = base_pole
        hand_q = base_hand
        curl = 0.
        open_hand = 0.

        def reach(wrist, elbow, fingers, palm, amount, arc=0.):
            # Arc the hand around the sleeve on the way up rather than through the torso.
            lateral = sign*arc*sin(pi*amount)*arm
            offset = (lateral, 0, abs(lateral)*.4)
            return (add(lerp(base_wrist, wrist, amount), offset),
                    lerp(base_pole, elbow, amount),
                    blend_quaternions(base_hand, frame(outward, PALM, fingers, palm), amount))

        if think and sign < 0:
            # Right knuckles tuck just below the chin; the star remains visible.
            target = add(eye, (sign*.14*arm, -.37*arm, .20*arm))
            pole = (sign*.25, -1, .62)
            hand_q = frame(outward, PALM, (-sign*.63, .65, -.18), (-sign*.6, .3, -.92))
            curl = .86
        elif think:
            target = (sign*(-.32*width - abs(upper[0])), -.42*arm, .39*arm)
            pole = (sign*.4, -.9, .18)
            hand_q = frame(outward, PALM, (-sign, .20, .10), (.15*sign, .62, -.77))
            curl = .31
        elif crossed:
            # The left forearm passes lower and further out in front; the right lies above it.
            target = (-sign*(.32*width + abs(upper[0])),
                      (-.36 if sign > 0 else -.20)*arm, (.46 if sign > 0 else .34)*arm)
            pole = (sign*.66, -.94, .50)
            hand_q = frame(outward, PALM, (-sign, .26, -.20), (-.14*sign, -.25, -.96))
            curl = .42
        elif wave and sign < 0:
            destination = (sign*(.25 + .074*sweep)*arm, (.25 + .025*sweep)*arm, .28*arm)
            target, pole, hand_q = reach(destination, (sign*.68, -.78, -.12),
                                         (sign*(.19 + .48*sweep), 1, -.06), (0, .06, 1), wave, .48)
            open_hand = wave
        elif stretch:
            destination = (sign*(.12 + .025*sign)*arm, (.90 + .02*sign)*arm, .17*arm)
            target, pole, hand_q = reach(destination, (sign*.94, -.1, -.22),
                                         (sign*.42, 1, -.13), (-sign*.15, .19, 1), stretch, .72)
            open_hand = stretch*.7
        elif jolt:
            destination = (sign*.02*arm, -.25*arm, .47*arm)
            target, pole, hand_q = reach(destination, (sign*.57, -.85, -.05),
                                         (sign*.15, .72, .65), (-sign*.18, -.72, .75), jolt, .12)
            open_hand = jolt
        elif inhale or exhale or sleepy:
            target = add(target, (sign*.02*arm*inhale, .010*arm*(inhale + nod),
                                  (.034*inhale - .045*exhale + .025*nod)*arm))

        solve_arm(rest, pose, side, shoulder_q, target, pole, hand_q)
        # A soft finger cascade in neutral, loose fist in thought, open palm for greeting.
        for finger, default, tight, spread in (('Index', 6, 23, 8), ('Middle', 10, 40, 3),
                                                ('Ring', 14, 47, -3), ('Little', 18, 50, -9)):
            flex = default*(1-open_hand) + tight*curl
            for joint, ratio in (('Proximal', 1), ('Intermediate', .83), ('Distal', .53)):
                yaw = -sign*spread*(.22 + .78*open_hand) if joint == 'Proximal' else 0
                pose[side+finger+joint] = euler(0, yaw, -sign*flex*ratio)
        pose[side+'ThumbProximal'] = euler(9*curl-3*open_hand,
                                          sign*(8*curl-5*open_hand), -sign*(5+12*curl))
    return pose



def verify(name, frames, parents, rest):
    def require(condition, why):
        if not condition:
            raise ValueError(f'{name}: {why}')

    idle = sample('idle', 0, parents, rest)
    for bone in frames[0]:
        quats = [frame[bone] for frame in frames]
        require(all(isfinite(x) and abs(x-1) < 1e-5 for x in map(norm, quats)), bone + ' quaternion')
        require(abs(dot(quats[0], quats[-1])) > 1 - 1e-8, bone + ' endpoint')
        if name in LOOPS:
            # Compare constant-angular-velocity LINEAR interpolation on both sides of the seam.
            enter = product(inverse(quats[-2]), quats[-1])
            leave = product(inverse(quats[0]), quats[1])
            require(abs(dot(enter, leave)) > 1 - 1e-6, bone + ' wraparound velocity')
        else:
            require(abs(dot(quats[0], idle[bone])) > 1 - 1e-8, bone + ' must return to idle')

    key = round((len(frames) - 1) * (.24 if name == 'flinch' else .50))
    pos, rot = pose_fk(parents, rest, frames[key])
    if name == 'idle':
        require(all(pos[s+'Hand'][1] < pos['spine'][1] for s, _ in SIDES), 'hands below waist')
    if name == 'think':
        tip = pos['rightIndexDistal']
        eye = pos['rightEye']
        require(pos['rightLowerArm'][1] < pos['rightHand'][1] < tip[1] < eye[1], 'hand at chin')
        require(tip[2] > eye[2] and abs(tip[0] - eye[0]) < .14, 'finger in front of cheek')
    if name == 'crossed_arms':
        require(pos['leftHand'][0] < pos['chest'][0] < pos['rightHand'][0], 'hands cross the torso')
        require(pos['rightHand'][1] - pos['leftHand'][1] > .035, 'forearm clearance')
    if name == 'wave':
        require(pos['rightMiddleDistal'][1] > pos['rightEye'][1], 'raised hand')
        require(rotate(rot['rightHand'], PALM)[2] > .75, 'palm faces viewer')
    if name == 'stretch':
        require(all(pos[s+'Hand'][1] > pos[s+'Eye'][1] for s, _ in SIDES), 'hands overhead')


def encode(name, duration, parents, rest):
    names, nodes = flat_reference(parents, rest)
    frame_count = round(duration*FPS)
    frames = [sample(name, n / frame_count, parents, rest) for n in range(frame_count+1)]
    verify(name, frames, parents, rest)
    blob = bytearray()
    views, accessors, samplers, channels = [], [], [], []

    def accessor(data, kind, bounds=None):
        index = len(accessors)
        values = [v for row in data for v in row]
        length = len(values)*4
        views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': length})
        blob.extend(struct.pack(f'<{len(values)}f', *values))
        acc = {'bufferView': index, 'componentType': 5126, 'count': len(data), 'type': kind}
        if bounds:
            acc['min'], acc['max'] = bounds
        accessors.append(acc)
        return index

    timeline = accessor([(n / FPS,) for n in range(frame_count+1)], 'SCALAR', ([0], [duration]))
    hold_times = None
    for bone in frames[0]:
        keys = []
        for f in frames:
            q = unit(f[bone])
            if keys and dot(keys[-1], q) < 0:
                q = mul(q, -1)
            keys.append(q)
        times = timeline
        if all(abs(dot(keys[0], q)) > 1 - 1e-12 for q in keys):
            if hold_times is None:
                hold_times = accessor([(0,), (duration,)], 'SCALAR', ([0], [duration]))
            keys = [keys[0], keys[-1]]
            times = hold_times
        samplers.append({'input': times, 'output': accessor(keys, 'VEC4'), 'interpolation': 'LINEAR'})
        channels.append({'sampler': len(samplers)-1, 'target': {'node': names.index(bone), 'path': 'rotation'}})

    doc = {
        'asset': {'version': '2.0', 'generator': 'Sofia original motion authoring',
                  'copyright': 'Sofia contributors, CC0-1.0'},
        'extensionsUsed': ['VRMC_vrm_animation'],
        'extensions': {'VRMC_vrm_animation': {'specVersion': '1.0', 'humanoid': {
            'humanBones': {n: {'node': i} for i, n in enumerate(names)}}}},
        'scene': 0, 'scenes': [{'nodes': [names.index('hips')]}], 'nodes': nodes,
        'animations': [{'name': name, 'samplers': samplers, 'channels': channels,
                        'extras': {'loop': name in LOOPS}}],
        'buffers': [{'byteLength': len(blob)}], 'bufferViews': views, 'accessors': accessors
    }
    header = json.dumps(doc, separators=(',', ':')).encode()
    header += b' ' * (-len(header) % 4)
    return (struct.pack('<4sII', b'glTF', 2, 28 + len(header) + len(blob))
            + struct.pack('<I4s', len(header), b'JSON') + header
            + struct.pack('<I4s', len(blob), b'BIN\0') + blob)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--model', type=Path, help='Source of T-pose joint positions (defaults to model.vrm when present)')
    parser.add_argument('--out', type=Path, default=OUTPUT)
    args = parser.parse_args()
    model = args.model or OUTPUT.parent / 'model.vrm'
    if args.model is not None or model.is_file():
        parents, rest = model_reference(model)
    else:
        parents, rest = reference()
    args.out.mkdir(parents=True, exist_ok=True)
    for name, duration in (LOOPS | GESTURES).items():
        data = encode(name, duration, parents, rest)
        (args.out / (name+'.vrma')).write_bytes(data)
        print(f'{name:14} {duration:.1f} s   {len(data):6} bytes')


if __name__ == '__main__':
    main()
