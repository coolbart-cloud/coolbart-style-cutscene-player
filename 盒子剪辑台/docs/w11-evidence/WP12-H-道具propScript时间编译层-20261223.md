# WP12-H：道具 propScript 时间编译层（2026-12-23）

> 目标：动作窗口被编辑 / W11 自动时长 / playback 策略改变后，武器动作的 `propScript` 道具事件（出手、飞行、接回、镜头焦点开关）与身体姿态**同源对齐**——由播放前的代码层自动重编译，不靠宏文本重写，也不重造时间映射内核。
> 语义前身：W9-00 / 关闭 WP09-C 时登记的「未来若要做源相位绑定，另立 post-v1 新语义工单」——本单即该新语义。

## 1. 背景：遗留问题是什么

- `js/macro-system.js` 的 `expandPropSteps` 在宏展开期按 `act.time + step.at`（`step.at` 是作者偏移秒）直接写出 `prop_*` 事件的绝对时间。
- 动作身体消费的是 `js/playback-time-map.mjs`：窗口时间 w → 源进度 u（legacy 含 `hitAt` 顿帧、fill 接触点固定、hold-tail 真实 clip 速度后保持、loop 首周期）。
- 节点 `duration` 一旦改动（如 throw_light 1.2→0.6，身体 0.4s 时已到源进度 0.667），道具仍在 0.4s 出手——**手已经不在出手姿态**；且 `prop_focus_release` 若跟着相位一起缩放，镜头会在飞行落地前放手。
- 无预设动作的自定义道具键（`wave dur=2 prop_drop at=0.3`）没有「规范作者窗口」这个锚点，不能猜。

## 2. 本增量做了什么

### 2.1 新模块 `js/prop-timing-compile.mjs`（纯函数，不依赖 DOM / node:* / 注册表）

只复用 `playback-time-map.mjs` 的 `compilePlaybackTimeMap` / `mapWindowToSource` / `mapSourcePhaseToWindow`：

- `resolvePropAuthoredWindow(meta, clipDuration)`：作者窗口 A = `meta.duration`（武器动作的规范作者窗口）；无则退回素材 clip 时长 C（旧四动作经 `meta.animState` 查 `getDuration`）。
- `compilePropTiming({actionType, authoredWindow, windowDuration, clipDuration, contactPhase, hitstopSeconds, playbackPolicy})`：
  - `authoredMap` = A + 默认 legacy（作者写 `at` 时的播放形态）；`map` = 当前 D（节点 duration）+ 当前 `node.playback`。
  - `identity` 快路径：`D == A` 且 `mode === 'legacy'` → 偏移原样返回（默认窗口播放逐位不变，含恰好作者在顿帧窗内的步骤）。
  - `mode` 为 `identity` / `phase`；非法返回 `window-duration-invalid` / `authored-window-missing` / `authored-map-invalid` / `current-map-invalid`。
- `mapPropOffsetToWindow(compiled, at)`：
  1. 越界（`at < 0` 或 `at > authoredMap.endW`）→ `outOfRange:true`，保持原绝对偏移，warning `prop-offset-outside-authored-window`；
  2. 作者相位 `u_at = mapWindowToSource(authoredMap, clamp(at,0,A)).u`；
  3. 当前落点 `w = mapSourcePhaseToWindow(map, u_at).arriveW`；
  4. 当前窗内身体走不到该相位（hold-tail 提前结束 / 短窗截在相位前）→ `clamped:true`，夹到 `map.endW`，warning `prop-phase-unreached-clamped-window-end`。
- `resolvePropEventOffset(compiled, {kind, at, delta})`：`kind:'offset'` 直接返回相位落点；`kind:'follow'` 返回 `锚点落点 + delta`（**飞行自身时长 / 焦点放手后的墙钟增量不缩放**——世界物理秒）。

### 2.2 宏展开契约（`js/macro-system.js`，仅武器预设分支）

- `expandPropSteps(steps, act, char, events, timingOwner)`：武器预设分支（含 `propOverrides` 合并与 `extra`）在每个 `prop_*` 事件上挂 runtime-only：
  - `propTiming = { ownerIndex, kind:'offset', at }`（释放/施加时刻）、`{ ownerIndex, kind:'follow', at, delta }`（focus_release）。
  - `ownerIndex` = 所属动作事件在 `events` 数组中的下标（动作事件 push 前记录，事件表内稳定）。
- 宏展开本身**仍写静态绝对时间**（`act.time + at`），`macroToTimeline` 独立调用方（测试 / 非宿主路径）行为零变化；`macro-system` 源码仍不含 `playback` 字样（runtime-only，不进宏文本）。
- 无预设动作的自定义 `propOverrides` 分支不传 `timingOwner` → 不带 `propTiming`，永久保持绝对偏移（v1 边界）。

### 2.3 宿主接线（`js/cut-player.js`）

- `_attachPlaybackPolicies(events)` 在原有动作事件挂 `a.playbackTimeMap` 之后，新增道具重编译循环：
  - 对 `ev.propTiming` 按 `ownerIndex` 取所属动作事件并缓存 `_compilePropTimingForOwner(events, ownerIndex, byNodeId)`；
  - `ev.time = ownerEvent.time + mapPropOffsetToWindow(ctx, pt.at).offsetW + (follow ? delta : 0)`；`pt` 记录 `compiled / mode / offsetW / phase / clamped / warning` 供取证，不回写宏、不改动作事件、不改节点。
- `_compilePropTimingForOwner`：节点解析与动作事件同口径（`a.nodeId` 优先，缺失按 `_findNodeByCharTime(a.id, ownerEv.time)`）；窗口 D = `action.duration`（缺失退回 node.duration / 4）；`clip/相位/hitstop` 经 `resolvePlaybackCompileArgs` 统一解析；**作者窗口的 clip 兜底排除 `clipSource==='window'` 的假 clip**（旧四动作 `node.type` 不在短名表时会得到 `clipSource:'window'`，改按 `meta.animState` 调 `getDuration`，如 throw_light → `throwing` → 1.2）。
- `seek` 与 `play` 两个入口都经 `_attachPlaybackPolicies(events)`，重编译对两路径一致生效。

### 2.4 语义矩阵元数据（`js/duration-semantics.mjs`）

- `propScriptHorizon()`：`timingModel` 由 `absolute-action-offset-seconds` 改为 `authored-offset-phase-bound-at-playback-compile`，`consumer` 指向 `expandPropSteps → _attachPlaybackPolicies → prop-timing-compile.mjs`；保留 `eventCount / maxAuthoredOffsetSec`。
- 风险串：`propScript-at-is-authored-offset-mapped-by-playback-map-at-runtime`（仍保留 `propScript-at` 标签）。
- `docs/w11-evidence/wp09a-时间消费面审计.json`：2 处 `js/macro-system.js` 证据行号 1599 → 1610（`step.at` 移动到新行）。

## 3. 判据与回归

- 新判据 `判据/P-w12-prop-timing.mjs` **39/0**（manifest 第 431 条，`requires:["none"]`、`sideEffect:none`，离线可直跑）：
  - A 模块契约与卫生（schema、四入口、纯模块、warning 常量）；
  - B 单元 17 项：作者窗口解析、非法入参、identity 快路径逐位原样、顿帧窗内步骤默认同窗保持原偏移、缩窗 3s→1.3/1.6、扩窗 hold-tail→0.78 与 map 反查一致、同窗 fill 相位吸附、fill vs legacy 接触后相位、hold-tail 短窗未达相位夹取+warning、loop 首周期、越界保持绝对、follow 0.2+0.55=0.75、非有限/未编译安全失败；
  - C 宏展开契约 5 项：ownerIndex 指向动作事件、offset/follow 语义、展开仍写绝对 2.4/2.95、overrides+extra 同一 owner、无预设 wave 自定义 prop 不带 propTiming；
  - D 宿主真实管线 10 项：`_buildPlayMacro → macroToTimeline → _attachPlaybackPolicies`。throw_light 默认窗 identity（2.4/2.95）、缩窗 0.6 → drop/fly/focus 2.2、release 2.75、动作事件不变、boomerang_throw 默认窗 identity（4.6/4.9/5.2）、缩窗 3 → 3.3/3.45/3.6、扩窗 8 hold-tail 与 `mapSourcePhaseToWindow` 同源、wave 自定义 prop 保持 2.3、缺节点容错 `prop-owner-node-missing` 不改时刻、宏对象零泄漏、同窗 fill 生效；
  - E 语义矩阵 3 项。
- 回归：`P-macro-prop-overrides` 39/0、`P-weapon-focus.cjs` 16/16、`P-l47a-weapon-semantic` 157/0、`P-w9-duration-semantics` 61、`P-w11-playback-consume` 39/39、`P-w11-handwritten-source-sampling` 59/59、`P-w11-edit-persist` 18/18、`P-w11-macro-playback-auto-application` 38/0、`P-w12-stage-session` 52/0、`P-w12-coverage-auto` 57/0、`P-w12-schedule-auto` 44/0、`P-w12-stable-identity` 42/0、`P-w8-runtime-contract` 19/19、`P-w09-audit-matrix` 227/227、`check.mjs` 24 绿。
- 离线全量（`docs/w11-evidence/probes/wp12h-offline-20261223.log`）：273 项，**266 绿 / 7 红**（同 7 历史红）。
- 判据日志：`docs/w11-evidence/probes/wp12h-prop-timing-20261223.log`。
- 备份：`备份/20261223-wp12h-prop-timing/`（改前 `macro-system.js`、`cut-player.js`、`duration-semantics.mjs`、manifest 430 条版）。

## 4. 实测行为摘要（boomerang_throw：作者窗口 6s，源 clip 1.8s，hitAt 0.6；步骤 2.6/2.9/3.2）

| 当前窗口 / 策略 | 2.6s 步骤落点（相对动作起点） | 说明 |
| --- | --- | --- |
| 6s / legacy（默认） | 2.6（identity） | 与宏展开逐位一致 |
| 3s / legacy | 1.3 | 接触前线性：源相位 0.433 × 3 |
| 3s / fill | 1.3 | 接触前与 legacy 同 |
| 8s / hold-tail | 0.78 | 镜头按真实 clip 1x 播放，源相位到达点 = map 反查值 |

throw_light（作者窗口 1.2s，drop/fly/focus at=0.4，fly 0.55s）：窗口 1.2 → 2.4 / 2.95（identity）；窗口 0.6 → 2.2 / 2.75（释放 2.2 + 飞行 0.55 不缩放）。

## 5. 已知边界与未闭合

- v1 只绑定注册表带 `propScript` 预设的武器动作（含其 overrides/extra）；无预设动作的自定义 prop 键没有规范作者窗口，保持绝对偏移（文档已登记）。
- 顿帧窗内作者步骤：默认同窗走 identity 快路径保持原位；一旦窗口或策略改变，按源相位落在该相位首次到达处（顿帧起点）。
- loop 策略下相位落点只取第一个周期（与 `mapSourcePhaseToWindow` 现有契约一致）。
- 未做真实浏览器播放级回归（WP12 剩余项：浏览器 `#macroApplyBtn` 接 WP11/阶段会话 + 播放级验收）。
- 构建指纹/统一 `?v=`/`asset-version.json`/Q162 快照重建/7 历史红清理/`git init` 仍未授权未做。