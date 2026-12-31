# Node 手册 · 25 · triggers

> 权威表行号：25｜侧：act｜职责：内部｜执行层：✓消费（实测为断）
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`triggers` 是 `this.dependencies` 在动作节点上的镜像数组。真相源是播放器的依赖边列表 `player.dependencies`。单独写 `triggers` 不产生任何触发。本字段是动作节点侧的自描述副本。

## 2. 值域

- 类型：数组，元素 `{ to: nodeId, on: 'onStart'|'onComplete', delay: 秒 }`。
- 缺省：`addNode` 初始化为 `[]`（`js/cut-player.js:898`）。无枚举约束。

## 3. 落到哪

- `addNode` 初始化 `triggers: []`（`js/cut-player.js:898`）。
- `addDependency` 同步 push 镜像（`js/cut-player.js:1572-1573`）。
- 删除/更新依赖时同步过滤回写（`js/cut-player.js:1585` / `:1600` / `:1608`）；删节点清理（`:1618`）。
- 导入重建为 `[]`（`js/cut-player.js:2587`），不读宏文本。

## 4. 文本表达

- 无宏拼写。`triggers` 本身不序列化、不解析。
- 依赖边走独立 `[依赖]` 段：`from=A@t to=B@t on= delay=`（`js/macro-system.js:492-503` parseDependencyLine）。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | 镜像数组存在，cut-player.js:898 / :1573 |
| 写宏文本 | 断 | macro-system.js 零命中，不序列化 |
| 读宏文本 | 断 | 无解析入口 |
| 存盘透传 | 断 | 导入重置 []，靠 dependencies 段重建，cut-player.js:2587 / :2741-2743 |
| 执行层消费 | 断 | 播放只读 this.dependencies，零读 node.triggers |

## 6. 已知缺陷

1. **P17（Q162-snapshot.json）**：`triggers` 是 dependencies 镜像，写它不产生触发，且被下次依赖操作按 `t.to` 静默过滤删除（`js/cut-player.js:1573`）。
2. **护栏表 A 拒写**：`triggers` 列入 REJECTED_KEYS，CLI 直写被拒，应改用 `addDependency`（`js/cam-param-guard.js:23`）。
