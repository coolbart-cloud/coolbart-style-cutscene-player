/**
 * P291-mutate · 「位置口径」判据的变异自检
 *
 * 证明 P291 里那些断言真的会红（「加了用例」≠「用例有效」）。
 *   M1  isConvergeAction 不再传入动作时刻（退回只读出生点）
 *       → 期望 A1/A4/D1/D2/E1/E3 红：位置口径退回旧行为
 *   M2  _trackPosAt 去掉「时刻上界」，恒取该轨最后一个动作
 *       → 期望 E1 红：t=1 的动作被 t=6 的远位置覆盖 ⇒ 证明「按时刻」是被断言盯住的
 *
 * 台架纪律（MEMORY §铁律 11）：跑前备份、跑后核 md5 还原；期间不得改源码。
 * 用法：node 判据/P291-mutate.cjs      前提 5010 在跑
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'js', 'cut-player.js');
const PROBE = path.join(__dirname, 'P291-converge-pos-at.cjs');
const OUT = path.join(__dirname, 'P291-mutate.out');

const orig = fs.readFileSync(FILE, 'utf8');
const origMd5 = require('node:crypto').createHash('md5').update(orig).digest('hex');

const MUTATIONS = [
  {
    id: 'M1',
    desc: 'juge 不再传时刻：_convergeGroupRadius(C, actionNode.time) → _convergeGroupRadius(C)',
    from: '    const r = this._convergeGroupRadius(C, actionNode.time);  // 【B 口径】按该动作时刻取位，不再只读出生点',
    to:   '    const r = this._convergeGroupRadius(C);',
    expectRed: ['A1 ', 'A4 ', 'E1 ', 'F1 '],
    // D1/D2 只断言「画面」，不随口径翻转：它们的作用是与 A 组配对，
    //   证明画面侧本来就那样、翻转的只是判定侧 ⇒ 两边同源。不许当成预期红项。
  },
  {
    id: 'M2',
    desc: '_trackPosAt 去掉时刻上界（恒取最后一个动作）',
    from: '      if (!Number.isFinite(n.time) || n.time > atTime) continue;',
    to:   '      if (!Number.isFinite(n.time)) continue;',
    expectRed: ['E1 ', 'E3 '],
  },
];

const out = [];
const note = s => { out.push(s); console.log(s); };

let ok = 0, bad = 0;
const rec = (c, l, e) => { if (c) { ok++; note('PASS  ' + l); } else { bad++; note('FAIL  ' + l + (e !== undefined ? '  →  ' + JSON.stringify(e) : '')); } };

note('# P291-mutate · 源文件 md5 基线 = ' + origMd5);

for (const m of MUTATIONS) {
  note('');
  note('══ ' + m.id + ' ' + m.desc + ' ══');
  if (!orig.includes(m.from)) {
    rec(false, m.id + '0 变异锚点未命中（源码已变，须先更新台架）', m.from.slice(0, 60));
    continue;
  }
  const mutated = orig.replace(m.from, m.to);
  if (mutated === orig) { rec(false, m.id + '0 替换未生效'); continue; }
  fs.writeFileSync(FILE, mutated, 'utf8');
  const md5m = require('node:crypto').createHash('md5').update(fs.readFileSync(FILE)).digest('hex');
  note('  变异后 md5 = ' + md5m + '（≠ 基线 ' + (md5m !== origMd5) + '）');

  try {
    const r = spawnSync(process.execPath, [PROBE], { encoding: 'utf8', timeout: 600000 });
    const txt = (r.stdout || '') + '\n' + (r.stderr || '');
    const fails = txt.split(/\r?\n/).filter(l => l.startsWith('FAIL')).join(' | ');
    const m2 = txt.match(/PASS=(\d+)\s+FAIL=(\d+)/);
    note('  探针 EXIT=' + r.status + '  PASS/FAIL=' + (m2 ? m2[1] + '/' + m2[2] : '(未打印)'));
    if (fails) note('  红项: ' + fails);

    rec(r.status !== 0, m.id + '1 变异后判据整体变红（EXIT≠0）', r.status);
    for (const tag of m.expectRed) {
      rec(txt.includes('FAIL  ' + tag), m.id + '2 预期红项命中：' + tag.trim(), tag);
    }
  } finally {
    fs.writeFileSync(FILE, orig, 'utf8');
    const back = require('node:crypto').createHash('md5').update(fs.readFileSync(FILE)).digest('hex');
    rec(back === origMd5, m.id + '9 还原后 md5 == 基线（未被台架污染）', { back, origMd5 });
  }
}

// M98 收尾：重跑判据刷新 .out（否则 .out 是最后一个变异体的红结果）
note('');
note('── M98 收尾：重跑判据刷新 .out ──');
{
  const refresh = spawnSync(process.execPath, [PROBE], { encoding: 'utf8', timeout: 600000 });
  const rt = refresh.stdout || '';
  const m2 = rt.match(/PASS=(\d+)\s+FAIL=(\d+)/);
  note('  刷新后 PASS/FAIL = ' + (m2 ? m2[1] + '/' + m2[2] : '(未打印)'));
  rec(refresh.status === 0 && m2 && m2[2] === '0', 'M98 收尾重跑判据全绿 ⇒ .out 是有效结果', { exit: refresh.status, pf: m2 ? m2[1] + '/' + m2[2] : null });
}

note('');
note('════════ 汇总 ════════');
note(`PASS=${ok}  FAIL=${bad}`);
note(bad === 0 ? 'EXIT=0' : 'EXIT=1');
fs.writeFileSync(OUT, out.join('\n') + '\n', 'utf8');
process.exit(bad === 0 ? 0 : 1);
