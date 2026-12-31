# CLI 命令手册（第184轮 · 正式交付物）

> ## ⛔ 已归档（2026-10-27）
>
> **本文件是历史记录，不描述现行系统。不要按本文执行。**
>
> - 归档原因：被覆盖。命令清单已由现行分册覆盖。
> - 现行依据：`CLI手册/02-命令参考.md`
> - 原文：一字未改，仅在标题下加本块。归档前的完整副本在仓库外 `D:/workbuddy/_方块世界-过程归集/05-备份/20261027-程序与手册收口/02-CLI手册-旧/`。
> - 回到索引：`封装相关事项/过期/00-归档索引.md` 的 05 档

> ★★★ 本文件是「自然语言分镜 → CLI 命令行 → 播放系统」链路的 **CLI 正式手册**。
> ★ 读者是 CLI 开发者与外部 API 设计者。他们不在项目现场，缺乏上下文。
> ★ 本手册遵守 ASD-STE100（Simplified Technical English）。
> ★ 本手册是契约文档，不包含实现代码。实现另立项。

---

## 0. 本手册的目的

本手册回答一个问题：**CLI 工具应该如何工作。**

它定义：
- 命令全集。
- 每个命令的输入契约与输出契约。
- 命令与现有转译模块的复用关系。
- 错误处理规则。

---

## 1. 依赖的契约文档

本手册依赖三份契约文档。读者必须先读这三份。

| 顺序 | 文档 | 内容 |
|---|---|---|
| 1 | `9-宏语言完整语法规范.md` | 宏语言语法。CLI 的输出格式。 |
| 2 | `10-分镜格式契约.md` | 分镜格式。CLI 的输入格式。 |
| 3 | `11-CLI工作流架构.md` | CLI 架构。命令结构 + 复用关系。 |

---

## 2. 术语定义

| 术语 | 定义 |
|---|---|
| 自然语言分镜 | 人类书写的分镜文本。宽松形态或结构化形态。 |
| 宏语言 | 引擎唯一识别的文本格式。CLI 的输出。 |
| 转译 | 把分镜转成宏语言的过程。 |
| 规则引擎 | `js/translation-agent.js`。确定性转译，不依赖 LLM。 |
| LLM 转译 | 通过大模型转译。失败时降级到规则引擎。 |

---

## 3. 命令全集

CLI 有 10 个命令：`convert`/`analyze`/`llm`/`macro`/`validate`/`lint`/`fields` 七个生成与校验命令（§3.1-3.7），加 `doc`（§3.8）、`doc serve`（§3.9）、`doc patch`（§3.10）三个读写命令。**覆盖度判据**：每个命令对应链路的一个环节 —— 分母 8 个顶层命令 × 链路环节数，实测各命令覆盖情况见 §3 各节。★ 不得用「都有实现」代替覆盖度。

> ★ 第13轮补记：原文写「9 个命令」并列到 §3.8。`doc patch` 已实现并受 48 条断言守着，但本手册没有它的章节。本章 §3.10 是补写。补写前的状态见 `封装相关事项/06-追溯核对-第13轮.md`。

> ★ 入口：`cli.mjs`（薄入口，参数解析 + I/O）+ `lib/cli-core.mjs`（纯逻辑，可 import 测试）+ `lib/cli-doc.mjs`（`doc` 的 node 级读写内核，同样纯函数可 import）。
> ★ 三档转译能力：`convert`（规则引擎）→ `analyze`（电影级，本地确定性）→ `llm`（LLM 主链，经 `/api/convert`）。
> ★ `doc` 与前面 7 个命令**不属同一层**：前 7 个是「故事 → 宏文本」的**生成/校验**命令，`doc` 是「宏文本 ⇄ node 字段」的**直接读写**命令。它绕过翻译层，见 §12。

### 3.1 `convert` — 故事转宏语言（规则引擎）

```
cli convert <故事文件|-> [-o 输出]
```

| 项 | 内容 |
|---|---|
| 输入 | 自然语言故事 |
| 输出 | 宏语言 |
| 复用 | `storyToStoryboard` + `storyboardToMacro`（`js/translation-agent.js`，规则引擎） |
| 退出码 | 0 成功；1 lint 未通过；2 输入为空 |

### 3.2 `analyze` — 电影级转译（本地确定性）

```
cli analyze <故事文件|-> [-o 输出]
```

| 项 | 内容 |
|---|---|
| 输入 | 自然语言故事 |
| 输出 | 宏语言（含情感弧线驱动的 intensity/blend、动作错峰、反应错位、镜头计划） |
| 复用 | `CinematicAnalyzer.analyzeStory` + `analysisToMacro`（`js/cinematic-analyzer.js`） |
| 退出码 | 0 成功；1 lint 未通过；2 输入为空 |

### 3.3 `llm` — LLM 主链转译（经 HTTP）

```
cli llm <故事文件|-> [-o 输出] [--server <url>]
```

| 项 | 内容 |
|---|---|
| 输入 | 自然语言故事 |
| 输出 | 宏语言（LLM 优先，无 Key/失败自动降级到规则引擎） |
| 复用 | `server.mjs` `/api/convert`（`runLLMChain` + `runFallback` 降级） |
| 依赖 | 需 `server.mjs` 在线（默认 `http://localhost:5010`） |
| 退出码 | 0 成功；1 lint 未通过或服务不可达；2 输入为空 |

### 3.4 `macro` — 分镜转宏语言

```
cli macro <分镜文件|-> [-o 输出]
```

| 项 | 内容 |
|---|---|
| 输入 | 分镜（宽松或结构化形态） |
| 输出 | 宏语言 |
| 复用 | `storyboardToMacro`（规则） |
| 退出码 | 0 成功；1 lint 未通过；2 输入为空 |

### 3.5 `validate` — 校验宏语言

```
cli validate <宏语言文件|->
```

| 项 | 内容 |
|---|---|
| 输入 | 宏语言 |
| 输出 | 校验报告（lint 硬判据 + agent 附加提示） |
| 复用 | `lintMacro`（引擎视角，硬判据）+ `validateMacro`（转译层，降级为 hint） |
| 退出码 | 0 合法；1 非法 |

> ★ 判据分层：`lint`（引擎/node-registry 视角）是**硬判据**；`validateMacro`（translation-agent）是**附加提示**——因为它比引擎窄（硬性要求 `[人物B]`，而引擎支持单人物）。

### 3.6 `lint` — 语法 lint

```
cli lint <宏语言文件|->
```

| 项 | 内容 |
|---|---|
| 输入 | 宏语言 |
| 输出 | 无输出 = 通过；有输出 = 错误列表 |
| 复用 | `lintMacro`（`lib/cli-core.mjs`）：动作 type / path / 镜头 type / rig 四类检查 |
| 退出码 | 0 通过；1 有错误 |

### 3.7 `fields` — 列出合法字段值全集

```
cli fields
```

| 项 | 内容 |
|---|---|
| 输出 | 31 动作 / 8 镜头 / 20 rig / 15 景别 / 5 焦段 / 8 器械 / 6 关系 |
| 复用 | `js/node-registry.js`（单一真值） |
| 退出码 | 0 成功 |

### 3.8 `doc` — 直接读写宏文本里的 node 字段

```
cli doc ls    [宏文件|-] [节点地址]     列出可寻址节点
cli doc get   <宏文件|-> <地址>         读一个字段
cli doc set   <宏文件|-> <地址> <值>    写一个字段（行级原地改）
cli doc unset <宏文件|-> <地址>         删一个字段（回到缺省，不删行）
cli doc check [宏文件|-]                只读校验
```

| 项 | 内容 |
|---|---|
| 输入 | 宏文本（文件或 stdin） |
| 输出 | `ls`/`get`/`check` 走 stdout；`set`/`unset` 默认**原地写回**原文件（语义同 `sed -i`），`-o` 另存，`--dry-run` 只报不改 |
| 复用 | `lib/cli-doc.mjs`（读写内核）+ `lib/macro-params.mjs`（参数/别名清单，从源码机械派生）+ `docs/cli-contract.json`（机读契约）+ `js/cam-param-guard.js`（字段护栏） |
| 依赖 | 无。不需要 5010 在线、不需要浏览器、不需要 Python |
| 退出码 | 0 成功（含「本来就是这个值」「本来就没这个字段」）；1 被护栏拒绝 / 找不到节点 / 命中多个节点；2 参数或地址语法错误 |

**为什么需要它与前 7 个命令并列。** 前 7 个命令都止步于「产出一份合法宏文本」。但播放器真正消费的是**节点模型**：用户与 Agent 要改的是「第 4 个镜头的焦段」「角色 A 第 3 个动作的强度」。若只能用生成命令，改一个字段就得重跑整条翻译链，链上任何一层抖动都会连带改掉无关字段。`doc` 直接作用于宏文本里的目标字段，是**唯一能精确到单个 node 字段的写入口**。

**为什么建在宏文本层、而不建在内存 node 对象上。** 三条实测结论：

1. `js/cut-player.js` **没有** `toJSON` / `saveProject` / `loadProject`。node 图只存在于运行时内存，**宏文本是唯一序列化格式**。在 node 对象上做 CLI，写完无处落地。
2. `cut-player` 依赖 DOM。CLI 与判据必须能离线跑。
3. 宏文本层往返逐值无损（pose 序列 3 行 → 3 行、关节值全等）。

**为什么必须「行级原地编辑」而不是「解析 → 改 → 重新序列化」。** 实测 `macroToLanguage(parseMacroLanguage(text))` **会丢掉文本里全部 `//` 注释**。整文重写等于一次静默数据丢失。因此 `set`/`unset` 只改目标行的目标 `key=value`，其余字节（注释、空行、参数顺序、**每行自己的行尾 CRLF/LF**）一律原样保留。

**`unset` 为什么不删行。** 删掉一条镜头行会让其后所有 `cam#<i>` 地址整体前移，调用方手里的地址会静默指向另一个节点。删行属结构性编辑，需走带 id 重映射的专门命令。因此某行唯一参数被删空时，保留该空行并明确告知。

### 3.9 `doc serve` — 会话式接口（JSON-lines over stdio）

```
cli doc serve
```

| 项 | 内容 |
|---|---|
| 传输 | 标准输入输出。一行一个 JSON 对象。零端口 |
| 方法 | `ping` `doc.open` `doc.status` `doc.ls` `doc.get` `doc.set` `doc.unset` `doc.check` `doc.diff` `doc.save` `doc.revert` `doc.close` |
| 内存态 | `doc.set`/`doc.unset` 只改内存。`doc.save` 是唯一落盘操作（原子写：临时文件 → 回读校验 → 重命名） |
| 幂等 | 全部方法幂等。同值 `set` 返回 `changed:false`。`unset` 合法缺失字段返回 `changed:false` |
| 坏输入 | 坏 JSON 返回 `BAD_JSON` 不断会话。连续 100 行退出 |
| 错误码 | `BAD_JSON` `NO_METHOD` `UNKNOWN_METHOD` `NOT_OPEN` `ALREADY_OPEN` `FILE_NOT_FOUND` `BAD_ADDR` `NO_NODE` `AMBIGUOUS` `REJECTED` `LINE_TOO_LONG` `SAVE_FAILED` |
| 限制 | 单行请求 1 MiB，响应 8 MiB |
| 复用 | `lib/cli-serve.mjs`（状态机）+ `lib/cli-doc.mjs`（地址解析、五层判定） |
| 判据 | `判据/P-cli-serve.mjs`（37 断言） |

**为什么需要会话模式。** 一次性命令（§3.8）改 10 个字段要读 10 次全文。会话模式只读 1 次，后续操作在内存中完成。会话结束前不落盘，调用方可以反复调整或整体放弃。

**请求格式：** `{"id":1,"method":"doc.set","params":{"addr":"cam#0.azimuth","value":"60"}}`
**成功响应：** `{"id":1,"ok":true,"result":{"changed":true,"field":"az","line":7}}`
**失败响应：** `{"id":1,"ok":false,"error":{"code":"REJECTED","message":"..."}}`

### 3.10 `doc patch` — 一次提交多处字段修改

```
cli doc patch <宏文件> <patch文件>
cli doc patch <宏文件> <patch文件> --dry-run
cli doc patch <宏文件> <patch文件> -o <另存文件>
```

| 项 | 内容 |
|---|---|
| 输入 | 一份宏文本 + 一个 JSON 文件 |
| 输出 | 三阶段报告走 stderr。成功时逐项报告落行与新旧值 |
| 写盘 | 默认原地写回。`--dry-run` 只检查不写盘。`-o` 另存 |
| 复用 | `lib/cli-patch.mjs`（三阶段）+ `lib/cli-doc.mjs`（地址解析、五层判定、行级替换） |
| 依赖 | 无。不需要 5010 在线、不需要浏览器、不需要 Python |
| 退出码 | 0 成功；1 任一项失败或阶段三失败（全文不变）；2 参数或 patch 文件格式错误 |
| 判据 | `判据/P-cli-patch.mjs`（48 断言） |

**patch 文件格式。**

```json
{
  "edits": [
    { "addr": "cam#0.azimuth", "value": "60" },
    { "addr": "cam#0.distance", "value": "3" },
    { "addr": "A#0", "unset": "speed" }
  ]
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `edits` | 是 | 修改列表。至少 1 项 |
| `edits[].addr` | 是 | 地址。语法与 `doc set` 相同 |
| `edits[].value` | 与 `unset` 二选一 | 新值。**必须是字符串** |
| `edits[].unset` | 与 `value` 二选一 | 要删除的字段名。`addr` 可只写到节点 |
| `edits[].note` | 否 | 注释。不参与处理 |

`value` 一律写字符串。理由：地址已确定字段，值的解释由字段类型决定。字符串避免 JSON 数字与字符串的歧义。

**三阶段。**

| 阶段 | 做什么 | 失败后果 |
|---|---|---|
| 一 预检 | 逐项查地址语法、节点存在、地址不歧义、五层判定、值格式、地址不重复 | 不修改文件。返回失败项的下标与错误码 |
| 二 应用 | 在内存中按 `edits` 顺序改。同一行的多个修改合并为一次行替换 | 不写盘 |
| 三 验证 | 用真解析器 `parseMacroLanguage` 解析结果全文，并逐项核对字段值等于提交值 | 放弃全部修改。返回 `VERIFY_FAILED` |

**阶段三必须使用真解析器。** 自写的简化检查抓不到「组合后破坏结构」的情况。例如同时删除一条镜头的全部参数，可能使该行只剩时间前缀。

**错误码。**

| 码 | 触发条件 |
|---|---|
| `BAD_INPUT` | `edits` 为空、缺 `addr`、`value` 与 `unset` 同时给或都不给 |
| `BAD_ADDR` | 地址语法错误 |
| `NO_NODE` | 地址找不到节点 |
| `AMBIGUOUS` | 一个地址命中多个节点 |
| `REJECTED` | 字段被五层判定拒绝（身份字段、内存态字段、契约禁令） |
| `BAD_VALUE` | 值格式不合法 |
| `DUPLICATE_ADDR` | 同一地址在 `edits` 中出现两次 |
| `VERIFY_FAILED` | 阶段三失败 |

**为什么不做相对变更。** `+1`、`-0.5`、`*=2` 不幂等。同一份 patch 应用两次，值会变两次。需要相对变更时，调用方先用 `doc get` 读当前值，算出目标值，再提交绝对赋值。

**为什么失败时全文回滚。** patch 的用途是表达一组相关修改。一组相关修改只生效一半，通常不是调用方要的结果。需要部分成功时，拆成多次 patch。

**为什么要有它，而不是连发多次 `doc set`。** 三次 `doc set` 会让文件经过两个中间态。把一条镜头从「中景正面」改成「特写侧面」要改三个字段。中间态分别是「侧向的中景」与「侧向的近景」。两者都不是调用方要的。若第二次失败，文件停在第一个中间态。

**与 §3.9 会话模式的分工。**

| 维度 | `doc patch` | `doc serve` + 多次 `doc.set` |
|---|---|---|
| 适用 | 一次性批量修改 | 多轮交互式修改 |
| 回滚 | 全部或全无 | 调用方自行决定 |
| 保持连接 | 否 | 是 |

---

## 4. 输入契约（分镜格式）

CLI 接受两种分镜形态。详见 `10-分镜格式契约.md`。

### 4.1 宽松形态（自然语言）

```
镜头1 (0-5s)：远景·俯视 | 草原黄昏薄雾，英雄从地平线走来 → 缓慢推近
镜头2 (5-8s)：中景·平视 | 村民听到脚步，环顾四周 → 固定机位
```

### 4.2 结构化形态（机器可解析）

```
[场景]
type=plains time=dusk

[人物A]
skin=hero pos=-8,15,0
0.5: walk path=-8,15,0;-1,15,0 speed=2
```

---

## 5. 输出契约（宏语言）

CLI 输出宏语言。语法见 `9-宏语言完整语法规范.md`。

关键规则：
- 6 个区块（场景/镜头/人物/字幕/依赖/特效）。★ 第218轮修正：原写「7 个」，实为 6（`js/macro-system.js` 解析键数）。
- 31 个动作 type + 8 个镜头 type。
- 稀疏输出：只输出有值的字段。
- 往返无损：导出→导入逐位相同。

---

## 6. 转译的字段映射规则

CLI 把分镜转成宏语言时，必须遵守以下映射。

### 6.1 景别映射

| 分镜景别 | 宏语言 `shot=` |
|---|---|
| 远景 | `wide` 或 `extreme_wide` |
| 中景 | `medium` |
| 近景 | `medium_close` |
| 特写 | `closeup` |
| 过肩 | `ots` |

### 6.2 运镜映射

| 分镜运镜 | 宏语言镜头 type |
|---|---|
| 固定机位 | `shot`（相对主体） |
| 推近 | `move` 或 `rig`（dolly_in） |
| 拉远 | `move` 或 `rig`（dolly_out） |
| 环绕 N° | `orbit`（绝对坐标） |

### 6.3 角度映射

| 分镜角度 | 宏语言 `view=` |
|---|---|
| 平视 | `level` |
| 俯视 | `high`（机位**高于**主体） |
| 仰视 | `low`（机位**低于**主体） |

> ★ 第218轮修正：原表把俯视/仰视对 `low`/`high` **写反**，与代码矛盾，已按代码校正。
> **判据（不靠行号，靠函数名，防漂移）**：`js/cinematic-grammar.js` 的 `resolveViewHeightBias`——
> `low`→`-3.0`（机位下移=仰视）、`high`→`+4.0`（机位上移=俯视）、`level`→`0`（平视）。

---

## 7. 字段写入的护栏

CLI 写宏语言字段时，必须遵守护栏契约。

| 规则 | 来源 |
|---|---|
| 白名单 48 字段可写 | `js/cam-param-guard.js` `CAM_NODE_FIELD_WHITELIST` |
| 拒绝表 10 字段禁止写 | `js/cam-param-guard.js` `REJECTED_KEYS` |
| 枚举非法值静默兜底 | `现行-规格书/1-CLI字段契约台账-第162轮.md` §5 |

CLI 写字段前，必须用 `checkCamParamKey(key)` 校验字段名。

> ★ 上表是**运行时 node 写路径**（`setCameraParam`）的护栏。`doc` 命令走的是宏文本写路径，另有一套五层判定，两者不能混用 —— 详见 §12.3。混用的后果是实测过的：把运行时白名单当成「宏层能不能写」，会把 `speed` 判成「写了不生效」，而 `macroToTimeline` 明确消费它。

---

## 8. 错误处理规则

CLI 必须区分三类结果。

| 结果 | 含义 | 退出码 | 输出 |
|---|---|---|---|
| 成功 | 产出合法宏语言 | 0 | 宏语言文本 |
| 降级 | LLM 不可用，用规则引擎 | 0 | 宏语言 + `degraded` 标记 |
| 失败 | 输入非法 | 非 0 | 错误原因 |

对齐 `server.mjs` `/api/convert` 的 `mode` 字段：
- `llm` — LLM 转译成功。
- `fallback` — LLM 失败，规则引擎兜底。
- `deterministic` — 纯规则引擎。

---

## 9. 头号待决事项（实现前必须裁决）

见 `11-CLI工作流架构.md` §3。摘要：

> 存在两套宏语言契约。文本宏语言（生产，31 动作）与 JSON Schema（前瞻，24 动作）字段不一致。
> CLI 的输出契约 = 文本宏语言。实现前必须裁决 JSON Schema 的去留。

---

## 10. 实现边界（本手册不覆盖）

本手册不覆盖以下内容。它们属于实现阶段：

| 事项 | 状态 |
|---|---|
| CLI 运行时选型（Node .mjs / 其他） | 待实现 |
| CLI 实现路线（直接 import / 调 HTTP） | 待实现 |
| JSON Schema 分叉裁决 | 待裁决 |
| 转译算法的具体实现 | 已存在（translation-agent / engine） |

---

## 11. 事实源

| 事实 | 来源 |
|---|---|
| 宏语言语法 | `9-宏语言完整语法规范.md` + `js/macro-system.js` |
| 分镜格式 | `10-分镜格式契约.md` + `js/translation-agent.js` |
| CLI 架构 | `11-CLI工作流架构.md` |
| 转译模块 | `js/translation-agent.js` / `js/translation-engine.js` / `js/cinematic-analyzer.js` / `js/output-validator.js` |
| HTTP 转换 | `server.mjs` `/api/convert` |
| 护栏 | `js/cam-param-guard.js` |

---

## 12. 附录：`doc` 的地址空间与分层判定

### 12.1 地址空间（穷举：7 类可寻址节点 / 11 种写法）

宏文本里能被寻址到的东西只有七类。每类下面若干种定位写法，写法不是新类型，只是三类定位器（`#索引` / `@时间` / `[稳定id]`）在不同节点上的展开。

| # | 写法 | 节点 | 字段集 |
|---|---|---|---|
| 1 | `scene.<field>` | 场景单例 | `type` `weather` `time` `fog` `particles` `duration` `rate` |
| 2 | `cam#<i>.<field>` | 第 i 条镜头（0 基文本顺序） | 见 `parserParams.parseCameraLine` |
| 3 | `cam@<t>.<field>` | `time=t` 的镜头 | 同上 |
| 4 | `cam[<nid>].<field>` | 带 `nid=<id>` 的镜头 | 同上 |
| 5 | `<char>#<i>.<field>` | 角色 `<char>` 的第 i 个动作 | 见 `parserParams.parseActionLine` |
| 6 | `<char>@<t>.<field>` | 角色在 `t` 的动作 | 同上 |
| 7 | `<char>[<nid>].<field>` | 角色带 `nid` 的动作 | 同上 |
| 8 | `sub#<i>.<field>` | 第 i 条字幕 | `dur` |
| 9 | `dep#<i>.<field>` | 第 i 条依赖 | `from` `to` `on` `delay` |
| 10 | `fx#<i>.<field>` | 第 i 条特效 | `id` `pos` `dur` `count` |
| 11 | `<char>.<field>` | 角色属性行（无时间前缀那行） | `skin` `pos` `visible` |

`<char>` = 人物段标签字母（`[人物A]` → `A`）。

**选写法的一条硬规则：** `#<i>` 会因插入/删除而漂移；`[<nid>]` 不会。Agent 跨多轮操作必须用 `nid` 寻址，否则第三轮改的可能是另一个节点。`@<t>` 在时间重复时会报歧义而非猜。

### 12.2 字段名的双名制

宏语言里作者写短名（`az=45`），node 对象与护栏白名单用长名（`azimuth`）。同一个字段两个名字。`doc` 的 `get`/`set`/`unset` **两种写法都接受**，落笔一律用短名（写长名解析器不认）。

| 短名 | 长名 | 短名 | 长名 |
|---|---|---|---|
| `az` | `azimuth` | `shot` | `shotType` |
| `dist` | `distance` | `angle` | `startAngle` |
| `elev` | `elevation` | `dur` | `duration` |
| `az_end` | `azimuthEnd` | `pos` | `position` |
| `dist_end` | `distanceEnd` | `face` | `facing` |
| `elev_end` | `elevationEnd` | `nid` | `nodeId` |
| `face_start` | `startFacing` | `seq` | `seqGroup` |
| `face_end` | `endFacing` | `moves` | `isMovement` |
| `hand_left` | `handProps.left` | `hand_right` | `handProps.right` |

**别名按段生效，两张表不参与：**

- `scene.duration`（尾帧总时长）**不得**被当成动作的 `dur`。套了别名会把 `scene.duration=` 改写成 `scene.dur=`，解析器不认 —— 那是造错，不是纠正。
- 依赖段的 `from=A@6` / `to=B@6.5` 是复合值，node 侧叫 `fromChar`/`fromTime`，不存在一对一改写。
- 两级路径（`handProps`）不可单值寻址。直接写 `handProps` 会被拒，并提示改用 `hand_left` / `hand_right`。

### 12.3 五层判定（层次不能混）

`doc set` 判一个字段能不能写，按下面五层依次过。**每层回答的是不同的问题**，把任意两层揉在一起都会得出反向结论。

| 层 | 判什么 | 结论 | 为什么不能省 |
|---|---|---|---|
| ① 原型污染键 | `__proto__` / `constructor` / `prototype` | 硬拒 | 不是「认不认识」，是危险：写入会改掉对象原型链且不报错 |
| ② 身份键 / 派生键 | `nid` / `seq` / `moves` | 硬拒 | 它们在文件里合法存在，但不许被裸改：`nid` 与 `seq` 在导入期就是节点稳定 id，改了让 `attachTo`/`copyOf` 引用悬空；`moves` 由 type 重算覆盖。★ 「不可写」≠「不认识」，`check` 不报它们 |
| ③ 段专属允许集 | 场景/角色属性/依赖/字幕/特效各自的字段集 | 硬拒超出者 | 场景没有 `az` 这个字段，不是拼错也不是护栏问题 |
| ③' 契约禁令 | `docs/cli-contract.json` 的 `identityFields[].cliWritable === false` | 硬拒 | 可写性是**契约已裁决的事实**（如 `copyOf`，N-04：换来源必须走 removeCopy + createCopy）。守卫自己再判一遍就会分叉 |
| ④ 解析器认不认 | `parserParams`（从 `macro-system.js` 机械派生） | 硬拒 + 最近字段建议 | **宏文本可写性**的硬门槛。不认的键会被解析器静默丢弃——这是宏文件里最常见的静默失效 |
| ⑤ 运行时 node 白名单 | `CAM_NODE_FIELD_WHITELIST` | **只警告** | 这层管的是 `setCameraParam` 运行时写路径，不是「宏层写了会不会被 `macroToTimeline` 消费」。两条路径不同，故只能说「不在该白名单内」，不能断言「不生效」 |

### 12.4 守住上面这些的判据

| 判据 | 守什么 |
|---|---|
| `判据/P-cli-contract-parity` | 静态契约：契约里的参数清单必须等于从源码派生的清单（双向）；排除项必须是数据且有理由；别名表自洽（短名必在解析器参数集里、长名必在白名单或显式例外表、正反表互逆、两级路径父名必登记） |
| `判据/P-cli-doc-io` | 动态行为：真写一遍，按**字节**判非目标行没被改（含行尾）、按**真解析器** `parseMacroLanguage` 判值落到了正确字段、原型污染未发生、`unset` 不删行且幂等 |

两条判据分工的理由：静态契约判据只能证明「表没撒谎」，动态行为判据才能证明「写下去的东西真被读到了」。反过来，动态判据只覆盖夹具里出现过的字段，覆盖不到表本身的错，必须靠静态判据。**缺任一条都会留下盲区。**

