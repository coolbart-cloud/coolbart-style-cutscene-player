/**
 * P242B4-mutate — B4 的变异自检（C-33：至少一条锚点断言变红即杀死）
 *
 * 做法：对**真实源码**逐段做破坏性替换 → 跑 P242B4-lane.cjs → 解析 __P242B4_RESULT__ →
 *      记录失败断言 → 还原。终场必须回到 35/0。
 *
 * ⚠ 本批没有「等价实验台架」：9 个变异全部有锚点判别（每个都在输出里列出被杀死的断言）。
 *   C-32 的适用范围是「要断言 X 冗余/等价」时——本批未做此类断言。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, 'cut-player.html');
const PROBE = path.join(ROOT, '判据/P242B4-lane.cjs');
const NODE = process.execPath;

const ORIG = fs.readFileSync(HTML, 'utf8');

const MUTATIONS = [
  {
    id: 'M1-U1-lane 过滤失效',
    from: `const laneNodes = player.cameraTrack.nodes.filter(n => (n.lane ?? 0) === meta.lane);`,
    to: `const laneNodes = player.cameraTrack.nodes.filter(n => true);`,
    expect: 'C2/C3（四轨展开）',
  },
  {
    id: 'M2-U1-空轨守卫失效',
    from: `if (!laneNodes.length) continue;`,
    to: `if (false) continue;`,
    expect: 'A1（无相机节点时 0 条轨）',
  },
  {
    id: 'M3-U2-camLanes 展开失效',
    from: `const camLanes = [0, 1, 2, 3, 4].filter(k => player.cameraTrack.nodes.some(n => (n.lane ?? 0) === k));`,
    to: `const camLanes = [0];`,
    expect: 'C2/C5（多泳道）',
  },
  {
    id: 'M4-U2-副标签按 lane 统计失效',
    from: `sub.textContent = player.cameraTrack.nodes.filter(n => (n.lane ?? 0) === k).length + ' 节点';`,
    to: `sub.textContent = player.cameraTrack.nodes.length + ' 节点';`,
    expect: 'C6（副标签各 1 节点）',
  },
  {
    id: 'M5-U3-拖拽监听未挂',
    from: `        window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);\n      });`,
    to: `        void move; void up;\n      });`,
    expect: 'E1（拖动改 time）',
  },
  {
    id: 'M6-U4-已占分支失效',
    from: `      if (occupied) {`,
    to: `      if (false && occupied) {`,
    expect: 'G4（按钮变 F1 ✓）',
  },
  {
    id: 'M7-U4-副本回溯失效',
    from: `      if (!n.copyOf) return null;                 // 普通自由镜头：不属于任何动作
      act = player.findNode(n.copyOf);
      if (!act || player._isFreeCamNode(act)) return null;`,
    to: `      return null;`,
    expect: 'F2（选中副本回溯来源动作）',
  },
  {
    id: 'M8-U4-refreshAll 包装失效',
    from: `  refreshAll = function () { _refreshAllB4.apply(this, arguments); renderCopyLanes(); };`,
    to: `  refreshAll = function () { _refreshAllB4.apply(this, arguments); };`,
    expect: 'G4（点后按钮态刷新）',
  },
  {
    id: 'M9-U1-选中态 class 失效',
    from: `nodeEl.className = 'tl-node cat-camera' + (cam.id === selectedNodeId ? ' selected' : '');`,
    to: `nodeEl.className = 'tl-node cat-camera';`,
    expect: 'F1（时间轴 selected）',
  },
];

function runProbe() {
  try {
    const out = execFileSync(NODE, [PROBE], { cwd: ROOT, encoding: 'utf8', timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'] });
    return out;
  } catch (e) {
    return (e.stdout || '') + (e.stderr || '');
  }
}
function parse(out) {
  const i = out.indexOf('__P242B4_RESULT__');
  if (i < 0) return { pass: -1, fail: -1, failures: ['无结果标记: ' + out.slice(-300)] };
  const j = out.indexOf('{', i);
  try { return JSON.parse(out.slice(j)); } catch (e) { return { pass: -1, fail: -1, failures: ['JSON 解析失败: ' + e.message] }; }
}

console.log('基线：跑一次探针…');
const base = parse(runProbe());
console.log(`  基线 ${base.pass}过/${base.fail}挂（期望 35/0）`);
if (base.fail !== 0) { console.log('基线不绿，变异无意义，中止'); process.exit(2); }

const report = [];
let killed = 0, survived = 0;
try {
  for (const m of MUTATIONS) {
    const cnt = ORIG.split(m.from).length - 1;
    if (cnt !== 1) {
      console.log(`SKIP ${m.id}: 锚点命中 ${cnt} 次（要求恰好 1 次）——变异本身不可信`);
      report.push({ mutation: m.id, applied: false, hits: cnt });
      survived++;
      continue;
    }
    fs.writeFileSync(HTML, ORIG.replace(m.from, m.to), 'utf8');
    const r = parse(runProbe());
    const isKilled = r.fail > 0;
    if (isKilled) killed++; else survived++;
    console.log(`${isKilled ? 'ok  ' : 'FAIL'} ${m.id}: 探针 ${r.pass}过/${r.fail}挂` +
      (isKilled ? `  杀死断言 ${r.fail}` : '  ← 未被判别') + `（期望效应：${m.expect}）`);
    if (r.failures && r.failures.length) console.log('       ' + r.failures.slice(0, 3).join(' | ').slice(0, 300));
    report.push({ mutation: m.id, applied: true, probePass: r.pass, probeFail: r.fail, killed: isKilled, failSample: (r.failures || []).slice(0, 4) });
    fs.writeFileSync(HTML, ORIG, 'utf8');
  }
} finally {
  fs.writeFileSync(HTML, ORIG, 'utf8');
}

console.log('\n终场：还原后复跑…');
const fin = parse(runProbe());
console.log(`  探针 ${fin.pass}过/${fin.fail}挂（期望 35/0）`);

// 还原纯净性：与备份逐字节比对
const { execFileSync: ex } = require('child_process');
const bak = path.join(ROOT, '..', '归档', '备份-2026-10-18', 'B4-before', 'cut-player.html');
let same = 'SKIP';
try {
  const cur = fs.readFileSync(HTML);
  const old = fs.readFileSync(bak);
  // 备份是本次改动前（无 B4 代码），故只比「终场是否等于 ORIG」
  same = fs.readFileSync(HTML, 'utf8') === ORIG ? 'RESTORED' : 'DIRTY';
} catch (e) { same = 'ERR:' + e.message; }
console.log(`  还原状态：${same}`);

const allOk = fin.fail === 0 && fin.pass === 35 && survived === 0 && same === 'RESTORED';
fs.writeFileSync(path.join(ROOT, '判据', 'P242B4-mutate.json'), JSON.stringify({ baseline: base.pass, killed, survived, final: fin, restore: same, report }, null, 2));
console.log(`\n overall=${allOk ? 'PASS' : 'FAIL'}（杀死 ${killed} / 未判别 ${survived}）`);
process.exit(allOk ? 0 : 1);
