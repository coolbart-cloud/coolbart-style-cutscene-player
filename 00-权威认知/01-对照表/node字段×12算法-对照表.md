# node 字段 × 12 算法 · 权威对照表（机器生成）

> **本表的地位**：`00-权威认知/` 的**主索引**。其他认知文件（CLI 手册 / 规格书 / 程序文件卡）按本表的行与列挂载。
> 生成器：`盒子剪辑台/判据/Q237-matrix.mjs`｜字段清单：F数组硬编码76项 = Q162 现值 75 项 + trajectory（Q162 快照未收录，代码已有 `cam.trajectory` 落点；第59轮P0 已移出 NO_LAND。2026-11-09 六相机字段入表；第104轮 +anchorEnd；启动时断言集合一致）
> 语料：故事 / 自由文本分镜 / 满配宏 各一份（固定，可复跑）｜生成时间：2026-12-17T06:45:18
> **本次生成 api 列的 LLM 能力：可用（api 列 = LLM 抽样）**

## 0. 直接回答：这张表现在能填到什么程度

**76 行 × 12 列 = 912 格，全部有值，没有一个空格。** 但"有值"分三档，能当判据用的只有第一档：

| 档 | 含义 | 格数 | 占比 | 能不能用来约束代码 |
|---|---|---:|---:|---|
| **A 双证** | 实测语料里出现 + 代码证实落 node / 被执行 | **101** | 11.1% | ✅ 可以，作为"已对齐"的基线 |
| **B 代码可证** | 载体格式**能**写该键，但样本未产出（o）——需代码级确认真缺口 vs 样本未触发 | 303 | 33.2% | ⚠ 可以当**待排查清单**，不能直接当「算法缺口」 |
| **C 载体不承载** | 该路径输出物没有这个结构化位（·） | 508 | 55.7% | ✅ 可以，作为"不必补"的依据 |

- 只看「算法应产出」的字段（696 格）：**已产出 88 格（12.6%）**、**样本未产出 274 格（39.4%，= 待排查清单，需代码级确认）**、载体装不下 334 格。
- **真正端到端跑通的（E）只有 80 格（8.8%）**，其中 local 侧 46 格（确定性可复现），api 侧 34 格（单次抽样）。
- **落地但不被执行消费的（L）9 格；产出了但落地丢的（G）0 格**——这两类是真缺陷，不是缺口。

> 换句话说：**这张表今天已经能把"该补什么"和"补了也没用"分开**，但"补完是否真跑通"仍需逐字段端到端探针（B→A 升级），
> 那部分是下一轮的工作量，不是文字工作。

## 图例

> **读法**：`o` = 样本未产出（载体能写但**本轮语料**没触发，**需代码级确认是真缺口还是样本未触发**）；`G` = 产出了但 node 落地丢；`L` = 落地了但执行器不消费；`E` = 端到端通了；`·` = 该路径输出物没有这个结构化位。
> ★ 落地分层（第59轮 P0 重校，逐字段扫写入点）：NO_LAND 现只剩 `characterId`（派生镜像，拒绝表写了必丢）。`trajectory` 有落点（macro-system.js:585）但执行层零消费 ⇒ 封顶 L；`blend2d` 落点 + 对称回搬 + 执行全通 ⇒ 可到 E；`easing` 仅汇流族条件消费 ⇒ 封顶 L；`isMovement` 挂载路径被 buildMacro 重算覆盖。

| 码 | 含义 |
|---|---|
| **E** | 端到端执行：产出 → 落 node → 执行器消费 |
| **L** | 已落 node，但执行器不消费 / 条件消费 |
| **G** | 已产出（文本里有），但 node 落地丢失 |
| **S** | 分镜列专用：已产出（有槽位且有值），须再经 2→3 才能落地 |
| **o** | 载体格式**能**承载，但样本未产出（需代码级确认：真缺口 or 样本未触发） |
| **·** | 载体不承载（该路径输出物没有这个结构化位） |


## 载体分类（实测首行，决定每列能填到哪一层）

| 列 | 载体 | 产出首行（实测） |
|---|---|---|
| 1→2 local | 分镜语法 | `[场景] 村庄 \| 夜晚` |
| 1→2 api | 宏语法 | `[场景] interior \| 情绪基调：从轻松到紧张 \| 时间/光线：夜晚` |
| 1→3 local | 宏语法 | `[场景]` |
| 1→3 api | 宏语法 | `[场景]` |
| 2→1 local | 自然语言 | `英雄走进场景，降镜，画面拉开，展现开阔环境，从高处俯瞰。` |
| 2→1 api | 自然语言 | `草原上的相对一礼` |
| 2→3 local | 宏语法 | `[场景]` |
| 2→3 api | 宏语法 | `[场景]` |
| 3→1 local | 自然语言 | `故事发生在city，日间、clear、薄雾弥漫。` |
| 3→1 api | 自然语言 | `故事发生在city（日间，clear，薄雾）。英雄坐下，英雄面向，画面拉开，展现开阔环境，从` |
| 3→2 local | 分镜语法 | `场景：city（日间，clear，薄雾）` |
| 3→2 api | 宏语法 | `场景：city（日间，clear，薄雾）` |

> ★ **格式契约缺陷**：api 的 `1→2` / `3→2` 名义上是「分镜」，实际渲染出的是**宏语法**（`renderStoryboard` 输出 `[镜头] 0: cut shot=…`）。
> 与 local 的 `镜头N (a-b s)：景别·视角 | …` **互不认**——`parseShotLine` 不认 `0: cut`，`parseBlocks` 不认 `镜头N (`。⇒ 同一个「2」在两种模式下是两种语言。

> ★★ **api 列是抽样，不是契约**：同一输入连跑 3 次 `story_to_macro`，产出键数 **11 / 11 / 8**；
> `face_start` / `face_end` / `path` 三次不同定。⇒ **api 列只能读作「可能产出集」**，不能冻结成期望值；
> local 列是确定性算法，可作契约。

## 主表

| # | 字段 | 侧 | 职责 | 执行层 | 1→2<br>local | 1→2<br>api | 1→3<br>local | 1→3<br>api | 2→1<br>local | 2→1<br>api | 2→3<br>local | 2→3<br>api | 3→1<br>local | 3→1<br>api | 3→2<br>local | 3→2<br>api |
|---:|---|---|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| 1 | `type` | both | 算法应产出 | ✓消费 | **S** | **o** | **E** | **E** | · | · | **E** | **E** | · | · | **S** | **o** |
| 2 | `time` | both | 算法应产出 | ✓消费 | **S** | **o** | **E** | **E** | · | · | **E** | **E** | · | · | **S** | **o** |
| 3 | `duration` | both | 算法应产出 | ✓消费 | **S** | **o** | **E** | **E** | · | · | **E** | **E** | · | · | **S** | **o** |
| 4 | `intensity` | act | 算法应产出 | ✓消费 | · | **o** | **E** | **o** | · | · | **E** | **o** | · | · | · | **o** |
| 5 | `blend` | act | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 6 | `blend2d` | act | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 7 | `joints` | act | 算法应产出 | △条件 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 8 | `transition` | act | 算法应产出 | △条件 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 9 | `facing` | act | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 10 | `startFacing` | act | 算法应产出 | △条件 | · | **o** | **o** | **L** | · | · | **o** | **L** | · | · | · | **o** |
| 11 | `endFacing` | act | 算法应产出 | △条件 | · | **o** | **o** | **L** | · | · | **o** | **L** | · | · | · | **o** |
| 12 | `path` | act | 算法应产出 | ✓消费 | · | **o** | **E** | **E** | · | · | **o** | **E** | · | · | · | **o** |
| 13 | `position` | act | 算法应产出 | △条件 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 14 | `target` | both | 算法应产出 | △条件 | · | **o** | **L** | **L** | · | · | **E** | **o** | · | · | · | **o** |
| 15 | `handProps` | act | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 16 | `variant` | act | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 17 | `category` | act | 派生 | ✓消费 | · | · | · | · | · | · | · | · | · | · | · | · |
| 18 | `oneshot` | act | 派生 | ✓消费 | · | · | · | · | · | · | · | · | · | · | · | · |
| 19 | `animState` | act | 派生 | ✓消费 | · | · | · | · | · | · | · | · | · | · | · | · |
| 20 | `label` | act | 派生 | ✓消费 | · | · | · | · | · | · | · | · | · | · | · | · |
| 21 | `speed` | act | 派生 | ✗无 | · | **o** | **L** | **L** | · | · | **o** | **L** | · | · | · | **o** |
| 22 | `id` | both | 内部 | ✓消费 | · | **E** | **E** | **E** | · | · | **E** | **E** | · | · | · | **o** |
| 23 | `nodeId` | both | 内部 | ✓消费 | · | **E** | **E** | **E** | · | · | **E** | **E** | · | · | · | **o** |
| 24 | `seqGroup` | act | 内部 | △条件 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 25 | `triggers` | act | 内部 | ✓消费 | · | · | · | · | · | · | · | · | · | · | · | · |
| 26 | `attachTo` | cam | 内部 | △条件 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 27 | `shotType` | cam | 算法应产出 | ✓消费 | **S** | **o** | **E** | **E** | · | · | **E** | **E** | · | · | **S** | **o** |
| 28 | `view` | cam | 算法应产出 | ✓消费 | **S** | **o** | **E** | **E** | · | · | **E** | **E** | · | · | **S** | **o** |
| 29 | `subject` | cam | 算法应产出 | ✓消费 | · | **E** | **E** | **E** | · | · | **E** | **o** | · | · | · | **o** |
| 30 | `over` | cam | 算法应产出 | ✓消费 | · | **o** | **E** | **E** | · | · | **E** | **o** | · | · | · | **o** |
| 31 | `anchor` | cam | 算法应产出 | ✓消费 | · | **o** | **E** | **E** | · | · | **E** | **o** | · | · | · | **o** |
| 32 | `anchorEnd` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 33 | `lens` | cam | 算法应产出 | ✓消费 | · | **E** | **o** | **E** | · | · | **o** | **o** | · | · | · | **o** |
| 34 | `support` | cam | 算法应产出 | ✓消费 | · | **o** | **E** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 35 | `relation` | cam | 算法应产出 | ✓消费 | · | **o** | **E** | **E** | · | · | **o** | **o** | · | · | · | **o** |
| 36 | `rig` | cam | 算法应产出 | ✓消费 | · | **o** | **E** | **o** | · | · | **E** | **o** | · | · | · | **o** |
| 37 | `rigParams` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 38 | `azimuth` | cam | 算法应产出 | ✓消费 | · | **o** | **E** | **E** | · | · | **E** | **o** | · | · | · | **o** |
| 39 | `distance` | cam | 算法应产出 | ✓消费 | **S** | **o** | **E** | **E** | · | · | **E** | **o** | · | · | **o** | **o** |
| 40 | `elevation` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 41 | `azimuthEnd` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 42 | `distanceEnd` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 43 | `elevationEnd` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 44 | `launchAz` | cam | 算法应产出 | ⇄换算 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 45 | `launchAzEnd` | cam | 算法应产出 | ⇄换算 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 46 | `group` | cam | 算法应产出 | ✓消费 | · | **o** | **E** | **E** | · | · | **E** | **o** | · | · | · | **o** |
| 47 | `subjects` | cam | 算法应产出 | ✓消费 | · | **o** | **E** | **E** | · | · | **E** | **o** | · | · | · | **o** |
| 48 | `radius` | cam | 算法应产出 | ✓消费 | · | **o** | **E** | **E** | · | · | **E** | **o** | · | · | · | **o** |
| 49 | `height` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 50 | `startAngle` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 51 | `offset` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 52 | `center` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 53 | `to` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 54 | `lookAt` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 55 | `heightBias` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 56 | `easing` | cam | 算法应产出 | △条件 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 57 | `trajectory` | cam | 算法应产出 | ✗无 | **S** | **o** | **o** | **o** | · | · | **o** | **o** | · | · | **o** | **o** |
| 58 | `isMovement` | cam | 算法应产出 | △条件 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 59 | `characterId` | act | 派生 | ✗无 | · | · | · | · | · | · | · | · | · | · | · | · |
| 60 | `copyOf` | cam | 算法应产出 | ✓消费 | · | **o** | **E** | **E** | · | · | **E** | **o** | · | · | · | **o** |
| 61 | `fov` | cam | 算法应产出 | ✓消费 | · | **o** | **E** | **E** | · | · | **E** | **o** | · | · | · | **o** |
| 62 | `framex` | cam | 算法应产出 | ✓消费 | · | **o** | **E** | **E** | · | · | **E** | **o** | · | · | · | **o** |
| 63 | `lane` | cam | 算法应产出 | ✓消费 | · | **o** | **E** | **E** | · | · | **E** | **o** | · | · | · | **o** |
| 64 | `propOverrides` | act | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 65 | `side` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 66 | `endAngle` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 67 | `revolutions` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 68 | `shakeAmp` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 69 | `shakeFreq` | cam | 算法应产出 | ✓消费 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 70 | `recipe` | cam | 内部 | △条件 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 71 | `convergeId` | cam | 内部 | △条件 | · | **o** | **o** | **o** | · | · | **o** | **o** | · | · | · | **o** |
| 72 | `poseKeyframes` | act | 引擎专属 | ✓消费 | · | · | · | · | · | · | · | · | · | · | · | · |
| 73 | `poseMoves` | act | 引擎专属 | ✓消费 | · | · | · | · | · | · | · | · | · | · | · | · |
| 74 | `previewStart` | act | 引擎专属 | ✓消费 | · | · | · | · | · | · | · | · | · | · | · | · |
| 75 | `previewEnd` | act | 引擎专属 | ✓消费 | · | · | · | · | · | · | · | · | · | · | · | · |
| 76 | `transitionEasing` | act | 引擎专属 | ✗无 | · | · | · | · | · | · | · | · | · | · | · | · |

## 填充度

| 指标 | 数值 |
|---|---|
| 行数（node 字段） | 76 |
| 列数（算法） | 12 |
| 总格数 | 912 |
| E(local 确定性) | 46（5.0%，可复现、可作契约） |
| E(api 抽样) | 34（3.7%，单次抽样可能产出，非契约） |
| L | 9（1.0%） |
| G | 0（0.0%） |
| S | 12（1.3%） |
| o | 303（33.2%） |
| · | 508（55.7%） |
| 「算法应产出」行数 × 列 | 696 |
| 其中已产出（S/G/L/E） | 88（12.6%） |
| 其中可承载但未产出（o，待补） | 274（39.4%） |

## 证据强度（这张表现在能信到什么程度）

| 级别 | 含义 | 格数 | 占比 | 升级条件 |
|---|---|---:|---:|---|
| **A 双证** | 实测语料出现 + 代码证实落地/执行 | 101 | 11.1% | 已可作判据 |
| **B 代码可证** | 载体格式能写该键，但本语料未产出（o） | 303 | 33.2% | 需逐字段造输入实测一次 → 可升 A/G |
| **C 载体不承载** | 该路径输出物没有这个结构化位（·） | 508 | 55.7% | 不需要升级（结构性 N/A） |

> **结论**：表面 912 格**全部有值**（无空格）；但**能当判据用的只有 A 级 101 格**。
> B 级 303 格是「代码说它写得出来，但没见它写过」——这正是下一轮要逐字段实测补齐的部分。
> 68 行元数据（职责/执行层）来自代码实读定位；其中 20 行经 Q238 真实播放实测、4 行（endAngle/revolutions/shakeAmp/shakeFreq）经 Wave2B 验证段实测（`_方块世界-过程归集/批量导出实施-20261108/手册/修正报告-Wave2B-orbit与shake.md:125-136` ALL PASS）、2 行（recipe/convergeId）经 Wave1A 宏语言往返实测（同目录 `修正报告-Wave1A-recipe断链.md:248-270`），其余 42 行为代码推断（未播放），不得当作已端到端验证。

## 逐列缺口（只统计「算法应产出」的字段）

| 列 | E 通 | L 落地未消费 | G 落地丢 | S 分镜已产出 | o 未产出 | · 载体不承载 |
|---|---:|---:|---:|---:|---:|---:|
| 1→2 local | 0 | 0 | 0 | 7 | 0 | 51 |
| 1→2 api | 2 | 0 | 0 | 0 | 56 | 0 |
| 1→3 local | 22 | 1 | 0 | 0 | 35 | 0 |
| 1→3 api | 20 | 3 | 0 | 0 | 35 | 0 |
| 2→1 local | 0 | 0 | 0 | 0 | 0 | 58 |
| 2→1 api | 0 | 0 | 0 | 0 | 0 | 58 |
| 2→3 local | 20 | 0 | 0 | 0 | 38 | 0 |
| 2→3 api | 6 | 2 | 0 | 0 | 50 | 0 |
| 3→1 local | 0 | 0 | 0 | 0 | 0 | 58 |
| 3→1 api | 0 | 0 | 0 | 0 | 0 | 58 |
| 3→2 local | 0 | 0 | 0 | 5 | 2 | 51 |
| 3→2 api | 0 | 0 | 0 | 0 | 58 | 0 |

### 每条算法的「未产出」字段名单（o）

> 这些是该算法**格式上完全能写、但实际没写**的 node 参数——补全清单的直接来源。

- **1→2 local**（分镜载体，槽位仅 4 个）：已产出 type time duration shotType view distance trajectory｜未产出 （无）
- **1→2 api**（56 项）：type time duration intensity blend blend2d joints transition facing startFacing endFacing path position target handProps variant shotType view over anchor anchorEnd support relation rig rigParams azimuth distance elevation azimuthEnd distanceEnd elevationEnd launchAz launchAzEnd group subjects radius height startAngle offset center to lookAt heightBias easing trajectory isMovement copyOf fov framex lane propOverrides side endAngle revolutions shakeAmp shakeFreq
- **1→3 local**（35 项）：blend blend2d joints transition facing startFacing endFacing position handProps variant anchorEnd lens rigParams elevation azimuthEnd distanceEnd elevationEnd launchAz launchAzEnd height startAngle offset center to lookAt heightBias easing trajectory isMovement propOverrides side endAngle revolutions shakeAmp shakeFreq
- **1→3 api**（35 项）：intensity blend blend2d joints transition facing position handProps variant anchorEnd support rig rigParams elevation azimuthEnd distanceEnd elevationEnd launchAz launchAzEnd height startAngle offset center to lookAt heightBias easing trajectory isMovement propOverrides side endAngle revolutions shakeAmp shakeFreq
- **2→1 local**：不适用（产出为故事文本，无结构化参数位）
- **2→1 api**：不适用（产出为故事文本，无结构化参数位）
- **2→3 local**（38 项）：blend blend2d joints transition facing startFacing endFacing path position handProps variant anchorEnd lens support relation rigParams elevation azimuthEnd distanceEnd elevationEnd launchAz launchAzEnd height startAngle offset center to lookAt heightBias easing trajectory isMovement propOverrides side endAngle revolutions shakeAmp shakeFreq
- **2→3 api**（50 项）：intensity blend blend2d joints transition facing position target handProps variant subject over anchor anchorEnd lens support relation rig rigParams azimuth distance elevation azimuthEnd distanceEnd elevationEnd launchAz launchAzEnd group subjects radius height startAngle offset center to lookAt heightBias easing trajectory isMovement copyOf fov framex lane propOverrides side endAngle revolutions shakeAmp shakeFreq
- **3→1 local**：不适用（产出为故事文本，无结构化参数位）
- **3→1 api**：不适用（产出为故事文本，无结构化参数位）
- **3→2 local**（分镜载体，槽位仅 4 个）：已产出 type time duration shotType view｜未产出 distance trajectory
- **3→2 api**（58 项）：type time duration intensity blend blend2d joints transition facing startFacing endFacing path position target handProps variant shotType view subject over anchor anchorEnd lens support relation rig rigParams azimuth distance elevation azimuthEnd distanceEnd elevationEnd launchAz launchAzEnd group subjects radius height startAngle offset center to lookAt heightBias easing trajectory isMovement copyOf fov framex lane propOverrides side endAngle revolutions shakeAmp shakeFreq

## 结构性结论（从表里读出来的五件事）

1. **32 个字段本次样本零产出**：所有承载宏语法的列（1→2 api / 1→3 local / 1→3 api / 2→3 local / 2→3 api / 3→2 api）在本次固定语料×api单次抽样下未产出——
   `blend` `blend2d` `joints` `transition` `facing` `position` `handProps` `variant` `anchorEnd` `rigParams` `elevation` `azimuthEnd` `distanceEnd` `elevationEnd` `launchAz` `launchAzEnd` `height` `startAngle` `offset` `center` `to` `lookAt` `heightBias` `easing` `trajectory` `isMovement` `propOverrides` `side` `endAngle` `revolutions` `shakeAmp` `shakeFreq`。（非永久缺口，需多样本复测；换语料会改变此名单）
2. **落地分层（第59轮 P0 重校）**：NO_LAND 只剩 `characterId`（派生镜像，拒绝表写了必丢）。`trajectory` 落点在 `macro-system.js:585`、序列化在 `:973-974`、展示层 trajByTime 有读点，**执行层零消费** ⇒ 封顶 L；`blend2d` 写入 + 回搬 + `setMoveBlend2D` 执行全通 ⇒ 不再封顶；`easing` 仅汇流族条件消费（cam-param-guard.js:352）；`isMovement` 挂载路径被 buildMacro 重算覆盖。
3. **「2」层在两种模式下是两种语言**：local 出 `镜头N (a-b s)：景别·视角 | …`，api 出 `[场景] type=` + `[镜头] 0: cut shot=`；`parseShotLine` 与 `parseBlocks` 互不认。⇒ 12 条路径**不能自由组合**。
4. **主体键不归一**：`subject`（cut/shot/rig）／`target`（follow/face）／`group+subjects`（converge）／`offset`（orbit 变体）。算法用 `target` 写 cut 就整段失效（第236轮 S2 实测：机位 x 全 0）。
5. **门禁不查可播性**：`lintMacro` 6 条语法检查，对含必炸点的宏返回 `[]`；执行层 `try/catch` 吞错。⇒ 表里 G/L 两类缺陷**永远不会让回归变红**。

## 如实登记（这张表现在还不能声称什么）

- **api 8 列是 LLM 抽样，不是契约**：同一输入连跑 3 次 `story_to_macro`，产出 **11 / 11 / 8** 键，`face_start / face_end / path` 三次不同定。⇒ api 列只能读作「可能产出集」。**api 列的 E 格是单次抽样可能产出，不是端到端对齐契约；可作契约的 E 仅 local 侧确定性格。**
- **facing/startFacing/endFacing 值域断裂**：解析器 `macro-system.js:436/:438/:439` 只吃数字弧度，api 常产出 `face=north`/`face_start=south`/`face=B` 等方向词或角色符号，被静默丢弃。⇒ 这三字段 api 列不升 E（最多 L）。
- **每列只用 1 组语料**（故事×1 / 分镜×1 / 宏×1）。换语料会改变 B 档（o）的数量；local 列 E/G/L 由代码路径决定不随语料变，但 **api 列 E 来自单次 LLM 抽样，会随抽样抖动**。
- **`o` 的判据是「载体能写」**，来自解析器代码（`parseCameraLine` 34 键 / `parseActionLine` 18 键 / 分镜 4 槽），**没有逐字段造输入验证过**。这是 B→A 升级的工作量。
- **未覆盖**：浏览器按钮点击后的窗口回填、CLI 端到端、小地图/六方投影面。本表只覆盖「算法 → 宏/分镜文本 → node → 执行器」主链。
- **`isMovement` 的 ✗/△ 不要误读**：它作为 node 字段无落点，但挂载镜头的 isMovement 由 `action.type` 重导出，功能不缺。

## 维护契约（当权威文件用的规则）

### 口径对照（58 / 68 / 75 / 76）

| 口径 | 含义 | 数量 | 事实源 |
|---|---|---:|---|
| 58 | CLI护栏白名单现值 = CAM_NODE_FIELD_WHITELIST（四来源①②③④并集；含 Wave2B 六键；第104轮 +anchorEnd；第66轮时为 47） | 58 | `cam-param-guard.js` CAM_NODE_FIELD_WHITELIST |
| 68 | CLI护栏写入口 = 白名单58 ∪ 拒绝表10 | 68 | `cam-param-guard.js` CAM_NODE_FIELD_UNION |
| 75 | Q162代码实读 node 字段全集（含 inNodeWrite=false 的镜像/旁路字段） | 75 | `Q162-snapshot.json` fields[]（第104轮 anchorEnd 入集） |
| 76 | 权威表行集 = 75 + trajectory（Q162 未收录；代码侧 `macro-system.js` 有写入点，执行层零消费） | 76 | 本表F数组（启动断言与Q162差集恰为 trajectory） |

差集：76 有 75 无 = `trajectory`；75 有 58 无 = 17 项（poseKeyframes/poseMoves/previewStart/previewEnd 引擎专属 4 项 + id/nodeId/label/triggers/category/oneshot/animState/characterId/speed/transitionEasing 派生与主键 9 项 + 第61~64轮补行的 copyOf/propOverrides/side/seqGroup 4 项；anchorEnd 同时在 Q162 与白名单内，不进此差集）。三口径服务不同问题（写入门/落点数/权威行集），互不矛盾。

### 排除字段登记

| 字段 | 处置 | 证据 |
|---|---|---|
| `characterId` | **已入表**（第66轮 L47-D）：Q162 已收录，行集不再排除；标 D/derived/exec=1（派生镜像，写了必丢） | 写入 `cut-player.js:886/:2576`；拒绝表 `cam-param-guard.js:28` |

### 规则

1. **行集冻结**：76 行 = Q162 现值 75 项 + trajectory（Q162 快照未收录，代码已有落点）。新增字段必须同时给出「侧 / 职责 / 执行层 / 宏拼写 / 分镜槽位」五项，缺一项不许进表。
2. **载体必须实测**：每列首行由生成器实跑打印（见上「载体分类」），不得手填。
3. **E 格必须有端到端证据**：E = 产出→落 node→执行器消费；local 列 E 可作契约（确定性可复现）；**api 列 E 是单次抽样可能产出，不是契约**，不得当作已端到端对齐的证据。upgrade() 对 exec=3（△条件）一律不升 E，对值域断裂字段（facing/startFacing/endFacing）api 列不升 E。
4. **生成器自检**：行数 76 / 空列 / local E 格数不下降 / NO_LAND 宏列不升 E / NO_LAND ∩ 真实赋值写入点 = ∅ / F集合与Q162一致性（∪{trajectory}）/ 拒绝表死字段不得标exec=4，**七项**任一 FAIL 即视为表已失真，不得引用。
