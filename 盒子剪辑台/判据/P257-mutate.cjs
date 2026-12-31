/**
 * P257 变异自检（每条至少一个变异 ⇒ 对应断言必须红 ⇒ 还原后逐字节一致）
 *
 * 用法：node 判据/P257-mutate.cjs
 *   1. 记录 cut-player.html 的 md5 基线
 *   2. 逐个变异：改文件 → 跑 P257 判据 → 断言「预期断言变红」→ 从 .pre 还原 → 校验 md5
 *   3. 全部跑完再跑一次干净的 P257，把最终 .out 留在「未变异」状态
 *
 * 每个变异都回退到**原实现的语义**（不是随便改坏一行）：
 *   M-B4w  宽度回固定 96            → B4-1（宽度=实测文本+留白）必须红
 *   M-B4r  重叠不分层（只留一行）   → B4-6/B4-7（逐卡命中 / 矩形不相交）必须红
 *   M-B5   宽度回 total 口径        → B5-1/B5-2/B5-3 必须红
 *   M-B6d  双击绑回 <path> + 单击重绘 → B6-1（元素存活）/B6-3（双击删除）必须红
 *   M-B6p  selectNode 不收起依赖面板 → B6-5 必须红
 *   M-B7   空白判据回 tagName       → B7-5（真实点空白取消选中）必须红
 */
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, 'cut-player.html');
// 变异还原的基准 = 本轮**修完**的版本（不是 .pre：.pre 是改动前的原文件，见 归档/备份-2026-10-21-UI2B/）
const BASE = path.join(__dirname, '.P257-base.html');
const PROBE = path.join(__dirname, 'P257-flow-geometry-hit.cjs');
const md5 = (f) => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');

const MUT = [
  {
    id: 'M-B4w', desc: '卡片宽度回固定 96（等于把 B4 回退成原实现）', expect: ['B4-1'],
    edits: [[
      "      const w = flowCardWidthOf(texts, isCam);   // 宽度唯一出口（改「宽度从哪来」只改这一处）",
      "      const w = 96;   // 变异：宽度回固定值",
    ]],
  },
  {
    id: 'M-B4r', desc: '重叠的卡不分层（所有卡都在第 0 行）', expect: ['B4-6', 'B4-7'],
    edits: [[
      "      while (r < rowRight.length && rowRight[r] > left) r++;   // 与第 r 行最后一张卡仍重叠 ⇒ 往下找",
      "      /* 变异：不再按重叠换行 */",
    ]],
  },
  {
    id: 'M-B5', desc: 'svg 宽度回 total 口径（尾帧 5s ⇒ 200s 节点画到画布外）', expect: ['B5-1', 'B5-2', 'B5-3'],
    edits: [[
      "  const width = Math.max(contentRight + FLOW_RIGHT_PAD, canvas.clientWidth);",
      "  const width = Math.max(FLOW_LEFT + total * FLOW_PX_PER_SEC + FLOW_RIGHT_PAD, canvas.clientWidth);   // 变异：只算 total",
    ]],
  },
  {
    id: 'M-B6d', desc: 'dblclick 绑回 <path> + 单击重绘（原实现的两条机理一起回退）',
    expect: ['B6-1', 'B6-3'],
    edits: [
      ["  applyDependencyHighlight();\n}\n\n/** 依赖边选中高亮",
       "  renderFlowGraph();   // 变异：单击重绘\n}\n\n/** 依赖边选中高亮"],
      ["    svg.appendChild(path);\n    // 【B6·可达性】",
       "    svg.appendChild(path);\n    path.addEventListener('dblclick', () => { player.removeDependency(dep.id); hideDependencyEditor(); refreshAll(); });   // 变异：绑在 path 上\n    // 【B6·可达性】"],
      ["document.getElementById('flowCanvas').addEventListener('dblclick', (e) => {",
       "document.getElementById('flowCanvas-mutated').addEventListener('dblclick', (e) => {   // 变异：委托监听不挂"],
    ],
  },
  {
    id: 'M-B6p', desc: 'selectNode 不收起依赖面板（面板残留）', expect: ['B6-5'],
    edits: [[
      "  // 【B6】切换选中必须收起依赖参数面板：旧实现只换 selectedNodeId，\n  //   selectedDepId 还指着上一条依赖、面板仍 display:flex ⇒ 点「应用」会改到那条已经不在选中态的依赖。\n  hideDependencyEditor();",
      "  // 变异：不收起依赖面板",
    ]],
  },
  {
    id: 'M-B7', desc: '空白判据回 tagName===\'svg\'（泳道 rect 全宽覆盖 ⇒ 实质不可达）', expect: ['B7-5'],
    edits: [[
      "  const hit = flowHitAt(e.clientX, e.clientY);\n  if (hit.depId) { selectDependency(hit.depId); return; }   // 点在依赖边上：选中并开面板\n  if (hit.nodeId) return;                                    // 点在节点上：由 <g> 自己的 mousedown 选中",
      "  if (!(e.target === e.currentTarget || e.target.tagName === 'svg')) return;   // 变异：旧判据\n  const hit = flowHitAt(e.clientX, e.clientY);\n  if (hit.depId) { selectDependency(hit.depId); return; }\n  if (hit.nodeId) return;",
    ]],
  },
];

const runProbe = () => {
  const r = spawnSync(process.execPath, [PROBE], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const out = (r.stdout || '') + (r.stderr || '');
  const m = out.match(/通过 (\d+) \/ 失败 (\d+)/);
  const failLines = out.split('\n').filter(l => l.startsWith('FAIL'));
  return { pass: m ? +m[1] : -1, fail: m ? +m[2] : -1, failLines };
};

fs.copyFileSync(HTML, BASE);   // 先把「本轮修完的版本」冻结成变异基准
const baseMd5 = md5(BASE);
console.log('基线 md5 = ' + baseMd5);
const src0 = fs.readFileSync(HTML, 'utf8');
const report = [];
let bad = 0;

for (const m of MUT) {
  let src = src0;
  for (const [a, b] of m.edits) {
    if (!src.includes(a)) { console.log(`!! ${m.id} 变异锚点未命中：${a.slice(0, 40)}`); bad++; src = null; break; }
    src = src.replace(a, b);
  }
  if (src == null) continue;
  fs.writeFileSync(HTML, src);
  console.log(`\n=== ${m.id} ${m.desc} ===`);
  const r = runProbe();
  const hit = m.expect.filter(k => r.failLines.some(l => l.includes(k)));
  const killed = m.expect.every(k => r.failLines.some(l => l.includes(k)));
  console.log(`  变异态：通过 ${r.pass} / 失败 ${r.fail}；预期红项命中 ${hit.join(',') || '(无)'}`);
  if (!killed) { console.log('  x 变异没被抓住（预期红项：' + m.expect.join(',') + '）'); bad++; }
  else console.log('  ✓ 变异被抓住');
  // 还原（从冻结基准拷回 ⇒ 逐字节一致）
  fs.copyFileSync(BASE, HTML);
  const ok = md5(HTML) === baseMd5;
  console.log('  还原 md5 ' + (ok ? '一致 ✓' : '不一致 x'));
  if (!ok) bad++;
  report.push({ id: m.id, desc: m.desc, expected: m.expect, hit, killed, pass: r.pass, fail: r.fail, restoreMd5Ok: ok });
  if (!ok) break;
}

// 还原后跑一次干净判据，保证 .out 是「未变异」状态
console.log('\n=== 还原后干净跑一次 P257（留最终 .out）===');
const clean = runProbe();
console.log(`  通过 ${clean.pass} / 失败 ${clean.fail}`);

const outFile = path.join(__dirname, 'P257-mutate.out');
fs.writeFileSync(outFile, JSON.stringify({ baseMd5, bad, report, clean }, null, 2) + '\n');
console.log('\n' + (bad === 0 && clean.fail === 0 ? '全部变异被抓住，且还原逐字节一致' : `有问题：bad=${bad} cleanFail=${clean.fail}`));
process.exit(bad === 0 && clean.fail === 0 ? 0 : 1);
