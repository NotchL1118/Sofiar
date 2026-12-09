# Sofia 礼服资产工具

[孔雀蓝星绣礼装](../../design/vrm/sofia-atelier/README.md) 是项目的角色资产。模型维护、动作生成和验收共用该目录中的 `model.vrm`，骨骼、贴图和蒙皮均内嵌在模型里。

## 礼服

领片、蝴蝶结、腰封、衬裙和刺绣贴图可直接在现有模型上重建。安装 NumPy 和 Pillow 后，从仓库根目录运行下列命令可只读检查生成结果。修改服装设计后，去掉 `--check` 即可更新模型。

```sh
python3 tools/vrm-pipeline/model/build_atelier.py --check
```

## 动作与验收

在仓库根目录执行以下命令。生成动作需要 Python 3.10 或以上版本。校验与预览使用 Node.js、本机 Chrome 或 Chromium，以及 `qa/` 下的 npm 依赖。

```sh
python3 tools/vrm-pipeline/motions/generate.py
npm ci --prefix tools/vrm-pipeline/qa
node tools/vrm-pipeline/qa/check.mjs
```

生成器写入 15 个动作。校验器在礼服模型上播放这些动作，逐帧检查手臂、手指与衣物的交叠，并更新预览和 `verification.json`。[动作清单与烘焙](motions/README.md) · [校验说明](qa/README.md)
