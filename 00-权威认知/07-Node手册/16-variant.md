# Node 手册 · 16 · variant

> 权威表行号：16｜侧：act｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`variant` 是一次性移动动作的肢体变体（左/右/中性）。仅 fly/leap_fwd/leap_back/slide 使用。它选择同类型动作的左肢或右肢主导版本。

## 2. 值域
- 枚举：`left` / `right` / `neutral`（缺省 neutral）。addNode 缺省：`js/cut-player.js:911`。
- 仅一次性移动：isOneShotMoveType（`js/cut-player.js:184-186`）。
- UI 可达：动作库左/右手预设条目自带 variant（`js/cut-player.js:53-63`），无独立切换控件。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].variant`。
- addNode 写入：`js/cut-player.js:911`。
- importMacroLanguage 写入：`js/cut-player.js:2606`。
- buildMacro 搬运（仅 oneshot 且非 neutral）：`js/cut-player.js:2160-2162`。

## 4. 文本表达
- 宏语言：`variant=left|right|neutral`。解析：`js/macro-system.js:441` → `:457`。
- 序列化（非 neutral 才写）：`js/macro-system.js:710`。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:911 / :2606 |
| 写宏文本 | 通 | macro-system.js:710 |
| 读宏文本 | 通 | macro-system.js:441→:457 |
| 存盘透传 | 通 | cut-player.js:2161（oneshot） |
| 执行层消费 | 通 | macro-system.js:1735；cinematic.js:1506 |

## 6. 已知缺陷
1. **非 oneshot 被丢**：buildMacro 门控 isOneShotMoveType（`js/cut-player.js:2160`），普通动作 variant 不搬运。
2. **六方全不可见**：Q162 fields.variant 六方全 `-`（`Q162-snapshot.json:1015-1028`）。
3. Q238 未覆盖动作字段，待实测。
