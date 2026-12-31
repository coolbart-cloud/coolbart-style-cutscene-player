/**
 * P242B2-mutate — B2 七段逐段变异自检 v3（第292轮治本）
 *
 * 纪律（C-11）：新增/改动的断言必须用变异证明会红。
 * 做法：对**真实源码**逐段删除/破坏改动 → 跑 P242B2-contract.cjs → 记录失败断言 →
 *       从**运行前内存原文 ORIG** 还原。判据：每段变异后 (a) fail > 0 (b) 失败集含该段锚点断言。
 * v3 治本（第292轮）：
 *   v2 从 判据/P242B2-snap/ 还原，而 snap 是 2026-10-19 陈旧快照（三 js md5 全不对）
 *   ⇒ 跑一次就把源码整体回退成旧版，且末尾「还原完整性」拿快照自比 = 回档后自证 PASS。
 *   v3 改用运行前内存原文 ORIG 还原 + ORIG_MD5 校验 + M98 收尾重跑刷新 .out。
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const SNAP = path.join(__dirname, 'P242B2-snap');
const NODE = process.execPath;

const FILES = {
  cut: path.join(ROOT, 'js/cut-player.js'),
  ms: path.join(ROOT, 'js/macro-system.js'),
  guard: path.join(ROOT, 'js/cam-param-guard.js'),
};
const read = (f) => fs.readFileSync(f, 'utf8');
const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');

// —— 运行前内存原文（唯一还原源）——
const ORIG = {}; const ORIG_MD5 = {};
for (const [k, f] of Object.entries(FILES)) {
  ORIG[k] = read(f);
  ORIG_MD5[k] = md5(Buffer.from(ORIG[k], 'utf8'));
}
// 快照随本次开工态刷新（仅作备份，不再当还原源）
fs.mkdirSync(SNAP, { recursive: true });
for (const [k, f] of Object.entries(FILES)) {
  fs.writeFileSync(path.join(SNAP, path.basename(f)), ORIG[k]);
}
const restore = (key) => fs.writeFileSync(FILES[key], ORIG[key]);

/** 按唯一标记删整行；标记必须在文件中恰好出现一次 */
const delLines = (src, markers) => {
  let lines = src.split('\n');
  for (const mk of markers) {
    const hit = lines.filter(l => l.includes(mk));
    if (hit.length !== 1) throw new Error(`标记命中 ${hit.length} 次（期望 1）：${mk}`);
    lines = lines.filter(l => !l.includes(mk));
  }
  return lines.join('\n');
};
/** 按唯一标记替换整行 */
const patchLine = (src, marker, newLine) => {
  const lines = src.split('\n');
  const hit = lines.filter(l => l.includes(marker));
  if (hit.length !== 1) throw new Error(`标记命中 ${hit.length} 次（期望 1）：${marker}`);
  const i = lines.findIndex(l => l.includes(marker));
  lines[i] = newLine;
  return lines.join('\n');
};

const run = (script, marker) => {
  const r = spawnSync(NODE, [script], { encoding: 'utf8', cwd: ROOT });
  // 只从 stdout 切 JSON（console.warn 走 stderr；拼接会把告示贴到 JSON 后面导致解析失败——v2 踩过）
  const out = r.stdout || '';
  const errOut = r.stderr || '';
  if (marker) {
    const i = out.lastIndexOf(marker);
    if (i < 0) return { pass: -1, fail: -1, failures: ['无结果标记: ' + (out + errOut).slice(-300)], raw: out + errOut };
    try { return JSON.parse(out.slice(i + marker.length)); }
    catch (e) { return { pass: -1, fail: -1, failures: ['JSON 解析失败: ' + e.message], raw: out + errOut }; }
  }
  return { raw: out + errOut, status: r.status };
};

const MUTATIONS = [
  {
    id: 'M1-①schema', file: 'cut', op: 'del',
    markers: ['if (camDef.copyOf) node.copyOf = camDef.copyOf;',
      'if (camDef.lane !== undefined && camDef.lane !== null) node.lane = Math.min(4, Math.max(0, camDef.lane | 0));'],
    expectRed: ['S1 ① schema: node.copyOf 落键', 'S1 ① schema: node.lane 落键'],
  },
  {
    id: 'M2-②buildMacro', file: 'cut', op: 'del',
    markers: ['if (cam.copyOf) entry.copyOf = cam.copyOf;',
      'if (cam.lane !== undefined && cam.lane !== null && cam.lane > 0) entry.lane = cam.lane;'],
    expectRed: ['S2 ② buildMacro: entry.copyOf 透传', 'S2 ② buildMacro: entry.lane 透传'],
  },
  {
    id: 'M3-③render', file: 'ms', op: 'del',
    markers: ['cam.copyOf) line +=', 'cam.lane > 0) line +='],
    expectRed: ['S3 ③ 渲染: copyOf 值正确', 'S3 ③ 渲染: lane=2 输出'],
  },
  {
    id: 'M4-④parse赋值失效', file: 'ms', op: 'patch',
    patches: [['if (copyOfMatch) cam.copyOf = copyOfMatch[1];', '  if (copyOfMatch && false) cam.copyOf = copyOfMatch[1];'],
      ['if (laneMatch) {', '  if (laneMatch && false) {']],
    expectRed: ['S4 ④ 解析: copyOf 读回', 'S4 ④ 解析: lane=2 读回'],
  },
  {
    id: 'M5-⑤import落节点', file: 'cut', op: 'del',
    markers: ['node.copyOf = mappedCopyOf;',
      'if (cam.lane !== undefined && cam.lane !== null) node.lane = Math.min(4, Math.max(0, cam.lane | 0));'],
    expectRed: ['S5 ⑤ 导入: 节点含 copyOf', 'S5 ⑤ 导入: lane 落节点'],
  },
  {
    id: 'M6-⑦guard移除lane', file: 'guard', op: 'del',
    markers: ["  'lane',"],
    expectRed: ['S6 ⑦ 护栏: setCameraParam(lane,3) 放行', 'S6 ⑦ 护栏: lane 写入生效'],
    extraCheck: { script: 'F04-guard-test.cjs', expectInStderr: ['lane'], why: '白名单移除 lane 后 F04 的 7.2 交叉核对也必须报漏 lane' },
  },
  {
    id: 'M7-④rangeCheck失效(NG-15)', file: 'ms', op: 'patch',
    patches: [['if (v >= 1 && v <= 4) cam.lane = v;', '    if (true) cam.lane = v;                   // 【变异】范围校验失效']],
    expectRed: ['S4 ④ 解析: lane=10 不落字段（不静默变 1）', 'S4 ④ 解析: lane=0 不落字段'],
  },
];

const PROBE = path.join(ROOT, '判据/P242B2-contract.cjs');
const MARK = '__P242B2_RESULT__';
let allOk = true;
const report = [];

for (const m of MUTATIONS) {
  let src = read(FILES[m.file]);
  try {
    if (m.op === 'del') src = delLines(src, m.markers);
    else for (const [mk, nl] of m.patches) src = patchLine(src, mk, nl);
  } catch (e) {
    console.log(`FAIL ${m.id}: ${e.message}`);
    allOk = false; report.push({ mutation: m.id, error: e.message }); continue;
  }
  fs.writeFileSync(FILES[m.file], src);
  const j = run(PROBE, MARK);
  restore(m.file);
  const fails = j.failures || [];
  const missed = m.expectRed.filter(e => !fails.some(f => f.includes(e)));
  let okM = j.fail > 0 && missed.length === 0;
  let extra = null;
  if (m.extraCheck) {
    // 重新应用变异（extraCheck 需要在变异态下跑第二个脚本）
    let src2 = read(FILES[m.file]);
    if (m.op === 'del') src2 = delLines(src2, m.markers);
    else for (const [mk, nl] of m.patches) src2 = patchLine(src2, mk, nl);
    fs.writeFileSync(FILES[m.file], src2);
    const r = spawnSync(NODE, [path.join(ROOT, '判据', m.extraCheck.script)], { encoding: 'utf8', cwd: ROOT });
    restore(m.file);
    const out = (r.stdout || '') + (r.stderr || '');
    const hit = m.extraCheck.expectInStderr.every(k => out.includes(k));
    extra = { exit: r.status, hit };
    if (!hit) okM = false;
  }
  if (!okM) allOk = false;
  report.push({ mutation: m.id, probeFail: j.fail, probePass: j.pass, missed, extra, failSample: fails.slice(0, 4) });
  console.log(`${okM ? 'ok  ' : 'FAIL'} ${m.id}: probe ${j.pass}过/${j.fail}挂` +
    (missed.length ? ` 未变红: ${missed.join(' | ')}` : ' 锚点断言全部变红') +
    (extra ? ` | extraCheck exit=${extra.exit} hit=${extra.hit}` : ''));
}

// —— 还原完整性（校验对象是运行前原文 md5，不是快照）——
for (const [k, f] of Object.entries(FILES)) {
  const nowMd5 = md5(Buffer.from(read(f), 'utf8'));
  if (nowMd5 !== ORIG_MD5[k]) {
    console.log(`★ 还原不完整: ${path.basename(f)}  ${nowMd5} ≠ ${ORIG_MD5[k]}`); allOk = false;
  } else {
    console.log(`还原校验: ${path.basename(f)} md5 ${nowMd5}（基准一致）`);
  }
}
const final = run(PROBE, MARK);
console.log(`\n终场：还原后探针 ${final.pass}过/${final.fail}挂（期望 35/0）`);
if (final.fail !== 0 || final.pass !== 35) allOk = false;

// M98 收尾：重跑探针刷新 .out（否则 .out 停留在旧状态或缺失）
const refresh = spawnSync(NODE, [PROBE], { encoding: 'utf8', cwd: ROOT });
const refreshOut = (refresh.stdout || '') + (refresh.stderr || '');
fs.writeFileSync(path.join(ROOT, '判据/P242B2-contract.out'), refreshOut, 'utf8');
const rj = run(PROBE, MARK);
console.log(`M98 收尾重跑探针刷新 .out：${rj.pass}过/${rj.fail}挂`);
if (rj.fail !== 0) allOk = false;

fs.writeFileSync(path.join(ROOT, '判据/P242B2-mutate.json'), JSON.stringify({ allOk, report, final }, null, 2));
console.log(`\n overall=${allOk ? 'PASS' : 'FAIL'}（明细 判据/P242B2-mutate.json）`);
process.exit(allOk ? 0 : 1);
