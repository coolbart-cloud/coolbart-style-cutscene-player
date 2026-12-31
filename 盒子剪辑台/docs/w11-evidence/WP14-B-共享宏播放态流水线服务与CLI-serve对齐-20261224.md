# WP14-B：共享宏播放态流水线服务与 CLI/serve 操作端对齐（2026-12-24）

## 1. 本单要解决的问题

WP13-C 后，宏应用全阶段流水线（timing → coverage → schedule → w10-refresh）与跨确认闸门 atomic 回滚只存在于浏览器「应用文本」所走的 `js/macro-apply-stage-bridge.mjs`；CLI `project reapply-macro` 仍只有旧的单阶段 `--auto-timing`，serve `macro.reapply` 也只有 `autoTiming/autoTimingApply`。结果是：

- 外部操作端（CLI / Node / serve）无法跑与浏览器同一条全阶段链路，底座是否充分无法被完整验证；
- CLI 与 serve 若各自在 `lib/` 里再串一遍 timing/coverage/schedule/W10，就会出现两套顺序、两套确认语义、两套回滚字段，后续 WP14-C 的自动失效重算更无法统一。

## 2. 架构决定（先复用，不另起平行实现）

`js/macro-apply-stage-bridge.mjs` 本身已经满足“浏览器安全、不触 DOM / node:*、只负责编排”的共享内核条件。本单没有把桥接器重写一遍，而是：

- 新增 **`js/macro-playback-pipeline-service.mjs`** 作为程序化操作端服务（浏览器 / Node 通用，不 import `node:*` / `../lib/`）：
  - 内部创建 `createMacroApplyStageBridge(host, bridgeOptions)`，复用 `previewPipelineAfterMacroApply` / `confirmPending` / 阶段分类 / 投影令牌 / 检查点回滚 / W10 门控；
  - `runMacroPlaybackPipeline(host, options)` 负责把浏览器需要“多次点击”的确认门，按同一确认参数（`allowRipple:true` / `allowConfirmation:true`）程序化推进：
    - `confirm:false`（或 `confirm(result, pass)` 返回 false）→ 停在第一个 `needs-confirm` 门，**不写入该阶段**，返回结果带 `pendingAtEnd:true`、`confirmations:[]`；
    - `confirm:true` 或回调返回 true → 在同一桥接器会话里继续 `confirmPending`，直到完成、失败被拒、或达到 `maxConfirmPasses`；
  - 透传 `defaults / stageOptions / stages / atomic / w10RepairGate / allowW10Repair / w10Policies / w10Repair / createSession / scheduleApply / sessionOptions`；
  - 返回体保留桥接器全部字段（`schema` 仍为 `voxel.macro-apply-pipeline/v1`），并附加 `serviceSchema`、`confirmationPasses`、`confirmations`、`pendingAtEnd`、`bridgeStatus`。
- 不复制任何阶段算法：服务源码不出现 `dialogue-timing-plan` / `buildCoverageAutoPlan` / `buildScheduleAutoPlan` / `createPlaybackStageSession`。

### 2.1 顺带修正的两处桥接器结果一致性

在对比浏览器、CLI、serve 结果时发现桥接器原有两处结果字段不一致，本单一并修正（不改阶段行为）：

1. **整组回滚后的 `appliedStages`**：原实现 `rolledBack:true`、`appliedAny:false`，但 `appliedStages` 仍列出被回滚的阶段，和“已应用阶段集合”语义矛盾。现 `buildPipelineResult` 在 `rolledBack:true` 时把 `appliedStages` 归空，被撤销阶段保留在 `rolledBackStages` 与各 stage record 的 `rolledBack:true` 中。
2. **非原子失败缺顶层 `code`**：原实现只有 atomic 分支在失败时写顶层 `result.code`；`atomic:false` 且某阶段 `failed` 时只有 `failures[]`。现流水线循环结束若 `ok:false` 且无 `code`，从首个 failed/invalid/blocked 记录补齐顶层 `code`。

同时 `cut-player.html` 的桥接器 import 版本戳升至 `?v=20261224-wp14b1`；既有静态接线断言 `P-w12-w10-repair-browser`、`P-w13-macro-bridge-atomic` 同步更新版本正则（行为断言不变）。

## 3. 操作端接线

### 3.1 CLI `project reapply-macro`

`lib/cli-project-macro.mjs`：

- `reapplyMacroForHost(host, macroText, options)` 新增 `pipeline:true` / `autoPipeline:true` 模式：
  - 先走原 `host.applyMacroTextPreservingScheduling(macroText, {onConflict})`（sidecar 合并、冲突报告保持不变）；
  - 再调 `runMacroPlaybackPipeline(host, ...)`；`pipeline` 模式下跳过旧 `autoTiming` 分支，避免同一请求把 timing 重复应用两次；
  - 默认 `atomic: options.atomic !== false`（pipeline 模式默认开启整组回滚）；`confirm: options.confirm === true || options.allowConfirmation === true`；`allowW10Repair: options.repairW10 === true || options.allowW10Repair === true`；
  - 把 `pipeline` 结果挂在 `base.pipeline`；若 `pipeline.ok === false`，返回 `{ok:false, code: pipeline.code, message: pipeline.statusText, macroReapply: base, pipeline}`（与旧 autoTiming 失败形状一致）。
- `reapplyMacroCommand` 透传 `pipeline/atomic/confirm/repairW10/w10RepairGate/w10Policies/stages/cues/speakerMap/roleTracks/roleLanes/memberIds/moverId/lockedNodeIds` 等参数。

`cli.mjs` `macroReapplyMain` 新增参数：

| 参数 | 语义 |
| --- | --- |
| `--pipeline` | 宏重建后运行全阶段流水线（timing → coverage → schedule → w10-refresh） |
| `--confirm` | 授权跨确认门（ripple / coverage 反应镜头 / schedule ripple / W10 门），确认时按浏览器同一 `allowRipple+allowConfirmation` 参数提交；不加则停在第一个确认门并返回 `needsConfirm:true` |
| `--repair-w10` | 显式授权 W10 派生修复（否则 W10 阶段默认只报告待修复边） |
| `--no-atomic` | 关闭 pipeline 模式默认的整组回滚（用于对照/调试） |

`--pipeline` 已包含 timing 阶段，不再叠加 `--auto-timing`。未确认门时 CLI 仍以成功退出并导出当前工程（已应用的阶段保留、待确认阶段未写），结果中 `pipeline.needsConfirm === true`、`pipeline.pendingAtEnd === true`。

### 3.2 serve `macro.reapply`

`lib/cli-project-serve.mjs` 的 `macro.reapply` 新增参数并委派同一适配层（不在 serve 复制阶段编排）：

- `pipeline:true`（兼容 `autoPipeline:true` / `fullPipeline:true`）；
- `atomic`（pipeline 模式下默认 true，`atomic:false` 可关）；
- `confirm`（或 `allowConfirmation:true`）；
- `repairW10` / `w10RepairGate` / `w10Policies` / `stages`；
- 继续支持 `cues / speakerMap / roleTracks / roleLanes / memberIds / moverId / lockedNodeIds / converge / group / binding(s) / overrides` 等既有参数；
- pipeline 模式下不再触发旧 `autoTiming`（`const autoTiming = !pipeline && (...)`）；
- 成功返回 `{...result, ...statusResult(next)}`，其中 `result.pipeline` 与 CLI 子进程结果同形；失败返回 details 中附 `macroReapply`、`autoTiming`、`pipeline`。

## 4. 验证

新增判据：`判据/P-w14-b-shared-pipeline.mjs`（`requires:["none"]`，`sideEffect:"none"`，已登记 `判据/manifest.json` 第 439 条，baseline `15/0`）。

覆盖：

- **A 静态边界/接线 4**：共享服务浏览器安全且只复用桥接器；CLI 宏适配层委派服务；serve 接收 pipeline 参数；cli.mjs 暴露新参数。
- **B 共享服务语义/同形 5**：
  - `confirm=false` 停在 timing 确认门，动作时长与走位未写；
  - `confirm=true` 真实无头夹具推进：timing applied、coverage skipped、schedule applied、w10 no-change，动作 4→5.2、走位 1 条；
  - 同一夹具下浏览器桥接器手动 `preview+confirmPending` 与共享服务运行结果按阶段/atomic 字段归一化后**完全相等**；
  - W10 确认门：`w10RepairGate:true, confirm:false` 停在 w10-refresh，stale=1 未修复；`confirm:true` 后 W10 applied、stale=0。
- **C 原子回滚/非原子对照 2**：前面阶段已应用、W10 显式修复失败（注入 `repair-boom`）→ `rolledBack:true`、`rolledBackStages` 非空、`failureStage/failureCode` 正确、`appliedAny:false`、`appliedStages:[]`、动作时长/走位恢复；`atomic:false` 同失败不回滚、已应用阶段保留且顶层 `code:'repair-boom'`。
- **D CLI 子进程 E2E 2**：
  - `--pipeline` 无 `--confirm`：退出 0、`mode:'needs-confirm'`、pending timing、atomic true、导出工程时长仍 4、无走位；
  - `--pipeline --confirm`：退出 0、mode completed、appliedStages 含 timing/schedule、atomic true、导出工程可重导入、时长 5.2、走位 1 条。
- **E serve JSON-lines E2E 2**：子进程 `cli.mjs project serve` 走 `project.open → macro.reapply(pipeline/atomic/confirm) → project.close` 全成功；serve 与 CLI 子进程的流水线阶段签名逐字段相等。

回归结果：

- `node 判据\P-w14-b-shared-pipeline.mjs` → **15/0**；日志 `docs/w11-evidence/probes/wp14b-judgment-20261224.log`。
- 相关回归：`P-w12-macro-apply-pipeline` 34/0、`P-w12-w10-repair-browser` 23/0、`P-w13-macro-bridge-atomic` 18/0、`P-w11-macro-playback-reapply` 29/29、`P-w09-macro-reapply-conflict` 27/27。
- `node 判据\check.mjs` → **24 绿 / 0 红 / 0 缺口**；manifest 439 条全部登记且 list 唯一。
- `node 判据\run.mjs --offline` → **281 项：绿 274 / 红 7**（同原有 7 项历史红：`P265-manual-completeness`、`Q161-verify-symbols`、`Q162-verify-snapshot`、`P-l47d-matrix-compare`、`P-framing-subblocks`、`P-asset-version`、`P-76-skip-bak`），无新增红；日志 `docs/w11-evidence/probes/wp14b-offline-20261224.log`。

## 5. 边界与后续

- **atomic 边界不变**：检查点在 `previewPipelineAfterMacroApply` 起点捕获，即宏文本已写入/重建之后；回滚覆盖流水线各阶段写入，不覆盖 `applyMacroTextPreservingScheduling` 的宏整体重建本身；检查点仍是单进程内存对象，不落盘、不跨进程（WP14-D 评估持久恢复契约）。
- **serve 的挂起不持久化**：serve 单次 `macro.reapply` 未带 `confirm` 时，返回 `needsConfirm:true` 且已写入的阶段保留；后续请求若要以 `confirm:true` 重新进入，会再次执行宏重应用（同一宏文本）并重新生成计划。当前 DoD 要求的“带确认授权参数”路径已打通；跨请求 pending 会话持久化未在本单实现，避免在状态模型定型前引入隐藏挂起状态。
- **输入面不扩张**：CLI 仍不解析外部 SRT/cues 文件，无显式 cues 时沿用工程内字幕 cues；多 converge 组显式选择、外部 SRT/speakerMap/roleTracks 输入面归 WP14-F。
- **浏览器端未重跑真实点击验收**：本单对桥接器的改动仅限整组回滚 `appliedStages` 语义与非原子失败顶层 `code`，阶段行为未改；既有 `P-w12-*` / `P-w13-*` 全部通过，真实浏览器点击验收补证归 WP14-G。
- 下一步：**WP14-C**（派生失效运行时与自动重算接线），将直接复用 WP14-A 的派生域状态与 WP13-A 失效计划，并通过本单统一的 CLI/serve/浏览器入口接入。