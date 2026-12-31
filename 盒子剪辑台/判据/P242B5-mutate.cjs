/**
 * P242B5-mutate — B5 变异自检（C-33：每处改动被删后，必须至少一条锚点断言变红）
 *
 * 判据不是「跑绿就行」：一个断言如果对任何实现都绿，它就没有判别力。
 * 本台架逐条把 B5 的实现改坏一行/一处，跑 P242B5-echo.cjs，要求 fail > 0；
 * 跑完逐字节还原并 cmp 校验（C-32 的对偶：不许留下半改状态）。
 *
 * 变异原则：只改"实现判断"，不改断言。若某变异杀不死，说明该段无判别力，必须补断言。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, 'cut-player.html');
const NODE = process.execPath;
const PROBE = path.join(__dirname, 'P242B5-echo.cjs');
const BAK = path.join(os.tmpdir(), 'voxel-.mutate-b5-bak.html');

const original = fs.readFileSync(HTML, 'utf8');
fs.writeFileSync(BAK, original);

const MUTATIONS = [
  {
    id: 'M1',
    desc: '_echoTarget 退回 getSelectedActionNode（= U-7 未落地）',
    from: `  if (player._isFreeCamNode(n)) return n;\n  return player.getSelectedActionNode(selectedNodeId);`,
    to: `  return player.getSelectedActionNode(selectedNodeId);`,
    expect: 'B1/C1/D1 变红',
  },
  {
    id: 'M2',
    desc: 'renderShotGrid 去掉 stored 词形比对（= BR-02 未修）',
    from: `((s.key === highlight || (s.stored != null && s.stored === highlight)) ? ' active' : '')`,
    to: `((s.key === highlight) ? ' active' : '')`,
    expect: 'B1/B3 变红',
  },
  {
    id: 'M3',
    desc: '_writeShotToCamNode 空值也写（= 把"这项不动"变成"删字段"）',
    from: `    if (v) player.setCameraParam(node.id, key, v);`,
    to: `    player.setCameraParam(node.id, key, v);`,
    expect: 'E3 变红',
  },
  {
    id: 'M4',
    desc: 'copyEditTarget 不校验归属（= 用 launchEditTarget 的老写法）',
    from: `  return player._isFreeCamNode(n) ? n : null;`,
    to: `  return n;`,
    expect: 'F4/G5 变红',
  },
  {
    id: 'M5',
    desc: '_decorateCamNodeList 不写 selected 类（= BR-01 未修）',
    from: `    div.classList.toggle('selected', selectedNodeId === id);`,
    to: `    div.classList.toggle('selected', false);`,
    expect: 'H2/H4 变红',
  },
  {
    id: 'M6',
    desc: '_camStatusInfo 去掉「源自」（= 状态栏只剩机位号，无来源可核对）',
    from: `      ? (tag + ' · 源自 ' + srcTag + '（副本独立调参，来源动作不动）')`,
    to: `      ? (tag + ' · ' + '')`,
    expect: 'D2 变红',
  },
  {
    id: 'M7',
    desc: '列表项 mousedown 去掉（= 列表只能看不能选）',
    from: `        e.stopPropagation();\n        selectNode(cam.id, null);`,
    to: `        e.stopPropagation();`,
    expect: 'H4/H5 变红',
  },
  {
    id: 'M8',
    desc: 'medium_close 的 stored 写成 MEDIUM_CLOSE（机械映射，非词典映射）',
    from: `stored: 'MEDIUM_CLOSE_UP' }`,
    to: `stored: 'MEDIUM_CLOSE' }`,
    expect: 'A1 变红',
  },
  {
    id: 'M9',
    desc: 'camOver 的 change 去掉 copyEditTarget 判空',
    from: `      const node = copyEditTarget();\n      if (!node) { _syncB5Controls(); return; }   // 没有合法目标就原样退回（不写、也不谎报成功）`,
    to: `      const node = player.findNode(selectedNodeId);`,
    expect: 'F4 变红',
  },
  {
    id: 'M10',
    desc: 'camSubjectEdit 的「不改」也写（= 会把 subject 删掉/写成空）',
    from: `      if (!v) { _syncB5Controls(); return; }`,
    to: `      if (false) { _syncB5Controls(); return; }`,
    expect: 'G4 变红',
  },
  {
    id: 'M11',
    desc: '_syncB5Controls 不把当前值写回控件（= 能改但看不见现值）',
    from: `    sel.disabled = !camNode;\n    sel.value = cur;`,
    to: `    sel.disabled = !camNode;`,
    expect: '需看是否变红（若无断言则补）',
  },
];

const results = [];
const only = process.env.MUT_ONLY ? process.env.MUT_ONLY.split(',').map(s => s.trim()) : null;
for (const m of MUTATIONS) {
  if (only && only.indexOf(m.id) < 0) continue;
  const hit = original.split(m.from).length - 1;
  if (hit !== 1) {
    results.push({ id: m.id, desc: m.desc, status: 'NO_MATCH', hit });
    continue;
  }
  fs.writeFileSync(HTML, original.replace(m.from, m.to));
  const r = spawnSync(NODE, [PROBE], { cwd: ROOT, encoding: 'utf8', timeout: 240000 });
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
    firstFailure: out && out.failures && out.failures[0] ? out.failures[0].slice(0, 110) : null,
  });
  fs.writeFileSync(HTML, original);
}

fs.writeFileSync(HTML, original);
const same = fs.readFileSync(HTML, 'utf8') === fs.readFileSync(BAK, 'utf8');
fs.unlinkSync(BAK);

const killed = results.filter(r => r.status === 'KILLED').length;
console.log(JSON.stringify({ total: results.length, killed, restored: same, results }, null, 2));
process.exit(killed === results.length && same ? 0 : 1);
