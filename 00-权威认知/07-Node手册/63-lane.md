# Node 手册 · 63 · lane

> 权威表行号：新增（第274轮）｜侧：both｜职责：组合机位｜执行层：✓消费（仅 `camera_cut`）
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。
> **本篇补写于第278轮核查**：白名单 48 键中含 `lane`，但 01~62 篇未收录。本篇按代码实读补全。

## 1. 语义

`lane` 是**组合轨位**。它让同一时刻并存多路机位成为可能。一个 `cut` 类型镜头写入 `lane` 后，`camera_cut` 事件携带该值。执行层按 `lane` 选择当前取用的那一动机位。

`lane` 不改变画面的景别、角度或距离。它只回答一个问题：此刻有多台相机可用，用第几台。

`lane` 与 `copyOf` 是两个不同的键。`copyOf` 记录「这份机位复制自哪个节点」。`lane` 记录「这份机位占第几号位」。二者常同时出现，但语义独立。

## 2. 值域

- 类型：整数。
- 范围：0 至 4。写入时越界自动夹取：`Math.min(4, Math.max(0, camDef.lane | 0))`（`js/cut-player.js:1710`、`:2904`，第292轮加入）。
- `| 0` 表示先截断为 32 位整数。小数与字符串因此被取整。
- 宏语言只接受 1 至 4：`if (v >= 1 && v <= 4) cam.lane = v;`（`js/macro-system.js:406`）。越界不落字段，不产生静默错值。
- `0` 与「无 lane」在语义上等价。

## 3. 落到哪

- 自由 cut 镜头：`player.cameraTrack[].lane`。写入点 `js/cut-player.js:1710`（`addCameraNode`）。
- 导入宏：`js/cut-player.js:2904`（`importMacroLanguage`）。导入侧对副本数量做上限强制，第 5 份起拒绝并告警（第292轮）。
- 副本节点：`js/cut-player.js:3248`（`createCopy` 写入 `lane: l`）。
- 挂载镜头 entry：`js/cut-player.js:2065`。**只在 `lane > 0` 时写入**。

## 4. 文本表达

- 宏语法：`lane=<整数>`，位于 `shot` 行参数区。解析见 `js/macro-system.js:402-406`。
- 渲染见 `js/macro-system.js:692`：`if (cam.lane > 0) line += ' lane=' + cam.lane;`。
- **稀疏风格**：`lane=0` 不输出。无 `lane` 的老工程宏文本逐字节不变。
- 分镜语法：无槽位。`lane` 属于机位层参数，分镜层不表达。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | `js/cut-player.js:1710` / `:2904` / `:3248` |
| 写宏文本 | 通（条件：`> 0`） | `js/macro-system.js:692` |
| 读宏文本 | 通（条件：`1~4`） | `js/macro-system.js:402-406` |
| 存盘透传 | 通 | `js/cut-player.js:1615`（`lane: cam.lane ?? null`） |
| 执行层消费 | 通（条件：`camera_cut`） | `js/cinematic.js:1986` `{ copyOf: action.copyOf, lane: action.lane ?? 0 }` |

## 6. 已知缺陷

1. **挂载镜头路径不搬 `lane`**。`_snapshotCamFields` / buildMacro 挂载 entry 不复制 `lane`，所以在动作节点上写 `lane` 没有读者（`js/cam-param-guard.js:333` 已登记）。只有**自由 cut 镜头**上的 `lane` 生效。
2. **非 cut 类型恒为死写**。`{t}` 类相机事件（`camera_setup` / `camera_move` / `camera_orbit` / `camera_rig` / `camera_converge`）不携带 `lane`（`js/cam-param-guard.js:326`）。`TYPE_DEAD_FIELDS` 把 `lane` 列入这些类型的死字段集。
3. **排序依赖 `lane`**。同一 `time` 上的多个节点按 `(time, lane)` 升序排列（`js/cut-player.js:3361`）。`lane` 缺失时按 0 处理。因此改 `lane` 会改变渲染顺序，而不仅是相机选择。
4. **`lane` 占用检查**。同一 `copyOf` 源加同一 `lane` 视为冲突，`createCopy` 返回 `{ ok: false, reason: 'lane_busy' }`（`js/cut-player.js:3231-3232`）。
5. **0 与 null 的三态**。代码存在三种状态：字段不存在、`lane=0`、`lane=1..4`。前两者行为相同，但 JSON 形态不同。CLI 写 0 等于删除该键的实际效果，宏往返后字段消失。

## 7. 与六方板块的关系

| 板块 | 表现 |
|---|---|
| 主画面 | 间接。`lane` 决定 `camera_cut` 取哪路机位，画面因此变化 |
| 小地图 | 不显示 |
| A 框 | 不显示（copy 主相机，随主画面变化） |
| B 框 | 不显示（独立球坐标） |
| 右侧栏 | 不显示（无 lane 控件，无 lane 展示） |
| 左侧栏 | 不显示（13 控件内无 lane） |
| 汇流图 | 不显示（只扫 `player.tracks`，不扫 `player.cameraTrack`） |

**结论**：`lane` 只能通过宏语言 `lane=` 或代码写入。界面层没有编辑入口。这是它长期未被 01~62 篇收录的原因。
