// P299-v5-reanchor-batch2.mjs · 第299轮·批2 后 Q162-snapshot problems 锚点外科重锚
//
// 背景：批 2（shot-frames.js 三处取数接入）让 cut-player.html 12687→12733 行（净 +46），
//   Q162-snapshot.cjs 里 problems 的锚点是硬编码行号 ⇒ V5 漂移。
//   中途踩坑记录：曾先跑全量重建再核对 —— 生成器按「旧行号」从新文件现算 fp，
//   产出 10 条垃圾 fp（空串 5 条 + 错位文本 5 条），V5 因「基线与自己算的一致」空转全绿。
//   ⇒ 本工具按 P253/P267 既定纪律做外科重锚，绝不重建。
//
// 纪律（沿用 P267）：
//   1. 只改行号（+两条退化锚点换证据行），绝不全量重建。
//   2. 每条锚点先验指纹：fpAt(新行) 必须 === 期望 fp，不满足即拒改。
//   3. .cjs（源，行号字面量）与 .json（守卫实际读取）同步改。
//   4. cam字面量行 在 .cjs 里是现算变量 camStart，只改 .json 的字面量。
//   5. 写盘后用生成器 --dry-run 证明「外科补丁 === 全量重算」逐字节一致。
//
// 两条退化锚点的处理（本轮新增，非纯位移）：
//   P07 原锚点 cut-player.html:5552 是**空行** ⇒ fp 恒为 ""（V5 恒真，从未能验证任何东西）。
//       改指 5847：采样器里唯一读取落盘 cam.heightBias 的行（现象原文「仅在 converge 分支被读」的铁证）。
//   P13 原锚点 cut-player.html:5739 归一化后只剩 "}" ⇒ 793 处命中（V5 恒真）。
//       改指 6033：entry.trajCache 只存 pts/lookAts 的写入行（现象原文「trajCache 只存 pts/lookAts」的铁证）。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const DIR = path.resolve(import.meta.dirname);
const ROOT = path.resolve(DIR, '..');
const JSON_P = path.join(DIR, '基准/Q162-snapshot.json');
const CJS_P = path.join(DIR, 'Q162-snapshot.cjs');
const OLD_BASE = 'D:/workbuddy/_方块世界-过程归集/第42轮-契约修正与部署/Q162-snapshot-改前.json';

// 与守卫 fpAt 完全同口径：去 // 行注释 → 压空白 → trim → 截 80，latin1 读
function fpAt(file, line) {
  try {
    const raw = fs.readFileSync(path.join(ROOT, file), 'latin1');
    const t = raw.split(/\r\n|\n|\r/)[line - 1] || '';
    return t.replace(/\/\/.*$/, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  } catch (e) { return null; }
}

const oldB = JSON.parse(fs.readFileSync(OLD_BASE, 'utf8'));
const oldById = {};
for (const p of oldB.problems) oldById[p.id] = p;

// ── 更新表 ──────────────────────────────────────────────────────────
// 纯位移（fp 必须与 B0 记录一致）：来自 reanchor-q162.cjs 的逐行唯一命中结果
const LINE_ONLY = {
  P06: 5297, P08: 5636, P14: 9308, P19: 2366, P20: 2557,
  P23: 7089, P24: 6245, P25: 5122, P26: 5040,
};
// 换证据行（fp 按新行现算；旧行必须先证明退化）
const RETARGET = {
  P07: { newLine: 5847, why: '原锚点 5552 是空行，fp 恒真 ⇒ 改指唯一读取落盘 cam.heightBias 的行' },
  P13: { newLine: 6033, why: '原锚点 5739 归一化后只剩 }，793 处命中 ⇒ 改指 trajCache 只存 pts/lookAts 的写入行' },
};
const CAM_LINE_OLD = oldB._meta.cam字面量行;   // 5482
const CAM_LINE_NEW = 5517;

let reject = 0;

// 1. 纯位移验指纹
console.log('=== 1. 纯位移锚点：fp(新行) === B0 记录 fp ===');
for (const [id, newLine] of Object.entries(LINE_ONLY)) {
  const a = oldById[id].锚点;
  const fpNew = fpAt(a.file, newLine);
  if (fpNew !== a.fp) {
    console.log(`x ${id}: ${a.line} → ${newLine} fp 不命中\n   记录 fp = ${JSON.stringify(a.fp)}\n   新行 fp = ${JSON.stringify(fpNew)}`);
    reject++;
  } else {
    console.log(`  OK ${id}: ${a.line} → ${newLine}（${a.file}，fp 一致 ${fpNew.length} 字符）`);
  }
}

// 2. 退化锚点换证据行
console.log('\n=== 2. 退化锚点换证据行 ===');
for (const [id, cfg] of Object.entries(RETARGET)) {
  const a = oldById[id].锚点;
  // 退化性判的是 **B0 记录的 fp**（锚点创建时该行的归一化文本）：
  //   空串 = 锚点建在空行/纯注释行；"}" 类 = 单独一个符号。两者都无法唯一识别一行 ⇒ V5 恒真。
  //   （不能拿 fpAt(当前文件, 旧行号) 判 —— 批2 位移后旧行号上已是别的内容。）
  const fpRecorded = a.fp;
  const degenerate = !fpRecorded || fpRecorded.length < 8;
  if (!degenerate) {
    console.log(`x ${id}: 记录 fp=${JSON.stringify(fpRecorded)} 并不退化，不许换行`);
    reject++;
    continue;
  }
  const fpNew = fpAt(a.file, cfg.newLine);
  if (!fpNew || fpNew.length < 8) {
    console.log(`x ${id}: 新行 ${cfg.newLine} fp 仍退化（${JSON.stringify(fpNew)}）`);
    reject++;
    continue;
  }
  console.log(`  OK ${id}: ${a.line} → ${cfg.newLine}（${a.file}）`);
  console.log(`     记录 fp = ${JSON.stringify(fpRecorded)}（退化：${cfg.why}）`);
  console.log(`     新 fp = ${JSON.stringify(fpNew)}`);
}

// 3. cam 字面量行（守卫同口径 findIndex +1）
console.log('\n=== 3. cam 字面量行（守卫同口径） ===');
const cur = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'latin1').split(/\r\n|\n|\r/);
const csNew = cur.findIndex(l => /const cam = \{/.test(l)) + 1;
if (csNew !== CAM_LINE_NEW) {
  console.log(`x cam字面量行：实际 ${csNew} ≠ 期望 ${CAM_LINE_NEW}`);
  reject++;
} else {
  console.log(`  OK ${CAM_LINE_OLD} → ${CAM_LINE_NEW}（当前文件 findIndex(/const cam = \\{/)+1 = ${csNew}）`);
}

// 4. 未改动锚点必须仍在原行命中（防止更新表漏项）
console.log('\n=== 4. 其余锚点原行复核 ===');
const touched = new Set([...Object.keys(LINE_ONLY), ...Object.keys(RETARGET)]);
for (const p of oldB.problems) {
  if (touched.has(p.id) || !p.锚点 || !p.锚点.fp) continue;
  const fpNow = fpAt(p.锚点.file, p.锚点.line);
  if (fpNow !== p.锚点.fp) {
    console.log(`x ${p.id}: 原行 ${p.锚点.file}:${p.锚点.line} fp 不命中（记录 ${JSON.stringify(p.锚点.fp)} / 实际 ${JSON.stringify(fpNow)}）`);
    reject++;
  }
}
if (!reject) console.log('  OK 其余 ' + (oldB.problems.length - touched.size) + ' 条全部原行命中');

if (reject > 0) { console.log('\n✗ 存在拒改项，按纪律不写任何文件'); process.exit(1); }

// ── 执行：以 B0 为底还原 + 补丁 ─────────────────────────────────────
let jsonText = fs.readFileSync(OLD_BASE, 'utf8');
let cjsText = fs.readFileSync(CJS_P, 'utf8');

const allUpdates = [];
for (const [id, newLine] of Object.entries(LINE_ONLY)) allUpdates.push({ id, old: oldById[id].锚点.line, new: newLine });
for (const [id, cfg] of Object.entries(RETARGET)) allUpdates.push({ id, old: oldById[id].锚点.line, new: cfg.newLine });

// 5. .json：按 problem 块定位改 line（避免同行号误伤）
for (const u of allUpdates) {
  const idRe = new RegExp('"id":\\s*"' + u.id + '"[\\s\\S]{0,600}?"line":\\s*' + u.old + '(?=[,\\s}])');
  const m = jsonText.match(idRe);
  if (!m) { console.log(`x json 中未定位 ${u.id} 的 line ${u.old}`); process.exit(1); }
  jsonText = jsonText.replace(idRe, (mm) => mm.replace(new RegExp('"line":\\s*' + u.old), '"line": ' + u.new));
}
// 5b. .json：两条退化锚点的 fp 换成新行现算值
for (const [id, cfg] of Object.entries(RETARGET)) {
  const fpNew = fpAt(cfg.file || oldById[id].锚点.file, cfg.newLine);
  const idRe = new RegExp('("id":\\s*"' + id + '"[\\s\\S]{0,600}?"fp":\\s*)"(?:[^"\\\\]|\\\\.)*"');
  const m = jsonText.match(idRe);
  if (!m) { console.log(`x json 中未定位 ${id} 的 fp`); process.exit(1); }
  jsonText = jsonText.replace(idRe, '$1"' + fpNew.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"');
}
// 5c. .json：cam字面量行
{
  const camRe = new RegExp('"cam字面量行":\\s*' + CAM_LINE_OLD + '(?=[,\\s}])');
  if (!camRe.test(jsonText)) { console.log('x json 中未定位 cam字面量行'); process.exit(1); }
  jsonText = jsonText.replace(camRe, '"cam字面量行": ' + CAM_LINE_NEW);
}

// 6. .cjs：行号字面量同步改（fp 在 .cjs 里是生成时现算，无字面量）
let cjsChanged = 0;
for (const u of allUpdates) {
  const idRe = new RegExp("id:\\s*'" + u.id + "'[\\s\\S]{0,800}?line:\\s*" + u.old + '(?=[\\s}])');
  const m = cjsText.match(idRe);
  if (!m) { console.log(`! cjs 中未定位 ${u.id} 的 line ${u.old}（跳过）`); continue; }
  cjsText = cjsText.replace(idRe, (mm) => mm.replace(new RegExp('line:\\s*' + u.old), 'line: ' + u.new));
  cjsChanged++;
}
// 6b. .cjs：两条退化锚点加注记（留下换行证据链）。
//   ★ 注记必须追加在整条 `},` **之后**：插在 `}` 与 `},` 之间会被行尾注释吞掉条目收尾 ⇒ 语法断裂（本轮实测踩坑）。
//   注记文本不含 line: 字样，避免干扰未来重锚工具的正则。
for (const [id, cfg] of Object.entries(RETARGET)) {
  const idRe = new RegExp("id:\\s*'" + id + "'[\\s\\S]{0,800}?line:\\s*" + cfg.newLine + '\\s*\\}\\s*\\},');
  const m = cjsText.match(idRe);
  if (!m) { console.log(`! cjs 中未定位 ${id} 的注记点（跳过注记，行号已改）`); continue; }
  cjsText = cjsText.replace(idRe, (mm) => mm + ' // ★ 第299轮·批2 重锚：' + cfg.why);
}

// 6c. 写盘前语法自保：生成器坏一个字符，整个 Q162 链（含 G4/V5/P-field-coverage/Q237）全瞎
const tmpCjs = CJS_P + '.p299-tmp.cjs';
fs.writeFileSync(tmpCjs, cjsText);
try {
  execFileSync(process.execPath, ['--check', tmpCjs], { encoding: 'utf8', stdio: 'pipe' });
} catch (e) {
  fs.unlinkSync(tmpCjs);
  console.log('x 生成后的 .cjs 语法校验失败 ⇒ 不写盘：\n' + (e.stderr || e.message));
  process.exit(1);
}
fs.unlinkSync(tmpCjs);
console.log('  OK .cjs 语法校验通过（node --check）');

fs.writeFileSync(JSON_P, jsonText);
fs.writeFileSync(CJS_P, cjsText);
console.log(`\n✓ 已写入：json ${allUpdates.length + Object.keys(RETARGET).length + 1} 处（含 2 fp + cam字面量行）；cjs ${cjsChanged} 处 + 2 条注记`);
console.log('  其余字节未动（fields/enums/_meta 其它字段逐字节保留 B0）');

// ── 7. 证明：外科补丁 === 全量重算（dry-run 不写盘） ─────────────────
console.log('\n=== 7. dry-run 等价性证明 ===');
try {
  const out = execFileSync(process.execPath, [CJS_P, '--dry-run'], { encoding: 'utf8' });
  console.log(out.trim());
  if (!/与现基准逐字节一致:\s*是/.test(out)) {
    console.log('\nx 外科补丁与全量重算不一致 ⇒ 按纪律回退并人工判');
    process.exit(1);
  }
  console.log('⇒ 外科补丁与全量重算逐字节一致（fields/enums/cam/fp/行号全部对齐）');
} catch (e) {
  console.log('x dry-run 执行失败：' + (e.stdout || e.message));
  process.exit(1);
}
