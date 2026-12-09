"""An indigo colourway and a gold temple clip for VRoid AvatarSample_A."""
import argparse
from pathlib import Path

import numpy as np
from PIL import Image

from glb import GLB


HAIR_MATERIALS = {f'F00_000_Hair_00_HAIR_0{i}' for i in range(1, 5)}
LUMINANCE_WEIGHTS = np.array([0.26, 0.59, 0.15])
LUMINANCE_STOPS = np.array([0, 23, 40, 72, 110, 149, 191, 232, 255])
INDIGO_PALETTE = np.array([
    (5, 7, 14), (20, 22, 34), (34, 37, 53), (62, 65, 87), (96, 98, 123),
    (135, 136, 160), (180, 180, 198), (226, 225, 236), (250, 249, 254),
])


def recolour(model, materials):
    # The artist's painted roots, reflections and fine strands establish the
    # luminance. Remap only their colour and keep the original cutout alpha.
    textures = model.j['textures']
    hair_images = set()
    for index in materials:
        material = model.j['materials'][index]
        base = material['pbrMetallicRoughness']['baseColorTexture']
        shade = material['extensions']['VRMC_materials_mtoon']['shadeMultiplyTexture']
        for slot in (base, shade):
            hair_images.add(textures[slot['index']]['source'])

    for index, material in enumerate(model.j['materials']):
        if index not in materials:
            slot = material.get('pbrMetallicRoughness', {}).get('baseColorTexture')
            if slot and textures[slot['index']]['source'] in hair_images:
                raise ValueError('This export shares a hair colour texture with the body.')

    for image in sorted(hair_images):
        pixels = np.array(model.image(image))
        luminance = pixels[:, :, :3] @ LUMINANCE_WEIGHTS
        for channel in range(3):
            tint = np.interp(luminance, LUMINANCE_STOPS, INDIGO_PALETTE[:, channel])
            pixels[:, :, channel] = np.rint(tint).astype('uint8')
        model.set_image(image, Image.fromarray(pixels))

    # The donor also paints the under-hair cap onto its face and body atlases.
    # Only the brown ink inside these two UV regions belongs to the cap.
    for material in model.j['materials']:
        is_face = material['name'] == 'F00_000_00_Face_00_SKIN'
        if not is_face and material['name'] != 'F00_000_00_Body_00_SKIN':
            continue
        texture_index = material['pbrMetallicRoughness']['baseColorTexture']['index']
        image = textures[texture_index]['source']
        pixels = np.asarray(model.image(image)).copy()
        height, width = pixels.shape[:2]
        rows, columns = np.ogrid[:height, :width]
        u = (columns + 0.5) / width
        v = (rows + 0.5) / height
        if is_face:
            cap_region = (v < 0.43) | ((v < 0.66) & (abs(u - 0.5) > 0.34))
        else:
            cap_region = (abs(u - 0.5) < 0.127) & (v > 0.776)
        luminance = pixels[:, :, :3] @ LUMINANCE_WEIGHTS
        red = pixels[:, :, 0].astype(int)
        green = pixels[:, :, 1].astype(int)
        cap = cap_region & (luminance < 163.0) & (red > green + 9)
        blend = np.clip((163.0 - luminance[cap]) / 22.0, 0, 1)
        for channel in range(3):
            original = pixels[:, :, channel][cap]
            tint = np.interp(luminance[cap], LUMINANCE_STOPS, INDIGO_PALETTE[:, channel])
            pixels[:, :, channel][cap] = np.rint(original * (1 - blend) + tint * blend)
        model.set_image(image, Image.fromarray(pixels))


def linear(rgb):
    srgb = np.array(rgb) / 255
    return np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4).tolist()


def hair_surface(triangles):
    """Return the frontmost hair triangle, barycentric weights and Z at an XY point."""
    origin = triangles[:, 0, :2]
    edge_ab = triangles[:, 1, :2] - origin
    edge_ac = triangles[:, 2, :2] - origin
    determinant = edge_ab[:, 0] * edge_ac[:, 1] - edge_ab[:, 1] * edge_ac[:, 0]
    nondegenerate = abs(determinant) > 1e-12

    def sample(x, y):
        dx, dy = (np.array([x, y]) - origin).T
        weight_b = np.divide(
            dx * edge_ac[:, 1] - dy * edge_ac[:, 0], determinant,
            out=np.full_like(determinant, -2.0), where=nondegenerate,
        )
        weight_c = np.divide(
            edge_ab[:, 0] * dy - edge_ab[:, 1] * dx, determinant,
            out=np.full_like(determinant, -2.0), where=nondegenerate,
        )
        candidates = np.flatnonzero(
            (weight_b >= -0.00001) & (weight_c >= -0.00001) & (weight_b + weight_c <= 1.00001)
        )
        if not len(candidates):
            raise ValueError('The pin placement does not intersect the Sample A temple.')
        barycentric = np.stack([1 - weight_b - weight_c, weight_b, weight_c], axis=1)
        depths = np.sum(triangles[candidates, :, 2] * barycentric[candidates], axis=1)
        front = candidates[np.argmax(depths)]
        depth = float(triangles[front, :, 2] @ barycentric[front])
        return front, barycentric[front], depth

    return sample


def anchor_weights(triangle_joints, triangle_weights, barycentric):
    """Interpolate the strand's four strongest skin influences at the fastening point."""
    contributions = {}
    for joint_ids, weights, vertex_weight in zip(triangle_joints, triangle_weights, barycentric):
        for joint, weight in zip(joint_ids, weights):
            contributions[joint] = contributions.get(joint, 0.0) + vertex_weight * weight
    strongest = sorted(contributions.items(), key=lambda item: -item[1])[:4]
    joint_ids = np.zeros(4, dtype='uint16')
    weights = np.zeros(4)
    for index, (joint, amount) in enumerate(strongest):
        joint_ids[index] = joint
        weights[index] = amount
    weights /= weights.sum()
    return joint_ids, weights


def pin(model, hair_node, material_ids):
    hair = model.j['nodes'][hair_node]
    positions, joints, weights = [], [], []
    for primitive in model.j['meshes'][hair['mesh']]['primitives']:
        if primitive['material'] not in material_ids:
            continue
        attributes = primitive['attributes']
        corners = model.read(primitive['indices']).reshape(-1, 3)
        positions.extend(model.read(attributes['POSITION'])[corners])
        joints.extend(model.read(attributes['JOINTS_0'])[corners])
        weights.extend(model.read(attributes['WEIGHTS_0'])[corners])
    sample = hair_surface(np.array(positions, dtype=float))

    # Physical left is +X. The fastening point sits just outside and above the iris.
    temple_x, temple_y = 0.0715, 1.456
    triangle, barycentric, temple_z = sample(temple_x, temple_y)
    clip_joints, clip_weights = anchor_weights(joints[triangle], weights[triangle], barycentric)
    slope_x = (sample(temple_x + 0.003, temple_y)[2] - sample(temple_x - 0.003, temple_y)[2]) / 0.006
    slope_y = (sample(temple_x, temple_y + 0.003)[2] - sample(temple_x, temple_y - 0.003)[2]) / 0.006

    def surface(dx, dy, relief):
        # Roll the slide up across the temple. The tangent plane supports the
        # pin across small gaps between locks, while raised strands set its depth.
        offset_x = dx * 0.974 - dy * 0.225
        offset_y = dx * 0.225 + dy * 0.974
        x = temple_x + offset_x
        y = temple_y + offset_y
        hair_z = sample(x, y)[2]
        tangent_z = temple_z + slope_x * offset_x + slope_y * offset_y
        return [x, y, max(hair_z, tangent_z - 0.0008) + 0.0007 + relief]

    finishes = [('gold', (218, 166, 83)), ('light bevel', (255, 218, 142)), ('edge', (153, 106, 56))]
    materials = [
        model.material('Sofia gold clip ' + label, linear(color), linear(color), outline=0)
        for label, color in finishes
    ]
    faces_by_finish = [[] for _ in materials]

    def emboss(outline, height, depth, center_x=0.0):
        tip = surface(center_x, 0, height)
        back_center = surface(center_x, 0, -depth)
        for index, (ax, ay) in enumerate(outline):
            bx, by = outline[(index + 1) % len(outline)]
            front_a, front_b = surface(ax, ay, 0), surface(bx, by, 0)
            back_a, back_b = surface(ax, ay, -depth), surface(bx, by, -depth)
            finish = 0 if index % 3 else 1
            faces_by_finish[finish].append([front_a, front_b, tip])
            faces_by_finish[2].extend((
                [front_a, back_a, back_b], [front_a, back_b, front_b], [back_b, back_a, back_center],
            ))

    # Each segment seats the narrow bar on the curved temple. The beveled
    # four-point star shares the bar's rigid attachment and sits over its end.
    bar_edges = np.linspace(-0.0246, 0.0034, 9)
    for left, right in zip(bar_edges, bar_edges[1:]):
        bar = [(left, -0.00085), (right, -0.00085), (right, 0.00085), (left, 0.00085)]
        emboss(bar, 0.0008, 0.00055, (left + right) / 2)
    star = [
        (0, -0.0111), (0.0022, -0.0020), (0.0120, 0), (0.0020, 0.0021),
        (0, 0.0131), (-0.0021, 0.0020), (-0.0102, 0), (-0.0021, -0.0020),
    ]
    emboss(star, 0.0018, 0.0007)

    primitives = []
    for material, faces in zip(materials, faces_by_finish):
        triangles = np.array(faces)
        normals = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
        normals /= np.linalg.norm(normals, axis=1)[:, None]
        vertices = triangles.reshape(-1, 3)
        count = len(vertices)
        primitives.append({
            'material': material,
            'indices': model.accessor(np.arange(count), 'SCALAR', 5123),
            'attributes': {
                'POSITION': model.accessor(vertices, 'VEC3', bounds=True),
                'NORMAL': model.accessor(np.repeat(normals, 3, axis=0), 'VEC3'),
                'JOINTS_0': model.accessor(np.tile(clip_joints, (count, 1)), 'VEC4', 5123),
                'WEIGHTS_0': model.accessor(np.tile(clip_weights, (count, 1)), 'VEC4'),
            },
        })

    clip_mesh = len(model.j['meshes'])
    model.j['meshes'].append({'name': 'Sofia • four-point gold clip', 'primitives': primitives})
    clip_node = len(model.j['nodes'])
    transform_keys = ('skin', 'matrix', 'translation', 'rotation', 'scale')
    clip = {key: value for key, value in hair.items() if key in transform_keys}
    clip.update(name='Sofia • left temple clip', mesh=clip_mesh)
    model.j['nodes'].append(clip)
    for parent in [*model.j['scenes'], *model.j['nodes'][:clip_node]]:
        children = parent.get('nodes', parent.get('children', []))
        if hair_node in children:
            children.append(clip_node)
    annotations = model.vrm.get('firstPerson', {}).get('meshAnnotations', [])
    for annotation in annotations:
        if annotation['node'] == hair_node:
            annotations.append({'node': clip_node, 'type': annotation['type']})
            break


def style_sample_a(g, with_clip=True):
    materials = {index for index, material in enumerate(g.j['materials']) if material['name'] in HAIR_MATERIALS}
    if len(materials) != len(HAIR_MATERIALS):
        raise ValueError('Expected the four independently textured hair materials of AvatarSample_A.')
    recolour(g, materials)
    if with_clip:
        hair = next(
            index for index, node in enumerate(g.j['nodes'])
            if 'mesh' in node and all(
                primitive['material'] in materials for primitive in g.j['meshes'][node['mesh']]['primitives']
            )
        )
        pin(g, hair, materials)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--no-clip', action='store_true')
    args = parser.parse_args()
    model = GLB(args.source)
    style_sample_a(model, not args.no_clip)
    model.save(args.output)
