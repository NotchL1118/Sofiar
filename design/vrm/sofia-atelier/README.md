# Sofia · 孔雀蓝星绣礼装

[model.vrm](model.vrm) 是独立的 VRM 1.0 换装模型。孔雀蓝上衣搭配午夜蓝绣花裙，配有象牙白领片、酒红蝴蝶结和金色饰边。[同机位全身对照](previews/outfit-comparison.png) · [上身细节](previews/outfit-details.png) · [模型与动作实测](verification.json)

## 版本与备份

制作礼装使用了米色毛衣版的成品，原 VRM 的 SHA-256 为 `83fd7a771395790b1bf0d100b581f11c1394b241570d6a39e0f68939d8f79bfb`。仓库内 `design/vrm/backups/sofia-sample-a-oatmeal.zip` 保存了原版全部 24 个文件，包含模型、内嵌材质和贴图、8 个动作、预览与检验记录。解压后加载其中的 `model.vrm` 即可换回米色毛衣。

## 动作与使用条件

[motions/](motions/) 包含 15 个 30 FPS 原创 CC0 动作。播放器读取每个文件的 `animations[0].extras.loop` 选择循环或单次播放。单次动作从 `idle` 起始姿态出发并回到同一姿态，眼球、表情和口型留给客户端驱动。[动作预览](previews/motions.png) · [动作许可](motions/LICENSE.txt)

| 播放方式 | 动作文件名（均为 `.vrma`） |
| --- | --- |
| 循环驻留 | `idle` 自然站立、`think` 思考、`crossed_arms` 抱胸、`drowsy` 打瞌睡、`peek` 背手探头 |
| 单次姿势与手势 | `wave` 挥手、`stretch` 伸懒腰、`sigh` 叹气、`flinch` 受惊 |
| 单次互动反馈 | `nod` 连点两次头、`shake_head` 摇头、`tilt_head` 好奇歪头、`headpat_enjoy` 蹭手、`shy_fidget` 害羞合手、`cheer` 握拳欢呼 |

角色以 VRoid Studio 的 AvatarSample_A 为基底，适用 pixiv 公布的样本使用条件。[官方角色页](https://hub.vroid.com/en/characters/2843975675147313744/models/5644550979324015604) · [样本条款](https://vroid.pixiv.help/hc/en-us/articles/4402394424089)

## 在仓库中重建

从仓库根目录执行。Python 需要 NumPy 和 Pillow，渲染需要本机 Chrome 或 Chromium 以及 `tools/vrm-pipeline/qa` 的 npm 依赖。

```sh
assets=design/vrm/sofia-atelier
base=design/vrm/sofia-sample-a/model.vrm
python3 tools/vrm-pipeline/model/build_atelier.py --base "$base" --output "$assets/model.vrm"
node tools/vrm-pipeline/qa/check.mjs --assets "$assets" --outfit-source "$base"
python3 tools/vrm-pipeline/model/build_atelier.py --base "$base" --output "$assets/model.vrm" --thumbnail "$assets/previews/outfit-portrait.png"
python3 tools/vrm-pipeline/motions/generate.py --model "$assets/model.vrm" --out "$assets/motions"
node tools/vrm-pipeline/qa/check.mjs --assets "$assets"
python3 tools/vrm-pipeline/qa/verify_sample_a.py "$base" "$assets/model.vrm"
```
