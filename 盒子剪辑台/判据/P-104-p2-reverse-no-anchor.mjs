#!/usr/bin/env node
/**
 * P-104-p2-reverse-no-anchor — 第104轮 P2 产品裁决固化：
 * 反向链 macro → story（自然语言故事）**刻意不保留镜头锚点机器字段**。
 *
 * 裁决（用户 2026-12-17）：anchor/anchor_end 是镜头层构图细节，不回写进故事文本；
 * 反向转换必须成功，且不得泄漏宏键或规范锚点 id。中文叙事里自然出现的“头/手”等词
 * 不在禁止之列——本判据只钉机器 token（anchor=、anchor_end=、ASCII 锚点 id）。
 *
 * 若未来产品改为保留锚点（P2 翻转），应改本判据与 macro_to_story 模板，而不是误判为回归。
 * sideEffect: none。纯 Node 离线。
 */
import { macro_to_story } from '../js/converters/local/macro_to_story.js?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => {
  if (cond) { passN++; console.log('  ✓ ' + m); }
  else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); }
};

const macro = [
  '[场景]', 'type=town', '',
  '[人物A]', 'pos=-4,15,0', '0.5: wave dur=2 nid=n001', '',
  '[镜头]',
  '0: fade_in dur=1',
  '1: cut shot=close subject=A anchor=head anchor_end=right_hand dur=3',
  '4: cut shot=medium subject=A anchor=left_hand dur=2',
  '',
].join('\n');

const r = macro_to_story(macro);
ok(r && r.ok === true && typeof r.output === 'string' && r.output.trim().length > 0,
  'P2-1 带双锚点宏反向故事转换成功且有输出', String(r && r.ok));

const out = r.output || '';
ok(!/anchor_end\s*=/.test(out) && !/(^|[\s,;])anchor\s*=/.test(out),
  'P2-2 故事文本不泄漏 anchor=/anchor_end= 宏键', out.replace(/\n/g, ' | ').slice(0, 200));

// 选两个不会在中文故事模板里自然出现的规范 id 做泄漏探针。
ok(!/\b(right_hand|left_hand|anchorEnd)\b/.test(out),
  'P2-3 故事文本不泄漏 ASCII 锚点 id / anchorEnd 字段名', out.replace(/\n/g, ' | ').slice(0, 200));

// 幂等：同一输入两次输出一致（反向链不随锚点解析产生随机/告警分叉）。
const r2 = macro_to_story(macro);
ok(r2.output === out, 'P2-4 反向输出确定可复现');

console.log(`\nP-104-p2 合计：通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
