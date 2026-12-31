#!/usr/bin/env node
// 【第29轮b】主场景角色模型穷举清点（诊断探针，不预设结论）
// 严格口径：主场景角色只能来自两张表 —— characterMgr 真身 / EDIT_CHARS 替身
//   （全项目 new VoxelCharacter 仅三处：characters.js:1654 真身、cut-player.html:11901/11909 替身、
//     cut-player.html:5935 小窗独立场景，不进主场景）。parent===scene 才算在画面上。
// 逐 id 统计：live 数、edit 数、可见数。同一 id 可见数 >1 即「同一人物多个模型」。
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

const AUDIT = `(()=>{
  const p = window._cutPlayer;
  const scene = p.scene;
  const rows = [];
  if (p.characterMgr && p.characterMgr.characters) {
    for (const [k, c] of p.characterMgr.characters) {
      rows.push({ id: k, src: 'live', inScene: !!(c.group && c.group.parent === scene),
                  vis: !!(c.group && c.group.visible && c.group.parent === scene),
                  pos: c.group ? [+c.group.position.x.toFixed(2), +c.group.position.z.toFixed(2)] : null });
    }
  }
  const dbg = (typeof window._editCharsDebug === 'function') ? window._editCharsDebug() : null;
  if (dbg && Array.isArray(dbg.list)) {
    for (const e of dbg.list) {
      rows.push({ id: e.trackId, src: 'edit', inScene: e.inScene === true, vis: e.inScene === true,
                  pos: [e.pos[0], e.pos[2]] });
    }
  }
  const byId = {};
  for (const r of rows) { byId[r.id] = byId[r.id] || { live: 0, edit: 0, vis: 0 }; byId[r.id][r.src]++; if (r.vis) byId[r.id].vis++; }
  return { rows, byId, total: rows.length, visible: rows.filter(r => r.vis).length,
           trackIds: (p.tracks||[]).map(t=>t.id) };
})()`;

(async () => {
  const profile = path.join(os.tmpdir(), 'voxel-edge-audit29-' + PORT);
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
  const show = (tag, r) => {
    const parts = Object.keys(r.byId).map(k => `${k}: live=${r.byId[k].live} edit=${r.byId[k].edit} 可见=${r.byId[k].vis}`);
    console.log('\n[' + tag + '] 轨道=' + JSON.stringify(r.trackIds) + ' 模型总数=' + r.total + ' 可见=' + r.visible);
    console.log('   ' + (parts.length ? parts.join(' | ') : '(无角色模型)'));
  };

  const MACRO3 = `['[场景]','type=plains','',
    '[人物A]','skin=hero pos=0,0,0','0: walk pos=0,0,0 path=3,0,0 dur=2','3: wave dur=2','',
    '[人物B]','skin=villager pos=4,0,4','0: walk pos=4,0,4 path=4,0,8 dur=2','3: bow dur=2','',
    '[人物C]','skin=hero pos=-4,0,4','0: walk pos=-4,0,4 path=-8,0,4 dur=2','3: talk dur=2'].join('\\n')`;
  const MACRO2 = `['[场景]','type=plains','',
    '[人物A]','skin=hero pos=0,0,0','0: walk pos=0,0,0 path=2,0,0 dur=2','',
    '[人物B]','skin=villager pos=4,0,4','0: walk pos=4,0,4 path=4,0,6 dur=2'].join('\\n')`;

  { const r = await ev(AUDIT); show('S0 冷启', r);
    ok(r.total === 0, 'S0 冷启场景 0 个角色模型', '实际 ' + r.total); }

  { const r = await ev(`(()=>{ const p=window._cutPlayer; p.stop();
      const text = ${MACRO3}; p.importMacroLanguage(text);
      if (p.sceneParams && p.sceneParams.type) p._generateScene(p.sceneParams.type, p.sceneParams);
      window.refreshAll && window.refreshAll();
      return ${AUDIT}; })()`);
    show('S1 导入3人(未播)', r);
    ok(r.trackIds.length === 3, 'S1 轨道数=3', JSON.stringify(r.trackIds));
    ok(r.total === 0, 'S1 未播放 → 场景无角色模型（导入不建模型）', '实际 ' + r.total); }

  { await ev(`(()=>{ window._cutPlayer.play(); return 1; })()`); await sleep(1200);
    const r = await ev(AUDIT); show('S2 播放中', r);
    ok(r.total === 3 && r.visible === 3, 'S2 播放中场景恰 3 个可见模型', '总 ' + r.total + ' 可见 ' + r.visible);
    ok(Object.keys(r.byId).every(k => r.byId[k].vis <= 1), 'S2 每个 id 可见模型 ≤1', JSON.stringify(r.byId)); }

  { await ev(`(()=>{ const p=window._cutPlayer; if (typeof p.pause==='function') p.pause(); return p.isPlaying; })()`);
    await sleep(400);
    const r = await ev(AUDIT); show('S3 暂停', r);
    ok(r.total === 3, 'S3 暂停态场景仍 3 个模型（真身保留）', '实际 ' + r.total);
    ok(Object.keys(r.byId).every(k => r.byId[k].vis <= 1), 'S3 每个 id 可见模型 ≤1', JSON.stringify(r.byId)); }

  { await ev(`(()=>{ window._cutPlayer.seek(1.0); return 1; })()`); await sleep(700);
    const r = await ev(AUDIT); show('S4 seek', r);
    ok(r.total === 3, 'S4 seek 后场景 3 个模型', '实际 ' + r.total);
    ok(Object.keys(r.byId).every(k => r.byId[k].vis <= 1), 'S4 每个 id 可见模型 ≤1', JSON.stringify(r.byId)); }

  { await ev(`(()=>{ window._openMinimap(null,'A'); return 1; })()`); await sleep(1000);
    const r = await ev(AUDIT); show('S5 开小地图', r);
    ok(r.visible === 3, 'S5 开图后可见模型=3（替身顶替真身）', '实际 ' + r.visible);
    ok(Object.keys(r.byId).every(k => r.byId[k].vis <= 1), 'S5 每个 id 可见模型 ≤1 ← 重影判据', JSON.stringify(r.byId));
    console.log('     ↳ 总模型 ' + r.total + '（真身 ' + r.rows.filter(x=>x.src==='live').length + ' 已隐藏 + 替身 ' + r.rows.filter(x=>x.src==='edit').length + ' 可见）'); }

  { await ev(`document.getElementById('minimapClose').click()`); await sleep(600);
    const r = await ev(AUDIT); show('S6 关图', r);
    ok(r.total === 3 && r.visible === 3, 'S6 关图后 3 个模型全可见（真身恢复）', '总 ' + r.total + ' 可见 ' + r.visible); }

  { const r = await ev(`(()=>{ const p=window._cutPlayer;
      const text = ${MACRO2}; p.importMacroLanguage(text);
      if (p.sceneParams && p.sceneParams.type) p._generateScene(p.sceneParams.type, p.sceneParams);
      window.refreshAll && window.refreshAll();
      return ${AUDIT}; })()`);
    show('S7 换2人宏(未播)', r);
    ok(r.trackIds.length === 2, 'S7 轨道数=2', JSON.stringify(r.trackIds));
    ok(r.total === 0, 'S7 导入新内容后场景无残留模型 ← 幽灵判据（现状：旧真身留场）', '实际 ' + r.total + ' ' + JSON.stringify(r.byId)); }

  { await ev(`(()=>{ window._cutPlayer.seek(0.5); return 1; })()`); await sleep(700);
    const r = await ev(AUDIT); show('S8 换内容后seek', r);
    ok(r.total === 2 && r.visible === 2, 'S8 seek 后恰 2 个模型（清场重建）', '总 ' + r.total + ' 可见 ' + r.visible);
    ok(Object.keys(r.byId).every(k => r.byId[k].vis <= 1), 'S8 每个 id 可见模型 ≤1', JSON.stringify(r.byId)); }

  { const r = await ev(`(()=>{ const p=window._cutPlayer;
      let move=0, fixed=0, avatar=0;
      for (const t of p.tracks) for (const n of (t.nodes||[])) {
        const isMove = ['walk','run','sprint','jump','leap_fwd','leap_back','fly','slide','climb','swim'].some(k=>String(n.type||'').includes(k));
        if (isMove) { move++; avatar+=1; } else { fixed++; avatar+=1; }
      }
      return { tracks:p.tracks.length, move, fixed, avatarPerRedraw: avatar, nodes:p.tracks.map(t=>(t.nodes||[]).length) }; })()`);
    console.log('\n[S9 小地图人形口径] ' + JSON.stringify(r));
    console.log('     ↳ 第30轮 W14-4 人形收敛：每动作 1 个人形（移动=终点；其余圆点）');
    ok(r.avatarPerRedraw === r.tracks, 'S9 人形数=轨道数（每人形=该人物当前焦点）', '实际 ' + r.avatarPerRedraw + '/' + r.tracks); }

  // S10 内容自带 5 个人物（超出「最多 3」）
  { const r = await ev(`(()=>{ const p=window._cutPlayer; p.stop();
      const lines = ['[场景]','type=plains',''];
      for (const id of ['A','B','C','D','E']) {
        lines.push('[人物'+id+']','skin=hero pos='+(['0','4','8','-4','-8'][['A','B','C','D','E'].indexOf(id)])+',0,0','0: wave dur=2','');
      }
      p.importMacroLanguage(lines.join('\\n'));
      if (p.sceneParams && p.sceneParams.type) p._generateScene(p.sceneParams.type, p.sceneParams);
      p.seek(0.5);
      return ${AUDIT}; })()`);
    show('S10 五人物宏', r);
    ok(r.trackIds.length === 5, 'S10 [现状取证] 5 人物宏照单全收，无 3 人上限', '轨道 ' + JSON.stringify(r.trackIds));
    ok(r.total === 5, 'S10 场景出现 5 个角色模型', '实际 ' + r.total); }

  // S11 开图状态下换内容（幽灵 + 替身叠加）
  { const r = await ev(`(()=>{ const p=window._cutPlayer; p.stop();
      const t3 = ['[场景]','type=plains','','[人物A]','skin=hero pos=0,0,0','0: wave dur=2','',
        '[人物B]','skin=villager pos=4,0,4','0: wave dur=2','','[人物C]','skin=hero pos=-4,0,4','0: wave dur=2'].join('\\n');
      p.importMacroLanguage(t3);
      if (p.sceneParams && p.sceneParams.type) p._generateScene(p.sceneParams.type, p.sceneParams);
      p.seek(0.5);
      window._openMinimap(null,'A');
      return ${AUDIT}; })()`);
    show('S11a 3人+seek+开图', r);
    const r2 = await ev(`(()=>{ const p=window._cutPlayer;
      const t2 = ['[场景]','type=plains','','[人物A]','skin=hero pos=0,0,0','0: wave dur=2','',
        '[人物B]','skin=villager pos=4,0,4','0: wave dur=2'].join('\\n');
      p.importMacroLanguage(t2);
      if (p.sceneParams && p.sceneParams.type) p._generateScene(p.sceneParams.type, p.sceneParams);
      window.refreshAll && window.refreshAll();
      return ${AUDIT}; })()`);
    await sleep(800);
    const r3 = await ev(AUDIT);
    show('S11b 开图状态换成2人宏', r3);
    ok(r3.trackIds.length === 2, 'S11b 轨道=2', JSON.stringify(r3.trackIds));
    ok(r3.total === 2 && !r3.byId['C'], 'S11b [W14-2] 幽灵 C 已清：场景恰 2 模型（A/B 替身）', '实际 ' + r3.total + ' ' + JSON.stringify(r3.byId));
    ok(Object.keys(r3.byId).every(k => r3.byId[k].vis <= 1), 'S11b 每个 id 可见模型 ≤1 ← 用户所见多模型的核心判据', JSON.stringify(r3.byId)); }

  // S12 F1 重复段合并是否仍生效
  { const r = await ev(`(()=>{ const p=window._cutPlayer; p.stop();
      const t = ['[场景]','type=plains','','[人物A]','skin=hero','0: wave dur=2','',
        '[人物B]','skin=villager','0: bow dur=2','','[人物A]','skin=king','1: talk dur=3'].join('\\n');
      p.importMacroLanguage(t);
      return { tracks:p.tracks.map(x=>x.id), nA:p.tracks.filter(x=>x.id==='A').length,
               actsA:(p.tracks.find(x=>x.id==='A')||{nodes:[]}).nodes.length,
               warn:(p.macroWarnings||[]).map(w=>w.reason) }; })()`);
    console.log('\n[S12 重复段宏] ' + JSON.stringify(r));
    ok(JSON.stringify(r.tracks) === '["A","B"]', 'S12 F1 重复段合并生效 tracks=[A,B]', JSON.stringify(r.tracks));
    ok(r.actsA === 2, 'S12 首轨动作并集=2', '实际 ' + r.actsA);
    ok((r.warn||[]).includes('duplicate-char'), 'S12 duplicate-char 告警点名', JSON.stringify(r.warn)); }

  // S13 决定性时序判据：seek+开图后持续 2.5s × 16 次采样，每次每 id 可见 ≤1
  //   （第30轮教训：第29轮探针 300ms 单次采样恰落在被覆盖前 = 假绿；本场景要求持续状态）
  { await ev(`(()=>{ const p=window._cutPlayer; p.stop();
      const t3 = ['[场景]','type=plains','','[人物A]','skin=hero pos=0,0,0','0: walk pos=0,0,0 path=3,0,0 dur=2','3: wave dur=2','',
        '[人物B]','skin=villager pos=4,0,4','0: walk pos=4,0,4 path=4,0,8 dur=2','','[人物C]','skin=hero pos=-4,0,4','0: walk pos=-4,0,4 path=-8,0,4 dur=2'].join('\\n');
      p.importMacroLanguage(t3);
      if (p.sceneParams && p.sceneParams.type) p._generateScene(p.sceneParams.type, p.sceneParams);
      p.seek(0.5);
      window._openMinimap(null,'A');
      return 1; })()`);
    let allGood = true; const bad = [];
    for (let i = 0; i < 16; i++) {
      await sleep(150);
      const s = await ev(`(()=>{ const p=window._cutPlayer;
        const rows=[];
        for (const [k,c] of p.characterMgr.characters) rows.push({id:k,src:'live',vis:!!(c.group&&c.group.visible&&c.group.parent===p.scene)});
        const dbg=(typeof window._editCharsDebug==='function')?window._editCharsDebug():null;
        if (dbg) for (const e of dbg.list) rows.push({id:e.trackId,src:'edit',vis:e.inScene===true});
        const byId={}; for (const r of rows){ byId[r.id]=byId[r.id]||0; if(r.vis) byId[r.id]++; }
        return { byId, vis: rows.filter(r=>r.vis).length }; })()`);
      const over = Object.entries(s.byId).filter(([, v]) => v > 1);
      if (over.length || s.vis !== 3) { allGood = false; bad.push(`+${(i+1)*150}ms ` + JSON.stringify(s.byId)); }
    }
    ok(allGood, 'S13 [决定性] seek+开图持续 2.5s×16 采样：每 id 可见模型 ≤1 且总数=3', bad.length ? bad.slice(0, 3).join(' | ') : '全部 16 次通过');
    // 收尾：关图恢复
    await ev(`document.getElementById('minimapClose').click()`); await sleep(400);
    const fin = await ev(AUDIT);
    ok(fin.total === 3 && fin.visible === 3, 'S13 收尾关图后 3 模型全可见（真身恢复）', JSON.stringify(fin.byId)); }

  // S14 三人上限（W14-3）：4 人物宏导入 → char-limit 告警放行
  { const r = await ev(`(()=>{ const p=window._cutPlayer; p.stop();
      const lines = ['[场景]','type=plains',''];
      for (const id of ['A','B','C','D']) lines.push('[人物'+id+']','skin=hero pos=0,0,0','0: wave dur=2','');
      p.importMacroLanguage(lines.join('\\n'));
      return { tracks:p.tracks.length, warn:(p.macroWarnings||[]).map(w=>w.reason) }; })()`);
    console.log('\n[S14 四人物宏] ' + JSON.stringify(r));
    ok(r.tracks === 4, 'S14 [现状取证] 导入放行 4 轨（保数据不拒收）', '实际 ' + r.tracks);
    ok((r.warn||[]).includes('char-limit'), 'S14 char-limit 告警点名（W14-3）', JSON.stringify(r.warn)); }

  // S15 幽灵清除复核（W14-2）：3 人 seek 后换 2 人宏（未播）→ 场景 0 模型
  { const r = await ev(`(()=>{ const p=window._cutPlayer; p.stop();
      const t3 = ['[场景]','type=plains','','[人物A]','skin=hero pos=0,0,0','0: wave dur=2','',
        '[人物B]','skin=villager pos=4,0,4','0: wave dur=2','','[人物C]','skin=hero pos=-4,0,4','0: wave dur=2'].join('\\n');
      p.importMacroLanguage(t3);
      if (p.sceneParams && p.sceneParams.type) p._generateScene(p.sceneParams.type, p.sceneParams);
      p.seek(0.5);
      const t2 = ['[场景]','type=plains','','[人物A]','skin=hero pos=0,0,0','0: wave dur=2','',
        '[人物B]','skin=villager pos=4,0,4','0: wave dur=2'].join('\\n');
      p.importMacroLanguage(t2);
      if (p.sceneParams && p.sceneParams.type) p._generateScene(p.sceneParams.type, p.sceneParams);
      window.refreshAll && window.refreshAll();
      return ${AUDIT}; })()`);
    show('S15 换内容清幽灵', r);
    ok(r.total === 0, 'S15 [W14-2] 换内容后场景 0 模型（幽灵根除）', '实际 ' + r.total + ' ' + JSON.stringify(r.byId)); }

  const errs = exs.filter(x => !/ResizeObserver/.test(x));
  console.log('\n运行期异常: ' + (errs.length ? JSON.stringify(errs.slice(0, 3)) : '无'));
  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项:'); fails.forEach(f => console.log('  - ' + f)); }
  edge.kill();
  process.exit(fail ? 1 : 0);
})();
