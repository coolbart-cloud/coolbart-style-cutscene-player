/**
 * P247-controls-mutate — B9 变异自检（12 条）
 *
 * 每条：把实现改坏一处 → 跑 P247-controls.cjs → 要求 fail > 0（KILLED）→ 逐字节还原。
 * 最后校验整文件 md5 与开工前一致（restored）。
 *
 * 纪律：变异必须落在**真实实现**上，不能改判据；还原后必须重跑一次确认仍绿。
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
// 【B9b】变异目标不止一个文件：D-22 的数据层护栏在 js/cut-player.js（setNodeDuration），
//   只改 html 的台架会对那条变异 NO_MATCH ⇒ 必须按 m.file 分文件取原文/还原。
const TARGETS = {
  html: path.join(ROOT, 'cut-player.html'),
  player: path.join(ROOT, 'js', 'cut-player.js'),
};
const PROBE = path.join(__dirname, 'P247-controls.cjs');
const NODE = process.execPath;

const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');
const ORIG = {}, ORIG_MD5 = {}, ORIG_TXT = {};
for (const [k, p] of Object.entries(TARGETS)) {
  ORIG[k] = fs.readFileSync(p);
  ORIG_MD5[k] = md5(ORIG[k]);
  ORIG_TXT[k] = ORIG[k].toString('utf8');
}

const MUTANTS = [
  // ── 6-2 ──────────────────────────────────────────────────────────────
  {
    id: 'V1', desc: '6-2 禁用失效：setFreeEnabled 恒 true（滑杆又可拖但写不进去）',
    from: `setFreeEnabled(!isCamNode);`,
    to: `setFreeEnabled(true);`,
    expect: 'R2-2 / R2-5 变红',
  },
  {
    id: 'V2', desc: '6-2 身份失真：只判 node.rig（回到改动前，cut 副本可拖却静默无效）',
    from: `const isCamNode = !!(node && player._isFreeCamNode && player._isFreeCamNode(node));`,
    to: `const isCamNode = !!(node && node.rig);`,
    expect: 'R2-5 / R2-5b / R2-6 变红',
  },
  {
    id: 'V3', desc: '6-2 rig 残留：不清空朝向回显（滑杆停在上一个节点的 90°）',
    from: `setSlider(sFace,'camFreeFacingVal',null); setSlider(sDistE`,
    to: `setSlider(sDistE`,
    expect: 'R2-3 变红',
  },
  // ── 6-3 ──────────────────────────────────────────────────────────────
  {
    id: 'V4', desc: '6-3 顺序失真：反转成员顺序（A,C 写成 C,A）',
    // 注：不能用 picked.join(',') 做变异 —— selectedOptions 天然按 DOM 顺序返回，
    // 而 option 又是按 tracks 顺序生成的 ⇒ 那种"变异"与原实现语义等价（第一版踩了，SURVIVED）。
    from: `return player.tracks.map(t => t.id).filter(id => picked.indexOf(id) >= 0).join(',') || 'all';`,
    to: `return picked.slice().reverse().join(',') || 'all';`,
    expect: 'R3-7 变红',
  },
  {
    id: 'V5', desc: '6-3 归 all：回显时总把成员集归一成 all（破坏往返保真）',
    from: `const isAll = (raw === 'all' || raw === '');`,
    to: `const isAll = true;`,
    expect: 'R3-3 / R3-4 变红',
  },
  {
    id: 'V6', desc: '6-3 选项写死：只生成 A/B（三人工程表达不出 C）',
    from: `const ids = player.tracks.map(t => t.id);`,
    to: `const ids = ['A', 'B'];`,
    expect: 'R3-6 变红',
  },
  {
    id: 'V7', desc: '6-3 不绑监听：change 不落盘（控件只是摆设）',
    // 注：改 IIFE 名字不构成变异 —— 匿名/具名 IIFE 都会执行（第一版踩了，SURVIVED）。
    from: `sel.addEventListener('change', () => {`,
    to: `void 0 && sel.addEventListener('change', () => {`,
    expect: 'R3-5 变红',
  },
  // ── 1-4 ──────────────────────────────────────────────────────────────
  {
    id: 'V8', desc: '1-4 无拖拽：相机块不接共享骨架（回到 cursor:grab 假提示）',
    from: `attachNodeDrag(nodeEl, camBody, {`,
    to: `void 0 && attachNodeDrag(nodeEl, camBody, {`,
    expect: 'R1-2 / R1-3 / R1-4 / R1-5 变红',
  },
  {
    id: 'V9', desc: '1-4 累计当增量：onDrag 传 dx 而不是 dx-lastDx（动作块放大 3×）',
    from: `if (opts.onDrag) opts.onDrag((dx - lastDx) / pxPerSec); lastDx = dx;`,
    to: `if (opts.onDrag) opts.onDrag(dx / pxPerSec); lastDx = dx;`,
    expect: 'R1-6 变红（拖 100px 写成 ~3 倍）',
  },
  {
    id: 'V10', desc: '1-4 写错对象：拖副本时写 copyOf 来源（回写来源动作）',
    from: `if (player.setNodeTime(cam.id, Math.max(0, cam.time + dt)))`,
    to: `if (player.setNodeTime(cam.copyOf || cam.id, Math.max(0, cam.time + dt)))`,
    expect: 'R1-2 / R1-4 变红',
  },
  {
    id: 'V11', desc: '1-4 根因复现：mousedown 就 selectNode（重建时间轴 ⇒ camBody 脱离文档 ⇒ pxPerSec=0）',
    from: `nodeEl.addEventListener('mousedown', (e) => { e.stopPropagation(); }); attachNodeDrag`,
    to: `nodeEl.addEventListener('mousedown', (e) => { e.stopPropagation(); selectNode(cam.id, null); }); attachNodeDrag`,
    expect: 'R1-2 变红（拖拽恒不生效）',
  },
  // ── 7-3 ──────────────────────────────────────────────────────────────
  {
    id: 'V12', desc: '7-3 文案回退：汇流图 lane 0 改回「🎥 镜头」（两种叫法）',
    from: `lbl.textContent = k === 0 ? '🎥 自由镜头' : `,
    to: `lbl.textContent = k === 0 ? '🎥 镜头' : `,
    expect: 'R5-1 变红',
  },
  // ── D-22 / 6-4（第247轮 B9b）──────────────────────────────────────────
  {
    id: 'V13', desc: 'D-22 回退现算：move 里重读 body.clientWidth（数据层护栏会挡住，但 S6 必须抓到）',
    from: '          if (!pps) return;   // 算不出 px/s 就不拖（不猜 0，更不写 Infinity）\n' +
          '          if (player.setNodeDuration(n.id, Math.max(0.2, startDur + (ev.clientX - startX) / pps))) {',
    to:   '          const dt = (ev.clientX - startX) / (body.clientWidth / total);\n' +
          '          if (player.setNodeDuration(n.id, Math.max(0.2, startDur + dt))) {',
    expect: 'S6 变红',
  },
  {
    id: 'V14', desc: 'D-22 完整回退：现算 clientWidth + 直接写 n.duration（护栏全绕过 ⇒ 死锁复现）',
    from: '          if (!pps) return;   // 算不出 px/s 就不拖（不猜 0，更不写 Infinity）\n' +
          '          if (player.setNodeDuration(n.id, Math.max(0.2, startDur + (ev.clientX - startX) / pps))) {\n' +
          '            renderTimeline();\n' +
          '            renderFlowGraph();\n' +
          '          }',
    to:   '          const dt = (ev.clientX - startX) / (body.clientWidth / total);\n' +
          '          n.duration = Math.max(0.2, Math.round((startDur + dt) * 10) / 10);\n' +
          '          renderTimeline();\n' +
          '          renderFlowGraph();',
    expect: 'S6 / S7 变红；运行时 total=Infinity ⇒ 标尺 for 永真 ⇒ CDP 超时',
  },
  {
    id: 'V15', desc: 'D-22 拆掉 renderTimeline 的 total 护栏（只有汇流图那侧还挡着）',
    from: `  let total = player.getTotalDuration(); if (!Number.isFinite(total) || total <= 0) { console.warn('[CutPlayer] 总时长非法（' + total + '）⇒ 时间轴按 10s 占位显示；数据中存在非有限 duration（D-22 第二道防线，写入口见 setNodeDuration）'); total = 10; }`,
    to:   `  const total = player.getTotalDuration();`,
    expect: 'S8 变红（两处护栏缺一）',
  },
  {
    id: 'V16', desc: 'D-22 拆掉 renderFlowGraph 的 total 护栏',
    from: `  let total = player.getTotalDuration(); if (!Number.isFinite(total) || total <= 0) { console.warn('[CutPlayer] 总时长非法（' + total + '）⇒ 汇流图按 10s 占位显示；D-22 第二道防线（写入口 setNodeDuration）'); total = 10; }`,
    to:   `  const total = player.getTotalDuration();`,
    expect: 'S8 变红（两处护栏缺一）',
  },
  {
    id: 'V17', desc: '6-4 假可供性：手柄无差别给所有相机块（静态 cut 拖长毫无效果）',
    from: `if (hasDurationSemantics(cam)) { const camHandle`,
    to:   `if (true) { const camHandle`,
    expect: 'S9 / R4-2c 变红',
  },
  {
    id: 'V18', desc: '6-4 缺口回退：相机块完全没有时长手柄',
    from: `if (hasDurationSemantics(cam)) { const camHandle`,
    to:   `if (false) { const camHandle`,
    expect: 'S9 / R4-2 / R4-3 变红',
  },
  {
    id: 'V19', desc: '6-4 语义判定失真：cut/shot 一律 claim 有 duration 语义（第275轮 L4fix 后的门源码锚点）',
    from: `  if (cam.type === 'cut' || cam.type === 'shot') {\n    // 与消费矩阵同构：orbital((End||rig)&&isMove) ∪ rigPath(rig) ∪ relation 意图通道\n    return (isMove && (hasEnd || hasRig)) || hasRig || cam.relation === 'follows' || cam.relation === 'leads';\n  }`,
    to:   `  if (false) {\n    return (isMove && (hasEnd || hasRig)) || hasRig || cam.relation === 'follows' || cam.relation === 'leads';\n  }`,
    expect: 'R4-2c / R4-2d 变红',
  },
  {
    id: 'V20', desc: '6-4 语义判定反向：连 rig/converge 都判成「无 duration 语义」',
    from: `  return true;\n}\nwindow._hasDurationSemantics = hasDurationSemantics;`,
    to:   `  return false;\n}\nwindow._hasDurationSemantics = hasDurationSemantics;`,
    expect: 'R4-2b / R4-2 变红',
  },
  {
    id: 'V21', desc: 'D-22 拆掉数据层护栏：setNodeDuration 放行 Infinity/NaN',
    file: 'player',
    from: '    if (!Number.isFinite(v) || v <= 0) {\n      console.warn(`[CutPlayer] 拒绝写入非法时长：节点「${nodeId}」duration=${dur}`);\n      return null;\n    }',
    to:   '    if (v <= 0) {\n      return null;\n    }',
    expect: 'R4-6 变红（Infinity 被写进 duration，原值被改）',
  },
  {
    // 【第280轮】S10 的配套变异：S10 是行为断言（调 _ppsOf 看返回值），必须证明它也会红。
    //   拆掉 ppsOf 的有限性护栏后，detached body 的 clientWidth=0 ⇒ 0/total 本应仍为 0，
    //   故这里同时把分母护栏也去掉：改回 D-22 的原始写法 (clientWidth/total)，让 0/0=NaN 直接外泄。
    id: 'V22', desc: 'D-22 拆掉 pps 护栏：detached body 直接算 clientWidth/total（非有限值从源头回来）',
    from: `function ppsOf(body, total) {\n  const w = body && body.clientWidth;\n  if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(total) || total <= 0) return 0;\n  return w / total;\n}`,
    to:   `function ppsOf(body, total) {\n  const w = body && body.clientWidth;\n  return w / total;\n}`,
    expect: 'S10b 变红（0/0 与 0/负 不再被挡成 0）',
  },
  {
    id: 'V23', desc: 'D-22 让 pps 恒返 0（护栏在、但永远算不出比例 ⇒ 拖拽恒不生效）',
    from: `  if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(total) || total <= 0) return 0;\n  return w / total;`,
    to:   `  if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(total) || total <= 0) return 0;\n  return 0;`,
    expect: 'S10a 变红（正常 body 也算不出正数）',
  },
];

function runProbe() {
  let out = '';
  try {
    out = execFileSync(NODE, [PROBE], { cwd: ROOT, encoding: 'utf8', timeout: 180000 });
  } catch (e) {
    // 判据有红时 exit=1 ⇒ 走这里。**只取 stdout**：判据的进度 [MARK] 写在 stderr，
    //   拼进来会让 JSON.parse 失败 —— 第一版踩过，21 条全 PARSE_FAIL 假 SURVIVED。
    out = String(e.stdout || '');
  }
  const i = out.indexOf('{');
  if (i < 0) return { pass: 0, fail: -1, firstFailure: 'PROBE_CRASH: ' + out.slice(0, 200) };
  try {
    const d = JSON.parse(out.slice(i));
    return { pass: d.pass, fail: d.fail, firstFailure: (d.failures && d.failures[0]) || '' };
  } catch (e) {
    return { pass: 0, fail: -1, firstFailure: 'PARSE_FAIL: ' + out.slice(0, 200) };
  }
}

(async () => {
  const results = [];
  for (const m of MUTANTS) {
    const fk = m.file || 'html';
    const txt = ORIG_TXT[fk];
    const n = txt.split(m.from).length - 1;
    if (n !== 1) {
      results.push({ id: m.id, status: 'NO_MATCH(' + n + ')', desc: m.desc, file: fk });
      continue;
    }
    fs.writeFileSync(TARGETS[fk], txt.replace(m.from, m.to), 'utf8');
    const r = runProbe();
    const killed = r.fail > 0;
    results.push({
      id: m.id, status: killed ? 'KILLED' : 'SURVIVED',
      desc: m.desc, expect: m.expect, fail: r.fail, pass: r.pass, file: fk,
      firstFailure: (r.firstFailure || '').slice(0, 140),
    });
    fs.writeFileSync(TARGETS[fk], ORIG[fk]);   // 逐字节还原
  }

  // 还原校验（所有目标文件都必须回到开工前 md5）
  const nowMd5 = md5(fs.readFileSync(TARGETS.html));
  const restored = Object.keys(TARGETS).every(k => md5(fs.readFileSync(TARGETS[k])) === ORIG_MD5[k]);
  const final = runProbe();

  const killed = results.filter(r => r.status === 'KILLED').length;
  console.log(JSON.stringify({
    total: MUTANTS.length, killed, restored, md5: nowMd5, md5_before: ORIG_MD5.html,
    md5_player: md5(fs.readFileSync(TARGETS.player)), md5_player_before: ORIG_MD5.player,
    finalPass: final.pass, finalFail: final.fail,
    results,
  }, null, 2));
})();
