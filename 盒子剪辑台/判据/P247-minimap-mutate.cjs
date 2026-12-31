/**
 * P247-minimap-mutate — B8·2-1 变异自检
 *
 * 逐条把「小地图副本机位」的实现改坏，跑 P247-minimap.cjs，要求 fail > 0。
 * 特别注意 V8：本判据的 S3 起初写成 /computeCopyCamMarkers\(\s*p\s*\)/，
 *   该正则同时匹配**函数定义** `function computeCopyCamMarkers(p) {` ⇒ 永远绿。
 *   已收紧为必须带分号的调用形态。V8 就是用来钉住这一点的。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, 'cut-player.html');
const NODE = process.execPath;
const PROBE = path.join(__dirname, 'P247-minimap.cjs');

const original = fs.readFileSync(HTML, 'utf8');
const BAK = path.join(os.tmpdir(), 'voxel-.mutate-b8m-bak.html');
fs.writeFileSync(BAK, original);
const nl = original.includes('\r\n') ? '\r\n' : '\n';
const conv = s => s.replace(/\r?\n/g, nl);

const MUTATIONS = [
  {
    id: 'V1',
    desc: '不要求 copyOf + 主体轨取第一轨（= 自由镜头也画、且全按 A 轨位置算）',
    from: `      if (!cam.copyOf) continue;      // 只处理副本；非副本自由镜头保持原「不画」语义（零回归）
      if (cam.rig) continue;          // 带 rig 的走既有运镜轨迹分支
      const srcTrackId = (typeof p.nodeCharacterId === 'function') ? p.nodeCharacterId(cam.copyOf) : null;`,
    to: `      if (cam.rig) continue;          // 带 rig 的走既有运镜轨迹分支
      const srcTrackId = (p.tracks && p.tracks[0]) ? p.tracks[0].id : null;`,
    expect: 'M6 / M13 变红',
  },
  {
    id: 'V2',
    desc: '层号恒 0（= 四层退化成一层，用户又分不清了）',
    from: `        lane: (cam.lane === undefined || cam.lane === null) ? 0 : cam.lane,`,
    to: `        lane: 0,`,
    expect: 'M3 变红',
  },
  {
    id: 'V3',
    desc: '另写一套数学（坐标整体 +2 格）',
    from: `        x: pos.x, z: pos.z,`,
    to: `        x: pos.x + 2, z: pos.z + 2,`,
    expect: 'M6 变红（同源比对逐位失败）',
  },
  {
    id: 'V4',
    desc: '有效性恒 true（= 失效时不表达）',
    from: `        valid: !!v.ok,`,
    to: `        valid: true,`,
    expect: 'M11 变红',
  },
  {
    id: 'V5',
    desc: '失效原因恒 null（= 本地不判、但也不上报原因）',
    from: `        reason: v.reason || null,`,
    to: `        reason: null,`,
    expect: 'M12 变红',
  },
  {
    id: 'V6',
    desc: '朝向线端点置空（= 画不出 10px 朝向线）',
    from: `        lookX: look ? look.x : null,
        lookZ: look ? look.z : null,`,
    to: `        lookX: null,
        lookZ: null,`,
    expect: 'M8 变红',
  },
  {
    id: 'V7',
    desc: '删掉 window 出口（= 判据与外部都取不到）',
    from: `  window._computeCopyCamMarkers = computeCopyCamMarkers;   // 判据入口（判据/P247-minimap.cjs）`,
    to: `  // window 出口已删（变异）`,
    expect: 'S2 / M1 变红',
  },
  {
    id: 'V8',
    desc: '绘制不调用纯函数（= 纯函数变死代码，S3 必须抓得住）',
    from: `    _lastCopyMarks = computeCopyCamMarkers(p);`,
    to: `    _lastCopyMarks = [];`,
    expect: 'S3 变红',
  },
  {
    id: 'V9',
    desc: '把绘制函数改名（= 精确复现本轮踩过的「调用点找不到函数」ReferenceError）',
    from: `  function drawCopyCamMarkers(mapData) {`,
    to: `  function drawCopyCamMarkersX(mapData) {`,
    expect: 'E1 变红（只有真实渲染路径能抓到）',
  },
];

const results = [];
const only = process.env.MUT_ONLY ? process.env.MUT_ONLY.split(',').map(s => s.trim()) : null;
for (const m of MUTATIONS) {
  if (only && only.indexOf(m.id) < 0) continue;
  const from = conv(m.from), to = conv(m.to);
  const hit = original.split(from).length - 1;
  if (hit !== 1) { results.push({ id: m.id, desc: m.desc, status: 'NO_MATCH', hit }); continue; }
  fs.writeFileSync(HTML, original.replace(from, to));
  const r = spawnSync(NODE, [PROBE], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  let out = null;
  try { out = JSON.parse((r.stdout || '').trim()); } catch (e) {
    const i = (r.stdout || '').indexOf('{');
    try { out = JSON.parse((r.stdout || '').slice(i)); } catch (e2) { out = null; }
  }
  results.push({
    id: m.id, desc: m.desc, expect: m.expect,
    status: (out && out.fail > 0) ? 'KILLED' : 'SURVIVED',
    fail: out ? out.fail : null,
    firstFailure: out && out.failures && out.failures[0] ? out.failures[0].slice(0, 130) : null,
  });
  fs.writeFileSync(HTML, original);
}

fs.writeFileSync(HTML, original);
const same = fs.readFileSync(HTML, 'utf8') === fs.readFileSync(BAK, 'utf8');
fs.unlinkSync(BAK);

const killed = results.filter(r => r.status === 'KILLED').length;
console.log(JSON.stringify({ total: results.length, killed, restored: same, results }, null, 2));
process.exit(killed === results.length && same ? 0 : 1);
