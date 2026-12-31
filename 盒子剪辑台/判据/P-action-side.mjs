#!/usr/bin/env node
/**
 * P-action-side.mjs — 动作「左右」的两条独立真值：注释怎么写 == 代码驱动哪一侧
 *
 * 为什么需要这一支。
 *   第 13 轮把骨架翻正（chirality: mirrored → standard）时，79 个动作文件
 *   按 L4 层规则「只换键、数值零改动」迁移：`rightArm` 变 `leftArm`，画面不变。
 *   但**注释不跟着换**——注释跟的是作者写代码时心里的那只手，换键脚本碰不到它。
 *   于是同一份文件里出现「注释说右手、`leftArm` 在动」。第 14 轮扫出 13 处，
 *   8 个文件。这类错误不崩、不缺帧、三格画面照样有内容，只能拿第三方尺子量。
 *
 * 两把尺子。
 *   尺子甲（A 块）：注释侧 vs 运行期驱动侧。把动作喂给真实骨架，量左右臂/腿
 *     各关节 |rotation| 峰值。只在「单侧主导」（主导 ≥30°、另一侧 ≤ 主导/4）
 *     时判定：注释若指向那一侧几乎没动的肢体，即为错。双侧动作不参与判定
 *     —— 注释描述其中一侧的细节是合法的（waving 的「右手全程垂着」即此类）。
 *   尺子乙（B 块）：驱动侧基线。78 个动作 × 4 个幅度存成基准，任何一侧悄悄
 *     换手都会红。这是回归锁：它不判断对错，只保证「没人能无声地改」。
 *
 * 豁免为什么必须是数据（manifest 规则 13）。
 *   三条注释天然「反着说」且完全正确：「右手全程垂在肩下」「右手身后低位小幅
 *   移动」「右腕恒定：锁站姿」。它们的语义是「这一侧**没**动」。正则读不出否定，
 *   只能逐条登记 + 逐个写理由。豁免表落 `基准/P-action-side-exceptions.json`，
 *   并由 A2/A3/A4 三条断言守它不会变成藏污纳垢的口袋。
 *
 * 用法：
 *   node 判据/P-action-side.mjs            # 跑断言
 *   node 判据/P-action-side.mjs --rebase   # 重算驱动侧基线（改了动作必须先写理由）
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRig, restPose } from '../工具/动作工坊/rig.mjs?v=202612292140';
import { ids as allIds, getAction } from '../js/actions/action-registry.js?v=202612292140';
import { JOINTS } from '../js/skeleton-manifest.js?v=202612292140';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const ACT_DIR = path.join(ROOT, 'js', 'actions');
const BASE = path.join(DIR, '基准', 'P-action-side-baseline.json');
const EXC = path.join(DIR, '基准', 'P-action-side-exceptions.json');

const REBASE = process.argv.includes('--rebase');
const DEG = 180 / Math.PI;
const STEPS = 20;

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
function note(s) { lines.push('      · ' + s); }
function onCrash(e) {
  for (const l of lines) console.log(l);
  console.log('');
  console.log('判据崩溃（不是报红）：' + (e && e.stack ? e.stack.split('\n').slice(0, 6).join('\n') : e));
  process.exit(2);
}

// ── 幅度量测（与 signature.mjs 的 ampOf 同口径：标量取自身，向量取三轴最大） ──
// 关节清单从骨架唯一真源派生（manifest 规则 9：清单只许一处字面量）。
// 18 条关节里按 side + 族自动分组，将来新增关节自动纳入，不需要改本判据。
const ARM_RE = /Shoulder|Arm|Forearm|Wrist/;
const LEG_RE = /Leg|Shin|Ankle/;
const pick = (side, re) => JOINTS.filter(j => j.side === side && re.test(j.id)).map(j => j.id);
const ARM_L = pick('L', ARM_RE), ARM_R = pick('R', ARM_RE);
const LEG_L = pick('L', LEG_RE), LEG_R = pick('R', LEG_RE);
const ampOf = (v) => typeof v === 'number' ? Math.abs(v)
  : (v && typeof v === 'object') ? Math.max(Math.abs(v.x || 0), Math.abs(v.y || 0), Math.abs(v.z || 0)) : 0;
const peak = (snap, keys) => keys.reduce((m, k) => Math.max(m, ampOf(snap[k])), 0);

function measureAll() {
  const rig = createRig();
  rig.rest = restPose(rig.ch);   // 台座建一次就够：本判据只读快照，不读世界坐标
  const out = {};
  for (const id of allIds()) {
    const mod = getAction(id);
    if (!mod || typeof mod.getPoseSnapshot !== 'function') continue;
    let aL = 0, aR = 0, lL = 0, lR = 0, n = 0;
    for (let i = 0; i <= STEPS; i++) {
      let s;
      try { s = mod.getPoseSnapshot(i / STEPS); } catch { continue; }
      if (!s || typeof s !== 'object') continue;
      n++;
      aL = Math.max(aL, peak(s, ARM_L));
      aR = Math.max(aR, peak(s, ARM_R));
      lL = Math.max(lL, peak(s, LEG_L));
      lR = Math.max(lR, peak(s, LEG_R));
    }
    if (!n) continue;
    out[id] = {
      armL: Math.round(aL * DEG), armR: Math.round(aR * DEG),
      legL: Math.round(lL * DEG), legR: Math.round(lR * DEG),
    };
  }
  return out;
}

/** 单侧主导判定：主导 ≥30° 且另一侧 ≤ 主导/4，返回 'L' / 'R' / null */
function dominant(L, R) {
  const hi = Math.max(L, R), lo = Math.min(L, R);
  if (hi < 30 || lo > hi / 4) return null;
  return L > R ? 'L' : 'R';
}

// ── 注释抽取（行内同时出现「左/右 + 肢体族」才算；否定与素材口径靠豁免表兜） ──
const FAM = {
  '臂': 'arm', '手': 'arm', '拳': 'arm', '腕': 'arm', '肩': 'arm', '肘': 'arm', '前臂': 'arm', '掌': 'arm', '指': 'arm',
  '腿': 'leg', '脚': 'leg', '踝': 'leg', '膝': 'leg', '小腿': 'leg', '大腿': 'leg',
};
function commentRows() {
  const rows = [];
  for (const f of fs.readdirSync(ACT_DIR).filter(x => x.endsWith('.js'))) {
    const ls = fs.readFileSync(path.join(ACT_DIR, f), 'utf8').split('\n');
    for (let i = 0; i < ls.length; i++) {
      const t = ls[i].trim();
      if (!t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*')) continue;
      if (!/[左右]/.test(ls[i])) continue;
      const found = [];
      const re = /([左右])(前臂|小腿|大腿|[手臂腿拳脚肩腕肘膝掌指])/g;
      let m;
      while ((m = re.exec(t))) found.push({ side: m[1] === '左' ? 'L' : 'R', fam: FAM[m[2]] });
      if (!found.length) continue;
      rows.push({ file: f, line: i + 1, text: t.replace(/^\*+ ?/, ''), found });
    }
  }
  return rows;
}

// ── 主流程 ──────────────────────────────────────────────
const amp = measureAll();
const base = fs.existsSync(BASE) ? JSON.parse(fs.readFileSync(BASE, 'utf8')) : null;
const exc = fs.existsSync(EXC) ? JSON.parse(fs.readFileSync(EXC, 'utf8')) : { exceptions: [] };

if (REBASE) {
  const payload = {
    _note: 'P-action-side 驱动侧基线。由 `node 判据/P-action-side.mjs --rebase` 重算。'
      + '改动任一条都必须先在 39-遗留项总账 或 45 手册登记理由——本基线只保证「无声改不了」。',
    unit: 'deg（|rotation| 峰值，21 个进度点，向 0 取整）',
    actions: amp,
  };
  fs.writeFileSync(BASE, JSON.stringify(payload, null, 1) + '\n', 'utf8');
  console.log(`已重算基线：${Object.keys(amp).length} 个动作 → ${path.relative(ROOT, BASE)}`);
  process.exit(0);
}

// 【A 注释侧语义】
group('A 注释侧语义（注释写的侧 == 代码驱动的那一侧）');
const rows = commentRows();
let judged = 0, strong = [];
for (const r of rows) {
  const a = amp[r.file.replace(/\.js$/, '')];
  if (!a) continue;
  const dArm = dominant(a.armL, a.armR);
  const dLeg = dominant(a.legL, a.legR);
  for (const fd of r.found) {
    const d = fd.fam === 'arm' ? dArm : dLeg;
    if (!d) continue;
    judged++;
    const o = fd.fam === 'arm' ? { L: a.armL, R: a.armR } : { L: a.legL, R: a.legR };
    if (fd.side === d) continue;
    if (o[fd.side] < 5) strong.push({ ...r, fam: fd.fam, noteSide: fd.side, dom: d, ampStr: `${o[fd.side]}°/${o[d]}°` });
  }
}
note(`扫到 ${rows.length} 条含左右的动作注释，其中 ${judged} 条落在单侧主导动作上、可判定`);
note(`双侧动作（两臂/两腿都在动）的注释不参与判定：描述其中一侧的细节是合法写法`);

const exList = exc.exceptions || [];
const key = (x) => `${x.file}|${x.needle}`;
const exKeys = new Set(exList.map(key));
const unregistered = strong.filter(s => !exKeys.has(`${s.file}|${s.text.slice(0, 24)}`) && !exList.some(e => e.file === s.file && s.text.includes(e.needle)));

ok(judged > 0, 'A1 判据没有空转：至少有一条注释落在单侧主导动作上参与判定', judged === 0 ? '一条都没有 → 判据失效' : undefined);
ok(unregistered.length === 0, 'A2 注释指向「几乎没动的另一侧」的，必须逐条登记豁免（当前 0 条未登记）',
  unregistered.length ? unregistered.map(u => `${u.file}:${u.line} 注释=${u.noteSide} 驱动=${u.dom} ${u.ampStr}`).join(' | ') : undefined);

const missingNeedle = exList.filter(e => {
  const p = path.join(ACT_DIR, e.file);
  if (!fs.existsSync(p)) return true;
  return !fs.readFileSync(p, 'utf8').includes(e.needle);
});
ok(missingNeedle.length === 0, 'A3 每条豁免的 needle 必须在对应文件里真实存在（防死条目）',
  missingNeedle.length ? missingNeedle.map(e => `${e.file} 找不到「${e.needle}」`).join(' | ') : undefined);

const thinReason = exList.filter(e => !e.reason || e.reason.length < 12);
ok(thinReason.length === 0, 'A4 每条豁免必须带可读理由（≥12 字）',
  thinReason.length ? thinReason.map(e => e.file).join(' | ') : undefined);

const stale = exList.filter(e => {
  const still = strong.some(s => s.file === e.file && s.text.includes(e.needle));
  return !still;
});
ok(stale.length === 0, 'A5 豁免不得掩盖已修好的条目（豁免了却不再矛盾 → 该删）',
  stale.length ? stale.map(e => `${e.file}「${e.needle}」已不再矛盾，请从豁免表删除`).join(' | ') : undefined);

// 【B 驱动侧基线】
group('B 驱动侧基线（78 个动作 × 左右臂/腿幅度，无人能无声改）');
if (!base) {
  ok(false, 'B1 基线文件存在', `${path.relative(ROOT, BASE)} 缺失，先跑 --rebase`);
} else {
  const ba = base.actions || {};
  const nowIds = Object.keys(amp), baseIds = Object.keys(ba);
  const lack = nowIds.filter(x => !(x in ba));
  const extra = baseIds.filter(x => !(x in amp));
  ok(lack.length === 0 && extra.length === 0,
    `B1 基线覆盖全部注册动作（现算 ${nowIds.length} 个，基线 ${baseIds.length} 个）`,
    [...lack.map(x => '缺' + x), ...extra.map(x => '多' + x)].join(' | ') || undefined);

  const drift = [];
  for (const id of nowIds) {
    const b = ba[id];
    if (!b) continue;
    for (const k of ['armL', 'armR', 'legL', 'legR']) {
      if (typeof b[k] !== 'number') { drift.push(`${id}.${k} 基线缺字段`); continue; }
      if (Math.abs(amp[id][k] - b[k]) > 2) drift.push(`${id}.${k} ${b[k]}° → ${amp[id][k]}°`);
    }
  }
  ok(drift.length === 0, 'B2 每个动作的左右幅度与基线一致（容差 ±2°，浮点舍入）',
    drift.length ? drift.slice(0, 8).join(' | ') + (drift.length > 8 ? ` …共 ${drift.length} 项` : '') : undefined);

  const domRows = nowIds.map(id => ({ id, arm: dominant(amp[id].armL, amp[id].armR), leg: dominant(amp[id].legL, amp[id].legR) }));
  const single = domRows.filter(x => x.arm || x.leg);
  ok(single.length > 0, 'B3 基线里存在单侧主导动作（否则 A 块的判定范围为空）',
    `单侧 ${single.length} / 全部 ${domRows.length}`);
}

// 【C 口径自洽】
group('C 口径自洽');
// 抽取宽窄的守卫：不写死条数（会漂），比的是「命中率」——
// 含「左/右」的注释行里，有多少真的带肢体词。比值塌了说明有人把注释改成了
// 不含肢体的写法，A 块随之失明；比值正常说明抽取口径没退。
let rawSideLines = 0;
for (const f of fs.readdirSync(ACT_DIR).filter(x => x.endsWith('.js'))) {
  for (const line of fs.readFileSync(path.join(ACT_DIR, f), 'utf8').split('\n')) {
    const t = line.trim();
    if (!t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*')) continue;
    if (/[左右]/.test(line)) rawSideLines++;
  }
}
const ratio = rawSideLines ? rows.length / rawSideLines : 0;
ok(rawSideLines > 0 && ratio >= 0.5,
  'C1 抽取未失明：含「左/右」的注释里至少一半带肢体词（比值 ≥ 0.5）',
  `带肢体词 ${rows.length} / 含左右 ${rawSideLines} = ${ratio.toFixed(2)}`);
note('若 C1 变红：多半是有人把注释改成了不含「左/右 + 肢体」的写法，A 块随之失明，须复核而不是放宽阈值');
ok(exList.every(e => typeof e.reason === 'string' && /垂|静止|不动|素材|否定|锁/.test(e.reason)),
  'C2 豁免理由必须自证是「该侧没动」或「素材口径」，不是「先放着」',
  exList.filter(e => !/垂|静止|不动|素材|否定|锁/.test(e.reason || '')).map(e => e.file).join(' | ') || undefined);

for (const l of lines) console.log(l);
console.log('');
console.log(`P-action-side  ${pass}/${pass + fail}${fail ? '  ✗ 有红' : ''}`);
process.exit(fail ? 1 : 0);
