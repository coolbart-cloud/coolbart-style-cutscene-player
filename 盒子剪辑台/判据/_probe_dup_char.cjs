#!/usr/bin/env node
// 【第29轮】人物重复建模修正运行时探针：F1 合并导入 / F3 替身×真身重影 / F5 删轨清真身
// 场景A（F1）：importMacroLanguage 含重复 [人物A] 段 → tracks=2（A,B）且 warnings 点名；
// 场景B（F3）：seek 暂停态（真身在场）→ 开小地图（替身重建）→ 同 id 真身 visible=false、
//             替身在场（可见模型数 ≤1）；关图 → 真身恢复 visible=true；
// 场景C（F5）：暂停态 removeTrack('B') → characterMgr 不再有 'B'（无孤儿模型）。
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL_ = 'http://localhost:5010/cut-player.html';
const PORT = 9695 + Math.floor(Math.random() * 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((res) => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let d = ''; r.on('data', (c) => d += c); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
  });
  req.on('error', () => res(null));
  req.setTimeout(2000, () => { req.destroy(); res(null); });
});
(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-dup29-' + PORT);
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
  if (ready !== true) { console.log('NOT READY', JSON.stringify(exs.slice(0,3))); edge.kill(); process.exit(1); }

  let pass = 0, fail = 0; const fails = [];
  const ok = (c, m, d) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; fails.push(m + (d ? ' —— ' + d : '')); console.log('  ✗ ' + m + (d ? ' —— ' + d : '')); } };

  // ===== 场景A：F1 重复段合并导入 =====
  {
    const r = await ev(`(()=>{
      const p = window._cutPlayer;
      p.stop(); p.tailDuration = null;
      const text = [
        '[场景]','type=plains','',
        '[人物A]','skin=hero pos=0,0,0','0: wave dur=2','',
        '[人物B]','skin=villager pos=3,0,0','0.5: bow dur=2','',
        '[人物A]','skin=king pos=-4,0,0','1: talk dur=3',
      ].join('\\n');
      p.importMacroLanguage(text);
      return {
        tracks: p.tracks.map(t=>t.id),
        nA: p.tracks.filter(t=>t.id==='A').length,
        actionsA: (p.tracks.find(t=>t.id==='A')||{nodes:[]}).nodes.length,
        warn: (p.macroWarnings||[]).map(w=>w.reason),
        skinsA: p.tracks.filter(t=>t.id==='A').map(t=>t.skin),
      };
    })()`);
    if (r && r.__ex) { console.log('场景A 异常:', r.__ex); }
    else {
      ok(JSON.stringify(r.tracks) === '["A","B"]', 'A1 重复段合并：tracks=[A,B]（原 [A,B,A]）', JSON.stringify(r.tracks));
      ok(r.nA === 1, 'A2 id=A 的轨恰 1 条', '实际 ' + r.nA);
      ok(r.actionsA === 2, 'A3 首轨动作并集 wave+talk（2 个节点）', '实际 ' + r.actionsA);
      ok(JSON.stringify(r.skinsA) === '["hero"]', 'A4 首段 skin=hero 为准（king 不覆盖）', JSON.stringify(r.skinsA));
      ok((r.warn||[]).includes('duplicate-char'), 'A5 macroWarnings 点名 duplicate-char', JSON.stringify(r.warn));
    }
  }

  // ===== 场景B：F3 替身×真身重影（seek 暂停态 + 开图） =====
  {
    const r1 = await ev(`(()=>{
      const p = window._cutPlayer;
      p.seek(0.5);                    // 暂停态：真身已重放生成
      const live = p.characterMgr.get('A');
      return { hasLive: !!live, liveVisible: live ? live.group.visible : null };
    })()`);
    ok(r1.hasLive === true && r1.liveVisible === true, 'B1 seek 暂停态真身在场且可见', JSON.stringify(r1));
    const r2 = await ev(`(()=>{
      window._openMinimap(null, 'A'); // 开小地图：替身重建
      return window._editCharsDebug();
    })()`);
    await sleep(300);
    const r3 = await ev(`(()=>{
      const p = window._cutPlayer;
      const live = p.characterMgr.get('A');
      const edit = [...p.scene.children].filter(g=>g.name==='__editChar_A');
      const visCount = (live&&live.group&&live.group.visible?1:0) + edit.filter(g=>g.visible).length;
      return { liveVisible: live?live.group.visible:null, editCount: edit.length, visibleModelsA: visCount, open: window._isMinimapOpen() };
    })()`);
    ok(r3.open === true, 'B2 小地图已打开');
    ok(r3.editCount === 1, 'B3 编辑态替身 __editChar_A 恰 1 个', '实际 ' + r3.editCount);
    ok(r3.liveVisible === false, 'B4 真身已被隐藏（visible=false）——重影根除', '实际 ' + r3.liveVisible);
    ok(r3.visibleModelsA === 1, 'B5 人物A 可见模型数=1（原 2）', '实际 ' + r3.visibleModelsA);
    // 关图 → 真身恢复可见
    await ev(`document.getElementById('minimapClose').click()`);
    await sleep(300);
    const r4 = await ev(`(()=>{
      const p = window._cutPlayer;
      const live = p.characterMgr.get('A');
      const edit = [...p.scene.children].filter(g=>g.name==='__editChar_A');
      return { liveVisible: live?live.group.visible:null, editCount: edit.length, open: window._isMinimapOpen() };
    })()`);
    ok(r4.open === false, 'B6 小地图已关闭');
    ok(r4.editCount === 0, 'B7 关图替身已清理', '实际 ' + r4.editCount);
    ok(r4.liveVisible === true, 'B8 关图后真身恢复可见（恢复路径②）', '实际 ' + r4.liveVisible);
  }

  // ===== 场景C：F5 暂停态删轨清真身 =====
  {
    const r = await ev(`(()=>{
      const p = window._cutPlayer;
      const before = { hasB: !!p.characterMgr.get('B'), tracks: p.tracks.map(t=>t.id) };
      p.removeTrack('B');
      return { before, after: { hasB: !!p.characterMgr.get('B'), tracks: p.tracks.map(t=>t.id) } };
    })()`);
    ok(r.before.hasB === true, 'C1 删轨前真身 B 在场（暂停态）');
    ok(r.after.hasB === false, 'C2 removeTrack 同步清真身（原缺陷：孤儿留场）', JSON.stringify(r.after));
    ok(JSON.stringify(r.after.tracks) === '["A"]', 'C3 轨道数组行为正常');
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`_probe_dup_char：${pass} / ${pass + fail}${fail ? '　' + fail + ' 红' : '　全绿'}`);
  if (fail) { console.log('失败项:\n  - ' + fails.join('\n  - ')); }
  if (exs.length) console.log('页面异常(前3):', JSON.stringify(exs.slice(0, 3)));
  edge.kill();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('PROBE ERROR', e && e.message); process.exit(3); });
