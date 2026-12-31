# Node 手册 · 36 · rigParams

> 权威表行号：36｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`rigParams` 是运镜幅度覆盖 JSON 对象。`resolveRigParams` 把它浅合并进 RIG_V2 定义，覆盖默认 total/amp/easing 或分量（pos/orient/fov/roll）。它只在 `type=rig` 时序列化为宏文本。

## 2. 值域

- 对象：`{ total, amp, easing }` 或分量 `{ pos, orient, fov, roll }`（`js/cinematic-grammar.js:2425-2503`）。
- 非法 JSON → null，安静降级为无覆盖（`js/macro-system.js:232-260` decodeRigParams）。
- 缺省 null。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1694`（深拷贝）、`:2693`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1828`；快照 `:1762`；buildMacro 自由 `:2028`。

## 4. 文本表达

- 宏语言：`rigParams={...}`。解析 `js/macro-system.js:333` → `:377`（decodeRigParams）。
- 序列化：仅 `type==='rig'` 分支 `:628-629`（encodeRigParams `:210`）。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1694 / :2693 / :1828 |
| 写宏文本 | 断 | 仅 rig 型写，macro-system.js:628-629 |
| 读宏文本 | 通 | macro-system.js:333 |
| 存盘透传 | 断 | 挂载 cut/shot 导出即丢（第236轮维度六），macro-system.js:628 |
| 执行层消费 | 通 | resolveRigParams cinematic-grammar.js:2425；cinematic.js:873 / :1817 / :1871 / :1939 / :2013 / :2129 |

## 6. 已知缺陷

1. **挂载镜头导出丢失**：macroToLanguage 只在 `type==='rig'` 写 rigParams，挂载 cut/shot 的幅度覆盖写宏文本即丢（`js/macro-system.js:628-629`；第236轮 :239）。
2. 未查清：分量级覆盖（pos/orient/fov/roll）在 macroToTimeline 的透传完整性。
