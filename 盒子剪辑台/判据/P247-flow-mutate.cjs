/**
 * P247-flow-mutate — B8·7-1 变异自检
 *
 * 逐条把「汇流范围带」的实现改坏，跑 P247-flow.cjs，要求 fail > 0。
 *
 * W1 / W2 是一对：两者都算「把时间窗写错」，但错法不同。
 *   保留它们是因为《max(duration||1.5, 3.0)》这个公式很容易被后人「顺手简化」——
 *   W1 去掉 3.0 托底、W2 换成 ||3，两者都必须被判据抓住。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, 'cut-player.html');
const NODE = process.execPath;
const PROBE = path.join(__dirname, 'P247-flow.cjs');

const original = fs.readFileSync(HTML, 'utf8');
const BAK = path.join(os.tmpdir(), 'voxel-.mutate-b8f-bak.html');
fs.writeFileSync(BAK, original);
const nl = original.includes('\r\n') ? '\r\n' : '\n';
const conv = s => s.replace(/\r?\n/g, nl);

const MUTATIONS = [
  {
    id: 'W1',
    desc: '时间窗去掉 3.0 托底（= 与 _nearestConvergeNode 不再同源）',
    from: `    const duration = Math.max((C.duration || 1.5), 3.0);`,
    to: `    const duration = (C.duration || 1.5);`,
    expect: 'P7 变红',
  },
  {
    id: 'W2',
    desc: '时间窗改成 duration || 3（= 顺手简化的另一种错法）',
    from: `    const duration = Math.max((C.duration || 1.5), 3.0);`,
    to: `    const duration = (Number(C.duration) || 3);`,
    expect: 'P7 变红',
  },
  {
    id: 'W3',
    desc: '半径缺省退回 6（= 与 isConvergeAction 的 8 不同源）',
    from: `    const radius = player.convergeRadius(C);`,
    to: `    const radius = (C.radius || 6);`,
    expect: 'P8 变红',
  },
  {
    id: 'W4',
    desc: '只给第一个成员出带（= 漏画其余成员）',
    from: `    for (const id of members) {`,
    to: `    for (const id of members.slice(0, 1)) {`,
    expect: 'P2 变红',
  },
  {
    id: 'W5',
    desc: '忽略成员集、每条轨都画（= 谎报范围，正是"全宽"那个错误口径）',
    from: `    for (const id of members) {
      const lane = tracks.findIndex(t => t.id === id);`,
    to: `    for (const id of tracks.map(t => t.id)) {
      const lane = tracks.findIndex(t => t.id === id);`,
    expect: 'P2 / P4 变红',
  },
  {
    id: 'W6',
    desc: '带宽写死 100（= 画死，不跟时间窗）',
    from: `    const w = b.duration * FLOW_PX_PER_SEC;`,
    to: `    const w = 100;`,
    expect: 'D3 / D7 变红',
  },
  {
    id: 'W7',
    desc: '不带 data-converge（= DOM 无法归因到某条汇流）',
    from: `    rect.setAttribute('data-converge', b.convergeId);`,
    to: `    rect.setAttribute('data-cg', b.convergeId);`,
    expect: 'D1 / D5 变红',
  },
  {
    id: 'W8',
    desc: '绘制不调用纯函数（= 纯函数变死代码，S4 必须抓得住）',
    from: `  const bands = computeConvergeBands(p);`,
    to: `  const bands = [];`,
    expect: 'S4 变红',
  },
  {
    id: 'W9',
    desc: '左缘漏掉 FLOW_LEFT 标签区偏移（= 带整体左移 130px）',
    from: `    const x = FLOW_LEFT + b.start * FLOW_PX_PER_SEC;`,
    to: `    const x = b.start * FLOW_PX_PER_SEC;`,
    expect: 'D2 变红',
  },
  {
    id: 'W10',
    desc: '起点恒 0（= 忽略汇流节点的 time）',
    from: `    const start = Number.isFinite(C.time) ? C.time : 0;`,
    to: `    const start = 0;`,
    expect: 'P5 / D2 变红',
  },
  {
    id: 'W11',
    desc: '绘制函数改名（= 复现「调用点找不到函数」的 ReferenceError）',
    from: `function drawConvergeBands(svg, p, laneGeom) {`,
    to: `function drawConvergeBandsX(svg, p, laneGeom) {`,
    expect: 'D1 / D9 变红',
  },
];

const results = [];
const only = process.env.MUT_ONLY ? process.env.MUT_ONLY.split(',').map(s => s.trim()) : null;
for (const m of MUTATIONS) {
  if (only && only.indexOf(m.id) < 0) continue;
  const from = conv(m.from), to = conv(m.to);
  const hit = original.split(from).length - 1;
  if (hit !== 1) { results.push({ id: m.id, desc: m.desc, status: 'NO_MATCH', hit }); continue; }
  fs.writeFileSync(HTML, original.replace(from, to));
  const r = spawnSync(NODE, [PROBE], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  let out = null;
  try { out = JSON.parse((r.stdout || '').trim()); } catch (e) {
    const i = (r.stdout || '').indexOf('{');
    try { out = JSON.parse((r.stdout || '').slice(i)); } catch (e2) { out = null; }
  }
  results.push({
    id: m.id, desc: m.desc, expect: m.expect,
    status: (out && out.fail > 0) ? 'KILLED' : 'SURVIVED',
    fail: out ? out.fail : null,
    firstFailure: out && out.failures && out.failures[0] ? out.failures[0].slice(0, 130) : null,
  });
  fs.writeFileSync(HTML, original);
}

fs.writeFileSync(HTML, original);
const same = fs.readFileSync(HTML, 'utf8') === fs.readFileSync(BAK, 'utf8');
fs.unlinkSync(BAK);

const killed = results.filter(r => r.status === 'KILLED').length;
console.log(JSON.stringify({ total: results.length, killed, restored: same, results }, null, 2));
process.exit(killed === results.length && same ? 0 : 1);
