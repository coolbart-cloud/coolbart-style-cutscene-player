/**
 * 【第127轮】P-decl-chip-hierarchy —— 声明卡成员分级与点击跳转守卫
 * D-127-1：三人声明卡的成员块分级（前两=主人物紫底，第3+块=收纳者灰底虚线置尾）
 *          + 成员块点击跳转来源动作卡（flowSubblockJump）+ 可点击域收窄
 *          （仅声明卡 group/converge 与机位副本卡；自由镜头卡保持整卡选中语义，G9 契约）。
 * 判别方式：rule 8 符号+结构判别（真函数体抽取），不判行号。
 */
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('  ok  ' + label); } else { fail++; console.log('  x   ' + label); } };

// 花括号配对抽取真函数体（跳过字符串/模板串内的花括号）
function extractFn(src, startIdx) {
  let i = src.indexOf('{', startIdx), depth = 0, inS = null;
  for (; i < src.length; i++) {
    const c = src[i], p = src[i - 1];
    if (inS) { if (c === inS && p !== '\\') inS = null; continue; }
    if (c === "'" || c === '"' || c === '`') { inS = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(src.indexOf('{', startIdx), i + 1); }
  }
  return null;
}

const html = readFileSync(join(ROOT, 'cut-player.html'), 'utf8');

// ── A 组：flowCameraTexts 子块分级数据 ──
{
  const i = html.indexOf('function flowCameraTexts(node) {');
  ok(i > 0, 'A1 flowCameraTexts 在位');
  const body = extractFn(html, i);
  ok(body && body.includes("const isDecl = !node.copyOf && (node.type === 'group' || node.type === 'converge')"),
    'A2 isDecl 只认声明卡（group/converge）——自由镜头不挂跳转（G9 契约）');
  ok(body && body.includes('srcId: n.id, trackId: tr ? tr.id : null'),
    'A3 子块携带 srcId/trackId（跳转目标）');
  ok(body && body.includes('extra: isDecl && i >= 2'),
    'A4 第 3+ 块标 extra（收纳者）——M 顺序=声明顺序，天然置尾');
  ok(body && body.includes('clickable: isDecl || !!node.copyOf'),
    'A5 可点击域 = 声明卡 ∪ 机位副本卡');
}

// ── B 组：flowSubblockJump 单源 ──
{
  const i = html.indexOf('function flowSubblockJump(srcId, trackId) {');
  ok(i > 0, 'B1 flowSubblockJump 单源定义在位');
  const body = extractFn(html, i);
  ok(body && body.includes('selectNode(srcId') && body.includes("querySelector('g[data-node-id=\"' + srcId + '\"]") && body.includes('scrollTop'),
    'B2 跳转 = selectNode 选中 + 重绘后现查新 g 滚进视野');
  const calls = (html.match(/flowSubblockJump\(/g) || []).length;
  ok(calls >= 3, 'B3 两处消费方共用（定义+机位卡子块+声明卡成员块），调用数=' + calls);
}

// ── C 组：renderFourLayerCard 子块点击门 ──
{
  const i = html.indexOf('function renderFourLayerCard(');
  ok(i > 0, 'C1 renderFourLayerCard 在位');
  const seg = html.slice(i, i + 9000);
  ok(seg.includes("if (form === 'cam' && sb.srcId && sb.clickable) {"),
    'C2 点击门三键齐（cam + srcId + clickable）——自由镜头卡 clickable=false 不挂');
  ok(seg.includes('ev.stopPropagation()') && seg.includes('ev.preventDefault()'),
    'C3 子块 mousedown stopPropagation（防 g 选中重建吞事件的 R17 陷阱）');
  ok(seg.includes('extraCss') && seg.includes('1px dashed'),
    'C4 收纳者异色（虚线描边+降不透明度）');
}

// ── D 组：renderInstructionCard 声明卡成员块 ──
{
  const i = html.indexOf('function renderInstructionCard(');
  ok(i > 0, 'D1 renderInstructionCard 在位');
  const body = extractFn(html, i);
  ok(body && body.includes("r.setAttribute('fill', '#334155')") && body.includes("r.setAttribute('stroke-dasharray', '3,2')"),
    'D2 声明卡收纳者块灰底 #334155 + 虚线 3,2');
  ok(body && body.includes("r.setAttribute('fill', '#3b2f63')"),
    'D3 主人物块维持紫底 #3b2f63');
  ok(body && body.includes('flowSubblockJump(sb.srcId, sb.trackId)') && body.includes('ev.stopPropagation()'),
    'D4 成员块 mousedown stopPropagation + 跳转（与机位卡同一出口）');
  ok(body && body.includes('收纳成员（非主人物）'),
    'D5 收纳者 title 提示在位');
}

// ── E 组：契约 31 同步 ──
{
  let c = '';
  try { c = readFileSync(join(ROOT, '../封装相关事项/31-工作项-卡片形态与画面.md'), 'utf8'); } catch {}
  ok(c.includes('声明卡成员分级与点击追溯（第 127 轮）') && c.includes('flowSubblockJump') === false && c.includes('永远排在主人物之后'),
    'E1 契约 31 §2.3 载明分级与置尾裁决（第127轮段）');
  ok(c.includes('机位副本卡走画面口径（≤2 块）无收纳者形态，其子块同样可点击追溯'),
    'E2 契约载明副本卡可点击、无收纳者形态');
}

console.log(`\n合计 ${pass + fail}：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
