/**
 * P247-revoke-mutate — B7 变异自检（C-33 同款）
 *
 * 逐条把 B7 的实现改坏一处，跑 P247-revoke.cjs，要求 fail > 0；
 * 跑完逐字节还原并 cmp 校验。变异只改实现，不改断言。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const ROOT = path.resolve(__dirname, '..');
const FILES = {
  js: path.join(ROOT, 'js', 'cut-player.js'),
  cin: path.join(ROOT, 'js', 'cinematic.js'),
  mac: path.join(ROOT, 'js', 'macro-system.js'),
};
const NODE = process.execPath;
const PROBE = path.join(__dirname, 'P247-revoke.cjs');

const original = {};
for (const k of Object.keys(FILES)) original[k] = fs.readFileSync(FILES[k], 'utf8');
const BAK = path.join(os.tmpdir(), 'voxel-.mutate-b7-bak');
fs.mkdirSync(BAK, { recursive: true });
for (const k of Object.keys(FILES)) fs.writeFileSync(path.join(BAK, path.basename(FILES[k])), original[k]);

const MUTATIONS = [
  {
    id: 'M1', file: 'mac',
    desc: '1-1 事件不带 copyOf',
    from: `            copyOf: cam.copyOf || null,\n`,
    to: ``,
    expect: 'A2 变红',
  },
  {
    id: 'M2', file: 'mac',
    desc: '1-1 事件不带 lane',
    from: `            lane: (cam.lane === undefined || cam.lane === null) ? null : cam.lane,\n`,
    to: ``,
    expect: 'A3 变红',
  },
  {
    id: 'M3', file: 'mac',
    desc: '普通 cut 缺键而非显式 null（= seek 会残留上一刀身份）',
    from: `            copyOf: cam.copyOf || null,`,
    to: `            ...(cam.copyOf ? { copyOf: cam.copyOf } : {}),`,
    expect: 'A4 变红',
  },
  {
    id: 'M4', file: 'cin',
    desc: '执行层不写身份（= 界面永远读不到层号）',
    from: `        if (this.ctx) {\n          this.ctx.activeCamIdentity = action.copyOf\n            ? { copyOf: action.copyOf, lane: action.lane ?? 0 } : null;\n        }\n`,
    to: ``,
    expect: 'B1/B2 变红',
  },
  {
    id: 'M5', file: 'cin',
    desc: '去掉运行时二次校验（= 播放中删源仍抢画面）',
    from: `        if (action.copyOf && this.ctx && typeof this.ctx.evaluateCopyValidity === 'function'\n            && !this.ctx.evaluateCopyValidity({ copyOf: action.copyOf }).ok) break;\n`,
    to: ``,
    expect: 'D4 变红',
  },
  {
    id: 'M6', file: 'js',
    desc: '播放宏不过滤失效副本（= 停播未实现）',
    from: `    macro.camera = macro.camera.filter(c => !c.copyOf || this.evaluateCopyValidity(c).ok);`,
    to: `    macro.camera = macro.camera;`,
    expect: 'C3 变红',
  },
  {
    id: 'M7', file: 'js',
    desc: 'getActiveCamIdentity 恒返 null（= getter 是空壳）',
    from: `    return this.activeCamIdentity || null;`,
    to: `    return null;`,
    expect: 'B1 变红',
  },
  {
    id: 'M8', file: 'js',
    desc: '导入孤儿不告警（= X-2 未实现）',
    from: `        if (!this.findNode(mappedCopyOf)) {\n          console.warn(\`[CutPlayer] 导入告警：镜头副本 copyOf=\${mappedCopyOf} 指向不存在的动作，已按孤儿保留（播放自动跳过，编辑态标黄）\`);\n        }\n`,
    to: ``,
    expect: 'E3 变红',
  },
  {
    id: 'M9', file: 'cin',
    desc: '先写身份后校验（= 界面显示一个没执行的层号）',
    from: `        if (action.copyOf && this.ctx && typeof this.ctx.evaluateCopyValidity === 'function'\n            && !this.ctx.evaluateCopyValidity({ copyOf: action.copyOf }).ok) break;\n        // 1-1：把身份写进执行上下文（ctx 即 CutPlayer 实例，见 js/cut-player.js:379）。\n        //   普通 cut 显式清 null —— 否则 seek 回放会残留上一刀的身份。\n        if (this.ctx) {\n          this.ctx.activeCamIdentity = action.copyOf\n            ? { copyOf: action.copyOf, lane: action.lane ?? 0 } : null;\n        }`,
    to: `        if (this.ctx) {\n          this.ctx.activeCamIdentity = action.copyOf\n            ? { copyOf: action.copyOf, lane: action.lane ?? 0 } : null;\n        }\n        if (action.copyOf && this.ctx && typeof this.ctx.evaluateCopyValidity === 'function'\n            && !this.ctx.evaluateCopyValidity({ copyOf: action.copyOf }).ok) break;`,
    expect: 'D4 变红（顺序错会让失效副本仍留下身份）',
  },
];

const results = [];
const only = process.env.MUT_ONLY ? process.env.MUT_ONLY.split(',').map(s => s.trim()) : null;
// 行尾必须按文件实际风格换算：cinematic.js / macro-system.js 是 CRLF，cut-player.html / cut-player.js 是 LF。
// 不换算的后果本轮已实测：多行 from 串 hit=0（NO_MATCH），变异"看起来跳过"而不是"杀不死"。
const nlOf = k => (original[k].includes('\r\n') ? '\r\n' : '\n');
const conv = (s, k) => s.replace(/\r?\n/g, nlOf(k));
for (const m of MUTATIONS) {
  if (only && only.indexOf(m.id) < 0) continue;
  const from = conv(m.from, m.file);
  const to = conv(m.to, m.file);
  const hit = original[m.file].split(from).length - 1;
  if (hit !== 1) { results.push({ id: m.id, desc: m.desc, status: 'NO_MATCH', hit }); continue; }
  fs.writeFileSync(FILES[m.file], original[m.file].replace(from, to));
  const r = spawnSync(NODE, [PROBE], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  let out = null;
  try { out = JSON.parse((r.stdout || '').trim()); } catch (e) {
    const i = (r.stdout || '').indexOf('{');
    try { out = JSON.parse((r.stdout || '').slice(i)); } catch (e2) { out = null; }
  }
  const killed = out ? out.fail > 0 : false;
  results.push({
    id: m.id, desc: m.desc, expect: m.expect,
    status: killed ? 'KILLED' : 'SURVIVED',
    fail: out ? out.fail : null,
    firstFailure: out && out.failures && out.failures[0] ? out.failures[0].slice(0, 130) : null,
  });
  fs.writeFileSync(FILES[m.file], original[m.file]);
}

for (const k of Object.keys(FILES)) fs.writeFileSync(FILES[k], original[k]);
let restored = true;
for (const k of Object.keys(FILES)) {
  const same = fs.readFileSync(FILES[k], 'utf8') === fs.readFileSync(path.join(BAK, path.basename(FILES[k])), 'utf8');
  if (!same) restored = false;
}
fs.rmSync(BAK, { recursive: true, force: true });

const killed = results.filter(r => r.status === 'KILLED').length;
console.log(JSON.stringify({ total: results.length, killed, restored, results }, null, 2));
process.exit(killed === results.length && restored ? 0 : 1);
