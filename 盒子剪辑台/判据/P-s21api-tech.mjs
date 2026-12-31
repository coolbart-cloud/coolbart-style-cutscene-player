/**
 * P-s21api-tech.mjs — 第92轮·06-U1 判据：2→1 API 管线 verify_story 技术碎片黑名单
 * ============================================================
 * 守什么：storyboard-to-story-pipeline 的 TECH_PATTERNS（verify_story 节点）必须把
 *   SHOT_VIEW_RE × CAMERA_MOVE_RE 全枚举（translation-agent 单一真源）里全部
 *   「可拦截技术词」拦下；同时 8 个常用散文词零误报（假阳性守卫）。
 *
 * 清单纪律（R32）：
 *   · 拦截清单来自源码枚举提取（不手抄）——translation-agent.js 的两条正则源文本。
 *   · 排除集 8 词 = 常用散文动词/名词（插入/侧面/升降/上升/下降/跟随/环绕/推进），
 *     每词有散文守卫样本兜底；排除集本身断言 ⊆ 源枚举（排除的是真词，不是笔误）。
 *   · 清单外坏样本：TECH_PATTERNS 里的「机位」一词不在源枚举内——它来自
 *     gen_story SYSTEM 硬规则第 2 条的禁令词表（「机位（俯视/平视…）」），单列断言。
 *
 * 历史：第218轮 TECH_PATTERNS 7 条只拦 6 个运镜词 + ·连接形态（第92轮缺口探针实测
 *   55 词漏 49）；第92轮扩为裸词 41 词 + 机位，本判据把覆盖面锁进回归。
 *
 * 用法：node 判据/P-s21api-tech.mjs
 */
import { verifyStory, TECH_PATTERNS } from '../js/converters/storyboard-to-story-pipeline.js?v=202612292140';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (cond, label) => {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; console.log('  ✗', label); }
};

// ── 词表提取（单一真源 = translation-agent 源码，不手抄）──────────────
const src = readFileSync(new URL('../js/translation-agent.js', import.meta.url), 'utf8');
const shotLine = src.split('\n').find(l => l.includes('const SHOT_VIEW_RE'));
ok(!!shotLine, 'A0 源码含 SHOT_VIEW_RE（漂移即红，按符号重定位）');
const mm = shotLine.match(/\^\((.+)\)\(\[·•\.\]\?\((.+)\)\)\?\$/);
const shotTerms = mm ? mm[1].split('|') : [];
const viewTerms = mm ? mm[2].split('|') : [];
const moveLine = src.split('\n').find(l => l.includes('const CAMERA_MOVE_RE'));
const moveTerms = moveLine ? (moveLine.match(/\^\((.+)\)\$/)[1] || '').split('|') : [];
ok(shotTerms.length === 20 && viewTerms.length === 5 && moveTerms.length === 30,
  `A0 词表规模 景别${shotTerms.length}/视角${viewTerms.length}/运镜${moveTerms.length}（=20/5/30）`);

// ── 排除集（散文常用词，逐词守卫）──────────────────────────────────
const EXCLUDE = new Set(['插入', '侧面', '升降', '上升', '下降', '跟随', '环绕', '推进']);
const allTerms = [...shotTerms, ...viewTerms, ...moveTerms];
ok(EXCLUDE.size === 8 && [...EXCLUDE].every(w => allTerms.includes(w)),
  'A1 排除集 8 词 ⊆ 源枚举（排除的是真词，不是笔误）');

// 长句垫底（≥40 字绕开长度门禁；只认「残留技术碎片」类错误——R27：别把「有错误」当命中）
const PAD = '他静静站着，什么也没有说，风从原野上吹过去，天色渐渐暗了下来，一切如常。';
const fragErrs = (text) => verifyStory(text).filter(e => e.includes('残留技术碎片'));

// ── A组：应拦词全拦 ──────────────────────────────────────────────
const mustBan = allTerms.filter(t => !EXCLUDE.has(t));
const missedBan = mustBan.filter(t => fragErrs(`他站在${t}的位置。${PAD}`).length === 0);
ok(missedBan.length === 0, `A2 应拦词全拦（${mustBan.length} 词）${missedBan.length ? '漏:' + missedBan.join(',') : ''}`);

// ── B组：排除词零误报（散文守卫）────────────────────────────────
const proseGuard = '他把钥匙插入锁孔，又从侧面绕到门后。太阳缓缓上升，电梯升降平稳，'
  + '他跟随向导一路环绕湖畔，故事推进到高潮。夜色降临，篝火噼啪作响，两人相视而笑，谁也没有先开口。';
ok(verifyStory(proseGuard).length === 0, 'B1 散文守卫样本（含 8 排除词）零报错');
ok(verifyStory('[镜头1 A特写] 英雄挥手，持续2秒。对手点头回应，随后两人交谈片刻，约定明日再会，暮色四合，各自散去。（采用手持拍摄）').length === 0,
  'B2 05 注册结构（组A标签 + 器械尾注）剥离后不误伤——裸词扩面的口径豁免');

// ── C组：清单外坏样本「机位」+ 既有形态（时间码/箭头/竖线）─────────
for (const [sample, label] of [
  ['他站在机位后面。' + PAD, 'C1 「机位」（SYSTEM 硬规则禁令词，不在源枚举）'],
  ['画面（0.0-2.0s）里，他一动不动。' + PAD, 'C2 括号内时间码'],
  ['他挥手→退场，最后 | 落幕。' + PAD.slice(0, 20), 'C3 箭头 + 竖线'],
  ['画面·远景|俯视 中，他站着。' + PAD.slice(0, 20), 'C4 ·连接形态（历史形态不回退）'],
]) {
  ok(fragErrs(sample).length > 0, label);
}

// ── D组：TECH_PATTERNS 与源枚举的一致性守卫（不许发明枚举外拦截词）──
//   每个 TECH_PATTERNS 裸词模式里的 alternation 项都必须 ∈ (源枚举 ∪ {机位})。
const bannedWords = [];
for (const { re, desc } of TECH_PATTERNS) {
  if (!desc.includes('裸词') && !desc.includes('视角') && !desc.includes('机位')) continue;
  const body = re.source.replace(/^\(/, '').replace(/\)$/, '');
  for (const w of body.split('|')) if (/^[\u4e00-\u9fa5]{2,6}$/.test(w)) bannedWords.push(w);
}
const invented = bannedWords.filter(w => !allTerms.includes(w) && w !== '机位');
ok(invented.length === 0, `D1 拦截词全部有源（枚举${allTerms.length}词∪机位），无发明词${invented.length ? ':' + invented.join(',') : ''}`);
ok(TECH_PATTERNS.length === 7, 'D2 TECH_PATTERNS 条目数 7（漂移即重定位）');

// ── E组：判别力与容错 ────────────────────────────────────────────
ok(verifyStory('夜色降临，篝火噼啪作响，两人相视而笑，谁也没有先开口，只是把杯子碰在一起，火光映红了彼此的脸。').length === 0,
  'E1 纯净散文 → 0 错误（无假阳性）');
ok(verifyStory('他把钥匙插入锁孔，从侧面看去，电梯升降平稳，太阳缓缓上升又落下，他跟随向导一路环绕湖畔，故事推进到高潮，夜幕终于降临。').length === 0,
  'E1b 8 排除词在散文语境 → 0 错误');
ok(verifyStory('').some(e => e.includes('为空')), 'E2 空文本 → 报空');
ok(verifyStory(null).length > 0, 'E3 null 容错（String 矫直，不抛异常）');
ok(verifyStory('太短。').some(e => e.includes('过短')), 'E4 长度门禁仍在');

console.log(`\n[P-s21api-tech] 通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
