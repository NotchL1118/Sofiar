# Sofia 动作

八个 30 FPS 原创骨骼动作位于 `design/vrm/sofia/motions/`。四个持续姿态可循环，四个单次动作从 `idle` 的起始姿势出发并回到该姿势。引擎应显式设置循环方式，跨姿态切换可做短交叉淡化。所有动作都给运行时留出了头骨、眼球、口型和表情通道。

| 文件 | 时长 | 播放 |
| --- | ---: | --- |
| `idle.vrma` | 6.0 s | 循环，手臂自然下垂并轻微呼吸 |
| `think.vrma` | 7.2 s | 循环，右手托腮，左手托肘 |
| `crossed_arms.vrma` | 5.4 s | 循环，左前臂在下、右前臂在上 |
| `drowsy.vrma` | 6.4 s | 循环，慢慢垂颈点头 |
| `wave.vrma` | 2.8 s | 单次，右手掌心朝前，来回挥动 |
| `stretch.vrma` | 4.0 s | 单次，双手举过头顶 |
| `sigh.vrma` | 3.0 s | 单次，吸气抬肩再低头垂肩 |
| `flinch.vrma` | 1.2 s | 单次，上身轻微后撤并抬手 |

## 重建与验收

在仓库根目录运行以下命令。生成器使用 Python 3.10+ 标准库，从正式模型的 T 姿势测量骨长，求手臂姿势并烘焙 `VRMC_vrm_animation`。骨长会影响托腮、抱臂等接触位置。

```sh
python3 tools/vrm-pipeline/motions/generate.py --model design/vrm/sofia/model.vrm
```

每次生成都会计算关键帧的实际关节位置，检查托腮、抱臂、举手，检查单次动作的起止姿势，以及循环边界两侧的角速度。运行完整的渲染校验即可更新 [八动作预览](../../../design/vrm/sofia/previews/motions.png)。校验需要独立目录的 Node 依赖与本机 Chrome 或 Chromium。

```sh
npm ci --prefix tools/vrm-pipeline/qa
node tools/vrm-pipeline/qa/check.mjs
```

动作按 [CC0 1.0](../../../design/vrm/sofia/motions/LICENSE.txt) 提供。
