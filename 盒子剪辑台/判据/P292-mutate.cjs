/**
 * P292-mutate · 变异台架：证明 P292 的断言真的会因为「优先级规则被破坏」而红
 *
 * 台架纪律（第288轮事故后定，见 MEMORY.md §7 坑 8）：
 *   1. 变异与还原都基于**运行前读入内存的原文 orig**，不用任何历史快照。
 *   2. 每轮结束后把源码写回 orig，并核 md5 == 基线；核不上立即中止。
 *   3. 台架期间禁止改源码（否则会被还原覆盖）。
 *
 * 变异点（都在 `_orderCameraEvents` / `_buildPlayMacro` 内）：
 *   M1 attachTo 分支恒返回 50 ⇒ 人物之间不再分层 ⇒ A1 应红
 *   M2 copyOf/lane 分支恒返回 0 ⇒ F 层掉到人物之下 ⇒ B2 应红
 *   M3 去掉 sort ⇒ 回到 tracks[] 铺平顺序（默认 C 赢）⇒ A1 应红
 *
 * 前提：5010 在跑
 * 用法：node 判据/P292-mutate.cjs
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'js', 'cut-player.js');
const NODE = process.execPath;
const OUT = path.join(__dirname, 'P292-mutate.out');
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
  const r = spawnSync(NODE, [path.join(__dirname, 'P292-camera-priority.cjs')], { encoding: 'utf8', timeout: 180000 });
  const txt = (r.stdout || '') + (r.stderr || '');
  const m = txt.match(/PASS=(\d+)\s+FAIL=(\d+)/);
  return {
    exit: r.status,
    pass: m ? +m[1] : null,
    fail: m ? +m[2] : null,
    fails: txt.split('\n').filter(l => l.startsWith('FAIL')).map(l => l.replace(/^FAIL\s+/, '').slice(0, 90)),
  };
}

const MUTANTS = [
  {
    id: 'M1',
    desc: 'attachTo 分支恒返 50（人物之间不再分层）',
    from: 'const idx = tracks.findIndex(t => (t.nodes || []).some(nd => nd && nd.id === c.attachTo));\n        return 10 + (n - Math.max(idx, 0));',
    to: 'const idx = tracks.findIndex(t => (t.nodes || []).some(nd => nd && nd.id === c.attachTo));\n        return 50;',
    expect: ['A1'],
  },
  {
    id: 'M2',
    desc: 'F 层分支恒返 0（副本掉到人物之下）',
    from: 'if (c.copyOf || (Number.isFinite(lane) && lane > 0)) return 100 + (Number.isFinite(lane) ? lane : 0);',
    to: 'if (c.copyOf || (Number.isFinite(lane) && lane > 0)) return 0;',
    // 注意：这个变异**杀不掉 B2**——F 层全压到 0 后 F1~F4 之间退化为插入顺序，
    // 而 F4 本来就是最后插入的，观感上仍是 F4 赢。真杀人靠 B1（基准不再可区分）与 B3。
    expect: ['B1', 'B3'],
  },
  {
    id: 'M4',
    desc: 'lane 反序（F1 变成最高）⇒ 这是唯一能证明 B2 非空的变异',
    from: 'if (c.copyOf || (Number.isFinite(lane) && lane > 0)) return 100 + (Number.isFinite(lane) ? lane : 0);',
    to: 'if (c.copyOf || (Number.isFinite(lane) && lane > 0)) return 100 + (4 - (Number.isFinite(lane) ? lane : 0));',
    expect: ['B2'],
  },
  {
    id: 'M3',
    desc: '删掉 sort（回到 tracks[] 铺平顺序）',
    from: '.sort((a, b) => (a.t - b.t) || (a.r - b.r) || (a.i - b.i))',
    to: '.sort((a, b) => a.i - b.i)',
    expect: ['A1'],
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
    await sleep(200);
  }

  // 收尾再核一次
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
  note('EXIT=' + (fail ? 1 : 0));
  fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8');
  process.exit(fail ? 1 : 0);
})().catch(e => {
  try { restore(); } catch (_) {}
  note('ERR ' + (e && e.message));
  try { fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8'); } catch (_) {}
  process.exit(1);
});
