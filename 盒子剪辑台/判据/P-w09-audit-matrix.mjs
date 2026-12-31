/**
 * P-w09-audit-matrix.mjs — WP09-A 时间消费面审计矩阵可回溯判据。
 *
 * 只校验 docs/w11-evidence/wp09a-时间消费面审计.json 中每条证据：
 *   1. 文件存在；
 *   2. 指定 1-based 行包含所引 token（防止审计结论脱离代码行）；
 *   3. 直接消费内核的条目必须给出 playback-time-map 证据；
 *   4. 派生域 admission=admitted 必须四项准入全为 true；
 *   5. wp09cCandidates 中的 id 必须能在 consumers 中找到。
 * 不判断审计业务结论本身的对错——结论由人工/后续工单复核。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const AUDIT = path.join(ROOT, 'docs', 'w11-evidence', 'wp09a-时间消费面审计.json');

let passed = 0;
const failures = [];

function check(name, cond, detail = '') {
  if (cond) {
    passed += 1;
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function readLine(rel, line) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return { exists: false, text: '' };
  const text = fs.readFileSync(abs, 'utf8');
  const lines = text.split(/\r?\n/);
  return { exists: true, text: lines[line - 1] || '' };
}

function verifyEvidence(owner, ev, index) {
  const label = `${owner}.evidence[${index}]`;
  check(`${label} 字段完整`, ev && typeof ev.file === 'string'
    && Number.isInteger(ev.line) && ev.line >= 1
    && typeof ev.token === 'string' && ev.token.length > 0,
    JSON.stringify(ev));
  if (!ev || !ev.file) return;
  check(`${label} 文件存在: ${ev.file}`, fs.existsSync(path.join(ROOT, ev.file)));
  if (!fs.existsSync(path.join(ROOT, ev.file))) return;
  const { text } = readLine(ev.file, ev.line);
  check(`${label} ${ev.file}:${ev.line} 包含 token "${ev.token}"`,
    text.includes(ev.token), `实际行: ${text.trim().slice(0, 140)}`);
}

let audit;
try {
  audit = JSON.parse(fs.readFileSync(AUDIT, 'utf8'));
} catch (err) {
  console.error(`P-w09-audit-matrix 无法读取审计 JSON: ${err.message}`);
  process.exit(1);
}

check('schema 正确', audit.schema === 'voxel.w11-wp09a-audit/v1', audit.schema);
check('generatedAt 存在', typeof audit.generatedAt === 'string');

// ── 内核证据 ──
check('kernel 模块路径', audit.kernel?.module === 'js/playback-time-map.mjs');
(audit.kernel?.evidence || []).forEach((ev, i) => verifyEvidence('kernel', ev, i));

// ── 消费者矩阵 ──
const consumers = Array.isArray(audit.consumers) ? audit.consumers : [];
check('consumers 至少 12 条', consumers.length >= 12, `实际 ${consumers.length}`);
const consumerIds = new Set();
for (const c of consumers) {
  check(`consumer ${c?.id || '?'} 必填字段`, c && typeof c.file === 'string'
    && typeof c.role === 'string'
    && ['direct', 'delegated', 'none', 'kernel-driven-metadata'].includes(c.consumesKernel)
    && typeof c.conclusion === 'string'
    && Array.isArray(c.evidence) && c.evidence.length > 0,
    JSON.stringify(c?.id));
  if (!c || !c.id) continue;
  check(`consumer id 唯一: ${c.id}`, !consumerIds.has(c.id));
  consumerIds.add(c.id);
  c.evidence.forEach((ev, i) => verifyEvidence(`consumer:${c.id}`, ev, i));
  if (c.consumesKernel === 'direct') {
    const hasKernelEvidence = c.evidence.some(ev => ev.file && /playback-time-map/.test(ev.file)
      || (ev.token && /playback-time-map|mapWindowToSource|compilePlaybackTimeMap|sanitizeStoredPlayback|normalizePlaybackPolicy/.test(ev.token)));
    check(`direct 消费者 ${c.id} 必须引用 playback-time-map 内核`, hasKernelEvidence);
  }
  if (c.consumesKernel === 'delegated') {
    check(`delegated 消费者 ${c.id} 必须列出 delegatesTo`,
      Array.isArray(c.delegatesTo) && c.delegatesTo.length > 0);
  }
}

// ── 派生域准入 ──
const domains = Array.isArray(audit.derivedDomains) ? audit.derivedDomains : [];
check('derivedDomains 至少 6 条', domains.length >= 6, `实际 ${domains.length}`);
const domainIds = new Set();
for (const d of domains) {
  check(`domain ${d?.id || '?'} 必填字段`, d && typeof d.name === 'string'
    && ['admitted', 'partial', 'not-admitted', 'not-derived-source-data', 'source-aggregate'].includes(d.admission)
    && Array.isArray(d.evidence) && d.evidence.length > 0,
    JSON.stringify(d?.id));
  if (!d || !d.id) continue;
  check(`domain id 唯一: ${d.id}`, !domainIds.has(d.id));
  domainIds.add(d.id);
  d.evidence.forEach((ev, i) => verifyEvidence(`domain:${d.id}`, ev, i));
  const four = [d.persistedSnapshot, d.inputFingerprint, d.explicitRepairCommand, d.transactionalHistory];
  if (d.admission === 'admitted') {
    check(`admitted 域 ${d.id} 四项准入必须全为 true`,
      four.every(v => v === true), JSON.stringify(four));
    check(`admitted 域 ${d.id} 必须有 providerId`, typeof d.providerId === 'string');
  }
}
const admitted = domains.filter(d => d.admission === 'admitted').map(d => d.id);
check('当前唯一 admitted 派生域为 w10-bake',
  admitted.length === 1 && admitted[0] === 'w10-bake', JSON.stringify(admitted));

// ── AI 读写面 ──
check('aiSurface.readModelGap 为布尔', typeof audit.aiSurface?.readModelGap === 'boolean');
(audit.aiSurface?.evidence || []).forEach((ev, i) => verifyEvidence('aiSurface', ev, i));
check('aiSurface 证据至少 8 条', (audit.aiSurface?.evidence || []).length >= 8);

// ── WP09-C 候选引用完整性 ──
check('wp09cCandidates 为数组', Array.isArray(audit.wp09cCandidates));
for (const id of audit.wp09cCandidates || []) {
  check(`wp09cCandidate ${id} 存在于 consumers`, consumerIds.has(id));
}
check('wp09cClosureRationale 非空', typeof audit.wp09cClosureRationale === 'string'
  && audit.wp09cClosureRationale.length > 20);

// ── 输出 ──
if (failures.length) {
  console.error(`P-w09-audit-matrix 失败：${failures.length} 项（已通过 ${passed}）`);
  failures.forEach(f => console.error(`  ✗ ${f}`));
  process.exit(1);
}
console.log(`P-w09-audit-matrix: ${passed}/${passed} 证据可回溯（consumers=${consumers.length}, domains=${domains.length}, wp09cCandidates=${(audit.wp09cCandidates || []).length}）`);
