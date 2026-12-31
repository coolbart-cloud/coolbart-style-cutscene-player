#!/usr/bin/env node
/**
 * P-103-p1-copy-anchor-token — 第103轮 P1：手工副本默认锚点 + 锚点 token 正则口径统一
 *
 * 病灶 1：CutPlayer.createCopy 只写 type/copyOf/lane/subject/shotType/isMovement，不写 anchor
 *   ⇒ 用户从汇流图手工建副本（F1~F4）绕过生成链/投递链默认锚点，不变量「每个角色镜头指向一个锚点」
 *   在手工路径上不成立（执行层 resolveShotPose 无 anchor 走固定眼高/身高中点）。
 * 修法 1：createCopy 按默认景别 MEDIUM 取 defaultAnchorForShot('MEDIUM')='upper' 写入 node.anchor。
 *
 * 病灶 2：macro-system.parseCameraLine 的锚点正则 /anchor\s*=\s*([\w]+)/ 只认 ASCII 单词字符：
 *   `anchor=头` 不命中（锚点被静默丢弃）、`anchor=Left-Hand` 截成 `Left`（报非法）、`anchor=HEAD`
 *   解析保留大写（执行层 ANCHOR_GROUPS['HEAD'] undefined 静默失效）；而 normalizeAnchorKeyStrict
 *   与 lint 口径却接受中文/连字符/大写 —— 三处口径分裂。
 * 修法 2：token 正则放宽为 [^\s,;]+，命中后经 normalizeAnchorKeyStrict 归一为小写锚点 id
 *   （合法别名落规范值；非法保留原文交 lint 报错），与 shotMatch 同口径。
 *
 * sideEffect: none。纯 Node 离线。
 */
import { parseMacroLanguage, macroToLanguage, macroToTimeline } from '../js/macro-system.js?v=202612292140';
import { lintMacro } from '../lib/cli-core.mjs?v=202612292140';
import { defaultAnchorForShot, resolveShotPose } from '../js/cinematic-grammar.js?v=202612292140';
import { CutPlayer } from '../js/cut-player.js?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => {
  if (cond) { passN++; console.log('  ✓ ' + m); }
  else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); }
};
const mkMacro = (lines) => ['[场景]', 'type=town', '', '[镜头]', ...(Array.isArray(lines) ? lines : [lines]), ''].join('\n');

// ═══ A 手工副本 createCopy 写默认锚点 ═══
CutPlayer.prototype._init = function () {};
{
  const p = new CutPlayer({ clientWidth: 800, clientHeight: 500 });
  const A = p.addTrack('hero', [0, 15, 0]);
  p.addTrack('hero2', [4, 15, 0]);
  p.addCameraNode({ type: 'converge', group: 'A,B', radius: 8 }, 2);
  const src = p.addNode('A', { type: 'wave', duration: 2 }, 2);
  const r = p.createCopy(src.id, 2);
  ok(r.ok === true && r.node, 'A1 createCopy 成功', JSON.stringify(r && r.node && r.node.id));
  const n = r.node || {};
  ok(n.shotType === 'MEDIUM', 'A2 副本默认景别仍为 MEDIUM', String(n.shotType));
  ok(n.anchor === 'upper' && n.anchor === defaultAnchorForShot(n.shotType),
    'A3 createCopy 写入默认锚点 = defaultAnchorForShot(MEDIUM) = upper', `anchor=${n.anchor}`);
  ok(n.copyOf === src.id && n.lane === 2 && n.subject === 'A',
    'A4 既有六字段（copyOf/lane/subject/type/time/isMovement）未受影响',
    JSON.stringify({ copyOf: n.copyOf, lane: n.lane, subject: n.subject, type: n.type }));

  // 行为：带 _anchor 的副本位姿看向锚点坐标（与无锚点固定高度不同）
  const subj = { x: 0, z: 0, y: 15, _anchor: { x: 0, y: 17.3, z: 0 } };
  const withA = resolveShotPose('MEDIUM', subj, null, null, null, n.anchor);
  const noA = resolveShotPose('MEDIUM', { x: 0, z: 0, y: 15 }, null, null, null, null);
  ok(Math.abs(withA.lookAt[1] - 17.3) < 1e-9 && Math.abs(noA.lookAt[1] - 17.3) > 0.5,
    'A5 副本锚点可被执行层 resolveShotPose 消费（lookAt 锁锚点 vs 无锚点固定高度）',
    JSON.stringify({ withA: withA.lookAt, noA: noA.lookAt }));
}

// ═══ B 锚点 token 正则统一口径（中文 / 连字符 / 大小写 / 非法） ═══
{
  const cases = [
    ['anchor=头', 'head'],
    ['anchor=头部', 'head'],
    ['anchor=HEAD', 'head'],
    ['anchor=Left-Hand', 'left_hand'],
    ['anchor=left_hand', 'left_hand'],
    ['anchor=左手', 'left_hand'],
    ['anchor=full', 'full'],
  ];
  for (const [tok, expect] of cases) {
    const p = parseMacroLanguage(mkMacro(`1: cut shot=close subject=A ${tok} dur=2`));
    const cam = (p.camera || [])[0] || {};
    ok(cam.anchor === expect,
      `B1 parse ${tok} → ${expect}（不再静默丢失/截断/保留大写）`, `actual=${JSON.stringify(cam.anchor)}`);
    const line = macroToLanguage(p).split('\n').find(l => /anchor=/.test(l)) || '';
    ok(new RegExp(`(^|\\s)anchor=${expect}(\\s|$)`).test(line),
      `B2 ${tok} 序列化为规范值 anchor=${expect}`, line);
  }
  const bad = parseMacroLanguage(mkMacro('1: cut shot=close subject=A anchor=nonsense'));
  ok(((bad.warnings || []).some(w => w.key === 'anchor' && w.reason === 'invalid'))
     && (bad.camera || [])[0].anchor === 'nonsense',
    'B3 非法 anchor=nonsense 仍保留原文并告警 anchor:invalid（不被吞成合法值）',
    JSON.stringify({ a: (bad.camera || [])[0].anchor, w: bad.warnings }));
  const lintBad = lintMacro(mkMacro('1: cut shot=close subject=A anchor=nonsense'));
  ok(lintBad.some(e => /未知锚点/.test(e)), 'B4 非法 anchor lint 报「未知锚点」', JSON.stringify(lintBad));
  for (const tok of ['anchor=头', 'anchor=Left-Hand', 'anchor=HEAD']) {
    const errs = lintMacro(mkMacro(`1: cut shot=close subject=A ${tok}`));
    ok(errs.length === 0, `B5 合法别名 ${tok} 通过 lint（零 error）`, JSON.stringify(errs).slice(0, 120));
  }
}

// ═══ C 往返与编译事件（零回归 + 规范值抵达执行层） ═══
{
  const src = `1: cut shot=close subject=A dur=2 anchor=头`;
  const p = parseMacroLanguage(mkMacro([src]));
  const out = macroToLanguage(p);
  ok(/1: cut shot=close subject=A dur=2 anchor=head/.test(out),
    'C1 往返文本：anchor=头 → anchor=head（规范值，字段顺序不变）', out.replace(/\n/g, ' | ').slice(0, 160));
  const p2 = parseMacroLanguage(mkMacro([out.split('\n').find(l => l.startsWith('1:'))]));
  ok(((p2.camera || [])[0] || {}).anchor === 'head', 'C2 二次解析 anchor 仍为 head（幂等）');
  const tl = macroToTimeline(p);
  const ev = tl.find(e => e.action && e.action.type === 'camera_cut') || {};
  ok(ev.action && ev.action.anchor === 'head', 'C3 编译事件 camera_cut.action.anchor = head（抵达执行层）',
    JSON.stringify(ev.action && ev.action.anchor));
  const legacy = `1: cut shot=close subject=A dur=2 anchor=head`;
  const outLegacy = macroToLanguage(parseMacroLanguage(mkMacro([legacy])));
  const ll = outLegacy.split('\n').find(l => l.startsWith('1:')) || '';
  ok(ll === '1: cut shot=close subject=A dur=2 anchor=head',
    'C4 既有英文小写 anchor=head 序列化逐字节不变（零回归）', ll);
}

console.log(`\nP-103-p1 合计：通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
