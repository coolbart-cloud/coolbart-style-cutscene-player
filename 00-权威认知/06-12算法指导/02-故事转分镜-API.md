# 02 · 故事→分镜 · API（1→2 api）算法指导

> 对应实现：`js/converters/api/story_to_storyboard.js`（文件头已加过时标记，注释以此文件为准）。
> 权威依据：矩阵「1→2 api」列 + 2026-11-05 代码实读。
> 证据边界：2026-11-05 沙箱内 LLM 不可达，本列全部实测证据来自降级链。LLM 真实产出当前无实证。

## 0. 身份

- 转换键：`story_to_storyboard`，模式 `api`。
- 本文件是薄包装。算法在后端 `server.mjs` 的 `/api/story-to-storyboard` 端点。LLM key 只在后端。

## 1. 输入与输出

输入：同 01（自由中文故事文本）。
名义输出载体 = 分镜语法。**实况：后端 `irToStoryboardText`（`storyboard-ir.js:801` → `renderStoryboard`）渲出的是五区块结构化分镜**（`[场景] type=…` + `[镜头] 0: cut shot=…`；第85轮精确化：区块格式与宏语法同构但不是宏文本）。与 01 的产物互不认——`parseShotLine` 不认 `0: cut`，`parseBlocks` 不认 `镜头N (`。

## 2. 底层颗粒

矩阵本列实测：o=53，·=0。53 项全部是「LLM 可能产出但本语料样本未产出」，为待排查清单，不是契约。

53 项名单：`type time duration intensity blend blend2d joints transition facing startFacing endFacing path position target handProps variant shotType view subject over anchor lens support relation rig rigParams azimuth distance elevation azimuthEnd distanceEnd elevationEnd launchAz launchAzEnd group subjects radius height startAngle offset center to lookAt heightBias easing trajectory isMovement copyOf fov framex lane propOverrides side`

矩阵另有抽样抖动实证：同一输入连跑 3 次 `story_to_macro`，产出键数 11/11/8。API 列只能读作「可能产出集」。

## 3. 内部数据流

1. `fetch('/api/story-to-storyboard', {story})`。
2. 后端管线（storyboard-ir-pipeline，与 `js/converters/storyboard-ir-pipeline.js` 同源）节点序：
   `inject_manual`（标准 Node 用语契约 + few-shot 注入）→ `beat_analysis`（LLM：情感节拍）→ `shot_planning`（LLM：镜头规划）→ `build_ir`（确定性：归一化 + conformance）→ `render_storyboard`（确定性）→ `continuity_check` → `repair_loop` → `verify_macro`（反向验证可无损转宏且过 lint）。
3. 响应三态：
   - 成功：`ok:true`，`mode:'llm'`，degraded 如实透传。
   - 后端明确失败：`ok:false`，errors 透传，不写空产物。
   - 网络不可达：降级 01（同一份本地算法），`degraded:true` + 原因。

## 4. 词表依赖（LLM 掌握的框架信息）

| 知识源 | 内容 | 现状缺口 |
|---|---|---|
| `js/prompt-kb/scenes.json` 场景 allowedActions | 场景→动作白名单，经 `buildActionRules` 注入（`js/dynamic-prompt-engine.js:210`） | **fight 场景 18/63**；武器攻/守 28 动作全缺；提示词原文「禁止编造其他动作名」（:238） |
| `js/prompt-kb/actions.json` 动作定义 | trigger 中文词 + category + isOneShot + params | 58/63；缺 `fly leap_fwd leap_back slide look_at remove pose`；registry 兜底行（:177-192）无中文 trigger |
| `js/prompt-kb/camera.json` | 景别/角度/运镜使用场景 + 动作→镜头映射 | 无已知缺口 |
| `docs/cli-contract.json` + `docs/fewshot.jsonl` | 宏字段契约 + 示例 | 经 `loadMacroKnowledge`（`server.mjs:977-998`）注入 2→3 向；1→2 向的注入面以管线 inject_manual 实际读取为准 |
| 场景判定 | `detectScene`（dynamic-prompt-engine）选 SCENES 键 | 场景判错则白名单整体错档 |

**主缺口 = 白名单**。LLM 被明确禁止产出 `sweep_cut sweep_block` 等 28 个武器动作，无论故事怎么写。这使 API 模式的动作表现力上限低于本地模式。

## 5. 门禁

- 后端 `verify_macro`：分镜先反向转宏并过 lint，不过则 repair_loop。
- 前端 registry 空产物防御：同 01 §5。
- 降级链产物本身过 01 的门禁。

## 6. 已知残缺

| # | 残缺 | 证据 |
|---|---|---|
| K1 | 白名单卡死 28 武器动作 | **已修（第87轮）**：并集缺口实为35（28武器+7辅助）；武器28入fight、fly/leap系入fight、explore只收语义必需fly/look_at、look_at入五场景、remove入narrative、pose入celebration；28→63对齐注册表；守卫 P-scene-whitelist（8断言） |
| K2 | 载体漂移：渲出宏语法，与 01 互不认 | 矩阵载体分类表 + 格式契约缺陷注 |
| K3 | actions.json 缺 7 定义，兜底行无中文 trigger | **已修（第87轮）**：7定义定点插入（trigger=registry cn逐字、duration=translation-rules、category=getActionMeta实测），56→63键；jump「腾空」→「腾空跳」消与fly的trigger碰撞 |
| K4 | o=53 无一有端到端证据（api 列 E 需真实 LLM 环境） | 矩阵证据强度表 |
| K5 | 5 处「31 动作」旧口径残留 | **已修（第87轮）**：:158/:203/:251 注释改63；反思审查抓出:450活字符串「只能写这31种」（LLM直接读到）动态化；fewshot/errorcases「fly必须拒绝」旧口径改场景白名单闸口径 |
| K6 | 本键判据空白：白名单与注册表的一致性无任何判据守 | **已修（第87/88轮）**：P-scene-whitelist.mjs 落判据目录并登记manifest（8断言含D组判别力）；第88轮 run.mjs 全量纳管确认，且下游实测 02 产物过 07 门禁 ok:true |

## 7. 迭代指导

1. **K1 先修**：把 28 个武器动作（名单见 `01-对照表` 补录一）补进 scenes.json 至少 fight 场景，并给每个动作补 actions.json 定义（含中文 trigger）。
   验收：新建判据断言「注册表 63 ⊆ 场景白名单并集」；有 SDK 环境实跑一次含「横斩」的故事，断言产出含 `sweep_cut`。
2. **K2 修复**：render_storyboard 改渲自由文本分镜行（格式取 01 §1 样例），或双方解析器互认。二选一，不许第三种语言。
   验收：01 的产物喂 08、02 的产物喂 07，都通过输入格式门禁。
3. **K3 修复**：7 个缺失动作补 actions.json 定义；兜底行补中文 trigger 词。
   验收：断言 actions.json 覆盖 63/63；兜底分支零命中。
4. **K5**：删 3 处「31」旧口径。
5. **禁做**：不许在降级链里加兜底发明。降级必须复用 01，不许另写本地实现。

### 7.1 更新执行框架（2026-11-05 第85轮重写：点对点）

每条 = 代码点 → 现状摘录 → 改法 → 验收。行号为 2026-11-05 现值；漂移时按符号名重定位。

- U0 准备：备份 `js/prompt-kb/scenes.json`、`js/prompt-kb/actions.json`、`js/dynamic-prompt-engine.js`、`js/converters/storyboard-ir.js`、`js/converters/macro-ir-pipeline.js`。基线：`r222` 12/0。

- U1 ← K1 白名单卡 28 武器动作（兼修 K6 无判据）
  - 代码点：`js/prompt-kb/scenes.json` · `fight.allowedActions`；授权语义锚 `js/dynamic-prompt-engine.js:253`
  - 现状：fight 现值 18 项（walk,run,stop,face,attack,kick,uppercut,hit,dodge,backstep,jump,cast,stretch,idle,throw_light,throw_heavy,parry_kick,dodge_weapon），28 武器动作全缺；:253「本段是参照，不是授权。上面白名单仍是本场景唯一可用的动作集」——LLM 被白名单显式禁用。
  - 改法：fight 数组追加 28 项（全名单 = 01-对照表 补录一）；该文件自带 `_modificationLog`，每改一处必须追加一条 log。同时新建 `P-scene-whitelist.mjs`（待建判据，落判据目录）（待建判据，落判据目录）：断言 `ACTION_TYPE_KEYS` 每项 ∈ 全场景 allowedActions 并集。先写判据（红）再补数据（绿）。
  - 验收：判据绿；`buildActionRules('fight')` 输出含 sweep_cut、sweep_block。

- U2 ← K3 actions.json 58/63
  - 代码点：`js/prompt-kb/actions.json`；参照段 `dynamic-prompt-engine.js:254-259`
  - 现状：缺 7 定义：fly leap_fwd leap_back slide look_at remove pose；:257-258 参照段只列 id，无中文 trigger。
  - 改法：补 7 定义，trigger 中文词逐个抄 cinematic-grammar.js 对应 pattern 的中文锚词；:257-258 参照行每项附中文词。
  - 验收：判据断言 actions.json 覆盖 63/63；对 63 任意 id，兜底/参照段均能给出中文词。

- U3 ← K5 「31」旧口径（全仓实测 11 处，分三级）
  - 代码点与性质：
    - 运行时提示词（最优先）：`js/converters/macro-ir-pipeline.js:82` `'动作 actions[]：time(秒)、type(31动作)、…'`——LLM 直接读到。
    - 运行时显示（归 07 修）：`local/storyboard_to_macro.js:82` 与 `game.js:1008`，goal 同文案。
    - 注释级：`dynamic-prompt-engine.js:158` `:203`；`translation-agent.js:702` `:1710`；`cinematic-grammar.js:2043`；`output-validator.js:1617`；`server.mjs:461`；`cli.mjs:12`。
  - 改法：:82 改动态拼 `ACTION_TYPE_KEYS.length`；注释级统一改「63 动作」并注口径日期。
  - 验收：grep 全仓「31动作|31 个」，只剩带轮次标注的历史注记。

- U4 ← K2 载体漂移（与 12 §7.1 U1 同一次改）
  - 代码点：`js/converters/storyboard-ir.js:801` · `irToStoryboardText` → `renderStoryboard(ir)`（五区块渲染）
  - 现状：02 与 12 后端共用此渲染器（`storyboard-ir-pipeline.js:374` 与 `macro-to-storyboard-pipeline.js:164` 都调它）；渲五区块 `[场景] type=…`，与自由文本行 `镜头N (…)` 互不认——`parseShotLine` 不认区块，`parseBlocks` 不认镜头N 行。
  - 改法：二选一（禁第三种语言）：a) `renderStoryboard` 加自由文本行渲染分支；b) `reverse-parse.js` 判定函数加第三形态。修后全项目「分镜」一词一义。
  - 验收：01 产物喂 08、本键产物喂 07，都过输入门禁；落判据 `P-storyboard-lang-unity.mjs`。

- V 终验：U1/U2/U4 新判据绿 + `r222` 12/0 + `P-text-convert-paths` 29/0。
- W 回滚：U0 备份整文件覆盖；scenes.json 回滚后复跑 U1 判据确认回到已知态。禁做：降级链加兜底发明（§7 第 5 条）。

## 8. 边界

- 降级目标 = 01，两者必须保持同一份算法语义。
- 产物（修 K2 后）供 07/08 消费。当前产物只能被 `parseBlocks` 系消费。
- 与 04 共用后端管线第一段（storyboard-ir-pipeline），改管线两侧同验。

## 9. 第111轮 W5c：人物 looks 契约

- `characters[]` 除 `skin/name/pos/appearance` 外支持 `looks:{gender,age,role,style,evidence}`；`gender` 归一为 `m|f|unknown`，`age` 归一为 `young|adult|elder|unknown`，`role/style` 必须命中服务端职业词表或落 `unknown`。
- LLM 默认不直接猜 200 个皮肤 id；只有原文明确点名或调用方显式给 `skin` 时才保留具体皮肤。缺省补出的 `hero/guard` 是占位 id，不是最终选皮结论。
- `renderStoryboard()` 在角色块输出机器行：`looks=gender=f;age=young;role=doctor;...`。字段间使用 `;`，角色间/块间仍由分镜区块边界分隔。
- 判据：`判据/P-api-looks-wardrobe.mjs` 守归一化、非法值 note、机器行、提示词封闭词表和后续宏出口成衣。
