// P267-v5-reanchor.mjs · G4/V5 底档外科重锚：Q162-snapshot 的 cut-player.html 锚点 +7
// 纪律（沿用 T1 教训）：
//   1. 只改行号，绝不全量重建 Q162-snapshot.cjs（重建会把字段数 58→63，顺手消掉 G4「缺字段」基线红）。
//   2. 每条锚点先验指纹：fp(old+7) 必须 === 记录的 fp，不满足即拒改。
//   3. .cjs（源，行号字面量）与 .json（守卫实际读取）同步改；fp 不动。
//   4. cam字面量行 在 .cjs 里是现算变量 camStart，只改 .json 的字面量。
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.resolve(import.meta.dirname);
const ROOT = path.resolve(DIR, '..');
const JSON_P = path.join(DIR, '基准/Q162-snapshot.json');
const CJS_P = path.join(DIR, 'Q162-snapshot.cjs');
const SHIFT = 7, BOUNDARY = 2350;

// 与守卫 fpAt 完全同口径：去 // 行注释 → 压空白 → trim → 截 80
function fpAt(file, line) {
  try {
    const raw = fs.readFileSync(path.join(ROOT, file), 'latin1');
    const t = raw.split(/\r\n|\n|\r/)[line - 1] || '';
    return t.replace(/\/\/.*$/, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  } catch (e) { return null; }
}

const snap = JSON.parse(fs.readFileSync(JSON_P, 'utf8'));
let jsonText = fs.readFileSync(JSON_P, 'utf8');
let cjsText = fs.readFileSync(CJS_P, 'utf8');

// 1. problems 锚点
const updates = [];
let reject = 0;
for (const p of snap.problems || []) {
  const a = p.锚点;
  if (!a || !a.fp) continue;
  if (a.file !== 'cut-player.html' || a.line <= BOUNDARY) continue;
  const newLine = a.line + SHIFT;
  const fpNew = fpAt(a.file, newLine);
  if (fpNew !== a.fp) {
    console.log(`x ${p.id}: fp 在新行 ${newLine} 不命中\n   记录 fp = ${a.fp}\n   新行 fp = ${fpNew}`);
    reject++;
    continue;
  }
  updates.push({ id: p.id, old: a.line, new: newLine });
}
console.log(`=== problems 锚点：待更新 ${updates.length} 条，拒改 ${reject} 条 ===`);
updates.forEach(u => console.log(`  ${u.id}: ${u.old} → ${u.new}`));

// 2. _meta.cam字面量行 —— 与守卫同口径：findIndex(/const cam = \{/)+1，新旧文件差必须 = 7
const camOld = snap._meta && snap._meta.cam字面量行;
let camUpdate = null;
if (typeof camOld === 'number' && camOld > BOUNDARY) {
  const camNew = camOld + SHIFT;
  const cur = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'latin1').split(/\r\n|\n|\r/);
  const bak = fs.readFileSync(path.resolve(ROOT, '../归档/备份-2026-10-20-P19景别UI/html/cut-player.html'), 'latin1').split(/\r\n|\n|\r/);
  const csNew = cur.findIndex(l => /const cam = \{/.test(l)) + 1;
  const csOld = bak.findIndex(l => /const cam = \{/.test(l)) + 1;
  console.log(`=== cam字面量行：守卫同口径 ===`);
  console.log(`  当前文件 findIndex(/const cam = \\{/)+1 = ${csNew}（期望 ${camNew}）`);
  console.log(`  备份文件 同口径 = ${csOld}（期望 ${camOld}）`);
  if (csNew !== camNew || csOld !== camOld || csNew - csOld !== SHIFT) {
    console.log('  x cam字面量行口径不符 ⇒ 拒改');
    reject++;
  } else {
    camUpdate = { old: camOld, new: camNew };
    console.log(`  ✓ ${camUpdate.old} → ${camUpdate.new}（纯位移 7 行成立）`);
  }
}

if (reject > 0) { console.log('\n✗ 存在拒改项，按纪律不写任何文件'); process.exit(1); }

// 3. 执行 .json 替换（按 problem 块定位，避免同行号误伤）
for (const u of updates) {
  // json 格式：  "id": "P06",\n ... "line": 5245,
  const idRe = new RegExp('"id":\\s*"' + u.id + '"[\\s\\S]{0,600}?"line":\\s*' + u.old + '(?=[,\\s}])');
  const m = jsonText.match(idRe);
  if (!m) { console.log(`x json 中未定位 ${u.id} 的 line ${u.old}`); process.exit(1); }
  jsonText = jsonText.replace(idRe, (mm) => mm.replace(new RegExp('"line":\\s*' + u.old), '"line": ' + u.new));
}
if (camUpdate) {
  const camRe = new RegExp('"cam字面量行":\\s*' + camUpdate.old + '(?=[,\\s}])');
  if (!camRe.test(jsonText)) { console.log('x json 中未定位 cam字面量行'); process.exit(1); }
  jsonText = jsonText.replace(camRe, '"cam字面量行": ' + camUpdate.new);
}

// 4. 执行 .cjs 替换（源。格式：{ id: 'P06', ..., 锚点: { file: 'cut-player.html', line: 5245 } }）
let cjsChanged = 0;
for (const u of updates) {
  const idRe = new RegExp("id:\\s*'" + u.id + "'[\\s\\S]{0,800}?line:\\s*" + u.old + '(?=[\\s}])');
  const m = cjsText.match(idRe);
  if (!m) { console.log(`! cjs 中未定位 ${u.id} 的 line ${u.old}（可能锚点行号本来就不同，跳过）`); continue; }
  cjsText = cjsText.replace(idRe, (mm) => mm.replace(new RegExp('line:\\s*' + u.old), 'line: ' + u.new));
  cjsChanged++;
}

fs.writeFileSync(JSON_P, jsonText);
fs.writeFileSync(CJS_P, cjsText);
console.log(`\n✓ 已写入：json ${updates.length + (camUpdate ? 1 : 0)} 处；cjs ${cjsChanged} 处`);
console.log('  其余字节未动（含 fields/enums/_meta 其它字段 ⇒ G4「缺字段」基线红保留）');
