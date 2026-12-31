# 15 · CLI 架构与模块分工

> 读者：AI + 人类。
> CLI 是链路中间层。本文回答：链路怎么串、每一段由哪个文件负责、cli.mjs 自己实现什么不实现什么。

---

## 1. 链路全景

```
故事文本 ──► 分镜 ──► 宏语言 ──► 播放器
  (convert)  (13 契约)  (12 语法)  (cut-player.html)
```

四条主干与两条逆向，共 12 条路径，各自的路由与降级点见 `14-转换路径图`。

CLI 在这条链上做三件事：

1. 读输入（分镜格式契约见 `13-分镜格式契约`）。
2. 调转译模块。
3. 写宏语言（输出契约见 `12-宏语言语法`）。

---

## 2. 模块分工

**CLI 不重造转译逻辑**，全部复用已有模块。`cli.mjs` 只做参数解析与输入输出。

| 模块 | 文件 | 行数 | 职责 | CLI 怎么用 |
|---|---|---:|---|---|
| 规则引擎 | `js/translation-agent.js` | 3633 | `storyToStoryboard` / `storyboardToMacro` / `validateMacro` | 直接 import |
| 电影分析 | `js/cinematic-analyzer.js` | 1324 | `CinematicAnalyzer.analyzeStory`（情感弧线 / 走位 / 编排 / 镜头计划） | 直接 import（`analyze` 命令） |
| 转译主引擎 | `js/translation-engine.js` | 771 | `TranslationEngine`（LLM 转译主链） | 经 server，或直接 import |
| 输出校验 | `js/output-validator.js` | 1895 | `validateAndFix`（15 个校验函数） | 直接 import |
| 动态提示词 | `js/dynamic-prompt-engine.js` | 713 | `buildSystemPrompt` | 经 server |
| HTTP 服务 | `server.mjs` | 3953 | `/api/convert`（LLM + 规则降级） | `llm` 命令走它 |
| 字段读写内核 | `lib/cli-doc.mjs` | 848 | 宏文本的行级读写（`doc ls/get/set/unset/check/patch`） | CLI 自己调 |
| 汇流扫描 | `js/converge-detect.mjs` | — | 时间重叠 + 距离阈值的动作簇检测 | CLI 与浏览器共用同一份 |

行数是 2026-10-27 实测值，只为给规模感，不作为查代码依据。

---

## 3. `cli.mjs` 自己实现什么

只有三件，其余全部转发：

| 自己实现的 | 在哪 |
|---|---|
| 参数解析（`<命令> <文件|->`、`-o`、`--dry-run`、`--radius`、`--combo=`、`--cuts=`） | `cli.mjs` 顶部 |
| 输入归一（文件 / `-` 读 stdin / 直接传文本） | `findSrc` / `readInput` / `emit` |
| 退出码契约（0 成功 / 1 失败 / 2 用法错误） | 每个 `case` 末尾 |

---

## 4. 两条实现路线（已落地，不是待选）

旧架构文档把「直接 import」与「调 server」列成两条待选路线。现在**两条并存**，按命令分工：

| 命令 | 路线 | 理由 |
|---|---|---|
| `convert` / `analyze` / `macro` / `validate` / `lint` / `fields` / `converge` / `doc` | 直接 import | 纯确定性，零外部依赖 |
| `llm` | 调 server `/api/convert` | 要 LLM 与降级链，必须服务在线 |

所以 `llm` 是需要先起 5010 的那个命令，其余命令离线可用。

---

## 5. 两条硬约定

**一、宏语言的契约只有一个现行版本。** 历史上曾有两套 schema（JSON Schema 与宏文本）并存，第 184 轮已裁决：`js/prompt-kb/macro-schema.json` 标记为**废弃**，宏文本是唯一输出契约。不要再按那份 JSON Schema 写代码。

**二、字段的权威源是 `js/node-registry.js`。** 枚举（31 动作 / 8 镜头 / 20 运镜 / 15 景别 / 5 焦段 / 8 器械）在那一处定义，`cli.mjs fields` 现读它输出。文档里抄的枚举清单只是快照，冲突时以它为准。

---

## 6. `server.mjs` 提供什么（后端接口一览）

`cli.mjs` 走 import，不经过这里。这一节讲的是**浏览器**那一侧的后端。
全部在 `server.mjs` 的 `http.createServer` 分发表里，形式统一为 `if (url === '...' && req.method === '...')`。

**44 个不同路径**：42 条带显式方法判定，另加 `settings` / `health` 两条不判方法。

现算命令（数字会漂，本节不写死条数）：

```bash
cd 盒子剪辑台
grep -o "/api/[a-z0-9/-]*" server.mjs | sort -u | wc -l
```

### 6.1 转换（9 条）

| 方法 | 路径 | 语义 |
|---|---|---|
| POST | `/api/convert` | 通用转换（走 registry，local / api 双模） |
| POST | `/api/storyboard-to-macro` | 分镜 → 宏 |
| POST | `/api/story-to-storyboard` | 故事 → 分镜 |
| POST | `/api/story-to-macro` | 故事 → 宏（跳级） |
| POST | `/api/storyboard-to-story` | 分镜 → 故事（逆向） |
| POST | `/api/macro-to-storyboard` | 宏 → 分镜（逆向） |
| POST | `/api/macro-to-story` | 宏 → 故事（逆向） |
| POST | `/api/storyboard-to-script` | 分镜 → 剧本 |
| POST | `/api/macro-to-script` | 宏 → 剧本 |

### 6.2 设置与运维（8 条）

| 方法 | 路径 | 语义 |
|---|---|---|
| GET | `/api/settings` | 返回 model / temperature / 打码 apiKey / endpoint |
| GET | `/api/health` | 存活探针。回归前先过这条 |
| GET | `/api/performance` | 最近 24h 性能统计 |
| POST | `/api/ab-compare` | 同输入多配置对比 |
| POST | `/api/feedback` | 提交修正案例 |
| GET | `/api/feedback/stats` | 反馈统计 |
| POST | `/api/llm-config` | 运行时改 key / endpoint / model |
| POST | `/api/llm-config/test` | 连通性测试 |

### 6.3 蓝图与建筑（5 条）

| 方法 | 路径 | 语义 |
|---|---|---|
| GET | `/api/blueprint-assets` | 资产库清单（3 格式 × 4 分类） |
| GET | `/api/cached-building` | 读缓存 |
| POST | `/api/cache-building` | 写 `蓝图资产库/_cache/latest.json`（覆盖式） |
| POST | `/api/generate-building` | 描述 → 体素建筑 |
| POST | `/api/export-building` | 体素 → `.schematic` 落盘 |

### 6.4 影棚五条生产路径（11 条）

`generate-programme` / `refine-programme` / `construct-building` / `validate-building` /
`grammar-generate` / `intent-build` / `intent-build-v2` / `intent-build-v1` /
`sequencer-build` / `sequencer-build-v2` / `interior-build`。

`v1` 与 `-v2` 是旧端点名，现都切到 V3 管线。要对比或回退才用 `v1`。

### 6.5 姿态（8 条）

`analyze-pose` / `refine-pose` / `select-viewpoint` / `detect-pose-dwpose` /
`detect-pose-rtmpose` / `analyze-clothing` / `synthesize-sequence` / `synthesize-review`。

其中只有 `detect-pose-dwpose` 与 `detect-pose-rtmpose` 需要 Python（见《16-运行与验证》§2）。

### 6.6 汇流图与截图（3 条）

| 方法 | 路径 | 语义 |
|---|---|---|
| GET | `/api/combo-recipes/list` | 列出 `js/combo-recipes/` 下的配方文件 |
| GET | `/api/shot-index` | 截图库索引 |
| POST | `/api/shot-save` | 存一张截图（三件套 `.png/.json/.txt`） |

> `docs/cli-contract.json` 与 `docs/fewshot.jsonl` 是**运行时被 `server.mjs` 加载的**，不是文档。
> 删了 LLM 类端点会退化。见《16-运行与验证》§6。
