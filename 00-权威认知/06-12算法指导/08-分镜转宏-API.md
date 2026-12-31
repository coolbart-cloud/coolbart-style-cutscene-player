# 08 · 分镜→宏 · API（2→3 api）算法指导

> 对应实现：`js/converters/api/storyboard_to_macro.js`（文件头已加过时标记，注释以此文件为准）。
> 权威依据：矩阵「2→3 api」列 + 2026-11-05 代码实读。文件头自标「★核心路径」。

## 0. 身份

- 转换键：`storyboard_to_macro`，模式 `api`。薄包装，算法在后端 `/api/storyboard-to-macro`，与 macro-ir-pipeline 同源。

## 1. 输入与输出

输入：窗口 2 分镜文本（区块格式为主）。
输出载体 = 宏语法（同 03 §1）。

## 2. 底层颗粒

矩阵本列实测：E=7，L=1，o=45。

- E 7 项 = 单次抽样，非契约。
- L 1 项：`target`。
- o 45 项名单：`blend blend2d joints transition facing startFacing endFacing path position handProps variant over anchor lens support relation rig rigParams azimuth distance elevation azimuthEnd distanceEnd elevationEnd launchAz launchAzEnd group subjects radius height startAngle offset center to lookAt heightBias easing trajectory isMovement copyOf fov framex lane propOverrides side`

抽样抖动实证同 04 §2（11/11/8）。

## 3. 内部数据流（macro-ir-pipeline 5 类节点）

1. `inject_manual`：读 `docs/cli-contract.json` + `docs/fewshot.jsonl`，把字段契约与示例注入提示词（摘要由 `lib/contract-brief.mjs` 生成）。
2. `extract_fields`（LLM）：产字段级 JSON IR。LLM 不直接写宏。
3. `constrain_enums` + `build_ir`（确定性）：枚举硬过滤归一 + conformance。`normalizeMacroIR` 规则 5b 在此重映射 LLM 错键（cut 的 `target=` → `subject=`）。
4. `serialize_macro`（确定性）：IR → 宏 DSL 文本。
5. `lint`（lintMacro 硬门禁）→ `repair_loop`（带 lint 错误重试）。

降级三态同 02 §3；降级目标 = 07。

## 4. 词表依赖（LLM 掌握的框架信息）

| 知识源 | 内容 | 现状缺口 |
|---|---|---|
| `docs/cli-contract.json` | 34 镜头键 + 18 动作键拼写契约 | 无已知缺口 |
| `docs/fewshot.jsonl` | 输入输出示例 | 覆盖面未盘点，建议列为待办 |
| `docs/field-semantics.json` | shot 侧 32 字段语义（`server.mjs` 注入注记：action 侧 26 字段不在此注入） | action 侧语义靠 actions.json |
| `js/prompt-kb/camera.json` | 景别/运镜导演知识 | 无已知缺口 |
| `js/prompt-kb/scenes.json` + `actions.json` | 经阶段①注入（本键输入已是分镜，白名单影响经 extract_fields 的动作选择） | 同 02 K1：28 武器动作被禁；actions.json 58/63 |

## 5. 门禁

1. `constrain_enums` 枚举硬过滤：动作 type / 镜头 type / rig 不在册即拦或归一。
2. `lintMacro` 8 类检查（清单同 07 §5）。
3. `repair_loop`：lint 错误回喂 LLM 重生成，上限内循环。
4. 前端 registry 空产物防御；降级链产物过 07 的门禁。

## 6. 已知残缺

| # | 残缺 | 证据 |
|---|---|---|
| K1 | 白名单卡死 28 武器动作（LLM 提示词层面禁用，即使分镜文本里写了「横斩」） | scenes.json fight 18 项 + dynamic-prompt-engine.js:238 |
| K2 | `facing startFacing endFacing` 值域断裂（同 04 K2） | `js/macro-system.js:436-439` 只吃数字弧度；矩阵明文不升 E |
| K3 | 主体键混用史实（同 04 K4；r253 门禁已拦 `target=` 误用，normalizeMacroIR 5b 已重映射） | `lib/cli-core.mjs:108-118` |
| K4 | E=7 抽样非契约；o=45 无端到端证据 | 矩阵 |
| K5 | fewshot 覆盖面未盘点：示例是否覆盖 8 镜头型 × 63 动作中高频族，无登记 | 本轮未取证（查到 inject_manual 读取，未查 fewshot 内容覆盖） |

## 7. 迭代指导

1. **K1/K2 联修**：白名单补 28 动作（一次覆盖 02/04/08/12）+ normalizeMacroIR 加方向词→弧度归一。
   验收：有 SDK 环境喂含「横斩拦截」的分镜，断言产出 `sweep_block` 且过 lint；`face=north` 类 IR 断言归一后落 node。
2. **K5 盘点**：列 fewshot 现有示例覆盖矩阵（镜头型 × 动作族），缺口补示例。
   验收：覆盖表落 `docs/` 或本目录附件；高频族（战斗/移动/社交）各有 ≥1 例。
3. **K4 取证**：真实 LLM 环境重跑 r222，留 12/12 之外的本列专项证据（E 格逐项确认）。
4. **禁做**：不许在 serialize_macro 里静默丢弃 LLM 产出的合法键——丢弃必须进 reasoning（矩阵 G 类教训：产出落地丢=真缺陷）。

### 7.1 更新执行框架（2026-11-05 第85轮重写：点对点）

每条 = 代码点 → 现状摘录 → 改法 → 验收。行号为 2026-11-05 现值；漂移时按符号名重定位。

- U0 准备：备份 `js/converters/macro-ir.js`、`js/converters/macro-ir-pipeline.js`、`docs/fewshot.jsonl`、`docs/field-semantics.json`。基线：`r222` 12/0。

- U1 ← K1 白名单（与 02 §7.1 U1 同一次改，本列受益）
  - 受益点：`extract_fields` 的动作选择提示词经 `buildActionRules`（dynamic-prompt-engine.js）注入；修后 fight 类分镜可产出 `sweep_cut`/`sweep_block`。
  - 验收（本列专项）：mock extract_fields 输入含「横斩拦截」的分镜，断言 IR 含 sweep_block 且过 serialize+lint。

- U2 ← K2 facing 归一（与 04 §7.1 U1 同一次改）
  - 代码点：`js/converters/macro-ir.js:211` · `normalizeMacroIR`（现状无 facing 分支）；解析侧参照 `js/macro-system.js:37-42` · `FACING_WORDS`
  - 改法：normalizeMacroIR 加方向词→弧度归一（与 macro-system.js:37 同值表，注释互指）；提示词 `macro-ir-pipeline.js:84` 补值域说明（04 §7.1 U1 b 项）。
  - 验收：含 `face=north` 的 mock IR 断言归一后落 node。

- U3 ← K5 fewshot 覆盖未盘点
  - 代码点：`docs/fewshot.jsonl`（**实测现值 9 行**）；读取点 `inject_manual`（macro-ir-pipeline.js）
  - 现状：9 个示例，无覆盖矩阵登记。
  - 改法：逐行列出「镜头型 × 动作族」覆盖矩阵，落 `docs/fewshot-coverage.md`；缺口补示例（战斗/移动/社交三族各 ≥1 例为底线）。
  - 验收：覆盖表归档；高频族各 ≥1 例可指认到行。

- U4 ← 提示词旧口径（受益于 02 §7.1 U3）：`macro-ir-pipeline.js:82`「type(31动作)」随该步一并修，本列验收 = 提示词渲染含「63动作」。
- V 终验：`r222` 12/0 + `P-cam-key-coverage` 18/0 + U2 判据绿 + fewshot 覆盖表归档。
- W 回滚：U0 备份整文件覆盖。禁做：serialize_macro 静默丢键（§7 第 4 条）。

## 8. 边界

- 与 04 阶段②、10 阶段①共用 macro-ir-pipeline；改管线三处同验。
- 降级目标 = 07；两者 lint 口径必须一致（同一 lintMacro，天然一致）。
- 判据面：`r222` + `P-text-convert-paths` + `P-cam-key-coverage` 守本键降级链。


> **第89轮更新**：① server.mjs fewshot 注入 slice(0,6)→全量（FS07~09 此前从不进 prompt；:1279/:1441/:1449 三处同构属 02/04 键未动已声明）；② 覆盖矩阵落 `docs/fewshot-coverage.json`（63 动作仅 11 有示例：weapon 32 全缺为 P1 缺口，扩 fewshot 后新条目才真正生效）。

## 9. 第111轮 W5c：宏出口自动衣橱

- `runMacroIrPipeline()` 在宏序列化、lint 与 coverage identity 之后调用 `applyApiWardrobe()`；LLM 仍只负责动作/镜头 IR，不负责猜 200 个皮肤 id 或稳定写 `garment`。
- 决策源优先级：显式点名皮肤/服装状态 > 分镜 `looks=` 或 `characters[].looks` > 宏既有身份 token > 通用 `hero/guard` 兜底。强 `gender/age/role` 标签可覆盖 `hero/guard` 两个占位 id；`jules`、`vincent` 等点名 id 不被覆盖。
- 默认 MC 成衣成对写 `skin=<id> garment=mc outfit=0`；显式 `soldier/xbot/none` 或 `outfit=2` 脱装态保留。衣橱写入后若 lint 变红，`_wardrobe-apply.mjs` 回退写入前宏并返回 warning，不把成功转换变成失败。
- `enableWardrobe:false` 可关闭后处理；HTTP `/api/storyboard-to-macro` 成功响应透出 `wardrobe` trace。判据：`P-api-looks-wardrobe.mjs`。

## 10. WP28（2026-12-26~27）IR 门禁时序、战斗出口、模式真源与降级/超时合同

- IR 管线（js/converters/macro-ir-pipeline.js）在原门禁前段先 restampTimelineFromShots → clampIrActionsToShotWindows → normalizeIrSubtitleTiming → planBlocking/applyBlockingToIr（已前移到 handoff 门禁前）→ completeIrWalkPaths（walk/run 缺 path 时补三元组路径与默认 speed）→ ensureCombatFactActionsInIr（显式事实守恒：补缺失 target；对漏抽招式以 macroNodeOccupancy 做不重叠网格插入）→ ensureSpeechActions → 后续时长/handoff/lint 门禁。
- dependencies 合同（macro-ir.js normalizeMacroIR、macro-system.js parseDependencyLine）：剔除 on 缺失/undefined 的依赖边与依赖目标为 W10 攻/守 engagement 卡的动作依赖，禁止播放期 onComplete 把已对齐防守卡后移；macroToLanguage 序列化同样不输出 on=undefined。
- 证据门（validateMacroIRViolations）：用 extractCombatFacts(sourceText) 豁免分镜真实存在的招式；新增 ir-empty-action-content（分镜有事实/cue 但 IR 非 talk 动作为 0 时硬拦并给恢复型 repairHint）；combat-action-without-evidence 的 repairHint 改为先对照分镜原文而非一律劝退 W10。
- 宏出口：runMacroExitPostProcess(macroText, { profile: 'api-ir', ... }) 且 lintErrors.length===0 后调用 applyCombatExitPostProcess(macroText, { storyboardText: storyboardRaw, lintFn: lintMacro }) 并重算 coverageIdentity；pipeline 与 /api/storyboard-to-macro 响应均透传 combatRelations 等四个 combat* 字段。
- 服务端（server.mjs handleStoryboardToMacro）：
  - 支持 fallbackPolicy（'no-fallback' 或 'error' 时 LLM 失败直接返回 ok:false, degraded:false, mode:'error' 明确失败，禁止静默降级）与 llmTimeoutMs（默认 110000ms，下限 15000ms，Promise race 超时拒绝）；客户端断连通过 AbortController 取消并返回 499 cancelled。
  - 允许降级且 _localFullChain 本地降级成功时返回 ok:true 并透传本地 _localRaw 的 combat* 字段。前端 api/storyboard_to_macro.js 保留鉴权/配额等非可降级错误边界（classifyConversionApiError 合同不变），支持 opts.signal / opts.timeoutMs / opts.fallbackPolicy，data.ok===false 但 degraded===true 且 output 非空时按可写降级产物返回 ok:true。
  - /api/convert 支持 body.llm===false 直接走 runFallback 并标 mode='local-no-llm'，fallback 宏路径同样跑 applyCombatExitPostProcess 并返回 combat* 字段。
- UI（index.html / js/game.js）：转换模式唯一真源为主界面 #apiModeToggle（勾选=API 算法、不勾=本地算法），设置弹窗内旧 #llmModeSelect 下拉已删除。转换 try/finally 补 catch 收口并复用非阻塞门禁提示；2→3/1→3 降级时宏框上方显示 #macroDegradedNotice 琥珀色常驻提示（不自动隐藏，下次非降级生成或手动编辑宏时清除），推理面板降级原因不 5 秒自动关闭。
