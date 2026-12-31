# Node 手册 · 50 · offset

> 权威表行号：50｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`offset` 是 [x,y,z] 相对偏移。follow 镜头用它表示贴在角色后上方的固定偏移；orbit 镜头中它是 radius/height/startAngle 的等价写法，由直角偏移反算环参数。它是镜头节点字段。

## 2. 值域

- 类型：number[3]，`[x, y, z]`。schema：`js/converters/macro-ir.js:103`。
- follow 执行缺省：`[12, 10, 12]`（`js/cinematic.js:1709`）；follow() 形参缺省 `[10,8,10]`（`:220`）。
- orbit 反算：仅 radius 缺省时启用（`js/macro-system.js:1499`）。

## 3. 落到哪

- 镜头节点：`cameraTrack.nodes[].offset`。
- 写入点：addCameraNode `js/cut-player.js:1704`；importMacroLanguage `:2701`；buildMacro 自由镜头 `:2037`。

## 4. 文本表达

- 宏语言：`offset=x,y,z`。解析：`js/macro-system.js:282` → `:356` split(',').map(Number)。
- 序列化：`js/macro-system.js:655`（`cam.offset.join(',')`）。
- 分镜语法：无独立槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1704 / :2701 / :2037 |
| 写宏文本 | 通 | macro-system.js:655 |
| 读宏文本 | 通 | macro-system.js:282→:356 |
| 存盘透传 | 通 | cut-player.js:2701 回写，:2037 搬出 |
| 执行层消费 | 通/△ | follow cinematic.js:1709；orbit 仅 radius 缺省反算 macro-system.js:1499-1505 |

## 6. 已知缺陷

1. **显式 radius 优先，offset 被忽略**：radius 给定时 offset 不参与反算，矛盾组合以 radius 为准。证据：`js/macro-system.js:1495`（radiusGiven 判定）与 `:1499`（反算入口）（设计行为，文档未集中说明）。来源未查清：此为设计行为而非缺陷，Q162 problems / 第236轮 S1-S6 / Q238实测 均无对应条目。下一步查法：在 §1 语义补一句 radius 优先于 offset 的约定，或在反算点加注释。
