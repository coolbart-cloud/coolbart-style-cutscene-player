/**
 * P285-mutate · 副本时长判据的变异自检
 *
 * 证明 P285 里两条「会真的坏掉」的断言确实是判据：
 *   M1  cut 分支的时长兜底 `?? 1.2` 改回 `|| 1.2`（F09d 反复点名的错误形态）
 *       → 副本显式 0 被放大成 1.2 ⇒ D3a 红
 *   M2  删掉 buildMacro 里「挂载 entry.duration = 来源动作时长」那条规则
 *       → 挂载镜头不再跟随来源时长 ⇒ D2d 红
 *
 * 不做的变异：D4c（orbital 门）由探针按事件载荷自行求值，改 cinematic.js 的常量
 *   不会让纯 Node 探针观察到差异 ⇒ 它属「派生断言」，已在 P285 头部注明，
 *   不伪装成行为判据。（这是本项目 §7.4 ⑤ 的纪律：判据分三档必须标明。）
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const ROOT = path.resolve(__dirname, '..');
const FILES = {
  js: path.join(ROOT, 'js', 'cut-player.js'),
  mac: path.join(ROOT, 'js', 'macro-system.js'),
};
const NODE = process.execPath;
const PROBE = path.join(__dirname, 'P285-copy-duration.cjs');

const original = {};
for (const k of Object.keys(FILES)) original[k] = fs.readFileSync(FILES[k], 'utf8');
const BAK = path.join(os.tmpdir(), 'voxel-.mutate-p285-bak');
fs.mkdirSync(BAK, { recursive: true });
for (const k of Object.keys(FILES)) fs.writeFileSync(path.join(BAK, path.basename(FILES[k])), original[k]);

const MUTATIONS = [
  {
    id: 'M1', file: 'mac', expectSurvive: false,
    desc: 'cut 分支时长兜底 ?? 1.2 → || 1.2（显式 0 被吞）',
    from: `            // 第97轮：镜头过渡时长（buildMacro 按人物移动实际时长算好）。
            // 缺省 1.2 —— 与既有 camera duration 缺省一致（非移动动作行为不变）。
            duration: cam.duration ?? 1.2,`,
    to: `            // 第97轮：镜头过渡时长（buildMacro 按人物移动实际时长算好）。
            // 缺省 1.2 —— 与既有 camera duration 缺省一致（非移动动作行为不变）。
            duration: cam.duration || 1.2,`,
    expect: 'D3a / D5c 红',
  },
  {
    id: 'M2', file: 'js', expectSurvive: false,
    desc: '删掉「挂载 entry.duration = 来源动作时长」规则',
    from: `          } else if (durNum > 0) {
            // walk/run（及任何带 duration 的移动）：duration 是事实源，speed 是它的派生物。
            entry.duration = durNum;
          } else if (Array.isArray(act.path)`,
    to: `          } else if (false) {
          } else if (Array.isArray(act.path)`,
    expect: 'D2d 红',
  },
];

const nlOf = k => (original[k].includes('\r\n') ? '\r\n' : '\n');
const conv = (s, k) => s.replace(/\r?\n/g, nlOf(k));

const results = [];
for (const m of MUTATIONS) {
  const from = conv(m.from, m.file);
  const to = conv(m.to, m.file);
  const hit = original[m.file].split(from).length - 1;
  if (hit !== 1) { results.push({ id: m.id, desc: m.desc, status: 'NO_MATCH', hit }); continue; }
  fs.writeFileSync(FILES[m.file], original[m.file].replace(from, to));
  const r = spawnSync(NODE, [PROBE], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  const out = (r.stdout || '');
  const mm = out.match(/通过\s*(\d+)\s*\/\s*失败\s*(\d+)/);
  const failN = mm ? Number(mm[2]) : null;
  const firstLine = (out.match(/^FAIL\s+.*$/m) || [''])[0].slice(0, 130);
  results.push({
    id: m.id, desc: m.desc, expect: m.expect,
    status: (failN !== null && failN > 0) ? 'KILLED' : (failN === null ? 'NO_RESULT' : 'SURVIVED'),
    fail: failN, firstFailure: firstLine || null,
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

let bad = 0;
for (let i = 0; i < results.length; i++) {
  const wantSurvive = MUTATIONS[i].expectSurvive;
  const passOne = wantSurvive ? (results[i].status === 'SURVIVED') : (results[i].status === 'KILLED');
  results[i].verdict = passOne ? 'OK' : 'BAD';
  if (!passOne) bad++;
}
console.log(JSON.stringify({ total: results.length, killed: results.filter(r => r.status === 'KILLED').length, bad, restored, results }, null, 2));
process.exit(bad === 0 && restored ? 0 : 1);
