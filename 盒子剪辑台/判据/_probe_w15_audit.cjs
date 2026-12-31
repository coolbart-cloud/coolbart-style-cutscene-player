#!/usr/bin/env node
// 【第31轮b】取证探针：①替身/真身「脚在地下」（山地场景贴地缺口）②小地图人形计数（每动作都画人形）
// 只取证，不预设结论。埋地判据：模型 y < world.getSurfaceHeight(模型x, 模型z) - 0.3 即「陷入地表」。
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = 'http://localhost:5010/cut-player.html';
const PORT = 9715 + Math.floor(Math.random() * 8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});

// 模型 y 取证：真身 + 替身（group.name=__editChar_*），逐个对比所在格地表高度
const BURIED = `(()=>{
  const p = window._cutPlayer;
  const out = [];
  const scan = (g, src) => {
    if (!g || g.parent !== p.scene) return;
    const x = +g.position.x.toFixed(2), z = +g.position.z.toFixed(2), y = +g.position.y.toFixed(2);
    const surf = p.world ? +p.world.getSurfaceHeight(x, z).toFixed(2) : null;
    out.push({ src, name: g.name || '(真身)', x, y, z, surf, gap: surf === null ? null : +(y - surf).toFixed(2) });
  };
  if (p.characterMgr && p.characterMgr.characters) {
    for (const [, c] of p.characterMgr.characters) scan(c.group, 'live');
  }
  for (const o of p.scene.children) if (o.name && String(o.name).startsWith('__editChar_')) scan(o, 'edit');
  return { out, surfaceY: p.surfaceY, sceneType: p.sceneType, hasWorld: !!p.world };
})()`;

// 小地图人形硬计数：window.__mmAvatarDraws（renderMinimap 每帧重置，按 skin 分组）
const AVATARS = `(()=>({ draws: window.__mmAvatarDraws || null,
  n: (window.__lastAllPoints || []).length }))()`;

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-w15-' + PORT);
  const edge = spawn(EDGE, ['--headless=new', '--no-first-run',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1600,1000', URL_], { stdio: 'ignore' });
  let page = null; const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const ts = await getJson('/json/list');
    if (Array.isArray(ts)) { page = ts.find((t) => t.type === 'page' && (t.url || '').includes('cut-player')); if (page) break; }
    await sleep(300);
  }
  if (!page) { console.log('NO PAGE'); edge.kill(); process.exit(2); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws')), 8000); });
  let mid = 0; const pend = new Map(); const exs = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') exs.push(((m.params.exceptionDetails.exception || {}).description) || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, timeout: 60000 });
    if (r.result && r.result.exceptionDetails) return { __ex: ((r.result.exceptionDetails.exception || {}).description) || r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await send('Runtime.enable');
  await sleep(7000);
  const ready = await ev('(()=>!!(window._cutPlayer && window._cutPlayer.tracks))()');
  if (ready !== true) { console.log('NOT READY', JSON.stringify(exs.slice(0, 3))); edge.kill(); process.exit(1); }

  let pass = 0, fail = 0; const fails = [];
  const ok = (c, m, d) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; fails.push(m + (d ? ' —— ' + d : '')); console.log('  ✗ ' + m + (d ? ' —— ' + d : '')); } };

  // 山地宏：3 人各 2 move + 1 fixed，站位/路径分散（山地不压平，地形起伏）
  const MACRO_MT = `['[场景]','type=mountain','',
    '[人物A]','skin=hero pos=2,0,2','0: walk pos=2,0,2 path=6,0,4 dur=2','2.5: wave dur=2','5: walk pos=6,0,4 path=8,0,8 dur=2','',
    '[人物B]','skin=villager pos=-3,0,3','0: walk pos=-3,0,3 path=-6,0,6 dur=2','3: bow dur=2','5: walk pos=-6,0,6 path=-8,0,2 dur=2','',
    '[人物C]','skin=king pos=0,0,-4','0: walk pos=0,0,-4 path=4,0,-6 dur=2','3: talk dur=2'].join('\\n')`;

  console.log('== A 组：山地场景「脚在地下」取证 ==');
  { const r = await ev(`(()=>{ const p=window._cutPlayer; p.stop();
      const text = ${MACRO_MT}; p.importMacroLanguage(text);
      return { tracks: p.tracks.map(t=>t.id), sceneType: p.sceneType }; })()`);
    console.log('  导入:', JSON.stringify(r)); }

  // 播放触发 _generateScene('mountain') + spawn 真身
  await ev('window._cutPlayer.play()');
  await sleep(2500);
  await ev('window._cutPlayer.pause()');
  { const r = await ev(BURIED);
    console.log('  场景:', r.sceneType, 'surfaceY=', r.surfaceY, 'hasWorld=', r.hasWorld);
    for (const row of r.out) console.log('   ', JSON.stringify(row));
    const live = r.out.filter(x => x.src === 'live');
    ok(live.length === 3, 'A1 播放后真身 3 个', '实际 ' + live.length);
    const buriedLive = live.filter(x => x.gap !== null && x.gap < -0.3);
    console.log('  [取证] 真身陷入地表数: ' + buriedLive.length + (buriedLive.length ? ' → ' + buriedLive.map(x=>x.name+'@y='+x.y+'/surf='+x.surf).join(', ') : '（无）')); }

  // seek 到中段 + 开小地图 → 替身出现
  await ev('(()=>{ const p=window._cutPlayer; if(p.timeline) p.timeline.currentTime = 2.0; return true; })()');
  await sleep(400);
  await ev('window._openMinimap(null, "A")');
  await sleep(900);
  { const r = await ev(BURIED);
    console.log('  开图后:');
    for (const row of r.out) console.log('   ', JSON.stringify(row));
    const edit = r.out.filter(x => x.src === 'edit');
    ok(edit.length === 3, 'A2 开图替身 3 个', '实际 ' + edit.length);
    const buriedEdit = edit.filter(x => x.gap !== null && x.gap < -0.3);
    console.log('  [取证] 替身陷入地表数: ' + buriedEdit.length + (buriedEdit.length ? ' → ' + buriedEdit.map(x=>x.name+'@y='+x.y+'/surf='+x.surf).join(', ') : '（无）'));
    ok(edit.every(x => x.gap === null || x.gap >= -0.3), 'A3 [W15-2] 开图替身全部贴地（y ≥ 地表-0.3）', buriedEdit.map(x=>x.name+' gap='+x.gap).join(', '));
    // 真身对照（真身被隐藏但 position 可读；山地 STEP_TOL 边界行为另行追溯，不在本判据内）
    const buriedLive = r.out.filter(x => x.src === 'live' && x.gap !== null && x.gap < -0.3);
    console.log('  [对照] 真身陷入地表数: ' + buriedLive.length + (buriedLive.length ? ' → ' + buriedLive.map(x=>x.name+'@y='+x.y+'/surf='+x.surf).join(', ') : '（无）')); }

  await ev(`document.getElementById('minimapClose').click()`);
  await ev('window._cutPlayer.stop()');
  await sleep(300);

  console.log('\n== B 组：小地图人形计数取证（多动作内容） ==');
  { const r = await ev(`(()=>{ const p=window._cutPlayer; p.stop();
      const text = ${MACRO_MT}; p.importMacroLanguage(text);
      return { tracks: p.tracks.map(t=>t.id) }; })()`);
    ok(JSON.stringify(r.tracks) === '["A","B","C"]', 'B1 导入 3 轨', JSON.stringify(r.tracks)); }

  // 开图 + 让渲染跑一帧（renderMinimap 产出 _lastAllPoints）
  await ev('window._openMinimap(null, "A")');
  await sleep(900);
  { const r = await ev(AVATARS);
    if (!r.draws) { console.log('  [取证] __mmAvatarDraws 无数据（renderMinimap 未跑？）'); fail++; fails.push('B2 无计数数据'); }
    else {
      console.log('  [硬计数] 每帧人形绘制数（按 skin）: ' + JSON.stringify(r.draws));
      const ts = await ev('window._cutPlayer.tracks.map(t=>({id:t.id,skin:t.skin}))');
      for (const t of ts) {
        const c = r.draws[t.skin] || 0;
        ok(c === 1, 'B2 ' + t.id + '(' + t.skin + ') 号人物一屏人形恰 1（硬计数）', '实际 ' + c);
      }
      const wantSkins = new Set(ts.map(t => t.skin));
      const extra = Object.keys(r.draws).filter(k => !wantSkins.has(k));
      ok(extra.length === 0, 'B3 无未知 skin 人形', JSON.stringify(extra));
      ok(Object.keys(r.draws).length === wantSkins.size, 'B4 人形总数=轨道数（每轴恰 1 图标）',
        Object.keys(r.draws).length + ' vs ' + wantSkins.size); } }
  await ev(`document.getElementById('minimapClose').click()`);
  await ev('window._cutPlayer.stop()');

  console.log('\n== 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ==');
  if (fails.length) fails.forEach(f => console.log('  ✗ ' + f));
  edge.kill(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('PROBE ERROR', e); process.exit(3); });
