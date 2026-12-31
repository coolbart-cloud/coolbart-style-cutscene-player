#!/usr/bin/env node
// P-chain-lock-action：动作级锁定/落盘「拖谁落谁」接缝判据（第25轮）
// 防回归锚：锁定/恢复控件从卡头下沉到动作区块头；落盘三路径（重锁 click / 拖拽 pointerup / 滚轮 wheel）
// 全部带 nodeOverride=本动作；entry.locked 初始化读节点级 _actionLock；setCameraParam 基线补快照。
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'cut-player.html'), 'utf8');
const js = fs.readFileSync(path.join(__dirname, '..', 'js', 'cut-player.js'), 'utf8');

let pass = 0, fail = 0; const fails = [];
const ok = (cond, msg) => { if (cond) pass++; else { fail++; fails.push(msg); } };
const count = (hay, needle) => hay.split(needle).length - 1;   // needle-count 哨兵（等长替换对长度哨兵免疫）

// —— S1 卡头锁定钮已移除（防回归：卡头 innerHTML 不得再含 cm-lock/cm-lock-restore）——
{
  const headIdx = html.indexOf("'<span class=\"cm-char\">人物 ' + track.id + '</span>' +");
  ok(headIdx > 0, 'S1a 卡头 innerHTML 构造段存在');
  const headBlock = html.slice(headIdx, headIdx + 600);
  ok(!headBlock.includes('cm-lock'), 'S1b 卡头 innerHTML 无 cm-lock（已下沉动作头）');
  ok(count(html, '勾选=锁定：卫星模式') === 1, 'S1c 锁定 title 全文件恰 1 处（动作头；卡头旧模板已删）');
  ok(!html.includes('.char-model-head .cm-lock'), 'S1d CSS 不再挂 char-model-head .cm-lock');
}

// —— S2 动作头控件就位 ——
{
  ok(count(html, 'class="cm-lock ad-lock"') === 1, 'S2a 动作头含 ad-lock（cm-lock 样式复用）');
  ok(count(html, 'class="cm-lock-restore ad-restore"') === 1, 'S2b 动作头含 ad-restore');
  ok(count(html, '【第25轮】锁定按动作记') === 1, 'S2c 锁定 title 带第25轮动作级语义标注');
  ok(count(html, '.cm-action-dims-head .ad-title { flex: 1;') === 1, 'S2d 动作头 flex 布局（ad-title 弹性占位）');
}

// —— S3 落盘目标 nodeOverride（重锁 click 路径）——
{
  ok(/function commitPreviewPoseToCamera\(entry, track, opts, nodeOverride\)/.test(html), 'S3a commit 签名含 nodeOverride');
  ok(count(html, 'let rep = nodeOverride || representativeNode(track);') === 1, 'S3b rep 基准 = nodeOverride 优先');
  ok(count(html, 'const selCam = (!nodeOverride && selectedNodeId) ? player.findNode(selectedNodeId) : null;') === 1,
    'S3c 动作级显式落盘不被「选中即接管」改写');
  ok(count(html, 'commitPreviewPoseToCamera(entry, track, null, n);') === 1, 'S3d 动作头重锁 click 传本动作节点');
}

// —— S4 实时落盘两路径（pointerup / wheel）带 nodeOverride ——
{
  ok(count(html, 'commitPreviewPoseToCamera(entry, track, null, rep || undefined);') === 1, 'S4a pointerup 实时落盘带本视口节点');
  ok(count(html, 'commitPreviewPoseToCamera(entry, track, { refresh: false }, rep || undefined);') === 1, 'S4b wheel 实时落盘带本视口节点');
}

// —— S5 entry.locked 初始化读节点级 _actionLock ——
{
  ok(count(html, 'window._actionLock && window._actionLock[lockNodeId] === false') === 1, 'S5a mountMiniPreview 读 _actionLock[nodeId]');
  ok(count(html, 'const lockNodeId = (rep && rep.id) ? rep.id : track.id;') === 1, 'S5b 无节点路径回落 trackId（镜头卡兼容）');
  ok(count(html, '_charModelLock') === 0, 'S5c 旧 _charModelLock 状态清零');
  ok(count(html, 'function entriesOfNode(nodeId)') === 1, 'S5d entriesOfNode 辅助存在');
  ok(count(html, 'const entries = entriesOfNode(n.id);') === 1, 'S5e 动作头锁定按节点取 entries');
}

// —— S6 js/cut-player.js：setCameraParam 基线补快照（挂载路径原有 1 处 + 补线 1 处 = 2）——
{
  ok(count(js, 'this._camOriginalParams[nodeId] = this._snapshotCamFields(act);') === 2, 'S6a 基线快照两处（挂载 + setCameraParam 补线）');
  ok(/【第25轮】动作颗粒级基线补快照/.test(js), 'S6b 补线带第25轮标注');
}

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`P-chain-lock-action：${pass} / ${pass + fail}${fail ? '　' + fail + ' 红' : '　全绿'}`);
if (fail) { console.log('失败项:\n  - ' + fails.join('\n  - ')); process.exit(1); }
process.exit(0);
