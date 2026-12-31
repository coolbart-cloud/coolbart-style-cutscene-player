# P-03 · `js/cut-player.js` — 节点模型 + 宏 ↔ node 双向导入导出

> **程序文件**：`盒子剪辑台/js/cut-player.js`（2766 行）

## 1. 因何而存在

它同时是**节点模型的持有者**和**宏文本的落地闸门**：

- 编辑器里的一切（轨道/节点/镜头轨/字幕/依赖）都挂在 `CutPlayer` 实例上；
- 存盘 = `exportMacroLanguage()`（node → 宏文本）；
- 打开 = `importMacroLanguage(text)`（宏文本 → node）。

**矩阵里"落 node"这一层，判据全在本文件。** 字段在文本里出现、却在这一层没被写进 node，就是 `G`（落地丢）。

## 2. 对外契约

| 方法 | 位置 | 作用 |
|---|---|---|
| `class CutPlayer` | `L:267` | 实例即播放器（全局 `_cutPlayer`） |
| `importMacroLanguage(text)` | `L:2535` | 宏 → `tracks[]` + `cameraTrack` + `subtitles` + `effects` + `dependencies` |
| `exportMacroLanguage()` | `L:2529` | `buildMacro()` → `macroToLanguage()` |
| `buildMacro()` | `L:1901` | node → 宏对象（**导出侧唯一装配点**） |
| `_applyCamFieldsToNode(node, cam)` | `L:1801` | 挂载镜头的字段铺平回动作节点 |
| `setCameraParam(nodeId,key,value)` | `L:1415` | CLI 写字段的唯一入口（护栏在 `cam-param-guard.js`） |
| `findNode(nodeId)` | `L:1505` | 同时扫 `tracks[]` 与 `cameraTrack` |

## 3. 导入侧实际写进 node 的字段（决定矩阵 `G` 档）

- **自由镜头**：30 个（`L:2654-2702`）——shotType / subject / over / az / dist / elev / *End / launchAz* / view / anchor / lens / support / relation / group / subjects / heightBias / rig / rigParams / to / lookAt / center / radius / height / startAngle / target / offset
- **动作节点**：约 20 个（`L:2574-2627`）——type / time / duration / intensity / joints / transition / blend / path / position / facing / startFacing / endFacing / target / handProps / variant / oneshot / animState …
- **第59轮 P0 复核（旧结论「node 无落点」作废）**：`easing` 由汇流族写 node（`cut-player.js:2909/:3796`，条件消费）；`trajectory` 由 `macro-system.js:585` 写、`:973-974` 序列化（执行层零消费）；`blend2d` 由 `cut-player.js:3043/:3662` 对称回搬（`cinematic.js:1863/:1881` 执行 `setMoveBlend2D`）。三者落点全部存在。

## 4. 改它会波及什么（对应矩阵）

- 对照表 **`G` 与 `L` 两档**全部（G = 这里没写 / L = 写了但执行层不读）。
- `07-Node手册/*.md` 每篇 §5「五段通路现状」（落盘/写宏/读宏/存盘透传/执行消费，逐字段）。原 `03-规格书/12-字段五段通路总表-第183轮.md` 未迁入，见 `03-规格书/00-未迁入说明.md`。
- `../CLI手册/06-模块③-主播放区.md`。原 `03-规格书/1-CLI字段契约台账-第162轮.md` 未迁入（其内容已被 `07-Node手册/` 逐字段化）。

## 5. 已知缺陷

| 缺陷 | 证据 | 矩阵影响 |
|---|---|---|
| **导入不写 `easing` / `trajectory`** | `L:2654-2702` 无这两个赋值 | 两行恒为 `G`/`L` |
| **`buildMacro` 不搬 `easing` / `trajectory`** | `L:1993-2037` | 存盘往返丢 |
| **零值被 truthy 吞** | `L:2580` `duration: act.duration \|\| 2`；`L:2581` `intensity: act.intensity \|\| 1.0` | `duration=0` / `intensity=0` 静默变默认 |
| `_applyCamFieldsToNode` 不含 `isMovement` | `L:1801-1845` | 挂载镜头的 isMovement 靠 `buildMacro:1960` 从 `action.type` 重导出（**功能不缺，别误判**） |

## 6. 同步契约

> **改本文件必须同时改**：① 对照表（重跑生成器）② `07-Node手册/` 受影响字段篇的 §5 ④ `P-01 macro-system` 卡（若改的是宏↔node 映射）⑤ 本卡 §3/§5。
> 验证：`Q236-player-roundtrip.cjs`（存盘往返逐键）+ 守卫 G1~G6。
