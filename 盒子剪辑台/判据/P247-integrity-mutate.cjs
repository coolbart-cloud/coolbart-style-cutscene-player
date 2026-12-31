/**
 * P247-integrity-mutate — B6 变异自检（C-33 同款纪律）
 *
 * 判据不是「跑绿就行」：对任何实现都绿的断言没有判别力。
 * 本台架逐条把 B6 的实现改坏一处，跑 P247-integrity.cjs，要求 fail > 0；
 * 跑完逐字节还原并 cmp 校验（不许留下半改状态）。
 *
 * 变异只改「实现判断」，不改断言。某变异杀不死 ⇒ 该段无判别力，必须补断言。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const ROOT = path.resolve(__dirname, '..');
const FILES = {
  html: path.join(ROOT, 'cut-player.html'),
  js: path.join(ROOT, 'js', 'cut-player.js'),
};
const NODE = process.execPath;
const PROBE = path.join(__dirname, 'P247-integrity.cjs');

const original = { html: fs.readFileSync(FILES.html, 'utf8'), js: fs.readFileSync(FILES.js, 'utf8') };
const BAK = { html: path.join(os.tmpdir(), 'voxel-.mutate-b6-bak.html'), js: path.join(os.tmpdir(), 'voxel-.mutate-b6-bak.js') };
fs.writeFileSync(BAK.html, original.html);
fs.writeFileSync(BAK.js, original.js);

const MUTATIONS = [
  {
    id: 'M1', file: 'html',
    desc: '5-2 落盘归属退回「只看 rig」（= 副本重新写错到人物动作）',
    from: `  const ownCard = !!selCam && (selCam.rig || (selCam.copyOf && player.nodeCharacterId(selCam.copyOf) === track.id));`,
    to: `  const ownCard = !!selCam && !!selCam.rig;`,
    expect: 'A4/A5 变红',
  },
  {
    id: 'M2', file: 'html',
    desc: '5-2 去掉「类型必须消费三值」（= 三值被写进 group+copyOf 节点，死字段）',
    from: `ownCard && (selCam.rig || selCam.type === 'cut' || selCam.type === 'shot')`,
    to: `ownCard`,
    expect: 'A10 变红（A8 杀不死：group 无 copyOf 被 ownCard 拦住，必须靠 group+copyOf 攻击面）',
  },
  {
    id: 'M3', file: 'html',
    desc: '5-1 视口门槛退回「只有 rig」（= 副本卡无 3D 视口）',
    from: `      if (camSel.rig || camSel.type === 'cut' || camSel.type === 'shot') {`,
    to: `      if (camSel.rig) {`,
    expect: 'B2 变红',
  },
  {
    id: 'M4', file: 'html',
    desc: '5-1 标题去掉层号 F（= 四层肉眼不可分）',
    from: `(camSel.copyOf ? ' · F' + (camSel.lane ?? 0) + ' 副本' : '') + `,
    to: ``,
    expect: 'B3 变红',
  },
  {
    id: 'M5', file: 'js',
    desc: 'X-4 删源不级联（= 留孤儿副本）',
    from: `        this._removeCopiesOf(nodeId);         // X-4：级联删机位副本（第79轮注释已随语义迁入该方法）\n`,
    to: ``,
    expect: 'C2 变红（S5 同时红）',
  },
  {
    id: 'M6', file: 'js',
    desc: 'X-5 尾帧校验退回 duration||2（= 尾帧硬切被误拒）',
    from: `      const endTime = time + camDefaultDuration(camDef);`,
    to: `      const endTime = time + (camDef.duration || 2);`,
    expect: 'D1 变红',
  },
  {
    id: 'M7', file: 'js',
    desc: 'X-3 去掉副本联动（= 拖源动作四层不跟）',
    from: `      for (const c of this.cameraTrack.nodes) {\n        if (c.copyOf === nodeId && c.time !== node.time) { c.time = node.time; n++; }\n      }\n`,
    to: ``,
    expect: 'E2 变红',
  },
  {
    id: 'M8', file: 'html',
    desc: 'X-3 UI 退回裸赋值（= API 建了没人用）',
    from: `          player.setNodeTime(node.id, newTime);   // X-3：单源写入，拖源动作必须带动副本（D-12）`,
    to: `          node.time = newTime;`,
    expect: 'S2 变红',
  },
  {
    id: 'M9', file: 'html',
    desc: '可测性出口拆成两行（= G6 行号漂移）',
    from: `window._renderPlayhead = renderPlayhead; window._commitPreviewPoseToCamera = commitPreviewPoseToCamera;`,
    to: `window._renderPlayhead = renderPlayhead;\nwindow._commitPreviewPoseToCamera = commitPreviewPoseToCamera;`,
    expect: 'S7 变红',
  },
  {
    id: 'M10', file: 'js',
    desc: 'X-4 过度级联（顺带删 group 镜头）',
    from: `      if (nodes[i].copyOf === nodeId) { nodes.splice(i, 1); removed++; }`,
    to: `      if (nodes[i].copyOf === nodeId || nodes[i].type === 'group') { nodes.splice(i, 1); removed++; }`,
    expect: 'C3 变红',
  },
  {
    id: 'M11', file: 'js',
    desc: 'X-3 setNodeTime 接受负值（= 非法入参静默写入）',
    from: `    if (!Number.isFinite(v) || v < 0) return null;`,
    to: `    if (!Number.isFinite(v)) return null;`,
    expect: 'E1 或 E3 变红（若存活则补断言）',
  },
];

const results = [];
const only = process.env.MUT_ONLY ? process.env.MUT_ONLY.split(',').map(s => s.trim()) : null;
for (const m of MUTATIONS) {
  if (only && only.indexOf(m.id) < 0) continue;
  const hit = original[m.file].split(m.from).length - 1;
  if (hit !== 1) {
    results.push({ id: m.id, desc: m.desc, status: 'NO_MATCH', hit });
    continue;
  }
  fs.writeFileSync(FILES[m.file], original[m.file].replace(m.from, m.to));
  const r = spawnSync(NODE, [PROBE], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  let out = null;
  try { out = JSON.parse((r.stdout || '').trim()); } catch (e) {
    const i = (r.stdout || '').indexOf('{');
    try { out = JSON.parse((r.stdout || '').slice(i)); } catch (e2) { out = null; }
  }
  const killed = out ? out.fail > 0 : false;
  results.push({
    id: m.id, desc: m.desc, expect: m.expect,
    status: killed ? 'KILLED' : 'SURVIVED',
    fail: out ? out.fail : null,
    firstFailure: out && out.failures && out.failures[0] ? out.failures[0].slice(0, 120) : null,
  });
  fs.writeFileSync(FILES[m.file], original[m.file]);
}

fs.writeFileSync(FILES.html, original.html);
fs.writeFileSync(FILES.js, original.js);
const sameHtml = fs.readFileSync(FILES.html, 'utf8') === fs.readFileSync(BAK.html, 'utf8');
const sameJs = fs.readFileSync(FILES.js, 'utf8') === fs.readFileSync(BAK.js, 'utf8');
fs.unlinkSync(BAK.html); fs.unlinkSync(BAK.js);

const killed = results.filter(r => r.status === 'KILLED').length;
console.log(JSON.stringify({ total: results.length, killed, restored: sameHtml && sameJs, results }, null, 2));
process.exit(killed === results.length && sameHtml && sameJs ? 0 : 1);
