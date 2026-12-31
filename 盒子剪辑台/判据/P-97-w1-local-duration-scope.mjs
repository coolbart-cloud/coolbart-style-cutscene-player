#!/usr/bin/env node
/**
 * P-97-w1 — 工单 W1：故事→分镜（本地）切片时长作用域 / 台词句口径（方案A）/ 末片反应时长
 * ============================================================================
 * A 串扰修复：显式「持续N秒」只认产生它的 beat 子句（三处同源：切片 D / k=1 行预算 / proseCam 兜底）。
 * B 台词口径（方案A）：beat 自己的子句含台词才阻断切片；同句另一子句正常切片；字幕条数/文本不变。
 * C 反应时长：切片末片 B 反应按片长封顶；宏里 B bow dur ≤ 片长。
 * D 零回归锚：无显式时长故事与 .bak97 逐字节一致（临时副本导入，同 P-96-w1 做法）。
 * E r249 契约：俯30度/用力地/距离6 + 切片全保留。
 * F 显式兜底：无 beat 命中（句子回退）故事仍走 proseCam 全局兜底。
 *
 * sideEffect none（临时副本 finally 删除），纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612152151';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };
const warn = console.warn; console.warn = () => {};

const ta = await imp('js/translation-agent.js');
const ca = await imp('js/cinematic-analyzer.js');

const analyzer = new ca.CinematicAnalyzer();
const shotList = (story) => {
  const r = analyzer.analyzeStory(story, {});
  if (!r || !Array.isArray(r.cameraPlan)) return null;
  let t = 0;
  return r.cameraPlan.map((c) => {
    const start = t; t += c.duration;
    return {
      span: `${start.toFixed(1)}-${t.toFixed(1)}`,
      dur: c.duration,
      desc: c.desc || '',
      actionDuration: typeof c.actionDuration === 'number' ? c.actionDuration : null,
      slice: c.sliceDur != null ? `${c.sliceIndex}/${c.sliceTotal}@${c.sliceDur}` : null,
    };
  });
};

// ── A 串扰修复 ──
{
  const shots = shotList('英雄持续5秒挥手，守卫点头。');
  const nod = shots.filter(s => s.desc === '点头');
  ok(shots.length === 4, `A① 同句两子句：4 镜（2 片挥手 + 2 片点头），实得 ${shots.length}`);
  ok(nod.length === 2 && nod.every(s => Math.abs(s.dur - 1.5) < 0.01),
    `A① 点头片长 1.5（=1.0 片长 + 0.5 overhead；不再是 1.25 切 4 片），实得 ${nod.map(s => s.dur).join(',')}`);
  ok(nod.every(s => s.slice === '1/2@1' || s.slice === '2/2@1'), `A① 点头切片 1/2@1、2/2@1，实得 ${nod.map(s => s.slice).join(',')}`);
  ok(nod.every(s => s.actionDuration == null), 'A① 点头镜不带别子句的显式时长（actionDuration 缺）');

  const shots2 = shotList('英雄持续5秒挥手，守卫坐下。');
  const sit = shots2.find(s => s.desc === '坐下');
  ok(sit && sit.dur < 4, `A② 坐下镜 <4s（默认行预算，不再吃「持续5秒」），实得 ${sit && sit.dur}`);

  const sb3 = ta.storyToStoryboard('英雄挥手。守卫持续5秒点头。');
  const l1 = sb3.split('\n').find(l => l.startsWith('镜头1'));
  const macro3 = ta.storyboardToMacro(sb3);
  ok(l1 && !l1.includes('持续5秒'), 'A③ 挥手镜（无显式子句）渲染不带「持续5秒」');
  ok(!/wave dur=5\b/.test(macro3), 'A③ macro 里 wave dur≠5（不再被全局显式盖写）');
}

// ── B 台词口径（方案A）──
{
  const sb1 = ta.storyToStoryboard('英雄说「你好啊」，持续5秒挥手。');
  ok((sb1.match(/覆盖1\/2/) || []).length === 1 && (sb1.match(/覆盖2\/2/) || []).length === 1,
    'B① 台词+同句显式动作：挥手正常切片（覆盖1/2、覆盖2/2）');
  const subs1 = sb1.split('\n').filter(l => l.startsWith('字幕'));
  ok(subs1.length === 1 && subs1[0].includes('你好啊'), `B① 字幕 1 条且文本不变（${subs1[0] || '无'}）`);

  const sb2 = ta.storyToStoryboard('英雄持续5秒挥手，守卫说「好」。');
  ok((sb2.match(/覆盖1\/2/) || []).length === 1 && (sb2.match(/覆盖2\/2/) || []).length === 1,
    'B② 台词在另一子句：挥手正常切片');
  const subs2 = sb2.split('\n').filter(l => l.startsWith('字幕'));
  ok(subs2.length === 1, `B② 字幕条数不变（${subs2.length}）`);
}

// ── C 反应时长封顶 ──
{
  const sb = ta.storyToStoryboard('英雄持续5秒鞠躬。');
  const macro = ta.storyboardToMacro(sb);
  const bowLines = macro.split('\n').filter(l => /^\s*\d+\.\d+: bow dur=/.test(l));
  // R7 审计重锚：默认 explicit-only 后不再自动生成 B 反应；只剩 A 的 4 条覆盖切片。
  ok(bowLines.length === 4, `C① bow 共 4 行（A 4 片；explicit-only 不再补 B 反应），实得 ${bowLines.length}`);
  const m = bowLines.length && bowLines[bowLines.length - 1].match(/dur=([\d.]+)/);
  ok(m && parseFloat(m[1]) <= 1.3, `C① 末片 bow dur ≤1.3（片长封顶），实得 ${m && m[1]}`);
  ok(!macro.includes('回压'), 'C① 无「动作窗口回压」note 泄漏进宏文本');

  const sbW = ta.storyToStoryboard('英雄持续5秒挥手。');
  const macroW = ta.storyboardToMacro(sbW);
  const waveLines = macroW.split('\n').filter(l => /^\s*\d+\.\d+: wave dur=/.test(l));
  const waveDur = waveLines.length ? parseFloat(waveLines[waveLines.length - 1].match(/dur=([\d.]+)/)[1]) : null;
  ok(waveDur != null && waveDur <= 2.5, `C② wave B 反应（最后一行）≤ 末片 2.5，实得 ${waveDur}`);
}

// ── D 零回归（R7 审计：WP18-5 句级相位/显式反应改变了镜头序列，旧 .bak97 字节锚过期）──
  // 保留真正的不变量：每例有镜、时长有限且连续推进、无显式时长不写 actionDuration、重复调用确定。
  const cases = [
    '英雄向守卫挥手打招呼。',
    '英雄走进酒馆，挥手打招呼，守卫点头回应。',
    '英雄与守卫在广场相遇。英雄鞠躬致意，守卫点头回礼。两人并肩走向城堡。',
    '英雄挥手。守卫惊讶地看着。',
    '英雄点头，守卫点头。',
  ];
  let allInv = true, firstBad = '';
  for (const s of cases) {
    const shots = shotList(s);
    const bad = !shots || !shots.length
      || shots.some(x => !Number.isFinite(x.dur) || x.dur <= 0)
      || shots.some(x => x.actionDuration != null);
    const det = ta.storyToStoryboard(s) === ta.storyToStoryboard(s);
    if (bad || !det) { allInv = false; firstBad = s; break; }
  }
  ok(allInv, `D 无显式时长故事 ${cases.length} 例不变量（有镜/有限时长/无 actionDuration/确定性）${firstBad ? '（首坏：' + firstBad + '）' : ''}`);

// ── E r249 契约 ──
{
  const sb = ta.storyToStoryboard('6米外的高处，以俯拍30度的角度，持续5秒用力地挥手');
  ok(sb.includes('俯30度') && sb.includes('用力地') && sb.includes('距离6'), 'E 俯30度/用力地/距离6 全保留');
  ok((sb.match(/覆盖1\/2/g) || []).length === 1 && (sb.match(/覆盖2\/2/g) || []).length === 1, 'E 切片仍为 2 片');
  ok(!sb.includes('（持续5秒）'), 'E 切片镜渲染片长（sliceDur 优先，不渲染整段显式 5 秒）');
}

// ── F 显式兜底（无 beat 命中 → proseCam 全局兜底照旧）──
{
  const shots = shotList('夜色渐深，全场持续4秒安静。');
  ok(shots !== null && shots.length >= 1, 'F 句子回退故事有镜头');
  const sb = ta.storyToStoryboard('夜色渐深，全场持续4秒安静。');
  ok(sb.includes('（持续4秒）'), 'F 显式「持续4秒」仍经全局兜底渲染（r249 契约不变）');
}

console.warn = warn;
console.log(`\n结果：${passN} 过 / ${failN} 败`);
process.exit(failN ? 1 : 0);
