/**
 * macro-to-story-pipeline.js — 「宏 → 分镜 → 故事」跳级组合管线（第218轮）
 * ============================================================
 * 对应按钮 3→1（宏→故事，跳过分镜）。这是「跳级」路径。
 *
 * 存在理由：
 *   「宏→故事」不是新算法，而是**两条逆向管线的串联**：
 *       ① 宏 → 分镜   （runMacroToStoryboardPipeline：parse_macro → infer_narrative → …）
 *       ② 分镜 → 故事 （runStoryboardToStoryPipeline：parse_storyboard → gen_story → …）
 *   ⇒ 复用而非重造。本模块只负责**编排与中间产物透出**，不含任何新算法。
 *
 * ★ 中间产物：阶段① 的分镜文本经 `intermediate` 透出，供前端回填窗口2（分镜）。
 *
 * ★ 纯代码、零 IO：llmInvoke 由 server 注入（单测传 mock）。
 *
 * ★★ 第48轮·A12（3→1 api）· 机位身份跨段存活 + 双产物一致性核对
 * ============================================================
 * 逆问题：3→1 是「抽象」——宏的全部参数要压成叙述。抽象时最容易丢的是
 *   「这一镜是第几机位、拍的是哪张卡」；两段串联更糟：第一段丢的东西会被第二段
 *   原封不动继承，而「跑通了」在外观上与「完整保留」一模一样。
 *
 * 实测断点（不是推断，本文件第48轮自验脚本可复现；四步逐条打出来的）：
 *   ① parse_macro 拿到的 camera[] **有** lane（F1~F4）与 copyOf；
 *   ② build_ir（reverse-parse.js:blockDataToStoryboardIR 的 camExtras 白名单，
 *      该函数上方注释列了 over/anchor/group/subjects/to/… 共 16 项）**不含**
 *      lane / copyOf ⇒ IR 的 shots[] 里两字段整个消失（自验打印 IR 可复现）；
 *   ③ render_storyboard 逐 extras 写行 ⇒ 阶段①产物文本里 0 处 `lane=` / `copyOf=`；
 *   ④ 阶段② describeBlocks 只输出 `- 1s cut 景别=medium 持续=4s`，既无 lane 也无
 *      group/over ⇒ 第二段 LLM 看到 4 条同刻 cut，**没有任何信息**说明这是同一次
 *      拍摄的 4 个机位，天然会写成「几个人各做了一次」。
 *   ⇒ 机位号断在 ②（IR extras 白名单），不是断在「交接方式」：交接本来就只传文本
 *     （`intermediate = sb.storyboardText`），IR 在 `sb.ir` 里虽返回但本编排原先丢弃；
 *     就算把 `sb.ir` 传下去也没用——lane/copyOf 在 IR 里已经没了。
 *
 * 本文件能做的（只改这一个文件，①②两段一字不动）：
 *   · 阶段①之前从**宏原文**读一次机位身份（lane / group 窗口 / copyOf），作 sidecar；
 *   · 经第二段**已有**的 `systemBackground` 入参，把「这几个机位是同一次拍摄」带进
 *     prompt（不改第二段签名，也不往分镜文本加槽——13 契约无来源槽，A11 已举证：
 *     行尾自加 copyOf= 会被 parseShotLine 末槽当运镜词吞掉）；
 *   · 阶段①产物 ↔ sidecar 做**按窗口起点配对**的一致性核对（不比镜头号，见下），
 *     不一致就进 ⚠ trace，禁止「对不上就跳过」；
 *   · 显式缺口记录 `shotIdentityGaps`：保住 lane、保不住 copyOf ——
 *     跑通 ≠ 四镜头组完整保留。
 *
 * 为什么核对按「窗口起点 + 同刻」配对，而不比编号：
 *   api 侧根本没有编号可比——阶段①产物是五区块结构化文本，[镜头] 行只有
 *   `1: cut shot=medium …`，没有 `镜头N` / `Fk` 之类身份（那是 local 侧
 *   translation-agent 组合镜展开段 `镜头1/F1 (1.0-4.0s)：…` 的方言，且 local 的
 *   `_buildShotLabels` 与引擎各编一套号，A11 已实测有假不一致）。
 *   本路径两边唯一共同的定位量是**时刻**：分镜行写 `time.toFixed(1)` 级窗口，
 *   宏里原时刻的误差上界是 0.05 ⇒ 窗口起点是可靠判准（与 A11 / _storyboard-source-annotate.mjs
 *   的 TIME_EPS 同值同理由）。同组各机位起播时刻可能不同，故再按「每个机位的起播时刻」
 *   分桶逐点比，避免把窗口内**无关的普通镜头**误算成多余机位。
 *
 * ★ 零漂移（红线，第91轮收窄）：无 group/converge 组、且无 lane>0 副本轨的宏 ——
 *   不注入背景、不加返回键（shotIdentity 三键与 storyToneConflicts 都只在真有内容时挂）。
 *   第91轮起阶段②后新增的叙事-动作一致性核对对所有宏都记一条 trace（含通过态）：
 *   story 正文不受它影响（只读不写），A12 原文「不记 trace」收窄为「不加返回键」。
 */

import { runMacroToStoryboardPipeline, storyToneConflict } from './macro-to-storyboard-pipeline.js?v=202612292140';
import { runStoryboardToStoryPipeline } from './storyboard-to-story-pipeline.js?v=202612292140';
import { parseBlocks, blockDataToFacts } from './reverse-parse.js?v=202612292140';

/**
 * 行内时间容差。分镜行窗口由 `time.toFixed(1)` 写出（1 位小数），
 * 对回宏里的原时刻最大误差 0.05 ⇒ 容差 0.05 + 浮点余量，不放宽到「同段就算对上」。
 * 与 `_storyboard-source-annotate.mjs` 的 TIME_EPS、A11 的同名常量同值同理由。
 */
const TIME_EPS = 0.05 + 1e-9;

/** 时刻格式化成 1 位小数（与分镜行窗口同精度，便于两窗口对照）。 */
const t1 = n => (Math.round(Number(n) * 10) / 10).toFixed(1);

/** 组主节点判据（与 A11/translation-agent 组合镜展开段的 type 判据一致）。 */
const isHostCam = cm => !!cm && (cm.type === 'group' || cm.type === 'converge');

/** 副本轨判据（与 A11/translation-agent 同：cut/shot 且 lane>0）。 */
const isLaneCopyCam = cm => !!cm && (cm.type === 'cut' || cm.type === 'shot') && Number(cm.lane) > 0;

/**
 * 卡片的一句话称呼：复用事实层（blockDataToFacts）已解析好的角色名/动词/宾语，
 * 不在这里重造命名规则；介词分流与 A11 `_cardPhrase`、reverse-parse `_actionPhrase` 同口径，
 * 这样 prompt 里说的「拍的是什么」与故事正文对同一张卡的说法一致。
 */
function cardLabelOf(it) {
  const who = it.actorName || '';
  const verb = it.verb || it.actionType || '';
  if (it.actionType === 'face') return it.targetName ? `${who}转向${it.targetName}` : `${who}转过身来`;
  if (it.movement && it.targetName) return `${who}${verb}至${it.targetName}`;
  if (it.targetName) return `${who}对着${it.targetName}${verb}`;
  return `${who}${verb}`;
}

/**
 * 从宏原文读出「机位身份」sidecar。
 *
 * 分桶规则**逐条对齐引擎**（translation-agent.js 组合镜展开段，禁改文件，故此处复述口径；
 * 与 A11 `buildGrainPlan` 同规则、同容差，自验脚本用同一份宏对两者做等价断言，防口径漂移）：
 *   · 组主节点 = type∈{group,converge}，只记窗口 [time, time+dur]，不单独成镜；
 *   · 副本 = (cut|shot) && lane>0；
 *   · 副本归到「宏顺序上第一个满足 `lane.time >= 组.time` 且（组无时长 或 `lane.time <= 组.time+组时长`）」的组；
 *     一个都配不上 ⇒ 自成一组（引擎同样给孤儿副本一个独立镜头号）。
 *
 * 本函数只**读**，不改任何东西；返回 null = 没有副本轨 ⇒ 调用方走改前路径（零漂移）。
 *
 * @param {string} macro 宏文本（或同构的分镜文本）
 * @returns {null|{groups:Array<object>, laneCount:number, cardCount:number, groupCount:number}}
 */
export function readShotIdentity(macro) {
  const pr = parseBlocks(macro);
  if (!pr.ok) return null;
  const bd = pr.blockData;
  const cams = Array.isArray(bd.camera) ? bd.camera : [];

  const hosts = [];
  const lanes = [];
  for (const cm of cams) {
    if (!cm || typeof cm.time !== 'number' || !cm.type) continue;
    if (isHostCam(cm)) {
      hosts.push({
        at: cm.time,
        end: typeof cm.duration === 'number' && cm.duration > 0 ? cm.time + cm.duration : null,
        group: cm.group || null,
      });
      continue;
    }
    if (isLaneCopyCam(cm)) {
      lanes.push({
        at: cm.time,
        lane: Number(cm.lane),
        copyOf: cm.copyOf != null && cm.copyOf !== '' ? String(cm.copyOf) : null,
        duration: typeof cm.duration === 'number' && cm.duration > 0 ? cm.duration : null,
        subject: cm.subject != null && cm.subject !== '' ? String(cm.subject)
          : (cm.target != null && cm.target !== '' ? String(cm.target) : null),
        over: cm.over != null && cm.over !== '' ? String(cm.over) : null,
        shotType: cm.shotType || null,
      });
    }
  }
  if (!lanes.length) return null;

  // 卡片称呼：nodeId → 「英雄挥手」这类说法（事实层单一来源，不另建表）
  const facts = blockDataToFacts(bd);
  const labelOf = new Map();
  for (const it of (Array.isArray(facts.timeline) ? facts.timeline : [])) {
    if (!it || it.kind !== 'action' || !it.nodeId) continue;
    labelOf.set(String(it.nodeId), cardLabelOf(it));
  }

  // 分桶（宏顺序取第一个命中的组，与引擎一致；孤儿副本自成一组）
  const buckets = [];
  const orphan = { host: null, lanes: [] };
  for (const ln of lanes) {
    let hit = null;
    for (const h of hosts) {
      if (ln.at >= h.at && (h.end == null || ln.at <= h.end)) { hit = h; break; }
    }
    if (!hit) { orphan.lanes.push(ln); continue; }
    let b = buckets.find(x => x.host === hit);
    if (!b) { b = { host: hit, lanes: [] }; buckets.push(b); }
    b.lanes.push(ln);
  }
  if (orphan.lanes.length) buckets.push(orphan);

  const groups = buckets.map(b => {
    const sorted = b.lanes.slice().sort((x, y) => (x.lane - y.lane) || (x.at - y.at));
    const windowStart = b.host ? b.host.at : Math.min(...sorted.map(l => l.at));
    const laneStart = Math.min(...sorted.map(l => l.at));
    const end = b.host && b.host.end != null
      ? b.host.end
      : Math.max(...sorted.map(l => l.at + (l.duration == null ? 0 : l.duration)));

    const cards = [];
    const byCard = new Map();
    const issues = [];
    const laneRows = [];
    for (const l of sorted) {
      const row = {
        lane: l.lane,
        tag: `F${l.lane}`,                 // 轨位号由 lane 直接映射（不是写死 F1~F4 的名字）
        at: l.at,
        copyOf: l.copyOf,
        shotType: l.shotType,
        subject: l.subject,
        over: l.over,
        cardLabel: null,
      };
      if (!l.copyOf) {
        issues.push({ lane: l.lane, tag: row.tag, reason: 'noCopyOf' });
      } else {
        const label = labelOf.get(l.copyOf) || null;
        row.cardLabel = label;
        if (!label) {
          // 悬空引用：如实记，不猜是哪张卡
          issues.push({ lane: l.lane, tag: row.tag, reason: 'dangling', copyOf: l.copyOf });
        } else {
          if (!byCard.has(l.copyOf)) {
            const card = { card: l.copyOf, label, lanes: [] };
            byCard.set(l.copyOf, card);
            cards.push(card);
          }
          byCard.get(l.copyOf).lanes.push(l.lane);
        }
      }
      laneRows.push(row);
    }

    return {
      windowStart,
      laneStart,
      end,
      // sameShoot：有组主节点覆盖 ⇒ 这几条轨是同一次拍摄的多个机位；
      // 孤儿副本没有组 ⇒ 引擎也给它独立镜头号，不许在这里谎称「同一次拍摄」。
      sameShoot: !!b.host,
      group: b.host ? b.host.group : null,
      lanes: laneRows,
      cards,
      issues,
    };
  });

  // 排序纯数值 + 字典序比较（不用 localeCompare：转换器必须同输入同输出）
  groups.sort((x, y) => {
    if (x.laneStart !== y.laneStart) return x.laneStart - y.laneStart;
    const gx = String(x.group || '');
    const gy = String(y.group || '');
    if (gx === gy) return 0;
    return gx < gy ? -1 : 1;
  });

  return {
    groups,
    laneCount: lanes.length,
    cardCount: groups.reduce((n, g) => n + g.cards.length, 0),
    groupCount: groups.length,
  };
}

/**
 * 机位身份 → 第二段 prompt 的结构事实段。
 *
 * 走 `systemBackground` 通道的理由（不是偷懒）：第二段入参只有
 * `{storyboard, llmInvoke, maxRepairRounds, systemBackground}`，没有 IR/结构槽；
 * 往分镜文本加槽违 13 契约（A11 已举证行尾 copyOf= 会被末槽吞掉）。
 * ⇒ 唯一不越界又能进 prompt 的口子就是 background，且只在**真有副本轨**时拼上（零漂移）。
 *
 * 纪律：不出现任何帧位（三帧是同一张卡的 3 个取样点，不是 3 个单元）；
 *       不写死机位数与角色 id（全部从 groups/lanes 现算）。
 *
 * @param {{groups:Array<object>}} plan readShotIdentity 的返回
 * @returns {string} 空串 = 没有多机位组（调用方原样透传 background）
 */
export function buildLaneGroupBrief(plan) {
  const groups = plan && Array.isArray(plan.groups) ? plan.groups : [];
  if (!groups.length) return '';

  const L = [];
  L.push('【多机位组 · 结构事实（理解用；下面这些标记不要写进故事正文）】');
  // 这两句放在组外，措辞必须对「有组主」和「孤儿副本」两种组都成立：
  // 「同一次拍摄」这个断言只在组内有组主时才敢下（见每组的 sameShoot 分支）。
  L.push('机位号只用来区分角度，既不是人物，也不是动作发生的次数。');
  L.push('标了「同一次拍摄」的组：组内那几条镜头行是同一次拍摄的多个机位，不是多次独立发生的事件。');
  for (const g of groups) {
    const tags = g.lanes.map(l => l.tag).join('、');
    // 窗口取**组窗口**（windowStart），与核对 diff 里说的是同一个窗口；
    // 组内各机位可以晚于组主起播，用 laneStart 会让「窗口」这两个字前后对不上。
    if (g.sameShoot) {
      L.push(`· ${t1(g.windowStart)}-${t1(g.end)} 秒：同一次拍摄，共 ${g.lanes.length} 个机位（${tags}）`
        + `${g.group ? `，组主体 ${g.group}` : ''}。`);
    } else {
      L.push(`· ${t1(g.windowStart)}-${t1(g.end)} 秒：${tags} 是独立副本机位（不属于任何组合窗口），单独成镜。`);
    }
    for (const l of g.lanes) {
      L.push(`  - ${l.tag} 这一镜拍的是：${l.cardLabel ? `「${l.cardLabel}」` : '（来源缺失：没有指向任何一张动作卡）'}`);
    }
    if (g.sameShoot) {
      L.push('  写法：这一段仍是同一时刻的一件事，只是同时从几个角度拍下；'
        + '禁止写成「先发生一次、又发生一次」这种多次事件，也不要出现 F1、机位、景别这类标记。');
    }
  }
  return L.join('\n');
}

/**
 * 从中间分镜文本读出镜头行（确定性，经 parseBlocks 走正式解析器，不自己写正则）。
 * @param {string} storyboardText
 * @returns {null|Array<object>} null = 解析失败（调用方必须如实报，不许当成「没有镜头」）
 */
function readBoardCameras(storyboardText) {
  const pr = parseBlocks(storyboardText);
  if (!pr.ok) return null;
  return (Array.isArray(pr.blockData.camera) ? pr.blockData.camera : [])
    .filter(cm => cm && typeof cm === 'object' && typeof cm.time === 'number')
    // 分镜行没有 lane / copyOf 槽位（13 契约）⇒ 这里显式不读这两键：
    //   若哪天文本真带了，也不该被当成「有得比」，那属于契约变更，需另开一轮。
    .map(cm => ({
      at: cm.time,
      type: cm.type || null,
      shotType: cm.shotType || null,
      subject: cm.subject != null && cm.subject !== '' ? String(cm.subject)
        : (cm.target != null && cm.target !== '' ? String(cm.target) : null),
      over: cm.over != null && cm.over !== '' ? String(cm.over) : null,
    }));
}

/** 机位行的可比签名：这一镜拍谁 + 过肩谁 + 什么景别（lane 无槽位，不进签名）。 */
function sigOf(row) {
  return `${row.shotType || '-'}|${row.subject || '-'}|${row.over || '-'}`;
}

/** 签名 → 人话（diff 里给读者看）。 */
function sigText(sig) {
  const [shot, subject, over] = String(sig).split('|');
  const bits = [];
  if (shot !== '-') bits.push(shot);
  bits.push(subject === '-' ? '未标主体' : `拍${subject}`);
  if (over !== '-') bits.push(`过肩${over}`);
  return bits.join('·');
}

/** 多重集差（按出现次数比，不按集合比：同签名的两条机位是两条，不是一条）。 */
function multisetDiff(storySigs, boardSigs) {
  const cnt = new Map();
  for (const x of storySigs) cnt.set(x, (cnt.get(x) || 0) + 1);
  for (const y of boardSigs) cnt.set(y, (cnt.get(y) || 0) - 1);
  const missing = [];
  const extra = [];
  for (const [k, v] of cnt) {
    if (v > 0) for (let i = 0; i < v; i++) missing.push(k);
    if (v < 0) for (let i = 0; i < -v; i++) extra.push(k);
  }
  missing.sort();
  extra.sort();
  return { missing, extra };
}

/**
 * 双产物一致性核对：宏侧机位身份（sidecar）↔ 阶段①分镜文本。
 *
 * 比对口径（只比**可比**的，缺的那一维写进 boardCannotExpress 而不是假装比过）：
 *   · 配对键 = 每个机位自己的**起播时刻**（容差 TIME_EPS），不比镜头号/组号；
 *     理由见文件头：api 侧两边都没有共同的编号体系，唯一共同定位量是时刻，
 *     且 0.05 是 `toFixed(1)` 的误差上界 ⇒ 窗口起点是可靠判准。
 *   · 每个时刻比两件事：① 行数（宏侧几条轨 ↔ 分镜侧几条 cut/shot 行）；
 *     ② 签名多重集（景别/主体/过肩）。
 *   · 组主行（type=group|converge）在分镜里必须还在，丢了也报。
 *   · lane 与行的对应、copyOf 归属：分镜侧无槽位 ⇒ 不参与比对，写进 boardCannotExpress。
 *
 * 不做兜底：配对不上就是 diff，不「忽略这一组」、不「取最近的一条凑上」、不 try/catch 吞。
 *
 * @param {object} plan readShotIdentity 的返回
 * @param {string} storyboardText 阶段①产物
 * @returns {{consistent:boolean, diff:string[], boardCannotExpress:string[],
 *            storyLanes:Array<object>, boardRows:Array<object>}}
 */
export function checkShotIdentity(plan, storyboardText) {
  const groups = plan && Array.isArray(plan.groups) ? plan.groups : [];
  const board = readBoardCameras(storyboardText);
  const diff = [];

  if (!board) {
    return {
      consistent: false,
      diff: ['阶段①分镜文本无法解析（parseBlocks 失败）⇒ 机位核对做不了，不能当作「一致」'],
      boardCannotExpress: [],
      storyLanes: [],
      boardRows: [],
    };
  }

  for (const g of groups) {
    const where = `${t1(g.windowStart)}-${t1(g.end)} 秒这一组`;
    // ① 组主行还在不在
    if (g.sameShoot) {
      const host = board.find(r => isHostCam(r) && Math.abs(r.at - g.windowStart) <= TIME_EPS);
      if (!host) {
        diff.push(`${where}：宏侧有组主行（${g.group ? `group=${g.group}` : 'group/converge'}），`
          + '阶段①分镜里找不到这条组主行');
      }
    }
    // ② 逐起播时刻比行数 + 签名
    const times = [...new Set(g.lanes.map(l => Math.round(l.at * 10) / 10))].sort((x, y) => x - y);
    for (const t of times) {
      const storyLanes = g.lanes.filter(l => Math.abs(l.at - t) <= TIME_EPS);
      const boardRows = board.filter(r => (r.type === 'cut' || r.type === 'shot')
        && Math.abs(r.at - t) <= TIME_EPS);
      const tags = storyLanes.map(l => l.tag).join('、');
      if (boardRows.length !== storyLanes.length) {
        const { missing, extra } = multisetDiff(storyLanes.map(sigOf), boardRows.map(sigOf));
        let why = '';
        if (missing.length) why += `，少 ${missing.length} 条（${missing.map(sigText).join('；')}）`;
        if (extra.length) why += `，多 ${extra.length} 条（${extra.map(sigText).join('；')}）`;
        diff.push(`${t1(t)} 秒：宏侧 ${storyLanes.length} 条机位轨（${tags}），`
          + `阶段①分镜同刻只有 ${boardRows.length} 条 cut/shot 行${why}`);
        continue;
      }
      const { missing, extra } = multisetDiff(storyLanes.map(sigOf), boardRows.map(sigOf));
      if (missing.length || extra.length) {
        const bits = [];
        if (missing.length) bits.push(`分镜侧少了「${missing.map(sigText).join('；')}」`);
        if (extra.length) bits.push(`分镜侧多了「${extra.map(sigText).join('；')}」`);
        diff.push(`${t1(t)} 秒（${tags}）：行数对上但拍的不是同一批 —— ${bits.join('；')}`);
      }
    }
  }

  return {
    consistent: diff.length === 0,
    diff,
    // 分镜行契约没有 lane / copyOf 槽位 ⇒ 这两维分镜侧说不了。写在这里，
    // 免得「核对通过」被误读成「分镜也确认了轨号与卡片归属」。
    boardCannotExpress: [
      'lane（行 ↔ 轨号 F1..Fn 的对应）：阶段①渲染行没有 lane 槽位 ⇒ 只能比同刻行数与「景别/拍谁/过肩谁」，'
        + '比不出「哪一行是 F3」——轨号与行的绑定点只在宏侧 sidecar 存在',
      'copyOf（动作卡来源）：13 契约无来源槽，阶段① IR extras 与渲染行都不表达 ⇒ '
        + '卡片归属只有宏侧 sidecar 一方说了算，分镜侧无法复核',
    ],
    storyLanes: groups.flatMap(g => g.lanes.map(l => ({
      at: l.at, tag: l.tag, copyOf: l.copyOf, shotType: l.shotType,
      subject: l.subject, over: l.over, cardLabel: l.cardLabel,
    }))),
    boardRows: board.filter(r => r.type === 'cut' || r.type === 'shot')
      .map(r => ({ at: r.at, shotType: r.shotType, subject: r.subject, over: r.over })),
  };
}

/**
 * 显式缺口记录（第48轮·A12 交付物，requirement「不许让跑通被误读成完整保留」）。
 *
 * 字段是给人读的句子 + 给机器读的计数，不写「大概」「可能」：
 *   preserved —— 本路径**真的**带过去了什么，以及经哪条通道带过去的；
 *   lost      —— 本路径**确定**带不过去什么，为什么带不过去（指到契约/代码位置）；
 *   counts    —— 在阶段①产物文本里实测到的 `lane=` / `copyOf=` 出现次数（不是估计）。
 *
 * @param {object} plan readShotIdentity 的返回
 * @param {string} storyboardText 阶段①产物文本
 */
export function buildShotIdentityGaps(plan, storyboardText) {
  const laneHits = (String(storyboardText || '').match(/(^|[\s:：])lane\s*=/g) || []).length;
  const copyHits = (String(storyboardText || '').match(/(^|[\s:：])copyOf\s*=/g) || []).length;
  return {
    preserved: [
      `机位号 F1..F${plan.laneCount ? Math.max(...plan.groups.flatMap(g => g.lanes.map(l => l.lane))) : 0}（lane）：`
        + '由本编排层在阶段①之前从**宏原文**读出，经第二段的 systemBackground 带进生成 prompt——'
        + `阶段①产物文本本身 ${laneHits} 处 lane=，渲染层没有这个槽位`,
      '同一次拍摄的分组与拍摄窗口（group/converge 组主 + 窗口起点配对）',
      '每个机位的拍摄主体/过肩（subject/over），组内共拍几张动作卡（copyOf → 卡片称呼）',
    ],
    lost: [
      'copyOf（动作卡来源）：13 分镜格式契约没有来源槽，阶段① IR extras 白名单不含 copyOf，'
        + `渲染行也不表达（实测阶段①产物文本 ${copyHits} 处 copyOf=）⇒ `
        + '「F几拍的是哪张卡」只能由宏侧 sidecar 单方面给出，分镜侧无法复核',
      'lane 与分镜行的**逐行绑定**：阶段①把 lane 丢了，同一组内若两行签名完全相同，'
        + '第二段只能知道「有几条轨、共几张卡」，不能把某一行认成 F3',
    ],
    counts: {
      groups: plan.groupCount,
      lanes: plan.laneCount,
      cards: plan.cardCount,
      lanesInBoardText: laneHits,
      copyOfInBoardText: copyHits,
    },
    note: '本路径**不是**「四镜头组完整保留」：机位身份靠宏原文 sidecar 跨段存活，'
      + '动作卡来源（copyOf）两段都不表达。核对通过只说明「行数/景别/主体/过肩」两份产物一致，'
      + '不说明卡片归属被分镜确认过。',
  };
}

/**
 * @param {object} opts
 * @param {string} opts.macro 宏语言文本
 * @param {(system:string,user:string)=>Promise<string>} opts.llmInvoke
 * @param {number} [opts.maxStoryboardRepairRounds=2]
 * @param {number} [opts.maxStoryRepairRounds=2]
 * @returns {Promise<{ok:boolean, story:string, intermediate:string,
 *   errors:string[], trace:Array<{name:string,summary:string}>, llmError:string|null}>}
 *   ★ 第48轮·A12：**仅当宏里有副本轨（lane>0 的 cut/shot）时**追加三个字段
 *   （无副本轨的宏返回对象键集与改前完全一致）：
 *   - shotIdentity           机位身份 sidecar（组/机位/卡片/缺口）
 *   - shotIdentityConsistency 双产物核对结果（consistent / diff / boardCannotExpress）
 *   - shotIdentityGaps       显式缺口记录（保住什么、丢什么、实测计数）
 */
export async function runMacroToStoryPipeline(opts) {
  const {
    macro, llmInvoke,
    maxStoryboardRepairRounds = 2, maxStoryRepairRounds = 2,
    // ★ 第243轮：两段背景透传（本编排不自有 prompt，复用①②，背景分别注入）
    storyboardBackground = '', storyBackground = '',
  } = opts;
  const trace = [];
  const push = (name, summary) => trace.push({ name, summary });

  // ── 阶段⓪：机位身份 sidecar（只读宏原文；无副本轨 ⇒ null ⇒ 后面全程走改前路径）──
  const identity = readShotIdentity(macro);

  // ── 阶段①：宏 → 分镜 ────────────────────────────────────────────
  const sb = await runMacroToStoryboardPipeline({
    macro, llmInvoke, maxRepairRounds: maxStoryboardRepairRounds,
    systemBackground: storyboardBackground,
  });
  for (const t of sb.trace) push('① 宏→分镜 · ' + t.name, t.summary);
  const intermediate = sb.storyboardText || '';
  if (!sb.ok) {
    // ★ 第90轮：toneErrors（3→2 管线新增的叙事-动作一致性冲突）并入 3→1 的错误聚合
    // ★ 第91轮·10-U2：failedStage 分段标识——server 的 degradedReason 据此区分断在哪一段
    const errors = [...(sb.conformanceErrors || []), ...(sb.continuityErrors || []), ...(sb.toneErrors || [])];
    push('① 结论', `⚠ 阶段①未通过（${errors[0] || '未知'}）`);
    return {
      ok: false, story: '', intermediate, errors, trace, llmError: sb.llmError || null,
      failedStage: '①宏→分镜',
      ...(identity
        ? { shotIdentity: identity, shotIdentityGaps: buildShotIdentityGaps(identity, intermediate) }
        : {}),
    };
  }
  push('① 结论', `分镜已生成（${intermediate.length} 字），透出为中间产物`);

  // ── 阶段①与②之间：核对 + 生成 prompt 用的结构事实 ────────────────
  let consistency = null;
  let laneBrief = '';
  if (identity) {
    consistency = checkShotIdentity(identity, intermediate);
    laneBrief = buildLaneGroupBrief(identity);
    const missN = identity.groups.reduce((n, g) => n + g.issues.length, 0);
    push('机位身份',
      `${identity.groupCount} 组 / ${identity.laneCount} 条机位轨 / ${identity.cardCount} 张卡`
        + (missN ? `｜⚠ ${missN} 条轨没有卡片归属（来源缺失）` : '')
        + '｜机位号来自宏原文（阶段①产物文本无 lane 槽位）');
    push('双产物一致性核对',
      consistency.consistent
        ? `一致（${identity.laneCount} 条轨 ↔ 分镜同刻 ${consistency.boardRows.length} 行；按窗口起点配对，不比镜头号）`
        : `⚠ ${consistency.diff.length} 处不一致：${consistency.diff.join('；')}`);
  }

  // ── 阶段②：分镜 → 故事 ──────────────────────────────────────────
  // ★ 多机位结构事实只能走 background 通道（第二段无结构入参，分镜文本无来源槽）。
  //   无副本轨时 laneBrief 为空串 ⇒ systemBackground 与原值逐字节相同（零漂移）。
  const storyBackgroundInjected = laneBrief
    ? [storyBackground, laneBrief].filter(Boolean).join('\n\n')
    : storyBackground;
  const st = await runStoryboardToStoryPipeline({
    storyboard: intermediate, llmInvoke, maxRepairRounds: maxStoryRepairRounds,
    systemBackground: storyBackgroundInjected,
  });
  for (const t of st.trace) push('② 分镜→故事 · ' + t.name, t.summary);
  const story = st.story || '';
  const extra = identity
    ? {
      shotIdentity: identity,
      shotIdentityGaps: buildShotIdentityGaps(identity, intermediate),
      shotIdentityConsistency: consistency,
    }
    : {};
  if (!st.ok) {
    push('② 结论', `⚠ 阶段②未通过（${(st.errors || [])[0] || '未知'}）`);
    return { ok: false, story, intermediate, errors: st.errors || [], trace, llmError: st.llmError || null, failedStage: '②分镜→故事', ...extra };
  }
  push('② 结论', `故事已生成（${story.length} 字）`);

  // ★ 第91轮·10-U1：阶段②正文 × 宏战斗动作的叙事-动作一致性核对。
  //   阶段① tone_check（第90轮）只守 IR 叙事层；阶段② 的 verifyStory 只查技术碎片/长度，
  //   战斗宏的正文出现宁静词没人拦（10 §6 K2 实证）。核对**不拦截**（与 09 A11
  //   「不一致不拦截但必须进 ⚠」同设计）：⚠ 进 trace 与返回字段 storyToneConflicts，
  //   禁止「对不上就跳过」。检查对所有宏都记一条 trace（含通过态）——A12 的
  //   「无副本宏零漂移」红线自第91轮起收窄为「不注入背景、不加返回键」：tone 核对
  //   是独立于机位身份的功能，story 正文不受它影响（只读不写）。
  const storyToneConflicts = storyToneConflict(macro, story);
  push('叙事-动作一致性核对（②正文）',
    storyToneConflicts.length === 0 ? '通过' : `⚠ ${storyToneConflicts[0]}`);

  return {
    ok: true, story, intermediate, errors: [], trace, llmError: null,
    ...(storyToneConflicts.length ? { storyToneConflicts } : {}),
    ...extra,
  };
}
