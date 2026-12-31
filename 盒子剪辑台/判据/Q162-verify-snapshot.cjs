/**
 * Q162 · 快照一致性校验 —— 验证 Q162-snapshot.json 与当前代码是否一致
 * ★ 与 Q161-verify-symbols 同源思路：不能靠"重建后必然一致"自证。
 *   正确做法：只校验，不重建。快照过期时显式跑 Q162-snapshot.cjs 重建。
 *
 * 校验项：
 *   V1 buildId 一致
 *   V2 字段集与当前代码一致（数量+ 集合）
 *   V3 cam 字面量字段集一致
 *   V4 五张枚举条数一致
 *   V5 problems 的锚点指纹一致（★ 第220轮新增 —— 此前 problems 完全无人监管，行号静默腐烂）
 * 用法：node 判据/Q162-verify-snapshot.cjs   退出码 0绿 / 1红 / 2环境不全
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const P = path.join(__dirname, '基准/Q162-snapshot.json');

if (!fs.existsSync(P)) { console.log('快照不存在，请先跑 node 判据/Q162-snapshot.cjs'); process.exit(2); }
const snap = JSON.parse(fs.readFileSync(P, 'utf8'));

function strip(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, ' ')
          .replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1 ');
}

// —— 独立重算（不复用生成器代码，避免"自己比自己恒绿"）——
// ★ 第220轮确认：此处**刻意不引用** `field-extract.cjs`（生成器已改用它）。
//   交叉校验的价值正来自「两份不同实现给出同一结论」；若改为引用同一模块，
//   则两边同错同绿，守卫就失去意义。此处的 ALIAS 副本是**有意重复**，勿"优化"掉。
const ALIAS = ['node', 'act', 'n', 'actionDef', 'movementDef', 'camDef'];
const NAME = '[a-zA-Z_][a-zA-Z0-9_]*';
const ASSIGN = '(?:=(?!=)|[+\\-*/%|&^]=)(?![=])';
const cp = strip(fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8'));
const w = new Set(), r = new Set();
for (const m of cp.matchAll(new RegExp('\\b(?:' + ALIAS.join('|') + ')\\.(' + NAME + ')\\s*' + ASSIGN, 'g'))) w.add(m[1]);
for (const m of cp.matchAll(new RegExp('\\b(?:' + ALIAS.join('|') + ')\\.(' + NAME + ')(?![a-zA-Z0-9_$])(?!\\s*(?:=(?!=)|[+\\-*/%|&^]=|\\+\\+|--))', 'g'))) if (!w.has(m[1])) r.add(m[1]);
const realFields = [...new Set([...w, ...r])].sort();

// buildId
const htmlRaw = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'latin1');
const realBuild = (htmlRaw.match(/BUILD_ID\s*=\s*'(v[^']+)'/) || [])[1];

// cam 字面量
const hl = htmlRaw.split(/\r\n|\n|\r/);
let cs = hl.findIndex(l => /const cam = \{/.test(l));
const realCam = [];
for (let i = cs; i < hl.length; i++) {
  const m = hl[i].match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:/);
  if (m) realCam.push(m[1]);
  if (/^\s*\};/.test(hl[i])) break;
}

// 枚举条数
const g = strip(fs.readFileSync(path.join(ROOT, 'js/cinematic-grammar.js'), 'utf8'));
const gl = g.split(/\r\n|\n|\r/);
function count(re) {
  const i = gl.findIndex(l => re.test(l));
  if (i < 0) return -1;
  let n = 0, depth = 0, started = false;
  for (let k = i; k < gl.length; k++) {
    const l = gl[k];
    if (l.includes('{')) { depth += (l.match(/\{/g) || []).length; started = true; }
    if (l.includes('}')) depth -= (l.match(/\}/g) || []).length;
    if (started && depth >= 1 && /^\s{2}'?[A-Za-z_][A-Za-z0-9_]*'?(\s*:|\s*:)/.test(l)) n++;
    if (started && depth === 0) break;
  }
  return n;
}
const realEnum = {
  shot: count(/^export const SHOT_DISTANCE/),
  lens: count(/^export const LENS_FEEL/),
  rig: count(/^export const RIG_V2/),
  support: count(/CAMERA_SUPPORT\s*=/),
  relation: count(/SUBJECT_RELATION\s*=/),
};

// —— 校验 ——
let bad = 0;
const ck = (name, a, b) => {
  const ok = String(a) === String(b);
  if (!ok) { console.log('  x ' + name + ': 快照=' + a + ' 实际=' + b); bad++; }
  else console.log('  OK ' + name + ' = ' + a);
};

console.log('V1-V4 快照 vs 代码');
ck('buildId', snap._meta.buildId, realBuild);
ck('字段总数', snap._meta.字段总数, realFields.length);
ck('cam字段数', (snap._meta.cam字面量字段 || []).length, realCam.length);
ck('shotType规范名', (snap.enums.shotType_15 || []).length, realEnum.shot);
ck('lens', (snap.enums.lens_5 || []).length, realEnum.lens);
ck('rig', (snap.enums.rig_20.items || []).length, realEnum.rig);
ck('support', (snap.enums.support_8.items || []).length, realEnum.support);
ck('relation', (snap.enums.relation_6.items || []).length, realEnum.relation);

// 字段集合逐个比
const snapFields = (snap.fields || []).map(f => f.field).sort();
const missing = realFields.filter(f => !snapFields.includes(f));
const extra = snapFields.filter(f => !realFields.includes(f));
if (missing.length) { console.log('  x 快照缺字段: ' + missing.join(' ')); bad++; }
else if (extra.length) { console.log('  x 快照多字段: ' + extra.join(' ')); bad++; }
else console.log('  OK 字段集合完全一致 (' + realFields.length + ')');

// cam 集合
const snapCam = (snap._meta.cam字面量字段 || []).slice().sort();
const camDiff = [...realCam.filter(x => !snapCam.includes(x)), ...snapCam.filter(x => !realCam.includes(x))];
if (camDiff.length) { console.log('  x cam 字面量差异: ' + camDiff.join(' ')); bad++; }
else console.log('  OK cam 字面量字段集一致 (' + realCam.length + ')');

// ★ 第163轮补：cam 字面量的**行号**也要校验（此前只比数量，漏掉了 +121 的行号漂移）
const snapCamLine = snap._meta.cam字面量行;
if (snapCamLine !== cs + 1) {
  console.log('  x cam字面量行号漂移: 快照=' + snapCamLine + ' 实际=' + (cs + 1) + '（漂移 ' + ((cs + 1) - snapCamLine) + ' 行）');
  bad++;
} else console.log('  OK cam 字面量行号一致 (' + snapCamLine + ')');

// ★ V5（第220轮新增）：problems 每条锚点的「行指纹」必须与当前代码一致。
//   存在理由：problems 的证据行号此前**无任何守卫**（G4 只校验 V1-V4），实测 43/47 条已漂移 ⇒ 静默腐烂。
//   指纹取法：锚点行的归一化文本（去行注释、压缩空白、截 80 字符），latin1 读取（字节级稳定）。
//   判定：①完全一致 → 绿；②在 ±40 行窗口内找到 → 红（报漂移，给新行号）；③窗口内找不到 → 红（代码已删/改）。
//   ★ 不得退化为「文件存在」或「行号在范围内」这类恒真保底检查。
console.log('\nV5 problems 锚点指纹');
function fpAt(file, line) {
  try {
    const raw = fs.readFileSync(path.join(ROOT, file), 'latin1');
    const t = raw.split(/\r\n|\n|\r/)[line - 1] || '';
    return t.replace(/\/\/.*$/, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  } catch (e) { return null; }
}
const WINDOW = 40;
let pBad = 0, pHit = 0, pSkip = [];
const plist = snap.problems || [];
for (const p of plist) {
  const a = p.锚点;
  if (!a || !a.fp) { pSkip.push(p.id); continue; }
  if (fpAt(a.file, a.line) === a.fp) { pHit++; continue; }
  let found = -1;
  for (let d = 1; d <= WINDOW && found < 0; d++) {
    if (fpAt(a.file, a.line - d) === a.fp) found = a.line - d;
    else if (fpAt(a.file, a.line + d) === a.fp) found = a.line + d;
  }
  if (found > 0) console.log('  x ' + p.id + ' 锚点漂移：记 ' + a.line + ' → 实际 ' + found + '（' + a.file + '）');
  else console.log('  x ' + p.id + ' 锚点失效：' + a.file + ':' + a.line + ' 处已无该代码');
  pBad++;
}
// ★ 不再打印「全部命中」那种含糊话：跳过项必须出现在汇总里，否则 4 条无锚点会被读成 25 条都守住了。
if (pSkip.length) console.log('  ? 无锚点跳过 ' + pSkip.length + ' 条：' + pSkip.join(' '));
if (!pBad) console.log('  OK problems 锚点命中 ' + pHit + ' / ' + plist.length
  + (pSkip.length ? '（' + pSkip.length + ' 条待重锚）' : ''));
else console.log('  x problems 锚点 ' + pBad + ' 条不成立 ⇒ 核对新行号后更新 Q162-snapshot.cjs 的锚点，再跑 node 判据/Q162-snapshot.cjs 重建');
bad += pBad;

console.log(bad ? '\n失败 ' + bad + ' 项 ⇒ 快照已过期，请跑 node 判据/Q162-snapshot.cjs 重建' : '\n全部一致');
process.exit(bad ? 1 : 0);