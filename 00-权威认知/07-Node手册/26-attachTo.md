# Node 手册 · 26 · attachTo

> 权威表行号：26｜侧：cam｜职责：内部｜执行层：✓消费（实测为数据归位）
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`attachTo` 是镜头到动作节点的挂载指针，值为动作节点 id。带 `attachTo` 的镜头不进入 `cameraTrack`，而是把取景字段铺平到目标动作节点。它不是 node 存储字段（Q162 `inNodeWrite: false`）。

## 2. 值域

- 类型：字符串动作节点 id；缺省 null/undefined 表示自由镜头。
- 无枚举。值必须能在 `nodeIdMap` 或 `findNode` 中命中。

## 3. 落到哪

- `addCameraNode` 检测 `camDef.attachTo` → `findNode` + `_applyCamFieldsToNode`（`js/cut-player.js:1637-1645`）。
- 导入时先重映射 `mappedAttach = nodeIdMap[cam.attachTo] || cam.attachTo`（`js/cut-player.js:2641`），再铺平（`:2646`），不进 cameraTrack。
- buildMacro 反向合成 `entry.attachTo = act.id`（`js/cut-player.js:1948`）。

## 4. 文本表达

- 宏语言：`attachTo=<动作节点id>`。解析 `js/macro-system.js:346` → 赋值 `:383`。
- 序列化：`js/macro-system.js:662`（`if (cam.attachTo) line += ' attachTo='`）。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 断 | 非 node 字段，Q162-snapshot.json:205-218 inNodeWrite=false |
| 写宏文本 | 通 | macro-system.js:662 |
| 读宏文本 | 通 | macro-system.js:346 / :383 |
| 存盘透传 | 通 | id 重映射，cut-player.js:2641 |
| 执行层消费 | 断 | macroToTimeline / cinematic.js 零读取，仅数据归位 |

## 6. 已知缺陷

1. **重映射失败静默回退**：`nodeIdMap` 缺键时保留原 id（`js/cut-player.js:2641`），挂载镜头可能变孤儿，无告警。来源未查清：Q162 仅记 attachTo `inNodeWrite:false`，无 problems 条目；第236轮 S1-S6 与 Q238实测 未覆盖。下一步查法：构造 nodeIdMap 缺键用例，实测是否无告警且保留原 id。
2. **护栏白名单含此键**：FROM_ADDNODE 列出 `attachTo`（`js/cam-param-guard.js:64`），但它不是节点长期存储字段。来源未查清：Q162 无 problems 条目。下一步查法：核对 F04-report.md 白名单推导过程，确认 attachTo 收入 FROM_ADDNODE 的依据。
