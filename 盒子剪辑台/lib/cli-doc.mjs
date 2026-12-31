/**
 * cli-doc.mjs — CLI 的 node 级读写内核（宏文本层地址空间）
 * ============================================================
 * 定位（用户第8轮明确）：本项目要的 CLI **不是**按钮式动词命令（PhotoCraft 那种
 * `filter.sharpen.smartSharpen`），而是**直接读写播放器渲染数据模型的字段**。
 * 前后端整条链路（故事→分镜→宏）本质是翻译层；CLI 必须能绕过翻译层改 node。
 *
 * ★ 为什么建在「宏文本层」而不是内存 node 对象：
 *   ① `js/cut-player.js` 无 toJSON/saveProject，**宏文本是唯一序列化格式**；
 *   ② cut-player 依赖 DOM，CLI 必须能离线跑（判据也要能在无浏览器环境验）；
 *   ③ 实测宏文本层往返逐值无损（pose 序列 3 行→3 行、关节全等）。
 *
 * ★ 为什么必须「行级原地编辑」而不是「解析 → 改 → 重新序列化」：
 *   实测 `macroToLanguage(parseMacroLanguage(text))` **会丢掉所有 `//` 注释**
 *   （parseMacroLanguage 不保留注释行，macroToLanguage 只输出它能序列化的部分）。
 *   若 doc set 走整文重写，用户工程文件里的意图注释一次就被抹平，属静默数据丢失。
 *   因此本模块的一切写入都只改目标行的目标 `key=value` 片段，其余字节原样保留。
 *
 * ★ 地址语法（穷举：7 类可寻址节点 / 11 种写法）：
 *   ① scene.<field>            场景单例（7 字段：type/weather/time/fog/particles/duration/rate）
 *      —— 场景是多行一节点，各字段散在不同行，写入按 fieldLines 定位到该字段自己那一行。
 *   ② cam#<i>.<field>          第 i 条镜头，i 为 0 基文本顺序
 *   ③ cam@<t>.<field>          time 恰为 t 的镜头（多条命中则报错，要求改用 #i 或 [nid]）
 *   ④ cam[<nid>].<field>       带 nid=<id> 的镜头（稳定寻址，插入/删除不影响）
 *   ⑤ <char>#<i>.<field>       角色 <char> 的第 i 个动作
 *   ⑥ <char>@<t>.<field>       角色 <char> 在 time=t 的动作
 *   ⑦ <char>[<nid>].<field>    角色 <char> 带 nid=<id> 的动作
 *   ⑧ sub#<i>.<field>          第 i 条字幕
 *   ⑨ dep#<i>.<field>          第 i 条依赖
 *   ⑩ fx#<i>.<field>           第 i 条特效/粒子
 *   ⑪ <char>.<field>           角色属性行（skin / pos / visible；无时间前缀那一行）
 *   <char> = 人物段标签字母（`[人物A]` → `A`）
 *   写法 2/3/4 与 5/6/7 是同三类定位器（index / time / nid）作用在两类节点上的展开，
 *   不是新增语法；`#i` 会因插入删除而漂，`[nid]` 不会 —— Agent 长程操作必须用 nid。
 *
 * ★ 行尾（EOL）也是原地的一部分：`cmdSet` 用带捕获组的 split 保留**每行自己的**行尾，
 *   不用 join('\n')。CRLF 文件被 join('\n') 一次就整篇变 LF：内容看着没变（行比较相同），
 *   但字节全变，git diff 显示全文改动。行级原地编辑必须连行尾一起原地。
 *
 * ★ 写入护栏：字段名一律过 `js/cam-param-guard.js` 的 checkCamParamKey
 *   （原型污染键 / REJECTED_KEYS / 白名单外 全部拒），不接受裸写。
 *   节点类型相关的拒死（TYPE_DEAD_FIELDS）在 doc 层只能做「镜头 vs 动作」粗分，
 *   因为宏文本层没有完整的 node 对象；这是**已知边界**，如实写在 check 输出里。
 *
 * ★ 纯函数：所有导出返回 {code, stdout, stderr} 或 {ok, ...}，不做 process.exit、不读 argv。
 */

import fs from 'node:fs';
import * as guard from '../js/cam-param-guard.js?v=202612292140';
import { toMacroField, MACRO_TO_NODE } from './macro-params.mjs?v=202612292140';

// ── 契约（机读权威，由 r210 生成、P-cli-contract-parity 守）─────────────
// ★ 为什么在这里读契约而不是实时扫 macro-system.js：
//   「这个字段名解析器认不认」是契约的 parserParams 段已经答过的问题，且有判据守着。
//   实时扫源码要读 110KB 并跑正则提取，每次 CLI 调用都做一遍没有意义；
//   而契约只有 13KB 且是被判据锁定的一致副本。判据是「一次性证明」，不是「每次重算」。
const CONTRACT = JSON.parse(
  fs.readFileSync(new URL('../docs/cli-contract.json', import.meta.url), 'utf8')
);
const PARSER_PARAMS = CONTRACT.macroGrammar.parserParams || {};
/**
 * 契约里的「身份字段裁决」：`identityFields[field].cliWritable` 是**机读的**可写性结论
 * （`copyOf` = false，理由 N-04：换来源必须走 removeCopy + createCopy）。
 * ★ 为什么守卫要来这里读、而不是自己再判一遍：
 *   可写性裁决是**契约的事实**，不是守卫的推断。守卫自己判就会出现两套结论分叉——
 *   实测发生过：契约写 `cliWritable:false`，而 `doc set cam#0.copyOf x` 只给警告就放行了，
 *   等于把 N-04 的书面裁决绕过。凡契约已裁决的，守卫一律照办。
 */
const IDENTITY_FIELDS = CONTRACT.macroGrammar.identityFields || {};

/** 各 kind 对应哪个解析函数（决定「这个键在本段认不认」） */
const KIND_TO_PARSER = {
  camera: 'parseCameraLine',
  action: 'parseActionLine',
  scene: 'parseMacroLanguage',
  charHeader: 'parseMacroLanguage',
  dependency: 'parseDependencyLine',
  effect: 'parseEffectLine',
  subtitle: 'parseSubtitleLine',
};

/**
 * ── 身份键 / 派生键：可以与 node 字段同名，但不许被 CLI 裸改 ────────────────
 * 为什么必须和「普通 node 字段」分开判，否则会得出两个方向相反的错结论：
 *   · 若一律用 node 护栏判，`seq` 会被当未知字段拒掉 —— 它在护栏白名单里没有，但完全合法；
 *   · 若一律放行，`nid` / `seq` 被改会让 attachTo / copyOf / 依赖边引用静默悬空（不报错）。
 * 所以在这里显式裁决，每条都写清「为什么」。`recognized:true` 给 doc check 用：
 * 文件里已存在的合法内容不该被当成问题报出来（「不可写」≠「不认识」）。
 *
 * ★ 本表曾把 `seq` 判为可写，且注释写「只在宏文本层存在、不落 node 字段」——**两处都是错的**。
 *   实证：`cut-player.js` 导入期 `oldId = act.seqGroup || act.nodeId`，`seq` 直接成为该节点
 *   的稳定 id；`attachTo` 正是按这个 id 重映射。改 `seq` 与改 `nid` 后果完全相同。
 *   这类「名字看着像分组标记、实际是身份」的字段最危险，因为它读起来无害。
 */
const IDENTITY_OR_DERIVED_KEYS = {
  nid: {
    writable: false,
    recognized: true,
    reason: '节点稳定 id（node 侧叫 nodeId，在 REJECTED_KEYS 里）。改它会让 attachTo / copyOf / '
      + '依赖边三处引用静默悬空且不报错。要重排 id 必须走专门的重映射命令，不能用 doc set 裸改。',
  },
  seq: {
    writable: false,
    recognized: true,
    reason: 'pose 序列的分组标记，但它在导入期会被当作该节点的稳定 id'
      + '（cut-player 反序列化 oldId = act.seqGroup || act.nodeId），attachTo 正是按这个 id 重映射。'
      + '改 seq 与改 nid 后果相同：引用悬空、挂载镜头被静默丢弃。',
  },
  seqGroup: {
    writable: false,
    recognized: true,
    reason: 'node 侧的 seq（导入期节点稳定 id）。与 seq 同义，改它等同改 nid：引用悬空、'
      + '挂载镜头被静默丢弃。不可由 CLI 改写。',
  },
  moves: {
    writable: false,
    recognized: true,
    reason: 'isMovement 的宏层标记（moves=1），真值由相机 type 决定，导出时会被重算覆盖。'
      + '请改相机 type（如 cam#0 的行首类型）。',
  },
  // W11 WP12-A：自由镜头/字幕的稳定身份（与动作 nid/seq 同族，机器分配、不可由 CLI 改写）。
  cid: {
    writable: false,
    recognized: true,
    reason: '自由镜头节点稳定 id（相机行 cid=<cameraTrack 节点 id>，导入期 claimId 认领，重复时改名 -dN）。'
      + '改它会让 convergeId / copyOf / 工程 sidecar 相机记录 / W9 closure.cameraCopyIds 四处引用悬空，不可由 CLI 改写。',
  },
  sid: {
    writable: false,
    recognized: true,
    reason: '字幕节点稳定 id（字幕行 sid=<subtitle.id>，导入期 claimId 认领）。'
      + '改它会让工程 sidecar 字幕记录（dialogueId/speakerId/manualLock/sourceCueIds）与 W9 closure.captionIds 引用悬空，不可由 CLI 改写。',
  },
  // WP32：防守移动动作的路径来源溯源标记（node.pathSource），由 cut-player 导入期防守位移规划写入，不进宏文本。
  pathSource: {
    writable: false,
    recognized: true,
    reason: '防守移动动作的路径来源溯源（defense-motion-plan/defense-motion-degenerate/fallback-no-attacker），'
      + '由 cut-player 导入期 planDefenseMotion 派生后写入，不进宏文本；路径真源是 node.path 与 defense-mobility.mjs 规划器，'
      + '改它只会让诊断失真，不可由 CLI 裸改。',
  },
  // WP20-7b：W9 coverage 自动覆盖切镜的运行时归属元数据（节点持久化，不进宏文本）。
  w9CoverageKey: {
    writable: false,
    recognized: true,
    reason: 'W9 coverage 自动覆盖切镜的稳定键（w9cov:...），由 coverage 编译器与 W9 timing 事务维护，不进宏文本；'
      + '改它会让退役对账、派生域状态与播放期 coverage 身份回查失配，不可由 CLI 裸改。',
  },
  w9Coverage: {
    writable: false,
    recognized: true,
    reason: 'W9 coverage 自动覆盖切镜的归属载荷（coverageKind/scopeId/锚点动作），由 coverage 编译器与 W9 timing 事务维护，不进宏文本；'
      + '改它会让执行层 evaluateCopyValidity 回查与 W10 派生修复失配，不可由 CLI 裸改。',
  },
  // W11 播放时长策略：节点持久化策略，不进宏文本；只能由 timing.setPlaybackPolicy / sidecar 路径维护。
  playback: {
    writable: false,
    recognized: true,
    reason: 'W11 播放时长策略（node.playback）：由 timing.setPlaybackPolicy 与工程 sidecar 维护，不进宏文本，'
      + '不能通过宏文本 doc set 裸改；写入应走 timing 命令以保持 W9 事务、sidecar 合并与派生失效链一致。',
  },
  // ── 内存派生态：不进宏文本，写入无处可去 ──────────────────────
  // 书面裁决在 js/converters/macro-ir-pipeline.js 的提示文本：
  // 「poseKeyframes / poseMoves / previewStart / previewEnd：pose 引擎内存模型/
  //   位移轨迹/缩略图，不进 IR 与宏文本，勿写。」
  // ★ 拒绝理由必须写「不进宏文本」，不得写「解析器不认识」。
  //   后者会让调用方以为「等解析器升级就能写」——永远不会支持。
  poseKeyframes: {
    writable: false,
    recognized: true,
    reason: '内存派生态（pose 引擎关键帧序列），不进宏文本。宏文本层用多条 pose 行表达序列，'
      + 'parseMacroLanguage 解析后自动聚合到 node.poseKeyframes。写入宏文本无处可去。',
  },
  poseMoves: {
    writable: false,
    recognized: true,
    reason: '内存派生态（位移轨迹），不进宏文本。buildMacro 展开为 walk/jump 行写入宏文本，'
      + 'parseMacroLanguage 解析后自动聚合到 node.poseMoves。写入宏文本无处可去。',
  },
  previewStart: {
    writable: false,
    recognized: true,
    reason: '内存派生态（缩略图数据），不进宏文本。由播放器生成的渲染预览派生数据，不进 IR。',
  },
  previewEnd: {
    writable: false,
    recognized: true,
    reason: '内存派生态（缩略图数据），不进宏文本。同 previewStart。',
  },
  // ── 复合对象字段：宏文本可达，但不经 setCameraParam 逐键写 ──
  propOverrides: {
    writable: false,
    recognized: true,
    reason: '显式 prop 覆盖键复合对象（L36-B：五键 + extra 数组）。宏文本层经动作行的 prop_spawn=/prop_pickup=/'
      + 'prop_drop=/prop_fly=/prop_focus= 五键（补丁或声明）与 prop_extra=[...]（恒叠加）承载并完整往返；'
      + 'setCameraParam 只做标量逐键写，复合覆盖请改宏文本后重新导入。',
  },
};

// ============================================================
// 一、行级扫描器
// ============================================================

/**
 * 段落标记识别。返回 'scene' | 'camera' | {char:'A'} | 'subtitle' | 'dependency' | 'effect' | null
 */
function sectionOf(line) {
  const m = line.trim().match(/^\[(.+)\]$/);
  if (!m) return null;
  const t = m[1].trim();
  if (t === '场景' || t.toLowerCase() === 'scene') return 'scene';
  if (t === '镜头' || t.toLowerCase() === 'camera') return 'camera';
  if (t === '字幕' || t.toLowerCase() === 'subtitle') return 'subtitle';
  if (t === '依赖' || t.toLowerCase() === 'dependency') return 'dependency';
  if (t === '特效' || t === '粒子' || /^(effect|particle)$/i.test(t)) return 'effect';
  const ch = t.match(/^人物\s*([A-Za-z])$/);
  if (ch) return { char: ch[1].toUpperCase() };
  const en = t.match(/^(?:character|actor)\s*([A-Za-z])$/i);
  if (en) return { char: en[1].toUpperCase() };
  return { unknown: t };
}

/** 行首时间前缀 `0.5: ` 的提取 */
function timeOf(line) {
  const m = line.match(/^\s*(-?\d+(?:\.\d+)?)\s*:/);
  return m ? parseFloat(m[1]) : null;
}

/**
 * 从一行里拆出 `key=value` 的**位置信息**（不重新组装，只记录 span，供精确替换）。
 * 口径与 macro-system.js 的解析器一致：key 前必须是行首 / 空白 / 冒号后空白。
 * 之所以不用 \b：`az` 与 `launchAz` 大小写不同故不冲突，但 `az` 与 `az_end` 需要
 * 靠「key 后必须紧跟 \s*=（`_` 会打断）」来区分，用 \b 反而会放过 `az_end` 的前缀。
 */
function kvSpans(line) {
  const spans = [];
  const re = /(^|[\s:;])([A-Za-z_][A-Za-z0-9_]*)(\s*=\s*)(\S+)/g;
  let m;
  while ((m = re.exec(line))) {
    const key = m[2];
    const valStart = m.index + m[1].length + key.length + m[3].length;
    spans.push({
      key,
      sepText: m[3],                 // 原始分隔串（可能是 '=' 或 ' = '），替换时保留
      value: m[4],
      valueStart: valStart,
      valueEnd: valStart + m[4].length,
      full: m[0],
      lead: m[1],
    });
    re.lastIndex = m.index + m[0].length;
  }
  return spans;
}

/**
 * 扫描整个宏文本，返回可寻址节点清单。
 *   nodes[] = { addr, kind, index, time, nid, lineIndex, lineText, header, params:{k:v} }
 * header=true 表示该行是「段落属性行」（人物段的 skin=/pos= 行、场景段的属性行）。
 */
export function scanLines(text) {
  const lines = text.split(/\r?\n/);
  const nodes = [];
  let section = null;
  const counters = { camera: 0, subtitle: 0, dependency: 0, effect: 0 };
  const charCounters = {};
  const charMeta = {};   // char → { headerLineIndex }
  // ★ 场景是**多行一个节点**（序列化时 type=weather=time=fog= 各占一行），
  //   必须合并成单个 scene，否则 `scene.type` 会命中 4 个节点而报歧义。
  //   每个字段各自记住自己的行号（fieldLines），写入时按字段定位到正确那一行。
  let sceneNode = null;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const sec = sectionOf(raw);
    if (sec) { section = sec; continue; }

    // 注释行不参与寻址（但保留在文本里）
    if (/^\s*\/\//.test(raw)) continue;

    const spans = kvSpans(raw);
    // ★ 必须用 null 原型对象：宏文本里出现 `__proto__=x` 时，对普通对象 `params.__proto__ = x`
    //   会改写原型链而不是新增属性（静默、无报错），后续所有字段查找都被污染。
    //   这与 js/cam-param-guard.js 的 PROTO_KEYS 防护同源，必须在此处就挡住。
    const params = Object.create(null);
    for (const s of spans) params[s.key] = s.value;
    const time = timeOf(raw);

    if (section === 'scene') {
      if (!sceneNode) {
        sceneNode = {
          addr: 'scene', kind: 'scene', index: 0, time: null, nid: null,
          lineIndex: i, lineText: raw, header: true,
          params: Object.create(null), fieldLines: Object.create(null),
        };
        nodes.push(sceneNode);
      }
      for (const s of spans) {
        sceneNode.params[s.key] = s.value;
        sceneNode.fieldLines[s.key] = i;
      }
      continue;
    }

    if (section === 'camera') {
      const kindMatch = raw.match(/^\s*-?\d+(?:\.\d+)?\s*:\s*([A-Za-z_][\w-]*)/);
      const nidSpan = spans.find((s) => s.key === 'nid');
      const fieldLines = Object.create(null);
      for (const s of spans) fieldLines[s.key] = i;
      nodes.push({
        addr: 'cam#' + counters.camera, kind: 'camera', cameraType: kindMatch ? kindMatch[1] : null,
        index: counters.camera, time, nid: nidSpan ? nidSpan.value : (params.nid || null),
        lineIndex: i, lineText: raw, header: false, params, fieldLines,
      });
      counters.camera++;
      continue;
    }

    if (section === 'subtitle') {
      const quote = raw.match(/^\s*-?\d+(?:\.\d+)?\s*:\s*(.+)$/);
      const fieldLines = Object.create(null);
      for (const s of spans) fieldLines[s.key] = i;
      nodes.push({
        addr: 'sub#' + counters.subtitle, kind: 'subtitle', index: counters.subtitle,
        time, nid: null, lineIndex: i, lineText: raw, header: false, params, fieldLines,
        text: quote ? quote[1] : raw,
      });
      counters.subtitle++;
      continue;
    }

    if (section === 'dependency') {
      const fieldLines = Object.create(null);
      for (const s of spans) fieldLines[s.key] = i;
      nodes.push({
        addr: 'dep#' + counters.dependency, kind: 'dependency', index: counters.dependency,
        time: null, nid: null, lineIndex: i, lineText: raw, header: false, params, fieldLines,
      });
      counters.dependency++;
      continue;
    }

    if (section === 'effect') {
      const effMatch = raw.match(/^\s*-?\d+(?:\.\d+)?\s*:\s*([A-Za-z_][\w-]*)/);
      const fieldLines = Object.create(null);
      for (const s of spans) fieldLines[s.key] = i;
      nodes.push({
        addr: 'fx#' + counters.effect, kind: 'effect', effectType: effMatch ? effMatch[1] : null,
        index: counters.effect, time, nid: null, lineIndex: i, lineText: raw, header: false, params, fieldLines,
      });
      counters.effect++;
      continue;
    }

    if (section && section.char) {
      const c = section.char;
      if (!(c in charCounters)) { charCounters[c] = 0; charMeta[c] = {}; }
      const fieldLines = Object.create(null);
      for (const s of spans) fieldLines[s.key] = i;
      // 无时间前缀 ⇒ 角色属性行（skin=/pos=/visible=）
      if (time === null) {
        charMeta[c].headerLineIndex = i;
        nodes.push({
          addr: c, kind: 'charHeader', char: c, index: 0, time: null, nid: null,
          lineIndex: i, lineText: raw, header: true, params, fieldLines,
        });
        continue;
      }
      const actMatch = raw.match(/^\s*-?\d+(?:\.\d+)?\s*:\s*([A-Za-z_][\w-]*)/);
      nodes.push({
        addr: c + '#' + charCounters[c], kind: 'action', char: c,
        actionType: actMatch ? actMatch[1] : null,
        index: charCounters[c], time, nid: params.nid || null,
        lineIndex: i, lineText: raw, header: false, params, fieldLines,
      });
      charCounters[c]++;
      continue;
    }
  }
  return nodes;
}

// ============================================================
// 二、地址解析与定位
// ============================================================

/**
 * 解析地址字符串。返回 {ok:true, kind, selector, field} 或 {ok:false, reason}
 *   scene.<field>
 *   cam#<i>.<field> / cam@<t>.<field> / cam[<nid>].<field>
 *   <char>#<i>.<field> / <char>@<t>.<field> / <char>[<nid>].<field>
 *   sub#<i>.<field> / dep#<i>.<field> / fx#<i>.<field>
 * 无 `.field` 时视为「寻址节点本身」（只允许用于 ls/get 的节点级操作）。
 */
export function parseAddr(addr) {
  if (typeof addr !== 'string' || !addr.trim()) {
    return { ok: false, reason: '地址为空。格式如 cam#0.azimuth / A@0.5.intensity / scene.type' };
  }
  const s = addr.trim();
  const dot = s.lastIndexOf('.');
  const head = dot > 0 ? s.slice(0, dot) : s;
  const field = dot > 0 ? s.slice(dot + 1) : null;

  // scene
  if (head === 'scene') return { ok: true, kind: 'scene', selector: { type: 'single' }, field };

  // cam / sub / dep / fx 的 #i
  let m = head.match(/^(cam|sub|dep|fx)#(\d+)$/);
  if (m) {
    return { ok: true, kind: { cam: 'camera', sub: 'subtitle', dep: 'dependency', fx: 'effect' }[m[1]],
      selector: { type: 'index', index: parseInt(m[2], 10) }, field };
  }
  // cam@t
  m = head.match(/^(cam)@(-?\d+(?:\.\d+)?)$/);
  if (m) return { ok: true, kind: 'camera', selector: { type: 'time', time: parseFloat(m[2]) }, field };
  // cam[nid]
  m = head.match(/^cam\[([\w-]+)\]$/);
  if (m) return { ok: true, kind: 'camera', selector: { type: 'nid', nid: m[1] }, field };

  // 动作：<char>#i / <char>@t / <char>[nid]
  m = head.match(/^([A-Za-z])#(\d+)$/);
  if (m) return { ok: true, kind: 'action', char: m[1].toUpperCase(),
    selector: { type: 'index', index: parseInt(m[2], 10) }, field };
  m = head.match(/^([A-Za-z])@(-?\d+(?:\.\d+)?)$/);
  if (m) return { ok: true, kind: 'action', char: m[1].toUpperCase(),
    selector: { type: 'time', time: parseFloat(m[2]) }, field };
  m = head.match(/^([A-Za-z])\[([\w-]+)\]$/);
  if (m) return { ok: true, kind: 'action', char: m[1].toUpperCase(),
    selector: { type: 'nid', nid: m[2] }, field };
  // 裸单字母 = 该角色的属性行（skin/pos/visible）。`A.skin` 与 `A#0.dur` 不歧义：
  //   前者指属性行，后者指第 0 个动作。
  m = head.match(/^([A-Za-z])$/);
  if (m) return { ok: true, kind: 'charHeader', char: m[1].toUpperCase(),
    selector: { type: 'single' }, field };

  return {
    ok: false,
    reason: `无法识别的地址「${addr}」。合法形态：scene.<field> / cam#<i>.<field> / cam@<t>.<field> / `
      + `cam[<nid>].<field> / <char>#<i>.<field> / <char>@<t>.<field> / <char>[<nid>].<field> / `
      + `sub#<i>.<field> / dep#<i>.<field> / fx#<i>.<field>`,
  };
}

/** 按解析后的地址在扫描结果里定位节点（可能多条，交给调用方判歧义） */
export function locate(nodes, parsed) {
  const { kind, selector } = parsed;
  let pool = nodes.filter((n) => {
    if (kind === 'scene') return n.kind === 'scene';
    if (kind === 'action') return n.kind === 'action' && n.char === parsed.char;
    if (kind === 'charHeader') return n.kind === 'charHeader' && n.char === parsed.char;
    return n.kind === kind;
  });
  // 场景只有一行（第一个 scene 节点）
  if (kind === 'scene') return pool.length ? [pool[0]] : [];
  if (selector.type === 'single') return pool;

  if (selector.type === 'index') return pool.filter((n) => n.index === selector.index);
  if (selector.type === 'time') return pool.filter((n) => n.time === selector.time);
  if (selector.type === 'nid') return pool.filter((n) => n.nid === selector.nid);
  return [];
}

// ============================================================
// 三、值 → 文本（按语法形态，不按硬编码类型表）
// ============================================================

/**
 * 把用户输入的字符串转成宏语法里的字面量。
 * 规则（纯语法形态，不查类型表）：
 *   - JSON 可解析（对象/数组/带引号字符串/true/false/null）→ 原样
 *   - 纯数字 → 原样（宏语法里数字与字符串都是裸写，交给解析器按字段解释）
 *   - 其余 → 原样
 * 因为宏语言是「裸 kv 文本」，绝大多数值就是原样拼进去；本函数只做两件必要的事：
 *   ① 对象/数组按宏语法要求的形态序列化（`x,y,z` / `{"a":1}` / `x,y;x,y`）
 *   ② 拒绝含空白或换行的值（会破坏行结构）
 */
export function valueToText(field, rawValue) {
  if (typeof rawValue !== 'string') rawValue = String(rawValue);
  if (/[\r\n]/.test(rawValue)) {
    return { ok: false, reason: '值里不得含换行（会破坏宏行结构）' };
  }
  const trimmed = rawValue.trim();

  // 数组：[1,2,3] → 1,2,3 ；嵌套数组 [[0,0,0],[5,0,0]] → 0,0,0;5,0,0
  if (trimmed.startsWith('[')) {
    let arr;
    try { arr = JSON.parse(trimmed); } catch {
      return { ok: false, reason: `看起来是数组但 JSON 解析失败：${trimmed}` };
    }
    if (!Array.isArray(arr)) return { ok: false, reason: '不是数组' };
    if (arr.length && Array.isArray(arr[0])) {
      return { ok: true, text: arr.map((p) => (Array.isArray(p) ? p.join(',') : String(p))).join(';') };
    }
    return { ok: true, text: arr.join(',') };
  }

  // 对象：{"total":1.5} → 原样（joints 要 JSON，rigParams 走 encodeRigParams）
  if (trimmed.startsWith('{')) {
    try { JSON.parse(trimmed); } catch {
      return { ok: false, reason: `看起来是对象但 JSON 解析失败：${trimmed}` };
    }
    if (/\s/.test(trimmed)) {
      return { ok: false, reason: 'JSON 值里不得含空白（宏语言按空白分隔 token）' };
    }
    return { ok: true, text: trimmed };
  }

  // 带空白的裸值：宏语言不支持引号字符串以外的空白 ⇒ 拒
  if (/\s/.test(trimmed)) {
    return { ok: false, reason: `值里含空白（${JSON.stringify(trimmed)}）。宏语言按空白分隔 token，`
      + '含空白必须写成 JSON 形态，如 {"k": 1} 需去空格' };
  }
  return { ok: true, text: trimmed };
}

// ============================================================
// 四、行内精确替换
// ============================================================

/**
 * 在**一行**里把 key 的值替换为 valueText；不存在则追加到行尾。
 * ★ 除了目标 value 的字节，其余字符（含行首缩进、key 的原始分隔风格、行尾其它参数）全部原样保留。
 *   —— 这是「不毁注释、不重排参数」的实现基础。
 */
export function replaceParamInLine(line, key, valueText) {
  const spans = kvSpans(line);
  const hit = spans.find((s) => s.key === key);
  if (hit) {
    return line.slice(0, hit.valueStart) + valueText + line.slice(hit.valueEnd);
  }
  // 追加：保持原行尾空白不动，前面补一个空格
  return line.replace(/\s*$/, '') + ' ' + key + '=' + valueText;
}

/** 从一行里删除某个 key=value（用于把字段清回缺省；不支持删除整行） */
export function removeParamFromLine(line, key) {
  const spans = kvSpans(line);
  const hit = spans.find((s) => s.key === key);
  if (!hit) return { ok: false, reason: `行内没有 ${key}=` };
  // 连同前置空白**整段**删掉。原实现少删一个字符（`lead.length - 1`），后果二选一：
  //   元字段在行尾 ⇒ 行尾留 1 个空格（肉眼看不见，但往返写盘会一直累积）；
  //   元字段在中间 ⇒ 前后各留一个 ⇒ 双空格。
  // 改为「左段去尾空白 + 右段去首空白 + 两侧都还有内容时补一个空格」，
  // 中间字段仍有一个正常分隔符，行尾字段不再留尾空格。
  const start = hit.valueStart - key.length - hit.sepText.length - (hit.lead ? hit.lead.length : 0);
  const left = line.slice(0, Math.max(0, start)).replace(/[ \t]+$/, '');
  const right = line.slice(hit.valueEnd).replace(/^[ \t]+/, '');
  const joined = (left && right) ? `${left} ${right}` : left + right;
  return { ok: true, line: joined };
}

// ============================================================
// 五、字段护栏
// ============================================================

/** 场景段允许写的字段（来自契约 parserParams.parseMacroLanguage，此处只做过滤非声明） */
const SCENE_FIELDS = new Set(['type', 'weather', 'time', 'fog', 'particles', 'duration', 'rate']);
/** 角色属性行允许写的字段 */
const CHAR_HEADER_FIELDS = new Set(['skin', 'pos', 'visible']);
/** 依赖段 / 字幕段 / 特效段允许写的字段 */
const DEP_FIELDS = new Set(['from', 'to', 'on', 'delay']);
const SUB_FIELDS = new Set(['dur']);
const FX_FIELDS = new Set(['id', 'pos', 'dur', 'count']);

/**
 * 把用户输入的字段名归一成该段实际的宏键名。
 * 镜头 / 动作 / 角色属性 / 字幕 / 特效五段接受「宏短名」与「node 长名」两种写法
 * （`az`/`azimuth`、`dur`/`duration`、`pos`/`position` 都行），落笔一律用宏短名。
 *
 * ★ 为什么**场景段**必须排除在别名之外：
 *   场景的 `duration=` 是「尾帧总时长」，与镜头/动作/字幕/特效的 `dur=`（单条持续时间）
 *   在 node 侧同名却语义不同（`scene.duration` vs `camera[i].duration`）。
 *   若对场景段套别名，`scene.duration` 会被改写成 `scene.dur=` —— 解析器不认，是**造错**。
 *
 * ★ 为什么**依赖段**也排除：
 *   依赖的 `from=A@6` / `to=B@6.5` 是复合值（角色@时间），node 侧叫 `fromChar`/`fromTime`，
 *   不存在一对一的「长名改写」，硬套别名只会造出 `fromChar=` 这种解析器不认的键。
 *
 * 实测来源：`doc get sub#0.duration` 曾报「没有该字段」，而 node 侧确实是 `duration`
 * —— 帮助里承诺的「两种写法都行」对字幕/特效段是假话。本判据 B2 的穷举扫描抓到的。
 * @returns {{ok:true, key:string} | {ok:false, reason:string}}
 */
const ALIAS_KINDS = new Set(['camera', 'action', 'charHeader', 'subtitle', 'effect']);

export function normalizeField(kind, field) {
  if (!field) return { ok: false, reason: '缺少字段名（地址要以 .<field> 结尾才能读写）' };
  if (ALIAS_KINDS.has(kind)) return toMacroField(field);
  return { ok: true, key: field };
}

const SEG_LABEL = {
  scene: '场景段', charHeader: '角色属性行', dependency: '依赖段', subtitle: '字幕段', effect: '特效段',
};

const hasOwnProp = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * 判断某 kind 下 field 的可用性。三层依次判，层次不能混：
 *   ① 原型污染键 —— 任何模式都硬拒（不是「认不认识」，是危险）
 *   ② 身份键 / 派生键（nid / seq / moves）—— 看 IDENTITY_OR_DERIVED_KEYS 的显式裁决
 *   ③ 各段专属允许集（场景/角色属性/依赖/字幕/特效）
 *   ④ camera / action：**解析器认不认**是硬门槛（宏文本可写性）
 *   ⑤ 认得了再过 node 护栏，但**只作警告**——宏文本合法 ≠ 进 node 后生效，
 *      这两件事必须分开说，否则会把「写了不生效」伪装成「不许写」。
 *
 * @param {'camera'|'action'|'scene'|'charHeader'|'dependency'|'subtitle'|'effect'} kind
 * @param {string} field 已归一成宏键名
 * @param {{mode?:'write'|'recognize'}} [opts] recognize 用于 doc check（只问认不认识、不判可不可改）
 */
export function checkFieldForKind(kind, field, opts = {}) {
  const recognizeOnly = opts.mode === 'recognize';
  if (!field) return { ok: false, code: 'nofield', reason: '缺少字段名（地址要以 .<field> 结尾才能读写）' };

  // ① 原型污染
  if (guard.PROTO_KEYS.has(field)) {
    return { ok: false, code: 'proto', reason: `「${field}」是原型污染键，任何情况下都不允许作为字段名。` };
  }

  // ② 宏层独有键
  if (hasOwnProp(IDENTITY_OR_DERIVED_KEYS, field)) {
    const d = IDENTITY_OR_DERIVED_KEYS[field];
    if (recognizeOnly) return { ok: true, recognized: true, writable: d.writable, note: d.reason };
    if (d.writable) return { ok: true, warning: d.reason };
    return { ok: false, code: 'macroonly', reason: d.reason };
  }

  // ③ 各段专属允许集
  const allowSet =
    kind === 'scene' ? SCENE_FIELDS
      : kind === 'charHeader' ? CHAR_HEADER_FIELDS
        : kind === 'dependency' ? DEP_FIELDS
          : kind === 'subtitle' ? SUB_FIELDS
            : kind === 'effect' ? FX_FIELDS : null;
  if (allowSet) {
    if (allowSet.has(field)) return { ok: true };
    return {
      ok: false, code: 'notseg',
      reason: `${SEG_LABEL[kind]}没有字段「${field}」。合法：${[...allowSet].join(' ')}`,
    };
  }

  // ③' 契约级禁令：identityFields 里 cliWritable === false 的字段一律硬拒写。
  //   这一步在「解析器认不认」之前，因为它是**策略禁令**（有正规命令替代），
  //   与语法无关；放进 ⑤ 会被降级成警告，等于禁令形同虚设。
  if (hasOwnProp(IDENTITY_FIELDS, field) && IDENTITY_FIELDS[field].cliWritable === false) {
    const why = IDENTITY_FIELDS[field].cliRejectReason || IDENTITY_FIELDS[field].enforcement || '契约裁决不可写';
    if (recognizeOnly) return { ok: true, recognized: true, writable: false, note: why };
    return { ok: false, code: 'contract', reason: `「${field}」按契约不可由 CLI 改写：${why}` };
  }

  // ④ camera / action：解析器认不认（硬门槛）
  const parser = KIND_TO_PARSER[kind];
  const known = (PARSER_PARAMS[parser] || []);
  if (!known.includes(field)) {
    // 在本段参数集里找最近的（短名层面建议，因为用户写的就是短名）
    let best = null, bestD = Infinity;
    for (const k of known) {
      const d = guard.levenshtein(field, k);
      if (d < bestD) { bestD = d; best = k; }
    }
    const hint = best && bestD <= 3 ? `。是否想写 ${best}？` : '';
    return {
      ok: false, code: 'unknown',
      reason: `解析器（${parser}）不认识字段「${field}」${hint}`,
      suggestion: best && bestD <= 3 ? best : null,
    };
  }

  // ⑤ 认得了 → node 护栏只作警告
  //   ★ 这一维判的是**运行时 node 写白名单**（`setCameraParam` 那条路径，48 字段），
  //     它**不是**「宏层写了会不会被 macroToTimeline 消费」——两者是两条不同的写路径。
  //     所以措辞不能写成「写了不生效」：实测反例 `speed` 不在该白名单内，却被
  //     `macroToTimeline` 明确消费（speed: act.speed || ...），说它「不生效」是假话。
  const longName = hasOwnProp(MACRO_TO_NODE, field) ? MACRO_TO_NODE[field] : null;
  const guardKey = longName ? longName.split('.')[0] : field;
  const r = guard.checkCamParamKey(guardKey);
  if (r.ok) return { ok: true, warning: r.warning };
  if (recognizeOnly) return { ok: true, recognized: true, writable: true, note: r.reason };
  return {
    ok: true,
    warning: `「${field}」不在运行时 node 写白名单内（该白名单管 setCameraParam 运行时写路径）。`
      + `宏文本仍会写入 ${field}=，是否被 macroToTimeline 消费要按具体类型判——`
      + '这一维必须在播放器加载后用 checkCamParamForNode 对具体 node 验，宏文本层无此信息',
  };
}

// ============================================================
// 六、命令实现（纯函数）
// ============================================================

/** doc ls：列出可寻址节点 */
export function cmdLs(text, filterAddr) {
  const nodes = scanLines(text);
  let out = nodes;
  if (filterAddr) {
    const p = parseAddr(filterAddr);
    if (!p.ok) return { code: 2, stderr: p.reason + '\n' };
    out = locate(nodes, p);
    if (!out.length) return { code: 1, stderr: `找不到节点 ${filterAddr}\n` };
  }
  const lines = [];
  lines.push('地址'.padEnd(16) + '行'.padEnd(6) + '类型'.padEnd(14) + '关键参数');
  for (const n of out) {
    const keyParams = Object.entries(n.params).slice(0, 5).map(([k, v]) => `${k}=${v}`).join(' ');
    const type = n.kind === 'action' ? `${n.char}:${n.actionType}` : (n.cameraType || n.kind);
    lines.push(String(n.addr).padEnd(16) + String(n.lineIndex + 1).padEnd(6) + String(type).padEnd(14) + keyParams);
  }
  lines.push('');
  lines.push(`共 ${out.length} 个可寻址节点（行号是 1 基，供人定位；程序请用地址）`);
  return { code: 0, stdout: lines.join('\n') + '\n' };
}

/** doc get：读一个字段 */
export function cmdGet(text, addr) {
  const p = parseAddr(addr);
  if (!p.ok) return { code: 2, stderr: p.reason + '\n' };
  if (!p.field) return { code: 2, stderr: '缺少字段名。例：cam#0.azimuth\n' };
  const nodes = scanLines(text);
  const hit = locate(nodes, p);
  if (!hit.length) return { code: 1, stderr: `找不到节点 ${addr}\n` };
  if (hit.length > 1) {
    return { code: 1, stderr: `${addr} 命中 ${hit.length} 个节点（${hit.map((n) => n.addr).join(', ')}）。`
      + '请改用索引或 nid 寻址。\n' };
  }
  const n = hit[0];
  const nf = normalizeField(n.kind, p.field);
  if (!nf.ok) return { code: 2, stderr: nf.reason + '\n' };
  if (!(nf.key in n.params)) {
    const hint = nf.key !== p.field ? `（node 长名 ${p.field} 对应的宏键是 ${nf.key}）` : '';
    return { code: 1, stderr: `节点 ${n.addr}（第 ${n.lineIndex + 1} 行）没有字段 ${nf.key}${hint}`
      + `（该行现有：${Object.keys(n.params).join(' ') || '无'}）\n` };
  }
  return { code: 0, stdout: n.params[nf.key] + '\n' };
}

/**
 * 把原文按行拆开，**保留每行自己的行尾**。
 * `text.split(/(\r?\n)/)` 把分隔符留在数组里：第 i 行的正文是 parts[2i]，它自己的行尾是 parts[2i+1]。
 * 这样 `parts.join('')` 恒等于原文（逐字节），改一行不会动其它行的行尾。
 *
 * ★ 为什么不能用 `split(/\r?\n/)` + `join('\n')`：
 *   实测一份 CRLF 宏文件 `doc set` 一次后输出里 `\r` 数量归零 —— 内容比较「只变了 1 行」，
 *   字节上却是整篇重写。git diff 会把整个文件标成改动，等于把「行级原地编辑」的承诺废掉。
 */
function splitKeepEol(text) {
  const parts = text.split(/(\r?\n)/);
  return {
    lineCount: Math.ceil(parts.length / 2),
    lineAt: (i) => parts[i * 2],
    setLine: (i, s) => { parts[i * 2] = s; },
    join: () => parts.join(''),
    eolAt: (i) => parts[i * 2 + 1] || '',
  };
}

/**
 * doc set：写一个字段（行级原地编辑，返回新全文）
 *   opts.dryRun=true 时只算不写，stdout 报「第几行 旧值 → 新值」
 */
export function cmdSet(text, addr, rawValue, opts = {}) {
  const p = parseAddr(addr);
  if (!p.ok) return { code: 2, stderr: p.reason + '\n' };
  if (!p.field) return { code: 2, stderr: '缺少字段名。例：cam#0.azimuth 45\n' };

  const nodes = scanLines(text);
  const hit = locate(nodes, p);
  if (!hit.length) return { code: 1, stderr: `找不到节点 ${addr}\n` };
  if (hit.length > 1) {
    return { code: 1, stderr: `${addr} 命中 ${hit.length} 个节点（${hit.map((n) => n.addr).join(', ')}）。请改用索引或 nid 寻址。\n` };
  }
  const n = hit[0];

  const nf = normalizeField(n.kind, p.field);
  if (!nf.ok) return { code: 2, stderr: nf.reason + '\n' };
  const key = nf.key;

  const guardR = checkFieldForKind(n.kind, key);
  if (!guardR.ok) {
    let msg = `拒绝写入 ${addr}：${guardR.reason}`;
    if (guardR.suggestion) msg += `\n建议：是否想写 ${guardR.suggestion}？`;
    return { code: 1, stderr: msg + '\n' };
  }

  const v = valueToText(key, rawValue);
  if (!v.ok) return { code: 2, stderr: v.reason + '\n' };

  const doc = splitKeepEol(text);
  // ★ 用 fieldLines 定位到「该字段实际所在的那一行」：场景段是多行一节点
  //   （type=/weather=/time=/fog= 各占一行），只按 node.lineIndex 会永远改第一行。
  const targetLine = (n.fieldLines && n.fieldLines[key] !== undefined)
    ? n.fieldLines[key]
    : n.lineIndex;
  const oldLine = doc.lineAt(targetLine);
  // ★ 追加时用**宏键名**：用户写 `azimuth` 也要落成 `az=`，落成 `azimuth=` 解析器不认。
  const newLine = replaceParamInLine(oldLine, key, v.text);
  const oldVal = n.params[key];

  if (newLine === oldLine) {
    return { code: 0, stdout: `${addr} 已是 ${v.text}（未改动）\n` };
  }

  const aliasNote = key !== p.field ? `（${p.field} → 宏键 ${key}）` : '';
  const report = `${n.addr} 第 ${targetLine + 1} 行  ${key}${aliasNote}: `
    + `${oldVal === undefined ? '(缺省)' : oldVal} → ${v.text}`;
  if (opts.dryRun) {
    return { code: 0, stdout: '[dry-run] ' + report + '\n' };
  }
  doc.setLine(targetLine, newLine);
  return { code: 0, stdout: report + '\n', text: doc.join(), changed: true };
}

/**
 * doc unset：把一个字段从行里删掉，回到「解析器取缺省值」的状态。
 * ============================================================
 * 为什么必须有 unset（而不是让调用方自己改文本）：
 *   `get` / `set` / `unset` 是字段空间的完整写接口。缺 unset 时，Agent 清一个写错的参数
 *   只能重写整行，而重写整行正是本模块开头论证过的「会毁注释」的做法。
 *
 * ★ 三条边界（都是刻意的，不是没实现）：
 *   ① **绝不删行**。删掉一条镜头行会让其后所有 `cam#i` 地址整体前移，调用方手里的地址
 *      静默指向别的节点。行删不删是结构性编辑，属于另一类命令（须显式重映射 nid）。
 *      因此把某行唯一的参数删空只剩一行空白时，本命令保留该空行并明确告知。
 *   ② **护栏与 set 完全相同**。`nid` / `moves` 连删都不许：删 `nid` 让 attachTo/copyOf
 *      悬空，删 `moves` 会被导出重算补回，两者都属静默失效。
 *   ③ **不存在就报未改动**，退出码 0。幂等：重复 unset 不报错、不产生第二次改动。
 */
export function cmdUnset(text, addr, opts = {}) {
  const p = parseAddr(addr);
  if (!p.ok) return { code: 2, stderr: p.reason + '\n' };
  if (!p.field) return { code: 2, stderr: '缺少字段名。例：doc unset cam#0.lens\n' };

  const nodes = scanLines(text);
  const hit = locate(nodes, p);
  if (!hit.length) return { code: 1, stderr: `找不到节点 ${addr}\n` };
  if (hit.length > 1) {
    return { code: 1, stderr: `${addr} 命中 ${hit.length} 个节点（${hit.map((n) => n.addr).join(', ')}）。请改用索引或 nid 寻址。\n` };
  }
  const n = hit[0];

  const nf = normalizeField(n.kind, p.field);
  if (!nf.ok) return { code: 2, stderr: nf.reason + '\n' };
  const key = nf.key;

  const guardR = checkFieldForKind(n.kind, key);
  if (!guardR.ok) return { code: 1, stderr: `拒绝删除 ${addr}：${guardR.reason}\n` };

  if (!(key in n.params)) {
    return { code: 0, stdout: `${addr} 本来就没有 ${key}（未改动）\n` };
  }

  const doc = splitKeepEol(text);
  const targetLine = (n.fieldLines && n.fieldLines[key] !== undefined)
    ? n.fieldLines[key]
    : n.lineIndex;
  const oldLine = doc.lineAt(targetLine);
  const rm = removeParamFromLine(oldLine, key);
  if (!rm.ok) return { code: 1, stderr: `${n.addr} 第 ${targetLine + 1} 行：${rm.reason}\n` };

  const oldVal = n.params[key];
  const aliasNote = key !== p.field ? `（${p.field} → 宏键 ${key}）` : '';
  let report = `${n.addr} 第 ${targetLine + 1} 行  删除 ${key}${aliasNote}: ${oldVal} → (缺省)`;
  if (oldLine !== '' && rm.line.trim() === '') {
    report += '\n  注意：该行删空后只剩空白，已保留空行（CLI 不删行——删行会让后续 #i 地址整体前移）';
  }
  if (opts.dryRun) return { code: 0, stdout: '[dry-run] ' + report + '\n' };

  doc.setLine(targetLine, rm.line);
  return { code: 0, stdout: report + '\n', text: doc.join(), changed: true };
}

/**
 * doc check：只读校验。用 recognize 语义 —— 只问「解析器认不认识这个键」。
 * 不报「不可写」，因为不可写不等于写错：
 *   `nid` / `moves` 是合法内容（分别承载稳定 id 与 isMovement 标记），
 *   它们只是不该被 doc set 改动，在文件里存在是完全正常的。
 * 本检查真正的用途是抓**拼错的字段名**（如把 az 写成 azzimuth）——
 * 这类字节会被解析器静默丢弃，是宏文件里最常见的静默失效。
 */
export function cmdCheck(text) {
  const nodes = scanLines(text);
  const issues = [];
  let unknownCount = 0;
  for (const n of nodes) {
    for (const key of Object.keys(n.params)) {
      const r = checkFieldForKind(n.kind, key, { mode: 'recognize' });
      if (!r.ok) {
        unknownCount++;
        issues.push(`第 ${n.lineIndex + 1} 行 ${n.addr}：${key} — ${r.reason}`);
      }
    }
  }
  const lines = [];
  lines.push(`扫描 ${nodes.length} 个可寻址节点，发现 ${unknownCount} 处「解析器不认识」的字段`);
  if (issues.length) { lines.push(''); issues.forEach((s) => lines.push('  · ' + s)); }
  lines.push('');
  lines.push('说明：本检查判的是「这个键该段解析器认不认」。不认的键会被解析器静默丢弃，');
  lines.push('      也就是写了没有任何效果——这是宏文件里最常见的静默失效（拼写错、段放错）。');
  lines.push('      节点类型相关的拒死（TYPE_DEAD_FIELDS，如 cut 节点上的 rigParams）需要完整');
  lines.push('      node 对象，宏文本层无此信息 ⇒ 这一维必须在播放器加载后由 checkCamParamForNode 判。');
  return { code: unknownCount ? 1 : 0, stdout: lines.join('\n') + '\n', issueCount: unknownCount };
}
