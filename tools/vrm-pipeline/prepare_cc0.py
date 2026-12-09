"""Fetch the three positively identified CC0 models and a pinned VRM add-on."""
from __future__ import annotations

import argparse
import hashlib
import io
from pathlib import Path
from typing import NamedTuple
from urllib.request import urlopen
from zipfile import ZipFile

ADDON_SHA = 'f305700eac4d48340c2845cdcad18964335760e4df4171a8f734daa4502a9479'
ADDON_URL = 'https://github.com/saturday06/VRM-Addon-for-Blender/releases/download/v4.10.5/VRM_Addon_for_Blender-4_10_5.zip'


class Source(NamedTuple):
    url: str
    archive_sha: str | None
    member: str | None
    model_sha: str


SOURCES = {
    'shibu': Source(
        'https://raw.githubusercontent.com/madjin/vrm-samples/'
        'e16eb187100149a315ad92c3c9968f1d5baa6c7d/vroid/beta/Sendagaya_Shibu.vrm',
        None,
        None,
        'b7bcad5e5890abc4d7c65f9afc31da2445db03197d44f1ec10447f9db5abeaff',
    ),
    'shino': Source(
        'https://opengameart.org/sites/default/files/sendagaya_shino.zip',
        'ff85ff42c1d041fd66dabdb46761a98557d7b55199f635769f3698a41c0a3696',
        'Sendagaya Shino.vrm',
        'f11b2648e7e588ae171ad1c32e465f84e5b130b1d1789e3a3702946c0981d2a9',
    ),
    'vivi': Source(
        'https://opengameart.org/sites/default/files/avatarsample_e.zip',
        '3b6808e241102221625380d3e5d6911efb5cd484f290bfa16955e1b65856b6b1',
        'AvatarSample_E.vrm',
        'aea824cc43a95dd022a57d460ed901534a45fc2ac195f26ffc4d0d5beb0d7911',
    ),
}


def checked(data, expected):
    actual = hashlib.sha256(data).hexdigest()
    if actual != expected:
        raise ValueError(f'Unexpected file SHA-256 {actual}, expected {expected}')
    return data


def prepare(cache, models):
    cache.mkdir(parents=True, exist_ok=True)
    for name in models:
        url, archive_sha, member, model_sha = SOURCES[name]
        destination = cache / f'{name}-vrm0.vrm'
        if destination.exists():
            checked(destination.read_bytes(), model_sha)
            continue
        with urlopen(url, timeout=90) as stream:
            data = stream.read()
        if archive_sha:
            with ZipFile(io.BytesIO(checked(data, archive_sha))) as archive:
                data = archive.read(member)
        destination.write_bytes(checked(data, model_sha))
    addon = cache / 'vrm-addon.zip'
    if not addon.exists():
        with urlopen(ADDON_URL, timeout=90) as stream:
            addon.write_bytes(checked(stream.read(), ADDON_SHA))
    with ZipFile(io.BytesIO(checked(addon.read_bytes(), ADDON_SHA))) as archive:
        archive.extractall(cache / 'addons')
    package = cache / 'addons/io_scene_vrm'
    if not package.exists():
        package.symlink_to('VRM_Addon_for_Blender-release', target_is_directory=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('models', nargs='*', default=['shino', 'shibu'])
    args = parser.parse_args()
    prepare(args.cache, args.models)
