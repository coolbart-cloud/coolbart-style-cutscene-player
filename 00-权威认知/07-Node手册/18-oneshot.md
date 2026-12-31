# Node 手册 · 18 · oneshot

> 权威表行号：18｜侧：act｜职责：派生｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`oneshot` 是一次性移动动作的派生布尔标记。它由 type 唯一确定（fly/leap_fwd/leap_back/slide）。执行层不读此字段，事件类型由编译期 type 映射决定。

## 2. 值域
- 枚举：`true` / `undefined`。
- 判定函数 isOneShotMoveType：`js/cut-player.js:184-186`。
- addNode：`js/cut-player.js:908`（`=== true ? true : undefined`）。
- import 派生：`js/cut-player.js:2601-2602`。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].oneshot`。
- addNode 写入：`js/cut-player.js:908`。
- importMacroLanguage 写入：`js/cut-player.js:2602`。
- buildMacro 不搬（`js/cut-player.js:2118-2175`）；macroToLanguage 不写（`js/macro-system.js:678-725`）。

## 4. 文本表达
- 无宏拼写（派生字段，IR schema 不含，`js/converters/macro-ir.js:127-147`）。
- 无分镜槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通（派生） | cut-player.js:908 / :2602 |
| 写宏文本 | 断 | macro-system.js:678-725 无 oneshot |
| 读宏文本 | 断 | parseActionLine 无 oneshot 键 |
| 存盘透传 | 断 | buildMacro 不搬 |
| 执行层消费 | 断 | 不读 action.oneshot；事件映射 macro-system.js:1715-1720 |

## 6. 已知缺陷
1. **拒绝表禁止写入**：oneshot 由 type 唯一确定，执行层不读，写了必丢（`js/cam-param-guard.js:26`）。
2. **六方全不可见**：Q162 fields.oneshot 六方全 `-`（`Q162-snapshot.json:610-623`）。
3. 事件类型改由 ONE_SHOT_EVENT 映射（`js/macro-system.js:1715-1720`），与节点 oneshot 标志脱钩。
