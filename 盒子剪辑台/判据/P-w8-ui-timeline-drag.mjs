#!/usr/bin/env node
/**
 * P-w8-ui-timeline-drag.mjs — W8UI-02 普通时间拖拽编辑会话。
 *
 * 覆盖：连续预览合并为一条历史、源动作与 copyOf 相机副本偏移守恒、undo/redo、
 * Esc/cancel 恢复、无实际变化不入栈、与 W8 ScheduleHistory 分栈，以及 HTML 手势接线。
 * 真实鼠标拖拽和按钮点击由浏览器验收补充，不能用本 Node 判据替代。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';
import {
  captureTimelineState,
  restoreTimelineState,
} from '../js/timeline-transaction.mjs?v=202612292140';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');

let pass = 0;
let fail = 0;
const failures = [];

function ok(cond, msg, detail = '') {
  if (cond) {
    pass += 1;
    process.stdout.write(`  ✓ ${msg}\n`);
  } else {
    fail += 1;
    failures.push(msg);
    process.stdout.write(`  ✗ ${msg}${detail ? ` — ${detail}` : ''}\n`);
  }
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function makePlayer() {
  const { player } = createHeadlessCutPlayer();
  player.tracks = [{
    id: 'A',
    nodes: [
      { id: 'action-1', type: 'walk', label: '行走', time: 1, duration: 2 },
    ],
  }];
  player.cameraTrack = {
    nodes: [
      { id: 'copy-1', type: 'cut', copyOf: 'action-1', lane: 1, time: 1.5, duration: 1 },
      { id: 'other-cam', type: 'cut', lane: 0, time: 4, duration: 1 },
    ],
  };
  player.subtitles = [{ id: 'cap-1', time: 1, text: '保持不动' }];
  player.dependencies = [];
  return player;
}

function times(player) {
  return {
    action: player.findNode('action-1').time,
    copy: player.findNode('copy-1').time,
    other: player.findNode('other-cam').time,
    caption: player.subtitles[0].time,
  };
}

process.stdout.write('A 组 高频拖拽预览合并为一条命令\n');
{
  const player = makePlayer();
  const before = times(player);
  const begin = player.beginTimelineEdit('drag-1', { kind: 'action-time-move' });
  ok(begin.ok === true && begin.editKey === 'drag-1', 'beginTimelineEdit 打开手势会话');

  for (let i = 1; i <= 20; i += 1) {
    const result = player.previewTimelineEdit('drag-1', () => {
      player.setNodeTime('action-1', 1 + i * 0.1);
      player.tracks[0].nodes.sort((a, b) => a.time - b.time);
    });
    ok(result.ok === true, `第 ${i} 次预览成功`);
  }

  const moved = times(player);
  ok(Math.abs(moved.action - 3) < 1e-9, '20 次预览后动作时间为 3s', JSON.stringify(moved));
  ok(Math.abs(moved.copy - 3.5) < 1e-9, 'copyOf 相机副本保持 +0.5s 偏移并同步到 3.5s', JSON.stringify(moved));
  ok(Math.abs(moved.other - 4) < 1e-9, '无 copyOf 关系的其他相机不被拖动');
  ok(player.getTimelineEditHistory().undo === 0, '预览过程中不入历史栈');

  const commit = player.commitTimelineEdit('drag-1');
  ok(commit.ok === true && commit.committed === true, '松手提交一次手势');
  ok(commit.previewCount === 20, '提交记录保留 20 次预览计数');
  ok(player.getTimelineEditHistory().undo === 1, '连续 20 次预览只产生一条撤销历史');
  ok(player.getScheduleHistory().undo === 0, '普通拖拽不进入 W8 ScheduleHistory');

  const undo = player.undoTimelineEdit();
  const undone = times(player);
  ok(undo.ok === true && undo.status === 'undone', 'undoTimelineEdit 成功');
  ok(Math.abs(undone.action - before.action) < 1e-9
    && Math.abs(undone.copy - before.copy) < 1e-9,
    '撤销恢复动作和相机副本初始时间', JSON.stringify({ before, undone }));
  ok(Math.abs(undone.other - before.other) < 1e-9
    && Math.abs(undone.caption - before.caption) < 1e-9,
    '撤销快照不改变无关相机和字幕');
  ok(player.getTimelineEditHistory().undo === 0
    && player.getTimelineEditHistory().redo === 1,
    '撤销后进入 redo 栈');

  const redo = player.redoTimelineEdit();
  const redone = times(player);
  ok(redo.ok === true && redo.status === 'committed', 'redoTimelineEdit 成功');
  ok(Math.abs(redone.action - 3) < 1e-9 && Math.abs(redone.copy - 3.5) < 1e-9,
    '重做恢复拖拽后状态');
}

process.stdout.write('B 组 cancel 与无变化提交\n');
{
  const player = makePlayer();
  const before = times(player);

  player.beginTimelineEdit('drag-cancel');
  player.previewTimelineEdit('drag-cancel', () => player.setNodeTime('action-1', 2.4));
  const cancel = player.cancelTimelineEdit('drag-cancel', { reason: 'escape' });
  const cancelled = times(player);
  ok(cancel.ok === true && cancel.cancelled === true && cancel.restored === true,
    'Esc/cancel 恢复拖拽前快照');
  ok(Math.abs(cancelled.action - before.action) < 1e-9
    && Math.abs(cancelled.copy - before.copy) < 1e-9,
    'cancel 后动作与副本均回到初始时间', JSON.stringify({ before, cancelled }));
  ok(player.getTimelineEditHistory().undo === 0, 'cancel 不产生历史');

  player.beginTimelineEdit('drag-noop');
  player.previewTimelineEdit('drag-noop', () => player.setNodeTime('action-1', 1));
  const noop = player.commitTimelineEdit('drag-noop');
  ok(noop.ok === true && noop.committed === false && noop.code === 'timeline-edit-no-change',
    '吸附回原值时提交但不入栈');
  ok(player.getTimelineEditHistory().undo === 0, '无实际状态差异不增加历史');

  const missingCommit = player.commitTimelineEdit('not-open');
  ok(missingCommit.ok === false && missingCommit.code === 'TIMELINE_EDIT_NOT_OPEN',
    '提交不存在的会话返回明确错误');
}

process.stdout.write('C 组 工程/宏替换清空普通编辑历史\n');
{
  const player = makePlayer();
  player.beginTimelineEdit('drag-clear');
  player.previewTimelineEdit('drag-clear', () => player.setNodeTime('action-1', 2));
  player.commitTimelineEdit('drag-clear');
  ok(player.getTimelineEditHistory().undo === 1, '前置：已有一条拖拽历史');

  player.clearScheduleHistory('macro-replaced');
  ok(player.getTimelineEditHistory().undo === 0 && player.getTimelineEditHistory().redo === 0,
    '宏整体替换复用既有清理入口，同时清空普通拖拽历史');
}

process.stdout.write('D 组 快照域与 W8 事务共用同一数据字段\n');
{
  const player = makePlayer();
  const snapshot = captureTimelineState(player);
  ok(Array.isArray(snapshot.tracks) && Array.isArray(snapshot.cameraNodes)
    && Array.isArray(snapshot.subtitles) && Array.isArray(snapshot.dependencies),
    '共享快照包含 tracks/cameraNodes/subtitles/dependencies');

  player.setNodeTime('action-1', 5);
  const restored = restoreTimelineState(player, snapshot);
  ok(restored === true && times(player).action === 1 && times(player).copy === 1.5,
    '共享 restore 能恢复时间线状态');
}

process.stdout.write('E 组 HTML 真实手势接线静态契约\n');
{
  const html = read('cut-player.html');
  const js = read('js/cut-player.js');
  const w9Ui = read('js/w9-timing-ui.mjs');

  ok(html.includes('id="undoTimelineEditBtn"'), '时间轴区域存在独立“撤销移动”按钮');
  ok(/undoTimelineEditBtn\.disabled\s*=/.test(html), '无拖拽历史时撤销按钮被禁用');
  ok(
    html.includes('chooseBottomUndo(player)')
      && w9Ui.includes('host.undoTimelineEdit()'),
    '底部撤销经 W9 优先路由回退到普通编辑历史，而不是 W8 schedule undo',
  );

  const startCount = (html.match(/onDragStart:\s*\(editKey\)\s*=>\s*player\.beginTimelineEdit/g) || []).length;
  // W9-01 后 duration trim 辅助函数也调用 previewTimelineEdit；本判据只统计横向移动 onDrag 回调。
  const previewCount = (html.match(/onDrag:\s*\([^)]*\)\s*=>\s*player\.previewTimelineEdit\(editKey/g) || []).length;
  const commitCount = (html.match(/onDragEnd:\s*\(editKey\)\s*=>\s*player\.commitTimelineEdit/g) || []).length;
  const cancelCount = (html.match(/onDragCancel:\s*\(editKey\)\s*=>\s*player\.cancelTimelineEdit/g) || []).length;
  ok(startCount === 2, `动作块和镜头块均在首次实际移动时 begin（${startCount}/2）`);
  ok(previewCount === 2, `动作块和镜头块移动均走 preview（${previewCount}/2）`);
  ok(commitCount === 2, `两类时间块松手均 commit（${commitCount}/2）`);
  ok(cancelCount === 2, `两类时间块取消均 cancel（${cancelCount}/2）`);
  ok(html.includes("ev.key === 'Escape'") && html.includes("finish(true)"),
    'attachNodeDrag 在拖拽中监听 Esc 并按取消结束');
  ok(html.includes("window.addEventListener('pointercancel', cancel)"),
    'pointercancel 与 Esc 一样不提交手势');

  for (const method of [
    'beginTimelineEdit(',
    'previewTimelineEdit(',
    'commitTimelineEdit(',
    'cancelTimelineEdit(',
    'getTimelineEditHistory(',
    'undoTimelineEdit(',
    'redoTimelineEdit(',
    'clearTimelineEditHistory(',
  ]) {
    ok(js.includes(method), `CutPlayer 暴露 ${method}`);
  }
  ok(js.includes("schema: TIMELINE_EDIT_COMMAND_SCHEMA")
    && js.includes("'voxel.timeline-edit-command/v1'") === false,
    '拖拽命令使用独立 schema 常量，不伪装成 W8 TimelineTransaction');
}

process.stdout.write(`\n${fail ? '✗' : '✓'} P-w8-ui-timeline-drag：${pass} 通过 / ${fail} 失败\n`);
if (fail) {
  for (const name of failures) process.stderr.write(`FAIL: ${name}\n`);
  process.exit(1);
}
