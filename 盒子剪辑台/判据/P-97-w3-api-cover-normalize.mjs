#!/usr/bin/env node
/**
 * P-97-w3 — 工单 W3：故事→分镜（API）覆盖标记校验归一（extras 绕过 + 渲染纵深防御）
 * ============================================================================
 * A extras 合法 → 收进 out.extras、渲染「覆盖1/2」、无覆盖告警 note。
 * B extras 非法（5/2、0/2、1/1、小数）→ 不进 extras、note「覆盖标记非法」、渲染无「覆盖」。
 * C 顶层合法 + extras 非法 → 顶层优先（合法）且渲染合法后缀。
 * D 顶层非法 + extras 合法 → 顶层给值即优先（非法）→ 丢弃 + note（不拼半对）。
 * E 渲染守卫（跳过 normalize 手工喂非法 extras）→ 不写后缀；合法 extras → 正常后缀 + parseShotLine 读回。
 * F 零回归：无 cover 渲染与 .bak96 逐字节相同。
 *
 * sideEffect none（临时副本 finally 删除），纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612152151';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };
const warn = console.warn; console.warn = () => {};

const sbir = await imp('js/converters/storyboard-ir.js');
const ta = await imp('js/translation-agent.js');

const baseIR = (act) => ({
  scene: { type: 'plains' }, beats: [{ at: 0, emotion: '平静' }],
  characters: [{ skin: 'hero', pos: [0, 15, 0], actions: [Object.assign({ at: 0.2, actionType: 'wave', dur: 2.5 }, act)] }],
  actions: [], subtitles: [],
  shots: [{ at: 0, dur: 3, cameraType: 'cut', shotType: 'WIDE' }],
});
const probe = (act) => {
  const { ir, notes } = sbir.normalizeStoryboardIR(baseIR(act));
  const a = ir.characters[0].actions[0];
  return { extras: a.extras || null, coverNote: notes.filter(n => n.includes('覆盖标记非法')) };
};

// ── A extras 合法 ──
{
  const r = probe({ extras: { coverIndex: 1, coverTotal: 2 } });
  ok(r.extras && r.extras.coverIndex === 1 && r.extras.coverTotal === 2, 'A extras 合法收进 out.extras');
  ok(r.coverNote.length === 0, 'A 无覆盖告警 note');
  const txt = sbir.renderFreeformStoryboard(sbir.normalizeStoryboardIR(baseIR({ extras: { coverIndex: 1, coverTotal: 2 } })).ir);
  ok(/覆盖1\/2/.test(txt), 'A 渲染含 覆盖1/2');
}

// ── B extras 非法 ──
{
  for (const [label, act] of [['5/2', { extras: { coverIndex: 5, coverTotal: 2 } }],
    ['0/2', { extras: { coverIndex: 0, coverTotal: 2 } }],
    ['1/1', { extras: { coverIndex: 1, coverTotal: 1 } }],
    ['1.5/2', { extras: { coverIndex: 1.5, coverTotal: 2 } }]]) {
    const r = probe(act);
    ok(!(r.extras && (r.extras.coverIndex != null || r.extras.coverTotal != null)), `B extras ${label}：不进 extras`);
    ok(r.coverNote.length === 1 && r.coverNote[0].includes('已丢弃'), `B extras ${label}：note 含「覆盖标记非法…已丢弃」`);
  }
  // 字符串数字 "2" 经 num() 归一仍合法（工单 §6）
  const r = probe({ extras: { coverIndex: '1', coverTotal: '2' } });
  ok(r.extras && r.extras.coverIndex === 1 && r.extras.coverTotal === 2, 'B 字符串数字 "1"/"2" 经 num 归一后合法');
}

// ── C 顶层合法 + extras 非法 → 顶层优先 ──
{
  const r = probe({ coverIndex: 2, coverTotal: 2, extras: { coverIndex: 5, coverTotal: 2 } });
  ok(r.extras && r.extras.coverIndex === 2 && r.extras.coverTotal === 2, 'C 顶层合法优先，extras 非法被忽略');
  ok(r.coverNote.length === 0, 'C 无 note（顶层合法）');
}

// ── D 顶层非法 + extras 合法 → 丢弃 + note ──
{
  const r = probe({ coverIndex: 0, coverTotal: 2, extras: { coverIndex: 1, coverTotal: 2 } });
  ok(!(r.extras && (r.extras.coverIndex != null || r.extras.coverTotal != null)), 'D 顶层非法优先 → 全部丢弃（不拼半对）');
  ok(r.coverNote.length === 1, 'D 有 note');
}

// ── E 渲染守卫 ──
{
  const badRaw = baseIR({});
  badRaw.characters[0].actions[0].extras = { coverIndex: 5, coverTotal: 2 };
  const badTxt = sbir.renderFreeformStoryboard(badRaw);
  ok(!badTxt.includes('覆盖'), 'E 手工非法 extras：渲染无覆盖后缀（纵深防御第二道闸）');

  const goodRaw = baseIR({});
  goodRaw.characters[0].actions[0].extras = { coverIndex: 1, coverTotal: 2 };
  const goodTxt = sbir.renderFreeformStoryboard(goodRaw);
  ok(/覆盖1\/2/.test(goodTxt), 'E 手工合法 extras：渲染正常后缀');
  const line = goodTxt.split('\n').find(l => l.startsWith('镜头1'));
  const p = ta.parseShotLine(line);
  ok(p && p.actionDuration === 2.5 && p.sliceIndex === 1 && p.sliceTotal === 2, 'E parseShotLine 读回 2.5 / 1/2');
}

// ── F 零回归 ──
{
  const plainIR = {
    scene: { type: 'plains', mood: '平静' }, beats: [{ at: 0, emotion: '平静' }],
    characters: [{ skin: 'hero', pos: [0, 15, 0], actions: [{ at: 0.2, actionType: 'wave', dur: 2.5 }] }],
    actions: [], subtitles: [{ at: 0.5, speaker: 'A', text: '你好' }],
    shots: [{ at: 0, dur: 3, cameraType: 'cut', shotType: 'WIDE', subject: 'A' }],
  };
  // 无 cover → 与 .bak96（第96轮改前）逐字节相同
  const tmp96 = path.join(ROOT, 'js', 'converters', `_tmp-ir-bak96-${process.pid}.mjs`);
  let bak96 = null;
  try {
    fs.copyFileSync(path.join(ROOT, 'js', 'converters', 'storyboard-ir.js.bak96'), tmp96);
    bak96 = await import('file://' + tmp96.replace(/\\/g, '/'));
  } finally {
    try { fs.unlinkSync(tmp96); } catch { /* ignore */ }
  }
  if (bak96) {
    ok(sbir.renderFreeformStoryboard(structuredClone(plainIR)) === bak96.renderFreeformStoryboard(structuredClone(plainIR)),
      'F 无 cover 渲染与 .bak96 逐字节相同');
  } else {
    ok(false, 'F .bak96 临时副本导入失败');
  }
  // 顶层合法 cover → 与 .bak97（第96轮部署态）逐字节相同
  //（.bak96 早于第96轮 W3-C 收集逻辑，顶层 cover 在 bak96 本就不进 extras，不作锚）
  const covIR = structuredClone(plainIR);
  covIR.characters[0].actions[0].coverIndex = 1; covIR.characters[0].actions[0].coverTotal = 2;
  const tmp97 = path.join(ROOT, 'js', 'converters', `_tmp-ir-bak97-${process.pid}.mjs`);
  let bak97 = null;
  try {
    fs.copyFileSync(path.join(ROOT, 'js', 'converters', 'storyboard-ir.js.bak97'), tmp97);
    bak97 = await import('file://' + tmp97.replace(/\\/g, '/'));
  } finally {
    try { fs.unlinkSync(tmp97); } catch { /* ignore */ }
  }
  if (bak97) {
    const n1 = sbir.normalizeStoryboardIR(structuredClone(covIR));
    const n0 = bak97.normalizeStoryboardIR(structuredClone(covIR));
    ok(n1.ir.characters[0].actions[0].extras?.coverIndex === 1
      && n0.ir.characters[0].actions[0].extras?.coverIndex === 1,
      'F 顶层合法 cover：normalize 收集与 .bak97 一致');
    ok(sbir.renderFreeformStoryboard(n1.ir) === bak97.renderFreeformStoryboard(n0.ir),
      'F 顶层合法 cover 渲染与 .bak97 逐字节相同');
  } else {
    ok(false, 'F .bak97 临时副本导入失败');
  }
}

console.warn = warn;
console.log(`\n结果：${passN} 过 / ${failN} 败`);
process.exit(failN ? 1 : 0);
