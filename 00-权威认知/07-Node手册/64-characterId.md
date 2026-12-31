# Node 手册 · 64 · characterId

> 权威表行号：新增（第278轮补写）｜侧：both｜职责：派生镜像（拒绝写入）｜执行层：✗零消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。
> **本篇补写于第278轮核查**：`characterId` 在拒绝表（`js/cam-param-guard.js:28`）中登记，但 01~62 篇未收录。本篇按代码实读补全。

## 1. 语义

`characterId` 是**派生镜像字段**。它的值恒等于节点所属轨道（track）的角色 id。

节点属于哪条轨道，由 `addNode(trackId, …)` 的第一个参数决定。代码在同一次调用里把该参数同时写入 `tracks[]` 的位置和节点的 `characterId`。因此 `characterId` 不携带独立信息。

`characterId` 不是角色数据的来源。角色的姿势、位置、可见性都由 track 管理。执行层按 `action.trackId` 取角色，不按 `action.characterId`。

## 2. 值域

- 类型：字符串。等于所属 track 的 id（`hero`、`npc` 等，由 `addTrack(skin)` 生成）。
- CLI 不可写。写入请求被拒绝表拦截，理由见 `js/cam-param-guard.js:28`：
  「派生镜像。由所属 trackId 唯一确定（addNode / importMacroLanguage 均按所属 track 回填），action.characterId 全仓零消费，写了必丢。」
- 宏语言无槽位。`parseActionLine` 不认识 `characterId` 键。

## 3. 落到哪

- 动作节点：`js/cut-player.js:886`（`addNode` 内 `characterId: trackId`）。
- 导入宏：`js/cut-player.js:2720`（`characterId: char.id`，按当前轨道所属角色回填）。
- 镜头节点：不写此键。镜头节点挂在 `player.cameraTrack` 上，不属于任何角色。

## 4. 文本表达

- 宏语法：无。
- 分镜语法：无。
- 存盘：不独立序列化。轨道归属本身已由宏文本的段落头（`[人物A]`）或 `trackId` 表达。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通（派生写入） | `js/cut-player.js:886` / `:2720` |
| 写宏文本 | 断 | `js/macro-system.js` 全文零 `characterId` 命中 |
| 读宏文本 | 断 | `parseActionLine` 无该键 |
| 存盘透传 | 断 | `buildMacro` 不序列化 |
| 执行层消费 | 断 | `action.characterId` 全仓零消费；事件携带 track id（`js/macro-system.js:1725`） |

**五段通路中只有第 1 段成立，且是被动派生**。这个字段无法用于 CLI，也无法用于任何跨层传递。它是拒绝表 10 键中最彻底的死字段之一：另外 9 个至少在某些中间态被读，`characterId` 连读点都没有。

## 6. 已知缺陷

1. **改它必丢**。用户或 CLI 改写 `characterId` 后，下一次 `addNode` / `importMacroLanguage` 会按所属 track 覆盖回去，且不报错。
2. **与 `action.characterId` 不同层**。`buildMacro` 期生成的 action 对象上可能带 `characterId`，但那是构建过程的临时产物，不落盘、不回写 node。
3. **事件层用 track id**。`js/macro-system.js:1725` 的 action 用 track id 定位角色。误把 `node.characterId` 当成执行入口会找不到角色，且静默失败。
4. **`story-parser.js:148` 也写同名键**。该模块当前未接线（不在任何入口的 import 闭包内），此处仅作登记，不构成现行通路。

## 7. 与六方板块的关系

七个板块**全部不显示** `characterId`（`Q162-snapshot.json` 中 `six` 六列全为 `-`，`六方全不可见: true`）。

角色归属由**泳道位置**表达。汇流图一条泳道对应一条 track。小地图用颜色区分角色。右侧栏在选中节点时显示所属轨道名，而不是显示 `characterId` 的原值。

**结论**：`characterId` 是纯内部镜像。要表达「这个动作属于谁」，写 track 归属，不写 `characterId`。
