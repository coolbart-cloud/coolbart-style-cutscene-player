/**
 * P-w9-ui-duration-trim.mjs
 * W9-01：动作/相机 duration trim 合并历史、取消、非法值、缓存失效与 HTML 接线静态判据。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const playerModule = await import(new URL('js/cut-player.js', root));
const { CutPlayer } = playerModule;

let passed = 0;
function ok(cond, label, detail) {
  assert.ok(cond, detail ? `${label}: ${JSON.stringify(detail)}` : label);
  passed += 1;
  console.log(`  PASS ${label}`);
}
function eq(actual, expected, label) {
  assert.equal(actual, expected, `${label}: expected=${expected}, actual=${actual}`);
  passed += 1;
  console.log(`  PASS ${label}`);
}

function makePlayer() {
  CutPlayer.prototype._init = function () { /* Node 离屏：跳过 WebGL/DOM */ };
  const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  player.addTrack('A');
  return player;
}

function durationOf(player, id) {
  for (const track of player.tracks || []) {
    const found = (track.nodes || []).find((item) => item.id === id);
    if (found) return found.duration;
  }
  const cam = (player.cameraTrack?.nodes || []).find((item) => item.id === id);
  return cam ? cam.duration : undefined;
}

console.log('A. 动作 trim：连续 preview 合并为一条提交并可撤销');
{
  const player = makePlayer();
  const node = player.addNode('A', { type: 'wave', duration: 2 }, 0);
  player._playMacroCache = { stale: true };
  player._resolvedTimes = { [node.id]: 0 };

  const key = 'duration-trim-action-test';
  const begun = player.beginTimelineEdit(key, { kind: 'action-duration-trim', label: '调整动作时长' });
  eq(begun.ok, true, 'beginTimelineEdit 成功');

  let lastPreview;
  for (let i = 1; i <= 20; i += 1) {
    lastPreview = player.previewTimelineEdit(key, () => {
      const next = 2 + i * 0.1;
      return player.setNodeDuration(node.id, next);
    });
  }
  eq(lastPreview.ok, true, '20 次 preview 均在同一手势会话内');
  eq(lastPreview.previewCount, 20, 'previewCount=20');
  eq(node.duration, 4, '拖动过程写入最终预览 duration');

  const committed = player.commitTimelineEdit(key, { label: '调整动作时长' });
  eq(committed.ok, true, 'commit 成功');
  eq(committed.committed, true, '产生实际历史提交');
  eq(committed.previewCount, 20, '提交记录保留 20 次预览计数');
  eq(committed.depth.undo, 1, '连续预览只产生一条 undo 历史');
  ok(Array.isArray(committed.cleared) && committed.cleared.includes('_playMacroCache'),
    '提交成功返回播放缓存清理结果', committed.cleared);
  eq(player._playMacroCache, null, '提交后播放宏缓存失效');
  eq(player._resolvedTimes, null, '提交后 resolvedTimes 缓存失效');

  const undone = player.undoTimelineEdit();
  eq(undone.ok, true, 'undo 成功');
  eq(durationOf(player, node.id), 2, 'undo 恢复 trim 前 duration');
  eq(player.getTimelineEditHistory().undo, 0, 'undo 栈回到 0');
  eq(player.getTimelineEditHistory().redo, 1, 'redo 栈有 1 条');

  const redone = player.redoTimelineEdit();
  eq(redone.ok, true, 'redo 成功');
  eq(durationOf(player, node.id), 4, 'redo 恢复 trim 后 duration');
}

console.log('B. Esc/取消恢复拖动前状态且不入历史');
{
  const player = makePlayer();
  const node = player.addNode('A', { type: 'wave', duration: 1.5 }, 0);
  const key = 'duration-trim-cancel-test';
  player.beginTimelineEdit(key, { kind: 'action-duration-trim' });
  player.previewTimelineEdit(key, () => player.setNodeDuration(node.id, 3.25));
  eq(node.duration, 3.25, '取消前预览值已写入当前状态');

  const cancelled = player.cancelTimelineEdit(key, { reason: 'escape-or-pointer-cancel' });
  eq(cancelled.ok, true, 'cancel 成功');
  eq(cancelled.restored, true, 'cancel 标记已恢复快照');
  eq(durationOf(player, node.id), 1.5, 'cancel 恢复拖动前 duration');
  eq(player.getTimelineEditHistory().undo, 0, '取消不产生 undo 历史');
}

console.log('C. 非法 duration 不产生实际变化提交');
{
  const player = makePlayer();
  const node = player.addNode('A', { type: 'wave', duration: 2 }, 0);
  const key = 'duration-trim-invalid-test';
  player.beginTimelineEdit(key, { kind: 'action-duration-trim' });

  const preview = player.previewTimelineEdit(key, () => player.setNodeDuration(node.id, 0));
  eq(preview.ok, true, 'mutation 回调正常返回（非法写入由数据层拒绝，不抛异常）');
  eq(preview.result, null, 'setNodeDuration(0) 返回 null');
  eq(node.duration, 2, '非法 duration 未覆盖原值');

  const committed = player.commitTimelineEdit(key);
  eq(committed.committed, false, '无实际状态差异时不入历史');
  eq(player.getTimelineEditHistory().undo, 0, '非法 trim 不增加历史');
}

console.log('D. 相机节点复用同一时间线事务内核');
{
  const player = makePlayer();
  const cam = player.addCameraNode({ type: 'move', duration: 2 }, 0);
  const key = 'duration-trim-camera-test';
  player.beginTimelineEdit(key, { kind: 'camera-duration-trim', label: '调整镜头时长' });
  for (let i = 1; i <= 5; i += 1) {
    player.previewTimelineEdit(key, () => player.setNodeDuration(cam.id, 2 + i * 0.2));
  }
  const committed = player.commitTimelineEdit(key);
  eq(committed.committed, true, '相机 trim 可提交');
  eq(cam.duration, 3, '相机 duration 更新');
  eq(player.getTimelineEditHistory().undo, 1, '相机 trim 一条历史');

  player.undoTimelineEdit();
  eq(durationOf(player, cam.id), 2, '相机 trim undo 恢复');
}

console.log('E. HTML 手势接线与硬切门控静态证据');
{
  const htmlPath = new URL('cut-player.html', root);
  const html = fs.readFileSync(htmlPath, 'utf8');
  const cutPlayerPath = new URL('js/cut-player.js', root);
  const cutPlayer = fs.readFileSync(cutPlayerPath, 'utf8');

  ok(html.includes('function attachDurationTrimHandle('), 'HTML 定义共用 attachDurationTrimHandle');
  ok(html.includes("kind: 'action-duration-trim'"), '动作块使用 duration-trim 事务类型');
  ok(html.includes("kind: 'camera-duration-trim'"), '相机块使用 duration-trim 事务类型');
  ok(html.includes("player.beginTimelineEdit(editKey"), 'trim 手势开始时间线事务');
  ok(html.includes("player.previewTimelineEdit(editKey"), 'trim 移动走 preview 合并');
  ok(html.includes("player.commitTimelineEdit(editKey"), 'trim 松手提交');
  ok(html.includes("player.cancelTimelineEdit(editKey"), 'Esc/pointercancel 取消');
  ok(html.includes("ev.key === 'Escape'"), '支持 Esc 取消');

  const helperIndex = html.indexOf('function attachDurationTrimHandle(');
  const cameraGateIndex = html.indexOf('if (!lockedLane && hasDurationSemantics(cam))');
  const cameraCallIndex = html.indexOf("kind: 'camera-duration-trim'");
  const cameraAppendIndex = html.indexOf('camBody.appendChild(nodeEl)', cameraCallIndex);
  ok(helperIndex >= 0, '共用辅助函数存在（函数声明提升，允许定义在渲染函数之后）');
  ok(cameraGateIndex >= 0 && cameraCallIndex > cameraGateIndex && cameraCallIndex < cameraAppendIndex,
    '相机 trim 调用位于 !lockedLane && hasDurationSemantics(cam) 门控分支内（锁定轨不挂时长手柄）');

  const oldFormula = 'startDur + (ev.clientX - startX) / pps';
  const occurrences = html.split(oldFormula).length - 1;
  eq(occurrences, 1, '旧内联 trim 位移公式只保留在共用辅助函数中');

  const commitFnIndex = cutPlayer.indexOf('commitTimelineEdit(editKey, options = {})');
  const historyCommitIndex = cutPlayer.indexOf('history.commit(command)', commitFnIndex);
  const invalidateIndex = cutPlayer.indexOf('invalidateTimelineCaches(this)', historyCommitIndex);
  const returnIndex = cutPlayer.indexOf('code: \'timeline-edit-committed\'', historyCommitIndex);
  ok(historyCommitIndex > 0 && invalidateIndex > historyCommitIndex && invalidateIndex < returnIndex,
    'commitTimelineEdit 成功提交后、返回前失效缓存');
}

console.log(`\nW9-01 duration trim: ${passed} assertions passed`);
