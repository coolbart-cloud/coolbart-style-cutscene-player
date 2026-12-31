#!/usr/bin/env node
/**
 * P-action-card-status-dot.mjs — 汇流图动作卡三色状态点（第51轮）。≥10 断言。
 *
 * 守什么：
 *   · 单一真源函数 cardStatusOf(player, node) 存在，且只此一处判定绿/黄/红。
 *   · 它读的是真实字段：poseKeyframes（replaceNodeWithPose 成功标志）、
 *     previewStart/previewEnd（桥成功替换随附缩略图）、importedOverrides(node.id)（手动导入图）。
 *   · 红点是预留状态位（_importFailed），不新造成功字段。
 *   · 渲染侧用 createElementNS('circle') 注入圆点，r=4（直径 8px），data-status-dot 带颜色，
 *     pointer-events:none 不拦拖拽。
 *   · 圆点只出现在人物轨卡片渲染块（player.tracks.forEach），机位卡（cameraTrack 独立循环）无点。
 *
 * 静态断言用「文件、正则、命中次数」，不用行号（rule 8）。
 * 动态断言把 cardStatusOf 源码抽出来 eval，喂 mock 节点验证三色分支。
 * D 组（第60轮）守替换收口：replaceNodeWithMovement/Fixed 必须清 pose 来源残留
 * （poseKeyframes/previewStart/previewEnd），replaceNodeWithPose 的 preview 必须无条件写；
 * 行为断言抽真实方法体实调，变异自证判别力。本组不引用 cardStatusOf（独立口径）。
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { getActionMeta as realGetActionMeta } from '../js/node-registry.js?v=202612292140';   // 第61轮：D 组沙箱注入真函数（方法体新增 stance 派生依赖）

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(DIR, '..');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, detail = '') {
  if (cond) { pass++; process.stdout.write(`  ✓ ${msg}\n`); }
  else { fail++; failures.push(msg); process.stdout.write(`  ✗ ${msg}${detail ? ' — ' + detail : ''}\n`); }
}
function extract(filePath, regex) {
  const src = readFileSync(path.join(ROOT, filePath), 'utf8');
  const re = new RegExp(regex, 'g');
  const hits = [];
  let m;
  while ((m = re.exec(src))) hits.push(m[0]);
  return hits;
}
const html = readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');

// ════════════════════════════════════════════════════════════
console.log('\n── A 单一真源函数 cardStatusOf 存在且读真实字段 ──');
{
  ok(/function\s+cardStatusOf\s*\(\s*player\s*,\s*node\s*\)/.test(html),
    'A1 cardStatusOf(player, node) 函数声明存在');
  ok(/window\.cardStatusOf\s*=\s*cardStatusOf/.test(html),
    'A2 window.cardStatusOf 已挂出（供验收脚本）');
  // 抽取函数体做动态验证
  const mm = html.match(/function\s+cardStatusOf\s*\(player,\s*node\)\s*\{([\s\S]*?)\n\}/);
  ok(!!mm, 'A3 能抽出 cardStatusOf 函数体');
  if (mm) {
    const body = mm[1];
    ok(/node\.poseKeyframes/.test(body), 'A4 函数体读 node.poseKeyframes（pose 替换成功标志）');
    ok(/node\.previewStart/.test(body) && /node\.previewEnd/.test(body),
      'A5 函数体读 node.previewStart/previewEnd（桥替换随附缩略图）');
    ok(/importedOverrides\s*\(\s*node\.id\s*\)/.test(body),
      'A6 函数体调 importedOverrides(node.id)（手动导入图真源）');
    ok(/_importFailed/.test(body), 'A7 红点走预留位 _importFailed（不新造成功字段）');
    // 动态验证：用 stub 的 importedOverrides 把函数跑起来
    const fakeImported = { value: null };
    const importedOverrides = () => fakeImported.value;
    const factory = new Function('importedOverrides', `function cardStatusOf(player, node) {${body}\n return 'yellow';\n}; return cardStatusOf;`);
    const fn = factory(importedOverrides);
    ok(fn({}, {}) === 'yellow', 'A8 空节点 → yellow（原始动作）');
    ok(fn({}, { poseKeyframes: [{ joints: {} }] }) === 'green',
      'A9a poseKeyframes 非空 → green');
    ok(fn({}, { previewStart: 'data:,' }) === 'green',
      'A9b previewStart 在 → green');
    fakeImported.value = { head: { entry: {}, img: {} }, tail: null };
    ok(fn({}, {}) === 'green', 'A9c importedOverrides 命中 → green');
    fakeImported.value = null;
    ok(fn({}, { _importFailed: true }) === 'red',
      'A9d _importFailed → red（预留位可触发）');
  }
}

// ════════════════════════════════════════════════════════════
console.log('\n── B 渲染侧：createElementNS 注入圆点，不拦拖拽 ──');
{
  ok(/createElementNS\([^)]*'circle'\)/.test(html),
    'B1 圆点用 createElementNS(\'circle\') 建（不是静态 HTML 锚点）');
  ok((html.match(/data-status-dot/g) || []).length >= 1,
    'B2 圆点写入 data-status-dot 属性（带颜色，供验收/调试读取）',
    `实际 ${(html.match(/data-status-dot/g) || []).length}`);
  ok(/setAttribute\(\s*'r'\s*,\s*4\s*\)/.test(html),
    'B3 圆点半径 r=4（直径 8px）');
  ok(/setAttribute\(\s*'pointer-events'\s*,\s*'none'\s*\)/.test(html),
    'B4 圆点 pointer-events:none（事件穿透，不拦 g 上拖拽）');
  // 颜色三色齐全
  const fillMap = html.match(/\{\s*green:[^}]*yellow:[^}]*red:[^}]*\}/);
  ok(!!fillMap, 'B5 颜色映射含 green/yellow/red 三色');
}

// ════════════════════════════════════════════════════════════
console.log('\n── C 机位卡（F1–F4）无点，只在人物轨 ──');
{
  // 找人物轨渲染块 player.tracks.forEach 与机位渲染块的分界。
  // 圆点注入必须出现在人物轨块内；机位块（「镜头节点（自由镜头轨」注释之后到该块结束）
  // 不得出现 data-status-dot / cardStatusOf 调用。
  const camStart = html.indexOf('镜头节点（自由镜头轨');
  ok(camStart > 0, 'C1 能定位机位渲染块起点注释');
  if (camStart > 0) {
    const personPart = html.slice(0, camStart);
    const camPart = html.slice(camStart);
    ok(/cardStatusOf\(player,\s*node\)/.test(personPart),
      'C2 cardStatusOf 调用在人物轨渲染块内');
    ok(!/data-status-dot/.test(camPart),
      'C3 机位渲染块内不出现 data-status-dot（机位卡无点）');
    ok(!/cardStatusOf/.test(camPart),
      'C4 机位渲染块内不调 cardStatusOf');
  }
}

// ════════════════════════════════════════════════════════════
console.log('\n── D 替换收口：pose 来源残留必须清（第60轮，独立口径） ──');
{
  // 本组不复用 cardStatusOf 做断言（否则判据跟着口径走，验不出）。
  // 行为断言：从 js/cut-player.js 抽真实方法体，new Function + fakeThis 实调。
  const cpsrc = readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');
  const grab = (name) => {
    const m = cpsrc.match(new RegExp(name + '\\(nodeId[^)]*\\)\\s*\\{'));
    if (!m) return null;
    let depth = 1, i = m.index + m[0].length;
    while (depth > 0 && i < cpsrc.length) {
      const c = cpsrc[i];
      if (c === '{') depth++; else if (c === '}') depth--;
      i++;
    }
    return cpsrc.slice(m.index + m[0].length, i - 1);
  };
  const mvBody = grab('replaceNodeWithMovement');
  const fxBody = grab('replaceNodeWithFixed');
  const psBody = grab('replaceNodeWithPose');
  ok(!!mvBody && !!fxBody && !!psBody, 'D1 能抽出三个 replace 方法体');

  ok(/node\.poseKeyframes\s*=\s*undefined;/.test(mvBody || '')
    && /node\.previewStart\s*=\s*undefined;/.test(mvBody || ''),
    'D2 replaceNodeWithMovement 体含 pose 残留清理');
  ok(/node\.poseKeyframes\s*=\s*undefined;/.test(fxBody || '')
    && /node\.previewEnd\s*=\s*undefined;/.test(fxBody || ''),
    'D3 replaceNodeWithFixed 体含 pose 残留清理');
  ok(/node\.previewStart\s*=\s*poseDef\.previewStart;/.test(psBody || '')
    && !/if\s*\(\s*poseDef\.previewStart\s*\)/.test(psBody || ''),
    'D4 replaceNodeWithPose preview 无条件写（旧 dataURL 不残留）');

  const isMovementType = (t) => ['walk', 'run', 'jump', 'dash'].includes(t);
  const mkNode = () => ({ id: 'n1', type: 'pose', time: 3.5, duration: 2,
    poseKeyframes: [{ time: 0, dur: 0.5, joints: {} }],
    previewStart: 'data:image/png,a', previewEnd: 'data:image/png,b',
    shotType: 'MEDIUM' });
  let node1 = mkNode();
  const fakeThis = {
    findNode: () => node1,
    _isFreeCamNode: () => false,
    surfaceY: 15,
    resolveNodePosition: () => null,
    tracks: [],
  };
  const runFn = (name, body, def) => {
    const param = name === 'replaceNodeWithFixed' ? 'fixedDef'
      : name === 'replaceNodeWithPose' ? 'poseDef' : 'movementDef';
    // 第61轮：replaceNodeWithFixed 体新增 getActionMeta（stance 派生）依赖 ——
    // 沙箱必须注入**真函数**（node-registry 单一源），不 mock（mock 会让 stance 断言失真）。
    const factory = new Function('isMovementType', 'getActionMeta',
      `return function replacedFn(nodeId, ${param}) {` + body + '\n}');
    return factory(isMovementType, realGetActionMeta).call(fakeThis, 'n1', def);
  };

  node1 = mkNode();
  const r1 = runFn('replaceNodeWithMovement', mvBody, { type: 'walk', label: 'walk', duration: 2 });
  ok(!!r1 && r1.type === 'walk' && r1.time === 3.5,
    'D5a Movement 替换 pose 节点：本体已换、time 继承',
    r1 ? `type=${r1.type} time=${r1.time}` : '返回 null');
  ok(!!r1 && r1.poseKeyframes === undefined && r1.previewStart === undefined
    && r1.previewEnd === undefined,
    'D5b Movement 替换：pose 三残留字段已清（cardStatusOf 不再误报绿）');

  node1 = mkNode();
  const r2 = runFn('replaceNodeWithFixed', fxBody, { type: 'wave', label: '挥手', duration: 1.5 });
  ok(!!r2 && r2.type === 'wave', 'D6a Fixed 替换 pose 节点：本体已换',
    r2 ? `type=${r2.type}` : '返回 null');
  ok(!!r2 && r2.poseKeyframes === undefined && r2.previewStart === undefined
    && r2.previewEnd === undefined,
    'D6b Fixed 替换：pose 三残留字段已清');

  // 判别力自证：剥掉清理行的变异体，行为必须与原版不同（否则本组断言无鉴别力）。
  const strip = (body) => body.replace(
    /node\.poseKeyframes\s*=\s*undefined;[\s\S]*?node\.previewEnd\s*=\s*undefined;/, '');
  node1 = mkNode();
  const rMut = runFn('replaceNodeWithMovement', strip(mvBody), { type: 'walk', label: 'walk', duration: 2 });
  ok(!!rMut && rMut.poseKeyframes !== undefined,
    'D7 判别力：剥清理行的变异体仍残留 poseKeyframes（与本组断言反向相干）');
}

// ── 汇总 ──
console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
}
process.exit(0);
