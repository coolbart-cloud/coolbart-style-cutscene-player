# P-07 · `lib/cli-core.mjs` + `docs/cli-contract.json` — CLI 门禁 + 机器契约

> **程序文件**：`盒子剪辑台/lib/cli-core.mjs`（295 行）｜`盒子剪辑台/docs/cli-contract.json`（10415 字节，机器生成）
> **生成器**：`盒子剪辑台/判据/r210-extract-contract`

## 1. 因何而存在

- `cli-core.mjs`：命令行侧的**转换与门禁**——`lintMacro` 判断一段宏"合不合法"，`storyboardToMacroText` 提供 CLI 版 2→3。
- `cli-contract.json`：**给 LLM 的契约摘要**（枚举 / 宏语言区块 / 镜头参数字典 / 分镜契约 / lint 规则），由 `buildContractBrief` 注入 system prompt。

一句话：**它是"外部写入"的守门员**（浏览器之外的人/程序往宏语言里写东西）。

## 2. 对外契约

| 导出 / 键 | 位置 | 作用 |
|---|---|---|
| `lintMacro(text)` | `cli-core.mjs:44` | 返回**错误数组**（空数组 = 通过） |
| `storyboardToMacroText(text)` | `:217` | CLI 版 2→3（复用 `translation-agent.storyboardToMacro`） |
| `convertToMacro` / `analyzeToMacro` / `llmToMacro` | `:109` / `:132` / `:166` | 三种宏生成路径 |
| `validateMacroText` | `:236` | 更严的校验（CLI 用） |
| `buildContractBrief(contract)` | `lib/contract-brief.mjs` | 把契约压成 prompt 片段（30 条断言守着） |
| `cli-contract.json` 顶层键 | — | `enums` / `macroGrammar` / `cameraParams31` / `storyboardContract` / `nodeLanguage` / `lintRules` / `sources` |

## 3. `lintMacro` 到底查什么（6 类，全是语法）

| # | 检查 | 位置 |
|---|---|---|
| 1 | 非空 | `:44` 起 |
| 2 | 能被 `parseMacroLanguage` 解析 | 同上 |
| 3 | 动作 `type` 在 `ACTION_TYPE_KEYS` 内 | 同上 |
| 4 | 移动动作必须有 `path`（且 ≥2 点，按 `;` 数点） | 同上 |
| 5 | 镜头 `type` 在 `CAMERA_TYPE_KEYS` 内 | 同上 |
| 6 | `rig` 在 `RIG_MOVES_20` 内 | 同上 |

## 4. 已知缺陷（最严重的一条）

| 缺陷 | 证据 | 说明 |
|---|---|---|
| **门禁不查可播性** | 第236轮实测：含 4 个必炸点的宏 → `lintMacro` 返回 **`[]`** | `move` 无 `to`、`cut` 无 `subject`、`cut` 带惰性 `rig`、`[镜头]` 里 `fade_in` —— 全部放行 |
| 契约曾有 69.4% 空转键 | 第221轮：`actionMeta` / `lexicons` 已删；`lintRules` 已接入 `buildContractBrief` | 33044 → 10415 字节 |
| 没有「字段 × 类型」矩阵 | 同 P-06 | 类型不匹配也放行 |

> **这条缺陷的可怕之处**：它让"12 条算法产出的宏全部通过门禁"变成一句没有信息量的话。
> 门禁绿 ≠ 能播；只有对照表里的 `E` 才是能播。

## 5. 同步契约

> **改本文件必须同时改**：① `docs/cli-contract.json` 重新生成（`r210-extract-contract.mjs`）② `../CLI手册/02-命令参考.md` ③ `../CLI手册/15-CLI架构与模块分工.md` ④ 对照表（若 lint 从"语法"扩到"可播性"，整张表的 G/L 含义会变）⑤ `P-06` 卡 ⑥ 本卡 §3/§4。
> 验证：`r217-contract-guard.mjs`（逐字节一致）+ `r221-contract-brief-test.mjs`（30 断言）+ 守卫 G1~G6。
