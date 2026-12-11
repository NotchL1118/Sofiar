# Sofia 礼服资产工具

[孔雀蓝星绣礼装](../../design/vrm/sofia-atelier/README.md) 是项目的角色资产。模型维护、动作生成和验收共用该目录中的 `model.vrm`，骨骼、贴图和蒙皮均内嵌在模型里。

## 礼服

上衣、袖子、外裙、领片、蝴蝶结、腰封、衬裙和刺绣贴图可直接在现有模型上重建。`model/body_form.npz` 是从样板身体提取的人台，包含体型、蒙皮权重和外裙下摆的褶型。`bodice.py` 在人台上铺出上衣网格：袖窿是网格里真实的开口，袖子与它共用一圈顶点，肩部因此能随手臂连续弯曲。`gown.py` 负责其余裁片的缝制，并删去被衣服完全遮住的皮肤。安装 NumPy、SciPy 和 Pillow 后，从仓库根目录运行下列命令可只读检查生成结果。修改服装设计后，去掉 `--check` 即可更新模型。

```sh
python3 tools/vrm-pipeline/model/build_atelier.py --check
```

## 动作与验收

### 逐个看动作

在仓库根目录运行 `pnpm motions:preview`，然后用浏览器打开 [动作预览.html](dist/动作预览.html)。页面内置桌面端当前的模型和全部动作，可以离线打开。选择动作后，可慢放、拖动时间轴、逐帧查看，或旋转模型检查侧面和背面。

「表情」面板列出模型支持的情绪、眼部动作、口型和自定义表情。点选即可预览，也可以调节强度或叠加脸红。暂停时同样可以试表情。选择「脸部」可拉近镜头，「跟随动作」可恢复动作文件自带的表情。

要看新增或修改的动作，在页面中打开本地目录。选择 `design/vrm/sofia-atelier/motions/` 即可用内置模型试播该目录里的所有 `.vrma`。选择含 `model.vrm` 和 `motions/` 的上一级目录，则使用同目录的模型。修改文件后重新选择目录即可载入新版。再次运行构建命令会将 `apps/desktop/assets/avatar/` 的最新内容打包进 HTML。

### 生成与校验

在仓库根目录执行以下命令。生成动作需要 Python 3.10 或以上版本。校验与预览使用 Node.js、本机 Chrome 或 Chromium，以及 `qa/` 下的 npm 依赖。

```sh
python3 tools/vrm-pipeline/motions/generate.py
npm ci --prefix tools/vrm-pipeline/qa
node tools/vrm-pipeline/qa/check.mjs
```

生成器写入 13 个动作。校验器在礼服模型上播放这些动作，逐帧检查手臂、手指与衣物的交叠，并更新预览和 `verification.json`。[动作清单与烘焙](motions/README.md) · [校验说明](qa/README.md)
