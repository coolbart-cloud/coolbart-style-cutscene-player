# Node 手册 · 28 · view

> 权威表行号：28｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`view` 是垂直视角三值语义键：`low` 仰视、`high` 俯视、`level` 平视。它经 `resolveViewHeightBias` 换算为机位高度偏置，叠加在景别默认高度之上。属于 `shot`/`cut` 镜头。

## 2. 值域

- 仅三值：`low` / `high` / `level`（解析白名单 `js/macro-system.js:302`）。
- 非法值或缺省 → 偏移 0，不改变景别默认（`js/cinematic-grammar.js:721`）。
- UI 无独立控件（`cut-player.html` 仅序列化处 :3527）。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1676`（addCameraNode）、`:2677`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1818`；快照 `:1757`。

## 4. 文本表达

- 宏语言：`view=low|high|level`。解析 `js/macro-system.js:302` → 赋值 `:367`；序列化 shot/cut `:611`。
- 分镜语法：「景别·视角」后半；俯视→high、仰视→low（`js/translation-agent.js:2819`）。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1676 / :2677 / :1818 |
| 写宏文本 | 通 | macro-system.js:611 |
| 读宏文本 | 通 | macro-system.js:302 |
| 存盘透传 | 通 | 快照 :1757 / 自由 :2016 |
| 执行层消费 | 通 | macro-system.js:1532 / :1566 → viewAngle；resolveViewHeightBias cinematic-grammar.js:713；cinematic.js:1766 / :1811 / :1901 |

## 6. 已知缺陷

1. **历史缺陷已修（闭环）**：移动路径曾因 `typeof viewAngle==='number'` 判定把字符串恒取 0，现改走 `resolveViewHeightBias` 同源（`js/cinematic.js:1809-1810` 注释）。来源未查清：Q162 problems / 第236轮 S1-S6 / Q238实测 均无该历史条目的命名登记，代码注释自证已闭环。下一步查法：查第139轮前后提交与修复记录，补登记修复轮次。
2. **无独立 UI 控件**：只能经宏/CLI 或分镜「·」后半进入。来源未查清：Q162 无 view 的 problems 条目；Q238 view(cut)=E 为有效实测，非缺陷。下一步查法：在渲染层确认是否存在隐藏的 view 下拉控件。
