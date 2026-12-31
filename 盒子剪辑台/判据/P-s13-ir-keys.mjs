/**
 * P-s13-ir-keys.mjs — 守 04-U2（K4 主体键四套归位，第93轮判据收口）
 * ============================================================
 * 守什么（背景：第236轮实测 5 个 cut 全写 target= ⇒ 机位拍空点；r253·S2 后有
 *   规则5b 重映射 + lint 拦截 + 提示词对照，但缺 mock 判据）：
 *   A. cut/shot/rig 的对准角色键 = subject（契约 9-宏语言 §4.2）；
 *   B. follow 的跟随目标键 = target（§4.3），且 target 专属 follow（validate 拦越界）；
 *   C. converge/group 的参与键 = group 或 subjects；
 *   D. orbit 的半径键 = radius（offset 是等价写法，编译期反算——macro-system:1428-1435）；
 *   E. 规则5b：LLM 在 cut 上误写 target → 重映射 subject 并记 notes（不静默）。
 * 通道：normalizeMacroIR → validateMacroIR → irToMacroText（确定性，无 LLM）。
 */
const lines = [];
let pass = 0, fail = 0;
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}

const ROOT = new URL('../', import.meta.url);
const { normalizeMacroIR, validateMacroIR, irToMacroText } =
  await import(new URL('js/converters/macro-ir.js', ROOT));

const mkIR = (camera) => ({
  scene: { type: 'plains' }, camera,
  characters: [{ skin: 'hero', position: [0, 15, 0], actions: [{ time: 0.5, type: 'wave', duration: 2 }] }],
  subtitles: [], dependencies: [], effects: [],
});
const run = (camera) => {
  const n = normalizeMacroIR(mkIR(camera));
  const v = validateMacroIR(n.ir);
  const s = irToMacroText(n.ir);
  return { n, v, s, camLine: s.ok ? (s.output.split('\n').find(l => /^\d/.test(l) && !l.startsWith('0.5')) || '') : '' };
};

group('A cut 对准键 = subject');
{
  const r = run([{ time: 0, type: 'cut', shotType: 'medium', subject: 'A', duration: 2 }]);
  ok(r.v.length === 0 && r.s.ok, 'A0 前置：IR 合法且序列化通过', JSON.stringify({ v: r.v, s: r.s.errors }));
  ok(/subject=A(\s|$)/.test(r.camLine), 'A1 cut 产 subject=A', r.camLine);
  ok(!/target=/.test(r.camLine), 'A2 cut 不产 target=');
}

group('B follow 跟随键 = target（专属）');
{
  const r = run([{ time: 0, type: 'follow', target: 'A', duration: 3 }]);
  ok(r.v.length === 0 && r.s.ok, 'B0 前置通过');
  ok(/target=A(\s|$)/.test(r.camLine), 'B1 follow 产 target=A', r.camLine);
  ok(!/subject=/.test(r.camLine), 'B2 follow 不产 subject=');
}
{
  // validate 硬拦截：越界的 target（绕过 normalize 直接构造的 IR）
  const bad = {
    scene: { type: 'plains' },
    camera: [{ time: 0, type: 'cut', shotType: 'medium', subject: 'A', target: 'B', duration: 2 }],
    characters: [{ skin: 'hero', position: [0, 15, 0], actions: [{ time: 0.5, type: 'wave', duration: 2 }] }],
    subtitles: [], dependencies: [], effects: [],
  };
  const errs = validateMacroIR(bad);
  ok(errs.length > 0 && errs.join(' ').includes('target'),
    'B3 cut 上残留 target → validate 报错（重映射后仍带的残留拦第二道）', JSON.stringify(errs));
}

group('C converge/group 参与键');
{
  const r = run([{ time: 0, type: 'converge', group: 'A,B', radius: 8, duration: 1.5 }]);
  ok(r.v.length === 0 && r.s.ok, 'C0 前置通过');
  ok(/group=A,B(\s|$)/.test(r.camLine), 'C1 converge 产 group=A,B', r.camLine);
}

group('D orbit 半径键 = radius（offset 等价写法走编译反算）');
{
  const r = run([{ time: 0, type: 'orbit', center: [0, 17, 0], radius: 12, duration: 5 }]);
  ok(/radius=12(\s|$)/.test(r.camLine), 'D1 orbit 产 radius=12', r.camLine);
  const r2 = run([{ time: 0, type: 'orbit', center: [0, 17, 0], offset: [6, 0, 0], duration: 5 }]);
  ok(r2.v.length === 0 && r2.s.ok && /offset=6,0,0(\s|$)/.test(r2.camLine),
    'D2 offset 等价写法过 lint（编译期反算 radius，macro-system:1428-1435）', r2.camLine);
}

group('E 规则5b：cut 误写 target → 重映射 + notes（不静默）');
{
  const r = run([{ time: 0, type: 'cut', shotType: 'medium', target: 'B', duration: 2 }]);
  const c = r.n.ir.camera[0];
  ok(c.subject === 'B' && !('target' in c), 'E1 target→subject 重映射落 IR', JSON.stringify(c));
  ok(r.n.notes.some(t => t.includes('subject')),
    'E2 重映射记 notes（可读，非静默）', JSON.stringify(r.n.notes));
  ok(/subject=B(\s|$)/.test(r.camLine), 'E3 序列化产 subject=B', r.camLine);
}

console.log(lines.join('\n'));
console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
