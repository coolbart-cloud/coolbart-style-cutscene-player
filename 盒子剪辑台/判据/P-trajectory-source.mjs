#!/usr/bin/env node
/**
 * P-trajectory-source.mjs — 轨迹来源登记判据（第69轮·02号遗留症状第二层落地）
 * ============================================================
 * 守什么：故事转分镜的产物里，每一镜的轨迹槽都要有一条「谁给的」登记，且登记与产物逐字一致。
 *
 * 为什么需要它：用户抱怨「没写运镜却出现运镜，以为自己漏写了」。分镜行只有值、没有来源，
 *   界面上就无法区分「你写的」与「系统按节拍给的」。第69轮把来源登记进推理通道并在页面呈现，
 *   但如果没有机器守，改一次轨迹逻辑忘了同步登记，界面就会开始说谎——第231轮「UI 不许说谎」
 *   是同一类要求，那条靠渲染层区分「是否参与产物生成」，这条靠逐镜比对。
 *
 * 一条断言是负向控制（A5）：把用户写的那句运镜词从输入里去掉，该镜来源必须由 user 变 planner。
 *   如果它不变，说明登记是个常量，不是真的跟着行为走。
 *
 * sideEffect: none（只读：转换器是纯函数，不写文件、不开浏览器、不碰 5010）
 * requires: none（纯 Node 离线）
 */
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';

const results = [];
const assert = (name, ok, detail = '') => results.push({ name, ok, detail });

const TRAJ = /→\s*([^〔|]+?)\s*(?=〔|$)/;
const shotLinesOf = (out) => String(out || '').split('\n').filter(l => /^镜头\d/.test(l.trim()));
// ★ 第75轮：轨迹槽尾括注（（subject=A …）第75轮·T3）与 〔nid=…〕 同级，是槽内合法尾巴；
//   比对口径 = 运镜词本身，剥掉尾部括注再比（登记值不含括注）。
const trajOf = (line) => {
  const m = line.match(TRAJ);
  if (!m) return '';
  return m[1].trim().replace(/（[^）]*）\s*$/, '').trim();
};

// ── 共同输入：一句明写运镜 + 一句没写运镜（两类来源都要出现） ──
const STORY = '两人在仓库对峙。镜头缓慢拉远，把整个仓库收进画面。A转身离开。';
const r = story_to_storyboard(STORY);
const out = String((r && r.output) || '');
const src = (r && r.reasoning && r.reasoning.analysis && r.reasoning.analysis.trajectorySources) || [];
const lines = shotLinesOf(out);

assert('A1 产物有镜头行', lines.length > 0, `${lines.length} 行`);
assert('A2 来源登记条数 = 镜头行数', src.length === lines.length, `登记 ${src.length} 条 / 镜头 ${lines.length} 行`);

// A3 登记与产物逐镜逐字一致（登记不许与产物分叉）
const mismatch = [];
for (let i = 0; i < Math.min(src.length, lines.length); i++) {
  const t = trajOf(lines[i]);
  if (src[i].shot !== i + 1) mismatch.push(`第${i + 1}行镜号登记为${src[i].shot}`);
  if (src[i].trajectory !== t) mismatch.push(`第${i + 1}镜 登记「${src[i].trajectory}」产物「${t}」`);
}
assert('A3 逐镜轨迹与产物一致', mismatch.length === 0, mismatch.join('；') || `${src.length} 镜全部一致`);

// A4 三态合法且必带凭据：user/user-no-move 带命中词，planner 带节拍
const badState = [];
for (const s of src) {
  const okState = s.source === 'user' || s.source === 'user-no-move' || s.source === 'planner';
  if (!okState) badState.push(`第${s.shot}镜来源非法：${s.source}`);
  if ((s.source === 'user' || s.source === 'user-no-move') && !s.word) badState.push(`第${s.shot}镜来源=${s.source} 但无命中词`);
  if (s.source === 'planner' && !s.plannerBeat) badState.push(`第${s.shot}镜来源=planner 但无节拍`);
}
assert('A4 来源三态合法且带凭据', badState.length === 0, badState.join('；') || '全部合法');
assert('A5 本次输入确实同时出现用户来源与规划器来源',
  src.some(s => s.source === 'user') && src.some(s => s.source === 'planner'),
  `user=${src.filter(s => s.source === 'user').length} planner=${src.filter(s => s.source === 'planner').length}`);

// A6 负向控制：去掉「镜头缓慢拉远」的「拉远」二字，该镜来源必须由 user 降为 planner
const STORY_NO = '两人在仓库对峙。镜头缓慢，把整个仓库收进画面。A转身离开。';
const r2 = story_to_storyboard(STORY_NO);
const src2 = (r2 && r2.reasoning && r2.reasoning.analysis && r2.reasoning.analysis.trajectorySources) || [];
const shot2a = src.find(s => s.source === 'user');
const shot2b = shot2a ? src2.find(s => s.shot === shot2a.shot) : null;
assert('A6 负向控制：去掉运镜词后该镜来源降为规划器',
  !!shot2a && !!shot2b && shot2a.trajectory === '拉远' && shot2b.source === 'planner',
  shot2a ? `第${shot2a.shot}镜 有词=user/「${shot2a.trajectory}」 → 去词=${shot2b ? shot2b.source + '/「' + shot2b.trajectory + '」' : '无登记'}` : '基线未出现 user 来源');

// ── 输出协议：exit 0 = 全绿，exit 1 = 有红（run.mjs 按退出码判定）──
let failed = 0;
for (const it of results) {
  console.log(`${it.ok ? '✓' : '✗'} ${it.name}${it.detail ? ' — ' + it.detail : ''}`);
  if (!it.ok) failed++;
}
console.log(`\nP-trajectory-source: ${results.length - failed}/${results.length} 断言通过${failed ? `，${failed} 红` : '，全绿'}`);
process.exit(failed ? 1 : 0);
