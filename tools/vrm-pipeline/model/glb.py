"""Update the embedded images and dense garment buffers of the released Atelier VRM."""
from io import BytesIO
import json
import struct

import numpy as np
from PIL import Image


COMPONENT = {5121: 'u1', 5123: '<u2', 5125: '<u4', 5126: '<f4'}
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


class GLB:
    def __init__(self, source):
        magic, version, size, length, chunk = struct.unpack_from('<4sIII4s', source)
        if (magic, version, size, chunk) != (b'glTF', 2, len(source), b'JSON'):
            raise ValueError('Expected a binary glTF 2 model')
        self.j = json.loads(source[20:20 + length])
        binary_size, binary_chunk = struct.unpack_from('<I4s', source, 20 + length)
        blob = memoryview(source)[28 + length:]
        if binary_chunk != b'BIN\0' or len(blob) != binary_size or len(self.j['buffers']) != 1:
            raise ValueError('Expected one embedded binary buffer')
        self.views = []
        for view in self.j['bufferViews']:
            start, size = view.get('byteOffset', 0), view['byteLength']
            self.views.append(blob[start:start + size])

    def named_material(self, name):
        match, = ((i, m) for i, m in enumerate(self.j['materials']) if m['name'] == name)
        return match

    def read(self, index):
        a = self.j['accessors'][index]
        view = self.j['bufferViews'][a['bufferView']]
        dtype, width = np.dtype(COMPONENT[a['componentType']]), WIDTH[a['type']]
        return np.ndarray((a['count'], width), dtype=dtype, buffer=self.views[a['bufferView']],
                          offset=a.get('byteOffset', 0), strides=(view.get('byteStride', dtype.itemsize*width), dtype.itemsize))

    def replace_accessor(self, index, values):
        a = self.j['accessors'][index]
        slot = a['bufferView']
        view = self.j['bufferViews'][slot]
        if 'sparse' in a or a.get('byteOffset', 0) or 'byteStride' in view or len(self.views[slot]) != self.read(index).nbytes:
            raise ValueError('Trim geometry must have dedicated, densely packed accessors')
        data = np.asarray(values, dtype=COMPONENT[a['componentType']]).reshape(-1, WIDTH[a['type']])
        if a['type'] == 'SCALAR' and data.max() != np.max(values):
            raise ValueError('Trim exceeds the current index width')
        self.views[slot] = data.tobytes()
        a['count'] = len(data)
        if 'min' in a:
            a.update(min=data.min(axis=0).tolist(), max=data.max(axis=0).tolist())

    def replace_image(self, image_index, image):
        entry = self.j['images'][image_index]
        slot = entry['bufferView']
        # A different zlib build may encode identical pixels differently.
        # Retain the published payload when its pixels are already current.
        with Image.open(BytesIO(self.views[slot])) as old:
            if old.size == image.size and old.convert('RGBA').tobytes() == image.convert('RGBA').tobytes():
                return
        buf = BytesIO()
        image.save(buf, format='PNG', compress_level=7)
        entry['mimeType'] = 'image/png'
        self.views[slot] = buf.getvalue()

    def replace_base_color_image(self, material, image):
        texture = self.j['materials'][material]['pbrMetallicRoughness']['baseColorTexture']['index']
        self.replace_image(self.j['textures'][texture]['source'], image)

    def encode(self):
        blob = bytearray()
        for view, data in zip(self.j['bufferViews'], self.views, strict=True):
            blob.extend(b'\0'*(-len(blob) % 4))
            view.update(byteOffset=len(blob), byteLength=len(data))
            blob.extend(data)
        self.j['buffers'][0]['byteLength'] = len(blob)
        blob.extend(b'\0'*(-len(blob) % 4))
        header = json.dumps(self.j, ensure_ascii=False, separators=(',', ':')).encode()
        header += b' '*(-len(header) % 4)
        return (struct.pack('<4sII', b'glTF', 2, 28+len(header)+len(blob)) +
                struct.pack('<I4s', len(header), b'JSON') + header +
                struct.pack('<I4s', len(blob), b'BIN\0') + blob)
