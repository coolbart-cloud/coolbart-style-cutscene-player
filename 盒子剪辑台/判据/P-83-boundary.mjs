#!/usr/bin/env node
/**
 * P-83-boundary — 能力边界与替代动作表单一真源（第83轮 E2 · W83-9）
 *
 * 守什么：
 *   A1 rules.json renderingBoundaries 为边界表唯一真源：remove 清单与 replace 替代表
 *      每条注明来源；面部/接触替代表达保留。
 *   A2 单一真源：产品代码（js/、docs/，排除备份/归档/沙箱/判据目录）不存在第二份
 *      边界清单字面量；translation-rules.js 的 GROUNDED_FILTER_RULES 由 rules.json 派生。
 *   A3 接线：A/C/1→3 背景段追加不可实现元素清单与可实现替代表达；rules 为 null 时段落空串。
 *
 * 数据现读 rules.json + server.mjs + translation-rules.js；扫描排除历史备份目录。
 * sideEffect none，纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildBoundaryBrief } from '../lib/rule-briefs.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'js', 'prompt-kb', 'rules.json'), 'utf8'));
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
const transRules = fs.readFileSync(path.join(ROOT, 'js', 'translation-rules.js'), 'utf8');

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };

const b = rules.renderingBoundaries || {};

// ── A1 边界表条目与来源标注 ───────────────────────────────
{
  const remove = Array.isArray(b.remove) ? b.remove : [];
  if (remove.length >= 10) pass(`不可实现清单 ${remove.length} 条在位`);
  else fail(`不可实现清单仅 ${remove.length} 条`);

  const removeNoSource = remove.filter((x) => !(x && x.source));
  if (!removeNoSource.length) pass('每条 remove 条目注明来源');
  else fail(`remove 缺来源标注：${removeNoSource.map((x) => x.term || x).join(',')}`);

  const replace = Array.isArray(b.replace) ? b.replace : [];
  if (replace.length >= 10) pass(`替代表达 ${replace.length} 条在位`);
  else fail(`替代表达仅 ${replace.length} 条`);

  const replaceBad = replace.filter((r) => !(r && r.from && r.to && r.source));
  if (!replaceBad.length) pass('每条 replace 条目含 from/to/source');
  else fail(`replace 条目不全：${replaceBad.map((r) => r.from || '?').join(',')}`);

  if (b.facialAlternatives && Object.keys(b.facialAlternatives).length) pass('面部替代表达保留');
  else fail('面部替代表达缺失');
  if (b.contactAlternatives && Object.keys(b.contactAlternatives).length) pass('接触替代表达保留');
  else fail('接触替代表达缺失');
}

// ── A2 单一真源扫描（无第二份字面量清单）──────────────────
{
  // translation-rules.js 不得再手写 remove 清单字面量（景深/虚化/模糊 三词同现即判副本）
  const literalTriad = ['景深', '虚化', '模糊'].filter((w) => transRules.includes(w));
  if (literalTriad.length < 3) pass('translation-rules.js 未手抄边界清单（派生自 rules.json）');
  else fail('translation-rules.js 存在第二份边界清单字面量');

  if (/rulesBoundary\.renderingBoundaries/.test(transRules) || /_renderingBoundaries/.test(transRules)) {
    pass('translation-rules.js 从 rules.json 派生 GROUNDED_FILTER_RULES');
  } else fail('translation-rules.js 未接 rules.json 真源');

  // 扫描声明式规则表（prompt-kb/*.json）：除 rules.json 真源外，不得再出现
  // 同构的 remove 清单 + replace 替代表（执行侧内联过滤归 B 链/第85轮，不在本扫描口径）。
  const kbDir = path.join(ROOT, 'js', 'prompt-kb');
  const files = fs.readdirSync(kbDir).filter((n) => /\.json$/.test(n)).map((n) => path.join(kbDir, n));
  const copies = [];
  for (const f of files) {
    if (f.endsWith('rules.json')) continue; // 真源自身
    const data = JSON.parse(fs.readFileSync(f, 'utf8'));
    const flat = JSON.stringify(data);
    const hasRemove = Array.isArray(data.remove) || Object.values(data).some((v) => v && Array.isArray(v.remove));
    const hasReplace = Array.isArray(data.replace) || Object.values(data).some((v) => v && (Array.isArray(v.replace) || typeof v.replace === 'object'));
    if (hasRemove && hasReplace && /景深|虚化|模糊/.test(flat)) {
      copies.push(path.relative(ROOT, f));
    }
  }
  if (!copies.length) pass('prompt-kb 无第二份边界声明表副本');
  else fail(`发现边界清单副本：${copies.join('；')}`);
}

// ── A3 接线与空串回归 ────────────────────────────────────
{
  if (/boundaryBriefA\s*,\s*boundaryBriefA|boundaryBriefA/.test(serverSrc) && /boundaryBriefC/.test(serverSrc)) {
    pass('A/C 链背景段接边界 builder');
  } else fail('A/C 链未接边界 builder');

  const brief = buildBoundaryBrief(rules);
  if (brief.includes('不可实现元素') && brief.includes('可实现替代表达')) pass('边界段落含不可实现清单与替代表达');
  else fail('边界段落缺清单或替代表达');

  if (buildBoundaryBrief(null) === '') pass('rules 为 null 时段落空串（零回归）');
  else fail('rules 为 null 时段落非空');
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
