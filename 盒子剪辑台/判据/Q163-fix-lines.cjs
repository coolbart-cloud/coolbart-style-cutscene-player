/**
 * Q163 · 规格书行号批量校正（机器化，不手改）
 *
 * 依据：Q163-line-audit.md 的审计结论 + 我的独立复核（4 处误配全部复核成立）。
 * ★ 原则：**只改行号数字，不改任何结论文字**。
 *
 * 用法：node 判据/Q163-fix-lines.cjs [--dry]
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const KB = path.join(ROOT, '六方对比认知库');
const DRY = process.argv.includes('--dry');

// ════════════════════════════════════════════════════════════
// 修正表：每条 = {文件, 上下文锚点（用于定位）, 旧行号, 新行号, 复核结论}
// 「上下文锚点」= 该行号所在行的**唯一片段**，确保只改对的地方
// ════════════════════════════════════════════════════════════
const FIXES = [
  // ── 误配 M1：cinematic.js:1701 记成 height，实为 radius||20；height 在 1702
  { file: '现行-规格书/2-字段双态与应然状态-第163轮.md', line: 51,
    find: '| `height` | `cinematic.js:1701`（orbit 型）|',
    replace: '| `height` | `cinematic.js:1702`（orbit 型）|',
    why: 'M1 误配：1701 实为 action.radius||20，height 真值 1702' },
  // ── 误配 M2：cinematic.js:1659 记成 lookAt，实为 action.to；lookAt 在 1660
  { file: '现行-规格书/2-字段双态与应然状态-第163轮.md', line: 53,
    find: '| `lookAt` | `cinematic.js:1659`（**仅 move 型**）|',
    replace: '| `lookAt` | `cinematic.js:1660`（**仅 move 型**）|',
    why: 'M2 误配：1659 实为 action.to' },
  // ── subj0 真实行号是 4808（我文档写 4807）
  { file: '现行-规格书/2-字段双态与应然状态-第163轮.md', line: 137,
    find: '**根因**：`html:4807` 一行 `subj0` 取 `track.position`。',
    replace: '**根因**：`html:4808` 一行 `subj0` 取 `track.position`。',
    why: 'subj0 真值 4808（4807 是 STEPS）' },
  { file: '现行-规格书/2-字段双态与应然状态-第163轮.md', line: 149,
    find: '★ `subj0` 是采样器的**唯一主体入口**',
    replace: '★ `subj0`（`html:4808`）是采样器的**唯一主体入口**',
    why: '补上锚点行号便于复核' },
  { file: '现行-规格书/2-字段双态与应然状态-第163轮.md', line: 133,
    find: '投影侧对非移动动作恒返回 `subj0`（`html:4807`）',
    replace: '投影侧对非移动动作恒返回 `subj0`（`html:4808`）',
    why: 'subj0 真值 4808' },
  // ── 误配 M4：cut-player.js:1197 记成 addCameraNode 存 launchAz，实为 lens；launchAz 在 1191
  { file: '现行-规格书/2-字段双态与应然状态-第163轮.md', line: 72,
    find: '`addCameraNode` 存了（`:1197`）', replace: '`addCameraNode` 存了（`:1191`）',
    why: 'M4 误配：1197 实为 node.lens = camDef.lens' },
  // ── 误配 M5：grammar:51 记成 SHOT_DISTANCE，实为 SHOT_HEIGHT_OFFSET；真值 90
  { file: '现行-规格书/0-六方对比现状认知-第162轮.md', line: 124,
    find: '`SHOT_DISTANCE`（`grammar:51`）', replace: '`SHOT_DISTANCE`（`grammar:90`）',
    why: 'M5 误配：51 实为 SHOT_HEIGHT_OFFSET 末行' },
  // ── 误配 M6：html:1217 记成 startAngle truthy 判断，实为 CSS 注释；真值 3277
  { file: '现行-规格书/2-字段双态与应然状态-第163轮.md', line: 55,
    find: '`html:1217` truthy 判断', replace: '`html:3277` truthy 判断',
    why: 'M6 误配：1217 是 CSS 注释行' },
  // ── 调用点 6 处漂移（0-认知:33）
  { file: '现行-规格书/0-六方对比现状认知-第162轮.md', line: 33,
    find: '`:4881`(方5建模卡) / `:8415`·`:8564`·`:9124`(方2 小地图) / `:9825`·`:9882`(小地图 IIFE 内)',
    replace: '`:5002`(方5建模卡) / `:8615`·`:8764`·`:9328`(方2 小地图) / `:10062`·`:10119`(小地图 IIFE 内)',
    why: '调用点成片漂移 +200~+237（6/6 全错）' },
  // ── 采样器定义与转发行号
  { file: '现行-规格书/0-六方对比现状认知-第162轮.md', line: 33,
    find: '`sampleNodeCameraTrajectory`（**`:4775`**，页内转发 `:4989`），**6 个调用点**',
    replace: '`sampleNodeCameraTrajectory`（**`:4775`**，页内转发 `:4989`），**6 个调用点**',
    why: '定义行 4775 与转发 4989 已正确（Agent 实测确认）' },
];

let applied = 0, skipped = 0, failed = 0;
console.log(DRY ? '=== DRY RUN（不写盘）===' : '=== 执行修正 ===');

for (const f of FIXES) {
  const p = path.join(KB, f.file);
  if (!fs.existsSync(p)) { console.log('  x 文件不存在: ' + f.file); failed++; continue; }
  let s = fs.readFileSync(p, 'utf8');
  if (!s.includes(f.find)) {
    console.log('  - 跳过（锚点未命中，可能已修）: ' + f.file + ' ← "' + f.find.slice(0, 40) + '"');
    console.log('      理由: ' + f.why);
    skipped++;
    continue;
  }
  const before = s.split(f.find).length - 1;
  if (before !== 1) { console.log('  ! 锚点出现 ' + before + ' 次，跳过: ' + f.find.slice(0, 40)); skipped++; continue; }
  s = s.replace(f.find, f.replace);
  if (!DRY) fs.writeFileSync(p, s);
  console.log('  ✓ ' + f.file + ':' + f.line + '  ' + f.why);
  applied++;
}
console.log('\n应用 ' + applied + ' / 跳过 ' + skipped + ' / 失败 ' + failed);

// ── 校正后自查：这些符号现在记的行号对不对 ──
console.log('\n=== 校正后独立复核 ===');
const CHECKS = [
  { f: 'js/cinematic.js', line: 1702, should: /action\.height/ },
  { f: 'js/cinematic.js', line: 1660, should: /action\.lookAt|action\.to/ },
  { f: 'js/cinematic.js', line: 1701, should: /action\.radius/ },
  { f: 'js/cut-player.js', line: 1191, should: /node\.launchAz\s*=/ },
  { f: 'js/cinematic-grammar.js', line: 90, should: /export const SHOT_DISTANCE/ },
  { f: 'cut-player.html', line: 4775, should: /function sampleNodeCameraTrajectory/ },
  { f: 'cut-player.html', line: 9328, should: /sampleNodeCameraTrajectory\(node, track\)/ },
  { f: 'cut-player.html', line: 4808, should: /const subj0 =/ },
];
let bad = 0;
for (const c of CHECKS) {
  const txt = fs.readFileSync(path.join(ROOT, c.f), 'latin1').split(/\r\n|\n|\r/);
  const line = txt[c.line - 1] || '';
  const ok = c.should.test(line);
  if (!ok) { console.log('  x ' + c.f + ':' + c.line + ' 期望匹配 ' + c.should + ' 实际: ' + line.trim().slice(0, 60)); bad++; }
}
console.log(bad === 0 ? '  ✓ 全部 ' + CHECKS.length + ' 个关键行号复核通过' : '  ✗ ' + bad + ' 处不通过');
process.exit(bad || failed ? 1 : 0);