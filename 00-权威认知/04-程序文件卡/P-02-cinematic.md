# P-02 · `js/cinematic.js` — 镜头执行器（事件 → 画面）

> **程序文件**：`盒子剪辑台/js/cinematic.js`（2330 行）

## 1. 因何而存在

它把「事件数组」变成「画面运动」。整条链的**最后一层**：

```
宏文本 → macro-system.macroToTimeline → events[] → 本文件 _executeAction(action) → 相机/角色/字幕
```

**它是唯一能判定"这个参数到底有没有生效"的地方。** 矩阵里的 `E`（端到端）必须在这层被消费才算数。

## 2. 对外契约

| 类 / 方法 | 位置 | 作用 |
|---|---|---|
| `class CameraController` | `L:178` | 相机运动原语：`moveTo` `orbit` `follow` `hardCut` `orbitalFollow` |
| `class Timeline` | `L:988` | `load(events)` / `update(dt)` / `seek(t)` |
| `Timeline._executeAction(action)` | `L:1359` | **唯一的 action 分发 switch** |
| `class FadeEffect` / `SubtitleSystem` | `L:906` / `L:950` | 淡入淡出 / 字幕 |

## 3. 关键分支（矩阵"执行层"列的来源）

| action type | 位置 | 消费的字段 |
|---|---|---|
| `camera_move` | `L:1684` | **`to`（必需）**、`lookAt`、`duration`、`easing`、`lens`、`support` |
| `camera_follow` | `L:1705` | `target`、`offset`、`duration`、`lens`、`support` |
| `camera_orbit` | `L:1725` | `center`、`radius`、`height`、`startAngle`、`lens`、`support` |
| `camera_setup` | `L:1753` | `shotType`、`subject`、`over`、`azimuth`、`view`、`anchor`、`lens`、`support`、`relation`、`distance`、`elevation`、`*End`、`rig`、`rigParams` |
| `camera_cut` | `L:1889` | 同上（硬切语义，另有 orbital 插值分支） |
| `camera_converge` | `L:2027` | `group`、`subjects`、`radius`、`heightBias`、`easing` |
| `camera_rig` | `L:2070` | `rig`、`rigParams`、`whipToSubject` |
| **`camera_stop`** | `L:1747` | ★ 执行器支持，**宏编译器从不产出** |
| **`camera_pan` / `camera_tilt` / `camera_zoom`** | `L:2238` / `L:2251` / `L:2262` | ★ 执行器支持，**宏编译器从不产出** |

> ★ **能力不对称**：执行器认 **11 种** camera action，`macroToTimeline` 只产 **7 种**（move/follow/orbit/setup/cut/converge/rig）。
> `stop` / `pan` / `tilt` / `zoom` 四种只能由代码直接推事件，**宏文本写不出来**——这是"执行器比语言宽"的一处结构性缺口。

## 4. 改它会波及什么（对应矩阵）

- 对照表**整列「执行层」**（✓消费 / △条件 / ✗无 / ✗丢失）。
- `../CLI手册/06-模块③-主播放区.md`（主画面是唯一写 `camera` 本体的板块）。
- 六方投影（小地图/A框/B框）都按"主画面同一套数学"取样，改这里会同时影响六方。

## 5. 已知缺陷（三条都会让缺陷"隐形"）

| 缺陷 | 证据 | 后果 |
|---|---|---|
| **异常被吞** | `L:2320-2327`：`catch(err){ console.error('[Timeline] Error executing action:', ...); }` 后继续 | 参数错也只打一行 console，**播放照常、镜头不动**（第236轮 S1 实证） |
| **未知类型只 warn** | `L:~2322` `default: console.warn('Unknown timeline action:', ...)` | 拼错的 action 名静默无效 |
| **`subjectType` 从未赋值** | 全仓仅 `L:1785` / `L:1921` 引用，无赋值点 | `isMovementActionType(action.subjectType)` 恒 false ⇒ `cut` 上的 `rig` 惰性（S3） |
| `_subjectPosition('center')` | `L:1249-1254` | `subject` 缺省时取 A/B 中点 ⇒ 算法写 `target=` 时"拍中间空点"（S2） |

## 6. 同步契约

> **改本文件必须同时改**：① 对照表「执行层」列（重跑生成器）② `../CLI手册/06-模块③-主播放区.md` ③ 本卡 §3/§5 ④ `已归档/Q236-play-*` 系列探针（执行行为变了要重测）。
> 验证：`bash 判据/c161-guard` + `Q236-swallow-proof.cjs` + `Q236-shot-vs-cut.cjs`。
