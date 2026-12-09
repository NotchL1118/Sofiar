"""Convert the pinned pixiv AvatarSample_A VRM 0.x to VRM 1.0 using Blender."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import addon_utils
import bpy

MODEL_SHA256 = 'b86b0b8a66d48911431d6f920a5211a974226f83aa672eca3f3dfade58ac346e'
ADDON_SHA256 = 'f305700eac4d48340c2845cdcad18964335760e4df4171a8f734daa4502a9479'
TERMS = 'https://vroid.pixiv.help/hc/en-us/articles/4402394424089'
MODEL_PAGE = 'https://hub.vroid.com/en/characters/2843975675147313744/models/5644550979324015604'


def verify(path, expected):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f'SHA-256 does not match the pinned file: {path}')
    return data


def run(operator, **kwargs):
    if operator(**kwargs) != {'FINISHED'}:
        raise RuntimeError(f'{operator} failed')


def convert(source, output, addon_zip):
    if source == output:
        raise ValueError('Choose a different output path to preserve the original VRM.')
    data = verify(source, MODEL_SHA256)
    json_size, = struct.unpack_from('<I', data, 12)
    vrm0 = json.loads(data[20:20 + json_size])['extensions']['VRM']
    original = vrm0['meta']
    if (original['title'], original['author'], original['licenseName']) != ('AvatarSample_A', 'VRoid', 'Other'):
        raise ValueError('Expected the unmodified VRoid AvatarSample_A with pixiv sample terms.')

    verify(addon_zip, ADDON_SHA256)
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as work_dir:
        work = Path(work_dir)
        with ZipFile(addon_zip) as archive:
            archive.extractall(work)
        (work/'VRM_Addon_for_Blender-release').rename(work/'io_scene_vrm')
        sys.path.insert(0, str(work))
        bpy.ops.wm.read_factory_settings(use_empty=True)
        if addon_utils.enable('io_scene_vrm', default_set=True, persistent=True) is None:
            raise RuntimeError('Could not activate VRM Add-on for Blender 4.10.5')

        # The identified sample permits alterations under the linked terms. A
        # background import needs the add-on's headless confirmation mechanism.
        os.environ['BLENDER_VRM_AUTOMATIC_LICENSE_CONFIRMATION'] = 'true'
        run(bpy.ops.import_scene.vrm, filepath=str(source))
        armature = next(obj for obj in bpy.data.objects if obj.type == 'ARMATURE')
        extension = armature.data.vrm_addon_extension
        extension.spec_version = '1.0'
        rig = {'armature_object_name': armature.name}
        run(bpy.ops.vrm.assign_vrm1_humanoid_human_bones_automatically, **rig)
        run(bpy.ops.vrm.assign_vrm1_expressions_from_vrm0, **rig)
        run(bpy.ops.vrm.assign_spring_bone1_from_vrm0, **rig)

        # The Blender add-on appends a fresh UUID to these display names on
        # each import. The VRM references the entries by index. Retain the
        # source labels with a stable index so identical inputs reproduce bytes.
        physics = extension.spring_bone1
        for entries in (physics.collider_groups, physics.springs):
            for index, entry in enumerate(entries):
                label = entry.vrm_name.rsplit('-', 1)[0]
                entry.vrm_name = f'{label}-{index + 1:02d}'

        meta = extension.vrm1.meta
        meta.vrm_name = original['title']
        meta.version = '1.0'
        meta.authors.clear()
        meta.authors.add().value = 'VRoid Project / pixiv Inc.'
        meta.copyright_information = 'AvatarSample_A © pixiv Inc. Subject to the VRoid Studio sample model conditions.'
        meta.references.add().value = MODEL_PAGE
        meta.references.add().value = TERMS
        meta.other_license_url = TERMS
        meta.thumbnail_image = extension.vrm0.meta.texture
        meta.avatar_permission = 'everyone'
        meta.commercial_usage = 'corporation'
        meta.credit_notation = 'unnecessary'
        meta.modification = 'allowModificationRedistribution'
        meta.allow_redistribution = True
        meta.allow_excessively_violent_usage = original['violentUssageName'] == 'Allow'
        meta.allow_excessively_sexual_usage = original['sexualUssageName'] == 'Allow'
        meta.allow_antisocial_or_hate_usage = False
        meta.allow_political_or_religious_usage = False

        first_person = vrm0['firstPerson']
        offset = first_person['firstPersonBoneOffset']
        look = extension.vrm1.look_at
        look.offset_from_head_bone = (-offset['x'], offset['y'], -offset['z'])
        for old, new in [('HorizontalInner', 'horizontal_inner'), ('HorizontalOuter', 'horizontal_outer'),
                         ('VerticalDown', 'vertical_down'), ('VerticalUp', 'vertical_up')]:
            source_map = first_person['lookAt' + old]
            target_map = getattr(look, 'range_map_' + new)
            target_map.input_max_value = source_map['xRange']
            target_map.output_scale = source_map['yRange']

        result = work/'converted.vrm'
        run(bpy.ops.export_scene.vrm, filepath=str(result), export_try_sparse_sk=True, **rig)
        result.replace(output)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Pinned original AvatarSample_A VRM 0.x')
    parser.add_argument('output', type=Path, help='Destination for the VRM 1.0 conversion')
    parser.add_argument('--addon-zip', type=Path, required=True, help='Official 4.10.5 add-on ZIP')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:])
    convert(args.source.resolve(), args.output.resolve(), args.addon_zip.resolve())
