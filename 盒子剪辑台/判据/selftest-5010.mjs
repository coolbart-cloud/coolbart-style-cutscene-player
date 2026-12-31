/**
 * selftest-5010.mjs — 单进程闭环自检（工作台端到端门禁）
 *
 * 为什么必须"单进程闭环"：后台服务进程会在 agent 回合之间被回收，
 * 所以验证脚本必须自己拉起 server、自己请求、自己杀掉，全程不依赖外部常驻进程。
 *
 * 位置沿革：第 5 轮前住在 `_迁移/自检-5010.mjs`。它是每次都该跑的门禁，
 * 不是迁移过程的一次性记录 —— 寄居在过程目录里靠 README 指路是位置错乱，
 * 已提升进判据层并在 manifest 登记为 selftest-5010（sideEffect=spawns-server）。
 *
 * 用法：
 *   node 判据/selftest-5010.mjs          # 默认用 5013 端口，不占用 5010
 *   node 判据/selftest-5010.mjs 5010     # 指定端口
 *
 * 覆盖：7 个页面 + 18 个引擎模块 + 3 条只读 API + 1 条真实转换（本地对照表，不调 LLM）
 *
 * **不覆盖**：POST /api/detect-pose-dwpose 与 /api/detect-pose-rtmpose。它们需要外部 Python 解释器，
 * 不属于「拉起 server 就该通过」的范畴。覆盖它们的是 判据/P-dwpose-e2e（requires: server5010 + python）。
 * 这句话必须留着：39 个端点里本文件只碰 4 个，把「自检全绿」读成「所有端点都好」是上一次
 * 「7 页面/18 模块/3 API 全绿、识别按钮点了 500」能共存的直接原因。
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CWD = join(HERE, '..');   // 判据/ 的上一级就是工作台根（server.mjs 所在）
const PORT = Number(process.argv[2] || 5013);
const BASE = `http://127.0.0.1:${PORT}`;

const child = spawn(process.execPath, ['server.mjs'], {
  cwd: CWD,
  env: { ...process.env, DEPLOY_RUN_PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const PAGES = ['/', '/index.html', '/cut-player.html', '/studio/', '/pose-studio.html', '/pose-studio-dual.html', '/shot-reference.html'];
const MODULES = [
  '/vendor/three.module.js', '/js/cut-player.js', '/js/characters.js', '/js/cinematic.js',
  '/js/cinematic-grammar.js', '/js/macro-system.js', '/js/cam-param-guard.js', '/js/game.js',
  '/js/converters/registry.js', '/js/converters/local/index.js', '/js/converters/api/index.js',
  '/js/actions/action-registry.js', '/js/prompt-kb/rules.json', '/lib/cli-core.mjs', '/docs/cli-contract.json',
  '/studio/js/main.js', '/studio/vendor/three.module.js', '/studio/data/intent-mapping.json',
];

const fails = [];
async function get(p) {
  try {
    const r = await fetch(BASE + p);
    const buf = await r.arrayBuffer();
    return { code: r.status, len: buf.byteLength };
  } catch (e) { return { code: 0, len: 0, err: e.message }; }
}
async function post(p, body) {
  try {
    const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { code: r.status, text: (await r.text()).slice(0, 300) };
  } catch (e) { return { code: 0, text: e.message }; }
}

let up = false;
for (let i = 0; i < 40; i++) {
  await sleep(150);
  const h = await get('/api/health');
  if (h.code === 200) { up = true; break; }
}
console.log(`[1/5] server 启动（端口 ${PORT}）: ${up ? 'OK' : 'FAIL'}`);
if (!up) { console.log(log.slice(0, 800)); child.kill(); process.exit(1); }

console.log('[2/5] 页面');
for (const p of PAGES) {
  const r = await get(p);
  const ok = r.code === 200 && r.len > 1000;
  if (!ok) fails.push(`页面 ${p} → ${r.code} ${r.len}B`);
  console.log(`   ${ok ? 'OK  ' : 'FAIL'} ${p.padEnd(24)} ${r.code}  ${r.len} B`);
}

console.log('[3/5] 引擎模块');
for (const p of MODULES) {
  const r = await get(p);
  const ok = r.code === 200 && r.len > 100;
  if (!ok) fails.push(`模块 ${p} → ${r.code} ${r.len}B`);
  console.log(`   ${ok ? 'OK  ' : 'FAIL'} ${p.padEnd(38)} ${r.code}  ${r.len} B`);
}

console.log('[4/5] 只读 API');
for (const p of ['/api/health', '/api/settings', '/api/blueprint-assets']) {
  const r = await get(p);
  const ok = r.code === 200 && r.len > 20;
  if (!ok) fails.push(`API ${p} → ${r.code}`);
  console.log(`   ${ok ? 'OK  ' : 'FAIL'} ${p.padEnd(26)} ${r.code}  ${r.len} B`);
}

// 能力位 == 解释器解析结果（第14轮修的 `__dirname` 缺陷的常驻守卫）
// 缺陷签名：server.mjs 是 ESM，裸写 `__dirname` 抛 ReferenceError 被 catch 吞掉 ⇒
// posepython.txt 永远读不到、health 恒报 poseDetect:false，而前端据此把识别按钮置灰。
// 这里不去读 server 源码，只对「声明」与「服务端实际回答」做一致性比对：
// 本判据按同一套三级规则（POSEPYTHON > 文件首行 > 空）算出应有值，服务端答别的值即红。
{
  let py = process.env.POSEPYTHON || '';
  if (!py) {
    try {
      const t = readFileSync(join(CWD, 'posepython.txt'), 'utf8');
      py = t.split('\n').map(s => s.trim()).find(s => s && !s.startsWith('#')) || '';
    } catch { /* 文件缺失按空处理，与 server 的 catch 同向 */ }
  }
  const want = !!py && existsSync(py);
  let got = null;
  try {
    const r = await fetch(BASE + '/api/health');
    got = (await r.json()).capabilities?.poseDetect;
  } catch { /* 端点不可达由上面的 API 循环报 */ }
  const agree = got === want;
  if (!agree) fails.push(`health.capabilities.poseDetect=${got}，按解释器解析应为 ${want}（「${py || '空'}」）`);
  console.log(`   ${agree ? 'OK  ' : 'FAIL'} health 能力位 poseDetect=${got} == 解释器解析 ${want}`);
}

console.log('[5/5] 转换链路（本地对照表，不调 LLM）');
const bad = await post('/api/convert', {});
const badOk = bad.code === 400;
if (!badOk) fails.push(`/api/convert 参数校验应 400，实际 ${bad.code}`);
console.log(`   ${badOk ? 'OK  ' : 'FAIL'} 空参数校验 → ${bad.code} ${bad.text}`);
const conv = await post('/api/convert', { from: 'storyboard', to: 'story', text: '场景1：废墟上，少年抬头看见信号弹。镜头：中景推近。' });
const convOk = conv.code === 200 && conv.text.includes('output');
if (!convOk) fails.push(`/api/convert 真实转换 → ${conv.code}`);
console.log(`   ${convOk ? 'OK  ' : 'FAIL'} 真实转换 → ${conv.code}`);
if (convOk) console.log(`        ${conv.text.slice(0, 180).replace(/\n/g, ' ')}`);

child.kill();

console.log('');
if (fails.length === 0) {
  console.log(`=== 自检通过：${PAGES.length} 页面 / ${MODULES.length} 模块 / 3 API / 1 转换链路 ===`);
  console.log('    注：本自检不含 2 个姿态端点（需外部 Python 解释器），它们由 判据/P-dwpose-e2e 覆盖');
  process.exit(0);
} else {
  console.log(`=== 自检失败 ${fails.length} 项 ===`);
  fails.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
