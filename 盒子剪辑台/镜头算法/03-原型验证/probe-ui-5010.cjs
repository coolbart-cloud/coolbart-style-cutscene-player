/**
 * 镜头算法研究 —— 5010 网页 UI 实地探查脚本
 * 目的：不是"验证通过/失败"，而是**实地探查**左侧镜头功能区的真实构成，
 *       确认哪些镜头能力真的暴露给用户、揭示它们的底层落点。
 * 教训：纯读代码会漏掉 UI 事实（本项目已两次犯此错），必须实地取证。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const SANDBOX = require('node:path').join(__dirname,'..','..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const CDP_PORT = 9971;
// Edge 用户数据目录放到系统临时目录：避免在项目内产生 edge-* 垃圾目录污染研究结果
const USER_DATA = path.join(os.tmpdir(), 'ca-probe');
const sleep = ms => new Promise(r => setTimeout(r, ms));
function getJson(port, p) {
  return new Promise((res, rej) => {
    http.get({ host: '127.0.0.1', port, path: p }, r => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => {
        try { res(JSON.parse(d)); } catch (e) { res(null); }
      });
    }).on('error', rej);
  });
}
async function poll(fn, t = 30000, s = 300) {
  const st = Date.now();
  while (Date.now() - st < t) {
    try { const v = await fn(); if (v) return v; } catch (e) {}
    await sleep(s);
  }
  return null;
}

(async () => {
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run',
    '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + USER_DATA,
    '--window-size=1600,950', 'http://localhost:5010/cut-player.html'], { stdio: 'ignore' });

  const page = await poll(async () => {
    const ts = await getJson(CDP_PORT, '/json/list');
    return ts && Array.isArray(ts) ? (ts.find(t => t.type === 'page' && t.url.includes('cut-player')) || null) : null;
  });
  if (!page) { console.log('❌ 无法连接 5010'); process.exit(1); }
  console.log('✅ 已连接 5010:', page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error('ws timeout')), 8000); });
  let mid = 0; const pend = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async e => {
    const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __ex: r.result.exceptionDetails.exception ? r.result.exceptionDetails.exception.description : 'exc' };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  await send('Runtime.enable'); await send('Page.enable'); await sleep(4500);

  console.log('\n=========== 探查一：左侧镜头功能区的分区构成 ===========\n');
  const panels = await evalJs(`(()=>{
    const out = {};
    // 镜头功能区里所有带 id 的控件
    const camRoot = document.querySelector('.cam-panel') || document.getElementById('camShotGrid')?.closest('div[class*=cam]');
    const ids = ['camShotGrid','camAnchor','camLens','camSupport','camRelation','camSubject','camCutTime',
                 'camRigGrid','camRigTime','camRigDur','camRigLens','camRigSupport',
                 'camMoveGrid','camMoveTime','camMoveDur','camMoveTarget',
                 'camConvergeGroup','camConvergeRadius',
                 'addRigBtn','addMoveBtn','restoreShotBtn','attachShotStatus','camNodeList','camMacroPreview'];
    out.controls = {};
    for (const id of ids) {
      const el = document.getElementById(id);
      out.controls[id] = el ? { tag: el.tagName, exists: true } : { exists: false };
    }
    // 分区标题
    out.sectionTitles = Array.from(document.querySelectorAll('.cam-section-title, .cam-panel-title, .cam-sub-title'))
      .map(e => e.textContent.trim()).slice(0, 20);
    return out;
  })()`);
  console.log('镜头区控件存在性：');
  if (panels && panels.controls) {
    for (const [id, info] of Object.entries(panels.controls)) {
      console.log('  ' + (info.exists ? '✅' : '❌') + ' ' + id + (info.exists ? ' <' + info.tag + '>' : ''));
    }
  }
  console.log('分区标题:', JSON.stringify(panels && panels.sectionTitles));

  console.log('\n=========== 探查二：运镜网格(camRigGrid)实际渲染了几个积木 ===========\n');
  const rigGrid = await evalJs(`(()=>{
    const g = document.getElementById('camRigGrid');
    if (!g) return { exists:false };
    const btns = Array.from(g.querySelectorAll('.cam-rig-btn'));
    return {
      exists: true,
      count: btns.length,
      labels: btns.map(b => b.textContent.trim()),
      activeLabel: (btns.find(b => b.classList.contains('active')) || {}).textContent?.trim() || null,
    };
  })()`);
  console.log('运镜积木数量:', rigGrid && rigGrid.count);
  console.log('运镜积木:', JSON.stringify(rigGrid && rigGrid.labels));
  console.log('默认选中:', rigGrid && rigGrid.activeLabel);

  console.log('\n=========== 探查三：移动区(camMoveGrid)有什么 ===========\n');
  const moveGrid = await evalJs(`(()=>{
    const g = document.getElementById('camMoveGrid');
    if (!g) return { exists:false };
    const btns = Array.from(g.querySelectorAll('.cam-move-btn'));
    return { exists:true, count: btns.length,
      labels: btns.map(b=>b.textContent.trim()),
      moves: btns.map(b=>b.dataset.move) };
  })()`);
  console.log('移动区:', JSON.stringify(moveGrid));

  console.log('\n=========== 探查四：动作节点能不能携带 rig（函数镜头） ===========\n');
  const rigToNode = await evalJs(`(()=>{
    const p = window._cutPlayer;
    if (!p) return { err:'no player' };
    p.stop(); p._generateScene('plains');
    p.tracks.forEach(t => t.nodes.length = 0);
    p.cameraTrack.nodes.length = 0;
    // 建一个移动动作
    const n = p.addNode('A', { type:'walk', category:'movement', duration:3, label:'走' }, 0);
    // 尝试把 rig 挂到动作节点上
    p.setCameraParam(n.id, 'rig', 'orbit');
    const afterSet = n.rig;
    // 看 setCameraParam 支持哪些 key（探查 allowlist）
    p.setCameraParam(n.id, 'shotType', 'wide');
    return {
      nodeId: n.id,
      rigAfterSet: afterSet,              // undefined = 不支持
      shotType: n.shotType,
      nodeKeys: Object.keys(n).filter(k => !['_','track'].includes(k[0])),
    };
  })()`);
  console.log('动作节点 rig 字段测试结果:', JSON.stringify(rigToNode, null, 2));

  console.log('\n=========== 探查五：自由镜头节点 vs 动作节点 的字段对照 ===========\n');
  const cmp = await evalJs(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p._generateScene('plains');
    p.tracks.forEach(t => t.nodes.length = 0);
    p.cameraTrack.nodes.length = 0;
    // 自由 rig 镜头
    const cam = p.addCameraNode({ type:'rig', rig:'orbit', duration:3 }, 0);
    const act = p.addNode('A', { type:'wave', category:'standard', duration:2, label:'挥手' }, 0);
    const norm = o => o ? Object.keys(o).sort() : null;
    return {
      rigNode: { id: cam && (cam.id||cam), keys: norm(cam) },
      actNode: { id: act && act.id, keys: norm(act) },
      cameraTrackCount: p.cameraTrack.nodes.length,
    };
  })()`);
  console.log(JSON.stringify(cmp, null, 2));

  console.log('\n=========== 探查六：SARare 一次性移动动作 + 建模卡是否显示首尾双视口 ===========\n');
  const cardView = await evalJs(`(()=>{
    const p = window._cutPlayer;
    p.stop(); p._generateScene('plains');
    p.tracks.forEach(t => t.nodes.length = 0);
    p.cameraTrack.nodes.length = 0;
    const n = p.addNode('A', { type:'fly', category:'movement', duration:3, label:'飞行', oneshot:true, animState:'flying' }, 0);
    p.setCameraParam(n.id, 'shotType', 'wide');
    // 切到拼接视图 tab（否则渲染循环早退）
    const chainTab = document.querySelector('.sidebar-tab[data-tab="chain"]');
    if (chainTab) chainTab.click();
    window._charModelFold = window._charModelFold || {};
    window._charModelFold['A'] = false;
    window._charModelActive = 'A';
    window._selectNode(n.id, 'A');
    return { nodeId: n.id, type: n.type };
  })()`);
  await sleep(1500);
  const cardInfo = await evalJs(`(()=>{
    const d = window._miniPreviewDebug ? window._miniPreviewDebug() : null;
    if (!d) return { hasDebug:false };
    return { hasDebug:true, entryCount: d.entryCount,
      roles: (d.entries||[]).map(e=>({ key:e.entryKey, role:e.frameRole })) };
  })()`);
  console.log('移动动作建模卡:', JSON.stringify(cardInfo, null, 2));

  await sleep(300);
  try { edge.kill(); } catch (e) {}
  process.exit(0);
})().catch(e => { console.error('❌ 脚本异常:', e && e.message); process.exit(1); });
