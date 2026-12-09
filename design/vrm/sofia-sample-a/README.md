# Sofia · AvatarSample_A

[model.vrm](model.vrm) 是供 Sofia 桌面端加载的 VRM 1.0 角色，基于 VRoid Studio 的 AvatarSample_A。原样角色为棕色短发、琥珀眼、蓝色系带白开衫。可在 [VRoid 官方角色页](https://hub.vroid.com/en/characters/2843975675147313744/models/5644550979324015604) 核对形象。

Sofia 保留 A 的脸型、眼部绘制、发束轮廓和原生表情。头发改为靛蓝，角色左鬓加金色四角星发夹，服装换为米色圆领毛衣和蓝色牛仔裙。独立的 `blush` 可以与情绪、口型叠加，另有 `shy`、`sleepy` 和 `smug`。两张对照图来自本机 Three.js 加载原始 VRM 和交付 VRM 后的同机位渲染。[原版与改版](previews/sample-a-comparison.png) · [全身](previews/day-full-front.png) · [实测记录](verification.json)

[motions/](motions/) 包含八个 VRMA 骨骼动作。播放器可将 `idle`、`think`、`crossed_arms`、`drowsy` 设为循环，将 `wave`、`stretch`、`sigh`、`flinch` 设为单次播放。

## 使用与分发

角色基底版权归 pixiv Inc.。官方条件允许商业使用、修改及符合条件的再分发，禁止将样本标记为 CC0 或对原样模型数据收费再分发。分发衍生模型时应保留其使用条件。八个原创动作由 Sofia 贡献者按 CC0 1.0 提供。[pixiv 完整条款](https://vroid.pixiv.help/hc/en-us/articles/4402394424089) · [动作许可](motions/LICENSE.txt)

## 来源与重建

原始 VRM 0.x 文件内的名称为 `AvatarSample_A`，作者为 `VRoid`，SHA-256 为 `b86b0b8a66d48911431d6f920a5211a974226f83aa672eca3f3dfade58ac346e`。此包使用 Blender 5.3.1 和 VRM Add-on for Blender 4.10.5 转换。转换器校验模型和插件的固定哈希，将官方条件和原角色页写入 VRM 1.0 元数据。两次独立转换产生的中间模型 SHA-256 均为 `ebc67508d5454b53c80b5cfeeb21519ddc948177818cd287f75368641d5023c2`。[固定版本的原始文件](https://github.com/madjin/vrm-samples/blob/e16eb187100149a315ad92c3c9968f1d5baa6c7d/vroid/stable/AvatarSample_A.vrm) · [插件发行版](https://github.com/saturday06/VRM-Addon-for-Blender/releases/tag/v4.10.5)

在仓库根目录执行以下命令。macOS 上可将 `blender` 替换为 `/Applications/Blender.app/Contents/MacOS/Blender`。后处理需要装有 NumPy 和 Pillow 的 Python，运行渲染验证需要 Chrome 或 Chromium。

```sh
work=$(mktemp -d)
assets=design/vrm/sofia-sample-a
curl -fL 'https://raw.githubusercontent.com/madjin/vrm-samples/e16eb187100149a315ad92c3c9968f1d5baa6c7d/vroid/stable/AvatarSample_A.vrm' -o "$work/original.vrm"
curl -fL 'https://github.com/saturday06/VRM-Addon-for-Blender/releases/download/v4.10.5/VRM_Addon_for_Blender-4_10_5.zip' -o "$work/addon.zip"
BLENDER_USER_RESOURCES="$work/blender" blender --background --factory-startup --python-exit-code 1 \
  --python tools/vrm-pipeline/convert_sample_a.py -- "$work/original.vrm" "$work/source.vrm" --addon-zip "$work/addon.zip"
python3 tools/vrm-pipeline/model/build_sample_a.py "$work/source.vrm" --output "$assets/model.vrm"
npm ci --prefix tools/vrm-pipeline/qa
node tools/vrm-pipeline/qa/check.mjs --assets "$assets" --sample-source "$work/original.vrm"
python3 tools/vrm-pipeline/model/build_sample_a.py "$work/source.vrm" --output "$assets/model.vrm" --thumbnail "$assets/previews/sample-a-portrait.png"
node tools/vrm-pipeline/qa/check.mjs --assets "$assets" --model-only
python3 tools/vrm-pipeline/qa/verify_sample_a.py "$work/source.vrm" "$assets/model.vrm"
```
