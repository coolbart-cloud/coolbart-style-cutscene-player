#!/usr/bin/env node
/**
 * _probe_anchor_bridge.mjs — 「镜头锚点」在宏语言各环节的桥接实测（只读探针）
 *
 * 目的：回答四个问题，全部用现网代码作答，不猜。
 *   Q1 宏语言语法层：anchor= 能不能被解析 / 再序列化？（7 种镜头类型逐一）
 *   Q2 编译层 macroToTimeline：anchor 有没有被搬进 timeline 事件？（逐类型列字段）
 *   Q3 执行层语义：resolveShotPose 在 anchor 有无时 lookAt 差多少（数值证据）
 *   Q4 数据层：12 个预设的镜头行里到底有没有 anchor？
 *
 * 用法：node 判据/_probe_anchor_bridge.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseMacroLanguage, macroToTimeline } from '../js/macro-system.js?v=202612292140';
import { resolveShotPose, ANCHOR_GROUPS, ANCHOR_DEFAULT_SHOT } from '../js/cinematic-grammar.js?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const out = [];
const p = (...a) => { out.push(a.join(' ')); };

const HEAD = `[场景]
type=plains

[人物A]
skin=hero pos=0,15,0
0.5: idle dur=20

[人物B]
skin=guard pos=3,15,0
0.5: idle dur=20
`;

// 7 类镜头各写一行，全部带 anchor=head（follow 用 target=）
const CAM = `[镜头]
0: cut shot=close_up subject=A anchor=head
2: shot shot=medium subject=A anchor=head
4: rig rig=arc subject=A anchor=head dur=3
6: orbit center=0,16,0 radius=10 height=8 dur=2 anchor=head
8: move to=0,18,0 dur=2 anchor=head
10: follow target=A offset=8,6,8 anchor=head
12: converge group=A,B duration=2 anchor=head
`;

const macro = parseMacroLanguage(HEAD + CAM);

p('=== Q1 解析层：parseCameraLine 是否保住 anchor ===');
p('点位  type      解析出的 cam.anchor');
for (const c of macro.camera) {
  p(String(c.time).padEnd(6), String(c.type).padEnd(9), String(c.anchor ?? '(无)'));
}

p('');
p('=== Q2 编译层：macroToTimeline 事件里有没有 anchor ===');
const events = macroToTimeline(macro);
const camEvents = events.filter(e => String(e.action.type).startsWith('camera_') || e.action.type === 'camera_setup');
p('事件 type            action.anchor   其余键');
for (const e of camEvents) {
  const a = e.action;
  const keys = Object.keys(a).filter(k => !['type', 'time'].includes(k)).join(',');
  p(String(a.type).padEnd(20), String(a.anchor ?? '(丢失)').padEnd(15), keys);
}

p('');
p('=== Q3 执行层：resolveShotPose 的 anchor 数值效应（subject 世界位 x=0,z=0）===');
// 模拟一个人物：锚点 head 在 y=21.8，full（bodyPivot）在 y=19.4 —— 取自实际骨骼相对脚底的量级
const subjNoAnchor = { x: 0, z: 0, y: 15 };
const subjHead = { x: 0, z: 0, y: 15, _anchor: { x: 0, y: 21.8, z: 0 } };
for (const shot of ['wide', 'medium', 'close_up']) {
  const a = resolveShotPose(shot, subjNoAnchor, null, 0, 'level', null, null, null);
  const b = resolveShotPose(shot, subjHead, null, 0, 'level', 'head', null, null);
  const dy = (b.lookAt[1] - a.lookAt[1]).toFixed(2);
  p(`${shot.padEnd(9)} 无锚点 lookAt.y=${a.lookAt[1].toFixed(2)}   anchor=head lookAt.y=${b.lookAt[1].toFixed(2)}   Δ=${dy}`);
  p(`          机位 pos: 无锚点 ${a.pos.map(v => v.toFixed(2)).join(',')}  →  anchor=head ${b.pos.map(v => v.toFixed(2)).join(',')}`);
}

p('');
p('=== Q4 数据层：12 预设镜头行里的 anchor ===');
const presetDir = path.join(ROOT, '过期/旧预设冗余-20261228/presets/cinematic');
const files = fs.readdirSync(presetDir).filter(f => f.endsWith('.mjs') && f !== 'index.mjs');
let totalCam = 0, totalAnchor = 0;
for (const f of files) {
  const txt = fs.readFileSync(path.join(presetDir, f), 'utf8');
  const camLines = txt.split(/\r?\n/).filter(l => /^\s*\d+(\.\d+)?:\s*(cut|shot|rig|orbit|move|follow|converge|group)\b/.test(l));
  const withAnchor = camLines.filter(l => /\banchor\s*=/.test(l));
  totalCam += camLines.length; totalAnchor += withAnchor.length;
  p(`${f.padEnd(34)} 镜头行=${String(camLines.length).padStart(3)}  带 anchor=${withAnchor.length}`);
}
p(`合计：镜头行 ${totalCam}，带 anchor ${totalAnchor}`);

p('');
p('=== 补充：锚点表与骨骼表规模 ===');
p('ANCHOR_GROUPS =', Object.keys(ANCHOR_GROUPS).length, '· ANCHOR_DEFAULT_SHOT =', Object.keys(ANCHOR_DEFAULT_SHOT).length);

console.log(out.join('\n'));
