# Node 手册 · 30 · over

> 权威表行号：30｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`over` 是过肩对象的角色 id。`OVER_SHOULDER` 景别时，机位落到 `over` 身后，越过其肩拍 `subject`。它只在 shot/cut 的过肩摆位中生效。

## 2. 值域

- 字符串角色 id（`A`/`B`/…），无枚举；缺省 null。
- UI 有控件：`cut-player.html` `initB5Controls()` 动态注入 `camOver` 下拉。**仅对相机轨节点（F1-F4 副本/自由镜头）生效**。人物轴动作卡片的 `over` 字段无 UI 入口，只能经宏语言 `over=<角色id>` 写入。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1665`（addCameraNode）、`:2663`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1805`；快照 `:1758`；buildMacro 自由分支 `:1995`。

## 4. 文本表达

- 宏语言：`over=<角色id>`。解析 `js/macro-system.js:293` → 赋值 `:359`；序列化 shot/cut `:599`。
- 分镜语法：无槽位（过肩语义由 `shot=ots` 承载）。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1665 / :2663 / :1805 |
| 写宏文本 | 通 | macro-system.js:599 |
| 读宏文本 | 通 | macro-system.js:293 |
| 存盘透传 | 通 | 快照 :1758 / 自由 :1995 |
| 执行层消费 | 通 | resolveShotPose OTS 分支 cinematic-grammar.js:740-751；cinematic.js:1756 / :1892 |

## 6. 已知缺陷

1. **仅 shot/cut 携带**：rig/move/follow/orbit 分支不把 `over` 编译进事件（`js/macro-system.js:1616-1634` 等）。来源未查清：Q162 无 over 的 problems 条目；Q238 over(cut)=E 为有效实测，非缺陷；第236轮 S1-S6 未覆盖。下一步查法：逐分支核对 macroToTimeline 事件 payload 是否真的不搬 over。
2. 来源未查清：`over` 指向不存在角色时的兜底行为（Q162 / 第236轮 S1-S6 / Q238实测 均无条目）。下一步查法：构造 `over=Z`（未注册角色）用例，观察 resolveShotPose OTS 分支（`js/cinematic-grammar.js:740-751`）的落点与是否报错。
