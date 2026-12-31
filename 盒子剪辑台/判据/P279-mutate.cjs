/**
 * P279-mutate — 时间轴两面补齐的变异自检（第280轮）
 *
 * 逐条把实现改坏，跑 P279-timeline-surfaces.cjs，要求 fail > 0。
 *
 * 四条变异对应四个不同的失效方式，缺一条就有一类「改坏了但判据仍绿」：
 *   M1 只留 class 名不真加（= 界面根本没高亮）
 *   M2 失效态不挂类（= 颜色不出现）
 *   M3 只变色不说原因（= 用户知道坏了但不知道为什么）
 *   M4 seek 不清身份（= 回退第280轮修掉的「无镜头区间残留上一层」缺陷）
 * M1~M3 在 cut-player.html，M4 在 js/cut-player.js —— 两个文件都必须逐字节还原。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const NODE = process.execPath;
const PROBE = path.join(__dirname, 'P279-timeline-surfaces.cjs');

const TARGETS = {
  html: path.join(ROOT, 'cut-player.html'),
  player: path.join(ROOT, 'js/cut-player.js'),
};
const ORIG = {}, ORIG_MD5 = {};
for (const k of Object.keys(TARGETS)) {
  ORIG[k] = fs.readFileSync(TARGETS[k], 'utf8');
  ORIG_MD5[k] = require('crypto').createHash('md5').update(ORIG[k]).digest('hex');
}
const nlOf = s => (s.includes('\r\n') ? '\r\n' : '\n');
const conv = (s, nl) => s.replace(/\r?\n/g, nl);

const MUTATIONS = [
  {
    id: 'M1', file: 'html', desc: '播放头只留 API 不真高亮（active-lane 永不置位 = 界面看不出当前层）',
    from: `row.classList.toggle('active-lane', laneNow !== null && row.dataset.lane === laneNow);`,
    to: `    row.classList.toggle('active-lane', false);`,
    expect: 'A2 / A4 变红（身份对了但界面没消费）',
  },
  {
    id: 'M2', file: 'html', desc: '时间轴失效态不挂 tl-invalid（= 与修复前同形，颜色不出现）',
    from: `(camCvTl.ok ? '' : ' tl-invalid')`,
    to: `''`,
    expect: 'B2 变红',
  },
  {
    id: 'M3', file: 'html', desc: '失效只变色、title 不写原因（= 用户知道坏了但不知道为什么）',
    from: `(camCvTl.ok ? '' : ' · 失效：' + copyInvalidText(camCvTl.reason))`,
    to: `''`,
    expect: 'B3 变红',
  },
  {
    id: 'M4', file: 'player', desc: 'seek 不清 activeCamIdentity（= 回退到「无镜头区间残留上一层」）',
    from: `    this.activeCamIdentity = null;\n    this.subtitleSystem.hide();`,
    to: `    this.subtitleSystem.hide();`,
    expect: 'A5 / A6 变红（身份残留到没有镜头的区间）',
  },
];

const results = [];
const only = process.env.MUT_ONLY ? process.env.MUT_ONLY.split(',').map(s => s.trim()) : null;

for (const m of MUTATIONS) {
  if (only && only.indexOf(m.id) < 0) continue;
  const src = ORIG[m.file];
  const nl = nlOf(src);
  const from = conv(m.from, nl), to = conv(m.to, nl);
  const hit = src.split(from).length - 1;
  if (hit !== 1) { results.push({ id: m.id, desc: m.desc, status: 'NO_MATCH', hit }); continue; }
  fs.writeFileSync(TARGETS[m.file], src.replace(from, to));
  const r = spawnSync(NODE, [PROBE], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  let out = null;
  const txt = (r.stdout || '') + '\n' + (r.stderr || '');
  const i = txt.indexOf('{\n  "pass"');
  try { out = JSON.parse(txt.slice(i < 0 ? txt.indexOf('{') : i)); } catch (e) { out = null; }
  results.push({
    id: m.id, desc: m.desc, expect: m.expect, file: m.file,
    status: (out && out.fail > 0) ? 'KILLED' : 'SURVIVED',
    fail: out ? out.fail : null,
    hitChecks: out && out.failures ? out.failures.map(f => f.split(' ')[0]) : null,
    firstFailure: out && out.failures && out.failures[0] ? out.failures[0].slice(0, 130) : null,
  });
  fs.writeFileSync(TARGETS[m.file], ORIG[m.file]);
}

// 逐字节还原校验
const restoredOk = Object.keys(TARGETS).every(k =>
  require('crypto').createHash('md5').update(fs.readFileSync(TARGETS[k], 'utf8')).digest('hex') === ORIG_MD5[k]);

const killed = results.filter(r => r.status === 'KILLED').length;
const bad = results.filter(r => r.status !== 'KILLED').length;
console.log(JSON.stringify({
  total: results.length, killed, bad, restored: restoredOk,
  md5: ORIG_MD5, results,
}, null, 2));
process.exit(bad === 0 ? 0 : 1);
