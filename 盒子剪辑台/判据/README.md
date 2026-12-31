# 判据目录（`盒子剪辑台/判据`）

> **职能**：所有「改产品代码会不会坏」的判定都在这里。不是过程产物仓，也不是报告仓。
> **唯一权威**：`manifest.json`。本文件由 `gen-index.mjs` 生成，**手改无效**。
> **入口**：`node 判据/run.mjs --offline` ｜ **自检**：`node 判据/check.mjs` ｜ 本文件重生成：`node 判据/gen-index.mjs`

## 0 13 条规则

1. 本目录只放两类东西：可执行断言脚本，与脚本读取的基准。过程产物（.out / 结果 json / 日志 / 备份 / 浏览器 profile）一律不落盘、不入库。
2. 判据的唯一权威是本文件。文档引用判据一律写 id（如 P294-converge-magnet）+ 基线数字，不写文件路径、不写 .out、不写行号。
3. 基准必须能被生成器重算（reproducible=true），或显式标为冻结（reproducible=false）。缺的基准标 missing=true，不许补造。
4. 新增/删除脚本必须同步本文件；`node 判据/check.mjs` 做双向一致性检查，红即不许提交。
5. 每条判据必须声明 sideEffect：none=只读；mutates-source=改产品源码（变异）；writes-baseline=覆盖基准；rewrites-docs=改文档行号；driver=跑全量；writes-index=生成 README；spawns-server=自拉 server 跑完自杀（不写仓库，但占端口）；writes-tmpdir=在 os.tmpdir() 下新建文件或 spawn 真 CLI，跑完自删（不写仓库，不进默认集）。`run.mjs` 默认只跑 none。
6. requires 取值：none=纯 Node 离线；server5010=需 5010 在线；browser=需 CDP/浏览器；node=需 node 可执行；python=需按 盒子剪辑台/requirements.txt 装好依赖的解释器（解析顺序 POSEPYTHON > 盒子剪辑台/posepython.txt > PATH 上的 python）。`chain` 段是功能链的唯一机读权威；改代码导致 probe 命中数变化会让 check C6 变红，必须同步链路声明。
7. 本目录（及仓库）每个文件只允许三种身份之一：机读权威（.json，必须有 check 规则守它）；可执行判据（.mjs/.cjs/.sh/.py，必须登记 manifest 且有 baseline）；人读文档（.md，只允许两种来源——gen-index.mjs 生成，或用户明确要求的交付物）。四不像的“说明文档”不许新建，内容并入上面三者。
8. 判据的判别对象不得是行号。只允许以「符号 + 内容集合」（如 export function foo 的存在与内容）或「数量 + 存在性」（如命中次数、字段数）判别。禁止 ['file.js', 123] 行号元组、禁止 src[N] 数字下标当锚点、禁止 与行号常量比较、禁止 命中行 + offset 推目标行。check C7 扫描这四种形态，命中即红。
9. 同一份清单只允许一处字面量，其余位置必须派生（import 或读同一 .json）。清单 = 多元素字符串数组（≥3 项）与 ≥2 项的同名配置值。check C8 扫描「判据层内部重复」与「判据层 ↔ 产品层重复」，命中即红。产品层内部重复不归判据管。
10. 链段 produces 提到的每个字段名，必须至少被该段 criteria 判据的源码读过（出现过该标识符）。否则该段不得标 ok。check C10 做此比对：标 ok 的段，produces 里的标识符在 criteria 判据源码里零命中的，红。
11. sideEffect 为 driver 的判据必须声明状态 status：available（可用）或 broken（已失效，必须写 missing 列明缺什么）。不许「登记了但从不执行」。引用的脚本文件必须全部存在。check C9 扫描：driver 引用文件缺失、或未声明 status，即红。
12. 标识符名里不许含「陈述事实的数字」。凡形如 `xxx31`（表示 31 项）、`xxx176`（表示第 176 行）的命名，数字既不参与任何断言、又会在内容变化后永久失真，属于「名字冒充契约」。要求：键名/变量名/文件名只描述语义，项数与行数一律现算。已实证反例：`docs/cli-contract.json` 的 `cameraParams31` 装过 33 项多年无人发现（数字 31 从头到尾没有被任何断言读过）。现由 P-cli-contract-parity 的 F1 守住。
13. 「有意排除 / 有意不收 / 豁免」必须是**数据**，不许只在注释里。注释无法被机器校验，因此「有意的排除」与「写漏的遗漏」在文件形态上完全一样，读者和判据都分不出来。要求：豁免表（键 → 理由）与正文一起落进机读权威文件，并配断言「排除项必须真存在于全集」「每个排除项必须带可读理由」。已实证反例：`docs/cli-contract.json` 的 `attachTo`/`copyOf`/`moves` 三项排除理由长期只写在 r210 的注释里。现由 P-cli-contract-parity 的 D1/D2 守住。

## 1 基准（脚本读取的输入，共 9 个）

| 基准 | 生成器 | 可重算 | 消费者 | 状态 |
|---|---|---|---|---|
| `Q162-snapshot.json` | `Q162-snapshot.cjs` | 可重算 | `Q162-verify-snapshot.cjs` `P253-reanchor.mjs` `P267-v5-reanchor.mjs` `P299-v5-reanchor-batch2.mjs` | 在 |
| `BASELINE-a2.json` | — | 冻结 | `Q227-a2-baseline.cjs` | 在 |
| `BASELINE-engine.json` | — | 冻结 | `Q231-engine-baseline.mjs` | 在 |
| `Q161-symbols.json` | `Q161-symbols.mjs` | 可重算 | `Q161-verify-symbols.cjs` | 在 |
| `legacy103-oracle.mjs` | — | 冻结 | `verify-rig-param-move.mjs` | 在 |
| `pose-input.png` | — | 冻结 | `P-dwpose-e2e.mjs` | 在 |
| `actions-json-baseline.json` | `P-actions-json-freeze.mjs --rebase` | 可重算 | `P-actions-json-freeze.mjs` | 在 |
| `P-action-side-baseline.json` | `P-action-side.mjs --rebase` | 可重算 | `P-action-side.mjs` | 在 |
| `P-action-side-exceptions.json` | — | 冻结 | `P-action-side.mjs` | 在 |

- **`Q162-snapshot.json`**：六方字段快照。★ 第 3 轮已证：修 field-extract 单字母误收后，重算 = 63 字段，与基准逐字节一致且幂等
- **`BASELINE-a2.json`**：A2 抽取基线。无生成器 ⇒ 冻结输入，改动须人工裁决
- **`BASELINE-engine.json`**：引擎契约基线。无生成器 ⇒ 冻结输入
- **`Q161-symbols.json`**：符号底档：函数/常量在代码里的行号指纹。改代码若移动符号，校验器即红，须 --rebuild
- **`legacy103-oracle.mjs`**：第103轮 cinematic-grammar.js 改前逐字节副本，作 V2 参数化的回归 oracle（独立第一方实现，不自我印证）。第5轮从 镜头算法/03-原型验证/_legacy103.mjs 提升至此——被活断言 import 的东西是基准，不是一次性格探针，不应靠 _ 前缀豁免。内容逐字节未改，md5=855381319404bdebbc1af2a00b8a3b3c
- **`pose-input.png`**：逐字节副本：旧项目 像素方块世界/沙箱-projects/tmp_dwpose/input_1791436098791.png，81635 B，md5 df756d2f1ff5e8f4e1ffc4d6cdaff383。文件名 input_<Date.now()>.png 是 server.mjs 的解码落盘命名 ⇒ 它确实走过 /api/detect-pose-dwpose 的入库路径；画面是全身动漫人物，与 2026-10-13 记忆里「动漫图 18/18」同类。不改名、不重编码：判据读的就是这张字节流。
- **`actions-json-baseline.json`**：actions.json 逐字节冻结基线（L36-D·第67轮）：bytes+sha256+顶层键序 hash。任何写盘（重排/重缩进/语义改动）后 P-actions-json-freeze 红，改动者跑 --rebase 并归因
- **`P-action-side-baseline.json`**：79 个动作 × 左右臂/左右腿的 |rotation| 峰值（21 个进度点，整数度）。第14轮建立。任何一侧悄悄换手都让 P-action-side B2 红；改动作后跑 --rebase 之前必须先在 39 或 45 登记理由——本基线只保证「无声改不了」，不判断改得对不对
- **`P-action-side-exceptions.json`**：P-action-side A 块的注释豁免表（3 条，全在 waving.js：两条否定句「右手全程垂在肩下」「右腕恒定」+ 一条素材口径「141_16 实测为」）。冻结：正则读不出否定，只能人工裁决。改动须写明「该侧确实没动」或「描述的是素材」，否则 A4/C2 红

## 1.5 功能链（12 段）

> 这一节是 `manifest.chain` 的投影，**不是另一个真相源**。改它请改 manifest。
> `status` 只有三值：**ok**＝有判据守且绿；**broken**＝结构性或环境性断裂；**unverified**＝通路存在但无判据覆盖／从未被验证。
> `check.mjs` 的 C6 守着这张表：probe 命中数变了、criteria 指向不存在的判据、标 ok 却导不进声明的 Python 模块，都会红。

> 链段分三块：L1~L6 属图像入口，T1~T4 属文本入口，L7/L8 由两个入口共享。总体目标是「把叙事内容变成可播放、机位一致的三维镜头序列」，它下面有四个不可换序的环节：输入 → 编译 → 执行 → 汇流。输入有两个并列入口：文本入口（主页三级创作 → /api/convert 12 路径 → 宏 IR 契约 → 宏搬运）与图像入口（pose-studio-dual.html → 18 关键点 → 宏语言）。status 只有三值：ok=有判据守且绿；broken=结构性或环境性断裂；unverified=通路存在但无判据覆盖/从未被验证。probe 是「结构证据」，用 文件+正则+命中次数 表达，不用行号（行号会漂）。 envCheck=该段依赖的外部解释器模块，check C6 会真的去 import；标 ok 却导不进即红。解释器由 POSEPYTHON > posepython.txt > python 三级解析，check 与 server 用同一套规则。

| 段 | 解决什么 | 状态 | 消费 → 产出 | 守它的判据 | 断裂点／未验证原因 |
|---|---|---|---|---|---|
| **L1** 图像入库 | 让外部图片成为可用输入。纯前端，不依赖任何外部环境。 | ✅ ok | &lt;input type="file"&gt; 两处（首帧 / 尾帧）→ FileReader → base64 dataURL → fs.imageData → fs.imageData（base64，随检测请求上行） | `判据/P-image-ingest` | P-image-ingest 11/0：文件选择器 2 个、字段名写入读取一致、imageData 初始化 null、基准图编码非空 base64。变异确认：改写入字段名 L1-2a 变红。「上传后 imageData 非空」的端到端验证需浏览器，当前环境不可执行（N-17）。 |
| **L2** 角色关键点提取 | 把参考图变成 18 个 COCO 关键点。这是图像入口唯一的「从像素到语义」转换点，L3~L6 全部以它为输入。 | ✅ ok | POST /api/detect-pose-dwpose { image: base64 } → { success, keypoint_count, joints, keypoints_normalized, camera_pose_pnp, elapsed } | `判据/P-dwpose-e2e` | 2026-10-22 恢复：独立解释器 D:/workbuddy/_方块世界-env（CPython 3.13.14，由 uv 装入，不在 WorkBuddy 安装目录内）+ requirements.txt 锁死四版本，server 以 POSEPYTHON 指向它。P-dwpose-e2e 实测 7/0、18 关键点、3.0s。此前的断裂成因见 CLI手册/16-运行与验证.md §2.3 的时间线：10-15 与 10-17 两次 WorkBuddy 升级把 vendor python 连同其中的包整体替换。<br>修法 → `CLI手册/16-运行与验证.md` §2.4 解释器落点（唯一不能随便的一步） |
| **L3** 姿态重建 | 把 2D 关键点变成三维关节角与相机方位（yaw/pitch），并做关节人性化限位。 | ✅ ok | L2 返回的 keypoints_normalized / camera_pose_pnp → 逐帧三维姿态（关节角 + 根位移 + 相机方位） | `判据/P-pose-reconstruct`<br>`判据/P-l3-endtoend`<br>`判据/P-l3-stage3`<br>`判据/P-l3-orchestration`<br>`判据/P-l3-realimage` | L3 的通路是 dwpose-pipeline.js → pose-mapper.js → layered-lock.js 三段。第15轮覆盖 Stage2（P-l3-endtoend 25/0）。第16轮覆盖 Stage3（P-l3-stage3 42/0），并修掉 R-29 同型第二处。P-pose-reconstruct 38/0 覆盖 layered-lock 的限位与 delta、pose-mapper 的 convertWorldToBodyAngles 与 computeHeadRotation。第13轮「两方法在 pose-studio-dual.html 类内」的结论已作废：实测在 js/pose-preview.js（:364 / :394），两者都不用 this，取 prototype 即产品实现。第21轮补上两块：编排的运行时观测（P-l3-orchestration 52/0，四组变异），真实基准图的整链运行（P-l3-realimage 16/0，三组变异）。P-l3-realimage 关掉甲账 W4-2：真实图 18 项关节、归一化点全在区间、检测耗时在案。因此本段由 unverified 改为 ok。C6-8 会按 posepython.txt 去问解释器，缺 onnxruntime 等模块时本段自动判红。仍未覆盖：两帧不同的真实姿态（基准目录只有一张姿态图）⇒ 甲账 W4-3 仍不成立；浏览器内的像素渲染（需 WebGL）。这两项都不属于 L3 的判据缺口：前者缺输入数据，后者属 L8 的渲染层。 |
| **L4** 姿态序列生成 | 把逐帧姿态压成关键帧序列（插值、ROM 限位、位移识别），并给出时长与缩略预览。 | ✅ ok | L3 的逐帧姿态 + 首/尾帧预览图 → keyframeCount, duration, cleanFrames{frames[]}, macroText | `判据/P-pose-to-seq` | P-pose-to-seq 16/0：buildPoseSequence → exportSequenceTo5010 → parseMacroLanguage 全链覆盖（序列生成、每帧 18 关节、确定性、不同输入不同输出、宏文本可被真解析器接受）。变异确认：JOINT_NAMES 删 leftAnkle 时 L4-2b 变红。第13轮核对的边界声明：判据的输入是由 NEUTRAL_POSE 派生的一对关节姿态，不是 L3 的真实产出。buildPoseSequence 的真实入参类型就是关节角对象（不是关键点），因此入参类型与产品一致；缺的是「上游来自真实图片」这一环。该环受阻于 L3 未覆盖 applyLimbStage2，见 L3.reason。因此 L4 标 ok 的含义是「给定合法关节姿态，序列生成与宏文本导出可用」，不含「输入来自真实图片」。 |
| **L5** 宏语言序列化 | 把姿态序列写成播放页能读的宏语言文本。这是「编译」环节的出口。 | ✅ ok | _currentSequence → 宏语言行：`&lt;t&gt;: pose dur=&lt;D&gt; joints={...}`（exportSequenceTo5010） | `判据/P-pose-l5-roundtrip` | 第7轮补 P-pose-l5-roundtrip（6/0）：两帧序列 exportSequenceTo5010 → parseMacroLanguage 往返，pose 行数不丢、关节 x/y/z 逐值相等（容差 1e-9）、回读类型名落在 {pose, character_pose}。probe 只命中解析分支 type === 'pose'（:488 与 :1893），不命中注释。 |
| **L6** 序列搬运 | 把 L5 的文本送到播放页并落到具体动作节点上。 | ✅ ok | L5 的 macroText + importTarget(nodeId) + 48×48 缩略图 → cut-player 中被替换的动作节点（replaceNodeWithPose）+ ack 回执 | `判据/P-pose-bridge` | P-pose-bridge 11/0：importTarget 带参、消息类型两端一致（pose-studio:import）、replaceNodeWithPose 调用、回执发送、姿态宏文本可解析。变异确认：改发送端消息类型 L6-2c 变红。 |
| **L7** 播放执行 | 把宏语言编译成时间轴事件，在三维场景里逐帧执行。 | ✅ ok | 宏语言文本（来自 L5 或文本入口） → 时间轴事件（character_pose / camera_*）+ 三维渲染结果 | `判据/F01-regress`<br>`判据/selftest-5010`<br>`判据/P-pose-l5-roundtrip` | 有判据守且绿 |
| **L8** 机位汇流 | 多镜头在同一场景内保持机位一致：检测汇聚 → 收敛机位 → 磁力吸附 → 生成 copy（lane / copyOf）。 | ✅ ok | 各镜头的机位节点（az / el / dist / fov 等） → 带 lane 与 copyOf 的镜像机位节点 + 汇流图渲染 | `判据/P294-converge-magnet`<br>`判据/P291-converge-pos-at`<br>`判据/P242B2-contract`<br>`判据/P242B3-create`<br>`判据/P-magnetize-tail-align` | 有判据守且绿 |
| **T1** 文本入库（三级创作） | 用户在主页三个窗口写故事 / 分镜 / 宏语言文本。这是文本入口唯一的「从人到系统」转换点，T2~T4 全部以它为输入。 | ✅ ok | 用户敲入的文本（storyInput / storyboardInput / macroInput 三个 textarea） → 三个窗口的文本值，由 game.js 的 _convertWindow 读走 | `判据/P-text-entry`<br>`判据/P-text-entry-dom` | 第17轮重写 P-text-entry 并补齐本段 criteria（原为空），第18轮按实测重算为 26/0。原版 12 条里 5 条空转，实测 8 组变异中 7 组打不红——包括「删掉 targetEl.value = output 使转换结果根本不写回目标窗口」这一整条功能失效。现 26 条覆盖 8 类缺陷形态：输入取值、registry 路由（不直调转换函数）、await（registry.js 第210轮记录的历史缺陷）、门禁失败不写空产物、结果写回、状态在 finally 恢复、双绑、6 条路径齐全；每类都有实测变红（M1~M8、N1~N10、X1~X4 共 22 组，判据读的**三个**文件 index.html / js/game.js / js/converters/registry.js 逐字节还原）。第18轮复核另修掉判据自身一处假绿：D5 原先按「后面第一个 {」定位门禁块，对 `if (cliError) return;` 会错抓到后面无关的块，致 D5 与 D7 同时假绿；已改为 blockRangeStrict。仍未覆盖：真实 DOM 值流——空文本时目标窗口是否真的不变、非空文本是否真的写入、三个 textarea 是否是页面上可用的输入面。判据 requires 已由 browser 更正为 none（判据本身零环境依赖），此更正不影响本段状态判断。依据 12-工作项-判据补齐.md §7.3：主要缺陷形态未被覆盖时不得标 ok，故保持 unverified。解除路径：建浏览器判据（CDP 或 puppeteer），断言空文本与正常文本两种输入下目标窗口的值。 ★ 第22轮关闭（工单 D11）：新增 P-text-entry-dom 41/0，七组变异全红。补齐的正是上面列出的「仍未覆盖」三项：一是三个 textarea 在页面上真实可用（可见、可编辑、在视口内、能接 Input.insertText 的真实键盘输入、activeElement 归自身）；二是空文本时目标窗口保持哨兵不被写成空串、且 _convertWindow 恰好调用 1 次（排除「没绑上所以没变」这个假绿）、并弹出明确 alert；三是非空文本时真的写入分镜结构，并且值真的被下游读走——换窗口2 的值产物跟着变；1→2 的产物经窗口2 再 2→3，与 1→3 直转的产物逐字节相等，说明窗口间的文本值是无损传递的输入，不是只显示在框里的字符串。另覆盖：六条路径逐个真实点击、两条跨级按钮点一次只转一次（第214轮双绑修复的运行时证据）、跨级回填中间分镜、写入的是 value property 而非 attribute、全程无未捕获异常。边界一：P-text-entry（26 条）与 P-text-entry-dom（41 条）环境依赖不同。前者 requires none，离线可跑；后者需 5010 + Edge。所以本段的 ok 在离线环境只被结构判据覆盖，值流部分必须在线复验。这就是 envCheck 声明 browserExecutable 的理由：标 ok 的段不能让它的唯一支撑判据在无浏览器环境下无从跑起。边界二：浏览器内的像素渲染不在本段范围，属 L8。 |
| **T2** 形态互转（12 路径） | 把三个窗口的文本在故事 / 分镜 / 宏语言三形态之间互转：6 个转换方向 × local/api 两种模式 = 12 条路径。这是文本入口的「编译」环节。 | ✅ ok | T1 的文本（任一形态） → 目标形态的文本，经 CONVERTER_KEYS 六键路由到 local/ 或 api/ 六个算法文件 | `判据/P-text-convert-paths` | P-text-convert-paths 25/0：T2-1 两条路径独立性（convertToMacro vs runStoryToMacroPipeline 函数引用不同）；T2-2 两路径产出合法宏文本；U-06 一致性断言（都含宏块、都过解析器、输出不同证明非假绿）；T2-3 确定性；T2-4 空输入报错。变异确认：取反 U-06e 条件变红。 |
| **T3** 宏语言 IR 契约 | LLM 不许直接写宏 DSL。它只产字段级 JSON IR，由确定性代码做归一化 + 枚举校验 + 序列化 + lint。这是「语义」与「语法」之间的隔离层，保证宏文本合法。 | ✅ ok | LLM 产出的字段级 JSON IR，或手工构造的 IR → 合法宏 DSL 文本（字段级 IR 归一化 + 枚举校验后序列化，再经 lint 门禁） | `判据/Q232-verify-ir-loss`<br>`判据/Q233-verify-storyboard-ir` | Q232 实测 16/0（宏往返结构等价 + 损失声明），Q233 实测 18/0（分镜 IR 逐字节往返），两条都是 requires:none 零环境依赖。probe 只命中四个 export 声明行，不含注释（第7轮实测：`validateMacroIR` 裸词在文件里 6 处命中，其中 4 处是注释，按裸词写会重蹈 L5 覆辙）。 |
| **T4** 宏搬运（主页 → 播放器） | 把窗口 3 的宏语言文本投递到 cut-player.html 播放。这是文本入口的「搬运」环节，与图像入口的 L6 是两条不同协议。 | ✅ ok | macroInput 的宏文本 → postMessage { type:'cut-player:import-macro', text, play } → cut-player 解析进 tracks，回 { type:'cut-player:import-macro:ack', ok, trackCount } | `判据/P-macro-transport` | P-macro-transport 11/0：消息类型两端一致（cut-player:import-macro）、ack 回执 ok:true/ok:false、解析器行为（真实文本/空文本/损坏文本）。变异确认：改发送端消息类型 T4-1c 变红。 |

## 2 判据总表（245 条）

`前置`：— = 纯 Node 可离线跑；`server5010` = 需 5010 在线；`browser` = 需 CDP/浏览器；
`python` = 需按 `盒子剪辑台/requirements.txt` 装好依赖的解释器（由 `POSEPYTHON` 指定）。
`基线` = 该判据最后一次可信的「通过/失败」计数；改产品代码后对不上即为漂移。

### DEP 被调依赖（28 条）

| 判据 | 基线 | 前置 | 守什么 | 文档 |
|---|---|---|---|---|
| `clean-edge-profiles` | F01 守卫段（清理临时 profile） | — | — | — |
| `F04-guard-test` | P242B2-mutate 的 extraCheck 活调用 | — | — | — |
| `Q161-reanchor` | c161 符号表重锚 | — | Q161 符号底档重锚工具（第12轮）：对漂移符号在旧行号 ±80 行窗口内按指纹 norm 匹配定位新行号，默认干跑、--apply 才写盘；写盘同步记 _meta.lastReanchor（日期/轮次/原因/移动清单）；与校验器同口径（原始行前 70 字符，不剥注释） | — |
| `Q161-symbols` | c161 符号表 | — | — | — |
| `Q161-verify-symbols` | c161 G2 | — | — | — |
| `Q162-snapshot` | c161 快照 | — | — | — |
| `Q162-verify-snapshot` | c161 G4 | — | — | — |
| `Q163-fix-lines` | c161 行号修正 | — | — | — |
| `Q223-verify-macro2sb` | F01 守卫段 | — | — | — |
| `Q227-a2-baseline` | F01 守卫段 | — | — | — |
| `Q227-verify-a1-facts` | F01 守卫段 | — | — | — |
| `Q227-verify-a2-extract` | F01 守卫段 | — | — | — |
| `Q227-verify-a3-macro2sb` | F01 守卫段 | — | — | — |
| `Q227-verify-a4-motion` | F01 守卫段 | — | — | — |
| `Q227-verify-c2-predicate` | F01 守卫段 | — | — | — |
| `Q228-verify-a2-extract2` | F01 守卫段 | — | — | — |
| `Q229-verify-a2-extract3` | F01 守卫段（75/0） | — | — | — |
| `Q231-engine-baseline` | F01 守卫段 | — | — | — |
| `Q231-verify-engine-contract` | F01 守卫段 | — | — | — |
| `Q232-verify-ir-loss` | F01 守卫段 | — | — | — |
| `Q233-verify-storyboard-ir` | F01 守卫段 | — | — | — |
| `Q235-verify-shot-tolerance` | F01 守卫段 | — | — | — |
| `r210-extract-contract` | r217-contract-guard 运行时 execFileSync 调用 | — | — | — |
| `r217-contract-guard` | F01 守卫段（契约生成即一致） | — | — | — |
| `r217-lexicon-guard` | F01 守卫段 | — | — | — |
| `r218-reverse-test` | F01 守卫段 | — | — | — |
| `r221-contract-brief-test` | F01 守卫段 | — | — | — |
| `r222-verify-12paths` | F01 守卫段 | server5010 | — | — |

### K 长期守卫（131 条）

| 判据 | 基线 | 前置 | 守什么 | 文档 |
|---|---|---|---|---|
| `B-body-three` | B1 宏往返 3 条（body 缺省 auto 不输出=零回归）+ B2 UE5 映射 14 | — | — | 第36轮素体三型宏层判据；对账 Eldmark UAL1_Standard.glb（65 关节） |
| `B-ual-fk-check` | Node 侧 FK 复算：GLB 绑定矩阵一致性 max\|K 位移\|=0.0000；对齐数学 | — | — | 第36轮 UAL 绑定爆炸诊断（three 源骨写四元数触发的内部状态异常取证） |
| `c161-guard` | — | server5010 | — | — |
| `P-action-card-status-dot` | — | — | — | — |
| `P-action-match-arbitration` | — | — | — | — |
| `P-action-poses` | 9/0 | — | 30 个动作模块的姿态快照形状（三格画面的姿态来源）：无 getPoseSnapshot 的模块名单为空；30 模块 × 5 个进度点 = 150 次调用零 null 零抛错；关节值是有限数、root 为 {x,y,z} 三值有限数；关节键名全部落在 POSE_JOINT_MAP（18 个）∪ {r | 封装相关事项/41-工作项-三格画面的可信度.md §T3 |
| `P-action-side` | 10/10 | — | 动作「左右」的两条独立真值（10 断言）。A 组 5 条：注释写的侧 == 运行期实际驱动的那一侧。扫动作文件里含「左/右 + 肢体族」的注释行（现 81 条），把动作喂真实骨架量左右臂/腿各关节 \|rotation\| 峰值（21 个进度点），只在「单侧主导」（主导 ≥30° 且另一侧 ≤ 主导/4 | 封装相关事项/45-工作项-左右手性统一与根治.md §9.3 第 4 条 / §17.5 |
| `P-action-timing` | 10/0 | — | 28 项武器动作（43 §18.3 档表）的时序门槛：A1 update 通道 60fps 逐帧 18 关节 hypot，最长不动 ≤0.40 s（含 hitstop 冻结帧，与 §17.9 工具口径一致）；A2 update vs getPoseSnapshot 逐帧最大差 ≤0.02 rad（L | 封装相关事项/43-工作项-武器动作扩编设计.md §17.9 |
| `P-actions-json-freeze` | 11/0 | — | actions.json 逐字节冻结（L36-D·第67轮）：A 字节数与 sha256 === 基线（判据/基准/actions-json-baseline.json）；B 顶层键数与键序 hash === 基线（重排/重缩进必红）；C 四武器动作 weapon 语义在位、无已废 needsPro | 39-遗留项总账 L36-D |
| `P-anchor-wiring` | — | — | — | — |
| `P-asset-version` | 3/0 | — | 全站模块版本戳：真源唯一（asset-version.json）+ 所有 html/js/mjs 对本地 .js/.mjs/.css 的引用同值；同一模块不许出现两种 ?v= | — |
| `P-axis-closer` | 17/0 | — | 单人特写机位接关系轴线（180°规则）：computeAxis 不再是孤儿函数，被 buildReversePresetPlan 复用；双角色有真实站位时 F3/F4 单人特写计划条目带有限 azimuth（沿 normal 侧推，az=atan2(-normal.x,normal.z)），F1/F | — |
| `P-blend-transition` | 28/0（第13轮 W-12：blend 覆盖 / 状态对查表 / 一次性语义 / 叠层通道 | — | 宏 blend= 必须真的改变这次动作切换的过渡时长：手动覆盖 > 状态对查表（transition-config 单源，与 legacy _buildDefaultTransitionConfig 逐条同值）> 角色基础值 0.25。B0 钉旧通道（_blender/_manualDuration | — |
| `P-cam-key-coverage` | 18/0 | — | 宏语言镜头键「有没有人接」必须闭合：解析器（parseCameraLine）实际产出的每一个键，都必须能归到 CAM_KEYS_SLOTTED / CAM_KEYS_EXTRAS / CAM_KEYS_DELIBERATE_DROP 三表之一，三者两两不重叠且并集等于声明规模；三键往返必须通：宏行写 | 42-多镜头汇流图构建参考原理.md §9 |
| `P-card-form` | 75/0 | server5010+browser | 五态卡片形态与画面（第120轮：lane0 指令卡口径重锚 A3~A7b/C2/C5/D2 + 新增 A9/A10/A11 汇流相机精调字段表与 F 轴错轨警示）：甲/丙/丁的 canvas 数与每格像素、子块名与角色位、三帧时刻与区间、取景后姿态清理、渲染器降级、身份角标与 ?subjectKin | — |
| `P-chain-lock-action` | 21/0（第25轮：锁定/恢复下沉动作头 + 拖谁落谁三路径 nodeOverride +  | — | 拼接视图「镜头反向定位」动作级接缝（第25轮）：S1 卡头锁定/恢复钮移除（旧口径「落盘目标=representativeNode、内容=entriesOfTrack()[0]」与第22/23轮逐动作视口错位=拖B落A）；S2 动作区块头 ad-lock/ad-restore 就位+flex 布局； | 动作级锁定/落盘防回归（第25轮） |
| `P-chain-preview-tick` | 13/0（第20轮：char.update 回归位 / 预览相机 Y 口径 / v4EyeL | — | 拼接视图建模卡 3D 预览渲染链（第20轮两断线）：C1 char.update(dt) 回归位——旧 API 在 v4 重构时被拆成 tickAction+manager 调度而类上消失，预览 tick 每帧 TypeError ⇒ 渲染链全断（画面空帧=「图形化变文字」）；C1b 行为断言 up | — |
| `P-chirality` | 25/25 | — | 骨架左右手性的「声明—几何—算子—数据」四段一致（20 断言）。A 组 6 条：rest 下 18 关节 pivot 全在、leftWrist.x 与左腿 leftLeg.x 的符号都等于 skeleton-manifest 声明的 LEFT_X_SIGN（只手不腿会让上下半身反手）、脸朝向用 mo | 封装相关事项/45-工作项-左右手性统一与根治.md §1.1 / §2.2 / §7.2 / §14 |
| `P-cli-contract-parity` | — | — | — | — |
| `P-cli-doc-io` | — | — | — | — |
| `P-cli-patch` | — | — | — | — |
| `P-cli-serve` | — | — | — | — |
| `P-cli-write-io` | — | — | — | — |
| `P-combo-overlap-duration` | 31/0 | — | F1–F4 叠层时长模型：副本 duration 不再恒 0（createCopy→camDefaultDuration(cut)=0 的零长细条根治）；分母 D=成员动作时长 max（不借重叠窗口）；默认 cuts=0.25/0.5/0.75 时 duration 恰 1.0/0.75/0.5/0 | — |
| `P-combo-presets` | 40/0 | — | F1–F4 正反打组合预设闭环：纯模块 js/combo-presets.mjs 导出 REVERSE_LANE_MAP/buildReversePresetPlan/copySpecToMacroLine/buildComboApplyLines；天然映射 ots_b→F1(subject=A/o | — |
| `P-combo-recipes` | 22/0 | — | 组合机位配方系统：js/combo-recipes/ 目录存在且 reverse.mjs 配方文件存在；配方统一格式 {id,name,description,needsMembers,lanes[{lane,shotType,subjectRole,overRole,anchor,duration | — |
| `P-converge-detect` | 26/0 | — | 自动汇流扫描闭环：纯模块五导出；时间重叠才成簇、半径外不成簇、动作未开始/已结束的闲站轨不被出生点误判在场；已被同成员集现有 group 覆盖的窗口幂等去重、成员集不同不误杀；宏 path 字符串归数组、宏行格式与既有 group 镜头行逐字一致；CLI convergeScanMacro 串 pa | — |
| `P-converge-overlap` | 18/0 | — | isConvergeAction 条件①区间重叠：旧判「动作起点<C.time即false」太硬，尾帧对齐后长动作早于汇流时刻但在C.time仍在演被误判非汇流；改为仅当动作在汇流时刻前已结束(nEnd<=C.time)才false，重叠动作判true被放回；不引入晚侧越窗新判（晚侧由_neares | — |
| `P-copy-anchor-ui` | 14/0 | — | 副本机位(copy)锚点三处缺口：(a) initCopyPoseUI 副本快速编辑区 createElement 补 id=copyPoseAnchor 锚点下拉，选项单一真源 ANCHOR_GROUPS（Object.entries 遍历，副本区不另抄锚点 id 清单），选中经既有 applyE | — |
| `P-decl-chip-hierarchy` | 19/0 | — | D-127-1：声明卡成员分级与点击跳转——第126轮判定三人声明是检测算法合法形态（半径内旁观者被收进声明），用户第127轮裁决接受渲染但要求主次有别：声明前两块=主人物（紫底 #3b2f63），第3+块=收纳者（灰底 #334155+虚线 3,2+降不透明度，天然置尾）；全部成员块/机位卡子块可 | — |
| `P-delivery-inject-pipeline` | 21/0 | — | D-123-1：投递侧注入管线断链——12 预设把成品宏直接写进窗口3，🎬播放（_openCutPlayerAndImport）这条路不经过任何转换链；第121轮此处只接 normalizeOrphanLaneLines（孤 lane 剥离），宏里 group 指令永远得不到 F1-F4 源副本  | — |
| `P-doc-index` | — | — | — | — |
| `P-dwpose-adapter` | 22/0 | — | W-11 单图识别接线（第15轮）：PoseKeypointDetector.detect() 从恒假桩升级为 DWPose 后端真实现（复用 pose-algorithm/dwpose-detector.js runDwposeDetection，与 pose-studio-dual 双帧管线同一 | — |
| `P-dwpose-e2e` | 18/18 关键点 | server5010+python | 图像入口 L2：读 判据/基准/pose-input.png → POST /api/detect-pose-dwpose → keypoint_count===18 且 joints 恰 18 项且落在 [0,1] 归一化区间；依赖缺失时必须红，不许 skip 到绿。2026-10-27 实测已恢 | CLI手册/16-运行与验证.md §2.3 |
| `P-ease-curves-complete` | 11/0 | — | applyEase 缓动曲线表完整性：A 组源码使用侧（js/ 与 js/actions/ 出现的曲线名必须在白名单内，排除自带缓动表的 motion-curves.js 与 cinematic-grammar.js）；B 组显式实现（每个被使用的名字输出必须真的不等于 default，easeIn | 骨架重塑手册/第三层-外围影响/11-全面盘查与状态评估.md |
| `P-engine-baseline-compare` | 9/9 | — | Q231 引擎行为基线的 compare-only 接线（第64轮）：无参纯读模式真跑、9 项自检全绿；Q231 本体保持 sideEffect=writes-baseline 不撒谎，本包装以 none 放行离线套件——守卫不接线 = 工单假绿（第231轮基线静默漂移 2 例直到第63轮人工重算才 | 39-遗留项总账 Q231 |
| `P-facing-normalize` | 15/0 | — | 04-U1（K2 facing 值域）：FACING_WORDS 中文键单一真源（macro-system:37）；normalizeMacroIR 规则11b 方向词→弧度+null删键（macro-ir:365）；validateMacroIR 朝向硬校验怪词进 repair_loop；提示词明 | 00-权威认知/06-12算法指导/04-故事转宏-API.md §7.1 U1 |
| `P-field-coverage` | — | — | — | — |
| `P-flow-edge-visibility` | 10/0 | — | D-125-1：汇流图连线显影口径——清点实证默认态 150 条常驻紫线（成员→声明 38+声明→副本 112），信息与范围带/成员 chips/副本 subject-over 子块三重冗余，是全图噪声主源（探针 07-探针/第125轮-连线追溯/）。第125轮裁决：组内连线按需显影（B8 2-4「 | — |
| `P-frame-zoom` | 13/0 | — | 三帧卡点开放大层：自由镜头（lane 0、无 copyOf）不再被 cam && cs 误杀（它不是汇流成员⇒cs=null⇒三格空、放大层只显示无画面），门控改为 (cam && (isFreeCam \|\| cs))；自由镜头用 node.time/node.duration 自己区间 seek、 | — |
| `P-framing-subblocks` | 15/0 | — | D-124-1：机位卡取景成员口径——卡面子块此前走 convergeSetOf（汇流声明成员逐轨现查），三人同窗（group=A,B,C）时卡上出现三个动作块，与三格画面（过肩只拍 subject/over 两人）不符（用户第124轮裁决「只可能有两个动作」）。守：framingSetOf 单源（ | — |
| `P-image-ingest` | — | — | — | — |
| `P-inject-fixed-point` | 7/0 | — | D-123-2：注入管线不动点——injectGroupCopiesIntoMacro 旧幂等判定「窗内 ≥2 条 copyOf 算齐全」按时圈副本，副本 time 取源动作时刻、group 窗可短至 dur=0.5 ⇒ 结构性圈不全 ⇒ 每轮重注入重复副本（预设宏实测二跑 56→64）。修复：副本 | — |
| `P-joint-semantics` | 17/0 | — | 动作名字 ↔ 末端方向的语义硬闸门，只消费 expect.mjs 期望权威（79 EXPECT + 15 LEG_STATIC + 5 POSE_EXPECT，62 contract + 17 heuristic 已人工核实），不另立期望。17 断言三层——A 期望表自洽（A1 子进程跑 cli.m | — |
| `P-l3-endtoend` | — | — | — | — |
| `P-l3-orchestration` | — | — | — | — |
| `P-l3-realimage` | — | server5010+python | — | — |
| `P-l3-stage3` | — | — | — | — |
| `P-l47a-weapon-semantic` | 133/0 | — | L47-A weapon 形态语义守卫（第66轮）：A 注册表四动作 weapon=held\|incoming 正确、stance 互证、全表无 needsProp 死字段残留；B 提示/文档层同词表；C 变异自证 | 39-遗留项总账 L47-A |
| `P-l47b-fly-resolve` | 30/0 | — | L47-B flyWorldProp resolve 诚实收窄守卫（第66轮）：resolve 归一不再 no-op 三元（未知值静默吞成 land）；seek 快进与稳态播放终态一致；变异自证 | 39-遗留项总账 L47-B |
| `P-l47c-prompt-count` | 44/0 | — | L47-C 提示动作计数派生守卫（第66轮）：A 两处源码无「31 个」硬编码、均有 pairs.length 派生语句；B r245-lib 真跑标题计数 === actionBilingual 键数 === ACTIONS 注册表键数；C 变异自证（删动作计数必变） | 39-遗留项总账 L47-C |
| `P-l47d-matrix-compare` | 10/0 | — | L47-D Q237 权威对照表 compare-only 接线（第66轮）：--local-only --no-write 纯比对模式真跑、6 项自检 PASS/0 FAIL；Q237 本体标注不改——F 集合 vs Q162 字段漂移从休眠变常驻报警（Q162 涨 68 时 F 停 62 的病灶 | 39-遗留项总账 L47-D |
| `P-l47e-mappings-verify` | 63/0 | — | L47-E 12 算法对照规格通用验证器（第66轮重建）：数据驱动真跑 6 份 verification-spec 的 converter 与 CASES，逐条评测 check（includes/regex/absent+required 分级）；规格 _meta 指向的 ._verify 死目录不 | 39-遗留项总账 L47-E |
| `P-l47fg-converge-gate` | 20/0 | — | L47-F 汇流生成点全接线 + L47-G 生成后只读复检（第66轮）：F 机器扫描 addCameraNode({type:group 生成点清单、每点必过 validateConvergeStance（不写死行号）；G 生成后改成员/拖动不造出无提示混编组 | 39-遗留项总账 L47-F/G |
| `P-l47h-contract-stance` | 15/0 | — | L47-H 攻守 stance 契约守卫（第66轮）：四武器动作 stance 与判定互证、契约文档与注册表同源、变异自证 | 39-遗留项总账 L47-H |
| `P-m31-granule` | 22/0 | — | 宏→故事（本地）颗粒段一致性与器械白描单一真源必须闭合：F1~F4 副本宏端到端 ⇒ reasoning.consistency.consistent:true 且 storyCards/boardCards 组数对齐、颗粒段入文；人为改坏中间分镜一条机位行（F2→F5）⇒ consistent:f | 00-权威认知/06-12算法指导/09-宏转故事-本地.md §7.1 U1/U2/U3 |
| `P-m31api-consistency` | 16/0 | — | 宏→故事（API）阶段②正文叙事-动作一致性与失败分段标识必须闭合：战斗宏×②宁静正文 ⇒ ok:true（核对不拦截，与 09 A11 同设计）+ storyToneConflicts 非空 + trace ⚠（不静默）；战斗宏×②紧张正文 ⇒ 无 storyToneConflicts 键（键集纪 | 00-权威认知/06-12算法指导/10-宏转故事-API.md §7.1 U1/U2 |
| `P-m32-carrier` | 12/0 | — | 3→2 载体互认与叙事层数据面必须闭合：3→2 管线产物（五区块结构化分镜+注释）喂 05 分镜→故事（分支1）与 07 分镜→宏（结构化快速路径）都过输入门禁；11 产物（自由文本「镜头N」形态）喂 05/07 同样过（既有闭环正向确认）；管线 ir 携带 scene.mood/beats/sho | 00-权威认知/06-12算法指导/12-宏转分镜-API.md §7.1 U1 |
| `P-m32-dist` | 7/0 | — | 宏→分镜（本地）距离产出与动作中文名派生必须闭合：宏 [镜头] 行写 dist=N ⇒ 分镜行产出「距离N」，同构无 dist ⇒ 不含「距离」（判别力）；动作中文名由注册表 ACTION_TYPE_KEYS 动态派生（getActionMeta(k).cn[0] 标准用语），63 动作逐个端到端产 | 00-权威认知/06-12算法指导/11-宏转分镜-本地.md §7.1 U1/U2 |
| `P-m32api-tone` | 13/0 | — | 宏→分镜（API）叙事-动作一致性必须闭合：战斗宏（经典 COMBAT_ACTIONS ∪ 注册表 stance 攻守族）× 宁静叙事 ⇒ 管线 ok:false 且 trace 有 tone_check ⚠，冲突进 repair_loop 反馈；战斗宏×紧张叙事 ⇒ ok:true；非战斗宏×宁静 | 00-权威认知/06-12算法指导/12-宏转分镜-API.md §7.1 U2 |
| `P-macro-garment-roundtrip` | 16/0 | — | v4 换装字段 garment=/outfit= 的宏往返：A 组解析侧（旧宏缺字段落显式默认 none/0、garment=soldier 与 outfit=1 被解析为数字、多角色互不串味、含服装往返逐字节 stable）；B 组容错（白名单外 garment=foo 与越界 outfit=9  | 骨架重塑手册/第三层-外围影响/05-换装面板UI设计.md |
| `P-macro-prop-overrides` | — | — | — | — |
| `P-macro-transport` | — | — | — | — |
| `P-macro-warn` | 30/0 | — | 镜头行的解析告警：`group=` 写了中文/非法值 ⇒ 1 条 unparsed 告警且 cam.group 仍为 null（写错与没写靠 warnings 分开）；`group=A,B` 与不写 group 各 0 条告警（写对不吵、没写不吵）；`cut` 带 copyOf 缺 subject  | 封装相关事项/34-执行清单.md §5 H 组 |
| `P-magnetize-tail-align` | 20/0（第50轮 磁力尾帧时间对齐：时长不变、dryRun 按对齐后 time 预检、ti | — | magnetizePair 尾帧对齐：被动方结束时刻对齐释放方结束时刻（时长不变）；dryRun 返回 fromTime/toTime 且按对齐后 time 判定；time<0 或同轨重叠 ⇒ 拒且节点逐位未动；moving_action/no_action/already 老分支回归；无释放动作时 | — |
| `P-manifest-schema` | 12/12 | — | 判据清单自身的完整性。S3 每条字段齐全且取值合法（kind/requires/sideEffect，sideEffect 用实测 8 值穷举）；S1 file 真存在；S2 id 不重复；S4 磁盘上每个 .mjs/.cjs 都可执行文件都已登记（白名单只放 run.mjs/check.mjs）； | 判据/run.mjs 的 safe() 筛选逻辑 |
| `P-mc-outfit` | 52/0 | — | MC 风格体素外壳作为服装接入的结构不变量：A 模块自建（导出 buildMcOutfit/isMcOutfit/MC_OUTFIT_KINDS、挂点 head/body/左右上臂/左右前臂/左右大腿/左右小腿、头壳前侧双眼位分区 eye、头段挂 headPivot 替代素体头并在 detach 时 | 工单-工作台完整性追溯/MC 外壳接入 |
| `P-minimap-geometry` | 441/0 | server5010 | 小地图必须画出汇流图的真实几何，不许画示意：computeConvergeGeometry 走 _trackPosAt 出组轴（lead→support 单位向量）与组级半平面法向，side=left/right 时法向镜像，A 恒在轴左、B 恒在轴右；computeCopyFrusta 每条机位出 | 42-多镜头汇流图构建参考原理.md §9 |
| `P-note-counts` | — | — | — | — |
| `P-outfit-surface` | 27/0 | — | 换装入口的「能力面」：A 组入口存在性（主界面 #charPanelBtn/#charPanel/#charPanelBody 三件套，且按钮用 .ctrl-btn 说明真的在主控制栏）；B 组旧入口未删（#studioEquipBtn/#studioEquipPanel/#studioEquipL | 工单-工作台完整性追溯/03-UI缺口工单.md W-03 节 |
| `P-overlap-cuts-selection` | 15/0 | — | 切分点滑杆选中对象放宽解析：选中 group/converge 直接用；选中汇流动作卡（isConvergeAction 为真）经 _nearestConvergeNode(act) 反推所属组；选中 F 副本（_isFreeCamNode 且有 copyOf）经 findNode(copyOf)  | — |
| `P-pose-bridge` | — | — | — | — |
| `P-pose-keep-position` | 19/0 | — | 替换型动作（pose）保留 position 回归：显式站位节点替换成无 poseMoves 的静态 pose 后 position 原样保留、resolveTrackPosAt 不回溯出生点、汇流组 {A,B} 不丢；行走抵达（前序 walk 回溯终点）与原地姿态（原无 position 靠前序  | — |
| `P-pose-l5-roundtrip` | — | — | — | — |
| `P-pose-reconstruct` | — | — | — | — |
| `P-pose-to-seq` | — | — | — | — |
| `P-root-render` | 34/34 | — | 三格取帧必须画出快照里的 root 位移。G 源码接线（定义/挂 prototype/调用顺序 applyPose→applyRootOffset/同一份快照/世代号/seek 重放前 cancelRootOffset 及其位置）；A 幂等与基线（基线采集、同世代覆盖写、跨世代重采、零 root 回 | 工单-工作台完整性追溯/08-工作台分层体检-配合与打通.md §四 P4 |
| `P-root-scale` | 6/0/3 | — | root 位移的「语义 × 量纲」判据。守的是 v4 换体型后 root 仍是旧绝对米数这件事（2026-11-13 实测：79 个动作的 root 峰值新旧逐字节完全相同，从没重新标定）。判据不替作者决定「该跳多高」：它把后果量化成「几倍画面高」（MEDIUM 景别 viewH = 2·v4Sho | — |
| `P-s13-ir-keys` | 14/0 | — | 04-U2（K4 主体键四套归位）：cut/shot/rig=subject、follow=target（validate 硬拦越界）、converge=group、orbit=radius（offset 等价写法走编译反算）、规则5b 误写 target→subject 重映射记 notes 不静 | 00-权威认知/06-12算法指导/04-故事转宏-API.md §7.1 U2 |
| `P-s13-o32` | 36/0 | — | 03-U1（K1 o=32 三通道分类锁档）+03-U2（K2 target 消费）；同轮产品修复 startAngle=→angle= 六处落笔键名（规划器4处+cinematic-analyzer 2处），Q229 V1 期望同改注记 | 00-权威认知/06-12算法指导/03-故事转宏-本地.md §7.1 U1/U2 |
| `P-s21-blocks-evidence` | 11/0 | — | 2→1 本地分支 1（结构化五区块）A 级证据三项齐出：场景中文名（sceneTypeLabel('plains')=草原，运行时派生不硬编码）且英文 type 不回显；氛围标签（SCENE_TIME_LABELS.night=夜晚）被渲染器消费（time= 不再丢弃）；器械白描括注（support | 00-权威认知/06-12算法指导/05-分镜转故事-本地.md §7.1 U3 |
| `P-s21-tech-leak` | 7/0 | — | 2→1 本地分支 2 技术词零泄漏：57 行自由文本分镜（景别20×1行/视角5×1行/运镜30×1行/距离1行，词表从 translation-agent 源码提取）经 storyboardToStory 白描化后，产出过 verifyStory（复用 06 真源当对拍器，口径同源不建第二份黑名单 | 00-权威认知/06-12算法指导/05-分镜转故事-本地.md §7.1 U2 |
| `P-s21api-tech` | 17/0 | — | 2→1 API verify_story 技术碎片黑名单覆盖面闭合：SHOT_VIEW_RE×CAMERA_MOVE_RE 全枚举 55 词（从 translation-agent 源码提取，不手抄）中全部 47 个应拦词逐词命中「残留技术碎片」；8 排除词（插入/侧面/升降/上升/下降/跟随/环绕 | 00-权威认知/06-12算法指导/06-分镜转故事-API.md §7.1 U1 |
| `P-scene-whitelist` | 8/0 | — | 场景白名单覆盖度必须闭合：注册表 ACTION_TYPE_KEYS 的每个动作至少进一个场景 allowedActions（否则该动作在 API 模式提示词里对 LLM 不存在，被「禁止编造其他动作名」硬闸挡死）；每场景 allowed/forbidden 里的 id 必须真实存在于注册表（悬空引用 | js/prompt-kb/scenes.json + 本文件头注释（六场景白名单覆盖度） |
| `P-secondary-motion` | 33/0 | — | W-13 次级运动/微动作通用层回收（第14轮）：C1 行为断言——动作文件不带次级运动的动作（attacking/walking 等）跑帧后弹簧惯性真的写在关节上（前臂/腕 rotation 差、左腕世界坐标差 >1.5cm）；C2 setStrength(0) 归零、C3 放大单调；C4 让位规 | — |
| `P-sidebar-grouping` | 32/0 | — | 右侧边栏控件纯 DOM 分组：(a) initComboPresets IIFE 内 createElement 建 #comboPresetGroup 容器（带标题「汇流组合预设（F1–F4 正反打）」），把 comboPresetSelect 与 comboApplyBtn 从裸挂在 #scan | — |
| `P-snapshot-parity` | 32/32 | — | 三格画面的姿态快照必须等于播放时的姿态（32 断言）。A 组 4 条：flying/leap_forward/leap_backward/slide_landing 各自「模块 id == registry id」+ 同 variant 同进度下快照逐关节 == update() 实写值（4×3×5 | 封装相关事项/45-工作项-左右手性统一与根治.md §20 |
| `P-story-vocab-check` | 9/0 | — | 故事→分镜（本地）器械·调度注入三层行为必须闭合：A 攻守分档（stance pattern 计数现算自两张冻结表，攻势/守势/纯守盲区回归/混排逐行各落各档）；B 输出自检（reasoning.selfCheck 零警告、命中数与镜头行数一致——本判据是该自检信号的首个消费方，反思审查确认此前全仓 | 本文件头注释（守 story 词表：攻/守 pattern 表规模与自洽） |
| `P-support-devices` | 29/0 | — | 器械真接：_applySupport 的 slider/dolly/gimbal 由 no-op 改真运动——slider 水平 truck 2.0 格且 lookAt 锁主体、dolly 沿视线推近 1.5 格、gimbal 有主体 follow(char,[3,4,3]) 无主体原地 moveT | §7.1 |
| `P-text-convert-paths` | — | — | — | — |
| `P-text-entry` | — | — | — | — |
| `P-text-entry-dom` | 43/0 | server5010+browser | T1 的 DOM 值流：三个输入面可用 / 空文本不写空产物 / 非空文本真写入 / 六路径 / 跨级回填 / 值被下游读走 | — |
| `P-thumbnail-anchor` | 11/0 | — | 三帧缩略图按锚点取景（不藏角色）：frame-render.js 引入并复用 resolveAnchorWorldPosition；renderCardFrames 在 per-frame seek(t) 之后、渲染前对静态相机按 card.anchor 现算锚点世界坐标作 lookAt（动态相机仍 | — |
| `P-transition-mode` | 25/0 | — | W-14 过渡 mode/curve 两列回收（第17轮，照搬旧目录 characters.js:403-440 + animation-engine:169/:184/:1273-1287）：M0 PAIR_CURVES 差异集（25 条非默认曲线，默认 sine 不入表）；M1 resolveT | — |
| `P-variant-side` | 17/17 | — | 动作 variant 分支的「标签侧 == 驱动侧」（16 断言）。A 组 8 条：flying / leap-forward / leap-backward / slide-landing 的 if (variant === 'left'\|'right') 与 if (leadLeft\|leadR | 封装相关事项/45-工作项-左右手性统一与根治.md §6.6 / §16.4 |
| `P-weapon-focus` | — | — | — | — |
| `P-zoom-layer-geometry` | 18/0 | — | 三帧放大层几何（第44轮·L33 按 31 §6.1 重写）：位置基准走 #flowExpand 坐标系（viewport 的页面坐标必须换算成 left=vpRect.left-feRect.left、top=vpRect.top-feRect.top，禁止直接抄 rect.left/top —— | — |
| `P242B2-contract` | 35/0 | — | 宏文本往返 `copyOf`/`lane` 不丢（G-08 七段链路） | §7.1 G-08 |
| `P242B3-create` | 72/0 | — | 副本创建契约（四副本落位/时长/归属） | — |
| `P242B4-lane` | 38/0 | server5010+browser | 汇流图泳道与副本落位（UI 层） | — |
| `P242B5-contract` | 13/0 | server5010+browser | 契约字段集不缩水 | — |
| `P242B5-echo` | 49/0（第283轮现跑。原清单第279轮记 48/0 已过期；证据=源项目 ._verif | server5010+browser | 侧栏/卡片字段回显一致 | — |
| `P246C-multicam` | 40/0 | server5010+browser | 十项镜头参数可调 + F4>F3>F2>F1 严格序（G-05/G-06） | §7.1 G-05/G-06 |
| `P247-controls` | 49/0 | server5010+browser | 侧栏控件语义（R1~R5，含手柄 pps 一次算定 D-22） | §6.1 D-6/D-13/D-16/D-18/D-22 |
| `P247-flow` | 26/0 | server5010+browser | 汇流范围带画在成员泳道（D-7） | §6.1 D-7 |
| `P247-integrity` | 36/0 | server5010+browser | 删源级联 / 时长单源 / 副本归属（D-4/D-5/D-17） | §6.1 D-4/D-5/D-17 |
| `P247-minimap` | 22/0 | server5010+browser | 小地图四机位点 + 失效琥珀（D-15） | §6.1 D-15 |
| `P247-revoke` | 22/0 | server5010+browser | 失效 → 标黄 + 停播 + 数据保留（G-07 三件套） | §7.1 G-07 |
| `P247-surfaces` | 20/0 | server5010+browser | 侧栏/镜头链显示 `lane`/`copyOf`/半径缺省（D-8/D-9/D-10） | §6.1 D-8~D-10 |
| `P248-d20` | 20/0 | server5010+browser | 字段×节点类型分层判定（表 D，含 `rig-dead`） | §6.1 D-20 |
| `P248-minimap-click` | 16/0 | server5010+browser | 小地图副本点可点选（真实鼠标） | — |
| `P248-support` | 22/0 | server5010+browser | 器械 `support` 抖动通道（包络/锁定/复播） | §7.1 G-05 |
| `P251-flow-two-phase` | 14/0 | server5010+browser | 编辑两阶段提交（拖拽只写暂存，部署才落盘） | §2.3 |
| `P254-copy-time-drift` | 17/0 | server5010+browser | 偏移守恒：副本时刻 = 来源 + 偏移（G-03/R7 裁决） | §7.1 G-03 |
| `P256-copy-surface-text` | 67/0 | server5010+browser | 失效文案/类型名单源（字面量全库各 1 次） | §6.1 D-1 |
| `P257-flow-geometry-hit` | 32/0 | server5010+browser | 汇流图几何与点击命中（卡片宽/空白判定） | — |
| `P260-axis-drag-copy` | 8/0 | server5010+browser | 时间轴拖动作块也走 `setNodeTime` 单源（本轮新增，R7 的另一半） | §8 第278轮 |
| `P265-manual-completeness` | 36/0 | — | 手册自身完整性（基准/判据数字/路径/§引用）。2026-10-27 扩 C 组覆盖：原正则只认『编号+斜杠』（00-、03-），而真实目录名是『编号-中文名』（00-权威认知/、03-规格书/），斜杠永远对不上 ⇒ 整类路径从未被检查。现改为显式列目录名，并新增 `源项目/` 声明前缀（表示该文件 | §7.4 |
| `P274-f04c-matrix` | 253/0 | — | 8 类型 × 30 字段 = 240 格全判（表 E） | §6.1 D-23 |
| `P279-timeline-surfaces` | 14/0 | server5010+browser | 时间轴两面补齐：A 段 `getActiveCamIdentity` 必须有 UI 消费者（seek 到层 ⇒ 恰好一条轨头高亮，无镜头区间清空）；B 段时间轴表达失效（`.tl-invalid` + `title` 原因，单源）+ 非副本对照组 | §11.0 附表 / §11.1 1-5 / D-25 |
| `P283-handle-reach` | 9/0 | server5010+browser | D-24 可达性：时间轴动作时间重叠时，前块右缘时长手柄被后渲染块覆盖 ⇒ 点不到。根因 = `.tl-node` 的 `transform` 创建层叠上下文，子元素 z-index 越不出父节点。断言：A2 缺陷正面复现（未选中时确实不可达）+ A4 选中后首选命中 + A5 真拖 100px 使 | — |
| `P284-attachto-domain` | 20/0 | — | D-26：`attachTo=` 值域 `[\w]+` 比生产侧 `nid=`/`seq=`（`[\w-]+`）窄 ⇒ 合法 id 读不回，且静默截断成前缀（`n-123-ab` 读成 `n`）⇒ 同文本若另有 id 为 `n` 的动作，镜头字段被铺到无关动作上、零告警。A 段值域与往返（A1/A3 | — |
| `P285-copy-duration` | 22/0 | — | 副本时长与三条取景通道（§11.5⑤ 遗留 1）：D1 创建态事实、D2 挂载跟随来源时长而副本恒 0、D3 事件层显式 0 未被 `??1.2` 兜底、D4 默认副本不满足 orbital 门的三个条件（⇒ duration 对它非插值时长）、D5 静态/插值/跟随三通道载荷两两互异 | — |
| `P291-converge-pos-at` | 23/0（第288轮 B 口径：判定位置 = 动作时刻位置） | server5010+browser | — | — |
| `P292-camera-priority` | 12/0（第289轮 覆盖优先级：A>B>C 按轨道顺序、F4 最高、lane0>人物、只改 | server5010+browser | — | — |
| `P293-cam-lane-resident` | 21/0（第290轮 R-D11 推翻：五轨常驻 + 空轨真实点击投放） | server5010+browser | — | — |
| `P294-converge-magnet` | 38/0（第291轮 ③ 磁力 + 第292轮 S1-3 入暂存：dryRun+__edit | server5010+browser | — | — |
| `P296-band-y` | 9/0（第292轮 S1-1：范围带 y 落人物泳道，含负控制） | server5010+browser | — | — |
| `P297-minimap-refresh` | 5/0（第292轮 S1-2：refreshAll 含 _renderMinimapForP | server5010+browser | — | — |
| `P298-shot-text-contract` | 56/0 | node | 自由文本槽契约：帧位行序号==文件名序号、标注按角色位分作用域、抽行多候选的取与不取、nodeId 精确定位且失配不回退、重截后先前那张仍可读、同帧位多序号连写、角色位大小写归一、查表键序 type 优先、iTXt Description 与 .txt 逐字节相同、sidecar 十三字段、auto | — |
| `selftest-5010` | 7 页面 / 18 模块 / 3 API / 1 转换，0 失败 | node | 工作台端到端闭环：自拉 server → 7 页面 200 → 18 引擎模块 200 → 3 只读 API → **health 能力位一致性**（`capabilities.poseDetect` 必须等于按 POSEPYTHON > posepython.txt 首行 > 空 三级解析算出的解 | — |

### LIB 共享库（31 条）

| 判据 | 基线 | 前置 | 守什么 | 文档 |
|---|---|---|---|---|
| `field-extract` | 共享库 | — | — | — |
| `pngdiff` | 共享库 | — | — | — |
| `preset-list` | 共享库 | — | 12 预设清单单一真源（第36轮修 C8）：_probe_index_preset 与 _probe_preset_anchor 共用，禁止再各写副本 | — |
| `probe-anchor-12algo` | 诊断+判据双用（第36轮工单） | — | 12 算法锚点覆盖（34 断言）：A 静态接线 8 接/4 刻意不接（第37轮：1→2 本地改判为「接」，承载点在 cinematic-analyzer 的取景指令解析 + translation-agent 的渲染）；B 词典闭合（30 锚点中英规范名全回指、20 类技术/物体词不误命中、9 类取 | 第36轮工单 L0~L5 的验收器。离线零 server：node 判据/_probe_anchor_12algo.mjs |
| `probe-anchor-acc` | 诊断工具 | server5010 | — | 锚点热区像素位置探针：feet/head 热区 style 采样+时序跟随（第20轮） |
| `probe-anchor-bridge` | 诊断工具（第33轮工单） | — | 锚点桥接静态四问：Q1 解析层 7 类镜头保 anchor；Q2 编译层 move/follow/orbit/converge 是否搬运；Q3 resolveShotPose 锚点数值效应；Q4 12 预设 anchor 行数统计 | 第33轮工单前取证。工单B 后 Q2 应显示四类事件均携带 anchor |
| `probe-anchor-cross` | 诊断工具 | server5010 | — | 锚点交叉验证探针：同会话内世界坐标 vs 热区像素 vs 相机位置（第20轮） |
| `probe-anchor-runtime` | 诊断+判据双用（第33轮工单） | server5010 | 锚点端到端运行时实证（需 5010，headless CDP）：A 无锚点特写（头出画 ndcHead>1）；B anchor=head（ndcHead≈0）；C orbit anchor；D move anchor；E/F 预设同款特写（fov34）对照。工单A 后 close_up+head 距 | 第33轮工单验证器：修复前后同一用例 NDC/夹角数字对照 |
| `probe-anchor-world` | 诊断工具 | server5010 | — | 锚点世界坐标探针：_miniPreviewDebug 读 feet/head 解析 y（第20轮） |
| `probe-b01` | 诊断工具 | server5010 | — | B-01 落位链诊断探针（第11轮） |
| `probe-band` | 诊断工具 | server5010 | — | 汇流图泳道/范围带几何探针（第10轮·J-01 依赖） |
| `probe-chain-default` | 诊断工具 | server5010 | — | 默认展开验证探针：3 人物工程不碰折叠态 → 3 视口+90 热区+截图（第21轮） |
| `probe-chain-shot` | 诊断工具 | server5010 | — | 拼接视图截图探针：切 chain 标签+展开卡+可见态尺寸+全页截图（第20轮） |
| `probe-chain-view` | 诊断工具 | server5010 | — | 拼接视图 DOM 巡检探针：卡片/canvas/热区/徽章/SVG降级计数（第20轮） |
| `probe-dual-loop` | 诊断工具 | server5010 | — | 双循环探针：主页 _animate 在播放器覆盖层打开期间仍 renderer.render 的取证（第19轮根因） |
| `probe-dual-loop2` | 诊断工具 | server5010 | — | 双循环对照实验：M1 双循环 / M2 主页停渲染 / M3 主页循环全停 三态帧率（第19轮归因） |
| `probe-dual-loop3` | 诊断工具 | server5010 | — | 双循环修复验证：守卫生效后主页 render 归零取证 + 稳态帧率（第19轮） |
| `probe-dual-loop4` | 诊断工具 | server5010 | — | 双循环守卫 vs 主页循环全停 对照（第19轮：med 16.7 等价，守卫充分） |
| `probe-dup-char` | 诊断工具 | server5010 | 第29轮三修运行时实证：A 组 F1 重复段合并导入（tracks=[A,B]/并集动作/duplicate-char 告警）；B 组 F3 seek 暂停态开图真身隐藏+关图恢复（可见模型数=1）；C 组 F5 暂停态删轨清真身 | headless Edge CDP 探针（_probe_lock_action 同款骨架，需 5010）。16 断言 |
| `probe-index-preset` | 诊断工具（第32轮b） | server5010 | 主页面 12 预设真实链路全树扫描（角色数峰值/材质归属），「同人物多建模」取证 | 第32轮：结论=场景无重复建模，重叠观感为双人贴身+特写近距 |
| `probe-isolate` | 诊断工具（第32轮b） | server5010 | 遮挡法四图对比（track.visible 数据层 + 暂停帧），判定画面模型归属 | 第32轮：决定性排除同人物第二建模 |
| `probe-lock-action` | 诊断工具 | server5010 | — | 动作级锁定/落盘运行时探针（第25轮）：C1 卡头无锁定钮+2动作头锁定钮；C2 解锁 n2 只影响 n2（entry.locked/准星/卫星实体）；C3 拖 n2 实时落盘只写 n2（n1.azimuth 恒 undefined=旧口径拖B落A防回归）；C4 重锁 nodeOverride 落盘 n2+基线快照生成；C5 动作级↩恢复可用且生效 |
| `probe-player-perf` | 诊断工具 | server5010 | — | 播放性能探针：纯动作基线 / 动画搭建 World.update 路径帧率 / setBlock+rebuildChunk 微基准 / CPU 画像（第19轮） |
| `probe-preset-anchor` | 诊断（需 5010） | server5010 | 第34轮：主页面 12 预设 anchor 是否真落进播放器 cameraTrack。实证「只改预设 macro 文本块 ≠ 生效」——game.js _loadPreset 走 macroToLanguage(macro) 读 camera 结构化数组，cinematic 六预设景别写作 clos | 取证专用（12 预设逐个点开+生成，读 iframe _cutPlayer.cameraTrack.nodes）。注意 cameraTrack 在同一 iframe 内跨预设累积，单轮内不要按绝对值断言 |
| `probe-preset-dup` | 诊断工具（第32轮b） | — | 离线 12 预设角色集统计（每预设恰 2 角色） | 第32轮：预设数据面无重复 |
| `probe-scene-audit` | 诊断工具（基线=期望模型数） | server5010 | 主场景角色模型穷举清点：严格口径（仅 characterMgr 真身 + EDIT_CHARS 替身，parent===scene），逐 id 统计可见数。S0 冷启0 / S1 导入不建模型 / S2 播放3 / S3 暂停3 / S4 seek3 / S5 开图可见=3且每id≤1 / S6 关 | 第30轮 W14 修后全绿（30/30）。S13 决定性时序判据：seek+开图后 2.5s×16 采样每 id 可见≤1（第29轮 F3 曾被 _applyHandProps 每帧写回 visible=true，+100ms 翻回=假绿教训）。S15 幽灵根除（import 清 characterMgr）、S14 char-limit、S12 F1 复核、S9 人形收敛口径 |
| `probe-seq-bars` | 诊断工具 | server5010 | — | 动作卡片图形化探针：动作库三格条 + 拼接视图 DOM 巡检 + 双截图（第21轮：抓到截图库 0 资产） |
| `probe-w15-audit` | 诊断+判据双用 | server5010 | 第31轮 W15 双修运行时实证（山地场景）：A 组替身贴地（开图后 3 替身 gap=0，修前埋 23/15/11 格——editPoseForTrack 直用节点哨兵 y=0 不贴地）；B 组人形硬计数（window.__mmAvatarDraws 按 skin 分组，每 skin 恰 1、总数 | 取证+判据双用（需 5010）。真身山地 walk 中途 gap=-2 为 STEP_TOL 台阶容限边界行为，另行追溯不动物理引擎 |
| `r245-lib` | 共享库 | server5010 | — | — |
| `sixway-lib` | 共享库 | server5010+browser | — | — |
| `sixway-lib-gl` | 共享库 | browser | — | — |

### P（13 条）

| 判据 | 基线 | 前置 | 守什么 | 文档 |
|---|---|---|---|---|
| `P-minimap-gaming` | 第101~104轮小地图游戏化结构不变量（16 断言：D1 显式接线/D3 单源与消费方分野 | — | J1a~J6b：防显式position回退、口径分叉复发、可视化/写回契约破坏、假统一公式复制、失效态退化纯色、死CSS回填 | 07-探针/第104轮-遗留部署/实施记录.md |
| `P29-dup-char-import` | 无（断言内联） | — | 人物级去重合并（第29轮·F1）：重复 [人物X] 段合并进首段（标量首段为准、actions 并集）、duplicate-char 告警、无告警宏不带 warnings 键零回归、导出往返收敛 | 第29轮盘查实证 parseMacroLanguage 对重复段头无条件 push（characters=[A,B,A]）⇒ 双轨同 id：小地图双套图标/EDIT_CHARS flip-flop 重建/播放跳位。修法=合并（改名方案被复盘否决：改名新建第4轨，重复模型仍在场） |
| `P29-editchar-shadow` | 无（断言内联） | — | 替身×真身重影修正（第29轮·F3）：替身在场隐藏真身；恢复函数 _restoreLiveVisibility 尊重 track.visible；三条清理路径（sync 清理分支/clearEditCharacters）全部接线恰 3 处；否决记录防方案回退（跳过建替身会回归第128轮改了却看不到） | 静态锚判据（P-chain-lock-action 同款骨架）。seek/暂停后开图真身+替身同场重影；applyTlSeek 的「清了又建」在隐藏方案下不再产生重影，129轮与101轮两修复保全，F4 独立修改作废 |
| `P29-track-lifecycle` | 无（断言内联） | — | addTrack 首个未占用字母防撞（第29轮·F2；删A再加≠C）；removeTrack 同步 characterMgr.remove 清真身（第29轮·F5 防孤儿模型）；正常 A,B,C 顺序零回归 | addTrack 纯长度推导删轨后再加必撞 id；removeTrack 只 splice 不清真身（暂停态孤儿模型）。离线 CutPlayer 实例断言（_init 桩，P-l47fg 同款） |
| `P30-w14-static` | 无（断言内联） | — | 第30轮四修静态锚：A1 window._editCharIds 暴露；A2/A3 _applyHandProps+setTrackVisible 编辑态占用让渡守卫（editHeld）；A4 importMacroLanguage 清 characterMgr（W14-2 幽灵）；A5 char- | 静态锚只证明代码存在；运行时行为（含每帧覆盖回归）由 _probe_scene_audit.cjs S13 决定性时序采样判定（seek+开图 2.5s×16 采样每 id 可见≤1） |
| `probe-anchor-framing` | 28/0 | — | 取景指令→锚点（第37轮工单 L1~L4，28 断言）：① 作用域=指令宾语窗口（10 例，含「特写他的眼睛，握紧右拳」只出 head、「推向城门」不猜）；② 具体优先（右手/左拳不再同时出 hands，30 锚点 label 在窗口内回指自身）；③ 1→2 认显式取景指令（产出特写族 + 锚点=头 | docs/工单-第37轮-观察项追溯.md L1~L4 验收。离线零 server：node 判据/_probe_anchor_framing.mjs |
| `probe-clause-coverage` | 24/0 | — | 子句级覆盖（第42轮工单 A~E，24 断言）：A 切分（台词句无逗号也能切出说话/反应两段、引号内逗号不是子句边界、台词在句首同样分两段、纯台词单句不切碎）；B 顺序与归属（说话镜是句子镜不拿动作假装、反应镜仍是 nod beat、desc 顺序=说话→点头、景别不塌成一张）；C 不退化（战斗+氛 | docs/工单-第42轮-子句级覆盖.md §4。离线零 server：node 判据/_probe_clause_coverage.mjs |
| `probe-content-coverage` | 23/0 | — | 内容驱动不许吞句 + 取景指令带距离（第41轮工单 A~F，23 断言）：A 覆盖不变量（18 例多句输入「镜数 ≥ 有内容句数」，改前 12/18）；B 出处不变量（句子镜 sourceText 必在原文、先后序=原文序、补镜排在 beat 之前）；C 具体修复（广场三句/骑士三句/鞠躬+沉默/两 | docs/工单-第41轮-未覆盖句保底.md §5。离线零 server：node 判据/_probe_content_coverage.mjs |
| `probe-displace-framing` | 47/0 | — | 细节+位置改变的景别降档（第44轮工单 A~F，47 断言，K13）：A 判据单元 hasDisplacement（扑向/追了上去/逃离/离开/冲到/跑回/逃出/走向/奔向 9 条命中；砸向/劈向/砍向/扎向/摔向/锤击/撕开/抬手推开门 8 条手部挥击不命中；逃避/追忆/离别/冲动/冲突/背影/走 | docs/工单-第44轮-位移降档.md §2~§4。离线零 server：node 判据/_probe_displace_framing.mjs |
| `probe-insert-shot` | 47/0 | — | 残句插入镜·可拍性判定（第43轮工单 A~G，47 断言；D 组期望第44轮改判）：A 可拍单元（拔剑/举剑/咬唇/脱外套/拍肩/握拳/单膝/放碗/擦泪 9 条为正，气氛紧张/致谢/一言不发/心里泛酸/天色暗/事情复杂 6 条为负）；B 位移排除（走向门口/冲向敌人/冲上山坡/跑向城门 不补，抬手推 | docs/工单-第43轮-残句插入镜.md §3~§4；第44轮 §2（D 组改判）。离线零 server：node 判据/_probe_insert_shot.mjs |
| `probe-sentence-fallback` | 30/0 | — | 句子驱动回退（第39轮工单 L1~L6，30 断言）：A 回退面（7 个零动作故事全走句子驱动、phase 带 sentence 标记、actions 故意为空）；B 内容保真（desc 2-gram 重合≥60%、6字与33字产物不同、台词从 desc 剥离归字幕、原句含 \| → 不切碎行结构）； | docs/工单-第39轮-句子回退.md L1~L6 验收。离线零 server：node 判据/_probe_sentence_fallback.mjs |
| `probe-sentence-framing` | 31/0 | — | 句子类型→景别（第40轮工单 L1~L5，31 断言）：A 词典闭合（四类齐全、景别∈SHOT_SIZE_RANK 且 PERSON.shot=null、环境/群像→远景 微表情→特写、空句→null、单字「颤」已双字化、人群带负向断言）；B 分类正确率（37 调参 + 8 留出共 46 句：ENV | docs/工单-第40轮-句子类型景别.md L1~L5 验收。离线零 server：node 判据/_probe_sentence_framing.mjs |
| `probe-shot-priority` | 32/0 | — | 景别优先级表（第38轮工单 L1~L6，第39轮扩到 32 断言）：A 表闭合（28 动作键 ⊆ ACTION_LEXICON 80 / anchor ⊆ ANCHOR_GROUPS 30 / shot ⊆ SHOT_LEXICON 15 / 头面系不得配中景以远 / 战斗系不得配特写族 / 位移集 | docs/工单-第38轮-景别优先级表.md L1~L6 验收。离线零 server：node 判据/_probe_shot_priority.mjs |

### T 工具（19 条）

| 判据 | 基线 | 前置 | 守什么 | 文档 |
|---|---|---|---|---|
| `clean-edge-profiles-py` | — | — | — | — |
| `F01-regress` | — | server5010 | — | — |
| `gen-index` | — | — | 由 manifest.json 生成 README.md（单向投影，手改 README 会被覆盖） | README.md |
| `P246-reanchor` | 工具 | — | — | — |
| `P246-reanchor2` | 工具 | — | — | — |
| `P247-lines` | 49锚点/0缺失/0重复 | — | — | — |
| `P249-field-consume` | 工具 | — | 产出「字段 → 跨文件消费点集合」 | — |
| `P249-probe-granularity` | 工具 | — | 证据粒度体检（单行 vs 集合） | — |
| `P250-bare-lines` | 工具 | — | 文档裸行号校验（`--locate` 现算真实行号） | — |
| `P253-reanchor` | 工具 | — | 行号重锚（第277轮版） | — |
| `P262-doc-reanchor` | 工具 | — | 文档重锚（批量模式） | — |
| `P263-reanchor-selfcheck` | 工具 | — | 重锚自检（改前/改后对照） | — |
| `P264-reanchor-proof` | 工具 | — | 重锚取证（逐条证据）。standalone:false 的理由：输入是 归档/备份-2026-10-20-P19景别UI/docs，干净重建后不存在 ⇒ 零样本。旧版在零样本上打印「✓ 零漏改零错改」，是把「没有样本」伪装成「样本全对」；现改为显式退出 2 报不可验证，故不带 --id 跑它不是判据 | — |
| `P267-v5-reanchor` | 工具 | — | V5 快照重锚 | — |
| `P280-export-consumers` | 工具：导出消费者盘点 | browser | 全部 `window._x` 导出的消费者盘点（产品内 / js 内 / 探针侧）+ 零消费者汇总；扫描语料 228 份（`判据`/`镜头算法`/`studio`/`lib` 递归，排除 `node_modules`），输出首行按 vcorpus.length 自证范围（★ 第5轮更正：原写「881 | — |
| `P295-audit-confirm` | — | server5010+browser | — | — |
| `P299-v5-reanchor-batch2` | 工具 | — | V5 快照重锚（批2 后 cut-player.html +46 行）：9 条锚点按 fp 唯一命中纯位移改行号；P07/P13 两条退化锚点（空行 fp / 单字符 } fp）换指现象原文的证据行；cam字面量行 5482→5517；写盘前 node --check 语法自保；dry-run 证明 | — |
| `Q163-line-anchors` | — | — | — | — |
| `Q237-matrix` | — | server5010 | — | — |

### V 变异自检（23 条）

| 判据 | 基线 | 前置 | 守什么 | 文档 |
|---|---|---|---|---|
| `P242B2-mutate` | 变异自检 | — | — | — |
| `P242B3-mutate` | 变异自检 | — | — | — |
| `P242B4-mutate` | 变异自检 | — | — | — |
| `P242B5-mutate` | 变异自检 | — | — | — |
| `P246C-mutate` | 变异自检 | — | — | — |
| `P247-controls-mutate` | 变异自检 | browser | 侧栏控件语义（R1~R5，含手柄 pps 一次算定 D-22） | §6.1 D-6/D-13/D-16/D-18/D-22 |
| `P247-flow-mutate` | 变异自检 | — | 汇流范围带画在成员泳道（D-7） | §6.1 D-7 |
| `P247-integrity-mutate` | 变异自检 | — | 删源级联 / 时长单源 / 副本归属（D-4/D-5/D-17） | §6.1 D-4/D-5/D-17 |
| `P247-minimap-mutate` | 变异自检 | — | 小地图四机位点 + 失效琥珀（D-15） | §6.1 D-15 |
| `P247-revoke-mutate` | 变异自检 | — | 失效 → 标黄 + 停播 + 数据保留（G-07 三件套） | §7.1 G-07 |
| `P247-surfaces-mutate` | 变异自检 | — | 侧栏/镜头链显示 `lane`/`copyOf`/半径缺省（D-8/D-9/D-10） | §6.1 D-8~D-10 |
| `P248-d20-mutate` | 变异自检 | — | 字段×节点类型分层判定（表 D，含 `rig-dead`） | §6.1 D-20 |
| `P248-minimap-click-mutate` | 变异自检 | — | 小地图副本点可点选（真实鼠标） | — |
| `P248-support-mutate` | 变异自检 | — | 器械 `support` 抖动通道（包络/锁定/复播） | §7.1 G-05 |
| `P257-mutate` | 变异自检 | — | — | — |
| `P265-mutate` | 变异自检 | — | — | — |
| `P279-mutate` | 4/4 全杀 | — | — | — |
| `P284-mutate` | 4/4（3 杀 + 1 预期存活） | — | — | — |
| `P285-mutate` | 2/2 全杀 | — | — | — |
| `P291-mutate` | 10/0（M1 杀 A1/A4/E1/F1，M2 杀 E1/E3） | — | — | — |
| `P292-mutate` | 6/0（M1 杀 A1/A2/A3/C2、M2 杀 B1/B3、M4 杀 B2、M3 杀 A | — | — | — |
| `P293-mutate` | 5/0（M1 杀 14 条含 A1、M2 杀 A7b/C3、M3 杀 B2） | — | — | — |
| `P294-mutate` | 10/0 全杀（M1~M7 + M98 + M99） | — | — | — |

## 3 命名与引用约定

- **判据 id** = 脚本文件名去掉扩展名（`P294-converge-magnet.cjs` → `P294-converge-magnet`）。
- 文档引用判据一律写 `判据/<id>`，**不写扩展名、不写行号、不写 `.out`**。
- 引用已不存在的历史探针写 `已归档/<id>` —— 前缀本身就是「已知它不在盘上」的声明，`check.mjs` 会统计但不会拦。
- `check.mjs` 的 `△ 缺口` 是**已声明但客观缺失**（如 `BASELINE-r176.txt`）：既不算通过，也不算不一致。
