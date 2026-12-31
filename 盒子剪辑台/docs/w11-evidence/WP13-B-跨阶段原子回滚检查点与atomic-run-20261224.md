# WP13-B 跨阶段原子回滚检查点与 atomic run（2026-12-24）

## 1. 问题

WP12-E 的阶段会话已经解决“顺序 + 投影令牌屏障 + 旧计划失效”，但每个阶段仍是独立提交：

- timing 走 W9 批次事务（自带批内回滚与 `w9-batch` 历史栈）；
- coverage 也走 W9 批次事务；
- schedule 走 W8 调度事务（`_scheduleHistory`）；
- w10-refresh 走 W10 repair（`_w10PairHistory` / 命令账本）。

如果 timing 已写入、coverage 已写入，schedule 随后失败（无适配器、受阻、适配器抛错），前面两个阶段不会回退，时间线停在半完成状态。WP08-C2 里“跨聚合事务一致性”缺的正是这个整组边界。

## 2. 本批实现

### 2.1 新增 `js/stage-transaction-checkpoint.mjs`（浏览器/Node 共用内存模块）

- `captureStageCheckpoint(host)`：捕获
  - 时间线快照：复用 `timeline-transaction.captureTimelineState`（tracks / cameraTrack.nodes / subtitles / dependencies / tailDuration）；
  - W9 批次历史：复用 `serializeTimingBatchHistory(getW9BatchHistory(host))`（恢复后重建已应用批次幂等表）；
  - W8 调度历史栈：浅拷贝 `_scheduleHistory.undoStack/redoStack` 数组引用（事务对象本身不被修改）；
  - W10 配对历史：拷贝 `_w10PairHistory` 数组；
  - W11 统一命令账本：复用 `serializeCommandJournal`。
- `restoreStageCheckpoint(host, checkpoint)`：
  - `restoreTimelineState` + `invalidateTimelineCaches`；
  - `hydrateTimingBatchHistory` 恢复 W9 历史（undoStack 即幂等表来源）；
  - 恢复/删除 `_scheduleHistory`、`_w10PairHistory`（按捕获时是否存在决定，不留下本阶段新建的残留实例）；
  - `hydrateCommandJournal` 恢复命令账本。
- `summarizeCheckpointRestore`：报告恢复了哪些历史与失效了哪些缓存。
- 不发明新快照格式，不重写恢复算法；只组合既有序列化器。

### 2.2 `js/playback-stage-session.mjs`

- 新增 `session.createCheckpoint()` / `session.restoreCheckpoint(checkpoint)` 两个低层入口。
- `session.run(runOptions)` 新增显式 `atomic:true`：
  - 开始前捕获检查点；
  - 循环内为 `planStage/applyStage` 增加异常捕获（异常归一为 `{stage, ok:false, code:'stage-run-exception', error}`）；
  - 只要有阶段失败（`blocked` / `applyStage ok:false` / 异常）且此前已有阶段实际写入：
    - 调 `restoreStageCheckpoint(host, checkpoint)`；
    - 恢复 `session.maxStageIndexApplied` 到开始值并 `reproject()`；
    - 返回 `atomic:true, ok:false, rolledBack:true, rolledBackStages:[...], failureStage, tokenRestored, checkpoint`；
  - 若失败前没有任何阶段写入：`rolledBack:false`、`rolledBackStages:[]`、`checkpoint:null`，不虚报回滚；
  - 全部成功：`atomic:true, rolledBack:false`，行为与普通 run 一致；
  - 未传 `atomic:true`：完全保持 WP12-E 原行为（不加字段、不回滚）。

### 2.3 语义与边界

- 这是**单进程内存宿主的整组回滚**，不是分布式两阶段提交；checkpoint 不落盘、不可跨进程恢复。
- `restoreTimelineState` 会以克隆数组替换 `tracks/cameraTrack.nodes/subtitles/dependencies`：回滚后调用方持有的旧节点引用会变成陈旧引用，必须按 id 重新取节点（与现有 W8 undo/redo 约定一致）。
- 只回滚 `session.run()` 内的阶段链；宏应用桥接器（WP12-I/J/K）因确认闸门分多次调用 `planStage/applyStage`，本批**未**默认把跨确认的整个宏应用包成 atomic；后续如需“用户确认后全链路失败即全部回退”，应在桥接器层持有检查点并在最终失败时调用 `session.restoreCheckpoint`。
- 不自动删 W10 edge/bake、不改事务历史格式、不修改 UI。

## 3. 判据与验证

新判据 `判据/P-w13-stage-atomic-run.mjs` — **25/0**：

- A1–A5：checkpoint 浏览器安全、复用既有序列化器、schema 稳定、session 接线、atomic 显式开启；
- B1–B8：检查点单元捕获/恢复（时间线/相机/字幕/tailDuration、W9 历史与幂等表、W8 调度栈、W10 配对历史、W11 账本、摘要、非法检查点拒绝）；
- C1–C2：默认 run 失败不回滚（保持原行为）；
- D1–D2：atomic run 全成功不回滚；
- E1–E5：atomic run 在 schedule 失败时整组回滚（动作 5.2→4、旧覆盖镜头 4.2 恢复、新覆盖镜头清除、W9 历史清空、令牌还原、`appliedThroughStage=null`、回滚后可重新提交 timing 且非 alreadyApplied）；
- F1–F2：阶段异常捕获并回滚；
- G1：无写入失败不虚报回滚。

回归与全量见 `docs/w11-evidence/probes/wp13b-*.log`：相关回归 25/0（本判据）、`P-w12-stage-session` 52/0、`P-w12-schedule-auto` 44/0、`P-w12-macro-apply-pipeline` 34/0、`P-w12-macro-apply-plan` 38/0、`P-w13-derived-dependency-graph` 47/0、`P-w12-w10-repair-browser` 23/0、`check.mjs` 24 绿 / 0 红；离线全量 **278 项 271 绿 / 同 7 项历史红**（WP13-A 与 WP13-B 新判据均已纳入，无新增红）。

## 4. 仍未做

- 宏应用桥接器跨确认闸门的 atomic 包装（当前仅 `session.run({atomic:true})`）；
- 真实持久化事务（checkpoint 不落盘、跨进程无两阶段提交）；
- 新增第二个真实持久化派生 provider、宏局部三方合并、逐动作美术秒数复核、发布治理。