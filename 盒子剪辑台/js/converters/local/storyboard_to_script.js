/**
 * local/storyboard_to_script.js — 分镜→剧本项（S3，17 §4.5 第二段）
 * ============================================================
 * 键名 storyboard_to_script（registry 第 7 条键）。旧键 storyboard_to_story 并存不删（17 §8）。
 *
 * 职责：把分镜文本组装成 §4.3 框选页的「剧本项」——以镜头为单元，每单元含
 * 场景 / 机位 / 人物 / 台词 四类行；动作行带 §4.4 帧位标注（▲●■ + seq）。
 *
 * 数据来源（17 §4.3 明文「两段现成代码的产物拼接」）：
 *   第一段 · 镜头切分 = storyboardTextToIR 的 shot 块（no/start/end/shotType/view/angleStr/distanceStr/desc/trajectory）
 *   第二段 · 单元内事实 = blockDataToFacts 的 timeline/camera，按 at 落进 [start, end] 分桶
 *   字幕 = IR 的 subtitle 块（显式时间）+ 字幕组（无时间行，经 parseSubtitleLine 推导时间后分桶）
 *
 * 帧位标注（§4.4，U-08 裁决取符号形 ▲●■）：
 *   符号三个：首帧 ▲ / 中段 ● / 尾帧 ■；序号取截图文件名的 seq（14 §4.2，三位）。
 *   seq 由 setShotSeqMap 注入（真源 = /api/shot-index 的 sidecar.seq）。无截图时只写符号不写序号。
 *
 * 纯函数、零 LLM、零 IO（seqMap 由调用方注入），可单测。
 */
import { storyboardTextToIR } from '../storyboard-text-ir.js?v=202612292140';
import { parseBlocks, blockDataToFacts } from '../reverse-parse.js?v=202612292140';
import { parseSubtitleLine } from '../../translation-agent.js?v=202612292140';
import { KINDS, SYMBOLS, scopedFor, marksString } from '../../../lib/frame-line.mjs?v=202612292140';

/** seq 注入表。形状：{ [角色位]: { [动作名]: { [kind]: 序号 } } }（lib/frame-line.mjs 的 buildSeqMap 产物）。
 *  角色位缺省为空串。真源 = shot-index 的 sidecar。 */
let _seqMap = null;
export function setShotSeqMap(map) { _seqMap = map || null; }
/** ★ 第26轮：读回 seq 注入表（api 线 fetch 端点时随 body 上送，服务端组装器用同一张表）。 */
export function getShotSeqMap() { return _seqMap; }

/** §4.4 帧位标注（第 30 轮修订）。
 *
 *  规则（17 §4.4）：
 *   1. 每个 kind 的序号取该 kind 同名截图的全部序号，升序连写。
 *   2. 三个 kind 的序号互不约束。
 *   3. 未截图的 kind 只写符号，不写序号。
 *
 *  第 30 轮改两处。第一，kind 层从单值改数组：同一帧位重截多次时，
 *  每个序号都要写出来，否则先前那张的标注消失（R4）。第二，废除 '???' 的遗留：
 *  一个符号同时表示多种状态，违反一词一义。空的原因由 sidecar 的 autoReverse 记（14 §4.3）。
 *
 *  命中两级：精确键 → 子串键。子串键按键长降序取最长命中。
 *  短键会吃掉长名（'走' 命中 '走向'），长度优先消除这个歧义。
 *
 *  约定：map === undefined 时回退模块级 _seqMap（浏览器路径）；map === null 表示显式空表。
 */
export function marksFor(map, ...names) {
  const seqMap = map !== undefined ? map : _seqMap;
  const keys = names.filter(Boolean).map((s) => String(s).trim()).filter(Boolean);

  const emit = (hit) => KINDS.map((kind) => marksString(kind, hit && hit[kind])).join(' ');

  if (seqMap && Object.keys(seqMap).length) {
    // 一级：精确命中。大小写不敏感，但要求整键相等。
    for (const k of keys) {
      if (seqMap[k]) return emit(seqMap[k]);
    }
    const lower = Object.create(null);
    for (const sk of Object.keys(seqMap)) lower[sk.toLowerCase()] = seqMap[sk];
    for (const k of keys) {
      const hit = lower[k.toLowerCase()];
      if (hit) return emit(hit);
    }
    // 二级：子串命中。方向限定为「seqMap 的键被名字包含」。
    // 用于 desc 回退句（动作名嵌在句中，如「人物A行走（持续2.0秒）」）。
    const cands = Object.keys(seqMap)
      .filter((sk) => sk && keys.some((n) => n.includes(sk)))
      .sort((a, b) => b.length - a.length);
    if (cands.length) return emit(seqMap[cands[0]]);
  }
  return KINDS.map((k) => SYMBOLS[k]).join(' ');
}

const fmtT = (v) => (Number.isFinite(Number(v)) ? Number(v).toFixed(1) : '0.0');

/**
 * §4.3 确定性渲染器（共享核心）：shots + facts + 字幕 → 剧本项文本。
 * @param {{ir:object, facts:object|null, src:string, seqMap?:object|null, rows?:object}} p
 *   seqMap：undefined → 用模块级 _seqMap（浏览器路径）；null/对象 → 显式（服务端并发路径）
 *   rows：可选的输出对象。传了就往里写「nodeId → 人物行文本」的对照。
 *         剧本文本是给人读的，机器标识不进文本，走这个旁路（第 30 轮 N-32）。
 * @returns {string} 剧本项文本
 */
export function buildScriptText({ ir, facts, src, factsText, seqMap, rows }) {
  const map = seqMap !== undefined ? seqMap : _seqMap;
  const rowMap = rows && typeof rows === 'object' ? rows : null;
  const blocks = (ir && ir.blocks) || [];
  const shots = blocks.filter((b) => b.kind === 'shot');
  const lines = [];

  // 场景：IR 的 [场景] 段头（值形如 "castle | 夜晚"）→ label · time；facts.scene 兜底
  let sceneLabel = '', sceneTime = '', sceneAtmos = '';
  const secScene = blocks.find((b) => b.kind === 'section' && b.name === '场景');
  if (secScene && secScene.value) {
    const parts = secScene.value.split('|').map((s) => s.trim()).filter(Boolean);
    sceneLabel = parts[0] || '';
    sceneTime = parts[1] || '';
    sceneAtmos = parts[2] || '';
  }
  if (!sceneLabel && facts && facts.scene) {
    sceneLabel = facts.scene.label || '';
    sceneTime = facts.scene.time || '';
    sceneAtmos = facts.scene.atmosphere || '';
  }

  // 字幕：显式时间的 IR subtitle 块 + 字幕组（无时间行 → parseSubtitleLine 依镜头时段推导时间后分桶）
  const subs = [];
  for (const b of blocks) {
    if (b.kind === 'subtitle') subs.push({ at: b.time, speaker: b.speaker || '', text: b.text || '' });
  }
  // 从 src（汇流图文本）和 factsText（宏原文）里都抽字幕行
  // 汇流图文本里通常没有字幕，字幕在宏原文的 [人物] 块下
  const subSources = [src, factsText].filter(Boolean);
  for (const subSrc of subSources) {
    const shotTimes = shots.map((s) => ({ start: s.start, end: s.end }));
    for (const rawLine of String(subSrc).split('\n')) {
      const t = rawLine.replace(/\s+$/, '');
      if (!/^字幕\s*[:：]/.test(t.trim())) continue;
      const parsed = parseSubtitleLine(t.trim(), shotTimes) || [];
      for (const s of parsed) subs.push({ at: s.time, speaker: s.speaker || '', text: s.text || '' });
    }
  }

  const inRange = (at, lo, hi) => at != null && at >= lo && at <= hi;

  for (const shot of shots) {
    const lo = Number(shot.start), hi = Number(shot.end);
    const st = shot.shotType || '';
    const vw = shot.view || '';
    lines.push(`镜头${shot.no} (${fmtT(lo)}-${fmtT(hi)}s) · ${st}${vw ? '·' + vw : ''}`);

    // 场景行（有据才写）
    if (sceneLabel || sceneTime || sceneAtmos) {
      lines.push(`场景：${[sceneLabel, sceneTime, sceneAtmos].filter(Boolean).join(' · ')}`);
    }

    // 机位行：镜头块自带的距离/方位/运镜 + trajectory
    const camParts = [shot.distanceStr, shot.angleStr, shot.view || shot.shotType, shot.trajectory]
      .map((v) => (v == null ? '' : String(v).trim())).filter(Boolean);
    if (camParts.length) lines.push(`机位：${camParts.join('/')}`);

    // 人物行：优先 facts.timeline 的 action 事件（精确 at/强度/时长）；无 facts 回退 desc 句子
    let actionCount = 0;
    if (facts && Array.isArray(facts.timeline)) {
      for (const t of facts.timeline) {
        if (t.kind !== 'action' || !inRange(t.at, lo, hi)) continue;
        const attrs = [];
        if (t.intensity != null) attrs.push(`强度${t.intensity}`);
        if (t.duration != null) attrs.push(`持续${t.duration}秒`);
        const attrStr = attrs.length ? `（${attrs.join('/')}）` : '';
        const target = t.targetName ? ` → ${t.targetName}` : '';
        // 动作名后附动作类型，形如 行走[walk]。作用：回推抽行时能用 actionType 精确命中，
        // 不必依赖 node.label 与剧本行的中文恰好一致（label「走路」与行内「行走」会失配）。
        // type 缺失时不加，不写空括号。
        const typeTag = t.actionType ? `[${t.actionType}]` : '';
        // ★ 第28轮：角色名后附角色位，形如 人物：英雄[A] 点头[nod]。
        //   帧位标注必须按角色取表 —— 两个角色都做「点头」时，只按动作名取表会让
        //   没有截图的角色也盖上同样的标注（假标注），抽行时也无法分辨。
        //   缺 actorId 时不加，标注退化为全表（历史写法）。
        const actorTag = t.actorId ? `[${t.actorId}]` : '';
        // ★ 第30轮 N-33：查表键序与抽行一致，type 在前，中文名在后。
        //   两个动作的 label 同为「挥手」而 type 分别为 wave / salute 时，只按中文名查
        //   会把两个序号合并写进同一行（实测 ▲001▲002），抽行时静默取错。type 唯一到
        //   variant，先查它就能分开。type 为空或登记表里没有它时，退到中文名。
        const lineText = `人物：${t.actorName}${actorTag} ${t.verb}${typeTag}${target}${attrStr} ${marksFor(scopedFor(map, t.actorId), t.actionType, t.verb)}`;
        lines.push(lineText);
        // 精确定位的对照：nodeId → 本行。一个 node 生成一行，同一 node 出现两次
        // 说明剧本里有两个同 id 节点（数据错），此时留两行，由抽行方判定内容是否一致。
        if (rowMap && t.nodeId) {
          const nid = String(t.nodeId).trim();
          if (nid) {
            if (!rowMap[nid]) rowMap[nid] = [];
            rowMap[nid].push(lineText);
          }
        }
        actionCount++;
      }
    }
    if (!actionCount && shot.desc) {
      // 回退：desc 句子（。；； 分句）就是人物动作行的原料，不编造 actor 拆分。
      // desc 句不带角色位，只看得见无角色的登记桶（scopedFor(map, '')）。
      const sentences = String(shot.desc).split(/[。；;]+/).map((s) => s.trim()).filter(Boolean);
      for (const sent of sentences) {
        lines.push(`人物：${sent} ${marksFor(scopedFor(map, ''), sent)}`);
        actionCount++;
      }
    }

    // 台词行：时间落进本镜头的字幕
    for (const s of subs) {
      if (!inRange(s.at, lo, hi)) continue;
      lines.push(`台词：${s.speaker || ''} 「${s.text}」`);
    }
    lines.push('');
  }

  return lines.join('\n').replace(/\n+$/, '');
}

/**
 * 分镜 → 剧本项。
 * @param {string} input 分镜文本（自由文本分镜为主；宏块格式亦可解析 facts）
 * @param {{factsText?: string}} [opts] factsText = 宏语言原文（facts 的更精确来源，UI 可传窗口 3）
 */
export function storyboard_to_script(input, opts) {
  if (!input || !String(input).trim()) {
    return { output: '', ok: false, errors: ['[local] 输入为空：分镜不能为空'], reasoning: {} };
  }
  const src = String(input);
  let ir;
  try {
    ir = storyboardTextToIR(src);
  } catch (e) {
    return { output: '', ok: false, errors: ['[local] 分镜解析异常：' + e.message], reasoning: {} };
  }
  const shots = ((ir && ir.blocks) || []).filter((b) => b.kind === 'shot');
  if (!shots.length) {
    return { output: '', ok: false, errors: ['[local] 分镜里没有镜头行（「镜头N (start-end)」），无法组织剧本项'], reasoning: {} };
  }

  // facts：先试宏格式的 factsText（窗口 3），再试输入自身（宏块格式输入时）
  let facts = null;
  for (const cand of [opts && opts.factsText, src]) {
    if (!cand || !String(cand).trim()) continue;
    try {
      const pr = parseBlocks(cand);
      if (pr.ok && pr.blockData) { facts = blockDataToFacts(pr.blockData); break; }
    } catch (_) { /* 空段注释：候选人不是宏格式，继续下一个 */ }
  }

  const rows = Object.create(null);
  const factsText = opts && opts.factsText ? String(opts.factsText) : '';
  const output = buildScriptText({ ir, facts, src, factsText, seqMap: opts && 'seqMap' in opts ? opts.seqMap : undefined, rows });
  if (!output.trim()) {
    return { output: '', ok: false, rows, errors: ['[local] 剧本项渲染为空'], reasoning: {} };
  }
  return {
    output,
    ok: true,
    rows,
    errors: [],
    reasoning: {
      mode: 'local',
      procedure: { label: '确定性剧本组装（storyboardTextToIR + blockDataToFacts + §4.3 渲染）' },
      shots: shots.length,
      nodeRows: Object.keys(rows).length,
      factsFrom: facts ? 'blockDataToFacts' : 'desc回退',
    },
  };
}
