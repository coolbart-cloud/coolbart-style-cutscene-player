/**
 * P248-minimap-click-mutate — 变异自检（2-1 点击选中）
 * 逐条改坏 cut-player.html，要求命中**预期断言**，最后逐字节还原。
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'cut-player.html');
const NODE = process.execPath;
const CRIT = path.join(__dirname, 'P248-minimap-click.cjs');

const original = fs.readFileSync(FILE);
const md5 = b => crypto.createHash('md5').update(b).digest('hex');
const md5Orig = md5(original);
const text = original.toString('utf8');
const E = '\n';

const MUTS = [
  {
    id: 'K1', desc: '前置判定用错坐标（mx0+120）⇒ 判定与点击不同源，机位点仍被平移分支吞掉',
    from: 'const markHit0 = editMode ? hitTestCopyMark(mapData, mx0, my0) : null;',
    to: 'const markHit0 = editMode ? hitTestCopyMark(mapData, mx0 + 120, my0 + 120) : null;',
    expect: ['S1', 'C1'],
  },
  {
    id: 'K2', desc: '进入条件回退成两样（markHit0 算了但没用）',
    from: 'if (!hit0 && !faceHit0 && !markHit0) {',
    to: 'if (!hit0 && !faceHit0) {',
    expect: ['S2', 'C1'],
  },
  {
    id: 'K3', desc: 'markHit0 恒 null（等价于没加）⇒ 只证明这条判定是承重的',
    from: 'const markHit0 = editMode ? hitTestCopyMark(mapData, mx0, my0) : null;',
    to: 'const markHit0 = null;',
    expect: ['C1'],
  },
  {
    id: 'K4', desc: '绘制坐标记错（cx/cy 恒 0）⇒ 点击落到左上角，命中不到',
    from: 'mk.cx = c.x; mk.cy = c.y;',
    to: 'mk.cx = 0; mk.cy = 0;',
    expect: ['C1'],
  },
  {
    id: 'K5', desc: '点击分支不调 selectNode（表面实现：画了、也命中了，就是不选中）',
    from: 'window._selectNode(cm.nodeId,',
    to: 'void (cm.nodeId,',
    expect: ['S5', 'C1'],
  },
  {
    id: 'K6', desc: '负控制变异：永不进入平移（if (false)）⇒ 空白处不再平移',
    from: 'if (!hit0 && !faceHit0 && !markHit0) {',
    to: 'if (false) {',
    expect: ['C3'],
  },
];

const out = { md5Before: md5Orig, results: [], restored: null, md5After: null };

try {
  for (const m of MUTS) {
    if (text.indexOf(m.from) < 0) {
      out.results.push({ id: m.id, desc: m.desc, status: 'PATTERN-MISS' });
      continue;
    }
    fs.writeFileSync(FILE, text.split(m.from).join(m.to), 'utf8');
    process.stderr.write('[MUT] ' + m.id + ' applied\n');
    const r = spawnSync(NODE, [CRIT], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
    let j = null;
    try { j = JSON.parse(r.stdout); } catch (e) { j = null; }
    fs.writeFileSync(FILE, original);
    if (!j) {
      out.results.push({ id: m.id, status: 'NO-JSON', stdout: (r.stdout || '').slice(0, 300) });
      continue;
    }
    const fails = (j.failures || []).join('\n');
    const hit = m.expect.filter(t => fails.includes(t));
    out.results.push({
      id: m.id, desc: m.desc,
      status: (j.fail > 0 && hit.length === m.expect.length) ? 'KILLED' : (j.fail > 0 ? 'KILLED-WRONG-ASSERT' : 'SURVIVED'),
      pass: j.pass, fail: j.fail, expect: m.expect, hit,
      failures: (j.failures || []).slice(0, 5),
    });
  }
} finally {
  fs.writeFileSync(FILE, original);
  out.md5After = md5(fs.readFileSync(FILE));
  out.restored = out.md5After === md5Orig;
  out.lines = original.toString('utf8').split('\n').length - 1;
}

const killed = out.results.filter(r => r.status === 'KILLED').length;
out.summary = { total: MUTS.length, killed, bad: out.results.filter(r => r.status !== 'KILLED').map(r => r.id) };
console.log(JSON.stringify(out, null, 2));
process.exit(out.restored && killed === MUTS.length ? 0 : 1);
