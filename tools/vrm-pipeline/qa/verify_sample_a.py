"""Compare the final face and hair to the original VRM 1.0 conversion."""
import argparse
import hashlib
import json
from pathlib import Path
import sys

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'model'))
from glb import GLB


def verify(baseline, delivery):
    source, result = GLB(baseline), GLB(delivery)
    checked = 0
    groups = {}
    for mesh in source.j['meshes']:
        if not mesh['name'].startswith(('Face', 'Hair')):
            continue
        target = next(m for m in result.j['meshes'] if m['name'] == mesh['name'])
        if mesh.get('extras', {}).get('targetNames') != target.get('extras', {}).get('targetNames'):
            raise ValueError('Original expression names changed')
        for p in mesh['primitives']:
            material = source.j['materials'][p['material']]['name']
            q = next(item for item in target['primitives'] if result.j['materials'][item['material']]['name'] == material)
            attributes = p['attributes']
            result_attributes = q['attributes']
            data = [('indices', p['indices'], q['indices'])]
            data += [(key, value, result_attributes[key]) for key, value in attributes.items()]
            original_targets, final_targets = p.get('targets', []), q.get('targets', [])
            if len(original_targets) != len(final_targets):
                raise ValueError('Original expression count changed')
            for original, final in zip(original_targets, final_targets):
                data += [(key, value, final[key]) for key, value in original.items()]
            for key, a, b in data:
                before, after = source.read(a), result.read(b)
                if key.startswith('JOINTS_'):
                    used = source.read(attributes[key.replace('JOINTS_', 'WEIGHTS_')]) > 0
                    before, after = before[used], after[used]
                if not np.array_equal(before, after):
                    raise ValueError(f'Original {mesh["name"]} {material} {key} changed')
                checked += 1
        groups[mesh['name']] = len(mesh['primitives'])
    if not any(k.startswith('Face') for k in groups) or not any(k.startswith('Hair') for k in groups):
        raise ValueError('Missing reference face or hair')
    def eye_maps(model):
        return {item['name']: hashlib.sha256(model.views[item['bufferView']]).hexdigest()
                for item in model.j['images'] if any(t in item['name'] for t in ('EyeIris', 'EyeHighlight', 'EyeWhite', 'FaceEyeline', 'FaceEyelash', 'FaceBrow'))}
    eye_textures = eye_maps(source)
    if not eye_textures or eye_textures != eye_maps(result):
        raise ValueError('Original eye textures or brows changed')
    for key, expr in source.vrm['expressions']['preset'].items():
        if expr != result.vrm['expressions']['preset'][key]:
            raise ValueError('Original expression binding changed: ' + key)
    return {'convertedSampleSha256': hashlib.sha256(baseline.read_bytes()).hexdigest(),
            'matchingFaceAndHairPrimitives': groups, 'matchingAttributeIndexAndMorphArrays': checked,
            'matchingOriginalEyeTextures': len(eye_textures), 'matchingOriginalPresets': len(source.vrm['expressions']['preset'])}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('converted', type=Path)
    parser.add_argument('delivery', type=Path)
    args = parser.parse_args()
    print(json.dumps(verify(args.converted, args.delivery), indent=2))
