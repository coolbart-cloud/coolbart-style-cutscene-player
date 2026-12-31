#!/usr/bin/env node
/**
 * P-macro-warn — 镜头行解析告警判据（第42轮·L4 + L19 收口）
 *
 * 权威清单：`34` §5 的 H 组（7 条）+ 静态接线 6 条 = 30 条。
 *
 * 守什么。两条遗留同根：**用户写了、写错了，数据落成「没写」，界面无提示。**
 *
 *   L4（`39`，`35` R18）：宏写 `group=人物A,人物B`。`/group\s*=\s*([\w,]+)/` 的 `\w` 是
 *     `[A-Za-z0-9_]`，中文匹配不上 ⇒ `cam.group = null` ⇒ `_convergeMemberIds` 对 `null`
 *     返**全体轨**。而「不写 group = 全体参与汇流」是设计语义 ⇒ 「写错」与「没写」在数据上
 *     完全同形，用户以为限定了成员、实际全员汇流。
 *
 *   L19（`39`）：`0.0: cut copyOf=t-a1 lane=1` 不带 `subject=` ⇒ `cameraOfCopy` 的主体取
 *     `{x:0,z:0}` ⇒ 相机对着世界原点，角色在 ±8 格外 ⇒ 三格拍空地。**不报错、像素非空。**
 *
 * 修法口径（不是扩正则）。轨 id 是 `A`/`B`（`parseMacroLanguage` 把 `[人物A]` 的 `^人物`
 * 切掉），把 `[\w,]+` 扩到「中英文」也匹配不到 `人物A` —— 那只是把错误挪到另一个位置。
 * 真正的判据是「**键出现在本行文本里，而对应字段没落值**」，两种意图由此可分。
 *
 * 为什么本判据不拉 server、不开浏览器。它守的全部是 `parseMacroLanguage` 的返回值与
 * `cut-player.html` 的接线文本 —— 纯函数 + 文件文本，没有一像素、没有一次交互。
 * 浏览器侧的三处出口已用 `_方块世界-过程归集/第42轮-L4L19解析告警/probe-warn-ui.mjs`
 * 实测 17/17（含 `Page.javascriptDialogOpening` 监听证明「有告警才弹」），那部分写进
 * `07` §13.47 而不入本判据：`alert` 与 `#macroStatus` 都是 DOM 副作用，把它们搬进
 * 常驻判据会让每一次改文案都变成一次红绿波动，而它们要守的语义（有告警要说出来）
 * 用静态接线断言 + 一次实测就够。
 *
 * 用法：node 判据/P-macro-warn.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { parseMacroLanguage } from '../js/macro-system.js?v=202612292140';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
const note = (m) => lines.push('  ·· ' + m);

const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return null; } };
/** 出现次数（字符串计数，不做正则转义以外的解释） */
const countOf = (hay, needle) => (hay ? hay.split(needle).length - 1 : -1);

/** 把一行镜头文本塞进最小宏骨架，返回 camera[0] 与 warnings */
function parseCam(text) {
  const m = parseMacroLanguage('[镜头]\n' + text + '\n');
  return {
    cam: (m.camera || [])[0] || null,
    warnings: m.warnings || [],
    hasWarnKey: Object.prototype.hasOwnProperty.call(m, 'warnings'),
  };
}

// ══ A 组 · L4：写错 / 写对 / 没写，三者必须可区分 ══════════════════════
group('A 汇流成员集（L4）');
{
  const bad = parseCam('0.5: converge group=人物A,人物B radius=8');
  ok(bad.cam && bad.cam.group == null, 'A1: `group=` 写成中文 ⇒ `cam.group` 未落值（既有解析行为逐字不变）');
  ok(bad.warnings.length === 1 && bad.warnings[0].key === 'group' && bad.warnings[0].reason === 'unparsed',
    'A2: 同一行产出 1 条 `group` / `unparsed` 告警（「写错」可检测）', JSON.stringify(bad.warnings));

  const good = parseCam('0.5: converge group=A,B radius=8');
  ok(good.cam && good.cam.group === 'A,B' && good.warnings.length === 0,
    'A3: `group=A,B` ⇒ 落值 `A,B` 且 0 条告警（写对不吵）', JSON.stringify(good.warnings));

  const none = parseCam('0.5: converge radius=8');
  ok(none.cam && none.cam.group == null && none.warnings.length === 0,
    'A4: 不写 `group` ⇒ 0 条告警（没写不吵，设计语义「全体参与」保留）');

  ok(!!bad.cam && !!none.cam && bad.cam.group === none.cam.group && bad.warnings.length === 1 && none.warnings.length === 0,
    'A5: 「写错」与「没写」在 `cam` 上仍同形，靠 `warnings` 分开 —— 这正是 L4 要求的口径',
    `bad.cam=${!!bad.cam} none.cam=${!!none.cam} badW=${bad.warnings.length} noneW=${none.warnings.length}`);

  ok(/group=人物A,人物B/.test(String(bad.warnings[0] && bad.warnings[0].line)),
    'A6: 告警带原始宏行（用户能直接定位到哪一行）', String(bad.warnings[0] && bad.warnings[0].line));

  ok(bad.warnings[0] && bad.warnings[0].time === 0.5 && bad.warnings[0].type === 'converge',
    'A7: 告警带时刻与类型（同一文件多行时能分清是哪一条）', JSON.stringify(bad.warnings[0] && { t: bad.warnings[0].time, y: bad.warnings[0].type }));
}

// ══ B 组 · L19：`cut` 缺 `subject` ═════════════════════════════════════
group('cut 缺 subject（L19）');
{
  const miss = parseCam('0.0: cut copyOf=t-a1 lane=1');
  ok(miss.warnings.length === 1 && miss.warnings[0].key === 'subject' && miss.warnings[0].reason === 'missing',
    'B1: `cut` 带 `copyOf` 不写 `subject` ⇒ 1 条 `missing` 告警', JSON.stringify(miss.warnings));

  const has = parseCam('0.0: cut copyOf=t-a1 lane=1 subject=A');
  ok(has.warnings.length === 0, 'B2: 写了 `subject=A` ⇒ 0 条告警', JSON.stringify(has.warnings));

  const center = parseCam('0.0: cut copyOf=t-a1 lane=1 subject=center');
  ok(center.warnings.length === 0,
    'B3: `subject=center` 是显式选择 ⇒ 不告警（判「缺」不判取值，否则会替用户解释意图）', JSON.stringify(center.warnings));

  const shot = parseCam('0.0: shot subject=A');
  ok(shot.warnings.length === 0, 'B4: `shot` 类型不落 `missing` 分支（本组只守 `cut`）');

  const converge = parseCam('0.0: converge group=A,B radius=8');
  ok(converge.warnings.length === 0,
    'B5: `converge` 主体由 `group` 决定 ⇒ 缺 `subject` 合法、不告警（否则合法宏刷屏）', JSON.stringify(converge.warnings));
}

// ══ C 组 · 零回归：正常宏一条告警都不许有 ══════════════════════════════
group('零回归');
{
  const full = `[场景]
type=mountain time=day

[镜头]
0.0: converge group=A,B radius=8
0.0: cut copyOf=t-a1 lane=1 subject=A
0.0: cut copyOf=t-a1 lane=2 subject=B

[人物A]
skin=hero pos=-3,15,0
0: wave dur=2

[人物B]
skin=hero pos=3,15,0
0: bow dur=2
`;
  const m = parseMacroLanguage(full);
  ok((m.warnings || []).length === 0, 'C1: 完整合法宏 ⇒ 0 条告警', JSON.stringify(m.warnings));
  ok(!Object.prototype.hasOwnProperty.call(m, 'warnings'),
    'C2: 无告警时 `macro` 上**没有** `warnings` 键（不是空数组 —— 稀疏，旧路径零回归）');
  ok((m.camera || []).length === 3 && (m.characters || []).length === 2,
    'C3: 解析结果本身不变（3 条镜头 / 2 个角色）');
}

// ══ D 组 · 值域键：越界与闭集合外同样不静默 ════════════════════════════
group('值域键');
{
  const lane = parseCam('0.0: cut copyOf=t-a1 lane=10 subject=A');
  ok(lane.cam.lane === undefined, 'D1: `lane=10` 越界 ⇒ 不落字段（`parseCameraLine` 刻意拒绝，既有行为）');
  ok(lane.warnings.some((w) => w.key === 'lane' && w.reason === 'unparsed'),
    'D2: `lane=10` ⇒ 有 `lane` 告警（越界不静默）', JSON.stringify(lane.warnings.map((w) => w.key)));

  const view = parseCam('0.0: shot subject=A view=中等');
  ok(view.cam.view === undefined, 'D3: `view=中等` ⇒ 不落字段（闭集合 `low|high|level`）');
  ok(view.warnings.some((w) => w.key === 'view'),
    'D4: `view=中等` ⇒ 有 `view` 告警', JSON.stringify(view.warnings.map((w) => w.key)));
}

// ══ E 组 · 语义不变：有告警也不许兜底、不许改兄弟字段 ══════════════════
group('语义不变');
{
  const m = parseMacroLanguage('[镜头]\n0.5: converge group=人物A,人物B radius=8\n');
  const c = (m.camera || [])[0];
  ok(c && c.group == null, 'E1: 告警存在时 `cam.group` 仍是 `null` —— 没有偷偷兜底成全体或某个猜测值');
  ok(c && c.radius === 8, 'E2: 同行合法键照常落值（`radius=8`）');
  ok(c && c.type === 'converge' && c.time === 0.5, 'E3: 时刻与类型不变');
}

// ══ F 组 · 多行聚合 ════════════════════════════════════════════════════
group('多行聚合');
{
  const m = parseMacroLanguage('[镜头]\n0.0: cut copyOf=t-a1 lane=1\n1.0: cut copyOf=t-a2 lane=2\n');
  const ws = m.warnings || [];
  ok(ws.length === 2, 'F1: 两行各缺 `subject` ⇒ 聚合 2 条', String(ws.length));
  ok(ws.length === 2 && ws[0] && ws[1] && ws[0].time === 0 && ws[1].time === 1,
    'F2: 每条带自己的时刻（顺序与文本一致）', JSON.stringify(ws.map((x) => x && x.time)));
}

// ══ G 组 · 静态接线：告警必须真的走到用户眼前 ══════════════════════════
//
// 「数据里有告警」不等于「用户知道」。三处出口各有一条断言。删掉任何一处调用，
// 告警就退回「静默记录」—— 那与改前的静默降级只差一个看不见的数组。
group('静态接线');
{
  const html = read('cut-player.html');
  const cpjs = read('js/cut-player.js');
  const game = read('js/game.js');

  ok(countOf(html, '_reportMacroWarnings({ alert: true })') === 1,
    'G1: 顶部「导入宏」（prompt 通道）调用告警出口 `{ alert: true }` 恰好 1 处',
    'count=' + countOf(html, '_reportMacroWarnings({ alert: true })'));
  ok(countOf(html, '_reportMacroWarnings({ status: true })') === 1,
    'G2: 宏编辑器「应用」把告警追加进 `#macroStatus` 恰好 1 处',
    'count=' + countOf(html, '_reportMacroWarnings({ status: true })'));
  ok(countOf(html, 'window._reportMacroWarnings = _reportMacroWarnings') === 1
    && countOf(html, 'function _macroWarningLines()') === 1,
    'G3: 告警出口已定义并挂到 `window`（判据与探针的抓手，也证明函数真的存在）');
  ok(/warnings:\s*player\.macroWarnings \|\| \[\]/.test(html || ''),
    'G4: 跨页 ack（`cut-player:import-macro:ack`）带 `warnings` 数组（主页才能显示）');
  ok(/this\.macroWarnings = macro\.warnings \|\| \[\]/.test(cpjs || ''),
    'G5: `importMacroLanguage` 把 `macro.warnings` 透传到 `player.macroWarnings`');
  ok(/Array\.isArray\(d\.warnings\) && d\.warnings\.length\) _reportCutPlayerWarnings\(d\.warnings\)/.test(game || '')
    && countOf(game, 'function _reportCutPlayerWarnings(') === 1,
    'G6: 主页 `_onCutPlayerAck` 消费 `d.warnings` 并调用自己的出口（有定义、有调用）');
  ok(/key:\s*'nid',\s*reason:\s*'duplicate-nid'/.test(cpjs || ''),
    'G7: 导入侧重复 nid 兼容改名（oldId-dN）时写入 macroWarnings（不再只 console.warn 静默改名）');
  ok(/const warnSuffix = ws\.length/.test(html || '')
    && /s\.textContent = String\(msg\) \+ warnSuffix/.test(html || '')
    && /if \(!\/条解析告警\/\.test\(s\.textContent \|\| ''\)\) s\.textContent \+=/.test(html || ''),
    'G8: setMacroStatus 与 _reportMacroWarnings 都保留解析告警后缀且不重复追加（阶段文案覆盖后仍可见）');
}

// ── 输出 ──────────────────────────────────────────────────────────────
for (const l of lines) console.log(l);
console.log('');
console.log(`P-macro-warn：${pass} / ${pass + fail}` + (fail ? `　红 ${fail} 条` : '　全绿'));
if (fail) { note('失败清单见上方 NO 行'); }
process.exit(fail ? 1 : 0);
