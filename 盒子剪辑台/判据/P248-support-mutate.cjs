/**
 * P248-support-mutate — 变异自检（第248轮）
 *
 * 目的：证明 P248-support 的断言**有判别力**。逐条把实现改坏，要求：
 *   ① 判据从 22/0 变成有失败
 *   ② 失败必须落在**预期的那条断言**上（不是靠别的断言碰巧变红）
 *   ③ 还原后 md5 与原文件逐字节一致
 *
 * 只取子进程 stdout（教训：22 条变异曾因把 stderr 拼进 stdout 导致全部假 SURVIVED）。
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'js', 'cinematic.js');
const NODE = process.execPath;
const CRIT = path.join(__dirname, 'P248-support.cjs');

const original = fs.readFileSync(FILE);
const md5 = b => crypto.createHash('md5').update(b).digest('hex');
const md5Orig = md5(original);
const text = original.toString('utf8');
const E = '\r\n';

const MUTS = [
  {
    id: 'M1', desc: '_applyShake 删掉「撤销上一帧」⇒ 回到累加不撤销（D1 原缺陷）',
    from: '    if (this._shakeApplied) { this.camera.position.sub(this._shakeApplied); this._shakeApplied = null; }' + E + '    if (this.shake > 0) {',
    to: '    if (this.shake > 0) {',
    expect: ['T1', 'R2', 'R3'],
  },
  {
    id: 'M2', desc: '_applyShake 删掉「记录本帧叠加量」⇒ 撤销无据可依（等价于不撤销）',
    from: '      (this._shakeApplied || (this._shakeApplied = new THREE.Vector3())).set(offset.x, offset.y, offset.z);' + E,
    to: '',
    expect: ['T2', 'R2', 'R3'],
  },
  {
    id: 'M3', desc: 'setShake 删掉「相位归零」⇒ 相位随会话历史累积（D3 原缺陷）',
    from: '    this._shakeTime = 0;' + E + '    if (!(amplitude > 0) && this._shakeApplied)',
    to: '    if (!(amplitude > 0) && this._shakeApplied)',
    expect: ['T3', 'R6'],
  },
  {
    id: 'M4', desc: 'camera_* 分发口不收抖 ⇒ 抖动跨镜续传（D2 原缺陷）',
    from: "&& cameraCtrl) cameraCtrl.setShake(0);",
    to: "&& cameraCtrl) void 0;",
    expect: ['T4', 'R4', 'R5'],
  },
  {
    id: 'M5', desc: 'stop() 不收抖 ⇒ 跨 play/seek 残留',
    from: 'this.activeAction = null; this.setShake(0);',
    to: 'this.activeAction = null;',
    expect: ['T5', 'R10'],
  },
  {
    id: 'M6', desc: 'handheld 不再调 setShake（负控制）⇒ 用「关掉抖动」冒充「不漂」',
    from: 'cameraCtrl.setShake(_amp, _freq);',
    to: 'void 0;',
    expect: ['T6', 'R1'],
  },
];

const out = { md5Before: md5Orig, results: [], restored: null, md5After: null };

try {
  for (const m of MUTS) {
    if (text.indexOf(m.from) < 0) {
      out.results.push({ id: m.id, desc: m.desc, status: 'PATTERN-MISS', hit: [] });
      continue;
    }
    const mutated = text.split(m.from).join(m.to);
    fs.writeFileSync(FILE, mutated, 'utf8');
    process.stderr.write('[MUT] ' + m.id + ' applied\n');

    const r = spawnSync(NODE, [CRIT], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
    let j = null;
    try { j = JSON.parse(r.stdout); } catch (e) { j = null; }
    fs.writeFileSync(FILE, original);   // 立刻还原，再判

    if (!j) {
      out.results.push({ id: m.id, desc: m.desc, status: 'NO-JSON', stdout: (r.stdout || '').slice(0, 400), stderr: (r.stderr || '').slice(-400) });
      continue;
    }
    const fails = (j.failures || []).join('\n');
    const hit = m.expect.filter(tag => new RegExp('^' + tag + '\\b', 'm').test(fails.replace(/\n/g, '\n')) || fails.includes(tag));
    const allHit = m.expect.every(tag => fails.includes(tag));
    out.results.push({
      id: m.id, desc: m.desc,
      status: (j.fail > 0 && allHit) ? 'KILLED' : (j.fail > 0 ? 'KILLED-WRONG-ASSERT' : 'SURVIVED'),
      pass: j.pass, fail: j.fail, expect: m.expect, hit,
      failures: (j.failures || []).slice(0, 6),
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
