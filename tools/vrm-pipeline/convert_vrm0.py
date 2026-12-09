"""Convert one of the CC0 sources from prepare_cc0.py using Blender's VRM exporter."""
import hashlib
import json
from pathlib import Path
import struct
import sys

import addon_utils
import bpy

sys.dont_write_bytecode = True
script_dir = Path(__file__).resolve().parent
sys.path.insert(0, str(script_dir))
from prepare_cc0 import SOURCES


def run(operator, **kwargs):
    if operator(**kwargs) != {'FINISHED'}:
        raise RuntimeError(f'{operator} failed')


def convert(cache, key, output):
    src = cache / f'{key}-vrm0.vrm'
    data = src.read_bytes()
    if hashlib.sha256(data).hexdigest() != SOURCES[key].model_sha:
        raise ValueError(f'The CC0 conversion applies only to the identified {key} model')
    original = json.loads(data[20:20 + struct.unpack_from('<I', data, 12)[0]])['extensions']['VRM']
    sys.path.insert(0, str(cache / 'addons'))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if addon_utils.enable('io_scene_vrm', default_set=True, persistent=True) is None:
        raise RuntimeError('Could not activate the pinned VRM add-on')
    run(bpy.ops.import_scene.vrm, filepath=str(src))
    armature = next(obj for obj in bpy.data.objects if obj.type == 'ARMATURE')
    ext = armature.data.vrm_addon_extension
    ext.spec_version = '1.0'
    name = {'armature_object_name': armature.name}
    run(bpy.ops.vrm.assign_vrm1_humanoid_human_bones_automatically, **name)
    run(bpy.ops.vrm.assign_vrm1_expressions_from_vrm0, **name)
    run(bpy.ops.vrm.assign_spring_bone1_from_vrm0, **name)
    meta = ext.vrm1.meta
    titles = {'shibu': 'Sendagaya Shibu', 'shino': 'Sendagaya Shino', 'vivi': 'Vivi'}
    meta.vrm_name = titles[key]
    meta.version = '1.0'
    meta.authors.clear()
    meta.authors.add().value = 'pixiv Inc. / VRoid Project'
    meta.thumbnail_image = ext.vrm0.meta.texture
    meta.other_license_url = 'https://creativecommons.org/publicdomain/zero/1.0/'
    articles = {'shibu': '360012381793', 'shino': '360013482714', 'vivi': '360014900273'}
    meta.references.add().value = f'https://vroid.pixiv.help/hc/en-us/articles/{articles[key]}'
    meta.avatar_permission = 'everyone'
    meta.commercial_usage = 'corporation'
    meta.credit_notation = 'unnecessary'
    meta.modification = 'allowModificationRedistribution'
    meta.allow_redistribution = True
    for field in (
        'allow_excessively_violent_usage',
        'allow_excessively_sexual_usage',
        'allow_political_or_religious_usage',
        'allow_antisocial_or_hate_usage',
    ):
        setattr(meta, field, True)
    # VRM 0.x faces -Z; VRM 1.0 faces +Z. This is a head-local, Y-up offset.
    first_person = original['firstPerson']
    offset = first_person['firstPersonBoneOffset']
    ext.vrm1.look_at.offset_from_head_bone = (-offset['x'], offset['y'], -offset['z'])
    for source, dest in (
        ('HorizontalInner', 'horizontal_inner'),
        ('HorizontalOuter', 'horizontal_outer'),
        ('VerticalDown', 'vertical_down'),
        ('VerticalUp', 'vertical_up'),
    ):
        curve = first_person['lookAt' + source]
        prop = getattr(ext.vrm1.look_at, 'range_map_' + dest)
        prop.input_max_value = curve['xRange']
        prop.output_scale = curve['yRange']
    # The engine fixture uses binary coverage at the hair silhouette and eyelashes.
    if key == 'shino':
        for material in bpy.data.materials:
            toon = material.vrm_addon_extension.mtoon1
            if toon.enabled and toon.alpha_mode == 'BLEND':
                toon.alpha_mode = 'MASK'
                toon.alpha_cutoff = 0.35
    output.parent.mkdir(parents=True, exist_ok=True)
    run(bpy.ops.export_scene.vrm, filepath=str(output), armature_object_name=armature.name, export_try_sparse_sk=True)


if __name__ == '__main__':
    cache_path, model, target = sys.argv[sys.argv.index('--') + 1:]
    convert(Path(cache_path).resolve(), model, Path(target).resolve())
