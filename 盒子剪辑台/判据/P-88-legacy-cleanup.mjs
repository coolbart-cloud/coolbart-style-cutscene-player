/**
 * P-88 — 第88轮遗留收口判据（工单-第88轮-遗留五条收口）。
 *
 * A 组：translation-rules.js 死表收口。
 *   守什么。SHOT_VOCABULARY（中文景别 distance/cameraY/orbit/duration 参数表）
 *   全仓库零消费（translation-engine.js 只消费 SCENE_TYPE_RULES / matchActionOccurrences /
 *   SHOT_SEQUENCING_RULES / TURN_TAKING_RULES），与第79轮景别单表化权威表
 *   shot-lexicon.js 构成同一概念两张表。铁律：同一概念不许两张表。
 *   已删除。A1 负向锚：文件不再含该名。A2 全仓库零引用。A3 正向锚：
 *   引擎真实消费的四个成员仍导出（防误删活表）。
 *
 * B 组：follow / rigSubject 归属收口（translation-agent.js 第88轮改动）。
 *   守什么。改前 `anchor ? 'A' : 'center'` 与 `follow target=A` 是硬编码归属：
 *   锚点/跟随主体实际归属角色由第82轮 D1 的 subjectHint（deepKeys 双键齐备）承载，
 *   但两处不读它。改后 subjectHint 优先，null 兜底 'A'（与旧版逐字节一致）。
 *   B1 follow target=B；B2 follow 无 hint ⇒ A（零回归锚）；
 *   B3 rig subject=B；B4 rig 无 hint ⇒ A（零回归锚）；
 *   B5 rig 无 anchor ⇒ center + 无 anchor 段（零回归锚）。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));       // 盒子剪辑台/判据
const ROOT = join(DIR, '..');                              // 盒子剪辑台
const REPO = join(ROOT, '..');                             // 仓库根


let pass = 0, fail = 0;
const ok = (cond, name) => {
  if (cond) { pass++; console.log(`  绿 ${name}`); }
  else { fail++; console.log(`  红 ${name}`); }
};

// —— A 组：死表收口 ——
{
  console.log('A 组 translation-rules.js 死表收口');
  const src = readFileSync(join(ROOT, 'js', 'translation-rules.js'), 'utf-8');
  // 断言结构而非裸字面量：迁移注释里保留表名属合法文档，不算复活。
  ok(!/export\s+const\s+SHOT_VOCABULARY/.test(src)
     && !/^\s*SHOT_VOCABULARY,\s*$/m.test(src),
     'A1 translation-rules.js 无 SHOT_VOCABULARY 的 export 定义与 default 导出行');

  // A2 产品代码零引用：只扫 js/ 目录（排除备份）；判据目录自身提及表名属合法
  // 观察者（本判据就在断言它），不算消费者——同 P-79 B3 / P-81 D2 的自指教训。
  const { readdirSync, statSync } = await import('node:fs');
  const hits = [];
  const SKIP_DIR = new Set(['备份', 'node_modules', '.git', '_过期归档', '归档', '过期文档', '判据']);
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name.includes('.备份')) continue;
      const p = join(dir, name);
      let st; try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) { if (!SKIP_DIR.has(name)) walk(p); continue; }
      if (!/\.(mjs|cjs|js|json)$/.test(name) || name.endsWith('.json.bak')) continue;
      let text; try { text = readFileSync(p, 'utf-8'); } catch { continue; }
      // 剥离行注释后再检测：迁移注释里保留表名属合法文档，不算代码引用。
      const code = text.split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');
      if (code.includes('SHOT_VOCABULARY')) hits.push(p);
    }
  };
  walk(join(ROOT, 'js'));
  ok(hits.length === 0, `A2 产品代码零引用（js/ 目录，排除备份；命中 ${hits.length} 处）`);

  const engine = await import(`../js/translation-engine.js?v=202612292140`);
  const rules = await import(`../js/translation-rules.js?v=202612292140`);
  ok(!!(rules.SCENE_TYPE_RULES && rules.SHOT_SEQUENCING_RULES && rules.TURN_TAKING_RULES
        && typeof rules.matchActionOccurrences === 'function'),
     'A3 引擎消费的四成员仍导出（正向锚：删的只是死表）');
  ok(!!engine, 'A3b translation-engine.js 可正常 import（模块图无损）');
}

// —— B 组：follow / rigSubject 归属收口 ——
{
  console.log('B 组 follow / rigSubject 归属收口');
  const ta = await import(`../js/translation-agent.js?v=202612292140`);
  const base = {
    shotType: '中景', angle: 30, distance: 8, explicit: false, orbitInfo: null,
    elevRad: 0, startT: 0, shotDur: 3, hasFight: false,
    lens: null, support: null, relation: null, orbitGeo: null,
  };
  const ev = (extra) => ta.planCameraEvents({ ...base, ...extra });
  const followB = ev({ trajectory: '跟踪镜头', anchor: 'head', subjectHint: 'B' });
  ok(followB.some(l => /follow target=B\b/.test(l)), 'B1 follow 主体采信 subjectHint=B ⇒ target=B');
  const followNull = ev({ trajectory: '跟踪镜头' });
  ok(followNull.some(l => /follow target=A\b/.test(l)), 'B2 follow 无 subjectHint ⇒ target=A（零回归锚）');
  const rigB = ev({ trajectory: '摇臂升起', anchor: 'head', subjectHint: 'B' });
  ok(rigB.some(l => /rig rig=\S+ subject=B\b/.test(l)), 'B3 rig 主体采信 subjectHint=B ⇒ subject=B');
  const rigNull = ev({ trajectory: '摇臂升起', anchor: 'head' });
  ok(rigNull.some(l => /rig rig=\S+ subject=A\b/.test(l)), 'B4 rig 无 subjectHint ⇒ subject=A（零回归锚）');
  const rigNoAnchor = ev({ trajectory: '摇臂升起' });
  ok(rigNoAnchor.some(l => /rig rig=\S+ subject=A\b/.test(l) && /anchor=upper\b/.test(l)),
     'B5 第101轮W2：rig 无 anchor ⇒ subject=A 且补默认锚点（中景→upper）');
}

// —— C 组：第149轮 P1 域钳补判据（verify-p1p3p7 判据缺失，本轮补钉）——
{
  console.log('C 组 clampRigStartFovForDomain 域钳（第149轮 P1，本轮补判据）');
  const cin = await import(`../js/cinematic.js?v=202612292140`);
  const clamp = cin.clampRigStartFovForDomain;
  ok(typeof clamp === 'function', 'C0 域钳函数已导出（纯函数可单测，第88轮外提）');
  const zoomWide = { fov: { total: +1, amp: 0.60 } };
  ok(clamp('zoom_in', 55, null) === 55, 'C1 rigParams=null ⇒ 原样返回（前提①零回归边界）');
  const clamped = clamp('zoom_in', 118, zoomWide);
  ok(clamped < 118, `C2 放宽方向撞顶场景（118 + fov.total=+1）⇒ 钳低（${clamped.toFixed(2)}）`);
  const fEnd = 2 * Math.atan(Math.tan(clamped * Math.PI / 360) * (1 + 1 * 0.60)) * 180 / Math.PI;
  ok(fEnd < 120 && fEnd > 119, `C2b 终值 ${fEnd.toFixed(2)}° 严格落在 FOV_DOMAIN.max=120 域内（headroom 0.999）`);
  ok(clamp('zoom_in', 55, zoomWide) === 55, 'C3 放宽但未越界 ⇒ 原样返回（不越界不钳）');
  ok(clamp('pan_left', 55, { orient: { total: +2 } }) === 55, 'C4 hold 通道（pan 的 fov 为空）⇒ 原样返回');
  ok(clamp('dutch_tilt', 55, { roll: { total: +2 } }) === 55, 'C5 dutch 通道 ⇒ 原样返回（前提②：距离比反解不钳）');
  ok(clamp('zoom_out', 118, null) === 118, 'C6 zoom_out 的 null 路径泄漏保持原样（第149轮明确取舍：保默认零回归 > 顺手修遗留；本轮不偷偷改）');
}

// —— D 组：rigPath startFov 继承三处收口 ——
{
  console.log('D 组 rigPath startFov 继承收口（结构锚）');
  const src = readFileSync(join(ROOT, 'js', 'cinematic.js'), 'utf-8');
  const code = src.split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');
  const callSites = (code.match(/rigPath\(/g) || []).length;
  ok(callSites === 4, `D1 rigPath 调用面 4 处（1 定义 + 3 调用点，实测 ${callSites}）`);
  ok(!/startFov\s*=\s*55\b/.test(code),
     'D2a rigPath 形参默认无裸 55（DEFAULT_FOV 单源）');
  const callBlock = code.slice(code.indexOf('rigPath(rig,'));
  ok(!/camera\.fov\s*!=\s*null\s*\?\s*camera\.fov\s*:\s*55\b/.test(callBlock),
     'D2b 三处调用点无裸 55 兜底（唯一真源 DEFAULT_FOV；quickTransition 通道不在本轮范围）');
  // 三处调用点均在 rigPath 之前完成 lens 预解析：预解析块出现次数 ≥ 3（定点分支×2 + camera_rig）。
  const preParse = (code.match(/rigStartFov/g) || []).length + (code.match(/let startFov = \(camera && camera\.fov != null\)/g) || []).length;
  ok(preParse >= 5, `D3 lens/fov 预解析覆盖三处调用点（rigStartFov 块×2 + camera_rig 原生块，计 ${preParse} 处）`);
}

// —— E 组：汇流取景权重接线（第80轮通路 + 第88轮调用方）——
{
  console.log('E 组 汇流权重接线');
  const grammar = await import(`../js/cinematic-grammar.js?v=202612292140`);
  const pts2 = [{ x: 0, y: 15, z: 0 }, { x: 6, y: 15, z: 0 }];
  const r1 = grammar.detectConvergence(pts2, 8);
  ok(!('weightedCenter' in r1.bounds), 'E1 detectConvergence 无权重 ⇒ bounds 不含 weightedCenter（零回归锚）');
  const r2 = grammar.detectConvergence(pts2, 8, [2, 1]);
  ok(r2.bounds.weightedCenter && Math.abs(r2.bounds.weightedCenter.x - 2) < 1e-9,
     'E2 有权重 ⇒ weightedCenter 加权平均（0·2+6·1)/3=2）');
  ok(r1.converged === r2.converged, 'E3 converged 判定永不因权重改写');
  const cin2 = await import(`../js/cinematic.js?v=202612292140`);
  const TL = cin2.Timeline;
  const fakeChar = (p) => ({ group: { position: { x: p[0], y: p[1], z: p[2] } } });
  const mgr = {
    characters: new Map([['A', fakeChar([0, 15, 0])], ['B', fakeChar([6, 15, 0])]]),
    get(id) { return this.characters.get(id); },
  };
  const inst = Object.create(TL.prototype);
  inst.ctx = { characterMgr: mgr };
  ok(JSON.stringify(inst._convergeWeights({ subject: 'A' }, 'all')) === '[2,1]',
     'E4 焦点 subject=A ⇒ 权重 [2,1]（焦点 2、其余 1）');
  ok(inst._convergeWeights({}, 'all') === null, 'E5 无 subject ⇒ null（零回归锚）');
  ok(inst._convergeWeights({ subject: 'center' }, 'all') === null, 'E6 subject=center ⇒ null');
  ok(inst._convergeWeights({ subject: 'C' }, 'all') === null, 'E7 焦点不在群内 ⇒ null（不猜）');
  // 结构锚：只有执行层取景链传权重，判定链（cut-player/converge-detect）不传。
  const cpSrc = readFileSync(join(ROOT, 'js', 'cut-player.js'), 'utf-8')
    .split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');
  ok(!/computeGroupBounds\([^)]*,\s*\[/.test(cpSrc), 'E8 判定侧 cut-player.js 不传权重（半径必须覆盖全体）');
}

// —— F 组：执行层 lookHeight 回喂激活 ALL_BODY_HEIGHT（工单-第81轮 D3.1 预留，本轮接线）——
{
  console.log('F 组 lookHeight 回喂激活 ALL_BODY_HEIGHT');
  const sc = await import(`../js/shot-critic.js?v=202612292140`);
  const MID = sc.BODY_MID_HEIGHT;
  const mkShots = () => [
    { time: 0, shot: 'wide', lookHeight: null },
    { time: 3, shot: 'medium', lookHeight: null },
    { time: 6, shot: 'close', lookHeight: null },
  ];
  // 反向锚：不回喂 ⇒ fed=0 ⇒ 不报（与改前同）。
  const s0 = mkShots();
  ok(sc.consumeExecutedLookHeights(s0) === 0 && sc.critiqueShots(s0).length === 0,
     'F1 不回喂 ⇒ 规则仍静默（零回归锚）');
  // 正向：全部注视点=身高中点 ⇒ 回填后规则触发。
  sc.resetExecutedLookHeights();
  sc.recordExecutedLookHeight(0, MID);
  sc.recordExecutedLookHeight(3, MID);
  sc.recordExecutedLookHeight(6, MID);
  const s1 = mkShots();
  const fed1 = sc.consumeExecutedLookHeights(s1);
  ok(fed1 === 3 && sc.critiqueShots(s1).some(p => p.code === 'ALL_BODY_HEIGHT'),
     `F2 回喂全中点（fed=${fed1}）⇒ ALL_BODY_HEIGHT 触发（规则被激活）`);
  // 负向控制：一处看脸（高于中点）⇒ 不报。
  sc.resetExecutedLookHeights();
  sc.recordExecutedLookHeight(0, MID);
  sc.recordExecutedLookHeight(3, MID + 2);
  sc.recordExecutedLookHeight(6, MID);
  const s2 = mkShots();
  sc.consumeExecutedLookHeights(s2);
  ok(!sc.critiqueShots(s2).some(p => p.code === 'ALL_BODY_HEIGHT'),
     'F3 一处看脸 ⇒ 不报（负向控制）');
  // 边界：执行时刻与 record 时刻偏差超 eps ⇒ 不回填（不猜）。
  sc.resetExecutedLookHeights();
  sc.recordExecutedLookHeight(0.5, MID);
  const s3 = [{ time: 0, shot: 'wide', lookHeight: null }];
  ok(sc.consumeExecutedLookHeights(s3) === 0 && s3[0].lookHeight === null,
     'F4 时间偏差超容差 ⇒ 不回填（宁缺勿错）');
  // 接线结构锚：执行层 record + 重算入口存在。
  const cinSrc = readFileSync(join(ROOT, 'js', 'cinematic.js'), 'utf-8')
    .split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');
  ok(/recordExecutedLookHeight\(/.test(cinSrc), 'F5 执行层 camera_cut 已接 record（结构锚）');
  const taSrc = readFileSync(join(ROOT, 'js', 'translation-agent.js'), 'utf-8');
  ok(/export function refreshShotCritiqueFromExecution/.test(taSrc), 'F6 重算入口已导出（结构锚）');
}

console.log(`\nP-88 合计：绿 ${pass} / 红 ${fail}`);
process.exit(fail > 0 ? 1 : 0);
