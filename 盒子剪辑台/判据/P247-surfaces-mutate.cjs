/**
 * P247-surfaces-mutate — B8 变异自检
 *
 * 逐条把 B8 的显示实现改坏，跑 P247-surfaces.cjs，要求 fail > 0。
 * 特别注意 M3：B8 原设计曾让 ✕ 走 removeCopy，实证与 removeCameraNode **完全等价**
 *（两者都是 splice），属于无可观察差异的表面改动，已回退。故 M3 改为「✕ 误删来源动作」
 * —— 这是真正会伤数据的写法，也是 C 段断言存在的理由。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, 'cut-player.html');
const NODE = process.execPath;
const PROBE = path.join(__dirname, 'P247-surfaces.cjs');

const original = fs.readFileSync(HTML, 'utf8');
const BAK = path.join(os.tmpdir(), 'voxel-.mutate-b8-bak.html');
fs.writeFileSync(BAK, original);
const nl = original.includes('\r\n') ? '\r\n' : '\n';
const conv = s => s.replace(/\r?\n/g, nl);

const MUTATIONS = [
  {
    id: 'M1',
    desc: '侧栏装饰不写层号（= 四行仍同形）',
    from: `      const _n = div.querySelector('.name'); if (_n && _n.textContent.indexOf('F') !== 0) _n.textContent = 'F' + (cam.lane ?? 0) + '·副本 ' + _n.textContent;`,
    to: `      const _n = div.querySelector('.name');`,
    expect: 'A2/A3 变红',
  },
  {
    id: 'M2',
    desc: '侧栏不标黄（= 失效不可见）',
    from: `      if (!player.evaluateCopyValidity(cam).ok) { div.style.borderLeft = '3px solid #f59e0b'; } else { div.style.borderLeft = ''; }`,
    to: `      div.style.borderLeft = '';`,
    expect: 'B3 变红',
  },
  {
    id: 'M3',
    desc: '✕ 误删来源动作（= 删副本把源也删了）',
    from: `      player.removeCameraNode(cam.id);   // B8 订正：removeCopy 与 removeCameraNode 对副本完全等价（都是 splice），这里不分支；removeCopy 的真实用途是「换来源时拒绝误删非副本」`,
    to: `      if (cam.copyOf) player.removeNode(cam.copyOf); else player.removeCameraNode(cam.id);`,
    expect: 'C2/C3 变红',
  },
  {
    id: 'M4',
    desc: '镜头链不写层号（= 只修了侧栏一处）',
    from: `      let detail = (cam.copyOf ? ('F' + (cam.lane ?? 0) + '·副本') : '') + (cam.shotType ? ' ' + cam.shotType : '');   // B8 5-3：镜头链层号可见`,
    to: `      let detail = cam.shotType ? ' ' + cam.shotType : '';`,
    expect: 'D2 变红',
  },
  {
    id: 'M5',
    desc: '镜头链不标黄（= 两面不同源）',
    from: `      block.className = 'chain-block cat-camera'; if (cam.copyOf && !player.evaluateCopyValidity(cam).ok) block.style.borderLeft = '3px solid #f59e0b';   // B8 7-2：失效标黄（同 evaluateCopyValidity 单源）`,
    to: `      block.className = 'chain-block cat-camera';`,
    expect: 'E1 变红',
  },
  {
    id: 'M6',
    desc: '标黄写死为「有副本就黄」（= 不判有效性，静态着色）',
    from: `      if (!player.evaluateCopyValidity(cam).ok) { div.style.borderLeft = '3px solid #f59e0b'; } else { div.style.borderLeft = ''; }`,
    to: `      div.style.borderLeft = '3px solid #f59e0b';`,
    expect: 'B1/B4 变红',
  },
  {
    id: 'M7',
    desc: '小地图成员解析退回只读 group（= D-9 复现）',
    from: `    const ids = String(((cam.group != null && cam.group !== '') ? cam.group : (cam.subjects != null ? cam.subjects : ''))).split(',').map(s => s.trim()).filter(Boolean);`,
    to: `    const ids = String(cam.group || '').split(',').map(s => s.trim()).filter(Boolean);`,
    expect: 'S1 变红',
  },
  {
    id: 'M8',
    desc: '小地图画圈半径缺省退回 6（= D-10 复现）',
    from: `    const rPx = Math.max(10, player.convergeRadius(cam) * cellPx);`,
    to: `    const rPx = Math.max(10, (cam.radius || 6) * cellPx);`,
    expect: 'S2 变红',
  },
  {
    id: 'M9',
    desc: '小地图标签退回内联缺省 6（= FA-03 标签失真复现：标 6 画 8）',
    from: `    placeLabel('汇流·半径' + player.convergeRadius(cam) + '格', c.x, c.y - rPx - 6, { color: isPlaying ? '#67e8f9' : '#f0abfc' });`,
    to: `    placeLabel('汇流·半径' + (cam.radius != null ? cam.radius : 6) + '格', c.x, c.y - rPx - 6, { color: isPlaying ? '#67e8f9' : '#f0abfc' });`,
    expect: 'S2b 变红',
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
    firstFailure: out && out.failures && out.failures[0] ? out.failures[0].slice(0, 120) : null,
  });
  fs.writeFileSync(HTML, original);
}

fs.writeFileSync(HTML, original);
const same = fs.readFileSync(HTML, 'utf8') === fs.readFileSync(BAK, 'utf8');
fs.unlinkSync(BAK);

const killed = results.filter(r => r.status === 'KILLED').length;
console.log(JSON.stringify({ total: results.length, killed, restored: same, results }, null, 2));
process.exit(killed === results.length && same ? 0 : 1);
