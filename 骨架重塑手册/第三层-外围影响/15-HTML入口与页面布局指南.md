# 15 · HTML 入口与页面布局指南（五入口迁移 + 四页面结构）

> **本手册位置：** `骨架重塑手册/第三层-外围影响/15-HTML入口与页面布局指南.md`
> **正式构建目录：** `D:\workbuddy\方块世界tailorrig\盒子剪辑台\`
> **源项目（只读对照）：** `D:\workbuddy\方块世界\盒子剪辑台\`（源根 5 个 HTML）
> **前序手册：** `11-全面盘查与状态评估.md` §2.4 / §3.3；第三层 `05-换装面板UI设计.md`；`01-UI层影响清单.md`
> **口径声明：** 入口文件名、标题、脚本依赖、CSS 宽度口径均来自 2026-11-11 实测；源 HTML 内联细节以只读源文件为准。

---

## 一、目标是什么

1. 厘清源项目 **5 个 HTML 入口**各自职责、依赖模块与迁移分级；
2. 规定 v4 正式工程右侧边栏布局口径（换装主面板 + 宏语言抽屉）；
3. 给出 **主界面 / 影棚 / 剪辑台 / 动作创作** 四个页面的结构、对应模块与当前缺口；
4. 明确哪些整页 DOM 要按 v4 重写、哪些静态页可直接迁，避免把 952KB 旧内联页面原样搬进 v4。

---

## 二、从哪里开始（现有什么）

### 2.1 正式目录现有入口（实测）

| 入口 | 现状 |
|---|---|
| `index.html`（根） | ✅ v4 正式入口；静态链 10 模块：`vendor/three.module.js`、`vendor/loaders/GLTFLoader.js`、`js/characters.js`、`js/outfit-panel.js`、`js/pose-preview.js`、`js/bind-pipeline.js`、`js/mixamo-retarget-map.js`、`js/skeleton-manifest.js`、`js/cinematic.js`、`js/cinematic-bridge.js` |
| `studio/index.html` | ✅ 影棚子系统自包含副本（52,683 字节），带 `studio/js/` 74+ 自有旧副本；内部 0 条 `../` 逃逸依赖，闭包自洽，但未与 v4 顶层版本对齐 |
| 其余 4 个源 HTML | ❌ 未迁入正式目录 |

### 2.2 布局既有口径（`styles/entry.css` 实测）

```
┌──────────┬──────────────────────────┬──────────┐
│  左侧三   │                          │ 换装面板  │ ← 右侧主面板 outfit rail，320px
│  窗口创作 │      主 3D 视口          │(outfit-panel)
│          │                          ├──────────┤
│          │                          │ 宏语言抽屉│ ← 右边缘可收起，展开 320px / 收起 28px 箭头条
├──────────┴──────────────────────────┴──────────┤
│  时间轴 / 汇流图 / 小地图（剪辑台页面）            │
└────────────────────────────────────────────────┘
```

- CSS 变量：`--rail-w: 320px;`（右侧主面板与抽屉展开宽）、`--tab-w: 28px;`（抽屉收起箭头条宽）、`--panel-bg: #14142a;`。
- 口径来源：右侧面板沿用源项目悬浮相机面板宽度 320px（`styles/main.css .camera-panel`）；宏语言抽屉展开同为 320px，收起只剩 28px 箭头条，不挤压主内容区。
- `#macroDrawer`：展开 `translateX(0)`；`body.macro-open` 切换；`.macro-header / .macro-body` 为抽屉头/体结构。

---

## 三、五个源 HTML 入口逐项核对（实测）

| # | 源文件 | 标题（实测 `<title>`） | 职责 | 脚本依赖（实测 import / script src） | 分级 | 迁移判定 |
|---:|---|---|---|---|---|---|
| 1 | `index.html`（59,454 B） | 像素方块过场动画引擎 | **主界面**：三窗口创作 + 主 3D 视口 + 世界/管理器装配 | 模块入口 `js/game.js`（源 game.js 另引 voxel/structures/characters/cinematic/particles/macro-system/translation-agent/cli-core/frame-line/converters 链/node-registry/shot-autoreverse/camera-macro/motion-curves/shot-system/shot-bridge/cinematic-presets/multi-camera/studio 等） | **C** | 按 v4 重写页面壳；`game.js` 待世界引擎（手册 14）与动作接线（手册 13）后装配；转换器链先通 local（手册 12 B1） |
| 2 | `cut-player.html`（975,180 B；另有 `.bak-rigedit` 831,846 B） | 剪映式过场动画播放器 — 像素方块世界 | **剪辑台**：时间线播放器、汇流图、小地图、tooltip i18n | 外链 `js/tooltips/tooltip-i18n.mjs`；内联 import：`three`、`js/cut-player.js`、`js/node-registry.js`、`js/shot-frames.js`、`js/frame-render.js`、`js/actions/action-registry.js`、`js/cam-param-guard.js`、`js/characters.js`、`js/cinematic.js` | **C（+B3 tooltips）** | 不整搬 952KB 内联 DOM/样式/事件；重建页面壳后接模块；汇流图/小地图/tooltip 随播放器批次落位 |
| 3 | `pose-studio.html`（135,999 B） | 动作捕捉与对齐 — 像素方块世界 | **动作创作（单栏）**：关键点预览、规则映射、截图保存 | 内联：`js/pose-preview.js`、`js/pose-keypoint.js`、`js/pose-rule-mapper.js`、`js/shot-save-client.js`、`js/shot-autoreverse.js` | **B/C** | 纯前端预览/规则件已在正式目录；页面壳按 v4 重建；`pose-rule-mapper.js` 已迁顶层 |
| 4 | `pose-studio-dual.html`（235,135 B） | 动作捕捉与对齐 — 像素方块世界 | **动作创作（双栏）**：检测 → 映射 → 微调 → 序列合成双栏 | 内联：`vendor/three.module.js`、`js/pose-preview.js`、`js/pose-algorithm/dwpose-detector.js`、`pose-mapper.js`、`stick-figure.js`、`layered-lock.js`、`ai-refine-pose.js`、`reprojection-init.js`、`limb-tune.js`、`abduction-tune.js`、`inherit-clothing-from-end.js`、`inherit-clothing-from-start.js`、`pose-sequence-builder.js`、`dwpose-pipeline.js`、`js/shot-save-client.js`、`js/shot-autoreverse.js`、`js/shot-frames.js` | **C + D** | 前端算法件已迁（`pose-algorithm\` 14 件）；检测链（dwpose 端点/权重/Python）归 D3；页面壳待后端链路就绪后对齐 |
| 5 | `shot-reference.html`（28,360 B） | 镜头颗粒对照表（69 项）· 工具语言追溯 · 汇流适用清单 | **静态工具参考页**：镜头词典对照，无运行时模块 | 无模块 import | **A/B** | 纯静态参考页，可优先迁移为静态文档页；数据与 `shot-lexicon.js / shot-tag-system.js` 对齐核对 |

> 注：`cut-player.html.bak-rigedit` 是备份件，不迁入；源根其余 `_verify-*.mjs`、排查/修正报告、日志属历史记录，不进浏览器链路（11 号报告 §2.4）。

---

## 四、四个正式页面的结构与模块归属

### 4.1 主界面（对应源 `index.html` / `game.js`）

- **布局：** 左侧三窗口（故事 / 分镜 / 宏语言）＋ 中央主 3D 视口 ＋ 右侧换装面板；宏语言可收进右侧抽屉。
- **模块：** 角色装配 `characters.js` / `bind-pipeline.js`；镜头时间线 `cinematic.js` / `cinematic-bridge.js`；三窗口转换 `macro-system.js` / `translation-agent.js` / `translation-engine.js` + local 转换器链；世界 `voxel.js`（手册 14）；影棚入口 `studio.js`。
- **当前缺口：** 三窗口与转换器链路未接；世界占位；`game.js` 对 `converters/registry.js` 导入悬空（手册 12 B1）。

### 4.2 影棚（对应源 `studio.js` / 正式 `studio/index.html`）

- **布局：** 建造视口 + 布景/家具/规则面板；正式 `studio/index.html` 为自包含副本。
- **模块：** `studio/js/` 自有副本（家具 `studio/data/furniture/`、规则 `studio/data/rules/`）；服务端蓝图/缓存/导出端点归 D1（`/api/blueprint-assets`、`/api/cache-building`、`/api/export-building`、`cached-building` GET）。
- **当前缺口：** `studio/js/` 74+ 副本未与顶层 v4 版本统一；建筑生成 `/api/generate-building` 归 D1。改造阶段先去重副本，再接 v4 角色/世界。

### 4.3 剪辑台（对应源 `cut-player.html` / `cut-player.js`）

- **布局：** 中央播放器视口 ＋ 底部时间轴 / 汇流图 / 小地图；右侧复用换装面板预览；tooltip 悬停提示。
- **模块：** `cut-player.js`、`frame-render.js`（一卡三帧 2D canvas）、`shot-frames.js`、`node-registry.js`、`actions/action-registry.js`、`cam-param-guard.js`、`characters.js`、`cinematic.js`、`tooltips/` 3 件、`combo-recipes/` 21 配方（汇流/机位覆盖度）。
- **当前缺口：** 播放器旧世界/管理器断点待 C1/C2 收口；配方与 tooltips 未接 UI；快照口径待 18 核心收敛（手册 13 §3.3）。

### 4.4 动作创作（对应源 `pose-studio.html` 单栏 / `pose-studio-dual.html` 双栏）

- **布局：** 单栏 = 关键点预览 + 规则映射；双栏 = 左检测输入 / 右映射微调与序列合成。
- **模块：** `pose-preview.js`、`pose-keypoint.js`、`pose-rule-mapper.js`、`pose-algorithm/`（`pose-mapper`、`stick-figure`、`layered-lock`、`limb-tune`、`abduction-tune`、`reprojection-init`、`inherit-clothing-from-start/end`、`pose-sequence-builder`、`transition-rules.json`）、`shot-save-client.js`、`shot-autoreverse.js`、`shot-frames.js`；检测 `dwpose-detector.js` / `dwpose-pipeline.js` 走后端。
- **当前缺口：** 纯几何/微调件可前端复用；`ai-refine-pose.js`、dwpose 检测链归 D；`pose-sequence-builder` 维持 `JOINT_IDS(18)`，不切 76 全量（第二层 02 §三）。

---

## 五、右侧边栏组件归位（沿用 05 号设计）

### 5.1 换装主面板（`outfit-panel.js`，右侧 320px）

四区块（详见 `05-换装面板UI设计.md`）：

| 区块 | 控件 | 宏字段 |
|---|---|---|
| 服装列表 | `none` / `soldier` / `xbot` 卡片点选 | `character.garment` |
| 换装三态 | 全装 0 / 半装 1 / 无装 2 分段控件 | `character.outfitState` |
| 姿势预览 | 待机 / 走路 / 挥手（Run/TPose 调试扩展位） | 临时预览，不写宏 |
| 调试开关 | 细分关节显示、锚点标记、重定向同步、真盔甲开关 | 纯调试态，不进宏/导出 |

### 5.1.1 换装面板现状（C3 皮肤分区着色后 · 2026-11-11 实测）

**面板控件清单（右侧 320px `#outfitRail`，`outfit-panel.js` 绑定）：**

| 区块 | 控件 | 取值/行为 | 宏字段 |
|---|---|---|---|
| 姿势预览 | 待机 / 走路 / 挥手 按钮 | 临时预览，走动作运行时 enterAction/stopAction | 不写宏 |
| 服装下拉 | `#armorSelect`：none / soldier / xbot | 真盔甲（glb 绑定）显隐；与皮肤配色相互独立 | `character.garment` |
| 皮肤下拉 | `#skinSelect`：default（PALETTE 基线）+ hero / villager / guard / wizard / king / merchant | 选项取值域由 `characters.js` 的 `CHARACTER_SKINS` 派生，面板内不二次硬编码；切换只改分区材质颜色 | 不写宏（C3 口径） |
| 换装三态 | `#btnOutfit`：全装 0 / 半装 1 / 无装 2 循环 | 只改占位服装网格可见性 | `character.outfitState` |
| 真盔甲 | `#btnSkin`：加载中 / 关 / Soldier / Xbot / 失败 | glb 加载进度条 + 绑定统计 | 纯调试态 |
| Soldier 参考动画 | Idle / Walk / Run / TPose | 驱动右侧 Soldier 参考模型 mixer | 纯调试态 |
| 调试开关 | 细分关节 / 锚点标记 / 重定向同步 | 标记球显隐、世界空间旋转同步开关 | 纯调试态，不进宏/导出 |
| 镜头编排 | 演示镜头编排 / 停止 | 批次3 适配层时间线 | 不写宏 |

**皮肤分区接线（`VoxelCharacter.setSkin(skinName)`）：**

- 分区口径对齐 `CHARACTER_SKINS` 字段：`head / hair / torso / chest / shoulderPad / upperArm / foreArm / hand / thigh / shin / boot / belt / weapon`；武器护手 `weaponGuard` 在 v4 道具锚点（单体方块）上暂无独立网格，属未覆盖分区，回退构造期默认色。
- 构建期给每个体素 mesh 登记 `userData.partition` 与 `userData.defaultColor`；`setSkin` 按分区重写 `material.color`，皮肤未覆盖的分区按默认色调回；`default` / 未知值整体恢复 `voxel.PALETTE` 基线。
- 服装锚点分区：`belt` → 腰带网格；`leftProp / rightProp` → 武器网格。

**换装与皮肤的独立关系（实测）：**

- 穿/脱盔甲、换装三态只改网格 `visible`，不重写材质颜色；换皮肤只改材质颜色，不碰盔甲显隐、三态与动作姿态。
- 动作播放不受换装/换皮肤影响：走路腿摆、挥手叠层、待机复位在穿甲与无甲状态下均正常；换肤后重新绑定盔甲，配色保持不变。
- 实测环境：5031 临时静态服务（根=`盒子剪辑台`，避开沙箱 5030），验证后已停服并删除临时脚本；入口 `window.__entryErrors=[]`，控制台 0 error / 0 warning（Xbot 眼骨串侧告警为既有基线，本批未加载 Xbot）。

### 5.2 宏语言抽屉（`#macroDrawer`，320px 展开 / 28px 收起）

- 收起态：右边缘 28px 箭头条；展开态：320px 抽屉，含 `.macro-header` 与 `.macro-body`。
- 职责：宏代码编辑/查看与三窗口产物对照；不与换装面板争用同一区块。
- 抽屉开合只平移自身，主视口不被挤压（`transition: width/transform` 既有口径）。

---

## 六、验收标准

### 6.1 入口静态链

- [ ] 每个正式页面独立打开：HTML 200，静态依赖（three / loader / 核心 js / 模型）网络全 ok，控制台 0 模块解析/命名导出错误。
- [ ] 主界面 v4 入口保持既有基线：76 骨架装配、52/52 映射、Soldier 绑定成功、无新增 error。
- [ ] 页面间导航/跳转不产生未解析相对导入。

### 6.2 布局口径

- [ ] 右侧换装面板宽 320px；宏抽屉展开 320px、收起 28px 箭头条；窄屏下抽屉不挤压主视口。
- [ ] 换装面板四区块齐全；garment/outfitState 写入与 `characters.js` 取值一致。
- [ ] 剪辑台底部时间轴/汇流图/小地图区域与右侧栏上下分区不重叠。

### 6.3 逐页落地

- [ ] 主界面：三窗口可切换，local 转换器往返可走通（B1 后）。
- [ ] 影棚：`studio/js/` 副本与顶层 v4 版本去重对齐；无旧世界/旧角色残留实现。
- [ ] 剪辑台：时间线事件能驱动 v4 角色动作；tooltip 按语种显示；配方可枚举。
- [ ] 动作创作：单栏预览/规则映射可用；双栏待 D3 检测链路就绪后接通，未就绪时前端有静态占位。
- [ ] `shot-reference.html` 静态页迁入后 69 项词典与 `shot-lexicon/shot-tag-system` 数据一致。

---

## 七、风险与注意事项

1. **不整搬旧页面：** `cut-player.html` 975KB、`pose-studio-dual.html` 235KB 含大量内联样式与旧事件绑定；先重建 v4 页面壳，再逐模块接线，避免旧 DOM 选择器与 v4 角色接口纠缠。
2. **先世界/动作，后整页：** 世界引擎（手册 14）与动作 ctx（手册 13）未落地前，迁整页旧 DOM 只会接到占位空壳；页面壳可先搭，业务接线按路线图顺序。
3. **studio 副本去重：** `studio/js/` 同名副本（characters/voxel/structures/studio/schematic-importer/animation-engine 等）改造阶段必须与顶层 v4 版本统一，保留两份会出现两套骨骼/世界口径。
4. **两套锚点别混：** 实例 `char.anchorPivots`（11 服装/道具）≠ 镜头 `ANCHOR_GROUPS`（15 身体）；页面取景控件用镜头锚点表，换装面板标记用实例锚点。
5. **皮肤/站位硬编码：** 旧页面与 `translation-agent.js` 残留旧 5 皮肤名与 `(-4,15,0)/(4,15,0)` 站位；随 C3 皮肤表与场景表一并替换，不在页面层写死。
6. **待核实：** 源 `shot-reference.html` 是否含运行时数据请求（实测无模块 import，接入时再核对内联 fetch）；`pose-studio.html` 与 `pose-studio-dual.html` 内联样式类名清单，重建页面壳时回源文件梳理。

---

## 八、引用

- `11-全面盘查与状态评估.md` §2.4（旧 HTML 入口现状）、§3.3（入口运行时错误基线）、§4.5（页面/皮肤/站位待对齐项）
- 第三层 `05-换装面板UI设计.md`（右侧面板四区块）、`01-UI层影响清单.md`
- 第二层 `03-宏语言字段扩展.md`（garment/outfitState 契约）、`02-姿态识别链路变更.md`（动作创作链路 18 核心口径）
- `12-下一步工作路线图.md` C4 / C5 节；`13-动作库接入指南.md`；`14-世界引擎重写指南.md`；`16-后端服务接入指南.md`
- 正式文件：`index.html`、`styles/entry.css`、`js/outfit-panel.js`、`studio/index.html`

---

## 九、C4 完成状态（2026-11-11 实测 · 最小可导航版）

> 口径：本节为 C4 首批落地结果，不改写上方历史结论；验证于 5031 临时静态服务（根=`盒子剪辑台`，避开沙箱 5030），验证后已停服、无临时探针页残留。

### 9.1 五个旧 HTML 入口依赖对照（实测复核）

| 源入口 | 关键依赖 | 正式目录状态 | 本批动作 |
|---|---|---|---|
| `index.html` → `js/game.js` | 世界/管理器装配 | 主界面壳已按 v4 重写（本批） | 顶部导航 + 预设/算法位；`game.js` 整链待 C1/C2 |
| `cut-player.html` | cut-player.js / node-registry / shot-frames / frame-render / actions/action-registry / cam-param-guard / cinematic / characters / tooltips | **全部已迁顶层** | 新建 `cut-player.html` 壳（汇流图/时间线/小地图占位） |
| `pose-studio.html`（单栏） | pose-preview / pose-keypoint / pose-rule-mapper / shot-save-client / shot-autoreverse | **全部已迁顶层** | 复用件归双栏页，不单建 |
| `pose-studio-dual.html`（双栏） | vendor/three + pose-algorithm 14 件 + shot-frames + shot-save-client | **全部已迁**（pose-algorithm/ 14 件在位） | 新建 `pose-dual.html` 壳（前后帧占位；dwpose 归 D3） |
| `shot-reference.html` | 无模块 import（纯静态 69 项词典） | 未建壳 | 判为 A/B 静态参考页，后续批次再迁 |

### 9.2 四页面框架现状

| 页面 | 文件 | 现状 |
|---|---|---|
| 主界面 | `index.html` | ✅ 既有 v4 入口；本批加顶部导航（4 链接）、一键预设网格、12 算法占位槽 |
| 影棚 | `studio.html`（根） + `studio/index.html`（既有自包含） | ✅ 壳可导航；壳内按钮跳转既有 94 文件自包含影棚，不重复实现其 3D |
| 剪辑台 | `cut-player.html`（根） | ✅ 壳：汇流图/时间线/小地图占位卡片 + 底部时间轴占位带；`window.__cutHooks` 留 3 个回调槽 |
| 动作创作 | `pose-dual.html`（根） | ✅ 壳：左检测（D3）/右映射微调/序列合成/单栏预览 四占位卡片 |

导航：顶部 `#topNav` 常驻 38px，四页互相可达；`body.has-nav` 让主视口下沉 38px。

### 9.3 studio 副本去重结论

- **已逐字节一致（SHA256，无需动作）：** `structures.js`、`nbt-parser.js`、`noise.js`。
- **同名分歧、本批保留 studio 副本（不硬改）：** `characters.js`（121644 vs 45420）、`voxel.js`（49363 vs 18924）、`skeleton-manifest.js`（4914 vs 20894）、`animation-engine.js`（44128 vs 4957）、`schematic-importer.js`（64841 vs 54346）。
- **原因：** studio 自包含建造引擎（`studio/index.html` → `studio/js/main.js` → building-pipeline 链）深度依赖旧 CharacterManager/World 接口；直接换 v4 `VoxelCharacter`（类与签名完全不同）会崩。这是 API 迁移不是路径替换，归影棚专项后续批次。
- **不串骨：** 主界面走 v4 76 关节清单，影棚走旧小骨架表，两者互不调用；说明落 `studio/ALIGNMENT-NOTE.md`。

### 9.4 预设聚合与 tooltip

- **根聚合出口：** `js/presets/index.mjs` 新建，re-export basic/cinematic 全部 + `PRESET_REGISTRY` 13 项 + `loadPreset(id)` 动态加载。
- **计数口径：** basic 7（greeting/conversation/celebration/fight25/fight30/fight35 + fightText 附加文本）、cinematic 6 = 13。界面标注「核心 12 + 附加文本 1」= 路线图所称 12 预设（6 基础核心 + 6 电影级）；fightText 为附加纯文本示例，UI 以虚线弱化显示。
- **主界面实测：** 13 个预设按钮渲染；点「基础·问候」载入 966 字宏 → 本地宏→分镜转换产出 382 字，写入状态行。
- **tooltip：** zh/en.json 各补 30 条（nav 4、pose 3、服装/皮肤/换装/绑定 4、镜头 2、预设 13、页面启动 3、launch 1）；挂 `data-tooltip-id`；未回退原生 title。

### 9.5 汇流图交互边界

- **动作选择 ⇄ 机位：** 预设选择钩子已接（选预设 → 取 macro → 写入宏抽屉 → 本地转换）；真实「动作选择联动机位配方」留 `window.__cutHooks.onActionSelect/onRecipeSelect` 槽，归剪辑台接线。
- **宏解析回灌时间线：** local 转换器已通，解析结果显示在状态行；回灌动作行/时间线播放器归剪辑台（C1/C2 收口后）。
- **待办标注：** `converge-detect/` 配方扫描、汇流图检测链路未接，记后续。

### 9.6 验证结果（5031）

- 四页 HTML 全 200；模块/资源（presets/index.mjs、zh/en.json、entry.css、studio/index.html）全 200。
- 主界面控制台：0 error / 0 warning；`__entryErrors=[]`；Soldier 绑定 49 根、76 关节、走路/挥手/镜头演示回归不报错。
- 三壳页面：均 `ready=1`、`__entryErrors=[]`、0 error；导航高亮正确。
- 真实 `studio/index.html`：页面正常渲染；2 条 501 `Unsupported method (POST)` 为其既有 `/api/*` 调用在纯静态服务上无后端所致（归 D1），非本批引入。

### 9.7 仍属 C4 后续 / C5 / D

- C4 后续：剪辑台播放器旧世界/管理器接线（C1/C2 后）；影棚副本按 v4 API 重接；`shot-reference.html` 静态词典页迁入。
- C5：扩展锚点（趾/指/服装道具）入 `ANCHOR_GROUPS`。
- D1：静态服务 + `/api/*`（影棚蓝图/缓存/导出、配方列表）；D2 api 转换器；D3 dwpose 检测与权重。

---

## 十、C4 收尾 + C5 落地记录（2026-11-11 · 第 12 步）

> 口径：本节为第 12 步实测落点，不改写上方历史结论；验证于 5031 临时静态服务（根=`盒子剪辑台`，避开沙箱 5030），验证后停服并清理临时脚本/探针。

### 10.1 剪辑台播放器接线（最小可行）

- `cut-player.html` 由占位壳升级为 v4 最小播放器：左侧 3D 视口（自有场景/相机/灯光/平地 + 单个 `VoxelCharacter`），右侧 320px 轨面板（动作选择 / 机位锚点 / 汇流图配方 / 小地图·字幕占位），底部时间轴带（轨 A 动作、轨 B 机位、字幕轨占位）。
- **动作链路：** 下拉由注册表 `list()` 枚举 79 项（按 locomotion/social/combat/pose/emotion/exaggerated 分组）；播放接 `enterAction`，逐帧 `tickAction`，停止 `stopAction`；行走/跑步同时 `startLocomotion`。实测 walking 产生前进位移、waving 作叠层挂基底层、停止回 idle。
- **机位链路：** 锚点芯片由 `ANCHOR_GROUPS` 动态派生；点选经 `resolveAnchorWorldPosition` 取世界坐标，相机逐帧注视该点；读数面板显示锚点名与坐标。
- **未接线（留槽）：** 汇流图配方扫描与「动作 ⇄ 机位」联动、小地图、宏解析回灌时间线仍走 `window.__cutHooks` 三槽；旧 `js/cut-player.js` 深度耦合旧 World/CharacterManager，新壳不静态导入，仅留 Node 判据/CLI 参照。

### 10.2 影棚副本对齐结论（保守，不压崩）

- 复测 `studio/js/` 与顶层 v4 同名件：`structures.js / nbt-parser.js / noise.js` 逐字节一致；`characters.js / voxel.js / skeleton-manifest.js / animation-engine.js / schematic-importer.js` 5 件分歧，**保留 studio 隔离旧副本**。
- 不兼容证据：v4 `World` 当前仅数据层（`init()` 占位 warn、无可视区块网格）；旧 `CharacterManager` 建造/碰撞职责未收口到 v4；schematic 映射口径未对账。直接换 v4 会导致影棚方块不渲染或角色链路崩。
- 隔离标注：影棚实例不被主界面 v4 引用，两套骨架不串骨；影棚建造方块与主界面世界当前不共享实例。逐条哈希与后续迁移口径见 `studio/ALIGNMENT-NOTE.md`。

### 10.3 shot-reference 迁入

- `shot-reference.html` 已从源项目按字节迁入正式根目录（纯静态 69 项词典，无模块 import/外部资源），SHA256 对账一致，浏览器实测正常渲染、0 控制台消息。
- 四壳（index / studio / cut-player / pose-dual）顶部导航加「镜头参考」链接；`tooltips/zh.json / en.json` 补 `nav_ref` 词条。
- 待办：静态词典页锚点表仍记旧 15 身体锚点；C5 新增的趾/指/服装/道具锚点尚未回写到该静态对照表（归后续文档对齐）。

### 10.4 本批页面实测口径

- 剪辑台：`__entryErrors=[]`，30 锚点芯片、79 动作、20 配方枚举可见；动作播放与机位注视实测通过。
- pose-dual 壳：`ready=1`、0 error。
- 主界面：WebGL 上下文丢失前加载 `ready=1`、`__entryErrors=[]`；本批会话后期浏览器 profile WebGL 被封（裸 canvas 亦取不到上下文），渲染器建上下文失败属环境状态，非代码回归。
- 影棚：模块全部 200、UI 初始化完成；2 条 `POST /api/llm-config` 404 为无后端基线（D1），不计本批错误。
- 既有 C1 残留：叠层挥手停止后左臂/腕 rotation y/z 未复位，主界面同一运行时复现，归 C1 收口，不在本批改动范围。

---

## 十一、第 13 步-C 深接记录（2026-11-11 · 汇流图 / 小地图 / 锚点回写 / 五页桥接打磨）

> 口径：本节为第 13 步-C 实测落点，不改写上方第九 / 第十节历史结论；验证于 5031 临时静态服务（根=`盒子剪辑台`，避开沙箱 5030），验证后停服并清理临时脚本/探针。

### 11.1 剪辑台汇流图（最小可行接线）

- **配方扫描：** 20 条配方 chips 由 `KNOWN_RECIPE_IDS` 枚举；点选 `loadRecipe(rid)` 动态载入，右侧面板逐条列出 lane（景别 `shotType` / 主体 `subjectRole` / 过肩 `overRole` / 画面高 `frameH` / 方位 `azRelDeg`）；首 lane 按角色映射联动到机位锚点 chips，点单条 lane 单独切锚点。
- **动作 ⇄ 机位联动：** 动作选中按内置映射切推荐锚点（举手/指物/欢呼→`left_hand`，点头/摇头/环顾→`head`，说话/耸肩→`chest`，其余→`full`），复用 `resolveAnchorWorldPosition` 锚点世界坐标 + 相机 `lookAt`；不再只走 `__cutHooks` 空槽。
- **小地图：** 剪辑台面板内二维 `<canvas>`（288×160）画网格 + 居中角色点 + 地形高度明暗；高度采样接 `World.heightAt(wx,wz)`，新建 `World(scene, seed)` 仅取高度数据，**未改 `voxel.js` 可视网格**。实测画布全幅绘制。
- **宏解析回灌：** 文本框粘贴五区块宏 → `parseBlocks`（local 转换器）解析；人物段动作条目落轨 A（时间 · 皮肤 · 动作类型），镜头段机位条目落轨 B（时间 · 景别 · 主体 · 过肩）；首条机位按景别映射锚点。样例宏实测回灌 4 动作 / 4 机位。
- **未接线（留槽）：** 汇流检测（`converge-detect` 候选归并 / 重叠窗口扫描）未在剪辑台接线；轨 A/B 为展示位，尚未驱动真实播放编排；12 个镜头算法槽在主界面仍为 disabled 入口位。

### 11.2 shot-reference 静态词典回写

- 在原 15 身体锚点表后追加「C5 扩展锚点（15）」对照表：趾 2（`leftBigToe/rightBigToe`）、指 2（`leftIndexTip/rightIndexTip`）、服装 9（`chestplate/belt/leftSleeve/rightSleeve/skirtFront/skirtBack/skirtLeft/skirtRight/cape`）、道具 2（`leftProp/rightProp`）。
- 语义 key 与 `cinematic-grammar.ANCHOR_GROUPS` 逐字对齐；`joints` 细分/核心 pivot、`anchor` 服装道具真名、回退邻近核心关节、英文关键词分列；`chestplate` ↔ v4 真名 `chestArmor` 已标注。纯静态、0 外部资源；实测 15 个新 key 全部出现在页面。

### 11.3 五页面桥接现状（5031 回归）

| 页面 | 文件 | 本批状态 |
|---|---|---|
| 主界面 | `index.html` | ✅ 13 预设（核心 12 + 附加文本 1）、12 算法入口槽、换装面板（盔甲/皮肤/换装循环）、动作选择就位；导航到其余四页 |
| 影棚 | `studio.html` → `studio/index.html` | ✅ 壳可导航，按钮跳转既有自包含影棚；影棚内部 2 条 `/api/llm-config` 404 为 D1 基线 |
| 剪辑台 | `cut-player.html` | ✅ 汇流图配方联动 + 动作⇄机位 + 二维小地图 + 宏解析落轨 A/B + 动作播放 + 机位注视 |
| 动作创作 | `pose-dual.html` | ✅ 前后帧双栏占位壳，0 error |
| 镜头参考 | `shot-reference.html` | ✅ 静态词典（原 15 + C5 15 扩展锚点），0 外部资源 |

- 五壳页顶部导航互链，相对路径一致；各壳页 `__entryErrors=[]`，资源请求 0 真 404；动作可播、换装可用、预设可加载、镜头可切。
- **C2 边界：** 剪辑台/主界面视口仍为平地 Y=0 校准；地形 Three 可视 Mesh 未在壳页实例化，小地图地形为二维高度采样，3D 起伏地形目验待 C2 壳页贴地批次。

---

## 十二、第 15 步 · 主界面 index.html 接入 v4 角色 / 动作 / 世界（2026-11-11）

> 口径：本节为本批实测落点，不改写上方第九 / 十 / 十一节历史结论；验证于 5031 临时静态服务（根=`盒子剪辑台`，避开沙箱 5030），验证后停服并清理临时脚本 / 探针。**本批只收口主界面**；`cut-player.html` / `pose-studio-dual.html` 的 v4 接线列为后续批次，本批未硬改。

### 12.1 接线口径（DOM 不变，只换底层 js）

- `index.html` 的 DOM 结构 / 文案 / 布局 / `styles/main.css` 引用逐字保留未改；模块入口仍是 `js/game.js`。
- **世界：** `new World(scene)` 即 `voxel.js` 重写 World（区块 16×16×256、FBM 种子 12345、SEA_LEVEL=20、`isSolid/isWater/canStandAt`、可视区块网格 `chunkMeshes/_rebuildChunk`）；场景 / 相机 / 灯光布局保持源壳原样。
- **角色：** `new CharacterManager(scene)` 兼容层内部构造 v4 `VoxelCharacter`（76 pivot + 11 服装/道具锚点 + Q 版体素）；`setWorld(world)` 注入世界，贴地 / 碰撞 / 台阶爬升复用 `getSurfaceHeight` / `moveWithCollision`。
- **动作：** 兼容层旧 Manager 方法名映射到 action-runtime（`enterAction / tickAction / stopAction / startLocomotion / stopLocomotion`）；84 个动作文件零改动；渲染循环静止态也逐帧 `tickAction`。
- **宏转换：** 沿用 registry local 路由 + reverse-parse / macro-system 纯数据链；api 模式后端未接，fetch 不可达时在 api 文件内诚实降级 local（`degraded` 标记透传推理面板）。

### 12.2 代码改动点（仅正式目录）

- `js/game.js`（相对源逐字节版仅 3 处，`Compare-Object` 对账）：
  1. `_initSubsystems()`：`characterMgr.setWorld(this.world)`；默认落地角色 `spawn('A', 'hero', [0, undefined, 0], '主角')`，静止态跑 idle 呼吸；后续播放 / 宏投递由 timeline `spawn_character` 事件再追加角色。
  2. `_animate()`：未播放且未暂停时也 `characterMgr.updateAll(delta)`，静止态 idle 呼吸 / 收尾复位由 tickAction 回写。
- `js/characters.js`：
  - 兼容层 `CharacterManager` 动作分发由 no-op 占位改为 action-runtime 转发；补齐 `stagger / kneelCough / talk / pantOnKnee / fallBackStiff / hangOffEdge` 六个旧分支映射；`updateAll(dt)` 改调 `tickAction(char, dt)`。
  - `VoxelCharacter` 补旧链路安全桩：`applyPose / clearPose / poseMode`、`setMoveBlend2D`、`showName`（均 no-op 占位，不伪造姿态效果）。
  - 动作方法 → 运行时 id 映射表 `_ACTION_ID`；走路 / 跑步进基础层动作 + `startLocomotion`，停止 `stopAction + stopLocomotion`。

### 12.3 5031 实测结果（逻辑回归；headless 软件渲染）

- 打开 index：引擎加载完成；v4 World 9 区块；默认角色 1 个，**76 pivot / 11 锚点**，状态 idle，皮肤 hero；控制台 **0 error / 0 warning**。
- 动作回归：挥手（social 叠层 `overlay=waving`）；走路 `state=walking`、locomotion `moving=true`、speed=1.6；`stop` 后回 idle，右臂 armY/armZ、右腕 wristZ 全 0（无停止后臂 / 腕 y/z 残留）。
- 预设播放：greeting 泵时间线生成 A/B 两角色（各 76 pivot），A 挥手叠层激活；fight_25 全片泵通后两角色收尾 idle，无「动作未注册」warn。
- 皮肤：`setSkin('guard') → skinName=guard`，回 `hero` 正常。
- 宏转换产出：1→2（故事→分镜）420 字；2→3（分镜→宏）2636 字；3→2（宏→分镜）714 字，均非空产出。
- 网络 404 分类（D1 后端未接基线，非本批引入）：`/api/health`、`/api/story-to-storyboard`、`/api/storyboard-to-macro`、`/api/macro-to-storyboard`；另有 `favicon.ico` 404（静态资源缺失，无害）。

### 12.4 仍占位 / 待办

- **路径跟随：** 旧 `walkAlong` 折线 / 折点插值 / 终点回调未接；v4 locomotion 按当前朝向 + 速度直线驱动，寻路归 C2。
- **静态姿态定格：** `character_pose` 事件经 `applyPose / clearPose` 安全桩 no-op，关节级回写归后续批次。
- **旧结构生成：** `generate_structure` 经 v4 `buildStructureInstant` 批量落块；`buildStructureAnimated` 动画搭建队列为占位 warn。
- **混合空间 2D**（combat / emotion / social / move）仍为激活态 + 混合值记录占位，权重逐帧重算归 C1 / C2。
- **坐标 remap：** 宏角色 Y=15 旧世界口径；运行时每帧 `refreshGround` 按 v4 FBM 地形贴地，旧绝对 Y 坐标未做系统化重映射。
- **视觉像素未在真实浏览器目验：** headless 下 rAF 被节流（以合成 dt 泵时间线做逻辑回归），WebGL 软件渲染；帧 pacing / 像素观感待真机复核。
- **后续批次：** `cut-player.html`、`pose-studio-dual.html` 的 v4 接线；影棚副本按 v4 API 重接。

---

## 十三、第 16 步 · 剪辑台 / 动作创作接入 v4 + 四个遗留项收口（2026-11-11）

> 口径：本节为本批实测落点，不改写上方第九 / 十 / 十一 / 十二节历史结论；验证于 5031 临时静态服务（根=`盒子剪辑台`，避开沙箱 5030），验证后停服并清理临时脚本 / 探针。源 `D:\workbuddy\方块世界\` 只读；各壳页 DOM 结构 / 文案 / 布局 / `main.css` 不动，只换底层 js。

### 13.1 剪辑台 `cut-player.html` 接 v4

- **世界：** 接缝 `new World(scene)` / `world.init()` 对齐主界面模式，用 voxel.js 重写 World（区块 16×16×256、FBM 种子 12345、SEA_LEVEL=20）；非山地场景在 `_generateScene` 调 `world.flattenArea(0,0,24,地表高)` 压平到原点地表，避免 v4 地形起伏 ±15 的坡坎超出台阶容限把行走角色挡在坡前；山地场景保留 v4 地形。
- **角色：** `new CharacterManager(scene)` 兼容层内部构造 v4 `VoxelCharacter`（76 pivot）；动作经兼容层转发 action-runtime（`enterAction/tickAction/stopAction/startLocomotion/stopLocomotion`），84 动作文件零改动。
- **时间线 / 机位：** spawn / walk / run / fly / leap / slide / pose / 机位事件驱动 v4 角色；机位 `lookAt` 锚点世界坐标复用 `cinematic-grammar.resolveAnchorWorldPosition`。旧 `structures/generateStructure` 与 v4 World 不兼容处保留平地 + v4 地形，旧建造留占位待办。
- **改动文件：** `js/cut-player.js`（世界 / 角色接缝、animate 播放分支补 `world.update(delta)`、非山地场景压平、voxel 导入版本戳）、`js/voxel.js`（`flattenArea` 直写 chunk 数据 + 收尾一次性重建，避免逐块重建卡死主线程）、`js/characters.js`（路径跟随 / 静态定格 / spawn Y remap / Manager 委托与 `updateAll` 分支）。

### 13.2 动作创作 `pose-studio-dual.html` 接 v4

- `js/pose-preview.js` 重写为 v4 兼容层：保留旧纯函数导出 `applyPose(char,pose,time)` / `resetPose(char)` 签名不变；新增 `PosePreview` 兼容类，内部持有 v4 `VoxelCharacter`（76 pivot，贴地基准 Y=0，相机 targetY 0.9 / dist 3.2 / pitch -0.38）。
- 双栏页三处实例化（主预览 `window._posePreview`、序列播放器 `_seqPlayer`、首尾帧 `_posePreviewStart/_posePreviewEnd`）调用面全部映射：`applyPose / setViewAngle / setCameraPitch / lockPart / unlockPart / getPartLockStatus / getJointWorldPos / captureMultiViewShots` 等。`getJointWorldPos` 兼容 pivot 对象与 18 关节 id 字符串两种入参，空值安全返回 null。
- D3 检测链（`applyPoseFromKeypoints / playActionSequence / playAction`、`pose-algorithm/dwpose-detector.js / dwpose-pipeline.js`、`PoseKeypointDetector`）在检测服务未接前走降级桩：不加载模型 / 权重、不伪造关键点；`setBodyProportion / setClothing` 记录参数但不改 v4 固定 Q 版比例。
- 附带修复 `pose-studio.html`（单栏）：正式 `pose-keypoint.js` 此前被重写为纯函数、缺旧类 `PoseKeypointDetector` 导出，导致模块 SyntaxError、整页 0 canvas；本批在 `pose-keypoint.js` 末尾补降级桩类（`load` 不加载模型、`detect` 恒返回未命中、静态 `anglesToText` 空安全、`dispose` 空操作），并给两条导入加版本戳破浏览器模块内存缓存。

### 13.3 四个遗留项处理程度

| 遗留项 | 本批落点 | 剩余边界 |
|---|---|---|
| **路径跟随** | 兼容层实现 `walkAlong / runAlong / oneShotMoveAlong` + `_tickPath`：折点分段步进、朝向插值 / 切线转向、到达终点回调；bridge 驱动期间置 `__bridgeState.move=true`，动作运行时直线位移与贴地刷新让位。路径方法先 `enterAction` 再 `_startPath`（顺序对齐 `resetActionState` 会清位移追踪字段的口径）。 | 仍为折线分段直线插值，未接 BFS 寻路 / 障碍绕避（C2 寻路占位）；跨台阶 / 坡坎的复杂地形跟随待碰撞收口。 |
| **静态姿态定格** | `character_pose` 事件从 no-op 桩改为关节级回写：`applyPose(joints,{transition})` 按 `POSE_JOINT_MAP` 把 18 核心 pivot 角度写入 v4 角色；enter / leave 两阶段帧级过渡（easeInOutSine 近似），`clearPose` 平滑回 rest；细分 / 服装关节不写。`updateAll` 在 `poseMode` 下跳过动作管线逐帧定格。 | 过渡缓动为近似实现，未接既有缓动表；多姿态关键帧序列的逐帧插值由 pose-sequence-builder 纯算法层负责，运行时只做单快照定格 / 退出。 |
| **buildStructureAnimated** | 从纯 warn 占位改为分批落块队列：`buildStructureAnimated(blocks, speed)` 入队，`update(dt)` 按速率（默认 80 块/秒）预算消费 + 增量 `_rebuildChunk`；`flushStructureAnimated()` 立即落地剩余块（离线取帧 / seek / 收尾前调用）。 | 旧链路的逐块生长动画 / 粒子序列未复刻；队列清空即结构落地完成，属简化口径。 |
| **宏角色 Y 口径** | 旧宏 Y=15 绝对基准 remap 到 v4 地面：`spawn` 命中旧基准（含 undefined/null，容差 ±0.5）一律 `refreshGround` 贴到当前 x/z 地表；路径点 `_waypointFrom` 识别旧基准 Y 后取 0 再贴地；双栏页两处序列播放器 root 基准 15→0。 | 相机取景 `[0,15,0]` 兜底位仍是旧版大尺度口径（camTarget y=16、camDist≈22），v4 角色体量下的取景校准未做；HTML 内联旧 Y=15 站位全量审计未完（角色地面 remap 已覆盖 spawn / 路径点 / 序列播放器三处）。 |

### 13.4 5031 实测结果（逐页回归）

| 页面 | 控制台 | 角色 / 实例 | 交互实测 |
|---|---|---|---|
| `index.html`（主界面，回归） | 1 条 `/api/health` 404（D1 基线）；无 JS error | 1 角色 76 pivot，idle，贴地 y=16 | Manager `walk→walking`、`stop→idle`；greeting 预设投递剪辑台覆盖层，80 事件全流程（walk/stop/face/wave/bow/nod/shrug/point/look_around + 机位 converge/cut/orbit）无 JS 报错 |
| `cut-player.html`（剪辑台） | 2 条 `/api/*` 404（combo-recipes/list、shot-index，D1 基线）+ combo-recipes JSON.parse warning（404 返回 HTML 所致）；无 JS error | 角色 v4 76 pivot，贴地 y=16 | 路径跟随 0→-3→3 走到终点 x=3.02 后回 idle；`applyPose` 关节回写 armR=-0.9/armL=0.4 并保持；动画搭建队列 120 块按速率消费、`flushStructureAnimated` 落地剩余；village 场景切换正常 |
| `pose-studio-dual.html`（双栏） | 1 条 `Multiple instances of Three.js being imported` warning（既有双实例拆分基线）；无 error；无 dwpose/mediapipe 权重请求 | 3 个预览实例各 76 pivot，贴地 y=0；6 canvas / 2 depth | `applyPose` 命中 1 关节、armR=-0.9；`setViewAngle(45)` 相机 yaw≈0.716；头关节世界坐标 y≈1.59；四视角 / 头身比 / 应用按钮无报错；DWPose 按钮禁用（未上传图） |
| `pose-studio.html`（单栏） | 0 error；2 canvas | 1 预览实例 76 pivot，贴地 y=0 | 所需方法（applyPose/getJointWorldPos/lockPart/unlockPart/setViewAngle/captureMultiViewShots）齐全；检测桩降级不报错 |
| `shot-reference.html` | 0 控制台消息 | 纯静态词典页，无 3D | 69 项 + C5 15 扩展锚点表正常渲染；内联无旧 Y=15 坐标 |

- **修复记录：** `voxel.js` 队列 `update(dt)` 首版把消费预算 `budget` 误声明为 `const` 却做 `budget--`，每帧抛 `TypeError: Assignment to constant variable`；已改为 `let`，复测队列按速率消费、增量重建无异常。
- **缓存口径：** 浏览器模块 / HTML 有内存缓存，改 js 后须带查询串（`?cb=20261111`）刷新或给导入加版本戳；本批剪辑台 voxel 戳、双栏 pose-preview 戳、单栏 pose-preview/pose-keypoint 戳均已更新。
- **WebGL 边界：** 会话内多标签切换观察到 `CONTEXT_LOST_WEBGL / Context Lost`（标签累积 + GPU 上下文压力产物，非代码错误）；角色骨架 / 动作 / 关节坐标 / 队列逻辑在真实实例回归通过，像素级观感未逐项目验。

### 13.5 仍占位 / 待办

- 剪辑台相机取景仍是旧版大尺度口径，v4 角色体量下的取景距离 / 高度标定未做。
- `studio/` 影棚隔离旧副本未按 v4 API 重接（沿用第 10.2 节结论）。
- D1 后端 `/api/*`（配方列表 / 镜头索引 / health）、D2 api LLM 链、D3 dwpose/mediapipe 检测服务与权重未接；对应前端均走降级，不伪造返回 / 关键点。
- 旧 `structures/generateStructure` 部分旧建造构件与 v4 World 不兼容，保留占位；2D 混合空间权重逐帧重算、BFS 寻路归 C1 / C2 后续批次。

---

## 十四、第 18 步 · 第二批 C1/C2/C4 收口落点（2026-11-11）

> 口径：本节为页面级落点补充，不改写上方第九~十三节历史结论；详细公式 / 实测读数 / 回归表见路线图 `12-下一步工作路线图.md` §十。验证于 5031 临时静态服务，验证后停服清理；源项目只读；DOM 结构尽量不变。

- **主界面 `index.html`**：底层 `js/game.js` 未改壳；2D 混合空间连续加权在 `js/actions/action-runtime.js` 落地（速度×转向两轴，idle/walk/run 权重落 `_locomotionBlend`）；世界 9 区块网格挂载，帧缓冲 readPixels 见草绿 / 石灰地形。6 条本地转换经 registry 路由出产物，api 不可达诚实降级 local。
- **剪辑台 `cut-player.html`**：轨 A 动作 / 轨 B 机位由 Timeline 事件驱动真实播放（`character_*` → action-runtime，`camera_*` → cameraCtrl）；汇流扫描 IIFE 补传 `surfaceY: player.surfaceY`（v4 地表，不再写死 15），空态不伪造候选、重叠近距离动作出 A,B 候选；49 区块网格上屏，角色贴地 16。
- **动作创作双栏 / 单栏**：本批未改壳与预览层；回归 0 JS 异常（双栏既有 Three 双实例 warning 属基线）。
- **未动**：`index/main.css`、`shot-reference.html`、84 动作文件；D1/D2/D3 后端 / LLM / 检测权重未接。

---

## 十五、像素观感目验指引指针（2026-11-12）

- 逐页可重复的贴地 / 体量 / 取景 / 分区色 / 装备显隐 / 地形起伏 / 叠层复位核对清单，见同目录 `17-第五批-遗留问题工单.md` **附录 B（E7）**；旧口径残留审计清单见该手册 **附录 A（E6）**。

