#!/usr/bin/env node
/**
 * P-100-w3 — 第100轮 W3：walk/run 镜随行（autoFollowWalkCuts → relation=follows）
 *
 * A 命中：主体在镜窗内有 walk（位移 >0.5 格）的静态 cut 行追加 relation=follows；
 *   静态主体 / 已带 relation= / copyOf= / over= / *_end= / rig= / moves= 的行一概不动。
 * B 幂等：二次调用逐字节不变。
 * C 边界：无 dur= 的镜不判；位移 ≤0.5 的短移不动；空/非法输入原样返回。
 * D 零回归锚：执行层 camera_cut 的 follows/leads 分支与 orbitalFollow 分支仍存在
 *   （生成侧只补参数，不改引擎）。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { autoFollowWalkCuts } from '../js/converters/local/_nid-group.mjs?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); } };
const ROOT = path.resolve(import.meta.dirname, '..');

const FIX = [
  '[场景]', 'type=plains', '',
  '[镜头]',
  '6: cut shot=medium_wide subject=A lens=natural_35mm dur=4',                       // 命中：A 6→8 走 5.66 格
  '10: cut shot=medium_close subject=A lens=portrait_compression dur=4',             // 不动：镜窗内 A 无 walk
  '12: cut shot=medium subject=B dur=4',                                             // 不动：B 无 walk
  '20: cut shot=medium_wide subject=A dur=4 relation=follows',                       // 不动：已声明
  '30: cut shot=medium subject=C dur=4 relation=follows',                            // 不动：已声明
  '', '[人物A]', 'skin=hero pos=-4,15,0', '6: walk nid=n003 path=-4,15,0;0,15,4 speed=2.83 dur=2 face_start=0 face_end=0', '',
  '[人物B]', 'skin=guard pos=4,15,0', '32: walk nid=n010 path=4,15,0;4.2,15,0 speed=1 dur=1', '',
].join('\n');

// ── A 命中与不动 ──
{
  const r = autoFollowWalkCuts(FIX);
  const lines = r.text.split('\n');
  const l6 = lines.find(l => l.startsWith('6: '));
  ok(/\brelation=follows\b/.test(l6), 'A1 walk 镜（6s subject=A）追加 relation=follows', l6);
  ok(lines.filter(l => /\brelation=follows\b/.test(l)).length === 3,
    'A2 仅既有 1 条 + 新增 1 条（10/12 不动）', JSON.stringify(lines.filter(l => /relation/.test(l))));
  ok(!/10: .*relation/.test(r.text) && !/12: .*relation(?!.*already)/.test(r.text.split('\n').find(l => l.startsWith('12: ')) || ''),
    'A3 静态主体镜不动');
  ok(!l6.includes('copyOf='), 'A4 命中行无 copyOf（副本行不进该通道）');
  ok(JSON.stringify(r.changes) === JSON.stringify([{ time: 6, subject: 'A' }]),
    'A5 changes 记账正确', JSON.stringify(r.changes));
}

// ── B 幂等 ──
{
  const r1 = autoFollowWalkCuts(FIX);
  const r2 = autoFollowWalkCuts(r1.text);
  ok(r2.text === r1.text && r2.changes.length === 0, 'B1 二次调用逐字节不变且 0 改动');
}

// ── C 边界 ──
{
  // 副本行 / 过肩 / 尾机位 / rig / moves 一律不动
  const FIX2 = [
    '[场景]', 'type=plains', '',
    '[镜头]',
    '6: cut shot=medium_wide subject=A dur=4 copyOf=n003 lane=1',
    '7: cut shot=OVER_SHOULDER subject=B over=A dur=4',
    '8: cut shot=medium_wide subject=A dur=4 az_end=0 dist_end=3 elev_end=0',
    '9: cut shot=medium_wide subject=A dur=4 rig=dolly_in',
    '10: cut shot=medium_wide subject=A dur=4 moves=1',
    '', '[人物A]', 'skin=hero pos=-4,15,0', '6: walk nid=n003 path=-4,15,0;0,15,4 speed=2.83 dur=2', '',
  ].join('\n');
  const r = autoFollowWalkCuts(FIX2);
  ok(r.changes.length === 0, 'C1 副本/过肩/尾机位/rig/moves 行全不动', JSON.stringify(r.changes));
  // 无 dur 不判 + 短移不动
  const FIX3 = [
    '[场景]', 'type=plains', '',
    '[镜头]',
    '6: cut shot=medium_wide subject=A',
    '7: cut shot=medium subject=B dur=4',
    '', '[人物A]', 'skin=hero pos=-4,15,0', '6: walk nid=n003 path=-4,15,0;0,15,4 speed=2.83 dur=2', '',
    '[人物B]', 'skin=guard pos=4,15,0', '7: walk nid=n010 path=4,15,0;4.2,15,0 speed=1 dur=1', '',
  ].join('\n');
  const r3 = autoFollowWalkCuts(FIX3);
  ok(r3.changes.length === 0, 'C2 无 dur 的镜不判、位移 ≤0.5 的短移不动', JSON.stringify(r3.changes));
  ok(autoFollowWalkCuts('').text === '' && autoFollowWalkCuts(null).text === null, 'C3 空输入原样返回');
}

// ── D 零回归锚（执行层两通道仍在） ──
{
  const cin = fs.readFileSync(path.join(ROOT, 'js/cinematic.js'), 'utf8');
  ok(/action\.relation === 'follows' \|\| action\.relation === 'leads'/.test(cin),
    'D1 执行层 relation=follows/leads → cameraCtrl.follow 通道存在');
  ok(/cutHasEndPose \|\| action\.rig/.test(cin) && /orbitalFollow\(/.test(cin),
    'D2 执行层尾机位/rig → orbitalFollow 通道存在');
}

console.log(`\nP-100-w3-walk-cut-follow：${passN}/${passN + failN}` + (failN ? `　红 ${failN}` : '　全绿'));
process.exit(failN ? 1 : 0);
