# Node 手册 · 31 · anchor

> 权威表行号：31｜侧：cam｜职责：算法应产出｜执行层：✓消费（8 类镜头全量）
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。
> 最近校正：第34轮（第33轮工单 A~F 落地后回填）。旧版「15 键 / 仅 shot·cut·rig」已作废。

## 1. 语义

`anchor` 是部位锚点 id。它把 lookAt 与机位高度绑到指定关节，实现「景别 × 部位」构图。

八类镜头全量支持。语义按类型区分：

| 镜头类型 | anchor 作用 |
|---|---|
| `cut` / `shot` | 取景锚点：lookAt 与该锚点重合，机位高度跟随锚点 |
| `rig` | 运镜中心的部位偏移（环绕/推拉绕该部位） |
| `follow` | 每帧看向 target 的该部位 |
| `orbit` | 每帧环绕中心 = 该部位世界位。**必须写 `subject=`**，缺主语执行层 warn 并忽略 |
| `move` | 终点 lookAt = 该部位世界位。**必须写 `subject=`** |
| `converge` / `group` | 仅单角色退化分支消费。群体包围盒分支不消费（多人无单一锚点语义） |

## 2. 值域

`ANCHOR_GROUPS` 共 **30 键**（`js/cinematic-grammar.js:1498`）。`ANCHOR_DEFAULT_SHOT` 同 30 键（第34轮校验一致）。

**核心 15 键**（映射核心 18 关节，冻结）：

| id | 中文 | pivot | 默认景别 |
|---|---|---|---|
| `full` | 全身 | bodyPivot | WIDE |
| `upper` | 上半身 | body + 双肩 | MEDIUM |
| `lower` | 下半身 | 双腿 | MEDIUM_WIDE |
| `head` | 头 | headPivot | CLOSE_UP |
| `neck` | 颈 | neckPivot | CLOSE_UP |
| `shoulder` | 肩 | 双肩 | MEDIUM_CLOSE_UP |
| `left_hand` | 左手 | leftWristPivot | EXTREME_CLOSE_UP |
| `right_hand` | 右手 | rightWristPivot | EXTREME_CLOSE_UP |
| `left_arm` | 左臂 | 左臂 + 左前臂 | CLOSE_UP |
| `right_arm` | 右臂 | 右臂 + 右前臂 | CLOSE_UP |
| `left_leg` | 左腿 | 左腿 + 左小腿 | MEDIUM |
| `right_leg` | 右腿 | 右腿 + 右小腿 | MEDIUM |
| `hip` | 髋 | waistPivot | MEDIUM |
| `hands` | 双手 | 双腕 | CLOSE_UP |
| `feet` | 双脚 | 双踝 | MEDIUM_WIDE |

**扩展 15 键**（C5，取细分关节与服装道具 pivot）：

| 类别 | id |
|---|---|
| 趾 | `leftBigToe` `rightBigToe` |
| 指 | `leftIndexTip` `rightIndexTip` |
| 服装 | `chestplate` `belt` `leftSleeve` `rightSleeve` `skirtFront` `skirtBack` `skirtLeft` `skirtRight` `cape` |
| 道具 | `leftProp` `rightProp` |

**UI 枚举**：锚点下拉全量遍历 `ANCHOR_GROUPS`，对外恒 30 项。
硬切线 `cut-player.html:2044`（`camAnchor`）与运镜线 `:2212`（`camRigAnchor`）各有一个下拉，两者共用 `:3112` 的 `Object.entries(ANCHOR_GROUPS)` 循环。

## 3. 落到哪

| 环节 | 位置 |
|---|---|
| 铺平到动作节点 | `js/cut-player.js:2184`（`act.anchor = camDef.anchor`） |
| 新建镜头节点 | `js/cut-player.js:2489`（`addCameraNode`） |
| 单字段写回 | `js/cut-player.js:2224`（`setCameraParam`） |
| 快照 / 继承边界 | `js/cut-player.js:1875` / `:2114`（注释声明 anchor 属镜头字段） |
| 3D 热区投影 | `cut-player.html:7743`（`Object.keys(ANCHOR_GROUPS)`） |

## 4. 文本表达

- **宏语言**：`anchor=<键>`。
  - 解析 `js/macro-system.js:473` → 赋值 `:537`
  - 通用序列化 `js/macro-system.js:997`
  - 编译到事件：`move :1563`｜`follow :1585`｜`orbit :1642`｜`shot :1663`｜`cut :1708`｜`rig :1772`｜`converge/group :1804`
- **分镜语法**：无独立槽位（`lib/cli-core.mjs:368` 只在 rig 增补维度列表中提及）。
- **自动推断**：`matchAnchorFromText(desc)`（`js/cinematic-grammar.js:1692`）用 `ANCHOR_LEXICON`（`:1573`，30 个 id / 64 条正则）从中文描述提锚点。第34轮接入 `js/translation-agent.js` 的 `cut`/`shot` 与 `rig` 两条生成线；第36轮补齐词典闭合（见 §7）。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | `js/cut-player.js:2184` / `:2489` / `:2224` |
| 写宏文本 | 通 | `js/macro-system.js:997` |
| 读宏文本 | 通 | `js/macro-system.js:473` / `:537` |
| 存盘透传 | 通 | 快照 `js/cut-player.js:1875` / `:2114` |
| 编译携带 | 通（8 类） | `js/macro-system.js:1563` `:1585` `:1642` `:1663` `:1708` `:1772` `:1804` |
| 执行层消费 | 通（8 类） | `js/cinematic.js`：`move :2299`｜`follow :2345`｜`orbit :2371`｜`setup :2417`｜`cut :2593`｜`converge :2767`｜`rig :2821` |
| 生成侧推断 | 通 | `js/translation-agent.js`：cut/shot 后缀、rig 后缀 |
| 预设数据 | 通 | 12 预设共 81 处 `anchor=`，解析数 = 编译事件数（第34轮实测零丢失） |

## 6. 已知缺陷

1. ~~**独立 rig 线编译丢失**~~（已澄清）：rig 分支透传 anchor（`js/macro-system.js:1772`），执行层 `js/cinematic.js:2821` 消费。
2. **`orbit` / `move` 缺 `subject` 时 anchor 静默失效**：编译保留字段，执行层 warn 后按无锚点走。属设计约束，非缺陷；写宏时须带主语。
3. **`converge` 多人分支不消费 anchor**：群体包围盒无单一部位语义。若需「汇流到某人头部」，改用 `orbit subject=A anchor=head`。
4. **`matchAnchorFromText` 歧义残留**：「手指远处的塔」仍命中 `hands`（「手指」本身是部位词，字面无法与动词用法区分）。
   第34轮已修 8 类（转身/身边/背景/手机/帮手/并肩/顺手/随手）；第36轮再修 10 类：
   技术词 `镜头/开头/念头/街头/钟头/尽头`、物体词 `石头/木头/骨头/枕头/罐头/馒头/码头/源头/关头/年头`（裸「头」负向类），
   `目标/目的/项目`（删裸「目」改词组），`满足/不足/足够/足球`（裸「足」断言），`山脚/墙脚/桌脚/床脚`（裸「脚」断言），
   `匕首`（裸「首」前置断言）、`首席/首先/首次`（后置断言），`拳头`（「拳」提到「头」之前，原判成 head）。
   同时补 `上半身/下半身` 两个规范名（旧表走不到 upper/lower）。
5. **非法 id 兜底行为**：`resolveAnchorWorldPosition` 对未知 id 返回 `null`，执行层各分支按无锚点处理；IR 层 `anchor-key.js` 已拦截非法值并报错。

## 7. 12 算法覆盖（第36轮）

锚点在转换链上有三件事：**写得出（产出）→ 带得走（中间表示）→ 读得回（解析）**。
12 个算法 = 6 个转换键 × 2 模式。判定口径：产物没有结构化锚点位 ⇒ 不改。

| # | 算法 | 锚点角色 | 现状（第36轮后） |
|---|---|---|---|
| 1 | 故事→分镜 本地 | 产出 | 通（第37轮改判）。`_extractProseFraming` 认显式取景指令 → `framingShot/framingAnchor`，渲染成 `锚点=<label>`；无指令⇒零变化 |
| 2 | 故事→分镜 API | 产出 | 通。IR schema `anchor` 属性 + `SB_IR_ENUMS.anchor` + 硬规则；`normalize` 接顶层 anchor → `extras` |
| 3 | 故事→宏 本地 | 产出 | 通。`story_to_macro._injectAnchorIntoMacro`：取景指令门 + 单锚点 + 特写族 |
| 4 | 故事→宏 API | 产出 | 通。两阶段提示词均带 `buildAnchorBrief()`（30 值域 + 8 类语义 + subject 约束） |
| 5·6 | 分镜/宏→故事 | 无 | **不改**。散文载体，写锚点=技术碎片泄漏 |
| 7 | 分镜→宏 本地 | 读回 | 通。`parseShotLine.anchor` 认 `anchor=` / `锚点=<label>`，非法不猜 |
| 8 | 分镜→宏 API | 读回 | 通。`field-semantics.anchor`（30 项 / 8 类消费者）+ 契约 `enums.anchor` + 提示层 |
| 9·10 | 宏→故事 | 无 | **不改**（同上） |
| 11 | 宏→分镜 本地 | 保留 | 通。`camShots` 带 `cm.anchor`，行尾回写 `锚点=<label>`；同刻多事件取**终态**锚点（第37轮 L3） |
| 12 | 宏→分镜 API | 保留 | 通。`blockDataToStoryboardIR` 早已入 `extras`，本轮补提示提醒 |

**回读路径**：3→2 本地写 `锚点=头` → 2→3 本地 `parseShotLine` 解析 label → 宏 `anchor=head`。
**零回归判据**：无锚点输入的 1→2 / 1→3 / 2→3 / 3→2 产物逐字节不变（`备份/2026-11-14-第36轮前-12算法锚点/_baseline`）。
**验收**：`node 判据/_probe_anchor_12algo.mjs`（34 断言）｜`P-anchor-wiring`（26 断言，含词典闭合与契约枚举）｜`_probe_anchor_framing.mjs`（28 断言，取景指令→锚点 / 过肩锚点 / 3→2 终态）。
**第37轮补充**：过肩（`OVER_SHOULDER`）现在吃锚点——`resolveShotPose` 的 OTS 分支不再在锚点覆盖前 return，只覆盖 `lookAt`（景别定距离、锚点定看向）。
