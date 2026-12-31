# Node 手册 · 62 · transitionEasing

> 权威表行号：62｜侧：act｜职责：引擎专属｜执行层：✗无（拒绝表死字段，第241轮P1-2修正exec 4→1）
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`transitionEasing` 是动作过渡的缓动名。三处写入点全部硬编码 `'easeInOutCubic'`，全仓无读取点。它在 cam-param-guard 拒绝表内，CLI/UI 不可写。

## 2. 值域

- 类型：string，写死值 `'easeInOutCubic'`。
- 拒绝表：`js/cam-param-guard.js:29`，理由「addNode 与 importMacroLanguage 均写死，action.transitionEasing 全仓零消费，写了必丢」。
- 无宏拼写，macro-ir.js 动作 schema 不含该键。

## 3. 落到哪

- 动作节点：`tracks[].nodes[].transitionEasing`。
- 写入点（3 处，均硬编码）：addNode `js/cut-player.js:894`；importMacroLanguage `:2584`；replaceNodeWithPose `:1300`。

## 4. 文本表达

- 无宏拼写（引擎专属/死字段）。macroToLanguage 不写；parseActionLine 不解析；不进存盘模型的可读语义。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通（写死值） | cut-player.js:894 / :2584 / :1300 |
| 写宏文本 | 断 | 无序列化位 |
| 读宏文本 | 断 | 无解析位 |
| 存盘透传 | 断 | 往返不携带 |
| 执行层消费 | 断 | 全仓 4 写 0 真读；verify-cli-contract136.mjs:370 登记 |

## 6. 已知缺陷

1. **死字段（已闭环）**：第241轮P1-2修正前权威表误标 exec=4✓消费，与代码实况（全仓零消费，`cam-param-guard.js:29`）矛盾。已修正生成器 exec 4→1，表与代码现一致：均为 ✗无/零消费。来源：第241轮-P1P2修正实施清单与验证报告 B11（transitionEasing exec=4✓消费→1✗无，拒绝表死字段 cam-param-guard.js:29）、E2、H3；非 Q162 problems 条目（Q162 transitionEasing 条目 six 全 `?`，无 problems 登记）。
2. 拒绝表拦截任何外部写入（`js/cam-param-guard.js:156-161`，REJECTED_KEYS 分支）。来源同上：第241轮 P1-2 登记 + 护栏代码自证。
3. 三处写入点均硬编码 `'easeInOutCubic'`（`js/cut-player.js:894` / `:2584` / `:1300`），无运行期读取。来源：第241轮 P1-2 全仓零消费双证。
