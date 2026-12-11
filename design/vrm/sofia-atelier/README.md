# Sofia · 孔雀蓝星绣礼装

桌面端的 3D 角色文件是 [model.vrm](model.vrm)，格式为 VRM 1.0。模型内嵌骨骼、表情、材质与贴图。接入时将模型和同级的 `motions/` 一起复制到客户端资产目录，保留相对路径。[全身正面](previews/day-full-front.png) · [礼服背面](previews/outfit-back.png) · [刺绣与领结](previews/outfit-details.png)

## 动作

[motions/](motions/) 包含 13 个 30 FPS 骨骼动作。播放器读取 `animations[0].extras.loop` 选择循环或单次播放。单次动作从本包 `idle` 的首帧出发并回到同一姿势。眼球跟随、表情和口型由客户端驱动。[动作预览](previews/motions.png)

自然站立时手肘微弯，手掌朝向大腿。整套动作逐帧检查中，手掌和手指均在裙外。衣袖与腰封、外裙没有交叠，垂臂时只在腋下与上衣相贴。全身待机预览的发梢有一个孤立的半透明像素。[本版检查结果](motion-inspection.json) · [上次全部通过的记录](verification.json)

| 播放方式 | 动作文件名（均为 `.vrma`） |
| --- | --- |
| 循环姿态 | `idle` 自然站立、`think` 思考、`drowsy` 打瞌睡、`peek` 背手探头 |
| 单次动作 | `wave` 挥手、`sigh` 叹气、`flinch` 受惊 |
| 单次互动 | `nod` 连点两次头、`shake_head` 摇头、`tilt_head` 好奇歪头、`headpat_enjoy` 蹭手、`shy_fidget` 害羞合手、`cheer` 握拳欢呼 |

## 来源与维护

角色基于 VRoid Studio 的 AvatarSample_A（© pixiv Inc.），模型内保留了来源与适用条款。Sofia 贡献者制作的 13 个动作按 CC0 1.0 提供。[角色来源](https://hub.vroid.com/en/characters/2843975675147313744/models/5644550979324015604) · [模型使用条件](https://vroid.pixiv.help/hc/en-us/articles/4402394424089) · [动作许可](motions/LICENSE.txt)

维护礼服、重新生成动作或更新预览的命令见[资产工具说明](../../../tools/vrm-pipeline/README.md)。
