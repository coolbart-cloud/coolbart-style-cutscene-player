# WP14-A：派生域状态模型与 provider 语义定型（2026-12-24）

## 1. 本单要回答的问题

WP13-A 已经用 `js/derived-dependency-graph.mjs` 登记了 10 个派生域的依赖 DAG，但只解决了“谁依赖谁、改动沿哪里传播”。它还不能回答：

- 某个派生域当前到底是**一致（current）**、**过期（stale）**、**被阻塞（blocked）**，还是根本**不需要持久化快照（not-applicable）**？
- coverage / schedule 这类“每次由动作与汇流组推导出来的输出”，究竟是 persisted snapshot 还是 live projection？
- W10 bake 已有现成诊断，如何不另起一套判定，直接接入统一状态模型？

本单把状态语义落成浏览器 / Node 共用的只读纯函数，供后续 WP14-B（统一入口）与 WP14-C（失效运行时与自动重算）消费。

## 2. 实现

新增：`js/derived-domain-status.mjs`（浏览器安全，不 import `node:*` / `../lib/`，不触 DOM，不写 host）。

导出：

- `DERIVED_DOMAIN_STATUS_SCHEMA = 'voxel.derived-domain-status/v1'`
- `DERIVED_DOMAIN_STATUS_VALUES = ['current', 'stale', 'not-applicable', 'blocked']`
- `deriveDerivedDomainStatuses(host, options?)`
- `findDerivedDomainStatus(statuses, nodeId)`

返回结构：

```json
{
  "schema": "voxel.derived-domain-status/v1",
  "graphSchema": "voxel.derived-dependency-graph/v1",
  "ok": true,
  "domains": [
    {
      "nodeId": "camera-coverage",
      "kind": "live-projection",
      "aggregate": "w9Coverage",
      "providerId": "w9-coverage-cuts",
      "providerMode": "impact-only",
      "status": "current",
      "reason": "coverage-live-consistency-ok",
      "freshness": "live-consistency",
      "checked": true,
      "counts": { "owned": 1, "consistent": 1, "stale": 0, "blocked": 0 },
      "issues": []
    }
  ],
  "summary": {
    "total": 10,
    "current": 0,
    "stale": 0,
    "notApplicable": 10,
    "blocked": 0,
    "needsAttention": 0
  }
}
```

### 2.1 复用，不新建第二份事实表

- 节点清单、顺序、`kind`、`providerId`、`notProviderReason` 一律取自 `DEFAULT_DERIVED_DEPENDENCY_GRAPH`；
- `w10-bake` 状态直接映射 `inspectW10DerivedArtifacts(host)` 的 `summary` 与 per-edge 诊断，不复制 W10 指纹/结构判断；
- coverage / schedule 只读取宿主上已有的相机 sidecar 字段（`w9CoverageKey` / `w9Coverage` / `seqStepKey` / `recipePlacementKey` / `recipeSourceKey` / `copyOf` / `convergeId` / 走位 `walkConvergeId` / `walkTargetCutId` 等），不调用写回适配器。

### 2.2 各域语义与判定口径

| 域 | freshness | 判定 |
| --- | --- | --- |
| `w9-timing-batch`、`action-timing`、`subtitle-caption`、`camera-manual`、`prop-script`、`root-pose`、`contact-alignment` | `not-applicable` | 明确属于变更源 / 作者数据 / 命令源 / 实时投影或实时计算，没有需要比对持久化指纹的“派生快照”；直接返回 `not-applicable` 并使用节点既有 `notProviderReason`。 |
| `w10-bake` | `persisted-snapshot-check` | 宿主无 `_w10Combat` 或 edges=0 → `not-applicable/no-w10-combat-state`；有 edges 无 baked → `not-applicable/w10-no-bake-snapshots`；存在 invalid / missingEndpoints 边 → `blocked`；存在 stale/指纹失配 → `stale`；全部 current → `current`。 |
| `camera-coverage` | `live-consistency` | 无 owned 相机 → `not-applicable/no-coverage-cameras`；key/payload 不一致或无法确定锚点 → `blocked`；锚点动作已不存在、`copyOf` 与 payload `actionId` 不一致、相机 `convergeId` 与 payload `convergeId` 不一致 → `stale`；全部结构一致 → `current`。 |
| `camera-schedule` | `live-consistency` | 无 owned 相机/走位 → `not-applicable/no-schedule-cameras`；缺 key、走位缺 `walkConvergeId` → `blocked`；`copyOf` 动作不存在、相机 `convergeId` 找不到 group、走位 `walkTargetCutId` 找不到 cut → `stale`；全部一致 → `current`。 |

状态优先级：`blocked > stale > current`；每个问题在 `issues[]` 中带 `{ objectId, code, status, detail? }`，便于 WP14-C 重算与诊断直接取用。

### 2.3 两个实现注意点

1. **只读契约的现状陷阱**：`inspectW10DerivedArtifacts` 内部的 `getCombatState(host)` 在宿主缺少 `_w10Combat` 时会初始化一个空状态。为了让 WP14-A 的状态查询真正做到只读不改宿主，`inspectW10Domain` 在 `host._w10Combat` 不存在时直接返回 `not-applicable/no-w10-combat-state`，不调用 inspector；已有 `_w10Combat` 时再调用，此时不会产生新的挂载。
2. **不伪造过期指纹**：coverage / schedule 当前没有持久化 source fingerprint，因此本单不声称“与上次投影比对”，只做结构/源引用一致性检查，`freshness` 明确标为 `live-consistency`；持久化指纹与增量重算留给 WP14-C 评估，避免现在造出无法兑现的 `sourceFingerprint`。

## 3. 验证

新增判据：`判据/P-w14-derived-domain-status.mjs`（`requires:["none"]`，`sideEffect:"none"`，已登记 `判据/manifest.json` 第 438 条，baseline `22/0`）。

覆盖：

- A 静态边界：浏览器安全、不写 host、复用依赖图与 W10 诊断、不复制节点事实表；
- B 空宿主 10 域状态/reason 合法、`summary` 正确、非法 host 返回 `host-required`；
- C 只读契约：无 `_w10Combat` 时推导后宿主 JSON 不变且不挂载空状态；
- D coverage：结构一致 `current`、锚点缺失/汇聚不一致 `stale`、key 不一致 `blocked`；
- E schedule：相机+走位一致 `current`、锚点/汇聚/走位目标缺失 `stale`、走位缺 `convergeId` `blocked`；
- F W10 真实烘焙夹具：刚烘焙 `current` → 改动作时长后 `stale` → 破坏 bake 结构 `blocked`；
- G `findDerivedDomainStatus` 与 `summary.needsAttention` 聚合。

运行结果：

- `node 判据\P-w14-derived-domain-status.mjs` → **22/0**；日志 `docs/w11-evidence/probes/wp14a-judgment-20261224.log`。
- `node 判据\check.mjs` → **24 绿 / 0 红 / 0 缺口**；manifest 438 条全部登记且双向一致。
- `node 判据\run.mjs --offline` → **280 项：绿 273 / 红 7**，红项仍为原有 7 项历史红（`P265-manual-completeness`、`Q161-verify-symbols`、`Q162-verify-snapshot`、`P-l47d-matrix-compare`、`P-framing-subblocks`、`P-asset-version`、`P-76-skip-bak`），无新增红；日志 `docs/w11-evidence/probes/wp14a-offline-20261224.log`。

## 4. 边界与后续

- 本单只做**状态推导与 provider 语义**，不执行修复、不写回、不触发重算；`coverage`/`schedule` 目前只回答“结构/源引用是否一致”，未建立持久化指纹，因此不能声称覆盖“用户手工覆盖后无结构变化但语义已偏”的场景（按设计属于 WP14-C/F）。
- `wp14a` 不修改 `derived-dependency-graph.mjs`、W10 诊断、coverage/schedule orchestration、浏览器桥接器与 CLI/serve，确保既有 W9/W10/宏应用链路行为不变。
- 下一步：**WP14-B**（共享宏播放态流水线服务与 CLI/serve 操作端对齐）；B 完成后，WP14-C 直接消费本单状态函数与 WP13-A 失效计划执行自动失效/重算。