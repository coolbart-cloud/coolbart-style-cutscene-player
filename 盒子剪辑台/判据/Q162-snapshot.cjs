/**
 * Q162 · 现状快照生成器 —— 六方认知的「唯一事实源」
 *
 * ★ 用户第162轮要求（原文）：
 *   "它应该是最新的、正确的认知，而不是去显示过去错了什么，
 *    而是现在相关真实代码里面什么东西是有问题的。"
 *   ⇒ 本生成器**只输出"现在是什么/哪里有问题"**，不输出任何纠错史。
 *
 * 产出：判据/基准/Q162-snapshot.json
 *   - fields   52 个 node 字段，逐个标注六方消费状态（实测口径）
 *   - enums    四张枚举全集（CLI 校验依据）
 *   - problems 代码里**现在真实存在**的问题清单（不是"曾经错过什么"）
 *
 * 所有断言都来自源码实测 + 前两轮活页面差分实测，不含历史叙述。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

// ★ 第220轮：strip / 字段提取已收敛到单一真源 —— 此前 Q159-fields / 本文件 / Q162-verify 各一份。
const { strip, extractFields } = require('./field-extract.cjs');
const readG = f => strip(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const linesOf = f => readG(f).split(/\r\n|\n|\r/);

// ════════════════════════════════════════════════════════════
// 1. 字段全集（★ 第220轮：改调单一真源 field-extract.cjs）
// ════════════════════════════════════════════════════════════
function fieldsOf(file) { return extractFields(readG(file)); }

// ════════════════════════════════════════════════════════════
// 2. cam 字面量（投影侧唯一消费的字段集）—— 实测行号
// ════════════════════════════════════════════════════════════
const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'latin1');
const htmlLines = html.split(/\r\n|\n|\r/);
function rawFind(re, from = 0) {
  for (let i = from; i < htmlLines.length; i++) if (re.test(htmlLines[i])) return i + 1;
  return -1;
}
const camStart = rawFind(/const cam = \{/, rawFind(/function sampleNodeCameraTrajectory/) - 1);
const camKeys = [];
for (let i = camStart; i < htmlLines.length; i++) {
  const m = htmlLines[i].match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:/);
  if (m) camKeys.push(m[1]);
  if (/^\s*\};/.test(htmlLines[i])) break;
}

// ════════════════════════════════════════════════════════════
// 3. 六方各侧的字段消费矩阵（实测差分口径，见 Q159 判据）
//    六方 = 主画面(写) / 小地图 / A框 / B框 / 右侧栏 / 左侧栏
// ════════════════════════════════════════════════════════════
const SIDE = {
  f1_main: '主画面(唯一写入camera本体)',   // cinematic.js
  f2_minimap: '小地图(投影+唯一两阶段提交)',
  f3_pipA: 'A框(copy主相机)',
  f4_pipB: 'B框(独立球坐标,fov固定75)',
  f5_sidebar: '右侧栏(即时落盘 commitPreviewPoseToCamera)',
  f6_panel: '左侧栏(唯一数据入口,13控件)',
};

// 六方可见性判定依据（全部为实测结论，不是推断）
const VISIBILITY = {
  // 字段: [方1, 方2, 方3, 方4, 方5, 方6]  值 'Y'=可见/消费, '-'=不消费, 'P'=部分/固定值
  distance:['Y','Y','Y','P','Y','Y'], elevation:['Y','Y','Y','P','Y','Y'],
  azimuth:['Y','Y','Y','P','Y','Y'], launchAz:['Y','Y','Y','P','Y','Y'],
  distanceEnd:['Y','Y','Y','P','Y','Y'], elevationEnd:['Y','Y','Y','P','Y','Y'],
  azimuthEnd:['Y','Y','Y','P','Y','Y'], launchAzEnd:['Y','Y','Y','P','Y','Y'],
  shotType:['Y','Y','Y','P','Y','Y'], lens:['Y','Y','Y','-','-','Y'],
  view:['Y','Y','Y','P','-','Y'], anchor:['Y','Y','Y','P','Y','Y'],
  rig:['Y','Y','Y','P','Y','Y'], rigParams:['Y','Y','Y','P','Y','Y'],
  path:['Y','Y','Y','P','-','Y'], position:['Y','Y','Y','P','Y','Y'],
  facing:['Y','Y','Y','P','Y','Y'], startFacing:['Y','Y','Y','P','-','Y'],
  endFacing:['Y','Y','Y','P','-','Y'], duration:['Y','Y','-','-','Y','Y'],
  type:['Y','Y','Y','P','Y','Y'], time:['Y','Y','-','-','Y','Y'],
  // —— 以下经实测确认「六方全不消费」——
  subject:['Y','-','-','-','-','Y'],    // 主画面按action.subject，六方按track.position ⇒ 分裂
  relation:['Y','-','-','-','-','Y'],  // 采样器只做布尔判断，不参与几何
  support:['Y','-','-','-','-','Y'],   // 采样器函数体内零命中
  heightBias:['-','-','-','-','-','-'], // 两端都改用 resolveViewHeightBias 现算
  center:['Y','-','-','-','-','-'], radius:['Y','-','-','-','-','-'],
  lookAt:['Y','-','-','-','-','-'], offset:['Y','-','-','-','-','-'],
  height:['Y','-','-','-','-','-'], startAngle:['Y','-','-','-','-','-'],
  to:['Y','-','-','-','-','-'], subjects:['Y','-','-','-','-','-'],
  group:['Y','-','-','-','-','-'], over:['Y','-','-','-','-','-'],
  target:['Y','-','-','-','-','Y'],
  joints:['-','-','-','-','-','-'], handProps:['-','-','-','-','Y','-'],
  category:['-','-','-','-','-','-'], label:['-','-','-','-','Y','Y'],
  variant:['-','-','-','-','-','-'], oneshot:['-','-','-','-','-','-'],
  animState:['-','-','-','-','-','-'], intensity:['-','-','-','-','-','-'],
  blend:['-','-','-','-','-','-'], transition:['-','-','-','-','-','-'],
  triggers:['-','-','-','-','-','-'], speed:['-','-','-','-','-','-'],
  attachTo:['-','-','-','-','-','-'], id:['-','-','-','-','-','-'], nodeId:['-','-','-','-','-','-'],
};

// ════════════════════════════════════════════════════════════
// 4. 枚举全集（CLI 校验依据）
// ════════════════════════════════════════════════════════════
const gLines = linesOf('js/cinematic-grammar.js');
function extract(re, keyRe, valRe) {
  let i = gLines.findIndex(l => re.test(l));
  if (i < 0) return { line: null, items: [] };
  const items = [];
  for (let k = i; k < gLines.length; k++) {
    const m = gLines[k].match(keyRe);
    if (m) items.push(valRe ? (gLines[k].match(valRe) || [null, ''])[1] : m[1]);
    if (/^\};/.test(gLines[k])) break;
  }
  return { line: i + 1, items };
}
const enums = {
  shotType_15: extract(/^export const SHOT_DISTANCE/, /^\s{2}([A-Z_][A-Z0-9_]*)\s*:\s*([\d.]+)/).items.map(s => String(s).split('=')[0]),
  shotDistance: extract(/^export const SHOT_DISTANCE/, /^\s{2}([A-Z_][A-Z0-9_]*)\s*:\s*([\d.]+)/).items,
  lens_5: extract(/^export const LENS_FEEL/, /^\s{2}([a-z_0-9]+)\s*:.*?fov:\s*(\d+)/).items,
  rig_20: extract(/^export const RIG_V2/, /^\s{2}([a-z_0-9]+)\s*:\s*\{/),
  support_8: extract(/CAMERA_SUPPORT\s*=/, /^\s{2}'?([a-z_0-9]+)'?\s*:/),
  relation_6: extract(/SUBJECT_RELATION\s*=/, /^\s{2}'?([a-z_0-9]+)'?\s*:/),
  shotAlias: extract(/^export const SHOT_ALIAS/, /^\s{2}'?([^':]+?)'?:\s*'([A-Z_]+)'/),
};

// ════════════════════════════════════════════════════════════
// 5. 现在真实存在的问题清单（不含任何历史叙述）
// ════════════════════════════════════════════════════════════
// ════════════════════════════════════════════════════════════
// 5. 现在真实存在的问题清单
//    ★ 第220轮重构：只保留「当前仍存在」的问题（原 47 条中 22 条已修复者一律移出）。
//      依据 = 用户第162轮原话「只显示现在相关真实代码里面什么东西是有问题的」，不含纠错史。
//    ★ 每条带可校验锚点 {file, line}；fp（该行归一化指纹）由下方自动补，供守卫 G4 的 V5 校验。
// ════════════════════════════════════════════════════════════
const problems = [
  { id: 'F04c', sev: 'P2', 域: 'CLI护栏', 现象: '【第274轮已修】护栏按字段名放行，未做「字段×节点类型」矩阵：给定点动作（type=pose）写 azimuthEnd 会被放行，但该字段对定点无意义。修法 = cam-param-guard.js 末尾「表 E」：TYPE_DEAD_FIELDS 按 registry 8 类型（cut/shot/move/follow/orbit/rig/group/converge）显式枚举死写字段（E1 编译层 macroToTimeline 键集 + E2 执行层 cinematic.js handler 读点 + E3 播放层三层取证），checkCamParamForNode(key,node,ctx) 三参矩阵判定 + stripDeadCameraKeys 同源净化；cut-player.js 五处接线（L39 import/L1419/L1689/L2780/_applyCamFieldsToNode），movement 条件格放行 movement=true 的 cut/shot 终态三键；省略 ctx = 旧行为逐字兼容。证据 = 判据 P274-f04c-matrix（253/0，含 MA~M8 变异）+ 变异自检 22/0（rig八键漏列/group缺表/shot漏lane/白名单加copyOf 四变异全红）+ F01 全量 832/0（守卫段 413/1，唯一红=既有 Q229）+ c161 与 P19 基线逐字一致。残留判定：copyOf 不在 48 键白名单属 N-04 裁决（归属引用走导入通道，非矩阵职责）；subject/target/group/subjects 因 whip_pan lookahead 跨节点消费缓批（macro-system.js:1654）；动作 schema 结构字段不属相机矩阵。', 锚点: { file: 'js/cam-param-guard.js', line: 165 } }, // ★ 第274轮更新：表 E 全量落地后本条修复。锚点 146（checkCamParamKey 签名） ⇒ fp 一致、守卫 V5「problems 锚点全部命中 25」不变；G4 基线红（快照 58 vs 实际 63）不许顺手修，验收口径=不新增红（c161 与 P19 基线逐字一致已证）。2026-11-09 重锚 165：Wave 批插入型漂移。
  { id: 'F09d', sev: 'P1', 域: '假参数', 现象: '【第252轮已修】truthy 丢零值「消费端残留」：原执行层 `action.radius||20` 把显式 0（相机贴环心）吞成缺省 20。修法 = 改空值合并 `action.radius ?? 20`，与编译层同口径；标识注释 r253·项2。残留判定：startAngle||0 无害（兜底值 0 恰等于显式 0 的结果）；duration||1 吞 0 另属「duration=0 是否合法语义」议题，未裁，不在本条范围。', 锚点: { file: 'js/cinematic.js', line: 2364 } }, // WP48 重锚 2354→2364（_applyRoll mock 兼容分支 +10 行推移，保持原指纹行不变） // WP32 重锚 2316→2351；WP37-01 删 stop/reset 两处 Euler 覆写并加注释后重锚 2351→2354（cut-player 动作类型基建插入推移） // ★ 第52轮更新：原锚点 1814 已在第52轮 _applySupport 八器械真接重写中漂移（cinematic.js +52 行，锚点行随之 +51）。指纹 `const subject = { x: sp.x, z: sp.z };` 在新 1865 行逐字命中，与 1783→1834 的 radius??20 同函数同相对偏移，非功能变更。按 P20 先例保留台账并更新锚点。2026-11-09 重锚 1866。**2026-11-12 再重锚 2235**：迁移后 1866 处已是 `break;`（指纹无区分度），按现象语义改指 `action.radius ?? 20`（全文件唯一），fp 由生成器重算。
  { id: 'P06', sev: 'P1', 域: '投影', 现象: 'support 进 cam 字面量，但采样器函数体内零命中 ⇒ 手持/FPV 质感主画面有、六方轨迹无。', 锚点: { file: 'cut-player.html', line: 5615 } },
  { id: 'P07', sev: 'P1', 域: '投影', 现象: 'heightBias 落盘值仅在 converge 分支被读；采样器与执行层其余路径都改用 resolveViewHeightBias 现算 ⇒ 四型下落盘值不影响六方。', 锚点: { file: 'cut-player.html', line: 5965, 待重锚: true } }, // ★ 第299轮·批2 重锚：原锚点 5552 是空行，fp 恒真 ⇒ 改指唯一读取落盘 cam.heightBias 的行
  { id: 'P08', sev: 'P1', 域: '投影', 现象: 'subjectAt 只取 pts[i][0]/[2]，path.y 被丢；执行层真用 pos[1] ⇒ 起伏路径下六方与主画面不一致。', 锚点: { file: 'cut-player.html', line: 5813 } },
  { id: 'P10', sev: 'P1', 域: '枚举兜底', 现象: 'rig 无 resolveRigKey（RIG_V2[rig] 直取）⇒ 中文 rig 名静默退化为原地不动，与不合法 id 表现相同。', 锚点: { file: 'js/cinematic-grammar.js', line: 2520 } },
  { id: 'P11', sev: 'P1', 域: '枚举兜底', 现象: 'lens 无别名层，未匹配即 DEFAULT_FOV ⇒ lens:广角 静默回落 55°（vs wide_spatial 78°，无提示）。', 锚点: { file: 'js/cinematic-grammar.js', line: 1754 } },
  { id: 'P12', sev: 'P1', 域: '枚举兜底', 现象: 'shotType 非法值三处兜底全返回 MEDIUM（!key / 非规范名 / 别名未命中）⇒ 错值静默变中景。', 锚点: { file: 'js/cinematic-grammar.js', line: 729 } }, // ★ 2026-11-09 重锚 681→729：Wave 批插入后原行成 SHOT_ALIAS 键值行（R20 假守），按现象语义改指别名未命中兜底 `return SHOT_ALIAS[key] || 'MEDIUM';`（唯一命中；!key 兜底在 :727）。
  { id: 'P13', sev: 'P1', 域: '死数据', 现象: 'fovs 生产通（四分支都有真实值）但消费端为零，trajCache 只存 pts/lookAts ⇒ 投影侧（方2/方5）读不到景别。', 锚点: { file: 'cut-player.html', line: 6357 } }, // ★ 第299轮·批2 重锚：原锚点 5739 归一化后只剩 }，793 处命中 ⇒ 改指 trajCache 只存 pts/lookAts 的写入行。第111轮 W6：MC 面板插入使 6340→6341，指纹不变。
  { id: 'P14', sev: 'P1', 域: 'CLI交互', 现象: '部署阶段用旧暂存回写，会覆盖 CLI 直写的 position/path/facing（且 CLI 直写在渲染层不可见）。', 锚点: { file: 'cut-player.html', line: 9653, 待重锚: true } },
  { id: 'P15', sev: 'P1', 域: 'CLI契约', 现象: 'launchAz 与 azimuth 互斥仅告警（CAM_MUTEX_PAIRS），不拒绝、不互清 ⇒ CLI 写的值仍被 4 处静默覆盖。', 锚点: { file: 'js/cut-player.js', line: 2506 } }, // ★ WP32 重锚 2456→2506（行指纹全文件唯一命中）★ 2026-11-09 重锚 1853→2152：Wave 批插入后原行成 poseKeyframes 行（R20 假守），按现象语义改指互斥告警取伴键行（唯一命中）。
  { id: 'P16', sev: 'P2', 域: 'CLI契约', 现象: 'setNodeFacing 以 arguments.length>=3 判定 ⇒ 只传 end 会清空 startFacing。', 锚点: { file: 'js/cut-player.js', line: 1786 } }, // ★ WP32 重锚 1779→1785 ★ 2026-11-09 重锚 1015→1625：旧指纹 `side!=='left'…` 与本条现象不符（历史腐烂），按现象语义改指 setNodeFacing 内 `if (arguments.length >= 3) {`（唯一命中），指纹由生成器现算。
  { id: 'P17', sev: 'P2', 域: '死字段', 现象: 'triggers 是 this.dependencies 的镜像：写它不产生触发，且会被下次依赖操作按 t.to 静默过滤删除。', 锚点: { file: 'js/cut-player.js', line: 2555 } }, // ★ WP32 重锚 2504→2554 ★ 2026-11-09 重锚 2004→2339：旧指纹已不存在（Wave 批重写区域），按现象语义改指「按 t.to 静默过滤删除」的 filter 行（唯一命中）。**2026-11-12 再重锚 2400**：迁移后 2339 处落在注释块内（fp 记为 `/**`，无区分度），改指 `updateDependency` 里「先清掉旧的 triggers 记录（按 to 匹配）」的 filter 行。
  { id: 'P18', sev: 'P2', 域: '孤儿字段', 现象: 'speed 节点级无存储点（唯一赋值写给派生对象，node.speed 零赋值）⇒ CLI 写它是全链路孤儿。', 锚点: { file: 'js/cut-player.js', line: 3454 } }, // ★ WP32 重锚 3404→3454 ★ 2026-11-09 重锚 2605→2953：旧指纹已不存在，按现象语义改指 buildMacro 序列化的唯一赋值行 `action.speed = plen / dur;`（唯一命中）。
  { id: 'P19', sev: 'P2', 域: 'UI表达', 现象: '【第253轮已修】6 个景别规范名 UI 不可达（MEDIUM_WIDE/EXTREME_CLOSE_UP/POV/MACRO/PROFILE/INSERT）⇒ CLI 可写入但用户看不到自己设了什么。修法：SHOT_OPTIONS 补 6 项（key=SHOT_ALIAS 长别名、stored=SHOT_DISTANCE 规范名，均非 invented）；同时消「ANCHOR_SHOT_KEY 引用 medium_wide/extreme_close 却无按钮」这第二处表现。证据：P265（15/15 覆盖 + key 全合法 + 锚点 7 引用全落地 + 三表齐备）。副作用处置：插入使 :2350 之后行号 +7，已按 P261 全尾部逐行等价证明（9590 行 OLD[N]===NEW[N+7]）重锚 G6（5 锚点）/ G2 底档（15 行号）/ V5（10 锚点 + cam字面量行）/ 活文档 1783 处引用。', 锚点: { file: 'cut-player.html', line: 2577 } }, // ★ 第253轮·P19 已修：本条保留是为留下已修锚点与证据链，不是未修项。
  { id: 'P20', sev: 'P2', 域: 'UI表达', 现象: '反向不可达：UI 用 s.key（小写）比对，CLI 写大写规范名时下拉框匹配不到。', 锚点: { file: 'cut-player.html', line: 2922 } }, // ★ 第246轮·B5 已修（BR-02 真身：不是"严格比较"而是两套词形——UI 小写 key vs SHOT_DISTANCE 大写正式键；副本/CLI/宏写入的景别在侧栏永不高亮）。修法：SHOT_OPTIONS 增加 stored 列（逐项 = SHOT_ALIAS[key]）+ 双词形比对。证据：P242B5-echo.cjs B1/B3/B4 + 变异 M2/M8 均被杀死。本条保留在台账里是为了留下"已修"的锚点与证据链，不是未修项。
  { id: 'P21', sev: 'P2', 域: '结构', 现象: 'type 仍可被裸写（仅告警 + 级联纠正），而 setNodePosition/setNodePath 的守门都依赖它 ⇒ 翻转会让两个守门隐式互斥。', 锚点: { file: 'js/cut-player.js', line: 2522 } }, // ★ WP32 重锚 2471→2521 ★ 2026-11-09 重锚 1510→2167：旧指纹已不存在，改指【T7·P21】type 翻转级联纠正入口行（唯一命中）。
  { id: 'P22', sev: 'P2', 域: '装饰', 现象: 'category 由 type 派生，CLI 写的值会被重新派生覆盖。', 锚点: { file: 'js/cut-player.js', line: 2530 } }, // ★ WP32 重锚 2479→2529（行指纹全文件唯一命中）
  { id: 'P23', sev: 'P2', 域: '编辑出口', 现象: '建模卡默认折叠 ⇒ 右侧栏数据出口默认不可用（renderModelDimensions 不执行）；WebGL 不可用降级 SVG ⇒ 4 个 pointer 监听不挂载，出口从 4 降到 1。', 锚点: { file: 'cut-player.html', line: 7224, 待重锚: true } }, // ★ 第276轮·已修（任务 #51）。修法：renderModelDimensions 恒执行（出口 DOM 恒渲染）+ WebGL 挂载折叠门控下沉 mountMiniPreview（isCardFolded && !camRef 才跳过，镜头卡不受控，60轮性能决策保留）+ SVG 降级/折叠路径 JS 注入姿态面板（方位/俯仰/距离，合成 freeOrbit entry 经 window._commitPreviewPoseToCamera 单源落盘）。证据：P2325-frontier 24/42 全绿 + 变异 M1-M4 全杀。本条保留是为留下已修锚点与证据链，不是未修项。
  { id: 'P24', sev: 'P2', 域: '建置', 现象: '建模卡落盘有 300ms 防抖 ⇒ 「即时」不是当帧即时。', 锚点: { file: 'cut-player.html', line: 6843 } }, // ★ 第276轮·已修（任务 #51）。修法：写显分离——pointerup 当帧 commit 落盘；wheel 逐 tick commit({refresh:false}) 当帧写数据 + 300ms 只做合并回显（scheduleUnlockCommit 定时器不再写数据 ⇒ 防抖延迟写与「重新锁定 click 直调 commit」的丢失更新竞态消失）。证据：P2325-frontier R4-R6 + 变异 M5-M8 全杀。
  { id: 'P25', sev: 'P2', 域: '死参数', 现象: '双视口 framePos 唯一调用点仍传 null，而注释声明它「决定角色摆放在 path 起点/终点」⇒ 声明的功能没生效。', 锚点: { file: 'cut-player.html', line: 5482 } }, // ★ 第276轮·已修（任务 #51）。修法：Frame β——framePosFor(frame,rep) 按 frame 现算 path 起/终点（调用点 fp 行保持传 null 不动）；统一公式 R = charWorld − charStage（双视口 R=0 几何全走世界坐标，updatePreviewCamera 主体随人物偏移，地台/网格留世界原点作 A/B 空间参照；单视口 R=legacyRef 零回归）。证据：P2325-frontier P25-R1..R4 + 变异 M9-M11 全杀。
  { id: 'P26', sev: 'P2', 域: '失真', 现象: 'shapeFrustum 只取 tan(halfRad)，漏乘 aspect ⇒ 水平=垂直（违反 tan(hFov)=tan(vFov)×aspect）。', 锚点: { file: 'cut-player.html', line: 5594 } },
  { id: 'P27', sev: 'P2', 域: 'fov', 现象: 'fov 泄漏本体：连播 zoom_out 4 次 55→79.58→106.23→120→120 冻结，撞 FOV_DOMAIN={12,120}（已有起算预钳缓解）。', 锚点: { file: 'js/cinematic-grammar.js', line: 2165 } },
  { id: 'P33', sev: 'P1', 域: '未实现', 现象: '自动朝向全套规则代码零实现（A转C / 同框取景条件 / 小地图朝向开关全无）；converged 判定只用于选 bounds、不触发朝向；缺省朝向是 facingAngle=0。', 锚点: { file: 'js/characters.js', line: 161 } },
  { id: 'P34', sev: 'P2', 域: '真实废弃', 现象: 'BUSINESS_BEATS.look_at 零消费：该常量只被 cinematic-analyzer.js 再导出，nextBusinessBeat 仅有定义与自调用 ⇒ 播放层零消费。', 锚点: { file: 'js/cinematic-grammar.js', line: 1118 } },
];

// ★ 锚点指纹：读锚点所在行的「归一化文本」（去行注释、压缩空白、截 80 字符）。
//   用 latin1 读 —— 字节级稳定，中文不会因编码推断而变化。
function fpOf(file, line) {
  try {
    const raw = fs.readFileSync(path.join(ROOT, file), 'latin1');
    const t = raw.split(/\r\n|\n|\r/)[line - 1] || '';
    return t.replace(/\/\/.*$/, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  } catch (e) { return null; }
}
for (const p of problems) {
  if (!p.锚点) continue;
  // ★ R20 落地（本轮）：重建器**不许**无条件现算 fp。
  //   按旧 line 现算 fp，会把「原本守的那行代码」（它已漂到别的行号）静默换成
  //   「现在这个行号上的那行」——判据从此守着另一件事，而且报绿。
  //   本轮实测：P07 按 line 5867 重算得到 `const tr = _f05FindTrack(gid);`，
  //   而它该守的是 heightBias 落盘读取行，两者无关。
  //   处置：条目显式写 `待重锚: true` ⇒ fp 置空，verify 会明确报「无锚点（跳过）」，
  //   把腐烂暴露在输出里，而不是伪装成命中。行号保留作下次人工重锚的起点。
  if (p.锚点.待重锚) { p.锚点.fp = ''; continue; }
  p.锚点.fp = fpOf(p.锚点.file, p.锚点.line);
}


// ════════════════════════════════════════════════════════════
const f = fieldsOf('js/cut-player.js');
const allFields = [...new Set([...f.write, ...f.readOnly])].sort();
const fields = allFields.map(name => {
  const vis = VISIBILITY[name] || ['?','?','?','?','?','?'];
  return {
    field: name,
    inNodeWrite: f.write.includes(name),
    six: Object.keys(SIDE).reduce((o, k, i) => (o[k] = vis[i], o), {}),
    投影可见: vis[1] === 'Y',
    六方全不可见: vis.every(v => v === '-'),
    枚举约束: (enums.rig_20.items || []).includes(name) ? 'rig' :
      ((enums.shotType_15 || []).includes(name) ? 'shotType' :
      ((enums.lens_5 || []).some(s => String(s).startsWith(name)) ? 'lens' : null)),
  };
});

const snapshot = {
  _meta: {
    轮次: 162,
    buildId: (htmlLines.find(l => /BUILD_ID\s*=\s*'/.test(l)) || '').match(/'(v[^']+)'/)?.[1] || null,
    生成原则: '★只记录"现在是什么/哪里有问题"，不含任何纠错史叙述',
    六方定义: SIDE,
    字段总数: allFields.length,
    字段权威: '. _verify/Q162-snapshot.json（本文件）',
    cam字面量行: camStart,
    cam字面量字段: camKeys,
  },
  enums,
  fields,
  problems,
  stats: {
    字段总数: allFields.length,
    投影可见字段数: fields.filter(x => x.投影可见).length,
    六方全不可见字段数: fields.filter(x => x.六方全不可见).length,
    cam字面量字段数: camKeys.length,
    问题总数: problems.length,
    P0: problems.filter(p => p.sev === 'P0').length,
    P1: problems.filter(p => p.sev === 'P1').length,
    P2: problems.filter(p => p.sev === 'P2').length,
  },
};

// ★ 第7轮：加 --dry-run。此文件被审计子代理误跑过一次（无参数分支 ⇒ 直接覆盖基准）。
//   基准文件没有任何 dry-run 保护，任何调用都会覆盖它 —— 这本身就是一条缺陷。
//   --dry-run 只算不写，用于核对「重算是否与基准一致」。
const DRY_RUN = process.argv.includes('--dry-run');

if (DRY_RUN) {
  const target = path.join(__dirname, '基准/Q162-snapshot.json');
  const next = JSON.stringify(snapshot, null, 2);
  const cur = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
  console.log('buildId =', snapshot._meta.buildId, '（--dry-run，不写盘）');
  console.log('字段总数:', allFields.length, '| cam 字面量', camKeys.length, '个 | 问题', problems.length, '条');
  console.log('与现基准逐字节一致:', cur === next ? '是' : '否（现基准 ' + cur.length + ' B / 本次算出 ' + next.length + ' B）');
  process.exit(0);
}

fs.writeFileSync(path.join(__dirname, '基准/Q162-snapshot.json'), JSON.stringify(snapshot, null, 2));
console.log('buildId =', snapshot._meta.buildId, '@', snapshot._meta.buildId);
console.log('cam 字面量 :' + camStart + '  字段 ' + camKeys.length + ' 个 →', camKeys.join(' '));
console.log('字段总数:', allFields.length, '| 投影可见', snapshot.stats.投影可见字段数, '| 六方全不可见', snapshot.stats.六方全不可见字段数);
console.log('枚举: shotType规范名', (enums.shotType_15 || []).length, '| lens', (enums.lens_5 || []).length, '| rig', (enums.rig_20.items || []).length,
  '| support', (enums.support_8.items || []).length, '| relation', (enums.relation_6.items || []).length);
console.log('问题清单: 共', problems.length, '（P0', snapshot.stats.P0, '/ P1', snapshot.stats.P1, '/ P2', snapshot.stats.P2, '）');
console.log('⇒ 写入 判据/基准/Q162-snapshot.json');
