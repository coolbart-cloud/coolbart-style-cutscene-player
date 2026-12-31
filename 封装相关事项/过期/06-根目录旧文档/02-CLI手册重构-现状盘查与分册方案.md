# CLI 手册重构 · 现状盘查与分册方案（v2 修订）
> ## ⛔ 已归档（2026-10-27）
>
> **本文件是历史记录，不描述现行系统。不要按本文执行。**
>
> - 归档原因：这是建册前的规划文档。16 个分册已按它建成，规划本身不再驱动执行。
> - 现行依据：`CLI手册/00-总览.md` §7（分册索引与分层）
> - 原文：一字未改，仅在标题下加本块。归档前副本在仓库外 `D:/workbuddy/_方块世界-过程归集/05-备份/20261027-认知收口第二轮/`。
> - 回到索引：`过期/00-归档索引.md`
>

> 日期：2026-10-27
> 状态：只查不改，纯规划。等用户确认后再动笔写分册。
> 语言规范：ASD-STE 100（短句、一指令一句、术语先定义、条件先于命令）。
> v2 修订：按用户原话重定义 6+1 模块。旧版模块划分有误，已作废。

---

## 一、核心原理（先读这段）

底层是**唯一一套播放算法**。
输入是 Node 树（动作节点 + 镜头节点 + 字幕节点 + 依赖边）。
输出是渲染画面。

7 个模块不是 7 套算法。
它们是同一套 Node 树的 7 个切面。
有的切面显示全部字段，有的只显示子集。
有的切面允许改字段，有的只允许看。

改字段的入口可能在 A 模块。
改完后 B、C、D 模块都会反映这个改动。
因为它们读的是同一份 Node 数据。

---

## 二、6+1 模块（按用户原话定义）

### 模块清单

| # | 模块 | DOM id | 性质 | 看什么 | 能改什么 |
|---|---|---|---|---|---|
| ① | 左边侧边栏 | cam-panel | 编辑态为主 | 镜头参数表（景别/机位/运镜/汇流/运动） | 滑杆下拉改待添加参数；点 + 按钮落节点 |
| ② | 右边拼接视图 | chainTab | 编辑态 | 选中角色的镜头链、字幕链、建模卡 | 点节点改参数；拖动作替换 |
| ③ | 中间播放区 | viewport | 播放态 | 3D 演出画面（角色+镜头+字幕合成） | 不改。只拖拽旋转视角、滚轮缩放 |
| ④ | 小地图 A 框 | pipBoxA | 播放态 | 主画面实况（和 ③ 同一份渲染） | 滚轮=推进/后退时间。不改数据 |
| ⑤ | 小地图 B 框 | pipBoxB | 播放态 | 第三人称镜头运动预览 | 拖拽=360°环绕视角；滚轮=推拉。不改数据 |
| ⑥ | 小地图主地图 | minimapCanvas | 编辑态 | 俯视地图 + 角色轨迹 + 动作起止点 | 拖圆点改位置；拖箭头改朝向；点部署写回 |
| +1 | 汇流图 | flowExpand | 编辑态 | 节点图（动作节点 + 依赖边 + F1-F4 副本） | 拖节点改时间；拖端口建依赖；双击删边 |

### 模块性质区分

- **播放态模块**（③④⑤）：只看，不改 Node。
  - ③ 是主画面。
  - ④ 是主画面的小窗复刻（滚轮=时间轴）。
  - ⑤ 是第三人称预览窗（拖拽=视角旋转）。
- **编辑态模块**（①②⑥+1）：可以改 Node。
  - ① 是参数表单。填完点 + 按钮才落节点。
  - ② 是按角色分组的节点列表。
  - ⑥ 是俯视拖拽编辑。暂存后点部署才写回。
  - +1 是节点图。拖节点直接改时间。

---

## 三、Node 字段 × 模块可见性对照表

### 3.1 Node 类型清单（当前已有）

| Node 类型 | 说明 | 谁产生的 |
|---|---|---|
| character_track | 一条人物轨（A/B/C） | addTrackBtn |
| action | 一个动作（走/跑/跳/定点姿态…） | 从动作库拖入时间线 |
| camera_cut | 硬切镜头（景别+锚点+焦段+器械+关系） | addCutBtn |
| camera_rig | 运镜轨迹（摇/移/环绕/变焦/复合…） | addRigBtn |
| camera_converge | 汇流镜头（多人物同框全景） | addConvergeBtn |
| camera_move | 相机空间运动（移动/环绕/跟随） | addMoveBtn |
| subtitle | 一句对白 | addSubBtn |
| dependency_edge | 依赖边（A 完成后延迟触发 B） | 汇流图拖端口 |

### 3.2 每个 Node 字段在哪些模块可见/可改

图例：
- 👁 = 播放态可见（只读）
- ✏️ = 编辑态可改
- — = 不可见

| Node 字段 | ① 左边栏 | ② 拼接视图 | ③ 主画面 | ④ A框 | ⑤ B框 | ⑥ 小地图 | +1 汇流图 |
|---|---|---|---|---|---|---|---|
| action.type（动作类型） | — | ✏️ 点卡片替换 | 👁 角色表演 | 👁 同左 | 👁 同左 | 👁 轨迹点 | ✏️ 拖节点 |
| action.startTime | ① 时间输入 | ✏️ 显示 | 👁 播放头 | 👁 同步 | — | — | ✏️ 拖节点 |
| action.duration | — | ✏️ 显示 | 👁 片段长度 | 👁 同步 | — | — | ✏️ |
| action.position (X/Z) | ① charPosList ✏️ | — | 👁 角色站位 | 👁 | 👁 | ✏️ 拖圆点 | — |
| action.facing | — | — | 👁 角色朝向 | 👁 | 👁 | ✏️ 拖箭头 | — |
| camera.shotType（景别） | ① camShotGrid ✏️ | ✏️ 点节点改 | 👁 取景远近 | 👁 | 👁 | — | ✏️ 副本卡 |
| camera.anchor（锚点） | ① camAnchor ✏️ | ✏️ | 👁 取景中心 | 👁 | 👁 | — | ✏️ |
| camera.lens（焦段） | ① camLens ✏️ | ✏️ | 👁 视野宽窄 | 👁 | 👁 | — | ✏️ |
| camera.support（器械） | ① camSupport ✏️ | — | 👁 运动质感 | 👁 | 👁 | — | — |
| camera.relation（关系） | ① camRelation ✏️ | — | 👁 距离方位微调 | 👁 | 👁 | — | — |
| camera.azimuth（方位角） | ① camLaunchAbs ✏️ | ✏️ copyPoseAz | 👁 机位方向 | 👁 | 👁 | — | ✏️ |
| camera.distance（距离） | ① camFreeDist ✏️ | ✏️ copyPoseDist | 👁 机位远近 | 👁 | 👁 | — | ✏️ |
| camera.elevation（俯仰） | ① camFreeElev ✏️ | ✏️ copyPoseElev | 👁 机位高低 | 👁 | 👁 | — | ✏️ |
| camera.facing（人物朝向） | ① camFreeFacing ✏️ | — | 👁 | 👁 | 👁 | ✏️ | — |
| camera.rig（运镜轨迹） | ① camRigGrid ✏️ | ✏️ 镜头链 | 👁 相机运动 | 👁 | 👁 B框主看这个 | — | ✏️ |
| camera.rigAmp（运镜幅度） | ① camRigAmp ✏️ | — | 👁 | 👁 | 👁 | — | — |
| camera.convergeGroup | ① camConvergeGroup ✏️ | ✏️ | 👁 同框角色 | 👁 | 👁 | — | ✏️ 组 |
| camera.radius（汇流半径） | ① camConvergeRadius ✏️ | — | — | — | — | — | ✏️ |
| camera.heightBias | ① camConvergeHeightBias ✏️ | — | 👁 机位高度 | 👁 | 👁 | — | — |
| camera.moveType（移动/环绕/跟随） | ① camMoveGrid ✏️ | ✏️ | 👁 | 👁 | 👁 B框主预览 | — | — |
| camera.over（过肩） | — | ✏️ camOver | 👁 构图 | 👁 | 👁 | — | ✏️ 副本卡 |
| camera.subject（拍谁） | ① camSubject ✏️ | ✏️ camSubjectEdit | 👁 | 👁 | 👁 | — | ✏️ |
| subtitle.text | ① subText ✏️ | ✏️ 字幕链 | 👁 字幕 | 👁 A框有字幕 | — | — | ✏️ |
| subtitle.speaker | ① subSpeaker ✏️ | ✏️ | — | — | — | — | ✏️ |
| dependency_edge | — | — | — | — | — | — | ✏️ 拖端口建/双击删 |

---

## 四、按钮分类：改 Node vs. 外围设置

### 4.1 直接改 Node 的按钮

| 按钮 | 改什么 Node 字段 | 在哪个模块 |
|---|---|---|
| addCutBtn | 新增 camera_cut | ① |
| addRigBtn | 新增 camera_rig | ① |
| addConvergeBtn | 新增 camera_converge | ① |
| addMoveBtn | 新增 camera_move | ① |
| addSubBtn | 新增 subtitle | ① |
| addTrackBtn | 新增 character_track | 顶栏 |
| camNodeList ✕ | 删 camera 节点 | ① |
| subList ✕ | 删 subtitle | ① |
| restoreShotBtn | 恢复 camera 默认值 | ① |
| replaceActApplyBtn | 改 action.type | +1 / ② |
| minimapDeploy | 写回 action.position/facing | ⑥ |
| flowDeployBtn | 写回汇流图暂存 | +1 |
| depApplyBtn | 新增 dependency_edge | +1 |
| macroApplyBtn | 整树重建 | ① 宏预览 |
| importMacroBtn | 整树重建 | 顶栏 |
| exportMacroBtn | 读 Node 树导文本 | 顶栏 |

### 4.2 滑杆/下拉的关键语义

滑杆和下拉本身**不改 Node**。
它们改的是"待添加参数"。
只有点了 addCutBtn / addRigBtn / addConvergeBtn / addMoveBtn，参数才落成 Node。

例：
拖 camFreeDist 滑杆。
此时没有任何 Node 被改。
只是右边栏表单上的数字变了。
点了 addMoveBtn 后，当前滑杆值才写进新 camera_move 节点。

### 4.3 外围设置按钮（不改 Node）

| 按钮 | 作用 | 在哪个模块 |
|---|---|---|
| playBtn / pauseBtn / stopBtn | 控制播放头 | 顶栏 |
| rateInput | 全局播放速度 | 顶栏 |
| tailDurationInput | 手动总时长 | 顶栏 |
| sceneSelect | 换背景世界 | 顶栏 |
| langToggle | 切气泡语言 | 顶栏 |
| seekBar / curTime | 跳时间点 | 顶栏 |
| expandFlowBtn / collapseFlowBtn / tlToggle | 切视图 | 时间线工具条 |
| minimapModeEdit / View | 切编辑/只读 | ⑥ |
| minimapRevert | 丢弃暂存（不写回） | ⑥ |
| shotRefBtn | 开只读对照表 | ① |
| shotRefClose / poseStudioCloseBtn / frameZoomClose / minimapClose | 关浮层 | 各处 |
| backHomeBtn / backHomeMiniBtn | 跳主页 | 顶栏 |
| frameZoomPrev / Next | 切帧 | 放大层 |
| frameZoomSaveBtn | 存截图 | 放大层 |
| pipBoxA 滚轮 | 推进/后退时间 | ④ |
| pipBoxB 拖拽/滚轮 | 环绕视角/推拉 | ⑤ |

---

## 五、现有文档处置

### 5.1 保留作参考

| 文件 | 保留原因 |
|---|---|
| 多镜头汇流图-权威手册.md（237KB） | 工程内部技术参考，不对外 |
| 右侧边栏-悬停气泡文案-i18n四列版.md | 气泡单一文案源，直接做 03 分册 |
| 右侧边栏-按钮用途与赋值核对.md | 审计底表 |
| 多镜头汇流-遗留四项修正规格.md | 任务记录 |
| 功能手册-多镜头汇流.md | 内容并入 10-汇流图分册 |

### 5.2 标过期

| 文件 | 过期原因 |
|---|---|
| 右侧边栏-悬停气泡文案.md（两列版） | 已被 i18n 四列版替代 |
| README.md（根目录） | 内容与 cli.mjs 头部重叠，未覆盖汇流镜头 |
| 部署环境.md | 部署记录，不属 CLI 手册 |
| CLI手册重构-现状盘查与分册方案.md（v1） | 模块划分有误，被本 v2 替代 |

---

## 六、新 CLI 手册分册结构

```
CLI手册/
├── 00-总览.md
│   ├── 什么是 Node 树
│   ├── 6+1 模块架构（本文第二节）
│   ├── 播放态 vs 编辑态
│   └── 改 Node 的按钮 vs 外围设置按钮
│
├── 01-Node字典.md
│   ├── 8 种 Node 类型
│   ├── 每种的全部字段
│   ├── 字段类型/取值范围/默认值
│   └── 指向 js/node-registry.js 作单一事实源
│
├── 02-命令参考.md
│   ├── cli.mjs 各命令
│   ├── 参数说明
│   └── 示例
│
├── 03-气泡文案.md
│   ├── 直接引用 js/tooltips/zh.json
│   └── 直接引用 js/tooltips/en.json
│
├── 04-模块①-左边侧边栏.md
│   ├── 镜头功能区布局
│   ├── 每个表单字段：是什么/改什么/点哪个按钮落节点
│   └── 滑杆=预览、点 + 才落节点 的语义
│
├── 05-模块②-拼接视图.md
│   ├── 角色标签页
│   ├── 建模卡
│   ├── 镜头链/字幕链
│   └── 动作二次编辑面板
│
├── 06-模块③-主播放区.md
│   ├── 3D 画面怎么看
│   ├── 拖拽旋转/滚轮缩放
│   └── 为什么这里不能改数据
│
├── 07-模块④⑤-小地图画中画.md
│   ├── A 框：主画面实况，滚轮=时间
│   ├── B 框：第三人称预览，拖拽=环绕
│   └── 为什么这两个是播放态
│
├── 08-模块⑥-小地图主地图.md
│   ├── 俯视地图怎么看
│   ├── 拖圆点改位置
│   ├── 拖箭头改朝向
│   ├── 暂存/部署/还原语义
│   └── 自动寻路绕建筑
│
├── 09-模块+1-汇流图.md
│   ├── 节点图怎么看
│   ├── 拖节点改时间
│   ├── 拖端口建依赖边
│   ├── 双击删边
│   └── F1-F4 副本卡
│
├── 10-镜头字段速查.md
│   ├── 11 种景别（距离/高度/FOV）
│   ├── 20 种运镜（family/note）
│   ├── 8 种器械
│   ├── 6 种关系
│   └── 5 种焦段
│
└── 11-外围设置.md
    ├── 播放控制
    ├── 全局参数（倍率/尾帧/场景）
    ├── 视图切换
    ├── 语言切换
    └── 浮层操作
```

---

## 七、写作规范（ASD-STE 100）

每条目遵守：

1. 先定义术语，再写操作。
2. 条件句放前面。例："如果选中了动作，则……"
3. 短句。一行不超过 20 个汉字。
4. 不用形容词。写"距离 5 格"，不写"很近的距离"。
5. 每个按钮标注：**改 Node** 或 **外围设置**。
6. 字段名用反引号包裹：`camCutTime`。
7. 滑杆必须注明："拖滑杆只改预览。点 + 按钮才写节点。"

---

## 八、待确认

1. 分册粒度：上面 12 个文件，要不要合并 04-09 成一本《模块视图手册》？
2. 权威手册（237KB）：保留作技术参考，还是也要拆进新体系？
3. 气泡文档要不要加一列"作用域（Node/外围）"？还是只在 CLI 手册里标？
4. 动作卡片上的三色圆点（黄=原始/绿=替换成功/红=失败）——这个功能还没做。先补文档还是先做功能？
5. 旧 README.md 和 部署环境.md：直接标过期，还是保留作历史？
