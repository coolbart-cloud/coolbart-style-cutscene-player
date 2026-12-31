/**
 * P293-mutate · 变异台架：证明 P293 的断言会因「常驻/投放被破坏」而红
 *
 * 台架纪律（第288轮事故后定，见 MEMORY.md §7 坑 8）：
 *   1. 变异与还原都基于**运行前读入内存的原文 orig**，不使用任何历史快照。
 *   2. 每轮结束写回 orig 并核 md5；核不上立即中止。
 *   3. 台架期间禁止改源码。
 *
 * 变异点（都只改 1 行，行数中性）：
 *   M1 恢复 R-D11：7497 换成 `if (!laneNodes.length) continue;` ⇒ 0 节点时 0 条轨 ⇒ A1 应红
 *   M2 汇流图恢复 filter ⇒ 空 lane 不占位 ⇒ A7b 应红
 *   M3 点击 handler 改成永远不触发（clickx）⇒ 投放失效 ⇒ B2 应红
 *
 * 前提：5010 在跑
 * 用法：node 判据/P293-mutate.cjs
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'cut-player.html');
const NODE = process.execPath;
const OUT = path.join(__dirname, 'P293-mutate.out');

const out = [];
const note = s => { out.push(s); console.log(s); };
let pass = 0, fail = 0;
const rec = (c, l, e) => {
  if (c) { pass++; note('PASS  ' + l); }
  else { fail++; note('FAIL  ' + l + (e !== undefined ? '  →  ' + JSON.stringify(e) : '')); }
};
const md5 = buf => crypto.createHash('md5').update(buf).digest('hex');

const orig = fs.readFileSync(SRC, 'utf8');
const origMd5 = md5(Buffer.from(orig, 'utf8'));
note('基线 md5=' + origMd5 + '  行数=' + orig.split('\n').length);

function restore() {
  fs.writeFileSync(SRC, orig, 'utf8');
  const now = md5(fs.readFileSync(SRC));
  if (now !== origMd5) throw new Error('还原失败 md5 不一致 ' + now + ' != ' + origMd5);
}

function runJudge() {
  const r = spawnSync(NODE, [path.join(__dirname, 'P293-cam-lane-resident.cjs')], { encoding: 'utf8', timeout: 180000 });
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
    id: 'M1',
    desc: '恢复 R-D11（空 lane 直接 continue）',
    from: '    // 第290轮：F 轨常驻——空 lane 也渲染（供投放），不再 continue；R-D11「只渲染有节点的 lane」由此推翻。',
    to: '    if (!laneNodes.length) continue;',
    expect: ['A1'],
  },
  {
    id: 'M2',
    desc: '汇流图恢复「只展开有节点的 lane」',
    from: '  const camLanes = [0, 1, 2, 3, 4];',
    to: '  const camLanes = [0, 1, 2, 3, 4].filter(k => player.cameraTrack.nodes.some(n => (n.lane ?? 0) === k));',
    expect: ['A7b'],
  },
  {
    id: 'M3',
    desc: '空轨点击 handler 永不触发（click → clickx）',
    from: 'camBody.addEventListener(\'click\', (e) => { if (e.target !== camBody) return; const rc = camBody.getBoundingClientRect();',
    to: 'camBody.addEventListener(\'clickx\', (e) => { if (e.target !== camBody) return; const rc = camBody.getBoundingClientRect();',
    expect: ['B2'],
  },
];

(async () => {
  const base = runJudge();
  note('M0 基线（未变异）：PASS=' + base.pass + ' FAIL=' + base.fail + ' exit=' + base.exit);
  rec(base.exit === 0 && base.fail === 0, 'M0 未变异时全绿（否则台架无意义）', base);

  for (const mu of MUTANTS) {
    note('');
    note('── ' + mu.id + ' ' + mu.desc + ' ──');
    const i = orig.indexOf(mu.from);
    if (i < 0) { rec(false, mu.id + ' 锚点未命中（源码改动后需重锚）'); continue; }
    const mutated = orig.slice(0, i) + mu.to + orig.slice(i + mu.from.length);
    if (mutated === orig) { rec(false, mu.id + ' 变异后与原文相同（自证式无效变异）'); continue; }
    if (mutated.split('\n').length !== orig.split('\n').length) { rec(false, mu.id + ' 行数变了（会连带三钉漂移）'); continue; }
    fs.writeFileSync(SRC, mutated, 'utf8');
    try {
      const r = runJudge();
      note('  结果 PASS=' + r.pass + ' FAIL=' + r.fail + ' exit=' + r.exit);
      if (r.fails.length) note('  红项：' + r.fails.join(' | '));
      const hit = mu.expect.some(k => r.fails.some(f => f.startsWith(k)));
      rec(r.fail > 0 && hit, mu.id + ' 预期红项命中：' + mu.expect.join('/'), r.fails);
    } finally {
      restore();
      note('  已还原，md5=' + origMd5);
    }
  }

  // ★ 收尾必须重跑一次判据刷新 .out：台架每轮都会覆盖它，收尾不重跑则 .out 留下的是
  //   最后一个变异体的**红色**结果 ⇒ 下一轮 P265 会拿它与手册里的绿数字对账，凭空报红。
  //   （第291轮代价：P293 的 .out 被写成 17/4，P265 报「手册=21/0 盘上=17/4」。）
  note('');
  note('── 收尾：重跑判据刷新 .out（否则 .out 是最后一个变异体的结果）──');
  const refresh = runJudge();
  note('  刷新后 PASS=' + refresh.pass + ' FAIL=' + refresh.fail);
  rec(refresh.exit === 0 && refresh.fail === 0, 'M98 收尾重跑判据全绿 ⇒ .out 是有效结果', refresh);

  const finalMd5 = md5(fs.readFileSync(SRC));
  rec(finalMd5 === origMd5, 'M99 收尾 md5 == 基线（源码未被台架污染）', { finalMd5, origMd5 });

  note('');
  note('════════ 汇总 ════════');
  note('PASS=' + pass + '  FAIL=' + fail);
  note('通过 ' + pass + ' / 失败 ' + fail);
  note('EXIT=' + (fail ? 1 : 0));
  fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8');
  process.exit(fail ? 1 : 0);
})().catch(e => {
  try { restore(); } catch (_) {}
  note('ERR ' + (e && e.message));
  try { fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8'); } catch (_) {}
  process.exit(1);
});
