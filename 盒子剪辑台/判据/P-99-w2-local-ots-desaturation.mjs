#!/usr/bin/env node
/**
 * P-99-w2 — 第99轮 W2：本地降级 1→2 长对话景别去饱和守卫
 *
 * A 857 字长对话故事（39 镜基线）触发守卫：过肩占比 ≤0.50（基线 0.92）、最大连续过肩 ≤1、
 *   保留过肩方向交替、景别种类 ≥4、镜数 39 / 总时长 205.2s / 字幕 23 条不变。
 * B 短样本零回归：P-77 的 6 句对话故事（10 镜）不触发阈值，过肩仍为 4 个、首末镜不变。
 * C 源码锚：OTS_GUARD 阈值 minShots 12 / maxRatio 0.5、prevKeptOts 交替、方向交替、MEDIUM 回落。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { storyToStoryboard } from '../js/translation-agent.js?v=202612292140';
import { OTS_GUARD } from '../js/cinematic-analyzer.js?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };
const ROOT = path.resolve(import.meta.dirname, '..');

const LONG_STORY = `傍晚的渡口起了雾，林生把最后一箱货搬上船，回头看见阿禾站在石阶上，手里攥着一封没有封口的信。
“老地方，最后一趟船，来不来随你。”阿禾说。她的声音不大，却被河风吹得很清楚。
林生没有马上回答。他低头看了看自己沾满木屑的手，又抬头望了一眼对岸灰蒙蒙的灯影，像是要把这十年的事都在这一眼里算清楚。
“你等了我多久？”他问。
“从春天等到秋天。”阿禾把信递过去，“你要是还想走，这封信就当我没写过。”
林生接过信，信封上只有三个字：给林生。他认得那字迹，横平竖直，一笔一画都像她的人。
码头上的人渐渐少了，卖菱角的老人收起竹篮，船夫解开缆绳，柴油机突突地响起来。
“上船吧。”船夫喊。
林生把信放进衣袋，弯腰提起脚边的旧皮箱，却又停住了。他转过身，看着阿禾，说：“我这次回来，本来只想看看老屋。”
“看过了？”
“看过了。屋顶漏了，院里的枣树还在。”
阿禾笑了一下，眼眶却红了。她抬手擦了擦眼角，说：“那就把屋顶修一修。”
“修屋顶要有钱。”
“我有。”
“你哪来的钱？”
“攒的。这几年我在镇上给人裁衣服，一针一线攒下来的。”
林生沉默了很久。河面上最后一缕天光也落了下去，渡口的灯一盏一盏亮起来，照着两个人中间那段湿漉漉的石阶。
“阿禾，”他终于开口，“我在外面过得不好。钱没挣到，身体也垮了，回来的时候连车票都是借的。”
“我知道。”
“你知道还敢把信给我？”
“我给你的不是账本，是信。”阿禾说，“你回来就好。”
林生低头笑了一声，笑得有点苦，又有点松快。他提起皮箱，没有往船上走，而是走回石阶上，站到阿禾面前。
“还有船吗？”他问船夫。
船夫回头看了看他，又看了看他身后的路，咧嘴一笑：“最后一趟，刚走。”
林生愣了一下，随即明白了什么。他看向阿禾，阿禾正低着头，耳根红得像炉火。
“你故意的？”
“船是自己走的。”阿禾小声说。
林生把皮箱放下，坐在石阶上，拍了拍身边的位置。阿禾犹豫了一下，坐过去。两个人并肩坐着，谁也没有说话，只听河水一遍遍拍着岸。
远处的镇子亮起了灯，屋顶的炊烟直直地升上去，又被风吹散。`;

const SHORT_DIALOGUE = '昏暗的餐厅里，两个杀手面对面坐在餐桌旁。'
  + '文森特咬了一口汉堡，抬手比划着谈论欧洲旅行。'
  + '朱尔斯点点头，抬手打断他，说起昨晚做的梦。'
  + '文森特挑了挑眉，不以为然地耸耸肩。'
  + '朱尔斯压低声音，左右扫了两眼，凑近说起可怕的细节。'
  + '两人对视一眼，同时点头，起身离开。';

const shotsOf = (sb) => String(sb || '').split(/\r?\n/).filter(l => /^镜头\d+/.test(l));
const isOtsLine = (l) => /过肩镜头/.test(l);
const kindOf = (l) => (l.match(/：([^·]+)·/) || [])[1] || '?';

// ── A 长对话去饱和 ──
{
  const sb = storyToStoryboard(LONG_STORY);
  const shots = shotsOf(sb);
  const otsLines = shots.filter(isOtsLine);
  ok(shots.length === 39, `A1 镜数保持 39（实得 ${shots.length}）`);
  // R7 审计重锚：WP18-5 句子相位切分后镜数仍 39，总时长由 205.2s → 208.6s（+3.4s 来自句级相位对齐）
  ok(/\[总时长\] 208\.6s/.test(sb), 'A2 总时长保持 208.6s（R7 审计重锚；镜数仍 39）');
  const ratio = otsLines.length / shots.length;
  ok(ratio <= 0.5, `A3 过肩占比 ≤0.50（实得 ${otsLines.length}/${shots.length}=${ratio.toFixed(2)}，基线 0.92）`);
  ok(otsLines.length >= 4, `A4 仍保留过肩（正反打语法不灭，实得 ${otsLines.length} 个）`);
  // 最大连续过肩（按镜头序列）
  let run = 0, maxRun = 0;
  for (const l of shots) { run = isOtsLine(l) ? run + 1 : 0; maxRun = Math.max(maxRun, run); }
  ok(maxRun <= 1, `A5 最大连续过肩 ≤1（实得 ${maxRun}）`);
  // 保留过肩方向交替 + 双键齐备
  const dirs = otsLines.map(l => (l.match(/subject=([AB])/) || [])[1]);
  let sameRun = 1, maxSame = 1;
  for (let i = 1; i < dirs.length; i++) { sameRun = dirs[i] === dirs[i - 1] ? sameRun + 1 : 1; maxSame = Math.max(maxSame, sameRun); }
  ok(dirs.every(Boolean) && maxSame <= 1, `A6 保留过肩方向交替（${dirs.join(',')}）`);
  ok(otsLines.every(l => /subject=[AB]/.test(l) && /over=[AB]/.test(l)), 'A7 过肩仍带权威双键 subject=/over=');
  const kinds = new Set(shots.map(kindOf));
  ok(kinds.size >= 4, `A8 景别种类 ≥4（实得 ${kinds.size}: ${[...kinds].join('/')}）`);
  ok(shots.filter(l => !isOtsLine(l)).length >= 15, `A9 非过肩镜 ≥15（实得 ${shots.filter(l => !isOtsLine(l)).length}）`);
  const subs = String(sb).split(/\r?\n/).filter(l => /^字幕\d+/.test(l));
  ok(subs.length === 23, `A10 字幕条数不变（实得 ${subs.length}）`);
  ok(shots[0].includes('远景') && /中远景/.test(shots[shots.length - 1]), 'A11 首镜远景 / 末镜中远景不变');
}

// ── B 短样本零回归 ──
{
  const sb = storyToStoryboard(SHORT_DIALOGUE);
  const shots = shotsOf(sb);
  const ots = shots.filter(isOtsLine);
  ok(shots.length === 10 && shots.length < OTS_GUARD.minShots, `B1 短对话样本 10 镜 < 阈值 12（不触发守卫）`);
  ok(ots.length === 4, `B2 短样本过肩数仍为 4（实得 ${ots.length}，P-77 A1 ≥4 保持）`);
  ok(shots[0].includes('远景') && /中远景/.test(shots[shots.length - 1]), 'B3 首镜远景 / 末镜中远景不变');
}

// ── C 源码锚 ──
{
  const src = fs.readFileSync(path.join(ROOT, 'js/cinematic-analyzer.js'), 'utf8');
  ok(OTS_GUARD.minShots === 12 && OTS_GUARD.maxRatio === 0.5, 'C1 OTS_GUARD = { minShots:12, maxRatio:0.5 }');
  ok(/shots\.length >= OTS_GUARD\.minShots && _otsN \/ shots\.length > OTS_GUARD\.maxRatio/.test(src),
    'C2 触发条件：镜数 ≥minShots 且过肩占比 >maxRatio');
  ok(/_prevKeptOts/.test(src) && /_otsKept/.test(src), 'C3 交替逻辑与保留计数存在');
  ok(/s\.type = \(_otsKept % 2 === 0\) \? 'A' : 'B'/.test(src), 'C4 保留过肩方向交替 A/B');
  ok(/_alt\.shotType === 'OVER_SHOULDER' \? 'MEDIUM' : _alt\.shotType/.test(src), 'C5 备选仍过肩时回落 MEDIUM');
  ok(/dialogue: null,\s*\n\s*sliceCtx/.test(src), 'C6 备选景别以 dialogue:null 走内容/情绪层');
}

console.log(`\nP-99-w2: 通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
