# P-06 · `js/node-registry.js` + `js/cam-param-guard.js` — 字段/枚举真值 + CLI 白名单

> **程序文件**：`盒子剪辑台/js/node-registry.js`（486 行）｜`盒子剪辑台/js/cam-param-guard.js`（519 行）
> 两张卡合一：它们共同定义「什么字段合法、什么值合法」——矩阵的「职责 / 执行层」两列直接依赖它们。

## 1. 因何而存在

- `node-registry.js`：**枚举与词表的单一真值源**（此前散落 ≥9 处，陆续收敛到这里）。
- `cam-param-guard.js`：**CLI 写字段的唯一闸门**（白名单 + 拒绝表 + 近似拼写提示 + 原型污染键）。

两者合起来回答一个问题：**一个字段/一个值，能不能写进节点。**

## 2. 对外契约

| 导出 | 位置 | 规模 / 作用 |
|---|---|---|
| `ACTIONS` / `ACTION_TYPE_KEYS` | `node-registry.js:50` / `:172` | 动作类型真值表（L36-C 起常量名不带数量——表会增长，名字里的数字会撒谎；现 **35** 键，以 `ACTION_TYPE_KEYS.length` 实读为准；与播放器 `ACTION_LIBRARY` 对齐） |
| `CAMERA_TYPES_8` | `:250` | **8** 个镜头类型（cut/shot/move/orbit/follow/rig/group/converge） |
| `SHOT_TYPES_15` | `:302` | 15 个规范景别 |
| `LENS_5` / `SUPPORT_3` / `RELATION_6` / `RIG_MOVES_20` | `:308` / `:312` / `:316` / `:283` | 焦段 / 器械 / 主体关系 / 函数镜头（原卡写 SUPPORT_8 系笔误，实为 SUPPORT_3） |
| `SCENE_TYPES_12` / `SCENE_TYPE_LABELS` | `:337` / `:343` | 12 场景 + 中文名 |
| `isActionType` / `getActionMeta` / `isMovementAction` … | `:203+` | 派生判定（`needsPath` / `oneshot` / `variant` 等） |
| `CAM_NODE_FIELD_WHITELIST` | `cam-param-guard.js:91` | **51** 个可写键 |
| `REJECTED_KEYS` | `:20` | **10** 个必拒键（id / triggers / category / speed / label …） |
| `checkCamParamKey(key)` | `:164` | 返回 `{ok, reason, suggestion}`；拒绝时给近似拼写 |

## 3. 改它会波及什么（对应矩阵）

- 对照表**每行的「职责」与「执行层」**（派生字段就是在这里被标记的）。
- `../CLI手册/02-命令参考.md`。原 `03-规格书/1-CLI字段契约台账-第162轮.md` 未迁入。
- `docs/cli-contract.json` 的 `enums` 由 `判据/r210-extract-contract` 从这里**派生**——改词表必须重新生成契约。

## 4. 已知缺陷（本轮新发现，属"假字段"）

| 缺陷 | 证据 | 说明 |
|---|---|---|
| **4 个白名单字段无 node 落点** | 白名单含 `easing` / `isMovement` / `blend2d`；`trajectory` 在解析层 | 这 4 个键**可以写、可以解析，但代码里从未出现 `node.X =`** ⇒ Q162 的 58 字段里没有它们。**无论算法怎么写都不可能对齐** |
| 白名单是**扁平键名**，无「字段 × 节点类型」矩阵 | `:91-93` | 给定点动作写 `azimuthEnd` 也会放行（第162轮 F04c，至今未修） |
| 拒绝表里 `label` 但导入时仍被写 | `cut-player.js:2586` `label: act.type` | 派生值，无害但要注明 |

## 5. 同步契约

> **改本文件必须同时改**：① 重新生成 `docs/cli-contract.json`（`node 判据/r210-extract-contract`）② 对照表（重跑生成器）③ `../CLI手册/02-命令参考.md` ④ `07-Node手册/` 对应字段篇 ⑤ `P-01/P-03` 卡（若新增字段还要补落点与导入导出）⑥ 本卡 §2/§4。
> 验证：`r217-contract-guard.mjs` + `Q162-verify-snapshot.cjs`（字段集一致性）+ 守卫 G1~G6。
