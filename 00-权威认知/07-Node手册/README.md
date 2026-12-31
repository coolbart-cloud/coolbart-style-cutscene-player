# 07-Node手册 · 索引（第241轮建立 · 第278轮补写 2 篇 · 第4轮核验补写 1 篇）

> **65 篇 node 字段手册** = 权威表 62 行（01~62）+ 第278轮补写 2 篇（63 `lane` / 64 `characterId`）+ 第4轮完整性核验补写 1 篇（65 `copyOf`）。
> 一行一章，顺序与权威表行号一致。每章 6 段：语义/值域/落到哪/文本表达/五段通路/已知缺陷。ASD-STE100 标准。
>
> ★ **为什么补这 2 篇**：`lane` 在白名单里（第274轮新增，48 键之一）却没有手册；`characterId` 在拒绝表里（10 键之一）也没有手册。
> 白名单 48 + 拒绝 10 = 并集 58，其中 2 个键长期无文档。第278轮按代码实读补齐第 63、64 篇。
>
> ★ **第 4 轮再补 1 篇**：`copyOf` 既不在白名单、也不在拒绝表（第 3 态），但它被 `importMacroLanguage` 实际写进 `node.copyOf`，且 `cinematic.js` 有消费者。属真字段、无文档，补第 65 篇。

## 动作侧字段（行1-26）

| 行 | 文件 | 字段 | 侧 | 职责 | 执行层 |
|---:|---|---|---|---|---|
| 1 | [01-type.md](01-type.md) | type | 侧：both｜职责：算法应产出｜执行层：✓消费 |
| 2 | [02-time.md](02-time.md) | time | 侧：both｜职责：算法应产出｜执行层：✓消费 |
| 3 | [03-duration.md](03-duration.md) | duration | 侧：both｜职责：算法应产出｜执行层：✓消费 |
| 4 | [04-intensity.md](04-intensity.md) | intensity | 侧：act｜职责：算法应产出｜执行层：✓消费 |
| 5 | [05-blend.md](05-blend.md) | blend | 侧：act｜职责：算法应产出｜执行层：✓消费 |
| 6 | [06-blend2d.md](06-blend2d.md) | blend2d | 侧：act｜职责：算法应产出｜执行层：✗丢失 |
| 7 | [07-joints.md](07-joints.md) | joints | 侧：act｜职责：算法应产出｜执行层：✓消费 |
| 8 | [08-transition.md](08-transition.md) | transition | 侧：act｜职责：算法应产出｜执行层：△条件 |
| 9 | [09-facing.md](09-facing.md) | facing | 侧：act｜职责：算法应产出｜执行层：✓消费 |
| 10 | [10-startFacing.md](10-startFacing.md) | startFacing | 侧：act｜职责：算法应产出｜执行层：✓消费 |
| 11 | [11-endFacing.md](11-endFacing.md) | endFacing | 侧：act｜职责：算法应产出｜执行层：✓消费 |
| 12 | [12-path.md](12-path.md) | path | 侧：act｜职责：算法应产出｜执行层：✓消费 |
| 13 | [13-position.md](13-position.md) | position | 侧：act｜职责：算法应产出｜执行层：✓消费 |
| 14 | [14-target.md](14-target.md) | target | 侧：act｜职责：算法应产出｜执行层：✓消费 |
| 15 | [15-handProps.md](15-handProps.md) | handProps | 侧：act｜职责：算法应产出｜执行层：✓消费 |
| 16 | [16-variant.md](16-variant.md) | variant | 侧：act｜职责：算法应产出｜执行层：✓消费 |
| 17 | [17-category.md](17-category.md) | category | 侧：act｜职责：派生｜执行层：✓消费 |
| 18 | [18-oneshot.md](18-oneshot.md) | oneshot | 侧：act｜职责：派生｜执行层：✓消费 |
| 19 | [19-animState.md](19-animState.md) | animState | 侧：act｜职责：派生｜执行层：✓消费 |
| 20 | [20-label.md](20-label.md) | label | 侧：act｜职责：派生｜执行层：✓消费 |
| 21 | [21-speed.md](21-speed.md) | speed | 侧：act｜职责：派生｜执行层：✓消费 |
| 22 | [22-id.md](22-id.md) | id | 侧：both｜职责：内部｜执行层：✓消费 |
| 23 | [23-nodeId.md](23-nodeId.md) | nodeId | 侧：both｜职责：内部｜执行层：✓消费 |
| 24 | [24-seqGroup.md](24-seqGroup.md) | seqGroup | 侧：act｜职责：内部｜执行层：✓消费 |
| 25 | [25-triggers.md](25-triggers.md) | triggers | 侧：act｜职责：内部｜执行层：✓消费（实测为断） |
| 26 | [26-attachTo.md](26-attachTo.md) | attachTo | 侧：cam｜职责：内部｜执行层：✓消费（实测为数据归位） |

## 镜头侧字段（行27-57）

| 行 | 文件 | 字段 | 侧 | 职责 | 执行层 |
|---:|---|---|---|---|---|
| 27 | [27-shotType.md](27-shotType.md) | shotType | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 28 | [28-view.md](28-view.md) | view | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 29 | [29-subject.md](29-subject.md) | subject | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 30 | [30-over.md](30-over.md) | over | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 31 | [31-anchor.md](31-anchor.md) | anchor | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 32 | [32-lens.md](32-lens.md) | lens | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 33 | [33-support.md](33-support.md) | support | 侧：cam｜职责：算法应产出｜执行层：✓消费（实测条件） |
| 34 | [34-relation.md](34-relation.md) | relation | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 35 | [35-rig.md](35-rig.md) | rig | 侧：cam｜职责：算法应产出｜执行层：△条件 |
| 36 | [36-rigParams.md](36-rigParams.md) | rigParams | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 37 | [37-azimuth.md](37-azimuth.md) | azimuth | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 38 | [38-distance.md](38-distance.md) | distance | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 39 | [39-elevation.md](39-elevation.md) | elevation | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 40 | [40-azimuthEnd.md](40-azimuthEnd.md) | azimuthEnd | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 41 | [41-distanceEnd.md](41-distanceEnd.md) | distanceEnd | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 42 | [42-elevationEnd.md](42-elevationEnd.md) | elevationEnd | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 43 | [43-launchAz.md](43-launchAz.md) | launchAz | 侧：cam｜职责：算法应产出｜执行层：⇄换算 |
| 44 | [44-launchAzEnd.md](44-launchAzEnd.md) | launchAzEnd | 侧：cam｜职责：算法应产出｜执行层：⇄换算 |
| 45 | [45-group.md](45-group.md) | group | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 46 | [46-subjects.md](46-subjects.md) | subjects | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 47 | [47-radius.md](47-radius.md) | radius | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 48 | [48-height.md](48-height.md) | height | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 49 | [49-startAngle.md](49-startAngle.md) | startAngle | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 50 | [50-offset.md](50-offset.md) | offset | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 51 | [51-center.md](51-center.md) | center | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 52 | [52-to.md](52-to.md) | to | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 53 | [53-lookAt.md](53-lookAt.md) | lookAt | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 54 | [54-heightBias.md](54-heightBias.md) | heightBias | 侧：cam｜职责：算法应产出｜执行层：✓消费 |
| 55 | [55-easing.md](55-easing.md) | easing | 侧：cam｜职责：算法应产出｜执行层：✗无 |
| 56 | [56-trajectory.md](56-trajectory.md) | trajectory | 侧：cam｜职责：算法应产出｜执行层：✗无 |
| 57 | [57-isMovement.md](57-isMovement.md) | isMovement | 侧：cam｜职责：算法应产出｜执行层：△条件 |

## 引擎专属字段（行58-62）

| 行 | 文件 | 字段 | 侧 | 职责 | 执行层 |
|---:|---|---|---|---|---|
| 58 | [58-poseKeyframes.md](58-poseKeyframes.md) | poseKeyframes | 侧：act｜职责：引擎专属｜执行层：✓消费 |
| 59 | [59-poseMoves.md](59-poseMoves.md) | poseMoves | 侧：act｜职责：引擎专属｜执行层：✓消费 |
| 60 | [60-previewStart.md](60-previewStart.md) | previewStart | 侧：act｜职责：引擎专属｜执行层：✓消费 |
| 61 | [61-previewEnd.md](61-previewEnd.md) | previewEnd | 侧：act｜职责：引擎专属｜执行层：✓消费 |
| 62 | [62-transitionEasing.md](62-transitionEasing.md) | transitionEasing | 侧：act｜职责：引擎专属｜执行层：✓消费（登记为拒绝表死字段） |

## 补写篇（不在 62 行表内）

| 行 | 文件 | 字段 | 侧 | 职责 | 执行层 |
|---:|---|---|---|---|---|
| 63 | [63-lane.md](63-lane.md) | lane | 侧：cam｜职责：组合机位｜执行层：✓消费（仅 `camera_cut`） |
| 64 | [64-characterId.md](64-characterId.md) | characterId | 侧：both｜职责：派生镜像（拒绝写入）｜执行层：✗零消费 |
| 65 | [65-copyOf.md](65-copyOf.md) | copyOf | 侧：cam｜职责：组合机位（副本来源）｜执行层：✓消费（仅 `camera_cut`） |

## 配套文件

- [00-写作模式规范.md](00-写作模式规范.md) — 强制写作规范
- [99-验收表-62x12格映射.md](99-验收表-62x12格映射.md) — 744格→手册章节映射

## 关键断链字段速查

| 字段 | 断链位置 | 手册 |
|---|---|---|
| blend2d | node无落点，白名单有 | [06](06-blend2d.md) |
| trajectory | **不在白名单**，无执行消费者(S5) | [56](56-trajectory.md) |
| easing | 导入不落，仅converge读(S6) | [55](55-easing.md) |
| to/lookAt | move必需，算法从不产出(S1) | [52](52-to.md)/[53](53-lookAt.md) |
| speed | node零赋值，全链路孤儿(P18) | [21](21-speed.md) |
| transition | pose事件不搬运，恒走0.35兜底 | [08](08-transition.md) |
| previewStart/End | 全仓无读取点 | [60](60-previewStart.md)/[61](61-previewEnd.md) |
| transitionEasing | 拒绝表死字段，全仓零消费 | [62](62-transitionEasing.md) |
| lane | 挂载镜头路径不搬；非 `cut` 类型死写；`0` 不序列化 | [63](63-lane.md) |
| characterId | 拒绝表；纯派生镜像，全仓零消费（连读点都没有） | [64](64-characterId.md) |
| copyOf | 第三态（N-04 刻意不收白名单/拒绝表）；挂载 entry 写而不搬 | [65](65-copyOf.md) |

