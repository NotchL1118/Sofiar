# Sofia 动作

孔雀蓝礼装的 [动作目录](../../../design/vrm/sofia-atelier/motions/) 包含 15 个 30 FPS 原创骨骼动作。5 个循环姿态在首尾平滑衔接，10 个单次动作以同一 `idle` 姿态起落。播放器按 `animations[0].extras.loop` 选择播放方式，跨姿态切换可做短交叉淡化。点头、摇头等互动使用头颈骨骼，眼球跟随、表情及口型由客户端驱动。

| 文件 | 时长 | 播放 |
| --- | ---: | --- |
| `idle.vrma` | 6.0 s | 循环，手臂自然下垂并轻微呼吸 |
| `think.vrma` | 7.2 s | 循环，右手托腮，左手托肘 |
| `crossed_arms.vrma` | 5.4 s | 循环，左前臂在下、右前臂在上 |
| `drowsy.vrma` | 6.4 s | 循环，慢慢垂颈点头 |
| `peek.vrma` | 5.6 s | 循环，双手背后、轻轻前倾探头观察 |
| `wave.vrma` | 2.8 s | 单次，右手掌心朝前，来回挥动 |
| `stretch.vrma` | 4.0 s | 单次，双手举过头顶 |
| `sigh.vrma` | 3.0 s | 单次，吸气抬肩再低头垂肩 |
| `flinch.vrma` | 1.2 s | 单次，上身轻微后撤并抬手 |
| `nod.vrma` | 1.5 s | 单次，颈、头和胸配合轻快点头两次 |
| `shake_head.vrma` | 1.8 s | 单次，左右摇头后回正 |
| `tilt_head.vrma` | 2.2 s | 单次，头偏向一侧并短暂停留，同侧肩膀配合 |
| `headpat_enjoy.vrma` | 2.2 s | 单次，头颈侧倾轻蹭、双肩放松回正 |
| `shy_fidget.vrma` | 2.6 s | 单次，低头合手，上身小幅左右摇晃 |
| `cheer.vrma` | 2.2 s | 单次，双手握拳轻抬，上身弹动 |

## 重建与验收

从仓库根目录运行以下命令。生成器使用 Python 3.10+ 标准库，默认读取礼服版的 [model.vrm](../../../design/vrm/sofia-atelier/model.vrm)，将 15 个动作写入模型旁的 `motions/`。可用 `--model` 指定同一模型的其他位置，用 `--out` 在空目录中重建。

```sh
python3 tools/vrm-pipeline/motions/generate.py
```

八个基础动作的躯干、手指和手臂均由 Python 编舞逐帧计算。它们的 VRMA 记录[创作参考骨架](authoring_rig.json)，每行依次是骨名、父骨名及相对父骨的三轴静态偏移（米）。求解礼服的袖口、领结和裙摆间隙时使用实际模型的骨长。其余七个互动动作读取本次生成的 `idle` 首帧，以实际模型骨架烘焙。一次干净重建仅需本目录的源码、参考骨架和礼服模型。

生成器校验姿态和循环接缝。完整校验加载礼装 VRM 和全部 15 个 VRMA，在 Three.js 中逐帧检查手、手臂及衣袖与礼装的交叠。下列命令生成[动作预览](../../../design/vrm/sofia-atelier/previews/motions.png)，通过后写入[验收报告](../../../design/vrm/sofia-atelier/verification.json)。校验需要独立目录的 Node 依赖与本机 Chrome 或 Chromium。

```sh
npm ci --prefix tools/vrm-pipeline/qa
node tools/vrm-pipeline/qa/check.mjs --assets design/vrm/sofia-atelier
```

动作按 [CC0 1.0](../../../design/vrm/sofia-atelier/motions/LICENSE.txt) 提供。
