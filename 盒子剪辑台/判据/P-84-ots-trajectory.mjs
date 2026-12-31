#!/usr/bin/env node
/**
 * P-84-ots-trajectory — 过肩取景不被运镜通道替换（第84轮）
 *
 * 守什么。守「过肩镜头即使带位移动作也仍然是一条过肩镜头」。
 *
 *   病灶（可复现）：1→2 的 r243 自动跟移把「本段含步行/奔跑」一律提升为 TRACKING；
 *   过肩行因此写出轨迹「跟踪镜头」。2→3 走 follow 通道 `events.length = 0` 整条
 *   替换 ⇒ `over=` 与 `subject=` 全丢，宏行从 `cut shot=ots subject=A over=B`
 *   变成 `follow target=A offset=12,10,12`。实测故事（Vincent/Mia 告别）：
 *   18s 过肩行在改后宏里蒸发。rig / 泛化横摇通道同理（清空 events）。
 *
 *   修法两层：
 *   一、1→2 自动跟移不提升过肩镜（framingKey === 'OVER_SHOULDER' 时不改 TRACKING）。
 *   二、2→3 运镜替换三通道（rig / follow / 泛化横摇）遇过肩保留取景事件，warn 留痕。
 *
 * 断言分层：
 *   A 1→2：告别故事过肩仍在、轨迹回落固定机位、过肩双键保留。
 *   B 2→3：手写分镜「过肩 + 跟踪/环绕/摇镜/左摇」保留 cut=ots 且无 follow/rig/move 行；
 *     非覆盖通道（手持）仍可追加 support。
 *   C 负向对照：非过肩镜的跟踪/环绕行为逐字不变；固定机位只产 cut。
 *   D 零回归：3 镜基线逐字节与改前相同。
 *
 * sideEffect: none。纯 Node 离线，不启服务、不写文件。
 */
import {
  SHOT_FRAMING, resolveShotSubject, storyToStoryboard, storyboardToMacro,
} from '../js/translation-agent.js?v=202612292140';

const results = [];
const assert = (name, ok, detail = '') => results.push({ name, ok, detail });

// 与 P-82 同一段告别故事：改前产出 过肩 + 轨迹「跟踪镜头」，2→3 被 follow 吞掉。
const BYE_STORY = 'Vincent 站在窗前，看着窗外的雨。Mia 走进房间，站在他身后。'
  + 'Vincent 说：「你来晚了。」Mia 回答：「路上堵车。」'
  + 'Vincent 转身，说：「我不信。」Mia 看着他，说：「那是你的事。」'
  + 'Vincent 沉默了一会儿，说：「算了。」Mia 点点头，说：「我走了。」';

// 从宏文本取镜头事件行（cut/shot/rig/follow/move/orbit）
const camLines = (macro) => String(macro || '').split(/\r?\n/)
  .filter(l => /: (cut|shot|rig|follow|move|orbit)\b/.test(l))
  .map(l => l.trim());

const macroOf = (storyboard) => camLines(storyboardToMacro(storyboard));

// ══════════════════════════════════════════════════════════
// A 组 · 1→2：过肩镜不被自动跟移改写
// ══════════════════════════════════════════════════════════
console.log('\nA 组 · 1→2 过肩不被自动跟移');

{
  const sb = String(storyToStoryboard(BYE_STORY) || '');
  const lines = sb.split(/\r?\n/).filter(l => /^镜头/.test(l.trim())).map(l => l.trim());
  const otsLine = lines.find(l => /过肩镜头/.test(l)) || '';
  assert('A1 告别故事仍有 1 个过肩镜头行', !!otsLine, otsLine.slice(0, 80));
  assert('A2 过肩行的轨迹是固定机位（改前为跟踪镜头）',
    /固定机位/.test(otsLine) && !/跟踪镜头/.test(otsLine), otsLine.slice(0, 120));
  assert('A3 过肩行仍带权威双键（subject= / over=）',
    /（subject=[AB] over=[AB]）/.test(otsLine), otsLine.slice(-30));

  const macro = macroOf(sb);
  const otsMacro = macro.filter(l => /shot=ots\b/.test(l));
  assert('A4 2→3 宏仍含过肩行（改前被 follow 替换为 0 条）',
    otsMacro.length === 1, `ots=${otsMacro.length}`);
  assert('A5 过肩宏行保留 subject= 与 over=',
    !!otsMacro[0] && /subject=A\b/.test(otsMacro[0]) && /over=B\b/.test(otsMacro[0]),
    otsMacro[0] || '(无)');
  // R1 审计：walk 镜（6s）走 follow 是合法运镜；旧 bug 是「过肩镜那一拍被 follow 顶掉」。
  // 断言收窄为：过肩时间点不得出现 follow（A4/A5 已保证过肩行存在）。
  const otsT = parseFloat((otsMacro[0] || '').match(/^([\d.]+)/)?.[1] ?? 'NaN');
  const followAtOts = macro.find(l => {
    const m = l.match(/^([\d.]+):\s*follow\b/);
    return m && Number.isFinite(otsT) && Math.abs(parseFloat(m[1]) - otsT) < 0.2;
  });
  assert('A6 过肩时间点没有 follow 行（合法走位 follow 不误伤）',
    !followAtOts, (followAtOts || macro.join(' | ')).slice(0, 140));
}

// ══════════════════════════════════════════════════════════
// B 组 · 2→3：手写「过肩 + 运镜词」保留过肩取景
// ══════════════════════════════════════════════════════════
console.log('\nB 组 · 2→3 过肩保留取景');

{
  const base = '镜头1 (0-4s)：过肩镜头·平视 | 平视 | 距离2.6 | A看着B → ';
  // 过肩 4 键映射（无 hint 缺省 B/A）：统一期望 `0: cut shot=ots subject=B over=A`
  // 第101轮 W2：过肩行补默认锚点 anchor=head（OTS 默认 head，与 LOOK_EYE 同值）
  const expectOts = '0: cut shot=ots subject=B over=A anchor=head';

  const cases = [
    ['跟踪镜头', 'B1 follow 通道', 'follow'],
    ['环绕', 'B2 rig 通道', 'rig'],
    ['摇镜', 'B3 泛化横摇通道', 'move'],
    ['左摇', 'B4 rig 别名（左摇）', 'rig'],
  ];
  for (const [word, label, banned] of cases) {
    const ml = macroOf(base + word);
    assert(`${label}：轨迹「${word}」时保留 cut=ots 且不产出 ${banned} 行`,
      ml.includes(expectOts) && ml.every(l => !new RegExp(`: ${banned}\\b`).test(l)),
      ml.join(' | ').slice(0, 120));
  }

  const hand = macroOf(base + '手持');
  assert('B5 手持（support 通道）仍追加 support= 且保留过肩',
    hand.length === 1 && hand[0] === `${expectOts} support=handheld`,
    hand.join(' | ').slice(0, 120));
}

// ══════════════════════════════════════════════════════════
// C 组 · 负向对照：非过肩镜行为不变
// ══════════════════════════════════════════════════════════
console.log('\nC 组 · 负向对照（非过肩）');

{
  const follow = macroOf('镜头1 (0-4s)：中景·平视 | 平视 | 距离5 | A走路 → 跟踪镜头');
  assert('C1 非过肩中景 + 跟踪镜头 仍走 follow（未被误拦）',
    follow.includes('0: follow target=A offset=12,10,12'), follow.join(' | ').slice(0, 100));

  const rig = macroOf('镜头1 (0-4s)：远景·平视 | 平视 | 距离12 | A站立 → 环绕');
  assert('C2 非过肩远景 + 环绕 仍走 rig（subject=A + 默认锚点 full）',
    rig.includes('0: rig rig=arc subject=A dur=4.0 anchor=full'), rig.join(' | ').slice(0, 100));

  const still = macroOf('镜头1 (0-4s)：过肩镜头·平视 | 平视 | 距离2.6 | A看着B → 固定机位');
  assert('C3 过肩 + 固定机位 只产 cut=ots 一条',
    still.length === 1 && still[0] === '0: cut shot=ots subject=B over=A anchor=head', still.join(' | '));
}

// ══════════════════════════════════════════════════════════
// D 组 · 零回归：3 镜基线逐字节与改前相同
// ══════════════════════════════════════════════════════════
console.log('\nD 组 · 零回归');

{
  // 实测基线与 P-82 D 组相同（用第 82 轮改前备份实跑取得，非凭记忆）。
  const INPUT = [
    '镜头1 (0-2.6s)：远景·俯视 | 俯视 | 距离12 | 英雄走进场景，向守卫挥手 → 降镜',
    '镜头2 (2.6-6.2s)：中景·平视 | 平视 | 距离8 | 守卫站起来鞠躬回应 → 固定机位',
    '镜头3 (6.2-9.4s)：特写·平视 | 平视 | 距离3 | 英雄低头看着手 → 固定机位',
  ].join('\n');
  const lines = macroOf(INPUT);
  assert('D1 3 条镜头行数量不变', lines.length === 3, String(lines.length));
  // 第101轮 W2：远景/中景主体落 A + 补默认锚点（与 P-82 D1b/D1c 同口径）
  assert('D2 远景行 = subject=A + 显式 anchor=hands',
    lines[0] === '0: cut shot=wide subject=A anchor=hands view=high dist=12', lines[0]);
  assert('D3 中景行 = subject=A + 默认 anchor=upper',
    lines[1] === '2.6: cut shot=medium subject=A anchor=upper dist=8', lines[1]);
  assert('D4 特写行逐字节不变',
    lines[2] === '6.2: cut shot=close subject=A anchor=head dist=3', lines[2]);
}

// ══════════════════════════════════════════════════════════
let pass = 0, fail = 0;
for (const r of results) {
  console.log((r.ok ? '✓' : '✗') + ' ' + r.name + (r.detail ? '  [' + r.detail + ']' : ''));
  r.ok ? pass++ : fail++;
}
console.log(`\nP-84-ots-trajectory: 通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
