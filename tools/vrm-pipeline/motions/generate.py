#!/usr/bin/env python3
"""Bake Sofia’s VRMA motions from the atelier model and original choreography."""
import argparse
import json
import os
import struct
import tempfile
from math import cos, isfinite, pi, radians, sin
from pathlib import Path

from atelier import DURATIONS, Performance, read_idle_pose
from atelier_fit import envelope, pose_arm
from choreography import LOOPING, SCORES, Stage
from flinch import flinch, verify_flinch
from rig import (BODY_BIND_OFFSETS, dot, euler, inverse, model_reference, mul, norm,
                 pose_fk, product, sub, unit)

ASSETS = Path(__file__).resolve().parents[3] / 'design/vrm/sofia-atelier'
LOOPS = {'idle': 6., 'drowsy': 6.4}
GESTURES = {'sigh': 3., 'flinch': 2.8}
FPS = 30
SIDES = (('left', 1), ('right', -1))


def flat_reference(parents, offsets):
    names = [n for n in parents if not n.endswith('Eye')]
    nodes = []
    for name in names:
        node = {'name': name, 'translation': list(offsets[name])}
        children = [i for i, n in enumerate(names) if parents[n] == name]
        if children:
            node['children'] = children
        nodes.append(node)
    return names, nodes


def sample(name, t, parents, rest):
    if name == 'flinch':
        return flinch(body_pose('idle', 0., parents, rest), t)
    return body_pose(name, t, parents, rest)


def body_pose(name, t, parents, rest):
    phase = t*2*pi
    loop = name in LOOPS
    breath = sin(phase) if loop else 0.
    shift = .72*sin(phase) + .28*sin(2*phase) if loop else 0.
    # The upper spine and neck carry the intention. The head, eyes and expressions
    # remain available to the application for additive cursor tracking and speech.
    nod = (.5 - .5*cos(phase))**2 if name == 'drowsy' else 0.
    sleepy = float(name == 'drowsy')
    inhale = envelope(t, .02, .26, .30, .51) if name == 'sigh' else 0.
    exhale = envelope(t, .31, .60, .70, .99) if name == 'sigh' else 0.
    pose = {
        'spine': euler(.8*breath + 2.5*sleepy + 3.4*exhale, 1.1*shift, .9*shift),
        'chest': euler(-.9*breath - 2.5*inhale + 6*exhale, 0., 1.7*nod),
        'upperChest': euler(-.5*breath + 3*nod, -.5*shift, .6*shift),
        'neck': euler(4.3*sleepy + 12*nod + .7*breath - 2.4*inhale + 7.9*exhale,
                      1.2*shift, 3.6*nod)
    }
    for side, sign in SIDES:
        shoulder_q = euler(0, -sign*(1.8*exhale),
                           sign*(1.2*breath + 3*inhale - 3.8*exhale))
        pose[side+'Shoulder'] = shoulder_q
        pose_arm(side, sign, rest, pose)
        # A soft finger cascade in neutral.
        for finger, flex, spread in (('Index', 6, 8), ('Middle', 10, 3), ('Ring', 14, -3), ('Little', 18, -9)):
            for joint, ratio in (('Proximal', 1), ('Intermediate', .83), ('Distal', .53)):
                yaw = -sign*spread*.22 if joint == 'Proximal' else 0
                pose[side+finger+joint] = euler(0, yaw, -sign*flex*ratio)
        pose[side+'ThumbProximal'] = euler(0, 0, -sign*5)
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

    if name == 'flinch':
        verify_flinch(frames, parents, rest, require)
        return
    key = round((len(frames) - 1) * .50)
    pos, rot = pose_fk(parents, rest, frames[key])
    if name == 'idle':
        for pose in frames:
            points, _ = pose_fk(parents, rest, pose)
            for side, _ in SIDES:
                shoulder, elbow, wrist = (points[side + j] for j in ('UpperArm', 'LowerArm', 'Hand'))
                upper = sub(elbow, shoulder)
                lower = sub(wrist, elbow)
                alignment = dot(unit(upper), unit(lower))
                require(cos(radians(18)) <= alignment <= cos(radians(5)), side + ' elbow should bend slightly')
                require(upper[2] >= -.10 * norm(upper), side + ' elbow too far behind shoulder')
                require(wrist[1] < points['spine'][1], side + ' hand above waist')


def encode(name, duration, parents, rest, *, authored=None):
    frame_count = round(duration*FPS)
    if authored is None:
        offsets = BODY_BIND_OFFSETS
        frames = [sample(name, n / frame_count, parents, rest) for n in range(frame_count + 1)]
        verify(name, frames, parents, rest)
        hips_positions = None
        loop = name in LOOPS
    else:
        offsets = {name: sub(rest[name], rest[parent]) if parent else rest[name]
                   for name, parent in parents.items()}
        frames, hips_positions = authored.bake(name, frame_count)
        loop = name in LOOPING or name == 'peek'
    names, nodes = flat_reference(parents, offsets)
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

    if hips_positions:
        samplers.append({'input': timeline, 'output': accessor(hips_positions, 'VEC3'), 'interpolation': 'LINEAR'})
        channels.append({'sampler': len(samplers)-1, 'target': {'node': names.index('hips'), 'path': 'translation'}})

    doc = {
        'asset': {'version': '2.0', 'generator': 'Sofia original motion authoring',
                  'copyright': 'Sofia contributors, CC0-1.0'},
        'extensionsUsed': ['VRMC_vrm_animation'],
        'extensions': {'VRMC_vrm_animation': {'specVersion': '1.0', 'humanoid': {
            'humanBones': {n: {'node': i} for i, n in enumerate(names)}}}},
        'scene': 0, 'scenes': [{'nodes': [names.index('hips')]}], 'nodes': nodes,
        'animations': [{'name': name, 'samplers': samplers, 'channels': channels,
                        'extras': {'loop': loop}}],
        'buffers': [{'byteLength': len(blob)}], 'bufferViews': views, 'accessors': accessors
    }
    header = json.dumps(doc, separators=(',', ':')).encode()
    header += b' ' * (-len(header) % 4)
    return (struct.pack('<4sII', b'glTF', 2, 28 + len(header) + len(blob))
            + struct.pack('<I4s', len(header), b'JSON') + header
            + struct.pack('<I4s', len(blob), b'BIN\0') + blob)


def build_pack(model, out):
    parents, rest = model_reference(model)
    motions = {name: encode(name, duration, parents, rest) for name, duration in (LOOPS | GESTURES).items()}
    performance = Performance(parents, rest, read_idle_pose(motions['idle']))
    stage = Stage(parents, rest, performance.idle)
    for durations, author in ((DURATIONS, performance), (SCORES, stage)):
        for name, duration in durations.items():
            motions[name] = encode(name, duration, parents, rest, authored=author)

    out.mkdir(parents=True, exist_ok=True)
    for name, data in motions.items():
        path = out / (name + '.vrma')
        if not path.exists() or path.read_bytes() != data:
            with tempfile.NamedTemporaryFile(dir=out, delete=False) as f:
                f.write(data)
            os.chmod(f.name, 0o644)
            os.replace(f.name, path)
        print(f'{name:14} {len(data):7} bytes')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--model', type=Path, default=ASSETS / 'model.vrm', help='Atelier VRM in T-pose')
    parser.add_argument('--out', type=Path, default=ASSETS / 'motions', help='Destination motion directory')
    parser.add_argument('--atelier', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args()
    build_pack(args.model, args.out)


if __name__ == '__main__':
    main()
