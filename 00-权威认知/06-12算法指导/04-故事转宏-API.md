# 04 · 故事→宏 · API（1→3 api）算法指导

> 对应实现：`js/converters/api/story_to_macro.js`（文件头已加过时标记，注释以此文件为准）。
> 权威依据：矩阵「1→3 api」列 + 2026-11-05 代码实读。
> 证据边界：沙箱内 LLM 不可达，本列 E 证据来自降级链抽样。

## 0. 身份

- 转换键：`story_to_macro`，模式 `api`。跳级转换，后端把两条管线串起来。
- 薄包装。算法在后端 `/api/story-to-macro`。中间分镜经 `intermediate` 透出回填窗口 2。

## 1. 输入与输出

输入：同 03。输出载体 = 宏语法（与 03 同一语法）。

## 2. 底层颗粒

矩阵本列实测：E=7，o=46。

- E 7 项为单次 LLM 抽样可能产出，**不是契约**（矩阵维护契约 3 明文：api 列 E 不得当作端到端对齐证据）。
- o 46 项名单：`blend blend2d joints transition facing startFacing endFacing path position target handProps variant view over anchor lens support relation rigParams azimuth distance elevation azimuthEnd distanceEnd elevationEnd launchAz launchAzEnd group subjects radius height startAngle offset center to lookAt heightBias easing trajectory isMovement copyOf fov framex lane propOverrides side`

抽样抖动实证：同输入连跑 3 次，产出键数 11/11/8；`face_start`/`face_end`/`path` 三次不同定。

## 3. 内部数据流（两管线串联）

1. 阶段① 故事→分镜：storyboard-ir-pipeline（节点同 02 §3）。
2. 阶段② 分镜→宏：macro-ir-pipeline，节点序：`extract_fields`（LLM 产字段级 JSON IR，不直接写宏）→ `constrain_enums` + `build_ir`（确定性归一化硬过滤 + conformance）→ `serialize_macro`（确定性 IR→宏 DSL）→ `lint`（lintMacro）→ `repair_loop`。
3. 阶段②的 `macro-ir` 层有 `normalizeMacroIR` 规则 5b：把 LLM 写错的键重映射（例：cut 上误写 `target=` 重映射为 `subject=`）。
4. 响应三态同 02 §3 第 3 步；降级目标 = 03。

## 4. 词表依赖（LLM 掌握的框架信息）

| 知识源 | 注入位置 | 现状（第93轮核实更新） |
|---|---|---|
| `docs/cli-contract.json` + `docs/fewshot.jsonl` | `inject_manual`（阶段②） | 无已知缺口；`lib/contract-brief.mjs` 生成摘要 |
| `js/prompt-kb/camera.json` + `docs/field-semantics.json` | `buildCinemaBrief` / 字段语义注入 | 只注入 shot 侧 32 字段；action 侧 26 字段靠 actions.json |
| `js/prompt-kb/scenes.json` 白名单 | 阶段① buildActionRules | **第87轮已修：六场景并集 63 对齐注册表（K1 收口）** |
| `js/prompt-kb/actions.json` | buildActionRules | **第87轮已修：63/63，7 定义补齐（K5 收口）** |

## 5. 门禁

- 阶段② `lintMacro` 硬门禁 + repair_loop，检查清单同 03 §5。
- 阶段① `continuity_check` 时序/节拍覆盖。
- 前端 registry 空产物防御。

## 6. 已知残缺

| # | 残缺 | 状态（第93轮核实更新） |
|---|---|---|
| K1 | ~~白名单卡死 28 武器动作~~ | **第87轮收口**（scenes.json 六场景并集 63 对齐注册表） |
| K2 | ~~facing 值域半开~~ | **第89轮收口**（FACING_WORDS 中文键 + 规则11b + 硬校验 + 提示词），**第93轮判据 P-facing-normalize 15/0 落档** |
| K3 | E=7 是抽样非契约，无端到端证据 | 未收口（并入 API 6 列真实 LLM 取证） |
| K4 | ~~主体键不归一~~ | **r253·S2 收口**（规则5b 重映射 + validate 硬拦 + 提示词对照），**第93轮判据 P-s13-ir-keys 14/0 落档** |
| K5 | ~~actions.json 缺 7 定义~~ | **第87轮收口**（63/63） |

## 7. 迭代指导

1. **K2 先修**：值域归一放 `normalizeMacroIR`（方向词→弧度查表，角色符号→运行时解算），或在提示词里明示「facing 只收弧度数字」。二选一后另一条也要做，双保险。
   验收：构造含 `face=north` 的 IR，断言归一化后落 node 为数字且被消费；有 SDK 环境抽 3 次同输入，断言三字段不再抖动丢失。
2. **K4**：提示词给四套主体键各配一个正例；lint 已拦 `target=` 误用（r253），保持。
   验收：含 4 种镜头的样例输入，断言产出四键各归各位。
3. **K1/K5**：同 02 §7 第 1、3 条，动作名单修复一次覆盖 02/04/08/12 四列。
4. **禁做**：不许把 api 列的 E 格写进任何契约文档。抽样≠契约（矩阵明文）。

### 7.1 更新执行框架（2026-11-05 第85轮重写：点对点；第93轮收口更新）

- U1 ← K2 facing 值域 ✅ **第89轮收口（产品面）+ 第93轮收口（判据）**
  - 产品面（第89轮 08-API 迭代完成，03/04 共用 macro-ir 层）：`FACING_WORDS` 补中文键 北/东/南/西（`macro-system.js:37-47`，与英文同值）；`normalizeMacroIR` 规则11b 方向词→弧度 + null/空串删键（`macro-ir.js:365`）；`validateMacroIR` 朝向硬校验怪词报错进 repair_loop（`:463`）；提示词 `macro-ir-pipeline.js:84` 明示「也接受方向词 north/east/south/west/北/东/南/西，自动转弧度」。
  - 判据（第93轮）：`P-facing-normalize` **15/0**（单一真源/规则11b/null删键/怪词硬校验/提示词面/端到端 face=北→node.facing），登记 manifest。
- U2 ← K4 主体键 ✅ **r253·S2 收口（产品面）+ 第93轮收口（判据）**
  - 产品面：规则5b 重映射（`macro-ir.js:247`）+ validate 硬拦残留 target（`:527`）+ 提示词镜头分型对照与四类正例（`macro-ir-pipeline.js:51-101`，r252/r253 已远超原计划的两行追加）。
  - 判据（第93轮）：`P-s13-ir-keys` **14/0**（四键归位/越界硬拦/规则5b 重映射记 notes），登记 manifest。
- U3 ← K1/K5 ✅ **第87轮收口**（scenes.json 六场景并集 63、actions.json 63/63 补 7 定义；一次覆盖 02/04/08/12 四列）。
- V 终验：`run --offline` 92/0 + check 22/0 + 本轮三判据全绿。禁做：E=7 是抽样非契约，禁进任何契约文档（§7 第 4 条）。
- W 回滚：备份 `_方块世界-过程归集/05-备份/2026-11-05-第93轮/`。

## 8. 边界

- 阶段①与 02 共用管线，改 02 影响本列。
- 阶段②与 08 共用 macro-ir-pipeline，改 08 影响本列。
- 降级目标 = 03。改 03 的第二段规划器时，本列降级行为随之改变，需同验。

## 9. 第111轮 W5c：1→3 直接继承第一段人物 looks

- `runStoryToMacroPipeline()` 不要求分镜文本反解析作为唯一通道；第一段 `sb.ir.characters` 会作为 `castCharacters` 传入 `runMacroIrPipeline()`。
- 第二段宏 lint 通过后由确定性衣橱出口完成性别/年龄/职业到 200 皮肤 id 的匹配，并写 `garment=mc outfit=0`；成功响应增加 `wardrobe` 决策 trace。
- 若 API 失败并降级到本地 1→3，本地 `story_to_macro.js` 经 W5d 同一衣橱内核处理；两条路径的服装归属、显式非 MC 门控和脱装保留语义一致。
- 判据：`P-api-looks-wardrobe.mjs` 含 mock 两阶段 1→3 串联断言；`P-local-cast-wardrobe.mjs` 守本地路径。
