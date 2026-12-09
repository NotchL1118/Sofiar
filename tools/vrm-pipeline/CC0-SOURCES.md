# CC0 model sources

| Build input | Author and license evidence | Distribution copy |
| --- | --- | --- |
| `shino` — Sendagaya Shino, the integration fixture | pixiv Inc., [model-specific CC0 declaration](https://vroid.pixiv.help/hc/en-us/articles/360013482714-Sendagaya-Shino) | [OpenGameArt archive](https://opengameart.org/content/vroid-studio-cc0-models), `sendagaya_shino.zip` |
| `shibu` — Sendagaya Shibu, the Sofia source rig | pixiv Inc., [β Ver AvatarSample_1 CC0 declaration](https://vroid.pixiv.help/hc/en-us/articles/360012381793) | [VRoid samples mirror, pinned revision](https://github.com/madjin/vrm-samples/blob/e16eb187100149a315ad92c3c9968f1d5baa6c7d/vroid/beta/Sendagaya_Shibu.vrm) |
| `vivi` — alternate bob-haired source | pixiv Inc., [β Ver AvatarSample_2 CC0 declaration](https://vroid.pixiv.help/hc/en-us/articles/360014900273) | [OpenGameArt archive](https://opengameart.org/content/vroid-studio-cc0-models), `avatarsample_e.zip` |

These identified models carry the [CC0 1.0 Universal dedication](https://creativecommons.org/publicdomain/zero/1.0/). The lettered filename in the Vivi archive belongs to the older beta collection. `prepare_cc0.py` pins and verifies each downloaded model, archive and add-on by SHA-256.

## Rebuild from the repository root

Python 3.9+ fetches the free inputs. Blender 5.3.0 and [VRM Add-on for Blender 4.10.5](https://github.com/saturday06/VRM-Addon-for-Blender/releases/tag/v4.10.5) performed the conversion. The add-on is loaded from the cache for the duration of the build. Blender may generate fresh internal spring and node identifiers on each export.

```sh
cache=/private/tmp/sofia-vrm-inputs
blender=/Applications/Blender.app/Contents/MacOS/Blender
python3 tools/vrm-pipeline/prepare_cc0.py "$cache" shino shibu
BLENDER_USER_RESOURCES="$cache/blender-home" "$blender" --background --factory-startup --python-exit-code 1 --python tools/vrm-pipeline/convert_vrm0.py -- "$cache" shino design/vrm/sofia/placeholder.vrm
BLENDER_USER_RESOURCES="$cache/blender-home" "$blender" --background --factory-startup --python-exit-code 1 --python tools/vrm-pipeline/convert_vrm0.py -- "$cache" shibu "$cache/shibu-vrm1.vrm"
```

For Shino the conversion preserves the 54 mapped humanoid bones, facial expressions, bone-driven eye tracking, MToon materials and spring chains. Alpha-tested hair and facial cards give the transparent desktop a defined silhouette. The shipped `placeholder.vrm` SHA-256 is `cbe7982e029f1dfa4ef996e5fc489909629703fc7d1c3775ae5b5276eee3ef00`.
