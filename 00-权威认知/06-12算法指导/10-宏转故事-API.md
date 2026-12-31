# 10 · 宏→故事 · API（3→1 api）算法指导

> 对应实现：`js/converters/api/macro_to_story.js`（文件头已加过时标记，注释以此文件为准）。
> 权威依据：矩阵「3→1 api」列 + 2026-11-05 代码实读。

## 0. 身份

- 转换键：`macro_to_story`，模式 `api`。薄包装，算法在后端 `/api/macro-to-story`。
- 文件头明文：本路径 = 两条逆向管线的串联，**不是新算法**。

## 1. 输入与输出

输入：窗口 3 宏语法文本。
输出载体 = 自然语言故事。中间分镜经 `intermediate` 透出回填窗口 2（与 09 对称）。

## 2. 底层颗粒

矩阵本列实测：·=53（整列载体不承载）。理由同 05 §2。

## 3. 内部数据流（两逆向管线串联）

1. 阶段① 宏→分镜：macro-to-storyboard-pipeline（节点同 12 §3）：`parse_macro` → `infer_narrative`（LLM：场景氛围/情感节拍/视觉契约/逐镜头导演意图）→ `build_ir` → `render_storyboard` → `continuity_check`。
2. 阶段② 分镜→故事：storyboard-to-story-pipeline（节点同 06 §3）：`parse_storyboard` → `extract_facts` → `gen_story`（LLM 散文体，禁技术术语）→ `verify_story` → `repair_loop`。
3. 响应三态同 02 §3；降级目标 = 09。

价值定位：宏文本无叙述信息（无情绪/节拍/导演意图）。LLM 在阶段①反推叙事层，在阶段②合成叙述。解析与渲染全程确定性，LLM 不碰结构。

## 4. 词表依赖

本键不产颗粒，只消费颗粒名。依赖面 = 12 §4（阶段①消费）∪ 06 §4（阶段②消费）。

| 知识源 | 用于 | 缺口 |
|---|---|---|
| `docs/cli-contract.json` + fewshot | 阶段①理解宏键 | 同 08 K5：fewshot 覆盖面未盘点 |
| `camera.json` 导演知识 | 阶段① infer_narrative | 无已知缺口 |
| 动作中文名（facts） | 阶段②叙述 | 无独立注入面 |
| scenes.json 白名单 | **不影响**（本键不选动作） | — |

## 5. 门禁

- 阶段① `continuity_check` + 阶段② `verify_story`（三判据）+ 各自 repair_loop。
- 前端 registry 空产物防御；降级链产物过 09 的门禁。

## 6. 已知残缺

| # | 残缺 | 证据 | 状态 |
|---|---|---|---|
| K1 | E 证据缺失（矩阵本列 0 E；沙箱 LLM 不可达） | 矩阵逐列缺口表 | 遗留（并入 API 6 列取证） |
| K2 | 串联误差放大：阶段① 的叙事推断错误会传入阶段② 成为「事实」。两阶段之间无一致性核对（09 有 storyCards/boardCards 核对，本键串联处没有对应机制） | 管线串联实现 + 09 §3 第 4 步对照 | **第91轮收口**：阶段②后新增 `storyToneConflict(macro, story)` 核对（不拦截，⚠ 进 trace + 返回字段 `storyToneConflicts`）；判据 `P-m31api-consistency` 16/0 |
| K3 | 双重降级语义：阶段① 失败、阶段② 失败、网络失败三种情况的 degradedReason 是否可区分，未实测 | 本轮未取证 | **第91轮收口**：编排层返回 `failedStage`（①宏→分镜/②分镜→故事），server degradedReason 分段化（「阶段X LLM 异常（…）」/「阶段X 产物未过门禁（…）」）；网络失败仍由前端 fetch catch 报「API 工作流不可达」。r222 12/0 实证降级文案已带阶段前缀 |

## 7. 迭代指导

1. **K2 先修**：在两阶段之间加「叙事一致性核对」——阶段① 产出的节拍/氛围标签与阶段② 产出文本比对，不一致进 reasoning ⚠（复用 09 A11 的模式）。
   验收：构造「打斗宏」，人为令阶段② 产出温和叙述（mock），断言 ⚠ 出现且不静默。
2. **K3 取证**：三种失败各触发一次，记录 degradedReason 文案与推理面板显示。
   验收：三态可区分，用户能看出断在哪一段。
3. **K1**：与 06 §7 第 3 条合并为「API 6 列真实 LLM 取证」一项任务。
4. **禁做**：不许为省一次调用把两阶段合并成单次 LLM 请求。中间分镜是窗口 2 的回填产物，合并即丢 `intermediate`。

### 7.1 更新执行框架（2026-11-05 第85轮重写：点对点；第91轮收口 U1/U2，改判 U3）

每条 = 代码点 → 现状摘录 → 改法 → 验收。

- U0 准备：备份 `js/converters/macro-to-story-pipeline.js`、`js/converters/storyboard-to-story-pipeline.js`。基线：`r222` 12/0。第91轮实际备份另含 macro-to-storyboard-pipeline.js / server.mjs。

- U1 ← K2 两阶段间无一致性核对 —— **第91轮收口**
  - 代码点：`js/converters/macro-to-story-pipeline.js` 阶段②成功后（`st.ok` 分支内，`push('② 结论',…)` 之后）；真源 `macro-to-storyboard-pipeline.js` 新导出 `storyToneConflict(macroText, text)`（第91轮，与 `toneConsistencyCheck` 同用 `_isCombatAction × TONE_CONFLICT_WORDS`，不手抄第二份名单）
  - 改法（已实施）：阶段②正文 × 宏战斗动作核对，**不拦截**（与 09 A11「不一致不拦截但必须进 ⚠」同设计）；⚠ 进 trace（`叙事-动作一致性核对（②正文）`）+ 返回字段 `storyToneConflicts`（仅非空时挂，键集纪律）。检查对所有宏都记一条 trace（含通过态）；A12 零漂移红线收窄为「不注入背景、不加返回键」（文件头注释已同步）。
  - 验收（已过）：判据 `P-m31api-consistency.mjs` 16/0（A组三态 + B组 failedStage + C组判别力）；一次性探针 12/12。
  - **为什么核对不拦截**（设计裁决，第91轮）：阶段② 正文冲突不进 repair_loop——`runStoryboardToStoryPipeline` 是 2→1（06）共用管线，为 3→1 单独加 verify 钩子会改共用签名；且宁静词属叙事质量问题非结构错误，⚠ 并行披露与 09 A11 口径一致。若将来要拦截，须先在共用管线加可选 extraVerify 参数（06 零漂移前提下），另立一轮。

- U2 ← K3 三种失败态可区分性未实测 —— **第91轮收口**
  - 代码点：`macro-to-story-pipeline.js` stage①/stage② 失败 return（新增 `failedStage: '①宏→分镜'` / `'②分镜→故事'`）；`server.mjs` handleMacroToStory 失败分支 degradedReason 模板改「阶段${stage} LLM 异常（…）」/「阶段${stage} 产物未过门禁（…）」
  - 验收（已过）：判据 P-m31api-consistency B1~B5；r222 12/0 降级文案实测含「阶段①宏→分镜 LLM 异常」前缀（本环境 LLM 不可用恰好实证了该态）。网络失败态=前端 `api/macro_to_story.js` fetch catch「API 工作流不可达」，与本轮改动正交。

- U3 ← K1 取证 + 归属信息进叙述 —— **第91轮改判：文档过时，无码可改**
  - 实读实证：本条「此要求当前未写入任何提示词」已过时。第48轮 A12 的 `buildLaneGroupBrief`（macro-to-story-pipeline.js）早已把「哪几镜拍哪张卡」（`- F1 这一镜拍的是：「英雄挥手」`）经阶段② `systemBackground` 通道写进 prompt，并带「同一次拍摄的多机位必须写成同一件事」硬约束。U3 的核心诉求（归属信息进 prompt）**已由 A12 满足**，无需新代码。
  - K1（真实 LLM 取证）遗留：并入 API 6 列取证任务。

- V 终验：`r222` 12/0 + P-m31api-consistency 16/0 + run --offline 86/0（第91轮实测）。✅
- W 回滚：`_方块世界-过程归集/05-备份/2026-11-05-第91轮/` 整文件覆盖。禁做：两阶段合并为单次 LLM 请求（§7 第 4 条）；⚠ 核对不得改成静默跳过。

## 8. 边界

- 阶段① 与 12 共用管线；阶段② 与 06 共用管线。改任一管线同验 06/12。
- 降级目标 = 09；09 的 §6 残缺会被本键降级链继承。
- 颗粒段（09 §3 第 3 步）是本地形态专属；本键的 LLM 叙述应**包含等价归属信息**（哪几镜拍同一张卡）——此要求当前未写入任何提示词，列为待办（并入 K2 修复）。
