# 12 · 宏→分镜 · API（3→2 api）算法指导

> 对应实现：`js/converters/api/macro_to_storyboard.js`（文件头已加过时标记，注释以此文件为准）。
> 权威依据：矩阵「3→2 api」列 + 2026-11-05 代码实读。

## 0. 身份

- 转换键：`macro_to_storyboard`，模式 `api`。薄包装，算法在后端 `/api/macro-to-storyboard`。

## 1. 输入与输出

输入：窗口 3 宏语法文本。
输出载体（★ 第90轮实读裁决）：对外 output 与 11 同一种自由文本分镜方言——server 端 P0-2（`server.mjs` `handleMacroToStoryboard`，按符号名现查）在展示边界统一：`displayText` 取 `translationEngine.convert('macro','storyboard')` 产物，五区块 `sbText` 只作 3→1 串联 `parseBlocks` 的无损回链内部载体。**「两模式两种语言」已解除**。LLM 叙事层（氛围/节拍/镜头意图/视觉契约）第90轮起走 `narrative` 结构化 JSON 字段回传（契约无 # 注释槽位，不自加；同 covers/A02 纪律），前端推理面板显示（`game.js` `_renderReasoning`）。

## 2. 底层颗粒

矩阵本列实测：o=53，·=0。53 项为「可能产出但样本未产出」，非契约。名单同 02 §2。

## 3. 内部数据流（后端管线 7 节点）

1. `parse_macro`（确定性：`parseMacroLanguage`——宏与分镜区块同构，解析共用）。
2. `infer_narrative`（LLM）：反推宏文本里没有的叙事层——场景氛围 / 情感节拍 / 视觉契约 / 逐镜头导演意图。
3. `build_ir`（确定性：`blockDataToStoryboardIR` + 节拍对齐镜头）。
4. `render_storyboard`（确定性：`irToStoryboardText`）。
5. `continuity_check`（确定性）。
6. `tone_check`（确定性，第90轮：叙事-动作一致性，见 §6 K2）。
7. `repair_loop`（continuity/tone 错误回注 LLM 定向修正，最多 maxRepairRounds 轮）。

价值定位（文件头明文）：解析/渲染是确定性的，LLM 只补叙事层，不硬猜结构。

降级三态同 02 §3；降级目标 = 11。

## 4. 词表依赖（LLM 掌握的框架信息）

| 知识源 | 用于 | 缺口 |
|---|---|---|
| `js/prompt-kb/camera.json` | infer_narrative 的景别/运镜导演知识 | 无已知缺口 |
| `docs/cli-contract.json` + fewshot | 结构理解 | 同 08 K5：fewshot 覆盖面未盘点 |
| 动作中文名（引擎渲染已带） | 文本产出 | 63 全（引擎渲染不经白名单） |
| scenes.json 白名单 | **不影响**（本键 LLM 不选动作，只推叙事） | — |

本键的 LLM 用途是「描述」不是「编排」，动作词表修复对本键收益小；主要收益在 02/04/08。

## 5. 门禁

- `continuity_check` 时序覆盖 + `repair_loop`。
- 前端 registry 空产物防御；降级链产物过 11 的门禁。

## 6. 已知残缺

| # | 残缺 | 状态 |
|---|---|---|
| K1 | 载体漂移：与 11 互不认，违反「分镜」一词一义 | **已解除（第90轮实读裁决）**。server 端 P0-2 早已把对外 output 统一为 local 方言；05 分支1（第223轮 P0-B「两者都吃」）与 07 结构化快速路径都接受契约 §2.2 形态。「互不认」是矩阵静态分析的过时结论，行为级互认由 `P-m32-carrier.mjs` 锁进回归 |
| K2 | 叙事层无事实约束：打斗宏可推出「宁静午后」 | **已收口（第90轮）**。管线新增 `tone_check` 节点：`toneConsistencyCheck`（战斗判定 = `COMBAT_ACTIONS` ∪ registry stance，宁静词黑名单）× prompt 硬规则第5条（正向锚）× repair_loop 反馈；判据 `P-m32api-tone.mjs` 13/0 |
| K3 | E 证据缺失（沙箱 LLM 不可达） | 保留，并入「API 6 列真实 LLM 取证」任务。第90轮新增的 server `narrative` 透传同样待真实 LLM 端到端取证 |
| K4 | `copyOf/lane` 来源归属：降级以外的路径拿不到来源标注 | 保留，与 11 §7.1 U3 契约槽位提案合并处理 |
| K5 | ~~叙事层在展示边界整体丢失~~（P0-2 的 `displayText = localDisplay.output` 把 LLM 叙事丢出可见面，trace 只剩一行摘要） | **已收口（第90轮）**。server 成功响应新增 `narrative` 结构化字段；`api/macro_to_storyboard.js` 透传进 `reasoning.narrative`；`game.js` 推理面板渲染「叙事反推（LLM）」段 |

## 7. 迭代指导

1. ~~K1 修复~~ **已解除（第90轮）**：裁决依据 = 契约 13 §2「分镜格式的两种形态，CLI 必须同时支持」——五区块结构化分镜是 §2.2 合法形态，改渲染器才是错；两端解析器本就互认（05 分支1 / 07 快速路径 / server P0-2 展示统一）。行为级回归 = `P-m32-carrier.mjs`。原「renderStoryboard 加自由文本分支」的二选一作废：该选项与契约 §2.2 相抵触。
2. ~~K2~~ **已收口（第90轮）**：`toneConsistencyCheck`（`macro-to-storyboard-pipeline.js`，按符号名现查）+ prompt 硬规则第5条 + repair_loop 反馈。验收实测：战斗宏×宁静叙事 mock ⇒ ok:false + trace ⚠；判据 `P-m32api-tone.mjs` 13/0。
3. **K4**：管线给组合镜行补来源字段（结构化 JSON 侧，不进文本），与 11 §7 第 2 条的契约槽位提案合并处理。
4. **K3**：并入「API 6 列真实 LLM 取证」任务（含第90轮 `narrative` 透传的端到端取证）。
5. **禁做**：不许让 LLM 直接输出最终分镜文本。LLM 只产叙事层 IR 字段，渲染必须留在确定性代码。**禁做（第90轮补）**：不许把叙事注释自加进自由文本分镜行——契约 §2.1 无 # 槽位，`parseShotLine` 末槽会吞（同 covers/A02 纪律）；叙事走 `narrative` JSON 字段。

### 7.1 更新执行框架（2026-11-05 第85轮重写：点对点；第90轮 U1/U2 收口更新）

每条 = 代码点 → 现状摘录 → 改法 → 验收。行号为 2026-11-05 现值；漂移时按符号名重定位。

- U0 准备：备份 `js/converters/macro-to-storyboard-pipeline.js`、`js/converters/storyboard-ir.js`。基线：`r222` 12/0。**第90轮已执行**：9 文件备份至 `_方块世界-过程归集/05-备份/2026-11-05-第90轮/`。

- U1 ← K1 载体漂移 —— **已收口（第90轮，方案改判）**
  - 裁决：原「renderStoryboard 加自由文本分支，或 reverse-parse 加第三形态」二选一**作废**——契约 13 §2 明文两种形态必须同时支持，五区块是 §2.2 合法形态；且 server P0-2 已在展示边界统一方言。
  - 实测收口：管线产物喂 05（分支1）与 07（快速路径）都过门禁（`P-m32-carrier.mjs` A1/A2）；11 产物喂 05/07 同过（B1/B2）。
  - 第90轮连带修复 K5（叙事层丢失）：`server.mjs` `handleMacroToStoryboard` 成功响应加 `narrative` 字段（scene/beats/visualContract/shotNotes，从 `pipeline.ir` 提取）；`api/macro_to_storyboard.js` 透传 `reasoning.narrative`；`game.js` `_renderReasoning` 渲染「叙事反推（LLM）」段。

- U2 ← K2 叙事层无事实约束 —— **已收口（第90轮）**
  - 代码点：`macro-to-storyboard-pipeline.js` · `toneConsistencyCheck`（新导出）+ `buildNarrativePrompt` 硬规则第5条 + 主循环 `tone_check` 节点；战斗真源 = `output-validator.js` `COMBAT_ACTIONS`（本轮加 export）∪ `node-registry.js` `ACTIONS[k].stance`
  - 改法（已实施）：冲突进 repair_loop 反馈（`tone ${i+1}. …` 行）；修复轮耗尽仍有冲突 ⇒ `ok:false`，server 降级本地引擎；非战斗宏不检查（正向锚不做反向清单）。
  - 验收（已实测）：探针 4/4（冲突→ok:false+⚠ / 一致→绿 / 非战斗不查 / prompt 第5条在文）；判据 `P-m32api-tone.mjs` 13/0 已登记 manifest。

- U3 ← K4 来源归属缺失
  - 代码点：`macro-to-storyboard-pipeline.js` render 节点之后（来源字段只在 local 链 `_storyboard-source-annotate.mjs` 存在）
  - 改法：管线给组合镜行补结构化来源字段（JSON 侧，不进文本），与 11 §7.1 U3 契约槽位提案合并处理。
- U4 ← K3 取证：并入 API 6 列真实 LLM 取证。
- V 终验（第90轮已跑）：`r222` 12/0 + `run.mjs --offline` 84/0 + `check` 22/0 + c161 G1~G6 + `P-text-convert-paths` 29/0 + `P-cam-key-coverage` 18/0 + selftest-5010 通过 + 三支新判据 32/0。
- W 回滚：U0 备份整文件覆盖。禁做：LLM 直接输出最终分镜文本（§7 第 5 条）；叙事注释不自加进文本行（§7 第 5 条补）。

## 8. 边界

- 与 04/10 共用或邻接管线（04 阶段① 用 storyboard-ir-pipeline；10 阶段① 用本管线），改管线三处同验。
- 降级目标 = 11；11 的 A05 红线（output 逐字节不变）在本键无对应物，因本键 LLM 会改叙事层——降级时用户看到的分镜会变化，`degraded:true` 必须醒目。
- 判据面：`r222` 守降级链可跑通；`P-m32-carrier.mjs`（第90轮登记）守两端互认 + 叙事层数据面；`P-m32api-tone.mjs`（第90轮登记）守叙事-动作一致性。
