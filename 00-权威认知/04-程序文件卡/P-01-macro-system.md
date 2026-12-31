# P-01 · `js/macro-system.js` — 宏语言解析 / 序列化 / 编译

> **程序文件**：`盒子剪辑台/js/macro-system.js`（2061 行）
> **本卡不是实现的文档版**。卡只回答：它们在哪儿、凭什么在这儿、动它会震到谁。算法细节回代码看。

## 1. 因何而存在

宏语言是**唯一跨端交换格式**（浏览器编辑 ↔ 存盘文本 ↔ CLI ↔ 12 条算法）。这个文件就是它的**双向编解码器 + 编译器**：

- 文本 → 对象：编辑器和算法产出都靠它读
- 对象 → 文本：存盘、导出、算法输出都靠它写
- 对象 → 事件：播放前的最后一步编译（`macroToTimeline`）

**没有它，宏语言只是字符串；有了它，宏语言才等于"代码"。**

## 2. 对外契约（导出）

| 导出 | 位置 | 输入 → 输出 |
|---|---|---|
| `parseMacroLanguage(text)` | `L:54` | 宏文本 → `{scene, camera[], characters[], subtitles[], dependencies[], effects[], duration}` |
| `macroToLanguage(macro)` | `L:572` | 上述对象 → 宏文本（**唯一序列化器**） |
| `macroToTimeline(macro)` | `L:1432` | 上述对象 → `events[]`（交给 `cinematic.js` 执行） |
| `encodeRigParams` / `decodeRigParams` | `L:210` / `L:232` | rigParams 的 JSON 编解码 |
| `MACRO_LIBRARY` / `FIGHT_25/30/35` | `L:773` / `L:1074+` | 预置宏样例 |

**内部解析器（矩阵"载体能写"判据的来源）**：

| 解析器 | 位置 | 接受键数 |
|---|---|---|
| `parseCameraLine` | `L:263` | **34**（含 `trajectory=` / `easing=` / `moves=`） |
| `parseActionLine` | `L:403` | **18**（含 `joints` / `blend2d` / `hand_left/right`） |
| `parseSubtitleLine` | `L:544` | 时间 + 说话人 + 文本 + dur |
| `parseDependencyLine` / `parseEffectLine` | `L:492` / `L:512` | 依赖边 / 特效 |

## 3. 谁依赖它

`cut-player.js:22`（导入导出）、`translation-engine.js`（引擎产出宏）、`translation-agent.js:9`（3→2 显示）、`lib/cli-core.mjs`（lint 与 CLI 转换）。

## 4. 改它会波及什么（对应矩阵）

- **全部 `cam` / `act` 行**的「载体能写」判定（`o` 档的判据就是这张表的解析键）。
- `CLI手册/12-宏语言语法.md`——语法变了必须同步。
- 对照表的「宏拼写」列（`SPELL` 表）在 `判据/Q237-matrix` 里，改键名必须同步改它。

## 5. 已知缺陷（挂到矩阵）

| 缺陷 | 证据 | 矩阵影响 |
|---|---|---|
| **`fade_in/out` 是自动注入事件，非幽灵节点** | `macroToTimeline:1461/2015` `events.push({type:'fade_in'/'fade_out'})`；执行分支 `cinematic.js:2327/2336`；`importMacroLanguage` 对 fade 零处理（不产 node） | 【第253轮纠错】第236轮 S4「幽灵节点」判定**作废**——编译层有产出、执行层有分支，不是 G 格 |
| **`move` 不校验 `to/lookAt`** | `L:1453-1466` 原样透传 | 算法产 `move` 无 `to` ⇒ 执行层 TypeError（第236轮 S1） |
| **`trajectory=` 无执行消费者** | 全文件仅 `L:397` 解析、`L:638` 序列化 | `trajectory` 行恒为 `L`/`G`，永不 `E` |
| **`rigParams` 只对 `type='rig'` 序列化** | `L:632` | 挂载镜头幅度导出即丢 |
| `intensity=1` 省略不写 | `L:709`（`!==1` 才写） | **不是缺陷**：默认值约定 |

## 6. 同步契约

> **改本文件必须同时改**：① `判据/Q237-matrix` 的 `SPELL`/`FIELDS` 表 ② 对照表（重跑）③ `CLI手册/12-宏语言语法.md` ④ `CLI手册/13-分镜格式契约.md`（若涉及分镜解析）⑤ 本卡 §2/§5。
> 验证：`Q232-verify-ir-loss.mjs` + `Q233-verify-storyboard-ir.mjs` + 守卫 G1~G6。
