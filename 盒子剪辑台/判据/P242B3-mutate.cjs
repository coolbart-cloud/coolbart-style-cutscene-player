/**
 * P242B3-mutate — B3 批次逐段变异自检（第246轮）
 *
 * 纪律（C-11）：B3 的每一段新逻辑都必须用变异证明「删了会红」。
 * 做法：对**真实源码**逐段删除/破坏 → 跑 P242B3-create.cjs → 记录失败断言 → 还原。
 * 判据：每段变异后 (a) fail > 0 (b) 失败集含该段锚点断言（按 label 前缀匹配）。
 * 坑（B2 v1 踩过）：① execFileSync 把「探针 exit 1」当异常 ⇒ 用 spawnSync；
 *                   ② 探针 exit 1 时 console.warn 走 stderr，拼 stdout 会让 JSON 解析失败 ⇒ 只切 stdout；
 *                   ③ 按行标记定位，避开缩进漂移；标记必须恰好命中 1 次。
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const SNAP = path.join(__dirname, 'P242B3-snap');
const NODE = process.execPath;
const FILES = { cut: path.join(ROOT, 'js/cut-player.js') };
const read = (f) => fs.readFileSync(f, 'utf8');
// ★ 第288轮修正：原文只读一次存内存，全部变异与还原都基于它。
//   原实现每轮 `read(FILES.cut)` 取当前文件、还原时写 `SNAP/cut-player.js`，
//   而 SNAP 是 2026-10-19 的陈旧快照 ⇒ 跑一次就把源码整体回退成旧版（实测丢 219 行 /
//   165366B vs 182876B），且末尾「还原完整性」是拿刚写进去的快照自比 = 自证式通过。
const ORIG = read(FILES.cut);
const ORIG_MD5 = require('node:crypto').createHash('md5').update(ORIG).digest('hex');
fs.mkdirSync(SNAP, { recursive: true });
fs.writeFileSync(path.join(SNAP, 'cut-player.js'), ORIG);   // 快照随本次开工态刷新，不再当还原源

const delLines = (src, markers) => {
  let lines = src.split('\n');
  for (const mk of markers) {
    const hit = lines.filter(l => l.includes(mk));
    if (hit.length !== 1) throw new Error(`标记命中 ${hit.length} 次（期望 1）：${mk}`);
    lines = lines.filter(l => !l.includes(mk));
  }
  return lines.join('\n');
};
const patchLine = (src, marker, newLine) => {
  const lines = src.split('\n');
  const hit = lines.filter(l => l.includes(marker));
  if (hit.length !== 1) throw new Error(`标记命中 ${hit.length} 次（期望 1）：${marker}`);
  lines[lines.findIndex(l => l.includes(marker))] = newLine;
  return lines.join('\n');
};
const run = (script, marker) => {
  const r = spawnSync(NODE, [script], { encoding: 'utf8', cwd: ROOT });
  const out = r.stdout || '';
  if (marker) {
    const i = out.lastIndexOf(marker);
    if (i < 0) return { pass: -1, fail: -1, failures: ['无结果标记: ' + (out + (r.stderr || '')).slice(-300)] };
    try { return JSON.parse(out.slice(i + marker.length)); }
    catch (e) { return { pass: -1, fail: -1, failures: ['JSON 解析失败: ' + e.message] }; }
  }
  return { raw: out };
};

const MUTATIONS = [
  {
    id: 'M1-NG01成员过滤失效', op: 'patch',
    patches: [['return ids.filter(id => present.has(id));',
      '    return ids;                                        // 【变异】NG-01 过滤失效']],
    expectRed: ['S1 NG-01 group=A,C ⇒ 成员仅 [A]', 'S1 NG-01 isConvergeAction 不抛异常',
      'S1 NG-01 group=X,Y ⇒ 成员空', 'S1 NG-01 成员全无效 ⇒ false'],
  },
  /* M1b / M14 已移至 判据/P242B3-equiv.cjs（E-01 / E-03）：
     它们的目标是**与另一层行为等价**的冗余守卫（position 守卫 ⇔ NG-01 过滤；
     removeCopy 的 !id 守卫 ⇔ findIndex 返 -1）。等价实验已实证：删掉仍 72/0。
     放在本表只会永远是 FAIL（本表要求「有锚点断言变红」），故按性质分流。 */
  {
    id: 'M2-条件①(动作不得早于汇流)失效', op: 'del',
    markers: ['if (actionNode.time < C.time) return false;'],
    expectRed: ['S2-② 条件①：动作早于汇流起点 ⇒ false', 'S2-⑤ t=-1 在窗内但早于汇流点 ⇒ false'],
  },
  {
    id: 'M3-条件②(成员归属)失效', op: 'patch',
    patches: [['if (this._convergeMemberIds(C).indexOf(trackId) < 0) return false;',
      '    if (false) return false;                           // 【变异】条件②失效']],
    expectRed: ['S2-⑥ 条件②：C 不在成员内 ⇒ false'],
  },
  {
    id: 'M4-条件③(半径)失效', op: 'patch',
    patches: [['return r <= this.convergeRadius(C);',
      '    return true;                                       // 【变异】条件③失效']],
    expectRed: ['S2-⑧ 条件③：50 > 8 ⇒ false', 'S5-⑤ 来源越出半径 ⇒ out_of_range'],
  },
  {
    id: 'M5-D09接管窗退化为1.5', op: 'patch',
    patches: [['const win = Math.max((c.duration || 1.5), 3.0);',
      '      const win = Math.max((c.duration || 1.5), 1.5);   // 【变异】D-09 下限失效']],
    expectRed: ['S2-③ 边界 t=5（|5-2|=3 ≤ 3.0）⇒ true', 'S2-④ 边界 t=5.5（>3.0）⇒ false',
      'S2-⑩ duration=6 ⇒ 窗宽 6，t=7 仍覆盖'],
  },
  {
    id: 'M6-D03group优先反转成subjects优先', op: 'patch',
    patches: [['const raw = (C.group != null && C.group !== \'\') ? C.group : C.subjects;',
      '    const raw = (C.subjects != null && C.subjects !== \'\') ? C.subjects : C.group; // 【变异】优先级反转']],
    expectRed: ['S4 group 优先于 subjects', 'S4b group 缺省时回落 subjects', 'S4c group/subjects 全缺 ⇒ 全部轨', 'S4d group=all ⇒ 全部轨'],
  },
  {
    id: 'M7-validity来源守卫失效(悬空 copyOf)', op: 'del',
    markers: ['if (!source || this._isFreeCamNode(source)) return { ok: false, reason: \'orphan\' };'],
    expectRed: ['S5-② 悬空 copyOf ⇒ orphan'],
    note: '注：该守卫对 S5-③（来源是自由镜头）不判别——那种输入下 nodeCharacterId 也返 null，两条路同样得到 orphan；' +
          '但它是 S5-②（悬空 copyOf ⇒ source 为 null）的**唯一**防线，删了直接 TypeError。' +
          '因此不得因「对 S5-③ 冗余」就整段删掉。（P242B3-equiv 的 E-02 实验已实证这一点）',
  },
  {
    id: 'M8-validity越界判定失效', op: 'patch',
    patches: [['if (!this.isConvergeAction(trackId, source)) return { ok: false, reason: \'out_of_range\' };',
      '    if (false) return { ok: false, reason: \'out_of_range\' };  // 【变异】越界判定失效']],
    expectRed: ['S5-⑤ 来源越出半径 ⇒ out_of_range', 'S5-⑦ 汇流节点被删 ⇒ 副本失效'],
  },
  {
    id: 'M9-createCopy上限校验失效', op: 'del',
    markers: ['if (total >= 4) return { ok: false, reason: \'too_many\', count: total };'],
    expectRed: ['S8-⑨ 第 5 个被拒 ⇒ too_many(count=4)'],
  },
  {
    id: 'M10-createCopy占位校验失效', op: 'del',
    markers: ['return { ok: false, reason: \'lane_busy\', lane: l };'],
    expectRed: ['S8-⑥ lane=1 重复 ⇒ lane_busy'],
  },
  {
    id: 'M11-createCopy前置校验(节点/范围)失效', op: 'patch',
    patches: [['if (!src || this._isFreeCamNode(src)) return { ok: false, reason: \'not_action\' };',
      '    if (false) return { ok: false, reason: \'not_action\' };   // 【变异】'],
      ['if (!this.isConvergeAction(trackId, src)) return { ok: false, reason: \'out_of_range\' };',
      '    if (false) return { ok: false, reason: \'out_of_range\' }; // 【变异】']],
    expectRed: ['S8-③ 传自由镜头 ⇒ not_action', 'S8-④ 未知 id ⇒ not_action', 'S8-⑦ 越界 ⇒ out_of_range', 'S11-① 老工程无动作节点时 createCopy 安全拒绝'],
  },
  {
    id: 'M12-isMovement schema 失效', op: 'del',
    markers: ['if (camDef.isMovement === true) node.isMovement = true;'],
    expectRed: ['S7-① movement 来源 ⇒ isMovement=true'],
  },
  {
    id: 'M13-removeCopy非副本守卫失效', op: 'patch',
    patches: [['if (!cams[idx].copyOf) return false;   // 不是副本 ⇒ 拒绝（本函数只管副本生命周期）',
      '    if (!cams[idx].copyOf && false) return false;  // 【变异】守卫失效']],
    expectRed: ['S9-③ 非副本自由镜头 ⇒ 拒绝删除（不误删）'],
  },
];

const PROBE = path.join(ROOT, '判据/P242B3-create.cjs');
const MARK = '__P242B3_RESULT__';
let allOk = true;
const report = [];

for (const m of MUTATIONS) {
  let src = ORIG;   // 每个变异都从运行前原文出发，不累积、不读盘
  try {
    if (m.op === 'del') src = delLines(src, m.markers);
    else for (const [mk, nl] of m.patches) src = patchLine(src, mk, nl);
  } catch (e) {
    console.log(`FAIL ${m.id}: ${e.message}`);
    allOk = false; report.push({ mutation: m.id, error: e.message }); continue;
  }
  fs.writeFileSync(FILES.cut, src);
  const j = run(PROBE, MARK);
  fs.writeFileSync(FILES.cut, ORIG);   // 还原到内存原文（不是陈旧快照）
  const fails = j.failures || [];
  // 变异测试判据（kill criterion）：**至少一条锚点断言变红**即杀死该变异。
  //   不要求「全部锚点都红」——一条断言只对某一段敏感，别的段对它不判别是正常的
  //   （例：M5 只改接管窗下限，S2-④/S2-⑩ 本就不判别它）。未变红的锚点在 missed 里如实列出。
  const red = m.expectRed.filter(e => fails.some(f => f.includes(e)));
  const missed = m.expectRed.filter(e => !red.includes(e));
  // 探针自身崩溃（fail=-1）不算杀死：那是探针不健壮，必须报出来
  const okM = j.fail !== -1 && j.fail > 0 && red.length >= 1;
  if (!okM) allOk = false;
  report.push({ mutation: m.id, probeFail: j.fail, probePass: j.pass, red, missed, failSample: fails.slice(0, 4) });
  console.log(`${okM ? 'ok  ' : 'FAIL'} ${m.id}: probe ${j.pass}过/${j.fail}挂` +
    (red.length ? ` 杀死断言 ${red.length}/${m.expectRed.length}` : ' 无锚点断言变红') +
    (missed.length ? `（不判别: ${missed.join(' | ')}）` : ''));
}

// —— 还原完整性 + 终场全绿 ——
//   校验对象是「运行前原文 md5」，不是快照（快照可能是旧的，自比永远为真）。
{
  const nowMd5 = require('node:crypto').createHash('md5').update(read(FILES.cut)).digest('hex');
  if (nowMd5 !== ORIG_MD5) {
    console.log(`★ 还原不完整: cut-player.js  ${nowMd5} ≠ ${ORIG_MD5}`); allOk = false;
  }
  console.log(`还原校验: md5 ${nowMd5}（基准 ${ORIG_MD5}）`);
}
const final = run(PROBE, MARK);
console.log(`\n终场：还原后探针 ${final.pass}过/${final.fail}挂（期望 72/0）`);
if (final.fail !== 0 || final.pass !== 72) allOk = false;

fs.writeFileSync(path.join(ROOT, '判据/P242B3-mutate.json'), JSON.stringify({ allOk, report, final }, null, 2));
console.log(`\n overall=${allOk ? 'PASS' : 'FAIL'}（明细 判据/P242B3-mutate.json）`);
process.exit(allOk ? 0 : 1);
