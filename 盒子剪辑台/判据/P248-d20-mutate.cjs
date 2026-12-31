/**
 * P248-d20-mutate — 变异自检（D-20 三条写路径）
 * 改动落在两个文件：js/cam-param-guard.js（表 D / 摘键函数）与 js/cut-player.js（三处调用）。
 * 每条变异单独应用→跑判据→立刻还原；最后校验两个文件 md5 逐字节一致。
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const NODE = process.execPath;
const CRIT = path.join(__dirname, 'P248-d20.cjs');
const FILES = {
  guard: path.join(ROOT, 'js', 'cam-param-guard.js'),
  player: path.join(ROOT, 'js', 'cut-player.js'),
};
const md5 = b => crypto.createHash('md5').update(b).digest('hex');
const ORIG = {}; const MD5 = {};
for (const [k, p] of Object.entries(FILES)) { ORIG[k] = fs.readFileSync(p); MD5[k] = md5(ORIG[k]); }
const TEXT = { guard: ORIG.guard.toString('utf8'), player: ORIG.player.toString('utf8') };

const MUTS = [
  {
    id: 'N1', file: 'player', desc: 'setCameraParam 不传节点（类型级判定恒不触发）⇒ 回到「写了无效但报成功」',
    from: 'const verdict = checkCamParamForNode(key, act);',
    to: 'const verdict = checkCamParamForNode(key);',
    expect: ['R1', 'R2'],
  },
  {
    id: 'N2', file: 'guard', desc: '类型判定写错（rig→rigx）⇒ 表 D 永不命中',
    from: "if (!base.ok || !node || node.type !== 'rig') return base;",
    to: "if (!base.ok || !node || node.type !== 'rigx') return base;",
    expect: ['R1'],
  },
  {
    id: 'N3', file: 'player', desc: 'addCameraNode 不摘键 ⇒ schema 入口成为绕过表 D 的后门',
    from: 'stripRigDeadKeys(node);   // 【第248轮·D-20】运镜节点的自由机位标量是死字段',
    to: 'void 0;   // 【第248轮·D-20】运镜节点的自由机位标量是死字段',
    expect: ['I1'],
  },
  {
    id: 'N4', file: 'player', desc: '宏导入不摘键 ⇒ 导入成为第三条后门',
    from: 'stripRigDeadKeys(node);   // 【第248轮·D-20】宏导入是第三条写路径',
    to: 'void 0;   // 【第248轮·D-20】宏导入是第三条写路径',
    expect: ['I2'],
  },
  {
    id: 'N5', file: 'guard', desc: '摘键函数不再按类型门控 ⇒ 误伤所有节点的合法字段',
    from: "if (!node || node.type !== 'rig') return node;",
    to: 'if (!node) return node;',
    expect: ['R6'],
  },
  {
    // ★ N6 专测 T3（锚点保护）：把母本签名改回上一轮那种「就地加参数」的手滑写法。
    //   上一轮正是这一手让 c161 的 F04c 锚点失效、守卫 3 红变 4 红；
    //   如果 T3a/T3b 杀不掉它，就说明「防手滑」这条断言是装饰。
    id: 'N6', file: 'guard', desc: '就地改签名（key → key, node）⇒ 顶飞 c161 V5 的 F04c 锚点（第 144 行）',
    from: 'export function checkCamParamKey(key) {',
    to: 'export function checkCamParamKey(key, node) {',
    expect: ['T3a', 'T3b'],
  },
  {
    // ★ N7 专测 T5（分层不吞）：键级一放行就直接返回 ⇒ 类型级判定形同虚设。
    id: 'N7', file: 'guard', desc: '分层被吞（base.ok 提前放行）⇒ 类型级判定形同虚设',
    from: '  const base = checkCamParamKey(key);',
    to: '  const base = checkCamParamKey(key);\n  if (base.ok) return base;',
    expect: ['T5', 'R1', 'R2'],
  },
];

const out = { md5Before: MD5, results: [], restored: null, md5After: null };

try {
  for (const m of MUTS) {
    const txt = TEXT[m.file];
    if (txt.indexOf(m.from) < 0) { out.results.push({ id: m.id, status: 'PATTERN-MISS' }); continue; }
    fs.writeFileSync(FILES[m.file], txt.split(m.from).join(m.to), 'utf8');
    process.stderr.write('[MUT] ' + m.id + ' applied on ' + m.file + '\n');
    const r = spawnSync(NODE, [CRIT], { cwd: ROOT, encoding: 'utf8', timeout: 240000 });
    let j = null;
    try { j = JSON.parse(r.stdout); } catch (e) { j = null; }
    fs.writeFileSync(FILES[m.file], ORIG[m.file]);
    if (!j) { out.results.push({ id: m.id, status: 'NO-JSON', stdout: (r.stdout || '').slice(0, 300) }); continue; }
    const fails = (j.failures || []).join('\n');
    const hit = m.expect.filter(t => fails.includes(t));
    out.results.push({
      id: m.id, desc: m.desc,
      status: (j.fail > 0 && hit.length === m.expect.length) ? 'KILLED' : (j.fail > 0 ? 'KILLED-WRONG-ASSERT' : 'SURVIVED'),
      pass: j.pass, fail: j.fail, expect: m.expect, hit,
      failures: (j.failures || []).slice(0, 4),
    });
  }
} finally {
  for (const [k, p] of Object.entries(FILES)) fs.writeFileSync(p, ORIG[k]);
  out.md5After = { guard: md5(fs.readFileSync(FILES.guard)), player: md5(fs.readFileSync(FILES.player)) };
  out.restored = out.md5After.guard === MD5.guard && out.md5After.player === MD5.player;
  out.lines = { guard: ORIG.guard.toString('utf8').split('\n').length - 1, player: ORIG.player.toString('utf8').split('\n').length - 1 };
}

const killed = out.results.filter(r => r.status === 'KILLED').length;
out.summary = { total: MUTS.length, killed, bad: out.results.filter(r => r.status !== 'KILLED').map(r => r.id) };
console.log(JSON.stringify(out, null, 2));
process.exit(out.restored && killed === MUTS.length ? 0 : 1);
