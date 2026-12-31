#!/usr/bin/env node
/**
 * P247-lines.mjs —— 行号锚点现算（第247轮）
 *
 * 目的：附录 A 的行号不再靠人工维护。本脚本按「唯一代码指纹」现算行号，
 *      输出与手册附录 A 同格式的 markdown 表。指纹变了会打出 MISSING，不静默。
 *
 * 用法：
 *   node 判据/P247-lines.mjs            # 打印 markdown 表
 *   node 判据/P247-lines.mjs --json     # 打印 JSON（供其它判据消费）
 *   node 判据/P247-lines.mjs --check    # 只报 MISSING / 重复，MISSING 时退出码 1
 *
 * 纪律：
 *   1. 指纹必须唯一。命中 >1 次时打 DUP 并列出全部行号（说明锚点选得不够指纹）。
 *   2. 本脚本只读，不写任何文件。
 *   3. 行号口径 = 文件物理行（与 Read/grep -n 一致）。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const FILES = {
  html: 'cut-player.html',
  js: 'js/cut-player.js',
  macro: 'js/macro-system.js',
  cine: 'js/cinematic.js',
  guard: 'js/cam-param-guard.js',
  contract: 'docs/cli-contract.json',
};

// 指纹登记。name 与手册附录 A 的主题一致，便于人工对照。
const ANCHORS = [
  // —— 左侧栏 / 唯一数据入口 ——
  { name: '汇流成员下拉', file: 'html', re: /id="camConvergeGroup"/ },
  { name: '汇流半径滑条', file: 'html', re: /id="camConvergeRadius"/ },
  { name: '侧栏节点列表容器', file: 'html', re: /id="camNodeList"/ },
  { name: '侧栏节点列表空态', file: 'html', re: /暂无镜头节点/ },
  { name: '左侧栏朝向绑定', file: 'html', re: /player\.setNodeFacing\(node\.id, deg \* Math\.PI \/ 180\)/ },
  { name: 'B5 列表装饰', file: 'html', re: /function _decorateCamNodeList/ },
  { name: 'B5 写作函数', file: 'html', re: /function _writeShotToCamNode/ },
  { name: 'B5 状态文案（第二套判定）', file: 'html', re: /function _camStatusInfo/ },

  // —— 主画面 / 时间轴 ——
  // 【2026-12-30 重锚】F1–F4 机位轨默认锁拖动：锁态光标 pointer（点击进小地图汇流编辑），解锁态 grab（原拖动）。
  { name: '时间轴相机块', file: 'html', re: /nodeEl\.dataset\.nodeId = cam\.id; nodeEl\.style\.cursor = lockedLane \? 'pointer' : 'grab'/ },
  { name: '时间轴机位泳道展开', file: 'html', re: /const camLaneMeta = \[/ },
  { name: 'A框镜像主相机', file: 'html', re: /camA\.position\.copy\(p\.camera\.position\)/ },
  { name: 'B框相机实体跟随', file: 'html', re: /PIP_VIEW\.camEntity\.position\.copy/ },

  // —— 小地图 ——
  // 【第42轮·批7 重锚】原指纹 `cam.type === 'group' || cam.type === 'converge'` 全库命中 3 次
  //   （3652 宏序列化、5634 三值回落、10761 小地图 drawConvergeZone 分支）⇒ DUP。
  //   锚点要指向的是**小地图那个分支**，故把缩进纳入指纹：8 空格那一处只在 10761。
  { name: '小地图相机轨遍历', file: 'html', re: /^ {8}if \(cam\.type === 'group' \|\| cam\.type === 'converge'\) \{/ },
  { name: '小地图副本跳过条件（第105轮注释剥离，第118轮重锚行为行）', file: 'html', re: /^ {8}if \(!cam\.rig\) continue;$/ },
  { name: '小地图汇流圈函数', file: 'html', re: /function drawConvergeZone/ },
  { name: '小地图成员解析（group 回落 subjects）', file: 'html', re: /const ids = String\(\(\(cam\.group != null && cam\.group !== ''\)/ },
  { name: '小地图半径缺省 8（FA-03 后：走 convergeRadius 单源）', file: 'html', re: /const rPx = Math\.max\(10, player\.convergeRadius\(cam\) \* cellPx\)/ },

  // —— 汇流图 ——
  { name: 'renderFlowGraph', file: 'html', re: /function renderFlowGraph/ },
  // 原锚点 `[0, 1, 2, 3, 4]`。此后改为 `[0, 4, 3, 2, 1]` —— 那是绘制顺序，
  // 对应叠放次序 F4 > F3 > F2 > F1 > 自由镜头（自由镜头轨先画，机位副本自下往上叠）。
  // 锚点仍需锁住「这一行还在且仍是 5 条汇流轨」，只是数组字面量随叠放次序更新。
  { name: '泳道集合 camLanes', file: 'html', re: /const camLanes = \[0, 4, 3, 2, 1\]/ },
  // 【第42轮·批7 重锚】原指纹要求「写暂存 + 紧接 renderFlowGraph()」同行出现。
  //   批7 第20项把机位卡拖动改成「只更新时刻文字、不整图重渲」⇒ 该指纹永久失效（MISSING），
  //   这不是回归，是产品按契约改了实现。锚点改指「写暂存」这一行本身（唯一命中）。
  { name: '机位节点拖拽（S5-15 后：写暂存两阶段，不直写 node.time；批7 第20项后移动阶段不重渲）', file: 'html', re: /window\.__editStaging\.set\(node\.id, \{ time: nt \}\);/ },

  // —— 建模卡 / 拼接视图 ——
  { name: 'representativeNode', file: 'html', re: /function representativeNode/ },
  { name: '建模卡取代表节点', file: 'html', re: /track\.nodes\.length === 0\) return/ },
  { name: '预览落盘函数', file: 'html', re: /function commitPreviewPoseToCamera/ },
  { name: '预览落盘目标判据', file: 'html', re: /const ownCard = !!selCam && \(selCam\.rig \|\| \(selCam\.copyOf/ },
  { name: '镜头链机位块', file: 'html', re: /camDiv\.appendChild\(block\)/ },

  // —— 副本 UI 入口 ——
  { name: '副本入口 IIFE', file: 'html', re: /function initCopyLanesUI/ },
  { name: '副本三态渲染', file: 'html', re: /function renderCopyLanes/ },
  { name: 'B5 控件 IIFE', file: 'html', re: /function initB5Controls/ },

  // —— js/cut-player.js ——
  { name: 'removeNode', file: 'js', re: /removeNode\(nodeId\) \{/ },
  { name: 'setNodeFacing', file: 'js', re: /setNodeFacing\(nodeId, facing, endFacing\) \{/ },
  { name: 'addCameraNode', file: 'js', re: /addCameraNode\(camDef/ },
  { name: '尾帧校验（duration）', file: 'js', re: /const endTime = time \+ camDefaultDuration\(camDef\)/ },
  { name: '节点 duration 落盘', file: 'js', re: /duration: camDefaultDuration\(camDef\)/ },
  { name: '_buildPlayMacro', file: 'js', re: /_buildPlayMacro\(\) \{/ },
  { name: '_convergeMemberIds', file: 'js', re: /_convergeMemberIds\(C\) \{/ },
  { name: '_convergeGroupRadius', file: 'js', re: /_convergeGroupRadius\(C, atTime = null\) \{/ },
  { name: 'isConvergeAction 半径判定（FA-03 后：走 convergeRadius 单源）', file: 'js', re: /return r <= this\.convergeRadius\(C\)/ },
  { name: 'evaluateCopyValidity', file: 'js', re: /evaluateCopyValidity\(copyNode\) \{/ },
  { name: 'createCopy', file: 'js', re: /createCopy\(actionNodeId, lane\) \{/ },
  { name: 'removeCopy', file: 'js', re: /removeCopy\(copyNodeOrId\) \{/ },
  { name: 'copyOf 导入重映射', file: 'js', re: /const mappedCopyOf = cam\.copyOf/ },
  { name: 'camOrder', file: 'js', re: /export function camOrder/ },

  // —— js/macro-system.js ——
  { name: 'copyOf 解析', file: 'macro', re: /const copyOfMatch = params\.match/ },
  { name: 'copyOf 宏渲染', file: 'macro', re: /if \(cam\.copyOf\) line \+=/ },
  { name: 'camera_cut 事件构造', file: 'macro', re: /type: 'camera_cut'/ },

  // —— js/cinematic.js ——
  { name: 'camera_cut 分支', file: 'cine', re: /case 'camera_cut': \{/ },
  { name: 'hardCut 调用', file: 'cine', re: /cameraCtrl\.hardCut\(posed\.pos/ },

  // —— 契约 / 护栏 ——
  { name: 'copyOf 护栏排除说明', file: 'guard', re: /copyOf \*\*刻意不进本表\*\*/ },
  // 【第42轮·批7 重锚】`"lane"` 在 cli-contract 里出现两次（233 参数清单、300 另一组清单）⇒ DUP。
  //   缩进纳入指纹（6 空格那处 = 参数清单本体）。
  { name: 'lane 契约登记', file: 'contract', re: /^ {6}"lane",$/ },
];

const mode = process.argv.includes('--json') ? 'json'
  : process.argv.includes('--check') ? 'check' : 'md';

const linesCache = new Map();
function linesOf(fileKey) {
  if (linesCache.has(fileKey)) return linesCache.get(fileKey);
  const abs = path.join(ROOT, FILES[fileKey]);
  const text = fs.readFileSync(abs, 'utf8');
  const arr = text.split(/\r?\n/);
  linesCache.set(fileKey, arr);
  return arr;
}

const rows = [];
let missing = 0;
let dup = 0;
for (const a of ANCHORS) {
  const arr = linesOf(a.file);
  const hits = [];
  for (let i = 0; i < arr.length; i++) if (a.re.test(arr[i])) hits.push(i + 1);
  if (hits.length === 0) missing++;
  if (hits.length > 1) dup++;
  const line = hits.length ? hits[0] + (a.offset || 0) : null;
  rows.push({ name: a.name, file: FILES[a.file], line, hits, offset: a.offset || 0 });
}

if (mode === 'json') {
  console.log(JSON.stringify({ root: ROOT, rows, missing, dup }, null, 2));
} else if (mode === 'check') {
  for (const r of rows) {
    if (r.line == null) console.log(`MISSING  ${r.file}  ${r.name}`);
    else if (r.hits.length > 1) console.log(`DUP(${r.hits.length})  ${r.file}:${r.hits.join(',')}  ${r.name}`);
  }
  console.log(`\nsummary: ${rows.length} anchors, missing=${missing}, dup=${dup}`);
  if (missing > 0) process.exitCode = 1;
} else {
  console.log('| 主题 | 文件:行 | 备注 |');
  console.log('|---|---|---|');
  for (const r of rows) {
    const loc = r.line == null ? `**MISSING**` : `${r.file}:${r.line}`;
    const note = r.line == null ? '指纹未命中，锚点已失效'
      : (r.hits.length > 1 ? `DUP ${r.hits.join(',')}` : '');
    console.log(`| ${r.name} | ${loc} | ${note} |`);
  }
  console.log(`\n<!-- ${rows.length} anchors, missing=${missing}, dup=${dup} -->`);
}
