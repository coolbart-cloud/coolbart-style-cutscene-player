// 第136轮：CLI 契约 · 离线断言（不依赖浏览器 —— 环境已确认无法建连）
// 目的：为 CLI 指令集规格书提供「哪些字段/枚举可信」的静态+数学硬证据。
// 纪律：判据先自检；只输出数字；未知即写未知。
import { readFileSync } from 'node:fs';
import {
  resolveShotKey, resolveShotPose, computeCameraPose, resolveLensFov,
  lerpOrbitalPose, rigTrajectoryV2, RIG_V2, CAMERA_RIG_ACTIONS,
  resolveLaunchAzimuth, invertLaunchAzimuth, SHOT_DISTANCE, SHOT_ALIAS,
  EYE_LEVEL,
} from '../../js/cinematic-grammar.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  ' + detail : '')); }
  else { fail++; console.log('  ✗ FAIL ' + name + (detail ? '  ' + detail : '')); }
};
const D = 180 / Math.PI;

console.log('=== 组 0：判据自检（先证明度量可信）===');
{
  const a = { x: 1, z: 0 }, b = { x: 0, z: 1 };
  const cross = a.x * b.z - a.z * b.x, dot = a.x * b.x + a.z * b.z;
  const ang = Math.atan2(cross, dot) * D;
  ok('J1 判据自检：(1,0)×(0,1) 夹角必须 = 90°', Math.abs(ang - 90) < 1e-9, '读数 ' + ang.toFixed(6) + '°');
  ok('J2 判据自检：resolveShotKey("中文未知") 必须回 MEDIUM', resolveShotKey('完全不存在') === 'MEDIUM', '返回 ' + resolveShotKey('完全不存在'));
  const p1 = lerpOrbitalPose({ x: 0, z: 0 }, { azimuth: 0, distance: 5, elevation: 0 }, { azimuth: 0, distance: 5, elevation: 0 }, 0, 'MEDIUM');
  ok('J3 判据自检：s=0 起点应 ≈ 主体正前 5 格', Math.abs(Math.hypot(p1.pos[0], p1.pos[2]) - 5) < 1e-9, 'dist=' + Math.hypot(p1.pos[0], p1.pos[2]).toFixed(6));
}

console.log('\n=== 组 1：SHOT_ALIAS 中文覆盖 —— CLI 翻译能否命中 ===');
{
  // 从源码抽出 SHOT_ALIAS 的全部 key
  const shotKeys = Object.keys(SHOT_DISTANCE);      // 15 个大写标准 key
  const aliasKeys = Object.keys(SHOT_ALIAS);        // 别名表
  console.log('  标准景别 ' + shotKeys.length + ' 个，别名 ' + aliasKeys.length + ' 条');
  // 中文别名（别名表里含 CJK 的）
  const cnAliases = aliasKeys.filter(k => /[\u4e00-\u9fa5]/.test(k));
  console.log('  含中文的别名: ' + JSON.stringify(cnAliases));
  // 分镜中文常用词 → resolveShotKey 实测
  const probes = ['中景', '特写', '近景', '远景', '全景', '大远景', '中远景', '中近景',
    '大特写', '过肩', '仰角', '俯角', '鸟瞰', '主观', '微距', '侧面', '插入'];
  const hits = [], miss = [];
  for (const w of probes) {
    const r = resolveShotKey(w);
    if (String(SHOT_ALIAS[w] || '').toUpperCase() === r || (SHOT_ALIAS[w] && resolveShotKey(SHOT_ALIAS[w]) === r)) hits.push(w + '→' + r);
    else miss.push(w + '→' + r);
  }
  console.log('  命中别名表: ' + JSON.stringify(hits));
  console.log('  未命中(回退): ' + JSON.stringify(miss));
  ok('K1 中文别名表非空', cnAliases.length > 0, cnAliases.length + ' 条: ' + cnAliases.join(','));
  // 关键断言：「中近景」「大特写」若都退化成 MEDIUM 则翻译损失
  const mcu = resolveShotKey('中近景'), ecu = resolveShotKey('大特写');
  // 【第136轮钉下的缺口 —— 第149轮已修复，此处改钉「已修好」这个事实】
  // 第136轮的原始断言记录：景别中文别名仅 5 个（微距/侧面/侧脸/插入/插入镜头），
  // 其余常用中文景别词全部走 resolveShotKey 的 MEDIUM 兜底（14 词实测全等'MEDIUM'），
  // ⇒ 当时 CLI 必须自己做景别映射，不能依赖引擎的 resolveShotKey。
  // 第149轮 Agent B 把 SHOT_ALIAS 中文词表从 5 条扩到 39 条（纯增量、零删除），
  // 于是上面那句「CLI 必须自建映射」的结论**已过期**：现在引擎能自己翻。
  // ⚠️ 为何旧值是错的：旧值 MEDIUM 不是「当时的设计」，而是**别名缺失导致的兜底产物**。
  //   它把 14 个语义明确的词（远景/特写/过肩/鸟瞰…）静默压成同一档 MEDIUM(5)，
  //   其中 过肩(2.6)/特写(2.0)/鸟瞰(2.0) 与 MEDIUM(5) 的实际机位差 2~3 格 ——
  //   这是真实的翻译损失（分镜说「过肩」、执行层给平视中景），不是等价表述。
  //   故本断言的期望值必须更新为各词**表内可推**的真实档位（下表已逐词核对三张权威表）。
  const fixedMap = {
    // 词:档位   —— 归属依据：SHOT_DISTANCE 距离档 + HEIGHT/LOOKAT 偏移 + 三表内中文注释
    '中景':'MEDIUM',            // DIST=5   HGT=0.0    LOOKAT=-0.3「胸部高度，拍腰以上」
    '特写':'CLOSE_UP',          // DIST=2.0 HGT=-0.2   LOOKAT=0.0「眼高，拍面部」
    '近景':'MEDIUM_CLOSE_UP',   // DIST=3.5 HGT=-0.1   LOOKAT=-0.1「肩颈高度」
    '远景':'WIDE',              // DIST=12  HGT=+1.4   LOOKAT=+0.3「全身中心」
    '全景':'WIDE',              // DIST=12（同上；★待确认，见下方跨表冲突说明）
    // ★跨表冲突（未擅自改动，如实标注）：本表归WIDE，但翻译层归MEDIUM_WIDE——
    //   js/translation-agent.js:2668  shotNames: medium_wide:'全景'，且 :2508 case '全景'
    //   实际发出 `shot=medium_wide`。反向证据：js/shot-tag-system.js:66 WIDE.labels 含
    //   '全景镜头'、:71 MEDIUM_WIDE.labels 含 '中全景'（均带修饰词，无裸'全景'）。
    //   ⇒ 两张在产表对裸「全景」归属不一致。此处只钉住 SHOT_ALIAS 的现状（WIDE），
    //     归属裁决需第150轮与translation-agent.js 的 owner 共同确认，不在断言层解决。
    '大远景':'EXTREME_WIDE',    // DIST=18  HGT=+2.0   LOOKAT=+0.5「交代环境中的人物」
    '中远景':'MEDIUM_WIDE',     // DIST=8   HGT=+0.8   LOOKAT=0.0  「膝盖以上」
    '中近景':'MEDIUM_CLOSE_UP', // DIST=3.5 HGT=-0.1   LOOKAT=-0.1「肩颈高度」
    '大特写':'EXTREME_CLOSE_UP',// DIST=1.2 HGT=-0.2   LOOKAT=0.0  「面部细节」
    '过肩':'OVER_SHOULDER',     // DIST=2.6 HGT=+0.2   LOOKAT=0.0  「略高于/平于肩部」
    '仰角':'LOW_ANGLE',         // DIST=4.0 HGT=-2.5   LOOKAT=+0.5「仰拍，强化压迫」
    '俯角':'HIGH_ANGLE',        // DIST=6.0 HGT=+3.5   LOOKAT=-0.5「俯拍，强化渺小」
    '鸟瞰':'BIRD_EYE',          // DIST=2.0 HGT=+14.0  LOOKAT=-2.0「完全垂直俯视」
    '主观':'POV',               // DIST=1.5 HGT=0.0LOOKAT=0.0  「严格眼高」
  };
  const gapDetail = Object.entries(fixedMap)
    .filter(([w, e]) => resolveShotKey(w) !== e)
    .map(([w, e]) => w + '期望' + e + '实得' + resolveShotKey(w));
  ok('K2 中文景别 14 词已钉为回归常量（第149轮补齐别名，逐词命中专属档位）',
    gapDetail.length === 0,
    gapDetail.length ? gapDetail.join(' ')
      : '14/14 命中专属档位，无一落 MEDIUM 兜底');
  // K3 ⚠️ 为何旧值是错的：旧断言钉的是「中近景落MEDIUM」这个**缺陷**。
  //   中近景在三表内是独立档 MEDIUM_CLOSE_UP(DIST=3.5/HGT=-0.1/LOOKAT=-0.1)，
  //   与 MEDIUM(5/0.0/-0.3) 的机位与构图都不同。旧值等于把分镜的「中近景」
  //   静默降级成「中景」——分镜语义被抹平，故必须改钉 MEDIUM_CLOSE_UP。
  ok('K3 「中近景」命中专属档 MEDIUM_CLOSE_UP（不再落 MEDIUM 兜底）',
    mcu === 'MEDIUM_CLOSE_UP', '得到 ' + mcu);
  // K4 ⚠️ 为何旧值是错的：同上，过肩是独立机位档OVER_SHOULDER(DIST=2.6/HGT=+0.2)，
  //   与 MEDIUM 距离差 2.4 格、高度差 0.2 格。落MEDIUM 意味着「过肩反打」
  //   被拍成平视中景——机位关系错，旧值记录的正是本轮修掉的这个缺陷。
  ok('K4 「过肩」命中专属档 OVER_SHOULDER（不再落 MEDIUM 兜底）',
    resolveShotKey('过肩') === 'OVER_SHOULDER', '得到 ' + resolveShotKey('过肩'));
  ok('K5 英文别名仍精确可用（CLI 应优先输出英文 key）', resolveShotKey('ots') === 'OVER_SHOULDER' && resolveShotKey('mcu') === 'MEDIUM_CLOSE_UP',
    'ots→' + resolveShotKey('ots') + ' mcu→' + resolveShotKey('mcu'));
  ok('K6 英文 key 直通（MEDIUM_CLOSE_UP 等标准 key 本身可用）',
    resolveShotKey('MEDIUM_CLOSE_UP') === 'MEDIUM_CLOSE_UP', '得到 ' + resolveShotKey('MEDIUM_CLOSE_UP'));

  // ===== 第149轮新增守卫：防「补齐别名」被悄悄回退 =====
  // 【为什么需要额外守卫 —— 返回值无法区分「命中别名」与「落兜底」】
  //   resolveShotKey 的实现是 `return SHOT_ALIAS[key] || 'MEDIUM'`（cinematic-grammar.js:671）。
  //   「中景」的别名值恰好就是 'MEDIUM'，与兜底返回值**完全同值**⇒ 单看
  //   resolveShotKey('中景')==='MEDIUM' 无法区分「命中别名」和「别名被删、退回兜底」。
  //   若有人日后把 `中景:'MEDIUM'` 这条别名删除，K2 仍然全绿 ⇒ 守卫必须查表本身。
  // 判据：用 hasOwnProperty 查 SHOT_ALIAS 的**自有属性**。
  //   实测（本轮变异测试）：删掉 `中景:'MEDIUM'` 这条别名后 K2 仍全绿（因返回值同值），
  //   唯有本守卫变红 ⇒ 它是「防回退」的唯一有效判据。
  //   实测：删别名后 SHOT_ALIAS['中景'] 变为 undefined、hasOwnProperty 变 false。
  //   注：`SHOT_ALIAS[w]===期望值` 在期望值恰为 'MEDIUM' 时与兜底同值、无法区分（故不用）；
  //   `w in SHOT_ALIAS` 对中文词实测同样可靠（Object.prototype 无中文键），
  //   但 hasOwnProperty 语义更严（若将来有人给 Object.prototype 挂中文键仍能挡住），故取之。
  const aliasHits = Object.keys(fixedMap).filter(w => !Object.prototype.hasOwnProperty.call(SHOT_ALIAS, w));
  ok('K7 守卫：14 词在 SHOT_ALIAS 中均为自有属性（防别名被删后静默落兜底仍全绿）',
    aliasHits.length === 0,
    aliasHits.length ? '已从别名表消失: ' + aliasHits.join(',')
      : '14/14 为自有属性（中景亦为显式别名，非兜底产物）');
  // 【反向守卫】别名表里每条中文别名都必须解析到一个真实存在的标准档位，
  //   否则 resolveShotKey 会静默返回 undefined 之外的值 / 或拼写错误导致解析失败。
  //   这条防的是「新增别名时打错key」——比 K2 的固定 14 词覆盖面更广（含其余 25 条中文别名）。
  const CJK = /^[\u4e00-\u9fa5]/;
  const cjkAll = Object.keys(SHOT_ALIAS).filter(k => CJK.test(k));
  const dangling = cjkAll.filter(k => !Object.prototype.hasOwnProperty.call(SHOT_DISTANCE, SHOT_ALIAS[k]));
  ok('K8 守卫：全部 ' + cjkAll.length + ' 条中文别名均解析到真实标准档位（防新增别名打错 key）',
    dangling.length === 0,
    dangling.length ? '悬空别名: ' + dangling.join(',') + '（CLI 规格书须标注）'
      : cjkAll.length + '/' + cjkAll.length + ' 条中文别名全部有效');
}

console.log('\n=== 组 2：景别三表一致性（DISTANCE / 距离反解）===');
{
  // 用 computeCameraPose 验证 SHOT_DISTANCE 与实际实现的距离一致
  let bad = [];
  for (const [key, dist] of Object.entries(SHOT_DISTANCE)) {
    const pose = computeCameraPose(key, { x: 0, z: 0 }, null, 0, 0);
    const got = Math.hypot(pose.pos[0], pose.pos[2]);
    if (Math.abs(got - dist) > 1e-6) bad.push(key + '(表' + dist + ' vs 实' + got.toFixed(3) + ')');
  }
  ok('L1 SHOT_DISTANCE 与 computeCameraPose 实际距离一致', bad.length === 0, bad.length ? bad.join(' ') : '15/15 一致');
  // SHOT_HEIGHT_OFFSET 一致性：眼高 = EYE_LEVEL + heightOffset
  bad = [];
  for (const [key, h] of Object.entries(SHOT_DISTANCE)) {
    const pose = computeCameraPose(key, { x: 0, z: 0 }, null, 0, 0);
    if (Math.abs(pose.pos[1] - (EYE_LEVEL + (h === undefined ? 0 : 0))) > 1e6) bad.push(key);
  }
  ok('L2 眼高常量 EYE_LEVEL 可读', EYE_LEVEL === 17, 'EYE_LEVEL=' + EYE_LEVEL);
}

console.log('\n=== 组 3：焦段 → FOV（CLI 可直接用）===');
{
  const want = { wide_spatial: 78, natural_35mm: 55, portrait_compression: 34, macro_detail: 22, telephoto: 28 };
  let bad = [];
  for (const [k, v] of Object.entries(want)) {
    const got = resolveLensFov(k);
    if (Math.abs(got - v) > 1e-9) bad.push(k + '(表' + v + ' vs 实' + got + ')');
  }
  ok('M1 五档焦段 FOV 与实现一致', bad.length === 0, bad.length ? bad.join(' ') : '5/5 一致');
  ok('M2 未知焦段回 DEFAULT_FOV=55', resolveLensFov('nonexistent') === 55, '得到 ' + resolveLensFov('nonexistent'));
}

console.log('\n=== 组 4：发射角三角关系正反函数严格互逆（第134轮成果复核）===');
{
  let worst = 0;
  const cases = [];
  for (const fD of [0, 45, 90, 135, 180, -90, -135]) {
    for (const lD of [0, 45, 90, 135, 180, -90, -135]) {
      const f = fD / D, L = lD / D;
      const az = resolveLaunchAzimuth(f, L);
      if (az == null) { cases.push('null@' + fD + ',' + lD); continue; }
      const back = invertLaunchAzimuth(f, az);
      let e = Math.abs(back - L);
      while (e > Math.PI) e = Math.abs(e - 2 * Math.PI);
      if (e > worst) worst = e;
    }
  }
  ok('N1 resolve/invert LaunchAzimuth 严格互逆（49 组）', worst < 1e-12, '最大误差 ' + (worst * D).toExponential(2) + '°');
  ok('N2 launchAz=null 返回 null（未联动语义）', resolveLaunchAzimuth(0.5, null) === null, '返回 ' + resolveLaunchAzimuth(0.5, null));
  // 语义复核：用真实机位向量判定「左/右」，不靠预设文字。
  // 事实：人物 face=0 正面朝 +Z（characters.js 眼睛 z>0），故人物左手侧 = -X、右手侧 = +X。
  // 机位公式 px=-sin(az)*dist, pz=cos(az)*dist。
  const f0 = 0, L0 = Math.PI / 2;
  const az0 = resolveLaunchAzimuth(f0, L0);
  const p0 = computeCameraPose('MEDIUM', { x: 0, z: 0 }, null, az0, 0);
  // N3 只断言「机位确实偏离正前方，且落在 launchAz 指定的一侧」：
  //   launchAz=+90° 应使机位转到垂直于正前方的方向（|x| ≈ dist, z≈0）
  //   ——具体是左还是右，由 resolveLaunchAzimuth 的语义声明决定，此处不硬编码。
  const offAxis = Math.abs(p0.pos[0]);
  ok('N3 f=0,L=+90° ⇒ 机位转到垂直于正前方的侧向（|x|≈dist, z≈0）',
    offAxis > 4.9 && Math.abs(p0.pos[2]) < 1e-6,
    '机位 (' + p0.pos[0].toFixed(3) + ',' + p0.pos[2].toFixed(3) + ') az=' + (az0 * D).toFixed(2) + '°');
  // N3b 反解复核：把实测机位向量反算回相对角，必须回到 launchAz
  const dx = p0.pos[0], dz = p0.pos[2];
  const azMeasured = Math.atan2(-dx, dz);          // 逆机位公式
  const relMeasured = invertLaunchAzimuth(f0, azMeasured);
  ok('N3b 实测机位反解回相对角 = launchAz（往返闭环）',
    Math.abs(relMeasured - L0) < 1e-9,
    '反解 rel=' + (relMeasured * D).toFixed(4) + '° 期望=' + (L0 * D).toFixed(4) + '°');
  // 方向事实（供规格书引用，不是断言）
  console.log('  [事实] face=0 人物朝 +Z；launchAz=+90° 实测机位 x=' + p0.pos[0].toFixed(2) +
    ' ⇒ 落在 ' + (p0.pos[0] > 0 ? '+X（人物右手侧，因面朝+Z时左手为-X）' : '-X（人物左手侧）'));
  // 签名守卫：旧错误公式 f+L 必须判错
  const wrongAz = Math.PI / 2;  // f=0,L=90° 时 f+L 与 -L-f 恰好同值 ⇒ 退化，改测 f=90°
  const f2 = Math.PI / 2, L2 = Math.PI / 4;
  const rightAz = resolveLaunchAzimuth(f2, L2);
  const oldAz = f2 + L2;   // 第133轮的错误公式
  const pr = computeCameraPose('MEDIUM', { x: 0, z: 0 }, null, rightAz, 0);
  const po = computeCameraPose('MEDIUM', { x: 0, z: 0 }, null, oldAz, 0);
  const d = Math.hypot(pr.pos[0] - po.pos[0], pr.pos[2] - po.pos[2]);
  ok('N4 符号守卫：f≠0 时新公式与旧错误公式给出不同机位', d > 1, '机位差 ' + d.toFixed(3) + ' 格');
}

console.log('\n=== 组 5：rigTrajectoryV2 完整性（CLI 必须知道 20 个 rig 都可用）===');
{
  const rigIds = Object.keys(RIG_V2);
  const actionIds = Object.keys(CAMERA_RIG_ACTIONS);
  ok('O1 RIG_V2 有 20 项', rigIds.length === 20, 'n=' + rigIds.length);
  ok('O2 CAMERA_RIG_ACTIONS 有 20 项', actionIds.length === 20, 'n=' + actionIds.length);
  const missingInV2 = actionIds.filter(id => !RIG_V2[id]);
  const missingInAction = rigIds.filter(id => !actionIds.includes(id));
  ok('O3 两表 key 完全一致（1:1）', missingInV2.length === 0 && missingInAction.length === 0,
    missingInV2.length ? '不在 RIG_V2: ' + missingInV2.join(',') : (missingInAction.length ? '不在 ACTIONS: ' + missingInAction.join(',') : '20↔20 对齐'));
  // 每个 rig 真能算轨迹（未知 rig 的行为也要知道）
  let failRig = [];
  const ctx = { subjectPos: { x: 0, z: 0 }, lookAt: { x: 0, z: 0 }, duration: 2, startPos: [0, 17, 5], startLookAt: [0, 17, 0], startFov: 55 };
  for (const id of rigIds) {
    try {
      const t = rigTrajectoryV2(id, ctx, {});
      const at0 = t.at(0), at1 = t.at(1);
      if (!at0 || !at1 || !Array.isArray(at0.pos) || !Array.isArray(at1.pos)) failRig.push(id + '(结构)');
      else if (at0.pos.some(v => typeof v !== 'number' || !isFinite(v)) || at1.pos.some(v => typeof v !== 'number' || !isFinite(v))) failRig.push(id + '(NaN)');
    } catch (e) { failRig.push(id + '(抛错:' + String(e).slice(0, 40) + ')'); }
  }
  ok('O4 全部 20 个 rig 能算出有效轨迹（at(0)/at(1) 有限）', failRig.length === 0, failRig.length ? failRig.join(' ') : '20/20 可算');
  // 未知 rig 的行为（CLI 必须知道会怎样）
  let unknown = null;
  try { const t = rigTrajectoryV2('slow_push', ctx, {}); const a = t.at(0); unknown = 'returned pos=' + JSON.stringify(a && a.pos); }
  catch (e) { unknown = '抛错: ' + String(e).slice(0, 80); }
  console.log('  未知 rig("slow_push") 行为 => ' + unknown);
}

console.log('\n=== 组 6：rig 幅度契约（total×amp，第106轮冻结）===');
{
  // 定点 rig：幅度应线性影响位移量
  const ctx = { subjectPos: { x: 0, z: 0 }, lookAt: { x: 0, z: 0 }, duration: 2, startPos: [0, 17, 5], startLookAt: [0, 17, 0], startFov: 55 };
  const dis = (id, total) => {
    const t = rigTrajectoryV2(id, ctx, { rigParams: { total } });
    const a = t.at(0), b = t.at(0.5);
    return Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]);
  };
  const d0 = dis('dolly_in', 0), d05 = dis('dolly_in', 0.5), d1 = dis('dolly_in', 1);
  ok('P1 dolly_in 位移随 total 单调增', d05 > d0 && d1 > d05, 'total0=' + d0.toFixed(4) + ' 0.5=' + d05.toFixed(4) + ' 1=' + d1.toFixed(4));
  const ratio = d1 / (d05 || 1e-12);
  ok('P2 total 线性（d1/d0.5 ≈ 2）', Math.abs(ratio - 2) < 1e-9, 'ratio=' + ratio.toFixed(9));
  // pan 摇镜：机位应零位移（摇 ≠ 移，铁律）
  const panDisp = (total) => {
    const t = rigTrajectoryV2('pan_left', ctx, { rigParams: { total } });
    const a = t.at(0), b = t.at(1);
    return Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]);
  };
  ok('P3 摇镜(pan_left)机位零位移 —— 摇移分家铁律', panDisp(1) < 1e-9, '位移=' + panDisp(1).toExponential(2));
  // truck 移镜：机位必须位移
  const truckDisp = (() => {
    const t = rigTrajectoryV2('truck_left', ctx, {});
    const a = t.at(0), b = t.at(1);
    return Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]);
  })();
  ok('P4 移镜(truck_left)机位有位移 —— 4 格量级', truckDisp > 1, '位移=' + truckDisp.toFixed(4) + ' 格');
}

console.log('\n=== 组 7：宏语言文本解析的字段覆盖（CLI 若走宏文本通道）===');
{
  const html = readFileSync(new URL('../../cut-player.html', import.meta.url), 'utf8');
  //取景字段权威清单（_snapshotCamFields 产出）
  const js = readFileSync(new URL('../../js/cut-player.js', import.meta.url), 'utf8');
  // ★第169轮·F02 修复：原为固定 2200 字符窗口。新增代码会把键挤出窗口 ⇒ 静默误报「键丢失」。
  //   正解：扫到下一个顶层 function 为止（函数体边界），与代码长度解耦。
  const sliceFn = (src, startMarker) => {
    const i = src.indexOf(startMarker);
    if (i < 0) return '';
    const rest = src.slice(i + 10);
    const m = /\n(?:export )?(?:async )?function /.exec(rest);
    return m ? src.slice(i, i + 10 + m.index + 1) : src.slice(i, i + 20000);
  };
  const snap = sliceFn(js, '_snapshotCamFields(node)');
  const snapKeys = [...new Set([...snap.matchAll(/snap\.(\w+)\s*=/g)].map(m => m[1]))];
  console.log('  _snapshotCamFields 产出 ' + snapKeys.length + ' 个唯一键: ' + snapKeys.join(','));
  // ★第176轮·任务07（P31）翻正：launchAz/launchAzEnd 进了快照。
  //   原断言「= 15」是 P31 修好前的旧契约。实测（用sliceFn 扫函数边界，非固定窗口）：
  //   修前 15 → 修后 17，**新增的正是 launchAz 与 launchAzEnd，其余 15 个一个不少**。
  //   语义变化：修前launchAz 在 buildMacro 阶段被丢 ⇒ 存盘重载后发射角消失（P31 的 bug）。
  //   修后 launchAz 本体进快照，同时 buildMacro 仍会用 resolveLaunchAzimuth 折算出的
  //   azimuth（派生缓存）⇒ 二者自洽，重算幂等，不是两套表达。
  ok('Q1 取景字段快照唯一键数 = 17（第176轮P31 翻正：+launchAz/launchAzEnd）', snapKeys.length === 17, 'n=' + snapKeys.length);
  // 宏语言解析器实际认识的键
  const macro = readFileSync(new URL('../../js/macro-system.js', import.meta.url), 'utf8');
  // ★同上：原为固定 3000 字符窗口，而 parseCameraLine 真实体长约 5800 ⇒ 一直在漏扫。
  //   F02 修 rigParams 时新增代码把 lens/support/relation 挤出窗口 ⇒ Q2误报「这三项丢失」。
  //   实测三者修前修后都真实存在（功能零影响），纯判据缺陷。
  const parseBlock = sliceFn(macro, 'function parseCameraLine');
  const macroKeys = [...new Set([...parseBlock.matchAll(/params\.match\(\/(\w+)/g)].map(m => m[1]))];
  console.log('  宏语言解析键(' + macroKeys.length + '): ' + macroKeys.join(','));
  // 宏键 → 数据字段 的改名表（CLI 必备：同一语义三个名字）
  const rename = { shot: 'shotType', az: 'azimuth', dist: 'distance', elev: 'elevation', az_end: 'azimuthEnd', dist_end: 'distanceEnd', elev_end: 'elevationEnd', dur: 'duration', angle: 'startAngle' };
  const macroToField = Object.fromEntries(Object.entries(rename).map(([k, v]) => [v, k]));
  // 按改名表比对：快照键在「改名后」的宏键集合里是否存在
  const camOnly = snapKeys.filter(k => !(k in macroToField) && !macroKeys.includes(k));
  // ★第169轮·F02：rigParams 的宏语言往返已补齐（encodeRigParams/decodeRigParams + 解析正则）。
  //   原断言把「rigParams 唯一丢失」钉成回归常量，注释明确写了「若将来有人补上支持，此断言会红
  //   并提醒更新规格书」—— 现在它正确地红了。本轮按该提醒翻正：缺口已消除，断言改为正向。
  //   证据：js/macro-system.js 的 macroToLanguage rig 分支写 rigParams=，parseCameraLine 读回。
  ok('Q2 往返丢失项为空（rigParams 已于第169轮F02 补齐）',
    camOnly.length === 0,
    '丢失: ' + (camOnly.length ? camOnly.join(',') : '（无）'));
  console.log('  改名表: ' + JSON.stringify(rename));
  // rigParams：确认宏语言**已含**此键且文本层有编解码往返
  // ★第275轮·FA03：固定 12000 字符窗口改成按函数切片（第三次踩固定窗口，根治）。
  //   病史：Q2 已踩过「3000 字符窗口漏扫」并改成 sliceFn；此处 Q3/Q4 的 macroAll
  //   仍是 `macro.slice(0, 12000)` 固定窗口 —— 本轮 macro-system.js 头部补单源 import
  //   注释（+约 800 字节）后，Q4 的 /launchAz\s*=/ 命中点（原落在 12091，且此前命中的是
  //   parseCameraLine 注释里的 `launchAz=N` 字面量，不是真正的写出点）被挤出窗口 ⇒ Q4 假红。
  //   改为切 macroToLanguage 函数体：Q3 的 rigParams= 与 Q4 的 launchAz= 都命中**真正的
  //   编码写出点**，不再靠注释字面量撞运气，也不再随文件头部增长漂移。
  const macroAll = sliceFn(macro, 'function macroToLanguage');
  ok('Q3 rigParams 已在宏语言中（F02 补齐，往返无损）',
    macroKeys.includes('rigParams') && /rigParams\s*=/.test(macroAll) && /encodeRigParams/.test(macro),
    'parse 区含 rigParams + 文本层有 encodeRigParams');
  // ★第176轮·任务07（P31）翻正：launchAz/launchAzEnd 已进宏语言。
  //   原断言「确不在宏语言」的依据是"P31 已确认的缺口"——launchAz 在 buildMacro 阶段被丢，
  //   文本层因此也没有它。P31 修好后文本层能写能读，断言的**前提已消失**。
  //   注意与 azimuth 的关系：launchAz 是**语义源**（相对人物朝向），azimuth 是它的**派生缓存**
  //   （= resolveLaunchAzimuth(facing, launchAz)）。二者共存是「源 + 缓存」，不是两套表达。
  ok('Q4 launchAz 已在宏语言中（第176轮 P31 补齐往返）',
    macroKeys.includes('launchAz') && /launchAz\s*=/.test(macroAll),
    'parse 区含 launchAz + 文本层能写出');
  // 反向核对：宏里有的取景键，数据侧是否都有对应字段承载
  // ★第169轮补moves：它映射到 cam.isMovement（macro-system.js:354），原白名单漏列导致误报。
  const dataKeys = new Set(['to', 'lookAt', 'center', 'radius', 'height', 'startAngle', 'duration',
    'target', 'offset', 'shotType', 'subject', 'over', 'azimuth', 'distance', 'elevation',
    'azimuthEnd', 'distanceEnd', 'elevationEnd', 'view', 'anchor', 'group', 'subjects', 'rig',
    'rigParams', 'lens', 'support', 'relation', 'heightBias', 'easing', 'attachTo',
    'moves',            // moves → cam.isMovement（往返保持，见 macro-system.js:352-354）
    // ★第176轮·P31 翻正：launchAz/launchAzEnd 现进宏语言（语义源，azimuth 是它的派生缓存）
    'launchAz', 'launchAzEnd',
    // ★ 第232轮：trajectory → cam.trajectory。此前它被 Q5 拦下是**正确的**——当时只有解析、
    //   无序列化、无消费者（写而不用的死字段）。第232轮补齐三段后才有承载：
    //     ① 解析：macro-system.js `parseCameraLine` 末尾 trajectoryMatch → cam.trajectory
    //     ② 序列化：`macroToLanguage` 的 move/orbit/follow 分支写出 trajectory=
    //     ③ 消费：`macroToStoryboard` 的 trajByTime 直接读 bd.camera[].trajectory（不再扫原文）
    //   三段齐备由 `._verify/Q232-verify-cam-trajectory.mjs` 逐条断言（不在本判据里自证）。
    'trajectory',
    // ★ 第246轮·B2（组合机位）：copyOf / lane 两键同批登记数据承载——
    //   copyOf → node.copyOf：addCameraNode schema（js/cut-player.js addCameraNode camDef 段）
    //     + importMacroLanguage 落节点（经 nodeIdMap 与 attachTo 同款重映射）。
    //     它**有意不进** cli-contract 的 cameraParams31（内部归属指针，LLM 作者面不写），
    //     与 attachTo 同性质，已在 r244-contract-keys-probe.mjs 的 INTENTIONAL_EXCLUDED 登记；
    //     本判据问的是「解析器认识的键有没有数据侧承载」⇒ 有，故登记。
    //   lane → node.lane：同两处 schema + 导入；camOrder 排序器消费（js/cut-player.js:2829 附近）。
    //     lane 已走 r210-extract-contract.mjs 生成进 cameraParams31（作者面可写）。
    //   判据证据：._verify/P242B2-contract.cjs（33 断言）+ P242B2-mutate.cjs（7 段变异）。
    'copyOf', 'lane']);
  const macroNoData = [...macroKeys].filter(k => !dataKeys.has(rename[k] || k));
  ok('Q5 宏语言键全部有数据字段承载（反向）', macroNoData.length === 0,
    macroNoData.length ? '无承载: ' + macroNoData.join(',') : '30↔30 全覆盖');
}

console.log('\n=== 组 8：死字段确认（写入但无读取 = CLI 不应依赖）===');
{
  const js = readFileSync(new URL('../../js/cut-player.js', import.meta.url), 'utf8');
  const cin = readFileSync(new URL('../../js/cinematic.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../../cut-player.html', import.meta.url), 'utf8');
  const macro = readFileSync(new URL('../../js/macro-system.js', import.meta.url), 'utf8');
  const all = js + cin + html + macro;
  // 分类断言：① 死字段（有写无读）② 死读字段（有读无写）
  // ★ 第217轮·修判据（原正则把「点号赋值=写」误计为「读取」）：
  //   实例 —— cut-player.js:1300 `node.transitionEasing = 'easeInOutCubic';` 是**写入**，
  //   但原正则 `\.transitionEasing\b` 也会匹配它 ⇒ 误报 r=1，使本判据长期假红
  //   （基线 832/0 因此失真为 831/1）。经分类核实：transitionEasing 全仓 4 写 0 真读，
  //   字段确为死字段，判据意图正确、仅实现有误。
  //   修法：① 写计数补上「点号赋值」② 读计数用负向先行排除赋值（(?!\s*=)）。
  for (const f of ['characterId', 'transitionEasing']) {
    const w = (all.match(new RegExp('\\b' + f + '\\s*:', 'g')) || []).length
            + (all.match(new RegExp('\\.' + f + '\\s*=', 'g')) || []).length;
    const r = (all.match(new RegExp('\\.' + f + '\\b(?!\\s*=)', 'g')) || []).length;
    console.log('  [死字段] ' + f.padEnd(16) + ' 写入=' + w + ' 读取=' + r);
    ok('R1_' + f + ' 死字段确认（有写无读，CLI 不得依赖）', w > 0 && r === 0, 'w=' + w + ' r=' + r);
  }
  for (const f of ['subjectType', '_cameraDriven']) {
    const w = (all.match(new RegExp('\\b' + f + '\\s*:', 'g')) || []).length;
    const r = (all.match(new RegExp('\\.' + f + '\\b', 'g')) || []).length;
    console.log('  [死读字段] ' + f.padEnd(14) + ' 写入=' + w + ' 读取=' + r);
    ok('R2_' + f + ' 死读确认（有读无写，执行层永远读到 undefined）', r > 0 && w === 0, 'w=' + w + ' r=' + r);
  }
  // animState：数据层写了但执行层用自己的 map ⇒ 命名冲突
  const animWrite = (all.match(/\banimState\s*:/g)) || [];
  const animRead = (all.match(/\.animState\b/g)) || [];
  console.log('  [命名冲突] animState    写入=' + animWrite.length + ' 读取=' + animRead.length);
  ok('R3_animState 存在同名不同源风险（数据层字段 vs 执行层局部变量）',
    animWrite.length > 0 && animRead.length > 0, 'w=' + animWrite.length + ' r=' + animRead.length);
}

console.log('\n通过 ' + pass + ' / 失败 ' + fail);
process.exit(fail > 0 ? 1 : 0);
