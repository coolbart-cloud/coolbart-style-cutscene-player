# studio/ 与顶层 v4 版本对齐说明（C4 · 2026-11-11）

本目录 `studio/` 是自包含建造子系统（94 文件，importmap 指向 `./vendor/`，脚本均用相对 `js/` 路径），
**0 条 `../` 逃逸依赖**，闭包自洽。它与顶层 `js/` 同名文件存在两套实现，本批处置如下。

## 已逐字节一致（无需动作，已去重）

| 文件 | studio/js/ | 顶层 js/ | 状态 |
|---|---|---|---|
| structures.js | 19007 B | 19007 B | SHA256 一致 ✓ |
| nbt-parser.js | 7256 B | 7256 B | SHA256 一致 ✓ |
| noise.js | 3204 B | 3204 B | SHA256 一致 ✓ |

## 同名但分歧（保留 studio 副本，待后续批次对齐——本批不硬改）

| 文件 | studio/js/ | 顶层 v4 | 差异原因 |
|---|---|---|---|
| characters.js | 121644 B | 45420 B | studio 用旧 CharacterManager（建造引擎依赖）；v4 是 VoxelCharacter（76 关节，API 不同） |
| voxel.js | 49363 B | 18924 B | studio 用旧完整世界（区块/碰撞/寻路）；v4 为最小占位世界 |
| skeleton-manifest.js | 4914 B | 20894 B | studio 用旧小骨架表；v4 是 76 关节清单（18 核心 + 47 细分 + 11 锚点） |
| animation-engine.js | 44128 B | 4957 B | studio 旧动画状态机；v4 为 PoseSnapshot/easeLerp 纯函数 |
| schematic-importer.js | 64841 B | 54346 B | studio 版含建造专用映射；差异待对账 |

## 为什么本批不直接改引用

- `studio/index.html` → `js/main.js` → 整条 building-pipeline 链深度依赖旧 CharacterManager/World 接口；
  直接换成 v4 `VoxelCharacter`（类与方法签名完全不同）会使影棚建造行为整体崩坏。
- 这是 API 迁移，不是路径替换，归后续批次（C4 后续 / 影棚专项）按 v4 角色/世界口径重接。

## 结论

- **两套骨架现状**：studio 内部旧骨架表（4914 B）与 v4 76 关节清单（20894 B）并存，互不调用；
  主界面走 v4，影棚走旧表，**不串骨**。
- **去重进度**：3 件已一致；5 件分歧待对齐。本页壳 `studio.html` 只做导航跳转，不复制影棚内部逻辑。

---

## 第 12 步复核（2026-11-11 · C4 收尾批次）

本批按任务要求重新逐文件对账，未做路径替换（避免压崩影棚既有建造行为）。

### 复核口径与实测

- **逃逸依赖扫描**：`studio/` 全目录 0 条 `../` 相对顶层导入（`from '../` / `import('../` / `src='../` 均无命中）；
  `studio/index.html` 自带独立 importmap，模块入口 `js/main.js`，闭包自洽。
- **哈希复测（SHA256 前 12 位）**：
  - 一致 3 件：`structures.js`(19007)、`nbt-parser.js`(7256)、`noise.js`(3204)，与顶层逐字节相同，无漂移。
  - 分歧 5 件：`characters.js`(121644 / 45420)、`voxel.js`(49363 / 18924)、`skeleton-manifest.js`(4914 / 20894)、
    `animation-engine.js`(44128 / 4957)、`schematic-importer.js`(64841 / 54346)。

### 为什么 5 件分歧本批仍不能换 v4（逐条证据）

| 文件 | studio 侧调用面 | v4 顶层现状 | 直接换的后果 |
|---|---|---|---|
| voxel.js | `main.js` `new World(scene).init()`；building-pipeline / interior-ui / ground-expander / schematic-importer 经 `world.getBlock/setBlock/chunks` 建造**可见体素网格** | C2 最小可行 World：数据层闭环，`init()` 为占位 warn，**不建可视区块网格/材质** | 影棚放置的方块在视口内不渲染，建造视图空白 |
| characters.js | `studio.js` 引入旧 `VoxelCharacter`；文件内另导出 `CharacterManager`（旧管理器，建造/碰撞依赖） | v4 仅导出新 `VoxelCharacter`（76 关节），无 `CharacterManager` | 旧管理器方法调用面落空，建造角色/碰撞链路崩 |
| skeleton-manifest.js | 旧小骨架表 + `POSE_JOINT_MAP`，被旧 characters/animation-engine 引用 | 76 关节清单（18 核心 + 47 细分 + 11 锚点），字段结构不同 | 旧动画/绑定按旧关节名查找失败 |
| animation-engine.js | 旧动画状态机（被旧 characters.js 第 21 行引入） | `PoseSnapshot` / `easeLerp` 纯函数，无旧状态机类 | 旧角色姿态驱动落空 |
| schematic-importer.js | 建造专用映射 + 蓝图解析（studio.js 引入 `importSchematicFile/parseBlueprint/getSchematicBounds`） | 顶层版映射口径不同，差异待逐项对账 | schematic 导入/蓝图边界计算错位 |

### 隔离边界（本批明确标注）

- 影棚是**隔离的旧副本**：其方块数据、骨架表、角色/世界实例只在 `studio/` 内部闭环，不被主界面 v4 引用；
  主界面 v4 场景与影棚建造结果**当前不共享同一世界实例**（跨世界共用属后续影棚专项）。
- 不维护两套「可调用」骨架：顶层 v4 是唯一正式骨架事实源；studio 旧表仅为隔离遗留，不向 v4 侧导出符号。

### 后续迁移口径（影棚专项批次）

1. 先让 v4 World 补齐可视区块网格/材质（当前 C2 仅数据层），再评估把影棚建造链切到 v4 World。
2. 旧 `CharacterManager` 的建造/碰撞职责逐条收口到 v4 角色接口后，再替换 `characters.js`。
3. `schematic-importer` 两版映射对账完成前，影棚保留旧版；不做半套混用。
4. 迁移验收：影棚建造出的方块进入 v4 同一世界实例，且主界面可见；届时删除 studio/js 下被替换的旧副本。

---

## 第 17 步附加层（2026-11-11 · v4 演示角色最小挂接，不换旧引擎）

> 口径：本节为第 17 步实测追加；上方 5 件分歧文件的隔离结论与迁移口径不改写。

### 已做到哪一步

- 新增 `studio/js/v4-demo.js`（ADDITIVE 附加层），在旧影棚场景额外挂一个根目录 v4 `VoxelCharacter`，可 idle / wave 叠层 / 沿小方步 walk 循环；调试句柄 `window.__v4Demo`（getState / enterAction / startLocomotion / stopLocomotion）。
- 模块引用根 v4：本文件位于 `/studio/js/`，根 v4 模块在 `/js/`，相对路径为 **`../../js/characters.js`**、**`../../js/actions/action-runtime.js`**（`../js/` 会错误解析到影棚旧副本 `/studio/js/`，不可用）。
- 实测（5031 静态服务）：v4 角色 76 pivot，贴地兜底钉 STUDIO_GROUND_TOP=15；idle→wave（overlay=waving，权重 1）→walk 巡逻四点→回 idle 循环；旧 StudioEngine / 旧 World 保持原副本运行，两套骨架互不调用。

### 卡点与边界（如实标注）

- **未 attach v4 World**：旧 World API 与 v4 地表/碰撞查询不兼容，演示角色地面高度由本地兜底覆盖 `refreshGround`；不接 `voxel.findPath`，巡逻不走碰撞/绕障。
- **不读写旧引擎内部状态**：附加层只新增一个 v4 角色，不修改 `main.js` / building-pipeline 链；影棚建造方块仍由旧副本世界承载，与主界面 v4 世界实例不共享。
- **后续迁移口径**（沿用上方 4 条）：先补 v4 World 可视网格/材质与地表碰撞 API，再收口旧 CharacterManager 建造/碰撞职责到 v4 角色接口，最后整体替换影棚副本；在此之前本附加层仅作 v4 角色在影棚内的演示位，不构成整套迁移。

---

## 第 19 步附加层接 v4 World（2026-11-11 · 演示角色贴地/碰撞接 voxel.js，旧引擎不动）

> 口径：本节为第 19 步实测追加；上方 5 件分歧文件的隔离结论、第 17 步附加层边界不改写。

### 本批做到哪一步

- `studio/js/v4-demo.js` 在附加层内新建一个独立 v4 `World`（`../../js/voxel.js`），`renderDistance=0`，`init()` 后 `flattenArea(0,0,8,15)` 把演示区压平到旧影棚地面顶面 15（grass 在 y=14，surface=15，与旧地面对齐）；`char.attachWorld(world)` 后贴地高度 / 水平碰撞 / 台阶爬升全部走 v4 `moveWithCollision` / `getSurfaceHeight`，不再用本地兜底覆盖 `refreshGround`。
- v4 World 网格根节点挂到旧 `engine.scene` 显示；旧 StudioEngine / 旧 World 副本保持原运行，两套骨、两套世界实例不串。
- 实测（5031 静态服务）：`window.__v4Demo.world` 存在；角色 76 pivot，落点 (2,15,2)，groundY=15；状态机 idle / wave 叠层 / walk 巡逻循环正常；旧影棚日志无新增模块异常。
- 兜底保留：v4 World 构造/挂载抛错时回退第 17 步口径（本地兜底贴地、无世界碰撞），不压崩旧影棚。

### 卡点与剩余边界

- 附加层 v4 World 与旧影棚世界仍**不共享区块数据**：演示区之外的 v4 地形按需自动扩展相邻区块；影棚建造方块仍由旧副本世界承载，跨世界共用归后续影棚专项。
- v4 World 可视网格已随 `chunkMeshes` 构建；本批未做影棚建造链切 v4 World 的迁移（沿用上方 4 条迁移口径）。
- 本批临时有墙脱困探针（`_probe-stuck.html` / `_probe-debug.html`）验证后已从项目目录删除；临时静态服务脚本留在 `沙箱/`，验证后停服。

---

## 第 20 步：影棚建造链挂 v4 World（2026-11-12 · 保守双写，旧引擎不推倒）

> 口径：本节为第 20 步实测追加；上方 5 件分歧文件的隔离结论、第 17/19 步附加层边界不改写。旧 StudioEngine / 旧 World 副本保留原运行，本批只把可挂载的建造动作镜像到附加层 v4 World，不做整套迁移。

### 本批做到哪一步

- `studio/js/v4-demo.js` 新增 `bridgeOldWorldToV4(oldWorld, v4World)`：
  1. **挂载快照**：一次性快照旧世界 `chunks` 内非空气块，经 `v4World.buildStructureInstant(snapshot)` 批量写入 v4 World；
  2. **方法镜像**：包装旧世界 `setBlock / buildStructureInstant / buildStructureAnimated / clearAll` 四个写方法，后续放置/建造/清空同步落到 v4 World，经 voxel.js `setBlock` 进入 `chunkMeshes` 可视网格，可被 v4 角色碰撞；
  3. **隔离兜底**：每处 v4 写入 `try/catch`，镜像失败不压崩旧影棚；帧循环补 `v4World.update(dt)`；`window.__v4Demo` 暴露 `oldWorld / bridge`（`mirrored / bridged / methods`）。
- 类型编号两套真值表 0–76 直通；旧表 77–90 v4 未登记按固体兜底 + 中性灰。
- **关键性能修复（根 `js/voxel.js`）**：旧 `setBlock` 每块都 `_rebuildChunk` 重建区块网格，桥接快照把旧世界约 6.4 万块逐块写入会形成 O(N×区块网格) 主线程挂起。`buildStructureInstant` 改为批量路径：直写 chunk 数据（`chunk.setBlock`，不逐块重建），脏区块一次性 `_rebuildChunk`，末尾 `revision++`；与该函数既有「写完按区块一次性增量重建」及 `flattenArea` 口径一致。`node --check js/voxel.js` 通过。

### 实测（5010 后端同源）

- `__v4Demo.bridge = { bridged:true, methods:[setBlock, buildStructureInstant, buildStructureAnimated, clearAll], mirrored:64567 }`；v4 / old chunks 各 16。
- 旧世界 `setBlock(5,15,5,2)` 后 v4 `getBlock(5,15,5)=2`，实时镜像生效；v4 角色落点 (2,15,2)，groundY=15，idle blend=1；控制台 `[]`。

### 卡点与剩余边界（如实标注）

- **两套世界实例仍并存**：旧 StudioEngine / 旧 World 副本未整体推倒，v4 World 是附加层独立实例；两套网格存在视觉重叠，属保守双写中间态，非单一世界实例。
- **旧表 77–90 编号方块**在 v4 World 仅固体兜底 + 中性灰，未做精细配色 / 几何映射；挂不上 v4 接口的旧建造动作保留旧行为。
- 影棚整套迁移（旧 CharacterManager 建造/碰撞职责收口到 v4 角色接口、删除 studio/js 旧副本）仍沿用上方第 12 步 4 条迁移口径，归影棚专项，不在本批。

---

## 第 23 步：影棚工人整体迁根 v4（2026-11-12 · 最小整体迁移，旧建造引擎保留）

> 口径：本节为 E3 实测追加；上方历史批次（第 12/17/19/20 步）的隔离结论与分歧清单不改写。本批只迁**角色与动作**，旧建造引擎（区块网格/放置/破坏/撤销/蓝图导入/布景链）保留不动。

### 本批做到哪一步

- **工人角色统一到根 v4**：`studio/js/studio.js` 工人由旧副本 `./characters.js` 的 `VoxelCharacter` 换成根 `../../js/characters.js` 的 v4 `VoxelCharacter`（11 锚点 / 11 皮肤分区，76 pivot 骨架）；皮肤表取根 `CHARACTER_SKINS`（hero/villager/guard/wizard/king/merchant），不串旧副本表。
- **动作走根 action-runtime**：移动键 → `startLocomotion({speed:1.6, heading})` + 基础层 `walking`；静止 → `stopLocomotion` + `idle`；每帧 `tickAction(char, dt)`；G 键触发 `wave` 上半身叠层。旧 `worker.state='walking'/'idle'` + `worker.update(dt)` 口径删除。
- **贴地/碰撞接根 v4 World**：`_ensureV4World()` 在影棚场景内创建根 v4 `World`（`renderDistance=0`、`flattenArea(0,0,8,15)` 压平到地表顶面 15）；工人 `attachWorld(world)`，贴地高度/碰撞/台阶走 v4 `refreshGround / moveWithCollision / getSurfaceHeight`。位置由旧建造链路 `_fpPos` 外部驱动，`char.__bridgeState.move=true` 让运行时直线位移让位，避免双向打架。
- **消除两套角色**：第 17/19/20 步附加层 `studio/js/v4-demo.js` 的独立循环演示角色退役；其 v4 World / 镜像桥能力并入正式工人链路（`studio.js` 内 `_ensureV4World / _bridgeOldWorldToV4 / _snapshotOldWorldToV4`）。`studio/index.html` 移除 v4-demo 脚本标签；文件归档至 `legacy-entries/studio-v4-demo.deprecated.js`。影棚场景内只剩 1 个 v4 工人。
- **相机按 v4 体量校准**：眼高 `V4_BODY.EYE_ABOVE_FEET=1.68`，第三人称注视点 `MID_ABOVE_FEET=0.97`；第三人称距离 7→4.2、高度 4.5→1.9（适配 Q 版小体素）；`main.js` 初始相机同步按地表顶面 15 + v4 中心取景。既有 pitch/环绕/第一三称切换逻辑未改。
- **皮肤接线**：既有「👕 装备」面板内挂皮肤下拉（复用既有面板，未新增浮层）；另暴露调试句柄 `window.__studioWorker`（`char / world / bridge / setSkin / getState / enterAction`）。装备配色覆盖落到 v4 分区网格（hair/torso/boots/weapon）。
- **镜像桥批量节流（实测修复）**：旧 `buildStructureInstant` 内部逐块回调 `setBlock`；若逐块走 v4 `setBlock`（每块重建一次区块网格），大场景存档恢复（13552 块 / 16 区块）触发重建风暴卡死。批量期间挂起逐块镜像（`bulkMirror` 标志），收尾一次性 `buildStructureInstant` 直写区块数据、按区块重建一次；会话内单次放置仍逐块镜像。

### 实测（5010 后端同源，2026-11-12）

- `/studio/index.html` 进入成功：恢复存档 13552 块 / 16 区块；控制台 **0 error / 0 warning**（仅浏览器对密码字段的通用 verbose 提示，非本项目报错）。
- 工人：11 锚点 / 11 分区，皮肤 hero，`groundY=15`，脚部 `(0,15,4)` 贴地不飘不穿；`__studioWorker.world` 已挂 v4 World；桥 `mirrored=64568`、methods=`[setBlock, buildStructureInstant, buildStructureAnimated, clearAll]`、`unmappedTypes=[]`。
- 动作：W → 基础层 `walking`、locomotion moving、speed 1.6、混合权重 walk=1；松开 → `idle`、moving=false；G → 叠层 `waving`（基础层保持 idle）；换肤 guard→hero 生效复原。
- 回归 `/index.html`、`/cut-player.html`、`/pose-studio.html`、`/pose-studio-dual.html`、`/shot-reference.html`：控制台 0 error / 0 warning，换装换肤/地形/轨 A/B 未回退。
- 改动 js 均 `node --check` 通过；仓库无 `_probe*` / 备份残留；源项目 `D:\workbuddy\方块世界\` 零写入。

### 保留边界与剩余旧引用（如实标注）

- **旧建造引擎保留不动**：旧 `voxel.js` 区块网格 / 放置 / 破坏 / 撤销 / 蓝图导入 / 布景链（`building-*.js`、`furniture-*.js`、`schematic-importer.js`、`structures.js` 等）继续跑旧世界；角色与动作已切 v4，两套世界仍由桥接镜像同步，本批**未**把建造链方块直写 v4 World。
- **旧副本文件未退役**：`studio/js/characters.js`（旧 VoxelCharacter + CharacterManager）、`animation-engine.js`、`skeleton-manifest.js` 三件已成为磁盘上的无引用内部簇（运行时角色链路不再 import 旧 `characters.js`，后两件仅被旧 characters.js 内部引用）；`voxel.js`（旧建造世界）、`schematic-importer.js`（蓝图导入/布景映射）仍被建造/导入链运行时依赖。后续彻底退役需先把建造/碰撞职责收口到 v4 世界 API，再归档副本。
- **皮肤**：复用装备面板下拉 + 调试句柄，无独立皮肤浮层（按约束不新增）；所选皮肤未持久化，每次进入回 hero。
- 历史遗留观察项（旧表 77–90 精细配色、跨世界单一实例、建造链直写 v4 World）沿用第 12 步 4 条迁移口径，归后续影棚专项。

---

## 第 24 步：E3 收尾三小批（2026-11-12 · 旧副本归档 / 建造链直写 v4 / 皮肤持久化）

> 口径：本节收口第 23 步留下的三条尾巴；上方历史批次的隔离结论与分歧清单不改写。本批只动影棚写入链路、旧副本归档与皮肤存储，不推倒建造交互。

### 1. 旧副本归档（不删除，保留线索）

- **引用复核**：全仓扫描（`studio/js/` 其余文件、`index.html`、`ai-builder / building-pipeline / building-grammar-ui / building-intent-ui / ground-expander / interior-ui / schematic-importer / blueprint-preview / api-config` 等）确认，下列三件旧副本**仅内部互相引用**（旧 characters → animation-engine → skeleton-manifest），外部运行时 js 与页面零 import。
- **归档映射**（移入 `legacy-entries/`，加 `.deprecated.js` 后缀，归档簇内相对导入已改指新文件名）：

| 原路径 | 归档后路径 | 归档理由 |
|---|---|---|
| `studio/js/characters.js` | `legacy-entries/studio-characters.deprecated.js` | 旧 v3 角色（旧 CharacterManager + 20+ 关节旧骨架）；工人已切根 v4 `VoxelCharacter`，运行时零引用 |
| `studio/js/animation-engine.js` | `legacy-entries/studio-animation-engine.deprecated.js` | 旧动画状态机；动作链路已切根 `action-runtime`，仅被旧 characters 内部引用 |
| `studio/js/skeleton-manifest.js` | `legacy-entries/studio-skeleton-manifest.deprecated.js` | 旧小骨架表（4914 B，已与根 76 关节清单漂移）；仅被同簇旧副本引用 |

- **判据 E6 口径同步更新**：`判据/P-chirality.mjs` E6 由「studio 副本与主站 manifest 逐字节一致 + 两处消费方派生」改为「`studio/js/` 下无这三件旧副本、归档簇在位、`studio.js` 导入根 `../../js/characters.js`」。改后 P-chirality 22/25；剩余红 C2 / E5 / E7 为预存项，与本批无关。
- **仍在役旧文件（未归档）**：`studio/js/voxel.js`（旧建造世界：纹理图集渲染网格、射线拾取/虚影/高亮、存档序列化与快照读取）、`studio/js/schematic-importer.js`（蓝图解析与布景映射）。二者职责未收口到 v4 世界 API，归档前需先完成渲染/读取/碰撞迁移，本批保留并标注职责。

### 2. 建造链直写 v4 World（去掉逐块镜像桥）

- **职责划分**：
  - **v4 World = 方块状态真值**：放置/破坏/撤销/结构搭建/蓝图导入/布景的写入首先落 v4；工人贴地、水平碰撞、台阶爬升与 v4 可视网格都以 v4 数据为准。
  - **旧 World = 渲染/读取层**：保留纹理图集网格、射线拾取/虚影/高亮、存档序列化与快照恢复；其区块数据由写入适配器作为派生显示副本同步，不再是独立写入路径。
- **写入适配器**：`_attachWriteAdapter(oldWorld, v4World)` 取代第 23 步的 `_bridgeOldWorldToV4` 镜像包装。写入顺序为「v4 真值先落 → 旧渲染层同步」；批量节流保留（`bulkSync` 标志挂起批量期间的逐块 v4 写入，收尾一次性 `buildStructureInstant` 直写区块数据，避免重建风暴）。旧建造链路及外部模块（ai-builder / building-pipeline / schematic-importer 等）经 `this.world` 的调用无需改动，全部经此单一入口落 v4 真值。
- **进棚一次性对账**：`_syncOldTerrainToV4Once()` 在地形恢复/生成后，以旧渲染层区块数据为基准对 v4 做**区块级精确对账**（整块 `blocks` 覆盖、删除 v4 孤立区块、按区块一次性重建网格），而非向 v4 按需生成的 FBM 噪声地形上叠加；避免 v4 噪声/树木在旧层无方块处残留分叉。后续建造写入走适配器直落 v4，不再逐块镜像。`_clearWorld` 同步清空 v4；`_restoreWorldSnapshot` 先经包装 `clearAll` 清 v4，快照旧区块回填后再调一次对账重建 v4 真值，退出重进不两套世界分叉。
- **保留的旧世界读取用途**：存档恢复 / 快照读取仍从旧世界区块数据读；`voxel.js` 旧渲染网格与射线链本批未退役。
- **残留边界**：v4 与旧世界在新建（初始 16 区块之外）区块时各自按需生成噪声基底；新区块周边的基底地形一致性归后续单一世界实例专项，本批只保证已加载区块对账一致。

### 3. 皮肤选择持久化

- 存储键：`tailorrig.studio.skin`。皮肤下拉切换与调试句柄 `setSkin` 均写库；进棚时读取并应用到工人。
- 取值域对齐根 `CHARACTER_SKINS`（hero / villager / guard / wizard / king / merchant）；非法、空值或 localStorage 不可用时回退 `hero`。
- 刷新影棚页后自动恢复上次皮肤；复位 hero 后刷新同样保留。

### 实测（5010 后端同源，2026-11-12）

- `/studio/index.html`：控制台 **0 error / 0 warning**；工人皮肤 hero，脚部 `(0,15,4)` 贴地不飘不穿；v4 World 16 区块；适配器 `methods=[setBlock, buildStructureInstant, buildStructureAnimated, clearAll]`、`mirrored=64567`、`unmappedTypes=[]`。
- 走动：W → 基础层 `walking` + locomotion，`_fpPos.z` 4 → -0.95，角色位置跟随；松开回 `idle`。
- 写入真值：`setBlock(2,16,-1,9)` 后 v4 / old 同读 9；破坏同读 0；撤销回滚正确。全量区块对账：旧层 64567 块 = v4 64567 块，逐格 `mismatch=0`、v4 孤立区块 `v4Extra=0`；退出→重进影棚回环后对账仍 `mismatch=0`，工人贴地 `(0,15,4)`，方块与工人同地形。
- 皮肤：`setSkin('wizard')` 写库，刷新恢复 wizard；写入非法值 `bogus_skin` 回退 hero；复位 hero 后刷新保留。
- 回归 `/index.html`、`/cut-player.html?scene=studio`、`/pose-studio.html`、`/pose-studio-dual.html`、`/shot-reference.html`：0 error；`pose-studio-dual` 仅 1 条 Three.js 多实例固有 warning（双视角页设计使然，非本批引入）。
- 改动 js 均 `node --check` 通过；`styles/main.css`、`studio/styles/main.css`、`shot-reference.html` MD5 与只读源一致；源目录 `D:\workbuddy\方块世界\` 零写入；仓库无 `_probe*` / `.bak` / `.orig` / 临时脚本残留。

### 剩余边界（如实标注）

- 旧 `voxel.js`（渲染/读取/射线）与 `schematic-importer.js`（导入映射）仍在役；待建造/碰撞/导入职责进一步收口到 v4 世界 API 后再评估退役。
- 旧表 77–90 编号方块在 v4 仍为固体兜底 + 中性灰，未做精细配色/几何映射。
- 旧渲染层网格与 v4 可视网格的视觉重叠尚未消除；单一世界实例收口归后续影棚专项。

---

## 第 25 步：影棚四小尾巴收口（2026-11-12 · 代码级收口 + 离线对账；实时点击验证受 WebView2 渲染器楔死阻塞）

> 口径：本节承接第 24 步三条剩余边界；上方历史批次的隔离结论与实测记录不改写。本轮内嵌 WebView2 渲染器楔死，浏览器自动化不可用，凡标注「离线/代码级」的结论均未做实时点击目验。

### 1. 蓝图导入 / 布景放置写入口径

- **代码级审查**：`schematic-importer.js` 两个导入器、`building-pipeline.js` `writeBuildingToWorld`、`ai-builder.js` 的写入全部经 `world.setBlock` / `ensureChunkAt`；适配器包装后 v4 真值先落、旧渲染层同步。导入器 `world.chunks.get` 仅用于判 `dirty` 调 `_rebuildChunk`，无直写 `blocks[i]` 的运行时路径。
- **唯一绕过适配器的直写路径**：快照恢复 `_restoreWorldSnapshot` 用 `chunk.setBlock` 回填旧区块，其后立即 `_syncOldTerrainToV4Once()` 整块对账到 v4，恢复后两套不分叉。
- **核验程度**：链路代码级收口完成；端到端点击实测（选蓝图 → 放置 → 读 v4 同坐标编号）本轮未能执行。环境恢复后按工单 E3 实测记录与附录 B.3 影棚项复测。

### 2. 新区块地形一致（旧层为基准整块对账）

- **口径**：`reconcileChunk(wx, wz)` 在旧层 `ensureChunkAt` 建块后，ensure v4 同坐标区块，把旧层 `blocks` 整块 `set` 覆盖 v4，置 `dirty`、`_rebuildChunk`、`revision++`；以旧层平原/树木为单一基准，抹除 v4 按需 FBM 丘陵/水面分叉（旧有山/树、v4 平 或反之）。
- **未保留的垫片（风险回退）**：首轮完整包装（旧 `ensureChunkAt` + v4 公开 `ensureChunkAt` + v4 内部 `_chunkAt` 高频垫片）加载后渲染器卡死；离线未定位到同步死循环，疑为重建风暴叠加既有 WebGL `CONTEXT_LOST`。回退为**仅包装旧层 `ensureChunkAt`**；v4 公开 `ensureChunkAt` 包装与 `_chunkAt` 内部垫片均已移除，不再高频挂钩 v4 内部建块路径。
- **离线桩对账**（Node 无头、scene 桩 `{add(){},remove(){}}`）：5×5=25 区块；逐格 1,638,400 格，旧层 / v4 各 101,252 块，`mismatch=0`、`v4Extra=0`；扩边新区块 `(3,3)` 3,957 块两侧 `mismatch=0`；进程正常退出。
- **边界**：v4 内部 `getSurfaceHeight` / `setBlock` 在旧层尚未建块的最远端按需自动创建的 FBM 块，要等旧层对应建块路径（导入 / 扩边 / 铺种）触发后才被对账覆盖；影棚建造交互均经旧层建块入口，主路径已覆盖。

### 3. 网格去重（保留旧渲染层显示，隐藏 v4 地形 group）

- **决策**：画面只保留旧渲染层一套方块网格；`this._v4World.group.visible = false` 隐藏 v4 地形区块网格。v4 仍承担真值 / 碰撞 / 适配器写入目标。
- **独立性复核**：
  - 射线拾取 `_raycastWorld` 为纯 DDA 步进读 `this.world.getBlock`，不 `intersectObject` chunk.mesh；隐藏 v4 网格不影响拾取。
  - 放置虚影 `ghostMesh`、高亮 `_highlightMesh`、放置预览 `_placePreviewMesh` 均为场景级独立网格，不挂区块实体 mesh。
  - 工人角色 `new VoxelCharacter(this.scene)` 直接挂 `this.scene`，不在 v4 World group 内；隐藏 v4 group 不影响工人可见。
- **方向选择理由**：楔死前的活体实验曾摘除旧层 mesh，确认 v4 单渲染地形 / 树木 / 工人完整可见；本轮最终口径反向（留旧层、藏 v4），因旧层渲染路径为基线已验证路径，且本轮浏览器不可用、无法目验 v4-only 全类型（水面 / 面型）。
- **边界**：被隐藏的 v4 区块网格仍在 `_rebuildChunk` 构建（GPU 冗余）；后续可在隐藏态跳过 mesh 构建进一步省资源。

### 4. 门禁红处置（P-chirality 24 / 25）

- **C2（已修，绿）**：扫描清单误把运行时基础设施 `action-runtime.js` 当成动作模块（状态机驱动层，无 `getPoseSnapshot`，也不应有）。已在 `判据/P-chirality.mjs` 与 `工具/动捕转换/swap-equivalence.mjs` 排除清单加入 `action-runtime.js`；修后 79 个动作模块全部取到快照、无一跳过。`waving.js` 经 `createDataAction` 再导出 `getPoseSnapshot`，合规。
- **E5（已修，绿）**：`js/animation-engine.js` 补 `const JOINT_NAMES = JOINT_PIVOT_NAMES`（manifest 派生别名）；`js/characters.js` UPPER / LOWER pivot 数组由手写 pivot 字面量改为按 manifest `JOINTS` 派生（臂链匹配 Shoulder/Arm/Forearm/Wrist，腿链匹配 Leg/Shin/Ankle；内容与顺序与原字面量一致）。
- **E7（第 27 步已修，绿；门禁 25/25）**：原阻塞为 `dwpose_detector.py` body_3d 硬编码肩 ±0.441、髋 ±0.1596（旧 s=0.42：0.42×1.05、0.42×0.38），与 v4 `VOXEL_SIZE=0.3` 口径不符；门禁旧正则只认 `const s=<num>` 与 `shoulderX/hipX=s*k*dir` 声明式变量，对导入别名 + 内联表达式解析 NaN。第 27 步处置：
  - Python `body_3d` 对齐 v4 0.3 口径：肩 ±0.315（0.3×1.05）、髋 ±0.105（0.3×0.35）；Y 按 v4 骨架层级 feet-relative 重算——肩 1.425、髋 0.78、颈 1.50、头 1.59、鼻 1.62，鼻前向 z=0.21（头局部 y 0.1s / z 0.7s）。
  - `js/characters.js` 抽命名常量 `SHOULDER_X_K=1.05`、`HIP_X_K=0.35` 并用于肩/髋 pivot position；门禁解析改为 s 取 `voxel.js VOXEL_SIZE`、系数取命名常量（保留旧 `shoulderX=s*k*dir` 算式回退）。复跑门禁 E7 转绿，C2/C3/C4/E5/E6/E8 仍绿。
  - 连带残留：`_resetPose()` 腰围基线旧值 `_s*2.925` 与构造期 v4 `s*2.9` 不一致，已对齐为 `_s*2.9`，与构造期 rest 快照一致。
  - 历史背景：旧 s=0.42 读数与旧正则口径见第 25 步记录；本轮未回退到 0.42。

### 5. 本轮验证边界（如实标注）

- **已离线核验**：改动 js `node --check` 全过；根 v4 World / `characters.js` / `animation-engine.js` 无头导入 OK；离线对账桩 `mismatch=0`；门禁 24/25；84 个源动作文件哈希逐字节一致（仅多 `action-runtime.js` 运行时层）；`main.css`×2、`shot-reference.html` MD5 与源一致；源目录零写入。
- **未完成实时验证**：内嵌 WebView2 多标签渲染器楔死（`bu.js` / `close_tab` / `switch_tab` 超时或报 `GAC page does not exist`，CDP `session not found`）；`pose-studio` 早先出现 `CONTEXT_LOST_WEBGL`。影棚点击建造 / 蓝图导入 / 走动、五页回归 0 error 本轮未能在浏览器复测。环境恢复后按工单 E3 实测记录与附录 B 复核。

### 本批改动文件清单

| 文件 | 改动 |
|---|---|
| `studio/js/studio.js` | 适配器补新区块对账（旧层 `ensureChunkAt` 包装 + `reconcileChunk`，旧层数据为基准整块覆盖 v4）；`v4World.group.visible=false` 隐藏 v4 地形网格 |
| `js/characters.js` | UPPER / LOWER pivot 数组改按 manifest `JOINTS` 派生 |
| `js/animation-engine.js` | 补 `JOINT_NAMES = JOINT_PIVOT_NAMES` 派生别名 |
| `判据/P-chirality.mjs` | 动作扫描排除 `action-runtime.js`（运行时基础设施，非动作模块） |
| `工具/动捕转换/swap-equivalence.mjs` | 同上排除清单 |
| `studio/js/voxel.js` | 无最终改动（本轮探测改动已回退到原始上屏写法） |


