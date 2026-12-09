# Sofia 模型与动作构建

当前 Sofia 使用 VRoid Studio 的 AvatarSample_A，保留样本的脸型、眼部贴图和发型。模型、八个动作、同机位对照和重建命令见 [AvatarSample_A 版交付说明](../../design/vrm/sofia-sample-a/README.md)。

同一角色有两套独立服装可选。[孔雀蓝星绣礼装](../../design/vrm/sofia-atelier/README.md) · [米色毛衣版备份](../../design/vrm/backups/sofia-sample-a-oatmeal.zip)

此前的 CC0 版本使用 Sendagaya Shibu 的骨架与表情，另行重建了脸型、虹膜和发型。[Shibu 版交付说明](../../design/vrm/sofia/README.md)

## 从仓库根目录重建 Shibu 版

1. 按 [免费来源与转换](CC0-SOURCES.md) 中的命令下载已固定哈希的 Shibu 和 Shino，用 Blender 导出两个 VRM 1.0 文件。Shino 是客户端的测试占位。
2. 使用带 NumPy 和 Pillow 的 Python 3.10 或以上版本运行以下命令。第一条命令的输入是上一步生成的 Shibu VRM 1.0。生成器中的剪裁、布料版型和发饰位置按此基底的身材设计。

   ```sh
   python3 tools/vrm-pipeline/model/build.py /private/tmp/sofia-vrm-inputs/shibu-vrm1.vrm
   python3 tools/vrm-pipeline/motions/generate.py --model design/vrm/sofia/model.vrm
   ```

3. 在本机安装 Chrome 或 Chromium，运行以下命令。校验器加载本地文件，绘制预览并对着色、表情、射线命中、发骨及动作逐项检查。使用 `--thumbnail` 把实机渲染的人像嵌入成品，再验收最终字节。

   ```sh
   npm ci --prefix tools/vrm-pipeline/qa
   node tools/vrm-pipeline/qa/check.mjs --preview
   python3 tools/vrm-pipeline/model/build.py /private/tmp/sofia-vrm-inputs/shibu-vrm1.vrm --thumbnail design/vrm/sofia/previews/portrait.png
   node tools/vrm-pipeline/qa/check.mjs > design/vrm/sofia/verification.json
   node tools/vrm-pipeline/qa/check.mjs --head-review
   node tools/vrm-pipeline/qa/check.mjs --hair-motion-review
   python3 tools/vrm-pipeline/qa/reference_portrait.py
   ```

对比两版面型时，使用 `node tools/vrm-pipeline/qa/check.mjs --face-review /path/to/previous/model.vrm`。它在相同相机、灯光和表情下分别渲染正面与 35° 侧面。

观察耳根与下颌时，用 `--head-review --bare-head` 为两个版本各出一套图，使用 `--out` 指定不同目录。通过 `python3 tools/vrm-pipeline/qa/ear_comparison.py 旧版图目录 新版图目录 对照.png` 可裁出相同位置的 35° 带发视图与 65° 去发视图。

[动作设计与烘焙](motions/README.md) · [运行时验收](qa/README.md)
