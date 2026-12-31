#!/usr/bin/env node
/**
 * P-99-w1 — 第99轮 W1：1→2 API 时间门禁确定性自动修复
 *
 * A autoRepairTimeline 纯函数：字幕余量不足 / 一次性动作越界 → 延长宿主镜 + 平移后续时间轴；
 *   门禁验证通过；不修改入参；文本/枚举不变；幂等；移动类动作不触发。
 * B 门禁未被削弱：未修复 IR 调 validateStoryboardIR 仍报字幕余量错误；源码仍含 sp > avail + 0.05。
 * C 管线接线：autoRepairTimeline 在 validateStoryboardIR 之前；trace 含 timeline_repair；
 *   返回含 timelineFixes；server 1→2 响应含 timelineFixes；api 封装透传。
 * D 零回归：无余量问题的合法 IR 修复前后逐字节相等；语法检查通过。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { autoRepairTimeline, validateStoryboardIR } from '../js/converters/storyboard-ir.js?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };
const ROOT = path.resolve(import.meta.dirname, '..');

const irSrc = fs.readFileSync(path.join(ROOT, 'js/converters/storyboard-ir.js'), 'utf8');
const pipeSrc = fs.readFileSync(path.join(ROOT, 'js/converters/storyboard-ir-pipeline.js'), 'utf8');
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
const apiSrc = fs.readFileSync(path.join(ROOT, 'js/converters/api/story_to_storyboard.js'), 'utf8');

/** 构造同型故障 IR：5s 镜内字幕 at=4 需 3s + 一次性动作 4.5s 起持续 3s + 第2镜及后续事件 */
function makeFailingIR() {
  return {
    scene: { type: 'village' },
    characters: [
      { skin: 'hero', pos: [0, 0, 0], actions: [{ at: 6, dur: 1, actionType: 'nod' }] },
      { skin: 'guard', pos: [2, 0, 0] },
    ],
    beats: [{ at: 0, emotion: '平静', intensity: 0.4 }, { at: 7, emotion: '紧张', intensity: 0.8 }],
    shots: [
      { at: 0, dur: 5, cameraType: 'shot', shotType: 'MEDIUM', beatIndex: 0 },
      { at: 5, dur: 5, cameraType: 'shot', shotType: 'MEDIUM_CLOSE_UP', beatIndex: 1 },
    ],
    actions: [
      { at: 4.5, dur: 3, actionType: 'nod', _charIndex: 0 },
      { at: 5.5, dur: 1, actionType: 'point', _charIndex: 0 },
    ],
    subtitles: [
      { at: 4, speaker: 'A', text: '这句话一共十六个字要先说完' },
      { at: 6, speaker: 'B', text: '好。' },
    ],
  };
}

// ── A 修复有效 ──
{
  const ir = makeFailingIR();
  const before = validateStoryboardIR(ir);
  ok(before.some(e => /字幕起点过晚|台词需/.test(e)), 'A0 修复前门禁报字幕余量错误');
  const snapshot = JSON.stringify(ir);
  const rep = autoRepairTimeline(ir);
  ok(rep.fixes.length === 1 && /shot\[0\]/.test(rep.fixes[0]), `A1 命中宿主镜 shot[0]（${rep.fixes[0] || '无'}）`);
  const s0 = rep.ir.shots[0];
  // 字幕需 (4-0)+3+0.05=7.05；动作需 (4.5-0)+3+0.05=7.55 → ceil=7.6
  ok(s0.dur === 7.6, `A2 宿主镜 dur 5→7.6（实得 ${s0.dur}）`);
  const delta = 2.6;
  ok(rep.ir.shots[1].at === Math.round((5 + delta) * 10) / 10, `A3 后续镜头 at 平移 +${delta}（实得 ${rep.ir.shots[1].at}）`);
  ok(rep.ir.actions[0].at === 4.5 && rep.ir.actions[1].at === Math.round((5.5 + delta) * 10) / 10,
    'A4 宿主镜内动作不动、后续动作平移');
  ok(rep.ir.subtitles[0].at === 4 && rep.ir.subtitles[1].at === Math.round((6 + delta) * 10) / 10,
    'A5 宿主镜内字幕不提前、后续字幕平移');
  ok(rep.ir.characters[0].actions[0].at === Math.round((6 + delta) * 10) / 10, 'A6 角色内联动作同步平移');
  ok(rep.ir.beats[1].at === Math.round((7 + delta) * 10) / 10, 'A7 beats 同步平移');
  const after = validateStoryboardIR(rep.ir);
  ok(!after.some(e => /字幕起点过晚|台词需|结束 .* > 所在镜头尾/.test(e)), `A8 修复后时间类门禁错误清零（${after.join('|') || '0 错'}）`);
  ok(JSON.stringify(ir) === snapshot, 'A9 不修改入参（深拷贝）');
  ok(rep.ir.subtitles[0].text === ir.subtitles[0].text && rep.ir.actions[0].actionType === 'nod'
    && rep.ir.shots[0].cameraType === 'shot' && rep.ir.shots[0].shotType === 'MEDIUM',
    'A10 文本/枚举/顺序未被改写');
  const rep2 = autoRepairTimeline(rep.ir);
  ok(rep2.fixes.length === 0, 'A11 幂等（二次调用 0 修复）');
}

// ── B 门禁未削弱 ──
{
  const bad = makeFailingIR();
  const errs = validateStoryboardIR(bad);
  ok(errs.some(e => /subtitles\[0\].*台词需 3s.*仅余 1s|subtitles\[0\].*字幕起点过晚/.test(e)),
    `B1 直接调用 validateStoryboardIR 仍报字幕余量错误（${errs[0] || '无'}）`);
  ok(/sp > avail \+ 0\.05/.test(irSrc), 'B2 门禁原判据式 sp > avail + 0.05 保留');
  ok(/errs\.push\(`subtitles\[\$\{j\}\] 台词需/.test(irSrc), 'B3 门禁报错文案保留');
}

// ── C 管线接线 ──
{
  const iRep = pipeSrc.indexOf('autoRepairTimeline(mergedIR)');
  const iVal = pipeSrc.indexOf('conformanceErrors = validateStoryboardIR(mergedIR);');
  ok(iRep > 0 && iVal > 0 && iRep < iVal, 'C1 管线中 autoRepairTimeline 在 validateStoryboardIR 之前');
  ok(pipeSrc.includes("push('timeline_repair'"), 'C2 trace 增 timeline_repair 步骤');
  ok(/timelineFixes\s*,/.test(pipeSrc) && (pipeSrc.match(/timelineFixes\s*,/g) || []).length >= 4,
    `C3 管线返回对象带 timelineFixes（${(pipeSrc.match(/timelineFixes\s*,/g) || []).length} 处）`);
  ok(pipeSrc.includes('for (const f of _repTimeline.fixes) timelineFixes.push(f);'), 'C4 修复记录累积入 timelineFixes');
  const iSrv = serverSrc.indexOf('handleStoryToStoryboard');
  const srvSeg = serverSrc.slice(iSrv, iSrv + 22000);
  ok((srvSeg.match(/timelineFixes/g) || []).length >= 2, 'C5 server 1→2 成功与降级响应含 timelineFixes');
  ok(apiSrc.includes('timelineFixes: Array.isArray(data.timelineFixes) ? data.timelineFixes : []'), 'C6 api 封装透传 timelineFixes');
  ok(/normalizeStoryboardIR\(mergedIR\)[\s\S]{0,700}autoRepairTimeline\(mergedIR\)/.test(pipeSrc), 'C7 接入点在归一化之后');
}

// ── D 零回归 ──
{
  const legal = {
    scene: { type: 'village' },
    characters: [{ skin: 'hero', pos: [0, 0, 0] }, { skin: 'guard', pos: [2, 0, 0] }],
    beats: [{ at: 0, emotion: '平静', intensity: 0.4 }, { at: 5, emotion: '紧张', intensity: 0.8 }],
    shots: [
      { at: 0, dur: 5, cameraType: 'shot', shotType: 'MEDIUM', beatIndex: 0 },
      { at: 5, dur: 5, cameraType: 'shot', shotType: 'MEDIUM_CLOSE_UP', beatIndex: 1 },
    ],
    actions: [{ at: 0.5, dur: 2, actionType: 'nod', _charIndex: 0 }],
    subtitles: [{ at: 0.5, speaker: 'A', text: '好。' }],
  };
  const rep = autoRepairTimeline(legal);
  ok(rep.fixes.length === 0 && JSON.stringify(rep.ir) === JSON.stringify(legal), 'D1 无余量短缺的合法 IR 逐字节不变');
  const walkIR = JSON.parse(JSON.stringify(legal));
  walkIR.actions = [{ at: 4, dur: 10, actionType: 'walk', path: [[0, 0, 0], [5, 0, 0]] }];
  const repWalk = autoRepairTimeline(walkIR);
  ok(repWalk.fixes.length === 0, 'D2 移动类动作越界不触发时间轴修补（门禁豁免同口径）');
  const missDur = JSON.parse(JSON.stringify(legal));
  missDur.shots[0].dur = undefined;
  const repMiss = autoRepairTimeline(missDur);
  ok(repMiss.fixes.length === 0, 'D3 缺 dur 镜头跳过（不臆造）');
  for (const f of ['server.mjs', 'js/converters/storyboard-ir.js', 'js/converters/storyboard-ir-pipeline.js']) {
    const r = cp.spawnSync(process.execPath, ['--check', path.join(ROOT, f)], { encoding: 'utf8' });
    ok(r.status === 0, `D4 node --check ${f} 通过`);
  }
}

console.log(`\nP-99-w1: 通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
