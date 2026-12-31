#!/usr/bin/env node
/**
 * P-w24-w10-detail-ui-hidden.mjs — WP24 侧栏 W10 配对详情面板收口（默认不渲染，后台/纯函数保留）
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const ui = await imp('js/w10-combat-ui.mjs');

let passed = 0;
let failed = 0;
function ok(condition, label, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function makeHost() {
  return {
    tracks: [
      { id: 'A', label: '人物 A', nodes: [{ id: 'a1', type: 'thrust_step', time: 1.2, duration: 1.4, characterId: 'A' }] },
      { id: 'B', label: '人物 B', nodes: [] },
    ],
    timeline: { currentTime: 1.5 },
    _w10Combat: { schema: 'voxel.w10-combat-interaction/v1', bridges: [], edges: [] },
  };
}

function fakeContainer() {
  return {
    innerHTML: '',
    style: { display: '' },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
}

const host = makeHost();
const hidden = fakeContainer();
ui.mountW10CombatPanel({
  container: hidden,
  getHost: () => host,
  getSelectedNodeId: () => 'a1',
});
ok(hidden.innerHTML === '' && hidden.style.display === 'none',
  'W24-01 默认挂载且已选中动作时，侧栏详情容器保持空白并隐藏（不再显示选中动作与格斗配对详情面板）',
  JSON.stringify({ innerHTML: hidden.innerHTML, display: hidden.style.display }));

const pureHtml = ui.renderSelectionDetailHtml(host, {}, { selectedNodeId: 'a1' });
ok(pureHtml.includes('w10-selection-card') && pureHtml.includes('thrust_step') && pureHtml.includes('w10-selection-meta'),
  'W24-02 纯渲染函数与后台详情能力保留，不因 UI 收口删改数据结构',
  pureHtml.slice(0, 160));

const debug = fakeContainer();
ui.mountW10CombatPanel({
  container: debug,
  detailPanel: true,
  getHost: () => host,
  getSelectedNodeId: () => 'a1',
});
ok(debug.innerHTML.includes('w10-selection-card') && debug.style.display === '',
  'W24-03 detailPanel:true 显式调试开关仍可渲染详情，默认关闭',
  debug.style.display + ' / ' + debug.innerHTML.slice(0, 120));

const page = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
const mountCall = page.slice(page.indexOf('mountW10CombatPanel({'), page.indexOf('mountW10CombatPanel({') + 360);
ok(page.includes('id="w10CombatMount"') && !/detailPanel\s*:\s*true/.test(mountCall),
  'W24-04 真实页面仍保留挂载点与面板接线，但未开启详情渲染开关',
  mountCall);

const src = fs.readFileSync(path.join(ROOT, 'js/w10-combat-ui.mjs'), 'utf8');
ok(src.includes('showDetailPanel') && src.includes('options.detailPanel === true')
  && src.includes('container.innerHTML = \'\'') && src.includes('container.style.display = \'none\''),
  'W24-05 挂载逻辑显式区分默认隐藏与调试开启，非仅 CSS 遮盖',
  '');

console.log(`\nALL PASS: ${passed}/${passed + failed}`);
process.exit(failed ? 1 : 0);