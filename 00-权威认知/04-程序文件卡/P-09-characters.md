# P-09 · `js/characters.js` — 角色体素模型 + 静态姿态平滑过渡

> **程序文件**：`盒子剪辑台/js/characters.js`（2597 行）
> **为什么补这张卡**：8 张原位卡只覆盖「镜头—宏—执行—转换」四链，没有一张覆盖**角色姿态引擎**。而 `applyPose` 的平滑过渡是本工作台的核心成果，`cut-player.html` 三个 import 模块之一就是它。第 4 轮完整性核验按代码实读补建。

## 1. 因何而存在

它把「动作节点的 `joints`」变成画面上的角色姿势。链路是：

```
动作节点 { type:'pose', joints:{...}, transition? }
   ↓ cinematic.js 的 character_pose 分支
char.applyPose(joints, { transition })
   ↓ 有 transition 走插值，无则瞬切
POSE_JOINT_MAP → 各关节 Object3D 的 rotation
```

**没有它，`joints` 字段就是死数据**：`07-Node手册/07-joints.md` 写的 18 关节对象，全靠这个文件落到模型上。

## 2. 对外契约

| 符号 | 位置 | 作用 |
|---|---|---|
| `POSE_JOINT_MAP` | `L:28` | 18 个关节名 → 模型节点名的映射表。`applyPose` 与 `_applyPoseJoints` 共用 |
| `class VoxelCharacter` | `L:114` | 一个角色实例 |
| `applyPose(joints, opts)` | `L:1929` | 定格姿态。`opts.transition` 秒数，>0 走平滑进入。**返回命中关节数** |
| `clearPose(opts)` | `L:1966` | 退出定格，回到动态动画。`opts.transition`>0 走平滑退出 |
| `_applyPoseJoints(joints)` | 由 `L:1951` 调用 | 瞬切写入各关节 rotation |
| `_updatePoseTransition(dt)` | 在 `L:1512` 的每帧更新里调用 | 推进过渡插值，phase 为 `enter`/`leave` |
| `_buildDefaultTransitionConfig()` | `L:405` | 动画状态机的默认过渡时长配置（按动作类别分档） |
| `TransitionBlender` / `PoseSnapshot` | 由 `L:12` 从过渡库导入 | 姿态插值算法。姿态过渡与动画状态机**同源**，不是两套实现 |

## 3. 平滑过渡的两条路径

`applyPose` 的 `transition > 0` 分支（`L:1936-1949`）建立 `_poseTransition = {from, to, elapsed, duration, easing:'easeInOutCubic', phase:'enter'}`，其中 `from` 是 `PoseSnapshot.capture(this)` 抓的**当前姿态**。`transition = 0` 则走 `_applyPoseJoints` 瞬切，并把 `_poseTransition` 置空。

`clearPose` 的 `transition > 0` 分支把 `to` 设为 `null`：**`null` 表示目标是动态动画的 idle 基准**，不是「归零」。过渡完成后才真正关闭 `poseMode`。这条语义容易读错，改的时候不要把它当成 `to = 全零`。

调用侧的兜底值在 `js/cinematic.js:1643` 附近：`action.transition` 是数字且 `>= 0` 就用它，否则 **0.35 秒**。所以 `transition` 字段缺失时不是瞬切，是 0.35 秒平滑。

## 4. 改它会波及什么

- **`07-Node手册/07-joints.md`**（18 关节名与值域）、`08-transition.md`（过渡时长语义）。
- `04-程序文件卡/P-02-cinematic.md`：`character_pose` 分支是唯一调用点。
- 被 import 的 5 个模块：`cut-player.js`、`game.js`、`playback-test.js`、`pose-preview.js`、`studio.js`。改 `applyPose` 签名会让这 5 处一起受影响。
- `pose-studio.html` / `pose-studio-dual.html` 的姿态预览走 `pose-preview.js`，它自己有一份同名 `applyPose`（`L:288`），**不是**本文件的方法，别混。

## 5. 已知缺陷

- **每次 `applyPose` 都 `console.log`**（`L:1963`）。批量落姿态时会刷屏，调试有用、生产是噪声。
- **过渡期间 `poseMode` 已为 `true`**（`L:1933` 先置位再插值）。若此时外部读 `poseMode` 判断「是否已定格」，会读到「过渡中」也返回 true。
- **`transition` 的默认值在两个文件里各写一份**：`characters.js` 缺省 0（瞬切），`cinematic.js` 缺省 0.35（平滑）。同一个字段，两层默认值不同。改默认值必须同时改两处。
- `previewStart` / `previewEnd` 与本文件无关，它们的断链在 `08-工作台层次总图.md` L4 已登记（全仓无读取点）。
