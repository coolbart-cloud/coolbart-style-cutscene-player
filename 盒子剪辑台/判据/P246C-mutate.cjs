/**
 * P246C-mutate — 证明 P246C-multicam 的断言有判别力（C-33）
 *
 * 三个变异各删/反一处被测机制，必须让**指定的那条断言**变红：
 *   M1  cinematic.js 过肩消费（:1928）     → C8 必须红
 *   M2  camOrder 的 lane 方向（:2990）      → C4 必须红（同刻变成 F1 胜出）
 *   M3  setNodeFacing 的自由镜头身份拦截（:1006） → E9 必须红（朝向变成写得进去）
 *
 * 每轮：备份 → 改（命中数必须 = 1）→ 跑判据 → 断言指定项红 → 还原 → cmp 逐字节校验。
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const NODE = process.execPath;
const TMP = path.join(os.tmpdir(), 'voxel-mut-c-backup');

const MUTATIONS = [
  {
    id: 'M1', file: 'js/cinematic.js',
    find: "      case 'camera_cut': {\n        const sp = this._subjectPosition(action.subject);\n        if (!sp) break;\n        const over = action.over ? this._subjectPosition(action.over, sp) : null;",
    replace: "      case 'camera_cut': {\n        const sp = this._subjectPosition(action.subject);\n        if (!sp) break;\n        const over = null;   /* MUT */",
    expect: 'C8', why: '过肩字段在执行层被丢弃'
  },
  {
    id: 'M2', file: 'js/cut-player.js',
    find: "  return (a.time - b.time) || ((a.lane ?? 0) - (b.lane ?? 0));",
    replace: "  return (a.time - b.time) || ((b.lane ?? 0) - (a.lane ?? 0));   /* MUT */",
    expect: 'C4', why: '叠放顺序反转为 F1 胜出'
  },
  {
    id: 'M3', file: 'js/cut-player.js',
    find: "    if (this._isFreeCamNode(node)) return false;\n    const isMove = isMovementType(node.type);",
    replace: "    /* MUT: 去掉自由镜头身份拦截 */\n    const isMove = isMovementType(node.type);",
    expect: 'E9', why: '朝向对副本不再拒绝（会写成孤儿字段）'
  },
];

const run = () => {
  try {
    const out = execFileSync(NODE, [path.join(ROOT, '判据', 'P246C-multicam.cjs')], { encoding: 'utf8', timeout: 180000 });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status == null ? -1 : e.status, out: (e.stdout || '') + (e.stderr || '') };
  }
};

const parse = (out) => {
  const i = out.lastIndexOf('{\n  "pass"');
  if (i < 0) return null;
  try { return JSON.parse(out.slice(i)); } catch (e) { return null; }
};

fs.mkdirSync(TMP, { recursive: true });
const results = [];

for (const m of MUTATIONS) {
  const abs = path.join(ROOT, m.file);
  const bak = path.join(TMP, m.file.replace(/[\\/]/g, '_'));
  fs.copyFileSync(abs, bak);
  const src = fs.readFileSync(abs, 'utf8');
  // ★ 本仓 js 文件是 CRLF（实测 2369/2369）；多行锚点必须按实际行尾拼，否则 0 命中。
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const find = m.find.split('\n').join(eol);
  const repl = m.replace.split('\n').join(eol);
  const hits = src.split(find).length - 1;
  if (hits !== 1) {
    results.push({ id: m.id, status: 'BAD-ANCHOR', hits });
    fs.copyFileSync(bak, abs);
    continue;
  }
  fs.writeFileSync(abs, src.replace(find, repl));
  const r = run();
  const j = parse(r.out);
  const red = j ? j.failures.filter(f => String(f).includes(m.expect)) : [];
  const killed = r.code !== 0 && red.length > 0;
  results.push({
    id: m.id, why: m.why, expect: m.expect,
    status: killed ? 'KILLED' : 'SURVIVED',
    exit: r.code, pass: j ? j.pass : null, fail: j ? j.fail : null,
    expectRed: red,
    otherRed: j ? j.failures.filter(f => !String(f).includes(m.expect)) : [],
    rawTail: j ? null : r.out.slice(-300),
  });
  fs.copyFileSync(bak, abs);
  const same = fs.readFileSync(abs).equals(fs.readFileSync(bak));
  results[results.length - 1].restored = same;
  if (!same) { console.log('RESTORE FAILED ' + m.id); process.exit(3); }
}

const killed = results.filter(r => r.status === 'KILLED').length;
console.log(JSON.stringify({ total: MUTATIONS.length, killed, results }, null, 2));
process.exit(killed === MUTATIONS.length ? 0 : 1);
