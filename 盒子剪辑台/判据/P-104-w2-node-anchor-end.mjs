#!/usr/bin/env node
/**
 * P-104-w2-node-anchor-end — 第104轮 W2：anchorEnd 进 CutPlayer 节点字段全通道
 *
 * 覆盖：自由镜头 addCameraNode / 快照 / buildMacro / 宏文本；挂载镜头 autoAttachCamera；
 * setCameraParam 中文归一与非法拒绝；清空路径；参数守卫不剥该键。
 * 不复制 30 锚点名单（C8）：全部用产品行为与既有归一器派生。
 * sideEffect: none。纯 Node（CutPlayer 桩掉 DOM 初始化，同 P-103）。
 */
import { macroToLanguage } from '../js/macro-system.js?v=202612292140';
import { CutPlayer } from '../js/cut-player.js?v=202612292140';
import { stripDeadCameraKeys } from '../js/cam-param-guard.js?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => {
  if (cond) { passN++; console.log('  ✓ ' + m); }
  else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); }
};

CutPlayer.prototype._init = function () {};

// ═══ A 自由镜头：节点 → 快照 → buildMacro → 宏文本 ═══
{
  const p = new CutPlayer({ clientWidth: 800, clientHeight: 500 });
  const node = p.addCameraNode(
    { type: 'cut', shotType: 'CLOSE_UP', subject: 'A', anchor: 'head', anchorEnd: 'hands' }, 1);
  ok(node && node.anchor === 'head' && node.anchorEnd === 'hands',
    'A1 addCameraNode 写入 anchor/anchorEnd', JSON.stringify({ a: node?.anchor, e: node?.anchorEnd }));

  const snap = p._snapshotCamFields(node);
  ok(snap.anchorEnd === 'hands', 'A2 _snapshotCamFields 携带 anchorEnd', JSON.stringify(snap.anchorEnd));

  const macro = p.buildMacro();
  const entry = (macro.camera || []).find(c => c.anchorEnd === 'hands');
  ok(!!entry && entry.anchor === 'head', 'A3 buildMacro 自由镜头 entry 携带双锚点',
    JSON.stringify(entry && [entry.anchor, entry.anchorEnd]));

  const text = macroToLanguage(macro);
  ok(/anchor=head anchor_end=hands/.test(text), 'A4 宏文本输出 anchor_end（紧随起点）',
    text.split('\n').filter(l => /anchor/.test(l)).join(' | ').slice(0, 200));
}

// ═══ B 缺省稀疏：无终点不出现 anchor_end ═══
{
  const p = new CutPlayer({ clientWidth: 800, clientHeight: 500 });
  p.addCameraNode({ type: 'cut', shotType: 'MEDIUM', subject: 'A', anchor: 'upper' }, 1);
  const text = macroToLanguage(p.buildMacro());
  ok(!/anchor_end=/.test(text), 'B1 无终点节点宏文本不含 anchor_end（零回归）',
    text.split('\n').find(l => l.startsWith('1:')) || '');
}

// ═══ C setCameraParam：归一 / 非法拒绝 / 清空 ═══
{
  const p = new CutPlayer({ clientWidth: 800, clientHeight: 500 });
  const node = p.addCameraNode({ type: 'cut', shotType: 'CLOSE_UP', subject: 'A' }, 1);
  const id = node.id;

  const r = p.setCameraParam(id, 'anchorEnd', '左手');
  ok(r && node.anchorEnd === 'left_hand', 'C1 setCameraParam 中文终点归一为 left_hand',
    String(node.anchorEnd));

  const before = node.anchorEnd;
  const bad = p.setCameraParam(id, 'anchorEnd', 'nonsense_xyz');
  ok(bad === null && node.anchorEnd === before, 'C2 非法终点被拒且不覆盖既有合法值',
    JSON.stringify({ ret: bad, cur: node.anchorEnd }));

  p.setCameraParam(id, 'anchorEnd', null);
  ok(node.anchorEnd == null, 'C3 显式 null 删除终点字段（清空滑动）', String(node.anchorEnd));
}

// ═══ D 挂载镜头 autoAttachCamera → buildMacro ═══
{
  const p = new CutPlayer({ clientWidth: 800, clientHeight: 500 });
  p.addTrack('A', [0, 15, 0]);
  const act = p.addNode('A', { type: 'wave', duration: 2 }, 2);
  const attached = p.autoAttachCamera(act.id, {
    shotType: 'CLOSE_UP', anchor: 'head', anchorEnd: 'right_hand',
  });
  ok(attached && attached.anchorEnd === 'right_hand', 'D1 autoAttachCamera 铺平 anchorEnd',
    String(attached && attached.anchorEnd));

  const macro = p.buildMacro();
  const entry = (macro.camera || []).find(c => c.attachTo === act.id);
  ok(!!entry && entry.anchorEnd === 'right_hand', 'D2 挂载镜头 buildMacro entry 经快照携带终点',
    JSON.stringify(entry && [entry.anchor, entry.anchorEnd]));
  const text = macroToLanguage(macro);
  ok(/anchor_end=right_hand/.test(text), 'D3 挂载链宏文本含 anchor_end',
    text.split('\n').filter(l => /anchor_end/.test(l)).join(' | ').slice(0, 200));

  // 清空景别：终点随语义字段一起清（_clearCamFields 或显式 delete 两条路径都不得残留）
  p.autoAttachCamera(act.id, { shotType: null });
  ok(act.anchorEnd == null && act.anchor == null, 'D4 空景别清理后 anchor/anchorEnd 均不残留',
    JSON.stringify({ a: act.anchor, e: act.anchorEnd }));
}

// ═══ E 参数守卫不把 anchorEnd 当死键剥掉 ═══
{
  const cutNode = stripDeadCameraKeys(
    { type: 'cut', anchor: 'head', anchorEnd: 'hands' }, { movement: false });
  ok(cutNode.anchorEnd === 'hands', 'E1 stripDeadCameraKeys 保留 cut 的 anchorEnd',
    String(cutNode.anchorEnd));
  const attached = stripDeadCameraKeys(
    { type: 'wave', anchorEnd: 'hands' }, { movement: false });
  ok(attached.anchorEnd === 'hands', 'E2 挂载动作节点净化不剥 anchorEnd（快照通道字段）',
    String(attached.anchorEnd));
}

console.log(`\nP-104-w2 合计：通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
