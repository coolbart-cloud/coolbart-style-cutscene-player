#!/usr/bin/env node
/**
 * P-w18-5-r-regressions.mjs — WP18-5-R 整改护栏（R1~R7）
 *
 * 锁住本轮返修过的真实风险点（正例 + 负向控制/不变量），不钉死旧探针的过期镜数：
 *   R1 英文专名注册与对话过肩、中文长名前缀不泄漏；
 *   R2 subject= 读取 primaryActor 且 setup 动作不冒充正文动作；
 *   R3 眼球微动作走取景族（抬眼→中近景）、场景信号才给结构建立远景、此起彼伏不误判 stand；
 *   R4 顺序覆盖切片只在末片注入唯一一组 F1–F4 同刻副本；
 *   R5 引擎分析步骤不进入生成消费链；
 *   R6 单角单镜不补 B 默认 walk/face，多镜显式 B 动作仍保留；
 *   R7 残句位移双来源：位移事件独立成 MEDIUM_WIDE，无位移残段可 CLOSE_UP 插入。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612251125';
const imp = (p) => import(pathToFileURL(path.join(ROOT, p)).href + V);

let pass = 0, fail = 0;
const ok = (cond, msg, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (detail ? ' — ' + detail : '')); }
};

const { buildRoleRegistry } = await imp('js/narrative/role-registry.mjs');
const ca = await imp('js/cinematic-analyzer.js');
const ta = await imp('js/translation-agent.js');
const { resolveActionFraming } = await imp('js/shot-lexicon.js');
const { PROCEDURES } = await imp('js/translation-engine.js');
const local23 = await imp('js/converters/local/storyboard_to_macro.js');

const analyze = (s) => new ca.CinematicAnalyzer().analyzeStory(s);
const shotsOf = (sb) => String(sb || '').split('\n').filter(l => /^镜头\d+/.test(l.trim()));
const macroOf = (s) => ta.storyboardToMacro(ta.storyToStoryboard(s));

// ── R1 英文专名 + 对话过肩 ───────────────────────────────────────
{
  const en = 'Vincent nods. Jules nods. Vincent says: "Hello." Jules answers: "Hi."';
  const reg = buildRoleRegistry(en);
  const map = ca._buildSpeakerMap(en, reg);
  ok(map.Vincent === 'A' && map.Jules === 'B',
    'R1a 英文专名（首字母大写、频次≥2）进入角色注册表并映射 A/B', JSON.stringify(map));

  const zh = '朱尔斯发现朱尔斯只发现朱尔。朱尔斯走了。';
  const zhReg = buildRoleRegistry(zh);
  const zhMap = ca._buildSpeakerMap(zh, zhReg);
  ok(zhMap['朱尔斯'] && !zhMap['朱尔'],
    'R1b 中文长名前缀不泄漏（朱尔斯存在时不注册朱尔）', JSON.stringify(Object.keys(zhMap)));

  const dlg = '昏暗的餐厅里，两个杀手面对面坐在餐桌旁。'
    + '文森特咬了一口汉堡，抬手比划着谈论欧洲旅行。'
    + '朱尔斯点点头，抬手打断他，说起昨晚做的梦。'
    + '文森特挑了挑眉，不以为然地耸耸肩。'
    + '朱尔斯压低声音，左右扫了两眼，凑近说起可怕的细节。'
    + '两人对视一眼，同时点头，起身离开。';
  const plan = analyze(dlg).cameraPlan || [];
  const ots = plan.filter(c => c.shotType === 'OVER_SHOULDER');
  ok(plan[0] && plan[0].shotType === 'WIDE' && ots.length >= 4,
    'R1c 双人对话首镜 WIDE 建立、过肩数 ≥4（过肩身份与交替未被英文名/新事件流误伤）',
    `${plan[0]?.shotType} / OTS=${ots.length} / total=${plan.length}`);
}

// ── R2 subject= 与 setup 过滤 ────────────────────────────────────
{
  const sb = ta.storyToStoryboard('英雄注视村民。');
  const mk = macroOf('英雄注视村民。');
  const aBlock = mk.split('[人物B]')[0] || '';
  ok(/subject=A/.test(sb) && /注视（A注视>B）/.test(sb),
    'R2a 动作句 subject= 取 primaryActor=A，desc 保留目标归属', sb.split('\n')[0]);
  ok(/look_at\s+target=B/.test(aBlock) && !/\bface\s+target=/.test(aBlock),
    'R2b setup 的 face 只作舞台预备不渲染成正文动作，look_at 仍带 target=B', aBlock);

  const sbB = ta.storyToStoryboard('村民点头。');
  const mkB = macroOf('村民点头。');
  const bBlock = mkB.split('[人物B]')[1]?.split('[镜头]')[0] || '';
  ok(/subject=B/.test(sbB) && /nod\b/.test(bBlock) && !/nod\b/.test(mkB.split('[人物B]')[0]),
    'R2c 单动作执行者为 B 时 subject=B，动作只落在 B 段', bBlock.trim().slice(0, 80));
}

// ── R3 80 键取景族 + 结构位场景信号 ──────────────────────────────
{
  ok(resolveActionFraming('flower_thrust')?.shot === 'MEDIUM'
    && resolveActionFraming('look_at')?.shot === 'MEDIUM_CLOSE_UP'
    && resolveActionFraming('no_such_action_xyz') === null
    && resolveActionFraming('talk') === null,
    'R3a 取景族派生：combat 未显式登记→MEDIUM；look_at→中近景；未知/talk 不接管动作层',
    JSON.stringify([resolveActionFraming('flower_thrust'), resolveActionFraming('look_at'), resolveActionFraming('no_such_action_xyz')]));

  const raise = analyze('他抬眼看向远方。');
  ok(raise.cameraPlan[0]?.shotType === 'MEDIUM_CLOSE_UP' && /look_at target=B/.test(macroOf('他抬眼看向远方。')),
    'R3b 「抬眼」事件流命中 look_at，画面中近景且宏带 target',
    `${raise.cameraPlan[0]?.shotType} / ${macroOf('他抬眼看向远方。').match(/look_at[^\n]*/)?.[0]}`);

  const silent = analyze('老师沉默良久。窗外天亮了。');
  const silentShots = silent.cameraPlan.map(c => c.shotType);
  ok(silentShots[0] !== 'WIDE' && silentShots[1] === 'WIDE',
    'R3c 人物沉默句不抢结构建立远景；后面的 ENV 写景句才 WIDE',
    silentShots.join('/'));

  const crowd = analyze('广场上人群涌动。叫卖声此起彼伏。孩子们追逐嬉戏。');
  ok(crowd.cameraPlan.every(c => c.shotType === 'WIDE'),
    'R3d 群像/环境句走场景结构位（三句全 WIDE，且「此起彼伏」不误命中 stand）',
    crowd.cameraPlan.map(c => c.shotType).join('/'));

  const noise = analyze('叫卖声此起彼伏。');
  ok(!(noise.choreography.phases || []).some(p => p.actionType === 'stand'),
    'R3e 单字边界：此起彼伏不产出 stand 动作', JSON.stringify((noise.choreography.phases || []).map(p => p.actionType)));
}

// ── R4 覆盖切片末片只注一组 F1–F4 ───────────────────────────────
{
  const sliceLine = (i, k, covers = '') => {
    const start = (i - 1) * 1.7;
    const end = i * 1.7;
    const shot = ['远景', '中景', '中近景'][i - 1] || '中景';
    const tail = covers ? ` （covers=${covers}）` : '';
    return `镜头${i} (${start.toFixed(1)}-${end.toFixed(1)}s)：${shot}·平视 | 距离${12 - i} | 英雄挥手（A挥手）（持续1.2秒，覆盖${i}/${k}） → 固定机位${tail}`;
  };
  const sb = ['场景：tavern', ...[1, 2, 3].map(i => sliceLine(i, 3, 'src-wave-1'))].join('\n');
  const r = local23.storyboard_to_macro(sb);
  const ci = r.coverageIdentity;
  ok(r.ok === true && ci?.groups?.length === 1
    && ci.groups[0].lanes.join(',') === '1,2,3,4'
    && ci.groups[0].primaryNodeIds.length === 3,
    'R4 三片顺序覆盖只在末片注入唯一一组 F1–F4 同刻副本（1 组 / lanes 1-4 / 3 条顺序主节点）',
    JSON.stringify({ groups: ci?.groups?.length, lanes: ci?.groups?.[0]?.lanes, primary: ci?.groups?.[0]?.primaryNodeIds }));
}

// ── R5 引擎合同：分析不喂生成 ────────────────────────────────────
{
  const steps = Object.values(PROCEDURES).flatMap(p => p.steps || []);
  const parse = steps.find(s => s.name === '分镜镜头解析');
  const synth = steps.find(s => s.name === '宏语言合成');
  ok(parse && parse.kind === 'analysis' && JSON.stringify(parse.consumes) === JSON.stringify(['input']),
    'R5a 分镜镜头解析=analysis 且只消费 input',
    JSON.stringify({ kind: parse?.kind, consumes: parse?.consumes }));
  ok(synth && synth.kind === 'generation' && JSON.stringify(synth.consumes) === JSON.stringify(['input']),
    'R5b 宏语言合成=generation 且不消费任何 analysis 产物',
    JSON.stringify({ kind: synth?.kind, consumes: synth?.consumes }));
}

// ── R6 单角单镜不补 B 默认动作 ───────────────────────────────────
{
  const mk = macroOf('英雄走进酒馆。');
  const bBlock = mk.split('[人物B]')[1]?.split('[镜头]')[0] || '';
  ok(!/\b(walk|face)\b/.test(bBlock),
    'R6a 单角单镜故事不补 B 默认 walk/face（B 段保持空动作）', bBlock.trim());
  const mk2 = macroOf('英雄走进酒馆，挥手打招呼，守卫点头回应。');
  const bBlock2 = mk2.split('[人物B]')[1]?.split('[镜头]')[0] || '';
  ok((bBlock2.match(/\bnod\b/g) || []).length === 2,
    'R6b 多镜显式 B 动作（守卫点头切 2 片）不被 suppressDefault 误清',
    (bBlock2.match(/\bnod\b/g) || []).length + ' 条 nod');
}

// ── R7 残句位移双来源 ────────────────────────────────────────────
{
  const m1 = analyze('他站起身，拔出长剑，冲向敌人。');
  const ps = m1.choreography.phases || [];
  const runPs = ps.filter(p => p.actionType === 'run');
  ok(ps.length === 3 && ps[1]?.insert === true && ps[1]?.contentShot === 'CLOSE_UP',
    'R7a 位移被事件流接走后，无位移残段「拔出长剑」合法成为 CLOSE_UP 插入',
    JSON.stringify(ps.map(p => ({ n: p.name, ins: !!p.insert, cs: p.contentShot }))));
  ok(runPs.length === 1 && m1.cameraPlan.some(c => c.shotType === 'MEDIUM_WIDE' && c.desc === '奔跑')
    && !m1.cameraPlan.some(c => c.shotType === 'CLOSE_UP' && c.desc === '奔跑')
    && !(ps[1]?.actions || []).some(a => a.type === 'run'),
    'R7b 位移事件单独成 1 张 MEDIUM_WIDE 镜，绝不特写也不重复注入残段');

  // 负向控制：位移词未被事件流接走、残段仍含位移 ⇒ 不标插入特写
  const residual = analyze('他站起身，扑向对手。');
  const ins = (residual.choreography.phases || []).filter(p => p.insert);
  ok(ins.length === 0 || ins.every(p => p.contentShot !== 'CLOSE_UP'),
    'R7c 负向控制：残段仍含未接走位移时不产生特写插入镜',
    JSON.stringify((residual.choreography.phases || []).map(p => ({ n: p.name, ins: !!p.insert, cs: p.contentShot }))));
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);