# Coolbart-style Cutscene Player · 方块世界过场动画工作台

**一个人机协同的三维过场动画工作台。** 把一段故事——或对某部经典电影段落的逐镜参考——变成可读、可改的**宏语言**，再在浏览器里播放成体素风格的三维剪辑画面。

[English](README.md) · [许可证：MIT](LICENSE)

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node >= 18](https://img.shields.io/badge/Node-%E2%89%A518-339933.svg)](https://nodejs.org)
[![Dependencies: 0](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#快速开始)
[![Discussions: open](https://img.shields.io/badge/Discussions-open-blue.svg)](https://github.com/coolbart-cloud/coolbart-style-cutscene-player/discussions)

## 这是什么

Coolbart-style Cutscene Player（内部名「盒子剪辑台」）是一套跑在浏览器里的三维镜头调度、剪辑与播放工作台，面向在意**镜头怎么取景、怎么剪**而不只在意成片像素的创作者。

整条链路始终是可读、可 diff、可进 Git 的文本：

```
故事  ──►  分镜  ──►  宏语言（纯文本）  ──►  三维剪辑播放器（three.js，浏览器内）
   ▲            ▲              ▲                         │
   └────────────┴──────────────┴── 6 个转换方向 × 2 套引擎 = 12 条路径
```

- **输入**：故事文本、分镜文本，或参考图片（姿态识别 → 动作 → 宏）。
- **中间**：**宏语言**——逐行书写的 DSL，描述场景、镜头、人物动作、字幕、特效与依赖。它是导演/剪辑师与播放器之间可编辑的契约。
- **输出**：three.js 渲染的体素风格三维过场动画；以及一段能交给 Git、同事或大模型继续改的宏文本。

### 宏语言长什么样

```text
[场景]
type=plains
fog=0.3

[镜头]
0: cut shot=wide subject=center az=45 dist=8

[人物A]
0: walk path=-8,15,0;-1,15,0 speed=1.5
```

界面上每个操作最终都在改这棵 Node 树（8 种节点，一个节点 = 一条镜头 / 一个动作 / 一条字幕 / 一条依赖 / 一个特效）。没有隐藏的二进制工程文件：`exportMacroLanguage()` 是唯一的序列化出口，**宏文本就是工程本身**。

## 截图

以下截图全部在英文界面、**2880×1620** 全屏视口下截取，保证工作台所有面板一次完整显示；示例内容为内置预设 *Cliff Trial（断崖试剑）*。

**故事 → 分镜 → 宏语言**（`/`）：三级文本工作区，可正向、可反向转换（6 个方向 × 2 套引擎 = 12 条路径），每一步都是可编辑的文本；三栏下方是 12 个一键预设（6 个快速填充 + 6 个电影感预设）以及进入剪辑台的入口。

![故事、分镜与宏语言工作区](docs/readme/01-story-storyboard-macro.png)

**剪辑播放器**：载入 42 镜的 *Cliff Trial* 预设（播放头 2.0 秒）——中间是带实时字幕的 3D 主画面，左侧是镜头工具（景别、机位调度、锚点、焦段、影调、发射角），右侧是动作库（按家族分组的 80 个角色动作），底部是时间线：机位轨上 42 个彩色镜头块，加上两条角色动作轨。

![剪辑播放器载入 42 镜 Cliff Trial 预设（2.0 秒处）](docs/readme/02-cut-player.png)

**场景小地图**：同一预设的俯视调度图（放大到 3.9×）——中间是带时间标签的运动路径、朝向环与机位覆盖标记，左侧两个画中画是主画面实况与第三人称环绕机位。

![场景小地图编辑态](docs/readme/03-scene-minimap.png)

## 为什么做这个

2026 年底，**GPT‑6.3 Astra** 这类通用大模型已经能自己写代码驱动 Blender / Three.js，按一句提示词渲染出完整短片——「提示词进，成片出」。这条路在「产出片段」上很强，但它没有给**专业的剪辑师、摄影师留一个能站的位置**：分镜埋在生成的代码里，唯一的方向盘是再写一句提示词。

这个项目站的是互补的那一边：

- **模型起草，人拍板。** 故事 → 分镜 → 宏可以由大模型起草（也可以走确定性本地算法），但每一步都是一扇人可读、可改、可重跑的文本窗口。
- **专业功力保持显式。** 景别、焦段、机位方位/距离/俯仰、180° 轴线、过肩正反打、手持还是固定、命中顿帧与切点……全写在宏里，而不是被模型平均掉。
- **经典电影参考变成可执行的镜头表。** 一段经典桥段可以被逐镜拆解（切点、构图、动作节拍）并复刻成宏语言行——「模仿这种电影语言」最后落成一条可编辑的时间线，而不是一段不透明的视频。
- **没有黑箱。** 工作台自带判据套件（`盒子剪辑台/判据/manifest.json` 登记 559 条断言）和 16 册操作手册；行为是靠断言守住的，不是靠口头承诺。

一句话：**这是给「导演、剪辑、摄影仍然在做决定」的那一部分工作准备的工作台**——人机协同的镜头设计、剪辑与回放。

## 给谁用

- 想在 AI 辅助影视制作里保有镜头级控制权的导演、剪辑师、分镜/预演（previz）美术。
- 想**改**一段影像的语言、而不只是重摇提示词的 AI 视频创作者。
- 用体素/像素方块世界做游戏过场、土制动画（machinima）的人。
- 研究影视前期与剪辑里「人机协同」的开发者与研究者。

## 里面有什么

### 页面

| 路径 | 页面 | 用途 |
|---|---|---|
| `/` | 主页面 | 故事 → 分镜 → 宏语言，三个文本窗口 + 12 条转换路径 |
| `/cut-player.html` | 剪辑播放器 | 主工具：6+1 个模块——左侧边栏、拼接视图、3D 主画面、两个小地图画中画、俯视地图、汇流图（节点图） |
| `/pose-studio.html` | 图片识别 · 单图 | 图片 → 关键点 → 关节角 → 宏语言 |
| `/pose-studio-dual.html` | 图片识别 · 双图 | 起止双图 → 动作序列 → 宏语言 |
| `/shot-reference.html` | 镜头参考表 | 69 项镜头颗粒对照 |
| `/studio/` | 影棚 | 体素建筑/场景生产路径 |

### 宏语言携带的电影语言词汇

| 维度 | 数量 | 例子 |
|---|---|---|
| 景别 | 18 | `EXTREME_WIDE`、`MEDIUM`、`CLOSE_UP`、`OVER_SHOULDER`、`OTS_CLOSE`、`HIGH_ANGLE`、`BIRD_EYE`、`POV`、`INSERT` … |
| 运镜/机位轨迹 | 20 | `dolly_in`、`whip_pan`、`orbit`、`dutch_tilt` … |
| 取景锚点 | 30 | `head`、`chestplate`、`right_hand`、`leftProp`、`rightProp`、`hip` … |
| 焦段 | 5 | `wide_spatial`、`natural_35mm`、`portrait_compression`、`macro_detail`、`telephoto` |
| 支撑/质感 | 3 | `locked_off`、`handheld`、`gimbal` |
| 人物动作 | 80 | walk / run、`draw_sword`、`sheathe_sword`、`roll_out`、`pant_on_knee`、`talk` … |
| 场景预设 | 12 | `cliff-duel-25`、`rain-duel-40`、`snow-platform-35`、`arena-finale-30` … |

### 两套引擎、12 条转换路径

故事 / 分镜 / 宏三者之间的每个转换方向都有**确定性本地算法**与可选的**大模型管线**；大模型失败时降级回本地算法，不静默失败。纯本地模式可完全离线运行——只有 API 转换模式才需要大模型 API Key。

### 剪辑播放器的 6+1 个模块

1. 左侧边栏（镜头属性、表单）
2. 右侧拼接视图（角色标签 + 建模卡、动作库、宏语言）
3. 中间 3D 主画面
4. 小地图 A 框——主画面实况（滚轮 = 时间）
5. 小地图 B 框——第三人称环绕（拖拽 = 环绕）
6. 小地图主地图——俯视编辑人物走位
+1. **汇流图**——完整节点图；两三个角色在同一时间、同一位置相遇时形成「汇流组」，可派生 F1–F4 四机位正反打（过肩 + 特写）。

## 快速开始

环境要求：**Node.js ≥ 18**（ESM）。**不要跑 `npm install`**——仓库零 npm 依赖，Three.js r160 与 MediaPipe 已随包放在 `盒子剪辑台/vendor/`。

```bash
cd 盒子剪辑台
DEPLOY_RUN_PORT=5010 node server.mjs
# 打开 http://localhost:5010/            （故事 → 分镜 → 宏语言）
#      http://localhost:5010/cut-player.html   （三维剪辑播放器）
```

- 服务**必须在 `盒子剪辑台/` 内启动**（`ROOT` 默认取 `process.cwd()`）。
- `盒子剪辑台/` 与 `蓝图资产库/` **必须保持同级、名字一字不改**（代码里写死了中文目录名）。
- `node server.mjs 5010` 无效——端口走环境变量 `DEPLOY_RUN_PORT`。
- 静态兜底只补 `/` 与 `/` 结尾：`/studio/` 可以，`/studio` 404。
- **显示**：工作台按宽屏、全屏窗口布局。剪辑播放器顶部工具栏是一整行约 20 个控件，需要约 2800px 宽度——1920px 下会有一部分被裁掉；请用全屏窗口（上方截图即 2880×1620）或把页面缩小（Ctrl/⌘ −）。首页与小地图在 1440px 以上即可正常显示。

自检（自己拉 server，跑完自杀，不占 5010）：

```bash
node 盒子剪辑台/判据/selftest-5010.mjs
# → === 自检通过：7 页面 / 18 模块 / 3 API / 1 转换链路 ===
```

可选增强：

- **姿态识别（DWPose）**：需要 Python 环境（`numpy` / `Pillow` / `onnxruntime` / `cv2`，见 `盒子剪辑台/requirements.txt`）以及 ONNX 权重 `dwpose_models/dw-ll_ucoco_384.onnx`（约 128MB，**未入库**）。没有它们只影响两个姿态端点，其余功能不受影响。
- **大模型转换模式**：需要配置一个 LLM API Key（在工作台的模型设置页或本地配置文件，配置文件不入库）。本地确定性模式不需要任何 Key。

## 仓库结构

```
Coolbart-style Cutscene Player/
├── README.md                        ← 英文说明（GitHub 首页）
├── README.zh-CN.md                  ← 中文说明（本文件）
├── 文档导航.md                      ← 内部导航：该读哪本、去哪找
├── LICENSE                          ← MIT
├── CLI手册/                          ← 操作面唯一权威（16 分册 + 1 份气泡全表）
├── 封装相关事项/                      ← 设计契约与风险账本
├── 多镜头汇流图-权威手册.md            ← 工程索引（机制、函数、判据口径）
├── 00-权威认知/                      ← 认知库（对照表 / Node 手册 / 程序文件卡 / 参考实现）
├── 蓝图资产库/                       ← 执行必须的资产（须与 盒子剪辑台/ 同级）
└── 盒子剪辑台/                       ← 唯一主工具
    ├── server.mjs                   ← 唯一后端 + 静态服务
    ├── cli.mjs                      ← CLI 入口（宏、校验、战斗对齐、配方机位…）
    ├── cut-player.html              ← 剪辑播放器外壳（6+1 模块）
    ├── index.html                   ← 故事 / 分镜 / 宏语言主页
    ├── js/                          ← 引擎 / 转换器 / 动作库 / 预设
    ├── studio/                      ← 体素影棚
    ├── lib/                         ← cli.mjs 核心实现与 headless 播放器
    ├── docs/                        ← 契约、指南、实证
    ├── vendor/                      ← Three.js r160、MediaPipe（随包）
    ├── dwpose_models/               ← 姿态权重（未入库，自备）
    └── 判据/                         ← 断言层（manifest.json 是登记处）
```

## 文档去向

详细文档以中文写成。入口：

- `CLI手册/00-总览.md`——术语表、Node 树、6+1 模块、手册怎么读。
- `CLI手册/12-宏语言语法.md`——宏语言完整语法。
- `CLI手册/16-运行与验证.md`——怎么跑、依赖什么、怎么验收。
- `盒子剪辑台/docs/macro-author-guide.html` / `macro-author-guide-en.html`——宏语言编写导览。
- `盒子剪辑台/docs/WP34-电影复刻宏语言与播放态自动协同指导说明-20261227.md`——电影桥段逐镜复刻的方法。
- `多镜头汇流图-权威手册.md`——每个机制在代码里的位置。

界面支持中/英文切换（`localStorage` 的 `workbench-ui-lang` 设为 `en`，或用页面里的语言开关）；本仓库 README 的截图以英文界面为主。

## 状态与后续

- **状态**：活跃的个人研究项目，早期公开版本。工作台可以跑，当前基线上判据全绿；但接口、宏语法细节和页面布局仍可能变化。
- **近期**：整理英文文档入口、补充更多逐镜电影参考拆解、继续推进人机协同的镜头设计工作流（电影参考 → 可执行镜头表、姿态动作入口、镜头覆盖工具）。
- **未包含**：DWPose 权重、大体积样片素材与本地过程文件不入库（见 `.gitignore`）。

## 参与贡献

欢迎提 Issue 和 PR —— 缺陷报告、镜头语言建议、文档/翻译修正、小功能都可以。

- 开发环境、自检命令和 PR 清单见 [CONTRIBUTING.md](CONTRIBUTING.md)。
- 提问、想法和交流：[Discussions](https://github.com/coolbart-cloud/coolbart-style-cutscene-player/discussions)。
- 请遵守 [行为准则](CODE_OF_CONDUCT.md)。
- 安全问题请按 [SECURITY.md](SECURITY.md) 私下报告（Security 标签页 → Report a vulnerability），不要发公开 Issue。
- Issue 模板在 `.github/ISSUE_TEMPLATE/`（缺陷报告、功能建议）。

## 许可与致谢

- 代码与文档：**MIT**（见 [LICENSE](LICENSE)）。
- 随包的第三方：Three.js r160（MIT）、MediaPipe（Apache-2.0）——见 `盒子剪辑台/vendor/README.md`。
- DWPose 权重不随仓库分发，启用姿态识别时请按它自己的许可获取。
