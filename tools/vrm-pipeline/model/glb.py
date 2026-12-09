"""Small glTF binary editor. Existing VRM extension dictionaries stay intact."""
from io import BytesIO
import json
from pathlib import Path
import struct

import numpy as np
from PIL import Image

COMPONENT = {5120: 'i1', 5121: 'u1', 5122: '<i2', 5123: '<u2', 5125: '<u4', 5126: '<f4'}
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


def node_matrix(node):
    if 'matrix' in node:
        return np.array(node['matrix']).reshape(4, 4).T
    x, y, z, w = node.get('rotation', (0, 0, 0, 1))
    rotation = np.array([
        [1-2*y*y-2*z*z, 2*x*y-2*z*w, 2*x*z+2*y*w],
        [2*x*y+2*z*w, 1-2*x*x-2*z*z, 2*y*z-2*x*w],
        [2*x*z-2*y*w, 2*y*z+2*x*w, 1-2*x*x-2*y*y]])
    m = np.eye(4)
    m[:3, :3] = rotation @ np.diag(node.get('scale', (1, 1, 1)))
    m[:3, 3] = node.get('translation', (0, 0, 0))
    return m


class GLB:
    def __init__(self, filename):
        b = Path(filename).read_bytes()
        size, = struct.unpack_from('<I', b, 12)
        self.j = json.loads(b[20:20 + size])
        blob = memoryview(b)[28 + size:]
        self.views = []
        for view in self.j['bufferViews']:
            start = view.get('byteOffset', 0)
            self.views.append(bytes(blob[start:start + view['byteLength']]))
        self.vrm = self.j['extensions']['VRMC_vrm']
        self.bones = {k: v['node'] for k, v in self.vrm['humanoid']['humanBones'].items()}

    def matrices(self):
        nodes = self.j['nodes']
        parents = {child: i for i, n in enumerate(nodes) for child in n.get('children', [])}
        world = {}

        def visit(i):
            if i not in world:
                local = node_matrix(nodes[i])
                world[i] = visit(parents[i]) @ local if i in parents else local
            return world[i]
        for i in range(len(nodes)):
            visit(i)
        return world

    def read(self, i):
        a = self.j['accessors'][i]
        dtype, width = np.dtype(COMPONENT[a['componentType']]), WIDTH[a['type']]

        def part(ref, count, index_type=None):
            v = ref['bufferView']
            t = np.dtype(COMPONENT[index_type]) if index_type else dtype
            dim = 1 if index_type else width
            stride = self.j['bufferViews'][v].get('byteStride', dim*t.itemsize)
            return np.ndarray((count, dim), dtype=t, buffer=self.views[v], offset=ref.get('byteOffset', 0),
                              strides=(stride, t.itemsize)).copy()
        values = part(a, a['count']) if 'bufferView' in a else np.zeros((a['count'], width), dtype=dtype)
        if 'sparse' in a:
            s = a['sparse']
            ids = part(s['indices'], s['count'], s['indices']['componentType']).ravel()
            values[ids] = part(s['values'], s['count'])
        return values

    def accessor(self, data, kind, component=5126, bounds=False):
        arr = np.ascontiguousarray(data, dtype=COMPONENT[component]).reshape(-1, WIDTH[kind])
        v = len(self.views)
        self.views.append(arr.tobytes())
        self.j['bufferViews'].append({'buffer': 0, 'byteLength': arr.nbytes})
        a = {'bufferView': v, 'componentType': component, 'count': len(arr), 'type': kind}
        if bounds:
            a.update(min=arr.min(axis=0).tolist(), max=arr.max(axis=0).tolist())
        self.j['accessors'].append(a)
        return len(self.j['accessors'])-1

    def image(self, image_id):
        return Image.open(BytesIO(self.views[self.j['images'][image_id]['bufferView']])).convert('RGBA')

    def set_image(self, image_id, image):
        buf = BytesIO()
        image.save(buf, format='PNG', compress_level=7)
        entry = self.j['images'][image_id]
        entry['mimeType'] = 'image/png'
        self.views[entry['bufferView']] = buf.getvalue()

    def texture(self, name, image, repeat=False):
        v = len(self.views)
        self.j['bufferViews'].append({'buffer': 0, 'byteLength': 0})
        self.views.append(b'')
        i = len(self.j['images'])
        self.j['images'].append({'name': name, 'mimeType': 'image/png', 'bufferView': v})
        self.set_image(i, image)
        sampler = {'magFilter': 9729, 'minFilter': 9987,
                   'wrapS': 10497 if repeat else 33071, 'wrapT': 10497 if repeat else 33071}
        samplers = self.j.setdefault('samplers', [])
        if sampler not in samplers:
            samplers.append(sampler)
        self.j['textures'].append({'name': name, 'source': i, 'sampler': samplers.index(sampler)})
        return len(self.j['textures'])-1

    def material(self, name, color, shade, texture=None, outline=0.00045):
        mtoon = {'specVersion': '1.0', 'shadeColorFactor': shade, 'shadingShiftFactor': -0.06,
                 'shadingToonyFactor': 0.76, 'giEqualizationFactor': 0.83,
                 'outlineWidthMode': 'worldCoordinates' if outline else 'none', 'outlineWidthFactor': outline,
                 'outlineColorFactor': [0.10, 0.075, 0.085], 'outlineLightingMixFactor': 0.65}
        pbr = {'baseColorFactor': [*color, 1], 'metallicFactor': 0, 'roughnessFactor': 1}
        if texture is not None:
            pbr['baseColorTexture'] = {'index': texture}
            mtoon['shadeMultiplyTexture'] = {'index': texture}
        mat = {'name': name, 'pbrMetallicRoughness': pbr, 'alphaMode': 'OPAQUE', 'doubleSided': True,
               'extensions': {'VRMC_materials_mtoon': mtoon, 'KHR_materials_unlit': {}}}
        self.j['materials'].append(mat)
        return len(self.j['materials'])-1

    def save(self, filename):
        # Discard geometry made obsolete by silhouette edits and deleted clothes.
        access = set()
        for m in self.j['meshes']:
            for p in m['primitives']:
                access.update(p['attributes'].values())
                if 'indices' in p:
                    access.add(p['indices'])
                for t in p.get('targets', []):
                    access.update(t.values())
        for s in self.j['skins']:
            if 'inverseBindMatrices' in s:
                access.add(s['inverseBindMatrices'])
        for anim in self.j.get('animations', []):
            for s in anim['samplers']:
                access.update([s['input'], s['output']])
        amap = {old: i for i, old in enumerate(sorted(access))}
        for m in self.j['meshes']:
            for p in m['primitives']:
                p['attributes'] = {k: amap[v] for k, v in p['attributes'].items()}
                if 'targets' in p:
                    p['targets'] = [{k: amap[v] for k, v in a.items()} for a in p['targets']]
                if 'indices' in p:
                    p['indices'] = amap[p['indices']]
        for s in self.j['skins']:
            if 'inverseBindMatrices' in s:
                s['inverseBindMatrices'] = amap[s['inverseBindMatrices']]
        for anim in self.j.get('animations', []):
            for s in anim['samplers']:
                for k in ('input', 'output'):
                    s[k] = amap[s[k]]
        self.j['accessors'] = [self.j['accessors'][old] for old in sorted(access)]
        # Preserve views used by both dense and sparse accessors.
        refs = list(self.j['images'])
        for a in self.j['accessors']:
            refs.append(a)
            if 'sparse' in a:
                refs.extend([a['sparse']['indices'], a['sparse']['values']])
        keep = sorted({ref['bufferView'] for ref in refs if 'bufferView' in ref})
        mapping = {old: i for i, old in enumerate(keep)}
        for r in refs:
            if 'bufferView' in r:
                r['bufferView'] = mapping[r['bufferView']]
        blob = bytearray()
        views = []
        for i in keep:
            blob.extend(b'\0'*(-len(blob) % 4))
            v = dict(self.j['bufferViews'][i], buffer=0, byteOffset=len(blob), byteLength=len(self.views[i]))
            views.append(v)
            blob.extend(self.views[i])
        self.j['bufferViews'] = views
        self.j['buffers'] = [{'byteLength': len(blob)}]
        blob.extend(b'\0'*(-len(blob) % 4))
        header = json.dumps(self.j, ensure_ascii=False, separators=(',', ':')).encode()
        header += b' '*(-len(header) % 4)
        out = Path(filename)
        temp = out.with_suffix('.building')
        temp.write_bytes(struct.pack('<4sII', b'glTF', 2, 28+len(header)+len(blob)) +
                         struct.pack('<I4s', len(header), b'JSON')+header +
                         struct.pack('<I4s', len(blob), b'BIN\0')+blob)
        temp.replace(out)
