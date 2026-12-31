# P-05 · `js/translation-agent.js` — A2 节点群 + 3→2 渲染 + 分镜解析

> **程序文件**：`盒子剪辑台/js/translation-agent.js`（3235 行）

## 1. 因何而存在

这是**最大的一处"多职责混合体"**：分镜解析、动作/镜头规划、宏合成、宏→分镜渲染、以及一批动作选择器类都在这里。

第227~230轮把其中 `storyboardToMacro` 从 **621 行拆到 148 行**、外提 13 个节点函数；但类（`ActionContext/ActionClassifier/ActionSelector/CoherenceChecker`）与解析/渲染仍在同一文件。

## 2. 对外契约（矩阵按这些入口取判据）

| 导出 | 位置 | 作用 |
|---|---|---|
| `storyToStoryboard(story)` | `L:1009` | 1→2 生成入口（内部 `_storyToStoryboardCinematic` `L:1051`） |
| **`parseShotLine(line)`** | `L:1468` | ★ 分镜行解析（**载体能写的判据来源**） |
| `parseSubtitleLine(line, shotTimes)` | `L:1512` | 分镜字幕行解析（与 `macro-system.js:544` **同名不同义**） |
| `resolveDescRole(desc, action)` | `L:1561` | 描述→角色归属 |
| `resolveShotCameraParams(seg)` | `L:1588` | 视角/距离/环绕轨迹 |
| `planSocialBeats(desc, startT)` | `L:1637` | 社交意图阶梯（原 182 行 if/else 外提） |
| `planEntranceBeats` / `planCombatBeats` | `L:1838` / `L:1897` | 入场 / 交战规划 |
| `runCoherencePipeline` | `L:1985` | 连贯性检查 + 自动修复 |
| `composeMacroText` / `postProcessTrackData` / `buildSceneLines` / `planCameraEvents` / `reportClassificationMismatch` | `L:2121` / `L:2179` / `L:2226` / `L:2261` / `L:2292` | 宏合成 / 后处理链 / 场景行 / 镜头事件 / 分类诊断 |
| **`storyboardToMacro(storyboard)`** | `L:2301` | ★ 2→3 主入口（结构化走 `_structuredStoryboardToMacro` `L:1271`） |
| **`macroToStoryboard(macroText)`** | `L:2899` | ★ 3→2 主入口 |
| `matchRigByText` / `RIG_EXECUTOR` | 从 `shot-lexicon.js` 再导出 | ★ **中文运镜词 → rig id 的映射表**（`拉镜→dolly_out`） |

## 3. 改它会波及什么（对应矩阵）

- `1→2 local`、`2→3 local`、`3→2 local`、`1→3 local`（经引擎）四列的产出。
- `../CLI手册/13-分镜格式契约.md`（分镜行语法就是 `parseShotLine` 的 4 种 fmt）。

## 4. 已知缺陷

| 缺陷 | 证据 | 说明 |
|---|---|---|
| `parseSubtitleLine` **同名不同义** | 本文件 `L:1512`（分镜字幕行）vs `macro-system.js:544`（宏字幕行） | 命名债；改名会误触守卫的 `parseStory` 子串判据 |
| `resolveDescRole` 字符类不含「走」 | `L:1561` 的 `[发做挥鞠点头说]` | `村民走过来` 回落 A（第228轮已立为已知局限断言） |
| **两套「分镜」格式** | 本文件吃 `镜头N (a-b s)：景别·视角 | 描述 → 轨迹`；api 侧 `renderStoryboard` 吃 `[场景]/[镜头] 0: cut` | 同一条 2 层，两侧互不认（第237轮发现） |
| `matchRigByText` **存在但只在 `_inferCinematicCamera` 用** | `L:2874` | 引擎 `L:426` 那条路径没用它 ⇒ 中文运镜词到不了 rig |

## 5. 同步契约

> **改本文件必须同时改**：① 对照表对应四列（重跑）② `../CLI手册/13-分镜格式契约.md`（若动 `parseShotLine`）③ `../CLI手册/12-宏语言语法.md`（若动 `composeMacroText`）④ `P-01 macro-system`（若动 3→2）⑤ `Q227/Q228/Q229` 三组基线（产物会变必须人工确认）⑥ 本卡 §2/§4。
> 验证：`Q227-a2-baseline.cjs` + `Q229-verify-a2-extract3.mjs` + `Q223-verify-macro2sb.mjs`。
