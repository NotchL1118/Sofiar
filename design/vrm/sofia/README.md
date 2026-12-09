# Sofia 桌面角色资产

`model.vrm` 是 Sofia 的 VRM 1.0 角色，角色版本为 1.2。这版重修了耳廓与下颌，并重新制作了靛蓝色短发。金色四角星位于角色左鬓。模型包含贴图、骨架、表情和头发物理，可与联调用的 `placeholder.vrm` 共用八个动作。

[新版模型近照](previews/portrait.png) · [头部六视图](previews/head-turnaround.png) · [耳前与下颌的修改对比](previews/ear-comparison.png) · [发丝运动](previews/hair-motion-review.png) · [1.1 与 1.2 同机位比较](previews/face-comparison.png)

| 资产 | 使用方式 |
| --- | --- |
| `model.vrm` | 加载后播放 `motions/idle.vrma` 进入自然站姿。模型静止骨架为 T-Pose，正面朝向 +Z。 |
| `motions/idle.vrma`、`think.vrma`、`crossed_arms.vrma`、`drowsy.vrma` | 分别为待机、托腮、抱臂和打瞌睡。使用 Three.js 的 `LoopRepeat`。 |
| `motions/wave.vrma`、`stretch.vrma`、`sigh.vrma`、`flinch.vrma` | 分别为挥手、伸懒腰、叹气和受惊。使用 `LoopOnce`，在动作结束时回到待机。 |
| `previews/` | 含真模渲染的昼夜视图、挥手欢迎图，以及[动作](previews/motions.png)和[表情](previews/expressions.png)联系表。 |
| `verification.json` | 记录各文件的 SHA-256、实际播放结果、屏幕像素检查、各点击区域的关节局部坐标和摄影机测量值。 |

## 表情与交互

`neutral`、`happy`、`angry`、`sad`、`relaxed`、`surprised` 使用 VRM 标准表情名。双眼或单眼眨眼用 `blink`、`blinkLeft`、`blinkRight`，口型用 `aa`、`ih`、`ou`、`ee`、`oh`。另外提供 `blush`、`shy`、`sleepy`、`smug`。例如，分别设置 `angry` 与 `blush` 的权重，就能得到生气脸红。视线通过 `vrm.lookAt.target` 驱动。每帧在 mixer、表情和视线赋值后调用 `vrm.update(deltaSeconds)`。

桌面引擎可从 `sofia-asset://avatars/sofia/model.vrm` 读取模型。用于开发联调时，这个资源地址对应开发数据目录中的 `avatars/sofia/model.vrm`。八个动作使用相邻的 `motions/` 目录。使用 Pixiv 的 `VRMLoaderPlugin` 和 `VRMAnimationLoaderPlugin` 加载，用 `createVRMAnimationClip(animation, vrm)` 将动作绑定到目标模型。

## 来源与分发

正式 Sofia 的人物基底来自 pixiv 的 Sendagaya Shibu。当前模型内的 VRM 1.0 使用条件允许企业商用、修改和再分发。Sofia 的衣装、贴图加工、四角星、表情配置，以及这版短发的网格、贴图和蒙皮均由本项目制作。[Shibu 的 CC0 声明](https://vroid.pixiv.help/hc/en-us/articles/360012381793) · [VRM 1.0 使用许可](https://vrm.dev/licenses/1.0/)

联调模型使用 pixiv 明确以 CC0 发布的 Sendagaya Shino。八个动作是按本角色骨架创作的关键帧，单独采用 CC0 1.0，允许商用和再分发。[Shino 的 CC0 声明](https://vroid.pixiv.help/hc/en-us/articles/360013482714) · [动作许可](motions/LICENSE.txt)
