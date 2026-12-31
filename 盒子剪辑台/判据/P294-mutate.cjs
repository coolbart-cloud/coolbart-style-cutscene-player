/**
 * P294-mutate · 变异台架：证明 P294 的断言会因「磁力语义被破坏」而红
 *
 * 台架纪律（第288轮事故后定，见 MEMORY.md §7 坑 8）：
 *   1. 变异与还原都基于**运行前读入内存的原文**，不用任何历史快照。
 *   2. 每轮结束后把源码写回原文，并核 md5 == 基线；核不上立即中止。
 *   3. 台架期间禁止改源码（否则会被还原覆盖）。
 *   4. 本台架同时改两个文件（js + html），还原必须两个都还原、两个都核 md5。
 *
 * 变异点：
 *   M1(js)   磁力改写 track.position 而不是动作节点 position ⇒ B5 应红（B 口径的承重点）
 *   M2(js)   去掉 isMovementType 检查 ⇒ C4 应红（移动动作会被单点改写）
 *   M3(js)   无动作时返回 ok 而不是 no_action ⇒ C3 应红
 *   M4(js)   目标间距改成 2.6×半径 ⇒ B2/B4/B7 应红（拉完仍在范围外）
 *   M5(js)   候选对忽略「选中者为释放方」⇒ C6 应红
 *   M6(js)   候选对把自身也当成员（j = i）⇒ D3/D8 按钮数应红
 *   M7(html) atTimeFor 恒返 C.time ⇒ G2/G4 应红（拉错节点）
 *
 * 前提：5010 在跑
 * 用法：node 判据/P294-mutate.cjs
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const SRC_JS = path.join(ROOT, 'js', 'cut-player.js');
const SRC_HTML = path.join(ROOT, 'cut-player.html');
const NODE = process.execPath;
const OUT = path.join(__dirname, 'P294-mutate.out');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = [];
const note = s => { out.push(s); console.log(s); };
let pass = 0, fail = 0;
const rec = (c, l, e) => {
  if (c) { pass++; note('PASS  ' + l); }
  else { fail++; note('FAIL  ' + l + (e !== undefined ? '  →  ' + JSON.stringify(e) : '')); }
};
const md5 = buf => crypto.createHash('md5').update(buf).digest('hex');

const origJs = fs.readFileSync(SRC_JS, 'utf8');
const origHtmlBuf = fs.readFileSync(SRC_HTML);
const origHtml = origHtmlBuf.toString('utf8');
const baseJs = md5(Buffer.from(origJs, 'utf8'));
const baseHtml = md5(origHtmlBuf);
note('基线 js md5=' + baseJs + ' 行数=' + origJs.split('\n').length);
note('基线 html md5=' + baseHtml + ' 字节=' + origHtmlBuf.length);
// 往返自检：html 含特殊字节，确认 toString('utf8') → Buffer 往返无损，否则还原会污染文件
if (md5(Buffer.from(origHtml, 'utf8')) !== baseHtml) {
  note('ABORT html utf8 往返不无损，拒绝运行（还原会污染源码）');
  fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8');
  process.exit(2);
}

function restoreAll() {
  fs.writeFileSync(SRC_JS, origJs, 'utf8');
  fs.writeFileSync(SRC_HTML, Buffer.from(origHtml, 'utf8'));
  const j = md5(fs.readFileSync(SRC_JS));
  const h = md5(fs.readFileSync(SRC_HTML));
  if (j !== baseJs) throw new Error('js 还原失败 ' + j + ' != ' + baseJs);
  if (h !== baseHtml) throw new Error('html 还原失败 ' + h + ' != ' + baseHtml);
}

function runJudge() {
  const r = spawnSync(NODE, [path.join(__dirname, 'P294-converge-magnet.cjs')], { encoding: 'utf8', timeout: 240000 });
  const txt = (r.stdout || '') + (r.stderr || '');
  const m = txt.match(/PASS=(\d+)\s+FAIL=(\d+)/);
  return {
    exit: r.status,
    pass: m ? +m[1] : null,
    fail: m ? +m[2] : null,
    fails: txt.split('\n').filter(l => l.startsWith('FAIL')).map(l => l.replace(/^FAIL\s+/, '').slice(0, 80)),
  };
}

const MUTANTS = [
  {
    id: 'M1', file: 'js',
    desc: '磁力改写 track.position（把 B 口径退回旧的「两者同改」）',
    from: "    if (!this.setNodePosition(pullNode.id, to)) {\n      // setNodePosition 只在「非固定动作 / 自由镜头」时拒写；上面已排掉移动动作 ⇒ 走到这里属异常\n      return { ok: false, reason: 'no_position', nodeId: pullNode.id };\n    }",
    to: "    trP.position = [to[0], to[1], to[2]];",
    expect: ['B4', 'B5'],
  },
  {
    id: 'M2', file: 'js',
    desc: '去掉 moving_action 检查（移动动作被单点改写）',
    from: "    if (isMovementType(pullNode.type)) {\n      return { ok: false, reason: 'moving_action', nodeId: pullNode.id };\n    }",
    to: "    if (false) {\n      return { ok: false, reason: 'moving_action', nodeId: pullNode.id };\n    }",
    expect: ['C4'],
  },
  {
    id: 'M3', file: 'js',
    desc: '无动作时返回 ok（静默失败）',
    from: "    if (!pullNode) return { ok: false, reason: 'no_action' };",
    to: "    if (!pullNode) return { ok: true, reason: null };",
    expect: ['C3'],
  },
  {
    id: 'M4', file: 'js',
    desc: '目标间距放大到 2.6×半径（拉完仍在范围外）',
    from: 'const target = Number.isFinite(targetDist) ? targetDist : this.convergeRadius(C) * 1.1;',
    to: 'const target = Number.isFinite(targetDist) ? targetDist : this.convergeRadius(C) * 2.6;',
    expect: ['B2', 'B4', 'B7'],
  },
  {
    id: 'M5', file: 'js',
    desc: '候选对忽略「选中者为释放方」',
    from: 'if (preferredReleaseId && preferredReleaseId === ids[j]) { release = ids[j]; pull = ids[i]; }',
    to: 'if (false) { release = ids[j]; pull = ids[i]; }',
    expect: ['C6'],
  },
  {
    id: 'M6', file: 'js',
    desc: '候选对把自身也算成一对（j = i）',
    from: 'for (let j = i + 1; j < ids.length; j++) {',
    to: 'for (let j = i; j < ids.length; j++) {',
    expect: ['D3', 'D8'],
  },
  {
    id: 'M7', file: 'html',
    desc: 'atTimeFor 恒返 C.time（拉错节点：数据变了但判定没过）',
    from: '    if (act && Number.isFinite(act.time)) {\n      const tid = player.nodeCharacterId(act.id);\n      if (tid && player._convergeMemberIds(C).indexOf(tid) >= 0) return act.time;\n    }\n    return C.time;',
    to: '    return C.time;',
    expect: ['G2', 'G4'],
  },
];

(async () => {
  note('');
  note('── M0 未变异基线 ──');
  const base = runJudge();
  note('  PASS=' + base.pass + ' FAIL=' + base.fail + ' exit=' + base.exit);
  rec(base.exit === 0 && base.fail === 0, 'M0 未变异时全绿（否则台架无意义）', base);
  restoreAll();

  for (const mu of MUTANTS) {
    note('');
    note('── ' + mu.id + ' [' + mu.file + '] ' + mu.desc + ' ──');
    const isJs = mu.file === 'js';
    const baseText = isJs ? origJs : origHtml;
    const target = isJs ? SRC_JS : SRC_HTML;
    const i = baseText.indexOf(mu.from);
    if (i < 0) { rec(false, mu.id + ' 锚点未命中（源码改动后需重锚）'); continue; }
    const mutated = baseText.slice(0, i) + mu.to + baseText.slice(i + mu.from.length);
    if (mutated === baseText) { rec(false, mu.id + ' 变异后与原文相同（自证式无效变异）'); continue; }
    if (isJs) fs.writeFileSync(target, mutated, 'utf8');
    else fs.writeFileSync(target, Buffer.from(mutated, 'utf8'));
    try {
      const r = runJudge();
      note('  结果 PASS=' + r.pass + ' FAIL=' + r.fail + ' exit=' + r.exit);
      if (r.fails.length) note('  红项：' + r.fails.join(' | '));
      const hit = mu.expect.some(k => r.fails.some(f => f.startsWith(k)));
      rec(r.fail > 0 && hit, mu.id + ' 预期红项命中：' + mu.expect.join('/'), r.fails);
    } finally {
      restoreAll();
      note('  已还原 js/html 双 md5 一致');
    }
    await sleep(900);
  }

  // ★ 收尾必须重跑一次判据刷新 .out：台架每轮都会覆盖它，收尾不重跑则 .out 留下的是
  //   最后一个变异体的**红色**结果 ⇒ 下一轮 P265 会拿它与手册里的绿数字对账，凭空报红。
  //   （第291轮代价：P293 的 .out 被写成 17/4，P265 报「手册=21/0 盘上=17/4」。）
  note('');
  note('── 收尾：重跑判据刷新 .out ──');
  const refresh = runJudge();
  note('  刷新后 PASS=' + refresh.pass + ' FAIL=' + refresh.fail);
  rec(refresh.exit === 0 && refresh.fail === 0, 'M98 收尾重跑判据全绿 ⇒ .out 是有效结果', refresh);

  // 收尾再核一次两个文件
  const fj = md5(fs.readFileSync(SRC_JS));
  const fh = md5(fs.readFileSync(SRC_HTML));
  rec(fj === baseJs && fh === baseHtml,
      'M99 收尾双 md5 == 基线（js + html 均未被台架污染）', { fj, fh });

  note('');
  note('════════ 汇总 ════════');
  note('PASS=' + pass + '  FAIL=' + fail);
  note('EXIT=' + (fail ? 1 : 0));
  fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8');
  process.exit(fail ? 1 : 0);
})().catch(e => {
  try { restoreAll(); } catch (_) {}
  note('ERR ' + (e && e.message));
  try { fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8'); } catch (_) {}
  process.exit(1);
});
