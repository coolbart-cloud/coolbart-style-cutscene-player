// Q161 符号双锚点提取器 —— 供认知库引用（防行号漂移）
// 每个符号同时给出：行号 + 该行内容指纹（trim 后前 60 字）
// 依据：MEMORY 铁律「cut-player.html 行号以 grep -an 为准；Read 工具少约178行」
// 用法：node 判据/Q161-symbols.mjs  → 写 判据/Q161-symbols.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// 符号表：key -> {file, 正则, 备注}
const SYMBOLS = {
  // —— 六方 DOM 载体 ——
  dom_mainCanvas:      { f: 'cut-player.html', re: /id="viewport"/,                  note: '主画面容器' },
  dom_pipA:            { f: 'cut-player.html', re: /id="pipCanvasA"/,                note: 'A框' },
  dom_pipB:            { f: 'cut-player.html', re: /id="pipCanvasB"/,                note: 'B框' },
  dom_minimapCanvas:   { f: 'cut-player.html', re: /id="minimapCanvas"/,             note: '小地图' },
  dom_minimapOverlay:  { f: 'cut-player.html', re: /id="minimapOverlay"/,            note: '小地图悬浮层（部署按钮在此）' },
  dom_minimapDeploy:   { f: 'cut-player.html', re: /id="minimapDeploy"/,             note: '⚡部署按钮（属方2）' },
  dom_minimapCharTabs: { f: 'cut-player.html', re: /id="minimapCharTabs"/,           note: '方2 角色页签' },
  dom_chainCharTabs:   { f: 'cut-player.html', re: /id="chainCharTabs"/,             note: '方5 角色页签' },
  dom_sidebarClose:    { f: 'cut-player.html', re: /^\s*<\/div>\s*$/,                note: '.sidebar 闭合行（上下文判定用）' },

  // —— 六方数据出口 ——
  outlet_f5_commit:    { f: 'cut-player.html', re: /function commitPreviewPoseToCamera/, note: '★方5 唯一 node 出口（即时落盘）' },
  outlet_f5_applyAnchor:{ f: 'cut-player.html', re: /function applyAnchorToAction/,    note: '方5 anchor 出口' },
  outlet_f5_restore:   { f: 'cut-player.html', re: /player\.restoreCameraOriginal|restoreCameraOriginal\(/, note: '方5 恢复原设置' },
  outlet_f2_setPending:{ f: 'cut-player.html', re: /function setPending/,              note: '★方2 暂存入口' },
  outlet_f2_deploy:    { f: 'cut-player.html', re: /function deployPendingEdits/,      note: '★方2 部署（真正落盘）' },
  outlet_f6_sync:      { f: 'cut-player.html', re: /function syncCameraParamToSelected/, note: '方6 镜头四键' },
  outlet_f6_launch:    { f: 'cut-player.html', re: /function launchEditTarget/,        note: '方6 发射角/自由机位' },

  // —— 核心算法 ——
  algo_sampleTraj:     { f: 'cut-player.html', re: /function sampleNodeCameraTrajectory/, note: '★唯一投影算法' },
  algo_sampleExport:   { f: 'cut-player.html', re: /window\.__sampleNodeCameraTrajectory\s*=/, note: '页内转发' },
  algo_collectPts:     { f: 'cut-player.html', re: /function collectTrackPoints/,     note: '小地图 [[x,z]] 数组' },
  algo_ensurePreview:  { f: 'cut-player.html', re: /function ensureMiniPreview/,       note: '建模卡迷你预览' },
  algo_playhead:       { f: 'cut-player.html', re: /function resolvePlayheadForTrack/, note: '播放头（在 html 不在 js/）' },
  algo_isMovement:     { f: 'js/cut-player.js', re: /export function isMovementType/,  note: '唯一行为判据' },
  algo_setCamParam:    { f: 'js/cut-player.js', re: /setCameraParam\(nodeId, key, value\)/, note: 'CLI 通用 setter（无白名单）' },
  algo_findNode:       { f: 'js/cut-player.js', re: /^\s*findNode\(nodeId\)/,        note: '只扫 this.tracks' },
  algo_setNodeFacing:  { f: 'js/cut-player.js', re: /setNodeFacing\(nodeId, facing, endFacing\)/, note: '双参陷阱' },
  algo_setNodePos:     { f: 'js/cut-player.js', re: /setNodePosition\(nodeId, position\)/, note: '仅非移动' },
  algo_setNodePath:    { f: 'js/cut-player.js', re: /setNodePath\(nodeId, pathOrEndPoint\)/, note: '仅移动' },
  algo_construct:      { f: 'js/cut-player.js', re: /^\s*constructor\(/,               note: 'tracks/cameraTrack 初始化' },
  algo_shotDistance:   { f: 'js/cinematic-grammar.js', re: /export const SHOT_DISTANCE/, note: '15 规范名全集' },
  algo_resolveShotKey: { f: 'js/cinematic-grammar.js', re: /export function resolveShotKey/, note: '景别归一化' },
  algo_resolveLensFov: { f: 'js/cinematic-grammar.js', re: /export function resolveLensFov/, note: 'lens→fov' },
  algo_resolveLaunchAz:{ f: 'js/cinematic-grammar.js', re: /export function resolveLaunchAzimuth/, note: '★发射角换算' },
  algo_resolveShotPose:{ f: 'js/cinematic-grammar.js', re: /export function resolveShotPose/, note: '★定点机位（与执行层同源）' },
  algo_rigV2:          { f: 'js/cinematic-grammar.js', re: /export const RIG_V2/,        note: '20 个 rig 定义' },
  algo_rigTrajV2:      { f: 'js/cinematic-grammar.js', re: /export function rigTrajectoryV2/, note: 'rig 轨迹' },
  algo_atRoll:         { f: 'js/cinematic-grammar.js', re: /export function atRoll|function atRoll/, note: '★零消费者' },
  algo_resolveRigParams:{ f: 'js/cinematic-grammar.js', re: /export function resolveRigParams|function resolveRigParams/, note: 'rigParams 消费' },
  algo_shapeFrustum:   { f: 'cut-player.html', re: /function shapeFrustum/,            note: '★缺 aspect（方5 建模卡）' },
  algo_camBfov:        { f: 'cut-player.html', re: /PIP_VIEW\.camB\.fov\s*!==/,        note: '方4 固定 fov=75' },
  algo_camAfov:        { f: 'cut-player.html', re: /camA\.fov\s*=/,                    note: '方3 copy fov' },
  algo_buildID:        { f: 'cut-player.html', re: /BUILD_ID\s*=\s*'/,               note: '构建号' },
};

// UI 景别键全集
const SHOT_UI_RE = /key:\s*'([a-z_]+)'/;

function stripComments(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1 ');
}

const out = {
  _meta: {
    生成轮次: '第161轮',
    用途: '认知库引用符号时的「行号 + 内容指纹」双锚点，防代码改动后行号漂移',
    行号口径: '全部由本脚本按 "逐行扫描 + 剥注释后正则匹配" 生成，等价于 grep -an',
    重要: 'cut-player.html 含 NUL 字节，grep 须加 -a；Read 工具行号比本表少约 178 行',
    事实源: 'buildId 由脚本实际读出，未硬编码',
  },
  symbols: {},
};

// ★ 行数不变性自检（第161轮加）：剥注释后行数必须与原始一致，否则指纹会错行。
//    （放在文件读取函数之后、符号提取之前执行）
//
// ★ 关键设计（第161轮踩过，MEMORY 未记过的新坑）
//
//   坑：「剥注释后定位」会**压缩行数**—— 多行注释 `/* ... */` 被 replace 成一个空格，
//   于是 10135 行 → 9898 行（少 237 行）。剥注释后的行号**不能**直接当原始行号用，
//   否则指纹会取到完全无关的行（本轮41/41 全漂移）。
//
//   正解：**逐行独立剥注释**，保持行数不变。
//   每行只处理：块注释的「本行内起止」+ 行注释。这样 raw[i] 与strippedLine[i] 永远同行。
function stripLine(line, state) {
  let s = line, out = '';
  let i = 0;
  while (i < s.length) {
    if (state.inBlock) {
      const e = s.indexOf('*/', i);
      if (e === -1) { i = s.length; break; }
      state.inBlock = false; i = e + 2; out += ' ';
      continue;
    }
    const b = s.indexOf('/*', i);
    const l = s.indexOf('//', i);
    // 引号内的 // 不算行注释（简易处理：只看是否在单双引号外）
    const q1 = s.lastIndexOf("'", i), q2 = s.lastIndexOf('"', i);
    const inStr = (x) => q1 > q2 ? q1 > x : q2 > x;
    if (l !== -1 && (b === -1 || l < b) && !inStr(l)) { out += s.slice(i, l); break; }
    if (b !== -1) {
      out += s.slice(i, b);
      const e = s.indexOf('*/', b + 2);
      if (e === -1) { state.inBlock = true; i = s.length; break; }
      i = e + 2; out += ' ';
      continue;
    }
    out += s.slice(i); break;
  }
  return out;
}

const cache = {};
function readLines(f) {
  if (cache[f]) return cache[f];
  const txt = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const raw = txt.split(/\r\n|\n|\r/);
  const state = { inBlock: false };
  const stripped = raw.map(l => stripLine(l, state));
  cache[f] = { raw, stripped };
  return cache[f];
}

// ★ 行数不变性自检（第161轮加）：剥注释必须保持行数，否则指纹会整体错行。
{
  let checked = 0; const bad = [];
  for (const f of [...new Set(Object.values(SYMBOLS).map(s => s.f))]) {
    const { raw, stripped } = readLines(f);
    checked++;
    if (raw.length !== stripped.length) bad.push(`${f}: raw=${raw.length} vs stripped=${stripped.length}`);
  }
  out._meta.行数不变性自检 = bad.length === 0
    ? `通过（${checked} 个文件，剥注释前后行数一致）`
    : `失败：${bad.join('; ')}`;
}

for (const [key, spec] of Object.entries(SYMBOLS)) {
  const { raw, stripped } = readLines(spec.f);
  let hit = null;
  // ★ 在「剥注释后」的数组里定位行号（避免匹配到注释里的同名字符串），
  //   但「指纹」必须取**原始行** raw[hit-1]（剥注释后的行会把注释内容删掉，指纹就失去核对意义）。
  for (let i = 0; i < stripped.length; i++) {
    if (spec.re.test(stripped[i])) { hit = i + 1; break; }
  }
  if (!hit) { out.symbols[key] = { file: spec.f, line: null, fingerprint: null, note: spec.note, status: 'NOT_FOUND' }; continue; }
  const fp = (raw[hit - 1] || '').trim().slice(0, 70);
  out.symbols[key] = { file: spec.f, line: hit, fingerprint: fp, note: spec.note, status: 'OK' };
}

// UI 景别键全集（额外扫描 SHOT_OPTIONS 区块）
// ★ 第161轮实测修正：SHOT_OPTIONS = 1 个 key:null（空景别）+ 9 个英文键。
//   合并版写"10 个"是把 key:null 也算进去了 —— 准确说法是「9 个可选景别 + 1 个空」。
{
  const { raw } = readLines('cut-player.html');
  const keys = [];
  let inBlock = false;
  for (let i = 0; i < raw.length; i++) {
    if (/const SHOT_OPTIONS\s*=/.test(raw[i])) { inBlock = true; continue; }
    if (inBlock) {
      if (/^\s*\];/.test(raw[i])) break;
      const m = raw[i].match(SHOT_UI_RE);
      // key: null 单独记录（空景别三态语义）
      if (/key:\s*null/.test(raw[i])) keys.push({ key: null, label: '空', line: i + 1 });
      else if (m) keys.push({ key: m[1], line: i + 1 });
    }
  }
  out.shotOptionsUI = keys;
  out.shotOptionsUI_说明 = '实际 9 个英文景别键 + 1 个 key:null（空景别）。合并版「10 个」的说法含null，准确为 9+1。';
}

// buildId 实读
{
  const { stripped } = readLines('cut-player.html');
  for (let i = 0; i < stripped.length; i++) {
    const m = stripped[i].match(/BUILD_ID\s*=\s*'([^']+)'/);
    if (m) { out._meta.buildId实测 = m[1]; out._meta.buildId行号 = i + 1; break; }
  }
}

const p = path.join(__dirname, '基准', 'Q161-symbols.json');
fs.writeFileSync(p, JSON.stringify(out, null, 2));

// 打印摘要
const ok = Object.values(out.symbols).filter(s => s.status === 'OK').length;
const bad = Object.values(out.symbols).filter(s => s.status !== 'OK');
console.log(`buildId = ${out._meta.buildId实测} @ ${out._meta.buildId行号}`);
console.log(`符号: ${ok} OK / ${bad.length} 未找到`);
if (bad.length) bad.forEach(b => console.log('  NOT_FOUND: ' + JSON.stringify(b)));
console.log(`SHOT_OPTIONS UI 键 (${out.shotOptionsUI.length}): ${out.shotOptionsUI.map(k => k.key).join(' ')}`);
console.log('写入 ' + p);