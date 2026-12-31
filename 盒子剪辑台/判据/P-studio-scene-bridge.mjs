// P-studio-scene-bridge.mjs — 影棚场景预读/开关/窗口注入/播放对位 统一判据
// 覆盖：桥接模块摘要与预读代码、锚点夹取、7×7 区块窗口平移收集、49 区块清零与单次重建、
//       主页/剪辑台/HTML 关键接线（避免两层开关与旧全量注入回归）。
import fs from 'node:fs';
import { encodeStudioWorldData } from '../js/studio-world-codec.js';
import { normalizeWeather, normalizeWeatherState, weatherValueFromState, WEATHER_OPTIONS, WEATHER_VISUALS } from '../js/weather-presets.js';
import {
  STUDIO_BRIDGE_VERSION,
  inspectStudioScene,
  buildStudioSceneCode,
  resolveStudioAnchor,
  collectStudioSceneBlocks,
  injectStudioSceneIntoWorld,
} from '../js/studio-scene-bridge.js';

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

// ---- 1. 构造与真实影棚同口径的合成存档：固定 400×400，保存相机 (-96,-88)，木屋在 (-100..-94,-100..-94) ----
// 地皮铺满播放可见 7×7 区块（原始坐标 x[-144,-33] z[-136,-25]），其余地皮用 400×400 groundBounds 声明。
const runs = [];
for (let z = -136; z <= -25; z++) {
  for (let x = -144; x <= -33; x++) {
    runs.push([x, z, 13, 13, 2]); // 基座泥土
    runs.push([x, z, 14, 14, 1]); // 草表层
  }
}
const baseCount = 112 * 112 * 2;
let houseCount = 0;
for (let y = 15; y <= 18; y++) {
  for (let z = -100; z <= -94; z++) {
    for (let x = -100; x <= -94; x++) {
      if ((x + y + z + 300) % 7 === 6) continue;
      runs.push([x, z, y, y, 4]);
      houseCount++;
    }
  }
}
const meta = {
  plotMode: 'fixed',
  groundBounds: { minX: -200, maxX: 199, minZ: -200, maxZ: 199 },
  camera: { x: -96, y: 15, z: -88, yaw: 0, pitch: 0 },
  blockCount: baseCount + houseCount,
  equipment: {},
};
const raw = JSON.stringify(encodeStudioWorldData(meta, runs));

// ---- 2. inspectStudioScene ----
const info = inspectStudioScene(raw);
check('inspect 摘要 ok', info.ok === true && info.hasData === true, JSON.stringify({ ok: info.ok, err: info.error }));
check('固定地皮 400×400 识别正确', info.plotMode === 'fixed' && info.width === 400 && info.depth === 400, `${info.plotMode} ${info.width}x${info.depth}`);
check('总方块数 = 基底 + 布景', info.blockCount === baseCount + houseCount, `${info.blockCount}`);
check('布景方块数不把干净地皮算进去', info.structureBlocks === houseCount, `${info.structureBlocks} vs ${houseCount}`);
check('布景原始范围 x[-100,-94] z[-100,-94]', info.structureBounds
  && info.structureBounds.minX === -100 && info.structureBounds.maxX === -94
  && info.structureBounds.minZ === -100 && info.structureBounds.maxZ === -94, JSON.stringify(info.structureBounds));
check('锚点取保存相机并夹到地皮内', info.anchor.x === -96 && info.anchor.z === -88 && info.anchor.source === 'camera', JSON.stringify(info.anchor));
check('播放入镜 7×7 区块 = 112×112', info.viewWidth === 112 && info.viewDepth === 112 && info.radiusChunks === 3);

// 解析失败/空存档不抛
check('空存档返回 ok:false', inspectStudioScene('').ok === false && inspectStudioScene('').error === 'empty');
check('坏 JSON 返回 parse-error', inspectStudioScene('{bad').ok === false && inspectStudioScene('{bad').error === 'parse-error');
check('无方块返回 no-blocks', inspectStudioScene(JSON.stringify({ v: 3, blocks: '', groundBounds: meta.groundBounds })).ok === false);

// ---- 3. 预读代码：勾选/不勾选/天气/截断 ----
const codeOn = buildStudioSceneCode(info, { enabled: true, weather: '', truncated: false });
check('启用预读代码含 [场景] + studio=1', /^\[场景\]/.test(codeOn) && codeOn.includes('\nstudio=1'));
check('启用预读代码含地皮/方块/对位注释', codeOn.includes('固定地皮 400×400') && codeOn.includes('布景 ') && codeOn.includes('(-96, -88) → 播放原点'));
const codeOff = buildStudioSceneCode(info, { enabled: false, weather: 'rain', truncated: true });
check('未启用预读代码不写 studio=1（仅注释说明）', !/^studio=1$/m.test(codeOff) && codeOff.includes('studio 未启用'));
const codeDisabled = buildStudioSceneCode(info, { enabled: true, weather: '', weatherState: 'disabled' });
check('天气与截断提示写入代码', codeOff.includes('weather=rain') && codeOff.includes('超限未写'));
const codeDefault = buildStudioSceneCode(info, { enabled: true, weather: '' });
check('未选天气预读代码注明默认不启用', !/^weather=/m.test(codeDefault) && codeDefault.includes('未选择（默认不启用）'));

// ---- 3b. 天气预设共享模块（真实颗粒规格） ----
check('天气选项 6 种齐全（晴朗/雨/雪/雾/阴/暴风）',
  WEATHER_OPTIONS.map(o => o.value).join(',') === 'clear,rain,snow,fog,overcast,storm'
  && WEATHER_OPTIONS.map(o => o.label).join(',') === '晴朗,雨,雪,雾,阴,暴风');
check('天气别名归一 + 状态口径', normalizeWeather('雨') === 'rain' && normalizeWeather('暴雨') === 'storm'
  && normalizeWeatherState('禁用天气') === 'disabled' && normalizeWeatherState('') === ''
  && weatherValueFromState('disabled') === '' && weatherValueFromState('rain') === 'rain');
check('雨/暴风用细线雨丝，雪用极小点（非体素方块）', WEATHER_VISUALS.rain.emitter.type === 'rain'
  && WEATHER_VISUALS.storm.emitter.type === 'storm' && WEATHER_VISUALS.snow.emitter.type === 'snow'
  && WEATHER_VISUALS.rain.emitter.length <= 0.8 && WEATHER_VISUALS.snow.emitter.size <= 0.08
  && WEATHER_VISUALS.rain.emitter.windX !== 0 && WEATHER_VISUALS.storm.emitter.count > WEATHER_VISUALS.rain.emitter.count);
check('雾/阴不铺粒子、只改环境', WEATHER_VISUALS.fog.emitter === null && WEATHER_VISUALS.overcast.emitter === null
  && WEATHER_VISUALS.fog.fogFar < 60 && WEATHER_VISUALS.overcast.ambientIntensity != null);

// ---- 4. 锚点夹取：相机贴边时保证 7×7 窗口不越界 ----
const clampLeft = resolveStudioAnchor({ camera: { x: -250, z: 500 } }, meta.groundBounds, 3);
check('锚点夹到地皮内（左/上边界）', clampLeft.x === -200 + 48 && clampLeft.z === 199 - 63, JSON.stringify(clampLeft));
const centered = resolveStudioAnchor({}, { minX: -5, maxX: 5, minZ: -5, maxZ: 5 }, 3);
check('小地皮回退中心对位', Number.isFinite(centered.x) && Number.isFinite(centered.z));

// ---- 5. collectStudioSceneBlocks：平移 + 只取可见 7×7 区块 ----
const data = JSON.parse(raw);
const col = collectStudioSceneBlocks(data, { radiusChunks: 3 });
check('收集到可见窗口内的全部方块', col.ok === true && col.count === baseCount + houseCount, `${col.count}`);
check('平移后木屋落在 x[-4,2] z[-12,-6] 且 y15 有建筑方块', col.blocks.some((b) => b.x === -4 && b.z === -12 && b.y === 15)
  && col.blocks.filter((b) => b.y >= 15).every((b) => b.x >= -4 && b.x <= 2 && b.z >= -12 && b.z <= -6));
check('收集范围限制在 -48..63', col.worldBounds.minX === -48 && col.worldBounds.maxX === 63 && col.worldBounds.minZ === -48 && col.worldBounds.maxZ === 63);
// 远端独立方块：相对锚点 (-96,-88) 世界坐标 (40,40)，只落进 r=3 的 7×7 窗口、落不进 r=1 的 3×3 窗口
const farRaw = JSON.stringify(encodeStudioWorldData({ ...meta, blockCount: meta.blockCount + 1 }, [...runs, [-56, -48, 15, 15, 5]]));
const farData = JSON.parse(farRaw);
const colFar3 = collectStudioSceneBlocks(farData, { radiusChunks: 3 });
const colTiny = collectStudioSceneBlocks(farData, { radiusChunks: 1 });
const tinyBase = 48 * 48 * 2;
check('r=3 窗口包含远端方块 (40,40)', colFar3.ok === true && colFar3.count === baseCount + houseCount + 1
  && colFar3.blocks.some((b) => b.x === 40 && b.z === 40 && b.type === 5), `${colFar3.count}`);
check('窗口缩到 3×3 时仅保留范围内方块（远端方块被裁掉）', colTiny.ok === true && colTiny.count === tinyBase + houseCount
  && !colTiny.blocks.some((b) => b.x === 40 && b.z === 40), `${colTiny.count}`);

// ---- 6. injectStudioSceneIntoWorld：整窗清零 + 直写 + 每区块只重建一次 ----
const CHUNK = 16, AREA = 256, HEIGHT = 256;
const chunks = new Map();
const rebuilt = [];
const keyOf = (cx, cz) => cx + ',' + cz;
function ensureChunk(cx, cz) {
  const key = keyOf(cx, cz);
  if (!chunks.has(key)) chunks.set(key, { blocks: new Uint16Array(AREA * HEIGHT) });
  return chunks.get(key);
}
for (let cz = -3; cz <= 3; cz++) for (let cx = -3; cx <= 3; cx++) ensureChunk(cx, cz);
// 在远角区块 (3,3) 放旧丘陵残留，旧实现参数错位只清 z=0 一排会残留
ensureChunk(3, 3).blocks[0 + 0 * 16 + 10 * AREA] = 9;
const fakeWorld = {
  chunks,
  revision: 0,
  chunkKey: keyOf,
  _chunkAt(x, z) { return ensureChunk(Math.floor(x / CHUNK), Math.floor(z / CHUNK)); },
  _rebuildChunk(key) { rebuilt.push(key); },
  getBlock(x, y, z) {
    const c = chunks.get(keyOf(Math.floor(x / CHUNK), Math.floor(z / CHUNK)));
    if (!c) return 0;
    const lx = ((x % CHUNK) + CHUNK) % CHUNK;
    const lz = ((z % CHUNK) + CHUNK) % CHUNK;
    return c.blocks[lx + lz * CHUNK + y * AREA];
  },
};
const inj = injectStudioSceneIntoWorld(fakeWorld, data, { radiusChunks: 3 });
check('注入成功并报告写入数', inj.ok === true && inj.injected === baseCount + houseCount && inj.activeChunks === 49, JSON.stringify({ ok: inj.ok, injected: inj.injected, chunks: inj.activeChunks }));
check('原点地皮已按影棚口径铺好（y14 草/ y13 泥土）', fakeWorld.getBlock(0, 14, 0) === 1 && fakeWorld.getBlock(0, 13, 0) === 2);
check('木屋完整落位：(-4,15,-12) 有建筑方块', fakeWorld.getBlock(-4, 15, -12) !== 0);
check('远角区块 (3,3) 的旧残留被清空（修复参数错位）', fakeWorld.getBlock(48, 10, 48) === 0);
check('每个窗口区块恰好重建一次', rebuilt.length === 49 && new Set(rebuilt).size === 49, `rebuilt=${rebuilt.length}`);
check('世界 revision 递增', fakeWorld.revision === 1);
check('非世界对象安全返回', injectStudioSceneIntoWorld(null, data).ok === false);

// ---- 7. 接线检查：唯一开关、预读代码、天气待优化提示、注入后重算地面高度 ----
const gameSrc = fs.readFileSync(new URL('../js/game.js', import.meta.url), 'utf8');
const cutSrc = fs.readFileSync(new URL('../js/cut-player.js', import.meta.url), 'utf8');
const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const cutHtml = fs.readFileSync(new URL('../cut-player.html', import.meta.url), 'utf8');
check('bridge 版本已声明', typeof STUDIO_BRIDGE_VERSION === 'string' && STUDIO_BRIDGE_VERSION.length >= 8);
check('主页引用桥接模块（预读/代码/偏好）', /studio-scene-bridge\.js/.test(gameSrc)
  && /buildStudioSceneCode\(/.test(gameSrc) && /writeStudioEnabledPreference\(/.test(gameSrc) && /inspectStudioScene\(/.test(gameSrc));
check('场景配置与窗口3宏解耦（勾选/天气不再自动改写宏）', !/preserveStudio/.test(gameSrc)
  && /_applySceneConfigToText\(/.test(gameSrc)
  && !/_setPanelWeather[\s\S]{0,700}_syncMacroInputText/.test(gameSrc)
  && !/_setMacroStudioFlag[\s\S]{0,500}_syncMacroInputText/.test(gameSrc));
check('剪辑台回写前还原场景配置临时叠加（studio/weather 不泄漏回窗口3宏）', /_cutPlayerSceneOverlay/.test(gameSrc)
  && /incomingText = this\._applySceneParamToText\(incomingText, 'weather'/.test(gameSrc)
  && /incomingText = this\._applySceneParamToText\(incomingText, 'studio'/.test(gameSrc)
  && /_macroDocument\.incoming\(incomingText/.test(gameSrc));
check('主页场景配置页换为影棚预读代码/启用勾选/天气勾选组', /id="studioSceneCode"/.test(indexHtml)
  && /id="useStudioSceneChk"/.test(indexHtml) && /id="sceneWeatherChecks"/.test(indexHtml)
  && !/id="sceneWeatherSelect"/.test(indexHtml));
check('旧场景类型/参数/应用场景控件已移出场景配置主面板', !/id="sceneType"/.test(indexHtml) && !/id="applySceneBtn"/.test(indexHtml));
check('顶部全局禁用天气已移除并下移为场景配置勾选项', !/id="disableWeatherChk"/.test(indexHtml)
  && !/id="disableWeatherWrap"/.test(indexHtml)
  && /data-weather="rain"/.test(indexHtml) && /data-weather="snow"/.test(indexHtml)
  && /data-weather="fog"/.test(indexHtml) && /data-weather="overcast"/.test(indexHtml)
  && /data-weather="storm"/.test(indexHtml) && /data-weather="clear"/.test(indexHtml)
  && /data-weather="disabled"/.test(indexHtml) && !/<option value="">默认<\/option>/.test(indexHtml));
check('场景配置按钮改为使用场景去剪辑台并读取场景配置', /id="studioSceneBtn"/.test(indexHtml)
  && /使用场景去剪辑台/.test(indexHtml) && !/🏗️ 去影棚/.test(indexHtml)
  && /_openCutPlayerAndImport\(text\.trim\(\), studioSceneBtn, null, \{ applySceneConfig: true \}\)/.test(gameSrc));
check('四入口分流：开始播放读场景配置，剪辑台与宏播放不读', /_openCutPlayerAndImport\(text\.trim\(\), document\.getElementById\('generateBtn'\), null, \{ applySceneConfig: true, purePlayback: true \}\)/.test(gameSrc)
  && (gameSrc.match(/_openCutPlayerAndImport\(text\.trim\(\)\)/g) || []).length === 1
  && /applySceneConfig = options && options\.applySceneConfig === true/.test(gameSrc)
  && /purePlayback: this\._cutPlayerPurePlayback === true/.test(gameSrc));
check('开始播放进入纯播放态：隐藏剪辑台设置，只留画面/进度条/左上角三图标', /purePlayback: true/.test(gameSrc)
  && /pure-playback > \.topbar/.test(cutHtml) && /pure-playback \.sidebar/.test(cutHtml)
  && /pure-playback \.timeline-area/.test(cutHtml) && /pure-playback #macroToggle/.test(cutHtml)
  && /id="pureBackHomeBtn"[^>]*aria-label="返回主页面"[^>]*><span class="pure-nav-icon"[^>]*>🏠<\/span><\/button>/.test(cutHtml)
  && /id="pureStudioBtn"/.test(cutHtml) && /id="pureEditorBtn"/.test(cutHtml)
  && /id="pureSeekBar"/.test(cutHtml) && /id="pureTimeDisplay"/.test(cutHtml)
  && /setPurePlaybackMode\(d\.purePlayback === true\)/.test(cutHtml)
  && /pure-nav-studio[\s\S]{0,260}linear-gradient\(135deg, #1e3a5f, #2d5a87\)/.test(cutHtml)
  && /pure-nav-editor[\s\S]{0,260}linear-gradient\(135deg, #f59e0b, #ef4444\)/.test(cutHtml));
check('倒推剧本与场景配置折叠页置顶在故事描述/分镜脚本标题上方', (() => {
  const cssSrc = fs.readFileSync(new URL('../styles/main.css', import.meta.url), 'utf8');
  return /\.window-header\s*\{[^}]*order:\s*-2;/.test(cssSrc)
    && /\.window > \.scene-selector\s*\{[^}]*order:\s*-3;/.test(cssSrc);
})());
check('四入口悬停说明已区分读取口径', /id="generateBtn"[^>]*title="[^"]*场景配置/.test(indexHtml)
  && /id="studioSceneBtn"[^>]*title="[^"]*场景配置/.test(indexHtml)
  && /id="playMacroBtn"[^>]*title="[^"]*不读取场景配置/.test(indexHtml)
  && /id="cutPlayerEntryBtn"[^>]*title="[^"]*不读取场景配置/.test(indexHtml));
check('剪辑台与主页天气改用共享 weather-presets 且不再依赖 disableWeatherChk', /weather-presets\.js/.test(gameSrc)
  && /weather-presets\.js/.test(cutSrc) && /spawnWeatherParticles\(/.test(gameSrc)
  && /spawnWeatherParticles\(/.test(cutSrc) && !/disableWeatherChk/.test(cutSrc));
check('细颗粒发射器：雨线 LineSegments + 雪点 Points（非体素方块）',
  /class RainLineEmitter/.test(fs.readFileSync(new URL('../js/particles.js', import.meta.url), 'utf8'))
  && /new THREE\.LineSegments\(/.test(fs.readFileSync(new URL('../js/particles.js', import.meta.url), 'utf8'))
  && /class SnowFlakeEmitter/.test(fs.readFileSync(new URL('../js/particles.js', import.meta.url), 'utf8'))
  && /new THREE\.Points\(/.test(fs.readFileSync(new URL('../js/particles.js', import.meta.url), 'utf8')));
check('剪辑台调用共享窗口注入', /injectStudioSceneIntoWorld\(/.test(cutSrc));
check('剪辑台注入后重算 surfaceY 与 camTarget', /this\.surfaceY = this\.world\.getSurfaceHeight\(0, 0\)/.test(cutSrc)
  && /this\.camTarget\.y = this\.surfaceY \+ V4_BODY\.MID_ABOVE_FEET/.test(cutSrc));
check('剪辑台脚本入口已更新版本戳', /cut-player\.js\?v=202612311200/.test(cutHtml));
check('纯播放三跳转按钮只保留图标并位于左上角（40×40 方钮，无文字标签，aria-label/title 可读）', (() => {
  const btnHtml = (id) => cutHtml.match(new RegExp(`<button[^>]*id="${id}"[^>]*>[\\s\\S]*?<\\/button>`))?.[0] || '';
  const home = btnHtml('pureBackHomeBtn');
  const studio = btnHtml('pureStudioBtn');
  const editor = btnHtml('pureEditorBtn');
  const visibleText = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const baseCss = cutHtml.match(/\.pure-nav-btn\s*\{[^}]*\}/)?.[0] || '';
  const navCss = cutHtml.match(/\.pure-playback-nav\s*\{[^}]*\}/)?.[0] || '';
  return /position:\s*fixed;/.test(navCss) && /top:\s*14px;/.test(navCss) && /left:\s*16px;/.test(navCss)
    && /right:\s*auto;/.test(navCss)
    && /width:\s*40px;/.test(baseCss) && /height:\s*40px;/.test(baseCss) && /padding:\s*0;/.test(baseCss)
    && /aria-label="返回主页面"/.test(home) && visibleText(home) === '🏠'
    && /aria-label="回到影棚"/.test(studio) && visibleText(studio) === ''
    && /aria-label="回到剪辑台"/.test(editor) && visibleText(editor) === '🎬';
})());
check('纯播放态按网页视口全宽渲染：fullBleedPlayback 关闭工程画幅黑边', /this\.fullBleedPlayback\s*=\s*false/.test(cutSrc)
  && /const filmMode = !!this\.isPlaying && !this\.fullBleedPlayback/.test(cutSrc)
  && /player\.fullBleedPlayback = on/.test(cutHtml));
check('剪辑台收起三角联动底栏+左右面板+宏抽屉（editor-collapsed）', /body\.editor-collapsed \.cam-panel\s*\{[^}]*width:\s*0;/.test(cutHtml)
  && /body\.editor-collapsed \.sidebar\s*\{[^}]*width:\s*0;/.test(cutHtml)
  && /body\.editor-collapsed #macroToggle,\s*body\.editor-collapsed #macroDrawer\s*\{\s*display:\s*none !important;\s*\}/.test(cutHtml)
  && /document\.body\.classList\.toggle\('editor-collapsed', collapsed\)/.test(cutHtml)
  && /展开剪辑台布局（时间线与左右面板）/.test(cutHtml)
  && /收起剪辑台布局（时间线与左右面板，Esc）/.test(cutHtml));
check('tooltip 不再用悬停前旧 title 覆盖页面动态改写，收起三角双语说明同步新定义', (() => {
  const tipSrc = fs.readFileSync(new URL('../js/tooltips/tooltip-i18n.mjs', import.meta.url), 'utf8');
  const zh = JSON.parse(fs.readFileSync(new URL('../js/tooltips/zh.json', import.meta.url), 'utf8'));
  const en = JSON.parse(fs.readFileSync(new URL('../js/tooltips/en.json', import.meta.url), 'utf8'));
  return /if \(orig && !target\.hasAttribute\('title'\)\)/.test(tipSrc)
    && /左右面板/.test(zh.tlToggle || '') && /bottom timeline and both side panels/i.test(en.tlToggle || '')
    && /tooltip-i18n\.mjs\?v=202612311050/.test(cutHtml);
})());
check('剪辑台收起态三角保持展开态原位（左列中心而非全宽居中）', /body\.editor-collapsed \.tl-toggle\s*\{\s*left:\s*calc\(\(100vw - 300px\) \/ 2\);\s*\}/.test(cutHtml));
check('开始播放首帧防闪：body 开头同步标记 pure-playback，iframe 在 ack 前隐藏且按模式切换门闩', (() => {
  const bootIdx = cutHtml.indexOf('<body>');
  const scriptIdx = cutHtml.indexOf("document.body.classList.add('pure-playback')", bootIdx);
  const topbarIdx = cutHtml.indexOf('<!-- 顶栏 -->', bootIdx);
  return bootIdx >= 0 && scriptIdx > bootIdx && scriptIdx < topbarIdx
    && /new URLSearchParams\(location\.search\)\.get\('pure'\) === '1'/.test(cutHtml.slice(bootIdx, topbarIdx))
    && (cutHtml.match(/purePlayback: document\.body\.classList\.contains\('pure-playback'\)/g) || []).length >= 3
    && /_cutPlayerFrameRevealed\s*=\s*false/.test(gameSrc) && /_cutPlayerFramePure\s*=\s*null/.test(gameSrc)
    && /_cutPlayerAwaitingReveal\s*=\s*false/.test(gameSrc)
    && /visibility:hidden;opacity:0;/.test(gameSrc)
    && /const needRevealGate = !this\._cutPlayerFrameRevealed \|\| this\._cutPlayerFramePure !== purePlayback;/.test(gameSrc)
    && /_onCutPlayerAck\(d\)[\s\S]{0,900}this\._cutPlayerFrame\.style\.visibility = 'visible'/.test(gameSrc)
    && /cut-player\.html\?embedded=1&rev=202612311200/.test(gameSrc)
    && /js\/game\.js\?v=202612311200/.test(indexHtml)
    && /styles\/main\.css\?v=202612311200/.test(indexHtml);
})());
check('开始播放黑屏等待显示“场景合成中”假进度条，并只在门闩阶段出现、回执后隐藏', (() => {
  const cssSrc = fs.readFileSync(new URL('../styles/main.css', import.meta.url), 'utf8');
  return /id = 'cutPlayerSynthLoading'/.test(gameSrc)
    && /className = 'cut-player-synth-loading'/.test(gameSrc)
    && /场景合成中/.test(gameSrc)
    && /cp-synth-fill/.test(gameSrc)
    && /synthLoadingEl\.style\.display = needRevealGate \? 'flex' : 'none'/.test(gameSrc)
    && /cutPlayerSynthLoading[\s\S]{0,220}if \(loadingEl\) loadingEl\.style\.display = 'none'/.test(gameSrc)
    && /\.cut-player-synth-loading\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;/.test(cssSrc)
    && /\.cp-synth-fill\s*\{[^}]*animation:\s*cpSynthLoad/.test(cssSrc)
    && /@keyframes cpSynthLoad/.test(cssSrc);
})());
check('纯播放态双击画面切换播放/暂停（仅纯播放生效，不抢编辑台双击）', /pureViewportEl\.addEventListener\('dblclick'/.test(cutHtml)
  && /if \(!document\.body\.classList\.contains\('pure-playback'\)\) return;/.test(cutHtml)
  && /if \(player\.isPlaying && !player\.isPaused\) player\.pause\(\);\s*else if \(player\.isPlaying && player\.isPaused\) player\.resume\(\);\s*else player\.play\(\);/.test(cutHtml));
check('主页倒推剧本/场景配置移除独立展开收起按钮，整条横条可点击切换（含键盘 Enter/Space）', (() => {
  const cssSrc = fs.readFileSync(new URL('../styles/main.css', import.meta.url), 'utf8');
  return !/id="toggleScriptOutput"/.test(indexHtml) && !/id="toggleSceneEditor"/.test(indexHtml)
    && !/toggle-editor-btn/.test(indexHtml)
    && /id="scriptOutputHeader"[^>]*role="button"[^>]*tabindex="0"[^>]*aria-controls="scriptOutputContent"[^>]*aria-expanded="false"/.test(indexHtml)
    && /id="sceneEditorHeader"[^>]*role="button"[^>]*tabindex="0"[^>]*aria-controls="sceneEditorContent"[^>]*aria-expanded="false"/.test(indexHtml)
    && /_bindCollapsibleHeader\('scriptOutputHeader', 'scriptOutputContent'\)/.test(gameSrc)
    && /_bindCollapsibleHeader\('sceneEditorHeader', 'sceneEditorContent'/.test(gameSrc)
    && /header\.addEventListener\('click', toggle\)/.test(gameSrc)
    && /header\.addEventListener\('keydown'[\s\S]{0,160}e\.key === 'Enter' \|\| e\.key === ' '[\s\S]{0,120}toggle\(\)/.test(gameSrc)
    && /\.scene-selector-header\s*\{[^}]*cursor:\s*pointer;/.test(cssSrc)
    && !/toggle-editor-btn/.test(cssSrc);
})());

console.log(`\n结果: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
