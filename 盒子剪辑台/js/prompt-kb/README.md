# js/prompt-kb/ 知识库说明

> 本目录是**动态提示词知识库**，共 **13 个 JSON 文件**，服务于「故事 → 分镜 → 宏语言」生成管线的**服务端**子系统。
>
> 事实来源：`docs/_audit_dynamic_prompt.md`（2026-09-16 逐文件通读 + 全项目 Grep 交叉验证）。

---

## 1. 目录定位

13 个 JSON 按消费者可分四组：

- **A. 引擎与校验器双消费（动作/场景事实源）**：`actions.json`、`scenes.json`、`rules.json`、`templates.json`。`dynamic-prompt-engine.js` 用它们**生成提示词**，`output-validator.js` 用它们**校验/修正输出**——这是整个模块的核心闭环。
- **B. 仅引擎消费（提示词注入层）**：`camera.json`、`fewshot.json`、`errorcases.json`。
- **C. 仅校验器消费**：`transitions.json`。
- **D. 服务端自管（与引擎/校验器解耦）**：`ab-configs.json`、`feedback.json`、`performance.json`。
- **E. 两个"设计层"准孤岛**：`classification.json`、`macro-schema.json`。

---

## 2. 13 个 JSON 文件清单

| 文件 | 大小(B) | 状态 | 被谁消费 | 顶层结构概要 | 一句话用途 |
|---|---|---|---|---|---|
| `actions.json` | 21410 | 在用（动作 SSOT） | engine 静态 import；validator 文件名列表 | `_meta`(totalActions=24)、`_modificationLog`、24 个动作名键（各含 category/params/trigger/blendSpace/isOneShot） | 24 个动作定义的唯一真相源（22 可渲染身体动作 + face/stop 两个辅助命令） |
| `scenes.json` | 10695 | 在用 | engine 静态 import；validator 文件名列表 | `_meta.detectionPriority[]`、6 个场景键（keywords/allowedActions/forbiddenActions/defaultTemplate/rhythm） | 6 类场景（greeting/fight/conversation/celebration/explore/narrative）的识别白/黑名单与节奏 |
| `camera.json` | 4189 | 在用 | **仅 engine** | `shotTypes`(7)/`angles`(3)/`movements`(7)/`actionToShotMapping`(8)/`forbidden`/`outputFormat` | 镜头语法词表，供"故事→分镜"阶段选词 |
| `rules.json` | 9441 | 在用 | engine 静态 import；validator 文件名列表 | coherence/turnTaking/intensityRules/visualThresholds/rhythm/actionClassification/renderingBoundaries/parameterDefaults | 把"自然语言铁律"结构化，同时喂提示词生成与输出修正 |
| `templates.json` | 29545 | 在用 | engine 静态 import；validator 文件名列表 | 6 个 `<scene>_standard` 模板键（beats[]）+ 顶层 `actionChains`(16 条) | 每个场景的节拍骨架 + 预制动作链，约束 LLM 按固定功能与顺序编排 |
| `fewshot.json` | 7951 | 在用（仅 engine 真正消费） | engine 静态 import（`buildFewShotLayer`）；validator 仅加载不读 | `_meta{totalExamples=12}`、`examples[]`(12 条) | 按场景提供 few-shot 示例，降低 LLM 自由发挥偏差 |
| `errorcases.json` | 7397 | 在用（仅 engine 真正消费） | engine 静态 import（`buildErrorWarningLayer` 取 Top5）；validator 仅加载不读 | `_meta{totalErrorTypes=16}`、`errors[]`(16 条) | 16 类高频高危错误的事前预防规则 |
| `transitions.json` | 6551 | 在用（**仅 validator**） | validator 文件名列表（`checkTransitionTiming`） | `_meta{totalPairs=45}`、`explicitTransitions[45]`、`atEndTransitions[17]`、`categoryFallback` | characters.js 内部状态机的显式过渡时长表 |
| `ab-configs.json` | 890 | 在用 | **仅 server.mjs** `readFile` | `configs{full,basic,no_cot}`（各 5 个布尔开关）、`default:"full"` | 3 套 A/B 提示词开关，`?ab=name` 选择 |
| `feedback.json` | 1213 | **运行态** | **仅 server.mjs** read+write（`/api/feedback`） | `feedbacks[]`、`stats{total,byType,byScene}`、`topCorrections[]` | 用户人工反馈与 Top 修正统计的持久化存储 |
| `performance.json` | 1794 | **运行态** | **仅 server.mjs** read+write（`/api/performance`，防抖 2s） | `records[]`、`savedAt` | LLM 调用性能指标（耗时/token/降级/质量分），按小时聚合保留 24h |
| `classification.json` | 4082 | **准孤岛（设计已硬编码进代码）** | validator 文件名列表加载，但 `KB.classification` 从未被读取 | `_meta{totalCategories=6}`、`categories[6]`（含 paramConstraints/priority）、`ambiguityRules[3]` | 设计表：6 类动作的分类裁决与参数约束（见第 4 节） |
| `macro-schema.json` | 3830 | **前瞻待接入（零调用开关）** | validator 文件名列表加载，仅作 `validateMacroSchema` 开关 | JSON Schema draft-07（scene/characters/actions/cameras/subtitles） | 为"未来 LLM 直接输出 JSON 宏语言"预留的结构定义（见第 4 节） |

---

## 3. 消费关系图

```
┌─────────────────────────── dynamic-prompt-engine.js（服务端，34KB）───────────────────────────┐
│ 静态 ESM import（import ... with {type:'json'}）共 7 个：                                    │
│   actions.json / scenes.json / camera.json / rules.json /                                    │
│   templates.json / fewshot.json / errorcases.json                                           │
│  ── detectScene(text) → {sceneType, confidence}                                             │
│  ── buildSystemPrompt(...) 按场景拼装 7~9 层 system prompt                                   │
└─────────────────────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────── output-validator.js（服务端，90KB）──────────────────────────────┐
│ 模块顶层 await，按"硬编码文件名数组"(L35) 同时走 Node fs 与浏览器 fetch 双分支，加载 9 个：   │
│   scenes / rules / actions / templates / transitions / classification /                      │
│   fewshot / errorcases / macro-schema                                                       │
│  ── validateAndFix(text, sceneType) → 解析→白名单→连贯→补参→回合→过渡→时间→诊断→质量分       │
│  ※ 实际运行时读取的：actions/scenes/rules/templates/transitions                              │
│  ※ 加载但从不读取的：classification / fewshot / errorcases（后两者真正消费者是 engine）      │
└─────────────────────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────── server.mjs（HTTP 入口，46KB）─────────────────────────────────────┐
│ 自己直接 readFile 的 3 个：                                                                  │
│   ab-configs.json （首次请求加载并缓存 → 经 options 回传 buildSystemPrompt）                 │
│   performance.json （启动加载；防抖 2s 写回）                                                │
│   feedback.json    （首次加载；POST /api/feedback 追加后整体写回）                           │
│  ── server 不 import validateMacroSchema，不读 classification / macro-schema                 │
└─────────────────────────────────────────────────────────────────────────────────────────────┘
```

要点：
- engine 的 7 个 JSON 是**静态 `import ... with {type:'json'}`**，无动态路径拼接、无 `fs.readdir`。
- validator 是全项目**唯一**的"按手写文件名名单批量加载"点——目录里新增 JSON 不会被自动发现，必须同时改 L35 那个字符串数组。
- server 只读 3 个，其中后两个是**回写的运行态文件**。

---

## 4. 准孤岛文件详解

### classification.json —— 被加载，但内容未进入任何运行逻辑

- **加载证据**：validator L35 文件名数组含 `'classification'`；L46 浏览器 `fetch`；L53 `KB.classification = cl`。
- **使用反证**：全文件 Grep `KB.classification` 仅命中 L53 赋值。注释 L811 虽写"从 classification.json 读取 6 类 paramConstraints 做分类口径校验"，但 `checkActionClassification`（L820-874）实际：
  - 读的是 `KB.actions[type].category`（来自 **actions.json**），不是本文件；
  - 阈值全部硬编码：social/pose >1.0、cheer >1.0、attack >1.3、全局 >1.5；
  - 场景集合 `PEACEFUL_SCENES`、动作集合 `COMBAT_ACTIONS` 全部硬编码。
- **含义**：classification.json 里的设计值已被人工抄成 validator 里的 JS 常量，**改这个 JSON 不会改变任何校验行为**；它现在更像一份"设计说明文档"而非运行时数据源。且它记的 speedGears 仍是旧 6 档，与代码 7 档（含 3.0）已漂移。
- **处置建议（择一）**：① 让 `checkActionClassification` 真正读 `KB.classification.categories[].paramConstraints`，消除双份真相；② 若保持硬编码，则把本文件降级为纯设计文档并在文件头注明"运行时不读取"。

### macro-schema.json —— 被加载，作为函数开关；该函数零调用

- **加载证据**：validator L35/L50；键名 `macro-schema` 映射为 `KB.macroSchema`。
- **使用证据**：`validateMacroSchema`（L1550）L1555 `if (!KB.macroSchema || !KB.macroSchema.properties) return {valid:true,...}`——即"加载到 schema 就跑硬编码校验，没加载到就静默放行"。schema 只起**存在性开关**作用。
- **但**：函数体的具体规则（24 动作枚举、7 个 speed 档、intensity≤1.5、name 正则 `^[A-Z]$`）同样全部硬编码在 validator 内（`VALID_ACTIONS_24`、`SPEED_GEARS_7`），并未从 schema 对象读枚举值。
- **零调用方**：`validateMacroSchema` 全项目无调用——主流程 `validateAndFix` 不调它，server.mjs 不 import 它，两个测试文件也不 import 它。
- **含义**：这是为"未来 LLM 直接输出 JSON 宏语言"预留的前瞻接口（文件头自述），目前既不参与生产校验也无测试守护。
- **处置建议**：若近期要切 JSON 输出，把它接入 `validateAndFix` 的 JSON 分支；若暂不做，应在文件头与函数注释明确标注"未接线的前瞻接口"。

---

## 5. 注意事项

1. **feedback.json 与 performance.json 是运行态回写文件，不要手动编辑。**
   - 它们不是静态知识：`feedback.json` 由 `POST /api/feedback` 追加并整体写回（当前仅 2 条样本），`performance.json` 由 server 防抖 2s 批量写回（当前仅 7 条记录）。
   - 手工按"知识库"编辑它们会与运行态互相覆盖。若需重置，应停服后清空而非在运行中编辑。
2. **新增 JSON 不会自动加载**：无论想接入 engine 还是 validator，都要同步改 engine 的静态 import 清单或 validator L35 的手写数组；validator 额外要求在浏览器/Node 双分支路径上都可解析。
3. **口径漂移待统一**：代码已升 speed 7 档（含 3.0），但 `classification.json` 的 locomotion.speedGears、`fewshot.json` 的 keyTechniques、`errorcases.json` 第 14 条仍写旧 6 档 `{1.2,2.0,2.5,3.5,5.0,6.0}`。
4. **上游设计来源**：本目录多个 JSON 的上游是 `docs/_extracted_examples.json`、`docs/GOLDEN_TEST_CASES.md`、`docs/SINGLE_SOURCE_OF_TRUTH.md`，本次审计未逐一数值对账。
