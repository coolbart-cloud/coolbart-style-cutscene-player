#!/usr/bin/env node
/**
 * gen-index.mjs — 由 manifest.json 生成 README.md（人读索引）
 *
 * 方向是单向的：manifest 是唯一权威，README 是它的投影。
 * 手改 README 会在下次生成时被覆盖；要改内容请改 manifest。
 *
 * 用法：node 判据/gen-index.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = import.meta.dirname;
const M = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));

const KIND_NAME = {
  K: 'K 长期守卫', V: 'V 变异自检', T: 'T 工具',
  DEP: 'DEP 被调依赖', LIB: 'LIB 共享库', D: 'D 诊断',
};
const byKind = {};
for (const j of M.judgments) (byKind[j.kind] ||= []).push(j);

const req = (j) => (j.requires.includes('none') ? '—' : j.requires.join('+'));
const esc = (s) => String(s).replace(/\|/g, '\\|');
/** 单元格里的尖括号会被当 HTML 标签吃掉（如 `<input type="file">`），必须转义 */
const cell = (s) => esc(s).replace(/</g, '&lt;').replace(/>/g, '&gt;');
const STATUS_MARK = { ok: '✅ ok', broken: '❌ broken', unverified: '△ unverified' };
const SEGS = (M.chain && M.chain.segments) || [];
const segRow = (s) => {
  const crit = (s.criteria || []).length
    ? s.criteria.map(c => '`判据/' + c + '`').join('<br>')
    : '—';
  const why = s.status === 'ok'
    ? (s.reason || '有判据守且绿')
    : (s.reason || '—');
  const rem = s.remediation
    ? '<br>修法 → `' + cell(s.remediation.file.replace(/^\.\.\/\.\.\//, '')) + '` '
      + '§' + cell(String(s.remediation.anchor || '').replace(/^#+\s*/, ''))
    : '';
  return `| **${s.id}** ${cell(s.name)} | ${cell(s.problem)} | ${STATUS_MARK[s.status] || s.status} | ${cell(s.consumes || '—')} → ${cell(s.produces || '—')} | ${crit} | ${cell(why)}${rem} |`;
};

let md = `# 判据目录（\`盒子剪辑台/判据\`）

> **职能**：所有「改产品代码会不会坏」的判定都在这里。不是过程产物仓，也不是报告仓。
> **唯一权威**：\`manifest.json\`。本文件由 \`gen-index.mjs\` 生成，**手改无效**。
> **入口**：\`node 判据/run.mjs --offline\` ｜ **自检**：\`node 判据/check.mjs\` ｜ 本文件重生成：\`node 判据/gen-index.mjs\`

## 0 ${Object.keys(M.rule).length} 条规则

${Object.entries(M.rule).map(([k, v]) => `${k}. ${v}`).join('\n')}

## 1 基准（脚本读取的输入，共 ${M.baselines.length} 个）

| 基准 | 生成器 | 可重算 | 消费者 | 状态 |
|---|---|---|---|---|
${M.baselines.map(b => `| \`${b.file}\` | ${b.generator ? '`' + b.generator + '`' : '—'} | ${b.reproducible ? '可重算' : '冻结'} | ${b.consumers.map(c => '`' + c + '`').join(' ')} | ${b.missing ? '**缺失**' : '在'} |`).join('\n')}

${M.baselines.map(b => `- **\`${b.file}\`**：${b.note}`).join('\n')}

## 1.5 功能链（${SEGS.length} 段）

> 这一节是 \`manifest.chain\` 的投影，**不是另一个真相源**。改它请改 manifest。
> \`status\` 只有三值：**ok**＝有判据守且绿；**broken**＝结构性或环境性断裂；**unverified**＝通路存在但无判据覆盖／从未被验证。
> \`check.mjs\` 的 C6 守着这张表：probe 命中数变了、criteria 指向不存在的判据、标 ok 却导不进声明的 Python 模块，都会红。

${M.chain ? '> ' + esc(M.chain.note) + '\n' : ''}
| 段 | 解决什么 | 状态 | 消费 → 产出 | 守它的判据 | 断裂点／未验证原因 |
|---|---|---|---|---|---|
${SEGS.map(segRow).join('\n')}

## 2 判据总表（${M.judgments.length} 条）

\`前置\`：— = 纯 Node 可离线跑；\`server5010\` = 需 5010 在线；\`browser\` = 需 CDP/浏览器；
\`python\` = 需按 \`盒子剪辑台/requirements.txt\` 装好依赖的解释器（由 \`POSEPYTHON\` 指定）。
\`基线\` = 该判据最后一次可信的「通过/失败」计数；改产品代码后对不上即为漂移。

`;
for (const [k, list] of Object.entries(byKind).sort()) {
  md += `### ${KIND_NAME[k] || k}（${list.length} 条）\n\n| 判据 | 基线 | 前置 | 守什么 | 文档 |\n|---|---|---|---|---|\n`;
  for (const j of list.sort((a, b) => a.id.localeCompare(b.id))) {
    const mark = j.knownRed ? '⚠ ' : '';
    md += `| \`${j.id}\` | ${mark}${esc((j.baseline || '—').slice(0, 46))} | ${req(j)} | ${esc((j.guards || '—').slice(0, 150))} | ${esc(j.doc || '—')} |\n`;
  }
  md += '\n';
}
const known = M.judgments.filter(j => j.knownRed);
if (known.length) {
  md += `## 2.1 已知红（${known.length} 条，如实登记，未修）\n\n`;
  for (const j of known) md += `- **\`${j.id}\`** —— ${j.knownRed}\n`;
  md += '\n> 登记为「已知红」不等于放过：\`run.mjs\` 仍会把它报红。这里只是把**红的性质**写清楚，避免下一次误判成回归。\n\n';
}
md += `## 3 命名与引用约定

- **判据 id** = 脚本文件名去掉扩展名（\`P294-converge-magnet.cjs\` → \`P294-converge-magnet\`）。
- 文档引用判据一律写 \`判据/<id>\`，**不写扩展名、不写行号、不写 \`.out\`**。
- 引用已不存在的历史探针写 \`已归档/<id>\` —— 前缀本身就是「已知它不在盘上」的声明，\`check.mjs\` 会统计但不会拦。
- \`check.mjs\` 的 \`△ 缺口\` 是**已声明但客观缺失**（如 \`BASELINE-r176.txt\`）：既不算通过，也不算不一致。
`;
fs.writeFileSync(path.join(DIR, 'README.md'), md);
console.log('README.md 已生成：', M.judgments.length, '条判据 /', M.baselines.length, '个基准');
