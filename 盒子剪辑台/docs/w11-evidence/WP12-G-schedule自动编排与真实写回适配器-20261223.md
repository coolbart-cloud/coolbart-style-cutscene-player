# WP12-G：schedule 自动编排与真实写回适配器（2026-12-23）

> 目标：宏导入 / 宏重应用 / 进入播放态后，动作时长变化使组窗口（converge group 的 cutTime/endTime/成员位置）变化时，**走位（approach walk）能由代码层自动给出重排计划，并通过宿主真实事务写回时间线**；不发明新的几何算法、不绕过 W8 事务与 WP12-E 阶段会话契约。

## 1. 背景：WP12-E 追踪时留下的缺口

WP12-E 的统一阶段会话里，schedule 阶段当时只做「只读转调」：直接把调用方传进来的 `moverId/from/toward/cutTime/endTime/positions` 拼成 options 去调 `buildConvergenceSchedule`，并且 `applySchedule` **必须由调用方注入 `scheduleApply` 适配器**，会话本身不带任何写回实现。留下两个真实缺口：

1. **走位意图还要调用方每次手填**：`from/toward/moverId/positions` 是几何输入，播放态自动路径里没人会去填。历史上真正持久化的是**已写入时间线的 keyed approach walk 节点**（W8-7 `applyScheduleTransaction` 写出的 `type:'walk', walkRole:'approach', walkConvergeId, walkIdemKey, walkTargetKey, path`），以及组本身带的成员顺序（`group: 'A,B'` / `memberIds`）——这才是可复用的意图来源。
2. **没有真实写回适配器**：`scheduleApply` 只是一条接口约定，宿主实际已有 `applyScheduleTransaction(report, {allowRipple, targetCutId, targetKey, targetKeys})`（`js/timeline-transaction.mjs` 的 `TimelineTransaction`），但没人把它包成阶段会话默认适配器。

## 2. 本增量做了什么

### 2.1 新模块 `js/schedule-auto-orchestration.mjs`（纯 JS，不 import lib/ 或 node:*）

只做编排层三件事，几何计算全部复用 `js/w8-page-adapter.mjs` 的 `buildPageScheduleRequest`（其内部调 `js/convergence-schedule.mjs` 的 `buildConvergenceSchedule` + `classifyScheduleOutcome`），写回全部复用宿主 `applyScheduleTransaction`：

1. **走位意图解析** `resolveScheduleIntent(host, projection, options)`：
   - convergeId：显式 `convergeId/group` 优先；否则仅当投影 `effective.groups` 中**恰好一个**带 convergeId 的组时自动采用；多个组不猜（`converge-id-required`）。
   - 组窗口 `cutTime/endTime`、成员 `memberIds`（`group.split(',')` 或 `memberIds`）、成员位置经 `resolveMemberPositions`（轨道 position + walk path 迁移后的当前位置）。
   - 意图来源优先级（`source` 字段）：
     ① `explicit-options`：显式 `moverId`（目标 `targetId` 默认另一成员；可带 `from/toward` 或 `walkDuration`）；
     ② `persisted-walk-node`：宿主历史上 keyed approach walk 节点（`walkConvergeId === convergeId` 或 `convergeId === convergeId` 且 `walkRole==='approach'`/有 `walkIdemKey`）→ `from = path[0]`（原始起点，缺则 `positions[mover]`）、`toward = positions[targetId]`，无 path 时退回 `walkDuration = node.duration`；带 `persistedTargetKey/walkTargetKey` 与 `persistedTargetCutId`，附 warning `schedule-intent-from-walk-node`；**多个 mover 历史走位 → `schedule-intent-ambiguous`（`multiple-approach-walks`），拒绝不猜**；
     ③ `group-member-order`：组内恰好 2 成员 → `memberIds[0]` 走向 `memberIds[1]`（沿用 `resolveMoverId` 约定），warning `schedule-mover-inferred-from-member-order`，`autoMoverFromMemberOrder:false` 可关 → `auto-mover-inference-disabled`；
     成员数 ≠ 2 → `group-member-count-not-two`；位置缺失 → `member-positions-unresolved`。
   - 非显式来源且 2D 距离 ≤ `NEAR_OTS_WALK.GAP_TARGET`（2.5，`js/combo-spacing.mjs`）→ `noWalkNeeded:true`（无需走位）。
2. **自动计划** `buildScheduleAutoPlan(host, projection, options)`：
   - 意图失败或无需走位时，合成 `voxel.schedule-report/v1` 形状报告：`status:'blocked', code:'schedule-intent-unresolved', intent.reason` 或 `status:'ready', code:'schedule-no-walk-needed'`，保持信封契约稳定；
   - 否则调 `buildPageScheduleRequest`（传 `intent.from/intent.toward`（几何必须来自意图解析后的值，不能透传原始 options，否则二次重排会从迁移后位置算距离得 0 时长）、`positions: intent.positions`、`isMoveType`、`entrySource:'playback-stage-auto'`、`shotPlan`、`includeProjectCues:false`、`extraScheduleOptions:{walkDuration}`），返回 `{ok, code, intent, report, targetKey, targetCutId, classification, request}`；
   - `report` 额外挂 `targetKey`（优先 `intent.persistedTargetKey`，这样 ripple 后窗口起点变化导致新 walkKey 与旧 walkKey 不一致时仍能按 key 替换同节点）、`targetCutId`、`autoPlanSchema`、`intentSource`、`warnings`。
3. **宿主写回适配器** `hostScheduleApplyAdapter(host, report, options)`：
   - 宿主无 `applyScheduleTransaction` → `schedule-host-unsupported`；非 report 对象 → `schedule-report-required`；blocked/unsupported → 原样返回 `report.code`；
   - `need-ripple` 且未显式 `allowRipple:true` → `ripple-confirmation-required`（带 `reportOnly:true, delta`），**阶段会话层独立强制执行，不因适配器是默认注入而绕过确认屏障**；
   - 调 `host.applyScheduleTransaction(report, {allowRipple, targetCutId: options.targetCutId || report.targetCutId, targetKey: options.targetKey || report.targetKey, targetKeys})`；成功返回 `{ok:true, applied:true, adapter:'host-schedule-transaction', mode, delta, walkKey, walkNodeId, walkWindow, shiftedCount, migratedNodeIds, walks, verification, receipt}`；陈旧报告等错误原样返回事务 `code`（如 `schedule-report-stale`）。

### 2.2 `js/playback-stage-session.mjs` 接线

- import 改为 `{ buildScheduleAutoPlan, SCHEDULE_NO_WALK_CODE }`（删 `buildConvergenceSchedule` import）。
- `planStageEnvelope` schedule 分支调 `buildScheduleAutoPlan(host, projection, {...options, shotPlan: options.shotPlan || session.lastShotPlan || null})`，信封返回 `{...base, status, intent, classification, plan: report}`；`SCHEDULE_NO_WALK_CODE` → `no-change`；blocked/unsupported → `blocked`；need-ripple → `needs-confirmation`。
- `applySchedule`：`no-change` 返回 `{ok:true, applied:false, reportOnly:true, code:'schedule-no-walk-needed'}`；适配器选择 `options.scheduleApply || session.scheduleApply`（阶段级覆盖优先）。
- `createPlaybackStageSession` 保存 `session.scheduleApply`（默认 null，WP12-E「无适配器不给写」契约不变；宿主自带 `applyScheduleTransaction` 时可注入 `hostScheduleApplyAdapter` 或 `(h,r,o)=>hostScheduleApplyAdapter(h,r,o)` 作为会话默认）。

### 2.3 实测探针（非交付）

`%TEMP%\wp12g-probe1.mjs`，CutPlayer 夹具 A[-3,0,0]、B[3,0,0]、`face/reaction@1 dur4` converge `g1`、group cam@1 dur4：`planStage('schedule')` → `needs-confirmation`、intent `group-member-order`、report `need-ripple/no-lead-time` delta=1、walk dur 1.75 start -1 → arrival 0.75、targetKey `w8-target:g1:A:manual:step-0:lane-0:t-1`；未授权 ripple → `ripple-confirmation-required`；授权后 → applied，mode `inserted`，delta 1，shifted 3，migrated [a1]，grp/a1/b1 time 1→2，walk 0/1.75，a1.position `[0.5,0,0]`；再次 plan → intent `persisted-walk-node`、report ready delta 0（同 targetKey）；apply → `replaced-keyed` 同节点；宿主 undo/redo 正常。

## 3. 判据与回归

- 新判据 `判据/P-w12-schedule-auto.mjs` **44/0**（manifest 第 430 条，`requires:["none"]`、`sideEffect:none`，离线可直跑）
  - A 模块卫生与复用（不 import lib//node:*、用 page adapter 与宿主事务）；B 意图来源 B1–B10（含 B5 无组宿主 `converge-id-required`、B5b 唯一带 convergeId 组自动采用、B10 纯状态宿主验证历史无 path 走位按 duration 重排、关闭 `autoMoverFromMemberOrder` 的拒绝分支）与多种拒绝分支；C 自动计划 C1–C6（只读、blocked 合成报告、geometry 透传、noWalkNeeded）；D 适配器 D1–D11（宿主不支持/参数校验/ripple 屏障/首次 inserted/陈旧报告/二次 replaced-keyed/宿主 undo×2 回初始/redo）；E 会话端到端 E1–E9（plan→apply→STAGE_PLAN_STALE→二次 ready 幂等→undo×2）；F no-change 与 `run()` 汇总格式。
  - 注：判据 D10/D11/E8 断言在 undo 后按 id 重新取节点（`TimelineTransaction` 恢复会用快照深克隆整体替换 `host.tracks` / `host.cameraTrack.nodes`，旧对象引用失效——真实宿主行为，不是判据放宽）。
- 回归：`P-w12-stage-session` 52/0、`P-w12-coverage-auto` 57/0、`P-w12-stable-identity` 42/0、`P-w11-macro-playback-auto-application` 38/0、`P-w09-audit-matrix` 227/227、`P-w9-edit-ops-transaction` 10/0、`P-w9-coverage-compiler-ops` 20/20、`P-w8-convergence-schedule` 31/0、`P-w8-timeline-transaction` 79/0、`P-w8-page-adapter` 38/0、`P-w8-timeline-projection` 32/0、`P-cli-w8-schedule` 32/0、`P-w8-dialogue-shot-plan` 28/0、`check.mjs` 24 绿。
- 离线全量（`docs/w11-evidence/probes/wp12g-offline-20261223.log`）：272 项，**265 绿 / 7 红**（同 7 历史红）。
- 判据日志：`docs/w11-evidence/probes/wp12g-schedule-auto-20261223.log`。
- 备份：`备份/20261223-wp12g-schedule-auto/`（改前 `playback-stage-session.mjs`、`manifest.json` 429 条版）。

## 4. 已知边界与未闭合

- 多 mover 并行历史走位（parallel walk batch）不在 v1 自动范围，返回 `schedule-intent-ambiguous`，不猜。
- 自动约定「前序为走位者」只在恰好 2 成员时成立；3 人及以上组或自定义走位者需显式 `moverId` 或已有历史 walk 节点。
- `hostScheduleApplyAdapter` 由调用方显式注入（会话级或阶段级），会话不自动装配宿主适配器——保持 WP12-E「未提供适配器不给写」的显式契约；浏览器宿主接入时可在创建会话时注入。
- 阶段会话 schedule 的 `needs-confirmation → allowRipple` 第二趟目前仍由调用方带 `allowRipple:true` 再次 `applyStage`（与 WP11 timing 确认流一致）；尚未做 UI 确认弹窗接线。
- 道具 `propScript` 时间编译层（`expandPropSteps` 仍 `act.time + step.at`）、浏览器 `#macroApplyBtn` 接入 WP11/阶段会话与真实浏览器播放级回归：未做（WP12 剩余项）。
- 构建指纹/统一 `?v=`/`asset-version.json`/Q162 快照重建/7 历史红清理/`git init`：未授权未做。