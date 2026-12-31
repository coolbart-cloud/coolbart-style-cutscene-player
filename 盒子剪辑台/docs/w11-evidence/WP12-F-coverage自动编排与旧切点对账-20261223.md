# WP12-F：coverage 自动编排与旧切点对账（2026-12-23）

> 目标：宏导入 / 宏重应用 / 进入播放态后，动作时长变化使字幕重排时，**coverage（镜头覆盖）能自动跟着重排，并把旧时间上的过期覆盖镜头撤掉**；仍然只产出声明式操作、不绕过 W9 批次事务与阶段会话。

## 1. 背景：WP12-E 追踪时留下的真实缺口

WP12-E（统一阶段会话 `js/playback-stage-session.mjs`）的 coverage 阶段当时只做「转调」：
`buildDialogueShotPlan` → `compileCoveragePlan` → `applyTimingBatch`。存在两个没闭合的点：

1. **角色绑定要调用方显式给**：`compileCoveragePlan` 缺少 `roleTracks`/`speakerMap` 时按设计阻塞（`role-track-unresolved`），会话默认参数里没有绑定来源 → 自动路径打开就卡住。
2. **旧切点残留**：`compileCoveragePlan` 只在「新切点时间 ±0.016s」匹配已有相机复用；字幕重排后（如 B 的台词 2.0 → 2.4），新切点在 2.4 新建相机，而 2.0 上的旧 `w9cov:speaker-cut:*` 相机留在 `cameraTrack` 上变成幽灵切点。

## 2. 本增量做了什么

### 2.1 新模块 `js/coverage-auto-orchestration.mjs`（纯 JS，不 import lib/ 或 node:*）

只做编排层三件事，不发明新镜头算法：

1. **说话人 → 角色/轨道/车道绑定** `resolveCoverageRoleBinding(host, projection, options)`，优先级：
   - 显式 `roleTracks` / `roleMap` → `source: 'explicit-role-tracks'`；
   - 显式 `speakerMap`（或 `host.w8SpeakerMaps`）按唯一反查组内成员 → `source: 'speaker-map'`；
     - 空的宿主映射（`{byConvergence:{'*':{}}}`）视为“未提供”，继续往下走（CutPlayer 宿主默认带这个空结构，否则自动约定永远不可达）；
   - 轨道元数据 `w9Role/coverageRole/characterRole/metadata.*` → `source: 'track-role-metadata'`；
   - **自动约定**：组窗口内恰好 2 位不同说话人且都在组内成员中 ⇒ 首个发言者 `lead`（lane 1）、第二个 `support`（lane 2），`source: 'auto-first-speaker-order'`，附 warning `auto-role-binding-inferred`；`autoRoleBinding:false` / `roleBindingPolicy:'explicit-only'` 可关闭；
   - 其余（<2 / >2 位、说话人不在组、自动约定被关、映射无唯一匹配）一律 `ok:false, code:'auto-role-binding-unresolved', reason:...`，不猜。
2. **自动计划** `buildCoverageAutoPlan(host, projection, options)`：绑定 → 需要时 `buildDialogueShotPlan`（不传 `shots` 时）→ 既有 `compileCoveragePlan` → 旧切点对账。返回 `plan` 仍是 `voxel.w9-coverage-plan/v1`（附加 `autoPlanSchema/roleBinding/reconcile`，`summary.retired`）。
   - 先做 shotPlan、后判绑定：没有对白 cue 时返回 `no-dialogue-cues`，不再被误诊为绑定失败。
3. **旧切点对账**：
   - 可对账相机 = `w9CoverageKey` 以 `w9cov:` 开头、非 `w9cov:retire:`、`convergeId` 匹配、`coverageKind ∈ {speaker-cut, reaction}`；手工相机、group、旧式 `cov:` 键一律不动（旧式键进 `ignored`）。
   - 对账开关：`reconcileObsolete:true`，或默认开启（`!==false`）且 `fullScope`（会话自建完整 shotPlan）。调用方只给部分 `shots` 时默认不对账（`partial-scope-no-explicit-reconcile`），避免误删别的时间段合法切点。
   - 过期相机生成声明式操作 `coverage.retireCameraShot`（幂等键 `w9cov:retire:<hash(convergeId,cameraId,coverageKey)>`，`risk:'safe'`、`selected:true`，args 带 `cameraId/coverageKey/expectedAt/expectedCopyOf/lane`），排在编译操作之后。

### 2.2 `js/timeline-edit-ops.mjs` 新增 `coverage.retireCameraShot`

`executeCoverageRetire`：按 `cameraId` 找相机 → 必须 `w9cov:` 键（拒绝手工/旧式）→ `coverageKey`/`convergeId`/`expectedAt±0.016` 护栏 → `host.removeCameraNode(id)` → 返回 `{ok, changed:true, removed:true, nodeId, before, after:null}`。错误码：`coverage-retire-camera-id-required`、`coverage-camera-not-found`、`coverage-retire-not-coverage-owned`、`coverage-retire-key-mismatch`、`coverage-retire-converge-mismatch`、`coverage-retire-time-mismatch`、`coverage-retire-remove-failed`。因为走 `applyTimingBatch` 的既有快照域（`cameraTrack.nodes`），retire 与 upsert 同批次内联，天然可撤销/重做。

### 2.3 其他接线

- `js/w9-timing-ui.mjs` `operationLabel` 新增 `coverage.retireCameraShot` → `下线过期覆盖镜头 <cameraId> @<expectedAt>s`。
- `js/playback-stage-session.mjs` coverage 阶段改调 `buildCoverageAutoPlan`；信封多返回 `roleBinding/reconcile/shotPlan`；`no-dialogue-cues` 归 `no-change` 而非 `blocked`。
- `docs/w11-evidence/wp09a-时间消费面审计.json`：`timeline-edit-ops.mjs` 行号按 token 重定位（14 / 409×2 / 441 / 545 / 597），UTF-8 无 BOM。

## 3. 判据与回归

- 新判据 `判据/P-w12-coverage-auto.mjs` **57/0**（manifest 第 429 条，`requires:["none"]`、`sideEffect:none`，离线可直跑）
  - A 模块卫生；B 绑定 4 来源 + 7 类拒绝分支 + 空宿主映射回归；C 自动计划只读、对账开关、不误删手工/旧式/retire 键、无对白 `no-dialogue-cues`（含会话 `no-change`）；D 会话端到端：自动应用 3 切点 → 旧信封 `STAGE_PLAN_STALE` → 字幕 2.0→2.4 重排 → `retire` 1 个旧切点、应用 4 操作后切点收敛 `[1,2.4,3.6]`、undo/redo 恢复；E retire 执行器 7 类错误 + 重复下线 + 幂等键确定性；F 操作标签。
- 回归：`P-w12-stage-session` 52/0、`P-w12-stable-identity` 42/0、`P-w11-macro-playback-auto-application` 38/0、`P-w09-audit-matrix` 227/227、`P-w9-edit-ops-transaction` 10/0、`P-w9-coverage-compiler-ops` 20/20、`check.mjs` 24 绿。
- 离线全量（`docs/w11-evidence/probes/wp12f-offline-20261223.log`）：271 项，**264 绿 / 7 红**（红项与历史一致：P265、Q161、Q162、P-l47d、P-framing-subblocks、P-asset-version、P-76）。
- 日志：`docs/w11-evidence/probes/wp12f-coverage-auto-20261223.log`。
- 备份：`备份/20261223-wp12f-coverage-auto/`（改前 `timeline-edit-ops.mjs`、`w9-timing-ui.mjs`、`playback-stage-session.mjs`、审计 JSON、manifest）。

## 4. 已知边界与未闭合

- 旧式/手写覆盖键（`cov:...`）不在自动对账范围（保守，不删非编译器产物）；如需迁移另立清理脚本。
- 绑定自动约定只在「恰好两位说话人」时启用，多说话人对白仍需显式 `roleTracks`/`speakerMap`。
- 对账不触碰 schedule 镜头（`seqStepKey/recipePlacementKey`），WP12-G（schedule 自动编排 + `scheduleApply` 写回适配器）未做。
- 道具 `propScript` 时间编译层、浏览器 `#macroApplyBtn` 接入 WP11/阶段会话、新一轮真实浏览器播放级回归：未做。
- 构建指纹/统一 `?v=`/`asset-version.json`/Q162 快照重建/7 历史红清理/`git init`：未授权未做。