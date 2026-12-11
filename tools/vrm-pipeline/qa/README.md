# 孔雀蓝礼服资产验收

在仓库根目录执行以下命令。运行时需要本机 Chrome 或 Chromium。若浏览器装在自定义路径，可用 `CHROME_BIN` 指定可执行文件。Playwright 从本地文件加载模型和动作。

```sh
npm ci --prefix tools/vrm-pipeline/qa
node tools/vrm-pipeline/qa/check.mjs
```

默认资产目录是 `design/vrm/sofia-atelier/`。完整检查要求目录内存在 `model.vrm` 和指定的 13 个 `motions/*.vrma`。动作缺失或多出会报错。程序将 JSON 报告写到标准输出，校验失败时返回非零退出码。默认会把 12 张图片写入 `previews/`，完整验收通过后以原子替换方式更新 `verification.json`。

## 检查内容

- **模型和表情**。使用 Khronos glTF 校验器和 Pixiv VRM 运行时验证包内文件，记录大小与 SHA-256。检查 T-Pose、必需骨骼、蒙皮、MToon、贴图与面数预算。实际渲染眼球追踪、标准表情、口型和可独立叠加的脸红通道。
- **相机、鼠标和头发**。实测近中远三个机位和头顶、脸颊、胸、双肩、双手的射线命中。检测透明边界，并在 60 FPS 下模拟 50 帧点头和侧倾，检查发束位移及碰撞球重叠。
- **动作**。核对 30 FPS 采样、4 个循环和 9 个单次动作。循环的首尾姿态与速度必须连续。单次动作的首尾必须与同包 `idle` 完全一致，并保留视线、表情和口型通道给运行时。逐帧检查手掌、手指、衣袖与礼服各部分的穿插，包括外裙和衬裙。报告记录检查帧数和发现穿插的位置。袖子上半段与上衣缝合，垂臂时腋下布料会相贴，这一段不计入穿插。肩关节 7 厘米内的布料单边不得超过 30 毫米，防止一整块长面片横跨肩部，在手臂后伸时塌出缺口。
- **预览**。输出昼夜全身及肖像、挥手欢迎图、表情图、13 个动作的预览图，以及本款礼服的近照、背面、上衣与裙摆细节。动作图的每格有一个全身视角和两个代表帧。

## 常用参数

```sh
# 使用副本进行完整验收，预览和 JSON 都写入临时目录
node tools/vrm-pipeline/qa/check.mjs --assets /path/to/sofia-atelier \
  --out /tmp/sofia-previews > /tmp/sofia-verification.json

# 用 idle 和 wave 快速拍摄模型、欢迎图和礼服细节
node tools/vrm-pipeline/qa/check.mjs --preview --out /tmp/sofia-previews
```

快速拍图只加载 `idle` 和 `wave`，同样执行透明边界检查。正式验收先播放多段动作，再让头发随模型回到站姿。单独拍图时头发的起始状态不同，细发梢可能触发一个孤立像素提示并返回非零，图片仍会保存。发布时使用完整命令。

指定 `--out` 时，报告仅写到标准输出。加上 `--wait` 可以等待正在生成的必需文件。
