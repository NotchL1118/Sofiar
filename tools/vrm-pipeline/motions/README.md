# Sofia 动作

孔雀蓝礼装的 [动作目录](../../../design/vrm/sofia-atelier/motions/) 包含 13 个 30 FPS 原创骨骼动作。4 个循环姿态在首尾平滑衔接，9 个单次动作以同一 `idle` 姿态起落。播放器按 `animations[0].extras.loop` 选择播放方式，跨姿态切换可做短交叉淡化。点头、摇头等互动使用头颈骨骼，眼球跟随、表情及口型由客户端驱动。

| 文件 | 时长 | 播放 |
| --- | ---: | --- |
| `idle.vrma` | 6.0 s | 循环，呼吸时双臂垂在裙侧，手肘微弯，从侧面看位于肩膀下方 |
| `think.vrma` | 7.2 s | 循环，右手食指轻点下颌，左手掌心朝内扶住右肘，重心在两脚间慢慢移动，目光时而抬起 |
| `drowsy.vrma` | 6.4 s | 循环，慢慢垂颈点头 |
| `peek.vrma` | 5.6 s | 循环，双手背后、轻轻前倾探头观察 |
| `wave.vrma` | 3.4 s | 单次，先微微下沉再抬手，以手肘为轴挥动，手腕和头部随后跟上，幅度逐渐减小 |
| `sigh.vrma` | 3.0 s | 单次，吸气抬肩再低头垂肩 |
| `flinch.vrma` | 2.8 s | 单次，上身先缩一下，双手一前一后护在胸前，停顿后慢慢放下 |
| `nod.vrma` | 1.5 s | 单次，颈、头和胸配合轻快点头两次 |
| `shake_head.vrma` | 1.8 s | 单次，左右摇头后回正 |
| `tilt_head.vrma` | 2.2 s | 单次，头偏向一侧并短暂停留，同侧肩膀配合 |
| `headpat_enjoy.vrma` | 2.2 s | 单次，头颈侧倾轻蹭、双肩放松回正 |
| `shy_fidget.vrma` | 4.4 s | 单次，低头对手指，脚尖内扣、腰身轻轻扭动，中途抬眼偷看一下又低下头 |
| `cheer.vrma` | 3.2 s | 单次，屈膝蓄力后踮脚举起右拳，再振臂两次，左拳收在胸前 |

## 重建与验收

从仓库根目录运行以下命令。生成器使用 Python 3.10+ 标准库，默认读取礼服版的 [model.vrm](../../../design/vrm/sofia-atelier/model.vrm)，将 13 个动作写入模型旁的 `motions/`。可用 `--model` 指定同一模型的其他位置，用 `--out` 在空目录中重建。

```sh
python3 tools/vrm-pipeline/motions/generate.py
```

`idle`、`drowsy`、`sigh` 和 `flinch` 的躯干、手指和手臂均由 Python 编舞逐帧计算。它们的 VRMA 记录[创作参考骨架](authoring_rig.json)，每行依次是骨名、父骨名及相对父骨的三轴静态偏移（米）。其余九个动作读取本次生成的 `idle` 首帧，以实际模型骨架烘焙。

`think`、`wave`、`shy_fidget` 和 `cheer` 由 [choreography.py](choreography.py) 编排。每个动作是一组以秒为单位的样条关键帧：髋部先动，脊柱、头、手肘、手腕和手指依次晚几帧跟上，膝盖随重心弯曲，脚尖留在原地。停住的姿势也保持呼吸和重心移动，生成器会拒绝中途静止的片段。一次干净重建仅需本目录的源码、参考骨架和礼服模型。

生成器校验姿态和循环接缝。完整校验加载礼装 VRM 和全部 13 个 VRMA，在 Three.js 中逐帧检查手、手臂及衣袖与礼装的交叠。下列命令生成[动作预览](../../../design/vrm/sofia-atelier/previews/motions.png)，通过后写入[验收报告](../../../design/vrm/sofia-atelier/verification.json)。校验需要独立目录的 Node 依赖与本机 Chrome 或 Chromium。

```sh
npm ci --prefix tools/vrm-pipeline/qa
node tools/vrm-pipeline/qa/check.mjs --assets design/vrm/sofia-atelier
```

动作按 [CC0 1.0](../../../design/vrm/sofia-atelier/motions/LICENSE.txt) 提供。
