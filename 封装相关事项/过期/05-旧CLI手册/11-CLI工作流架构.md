# CLI 工作流架构（第184轮 · 架构定稿）

> ## ⛔ 已归档（2026-10-27）
>
> **本文件是历史记录，不描述现行系统。不要按本文执行。**
>
> - 归档原因：重写并入。链路全景与模块分工仍成立，已重写为 `CLI手册/15-CLI架构与模块分工.md`；其余章节（待选路线、下一步）已落地或已裁决，不再保留原文。
> - 现行依据：`CLI手册/15-CLI架构与模块分工.md`
> - 原文：一字未改，仅在标题下加本块。归档前的完整副本在仓库外 `D:/workbuddy/_方块世界-过程归集/05-备份/20261027-程序与手册收口/02-CLI手册-旧/`。
> - 回到索引：`封装相关事项/过期/00-归档索引.md` 的 05 档

> ★ 本文件定义「自然语言分镜 → CLI → 播放系统」链路的 CLI 工具架构。
> ★ 本文件只定架构，不实现。实现后续单独立项。
> ★ 写作规范：ASD-STE100。

---

## 0. 本文件的目的

回答两个问题：

1. CLI 工具的命令结构是什么。
2. CLI 工具如何复用现有转译模块。

读者：CLI 开发者、外部 API 设计者、架构评审者。

---

## 1. 链路全景

```
自然语言分镜 ──► CLI 命令行 ──► 宏语言 ──► 播放系统
  (10-分镜格式契约)   (本文件)   (9-宏语言语法规范)  (cut-player.html)
```

CLI 工具是链路的**中间层**。它做三件事：

1. 读自然语言分镜（输入契约见 `10-分镜格式契约.md`）。
2. 调转译模块，把分镜转成宏语言。
3. 写宏语言（输出契约见 `9-宏语言完整语法规范.md`）。

---

## 2. 现有转译模块（复用关系，不重造）

CLI **不重造**转译逻辑。它复用以下已有模块：

| 模块 | 文件 | 职责 | CLI 复用方式 |
|---|---|---|---|
| 规则引擎 | `js/translation-agent.js` | `storyToStoryboard` / `storyboardToMacro` / `validateMacro` | 直接 import |
| 电影分析 | `js/cinematic-analyzer.js` | `CinematicAnalyzer.analyzeStory`（情感/走位/编排） | 直接 import |
| 转译主引擎 | `js/translation-engine.js` | `TranslationEngine`（LLM 转译主链） | 通过 server 或直接 import |
| 输出校验 | `js/output-validator.js` | `validateAndFix`（15 个校验函数） | 直接 import |
| 动态提示词 | `js/dynamic-prompt-engine.js` | `buildSystemPrompt` | 通过 server |
| HTTP 服务 | `server.mjs` | `/api/convert`（LLM + 规则降级） | 可选：CLI 调 HTTP，或 CLI 内置引擎 |

**两条 CLI 实现路线**（本文件不裁决，留待实现阶段选）：

| 路线 | 优点 | 缺点 |
|---|---|---|
| A. CLI 直接 import 规则引擎 | 零外部依赖，确定性 | 无 LLM 智能转译 |
| B. CLI 调 server `/api/convert` | 复用 LLM + 降级 | 依赖 5010 服务在线 |

---

## 3. ★ 两套宏语言契约的分叉（**第184轮已裁决 · 非待决**）

> ▶ **第220轮核对**：本节原写「**头号待决事项** …… 必须先裁决」，但 `js/prompt-kb/macro-schema.json:4` 的
> `_fileStatus` 实测为 **「已废弃（第184轮·方向E 裁决）」**。⇒ **该问题早已裁决完毕，不再是待决项。**
> 下文表格保留作**分叉对照**（第184轮之前的状态）。

两套宏语言契约的字段对照：

| 维度 | 文本宏语言 | JSON 宏 Schema |
|---|---|---|
| 文件 | `js/macro-system.js` | `js/prompt-kb/macro-schema.json` |
| 状态 | **生产主链**，引擎唯一识别 | **已废弃**（`_fileStatus: "已废弃（第184轮·方向E 裁决）"`） |
| 动作 type 数 | **31**（`ACTION_EVENT_MAP`） | **24**（enum） |
| intensity 范围 | 0-2 | 0-1.5（硬上限） |
| speed 档位 | 自由小数 | 7 档枚举 |
| 字段名 | `dur`/`path`/`pos`/`face`/… | `duration`/`intensity`/`speed`/…（JSON 结构） |

**裁决原则（必须遵守）**：

> 宏语言契约以**文本宏语言**为准。它是引擎唯一识别的格式。
> JSON Schema 是**未完成的前瞻定义**，其字段与生产不一致。
> CLI 的输出契约 = 文本宏语言。CLI 不产出 JSON Schema 格式。

**后续动作**（实现阶段）：
- 要么废弃 `macro-schema.json`，要么把它同步到与文本宏语言一致。
- 在同步前，CLI 只认文本宏语言。

---

## 4. CLI 命令结构

CLI 命令全集（第184轮落地实现，7 个命令）。每个命令对应链路的一个环节。

| 命令 | 输入 | 输出 | 复用模块 |
|---|---|---|---|
| `cli convert <story>` | 自然语言故事 | 宏语言 | 规则引擎：`storyToStoryboard` + `storyboardToMacro` |
| `cli analyze <story>` | 自然语言故事 | 宏语言（电影级） | `CinematicAnalyzer.analyzeStory` + `analysisToMacro` |
| `cli llm <story>` | 自然语言故事 | 宏语言（LLM+降级） | `server.mjs /api/convert`（LLM 优先，失败自动回退 analyze） |
| `cli macro <storyboard>` | 分镜 | 宏语言 | `storyboardToMacro` |
| `cli validate <macro>` | 宏语言 | 校验报告 | `lintMacro`（硬判据）+ `validateMacro`（hint） |
| `cli lint <macro>` | 宏语言 | 错误列表 | `lintMacro` |
| `cli fields` | — | 合法字段全集 | `node-registry.js` |

> ★ 与早期草案的差异：草案里的 `cli storyboard`（故事→分镜）已并入 `convert`；`cli play`（播放）不在本 CLI 范围（播放是 cut-player 前端职责，CLI 只负责「产出可播放的宏语言」）。

### 4.1 命令参数契约

每个命令的输入输出都遵循已定契约：

- 输入分镜 → `10-分镜格式契约.md`。
- 输出宏语言 → `9-宏语言完整语法规范.md`。

### 4.2 错误处理契约

CLI 必须区分三类结果：

| 结果 | 含义 | 退出码 |
|---|---|---|
| 成功 | 产出合法宏语言 | 0 |
| 降级 | LLM 不可用，用规则引擎产出 | 0（带 degraded 标记） |
| 失败 | 输入非法，无法转译 | 非 0（带错误原因） |

错误处理对齐 `server.mjs` `/api/convert` 的 `mode` 字段（`fallback` / `deterministic` / `llm`）。

---

## 5. 字段契约的权威源

CLI 实现时，所有字段以以下权威源为准：

| 事项 | 权威源 |
|---|---|
| 宏语言语法 | `9-宏语言完整语法规范.md` |
| 字段五段通路 | `现行-规格书/12-字段五段通路总表-第183轮.md` |
| 枚举全集 | `现行-规格书/1-CLI字段契约台账-第162轮.md` §5 |
| 白名单/拒绝表 | `js/cam-param-guard.js` |

---

## 6. 事实源

| 事实 | 来源 |
|---|---|
| 规则引擎导出 | `js/translation-agent.js`（storyToStoryboard/storyboardToMacro/validateMacro） |
| 电影分析 | `js/cinematic-analyzer.js:497-694`（CinematicAnalyzer） |
| 转译主引擎 | `js/translation-engine.js:587`（`class TranslationEngine`） |
| 输出校验 | `js/output-validator.js:1197`（validateAndFix） |
| HTTP 转换 | `server.mjs:835-890`（handleConvert /api/convert） |
| JSON Schema 分叉 | `js/prompt-kb/macro-schema.json`（_fileStatus 准孤岛） |

---

## 7. 下一步（实现阶段，不在本文件）

1. 裁决 JSON Schema 分叉（废弃或同步）。
2. 选 CLI 实现路线（A 直接 import / B 调 HTTP）。
3. 定 CLI 运行时（Node .mjs，复用 ES module）。
4. 写 CLI 手册（下一份文档 `11-CLI命令手册.md`）。
