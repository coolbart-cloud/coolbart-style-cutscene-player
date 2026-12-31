/**
 * local/_nid-group.mjs — 动作节点 nid 标记 + 双人汇流组（F1-F4）注入
 *
 * 设计定位（组C·local 正向路径补 nid 和汇流组标记）：
 *   三个 local 正向转换器（1→2 / 1→3 / 2→3）的产物原本不带 nid=，
 *   也不会自动产 type=group + subjects=A,B + 4 个副本 lane=1/2/3/4。
 *   本模块做**纯文本后处理**（不改动 translation-agent.js / cli-core.mjs /
 *   reverse-parse.js 等共享文件），在产物落地前追加：
 *
 *   ① nid：每个动作节点（宏动作行 / 分镜镜头行）追加 nid=n001/n002…（确定性递增，
 *     不用 Date.now+random，保证同输入同输出）。
 *   ② group+副本：双人对话/对峙时（两轨动作时间重叠且角色间距在汇流半径内），
 *     自动追加一条 type=group group=A,B subjects=A,B radius=8 dur=…
 *     + 四条 F1-F4 副本 cut 行（copyOf=来源动作nid lane=1/2/3/4）。
 *
 * 复用（不重写机位数学）：
 *   · 汇流候选检测 → js/converge-detect.mjs detectConvergeCandidates
 *   · F1-F4 副本计划 → js/combo-presets.mjs buildComboApplyLines
 *   · 宏 AST 解析   → js/macro-system.js parseMacroLanguage
 *
 * 只做加法：已有 nid= 的动作行不重复追加；已有 group/converge 镜头不重复注入。
 */

import { parseMacroLanguage } from '../../macro-system.js?v=202612292140';
import { defaultAnchorForShot } from '../../cinematic-grammar.js?v=202612292140';
import { detectConvergeCandidates, normalizeMacroPath, resolveTrackPosAt, resolveActiveNodeAt } from '../../converge-detect.mjs?v=202612292140';
import { buildComboApplyLines } from '../../combo-presets.mjs?v=202612292140';

/**
 * 确定性 nid 递增生成器：n001, n002, …（3 位零填充）。
 * 不用 Date.now()/Math.random()——转换器必须确定性（同输入同输出）。
 */
function makeNidCounter() {
  let i = 0;
  return () => `n${String(++i).padStart(3, '0')}`;
}

/**
 * 判断一行是否是宏动作行（在 [人物X] 块内）。
 * 格式：`0.5: wave dur=2 intensity=0.9 target=B`
 * 排除：空行、[区块]头、skin= 行、注释行（# 开头）。
 */
function isMacroActionLine(line) {
  return /^\d+(?:\.\d+)?:\s*\w+/.test(line) && !line.startsWith('[') && !line.startsWith('#');
}

/**
 * 判断一行是否已有 nid=。
 */
function hasNid(line) {
  return /\bnid\s*=\s*[\w-]+/.test(line);
}

/**
 * ① 宏文本后处理：给每个动作行追加 nid=nXXX（若尚无）。
 *
 * 逐行扫描，只在 [人物A]/[人物B]/… 块内处理动作行；
 * [场景]/[镜头]/[字幕] 块不动。
 *
 * @param {string} macroText 原始宏文本
 * @returns {string} 追加 nid 后的宏文本
 */
export function annotateMacroWithNids(macroText, notes = []) {
  if (!macroText || !String(macroText).trim()) return macroText;
  const lines = String(macroText).split('\n');
  // WP15 修复：LLM 分镜的 nid 常是「镜头级编号」，同一镜的 A/B 两个动作各拿一个相同的 nid
  // （如 A 的 walk 与 B 的 shake_head 都是 n001）。旧实现只给缺失行补号、不查重，导致
  // 播放器把后出现的重名节点改名为 n001-d1 并告警，稳定身份绑定被上游破坏。
  // 这里先收集全文件保留字（动作 nid + 副本 copyOf 引用），再按行序保证：
  //   · 第一次出现的 nid 保留；同名后续出现改名；
  //   · 缺失的 nid 由同一条生成器发号，跳过所有已存在/保留编号；
  //   · 同输入同输出（纯行序确定性，不依赖时间/随机）。
  const reserved = new Set();
  for (const line of lines) {
    for (const m of line.matchAll(/\bnid\s*=\s*([\w-]+)/g)) reserved.add(m[1]);
    for (const m of line.matchAll(/\bcopyOf\s*=\s*([\w-]+)/g)) reserved.add(m[1]);
  }
  let counter = 0;
  const usedNids = new Set();
  const nextFreshNid = () => {
    let id;
    do {
      counter += 1;
      id = `n${String(counter).padStart(3, '0')}`;
    } while (reserved.has(id) || usedNids.has(id));
    reserved.add(id);
    usedNids.add(id);
    return id;
  };
  let inCharacterBlock = false;
  let currentChar = '';
  return lines.map(line => {
    // 区块头检测：[人物X] 进入角色块；其他 [xxx] 退出
    const blockMatch = line.match(/^\[(人物[^\]]*|场景|镜头|字幕|特效)\]/);
    if (blockMatch) {
      inCharacterBlock = /^\[人物/.test(line);
      currentChar = inCharacterBlock ? String(blockMatch[1]).replace(/^人物\s*/, '') : '';
      return line;
    }
    // skin= 行（角色属性行）不是动作行，不追加 nid
    if (/^skin\s*=/.test(line.trim())) return line;
    if (!inCharacterBlock) return line;
    if (!isMacroActionLine(line)) return line;
    const nidMatch = line.match(/\bnid\s*=\s*([\w-]+)/);
    if (nidMatch) {
      const existing = nidMatch[1];
      if (!usedNids.has(existing)) {
        usedNids.add(existing);
        return line;
      }
      const replacement = nextFreshNid();
      notes.push(`动作节点 nid 重名：角色${currentChar || '?'} 的重复 nid=${existing} 已改为 ${replacement}`);
      return line.replace(/\bnid\s*=\s*[\w-]+/, `nid=${replacement}`);
    }
    return line + ` nid=${nextFreshNid()}`;
  }).join('\n');
}

/**
 * 第100轮 W4：解析某角色在 t 时刻的世界朝向（弧度，atan2(x,z) 口径，与 group.rotation.y 一致）。
 * 数据源是宏动作行的朝向槽位：face=（固定动作/预设朝向 facing）、face_start=/face_end=（移动动作
 * 起止双朝向，窗内按 dur 线性插值）。取「t 时刻或之前最近一条带朝向的动作」的值；全无 → 0（+Z，
 * 与引擎角色缺省 rotation.y 一致）。
 */
function facingOfCharAt(actions, t) {
  let face = 0;
  const list = (actions || [])
    .filter(a => a && Number.isFinite(a.time))
    .sort((a, b) => a.time - b.time);
  for (const a of list) {
    if (a.time > t + 1e-6) break;
    const s = Number.isFinite(a.startFacing) ? a.startFacing : null;
    const e = Number.isFinite(a.endFacing) ? a.endFacing : null;
    if (s != null || e != null) {
      const dur = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : 0;
      const p = (s != null && e != null && dur > 0) ? Math.min(1, Math.max(0, (t - a.time) / dur)) : 1;
      face = (s != null && e != null) ? (s + (e - s) * p) : (s != null ? s : e);
    } else if (Number.isFinite(a.facing)) {
      face = a.facing;
    }
  }
  return face;
}

/**
 * 第101轮 W5：解析某角色在 t 时刻的世界朝向 —— 支持 `face target=X`（面向某人）。
 *
 * 病灶：`face target=B` 解析产物是 { type:'face', target:'B' }（无数值朝向槽），
 *   旧 facingOfCharAt 只读 startFacing/endFacing/facing ⇒ 返回 0（+Z）⇒ 配方 solveAzimuth
 *   的「以人物朝向为基准」（第100轮 W4）拿到错误朝向，特写方位仍按旧轴基准。
 * 规则（按时间取 ≤t 的最近一条朝向语义）：
 *   1. 数值槽（face=/face_start/face_end）→ 原插值算法（逐位兼容旧行为）；
 *   2. face target=X（X 为角色 id）→ 以 t 时刻两人世界位置反解 atan2(dx,dz)
 *      （与 characters.js 的 rotation.y / 执行层 character_face 同口径；目标移动时按位置实时算）；
 *   3. 都无 → 0（与旧缺省一致）。
 * 纯函数：不修改 macro，零 IO。
 * @param {object} macro  parseMacroLanguage 结果
 * @param {string} charId 角色 id
 * @param {number} t 秒
 * @returns {number} 弧度（atan2(x,z) 口径）
 */
export function facingOfCharAtResolved(macro, charId, t) {
  if (!macro || !Array.isArray(macro.characters)) return 0;
  const ch = macro.characters.find(c => c && c.id === charId);
  if (!ch) return 0;
  const list = (ch.actions || [])
    .filter(a => a && Number.isFinite(a.time))
    .sort((a, b) => a.time - b.time);
  let face = 0;
  let numeric = false;
  let targetId = null;
  for (const a of list) {
    if (a.time > t + 1e-6) break;
    const s = Number.isFinite(a.startFacing) ? a.startFacing : null;
    const e = Number.isFinite(a.endFacing) ? a.endFacing : null;
    if (s != null || e != null) {
      const dur = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : 0;
      const p = (s != null && e != null && dur > 0) ? Math.min(1, Math.max(0, (t - a.time) / dur)) : 1;
      face = (s != null && e != null) ? (s + (e - s) * p) : (s != null ? s : e);
      numeric = true;
      targetId = null;
    } else if (Number.isFinite(a.facing)) {
      face = a.facing;
      numeric = true;
      targetId = null;
    } else if (a.type === 'face' && typeof a.target === 'string' && a.target && a.target !== charId) {
      targetId = a.target;
      numeric = false;
    }
  }
  if (numeric) return face;
  if (!targetId) return 0;
  const posOf = (id) => {
    const c = macro.characters.find(x => x && x.id === id);
    if (!c) return null;
    const nodes = (c.actions || []).map(a => ({
      time: a.time,
      duration: Number.isFinite(a.duration) ? a.duration : 2,
      type: a.type,
      path: a.path ? normalizeMacroPath(a.path) : undefined,
    }));
    try { return resolveTrackPosAt(nodes, c.position, t); } catch { return null; }
  };
  const sp = posOf(charId), tp = posOf(targetId);
  if (!sp || !tp) return 0;
  const dx = tp[0] - sp[0];
  const dz = tp[2] - sp[2];
  if (Math.hypot(dx, dz) < 1e-6) return 0;
  return Math.atan2(dx, dz);
}

/**
 * 第100轮 W6：extreme_wide 取景缺省修正（确定性后处理）。
 *
 * 病灶：生成器把 EXTREME_WIDE 的缺省视角渲染成「俯视」→ 宏行 view=high（机位抬高 +4.0 格），
 *   叠加 lens=wide_spatial（fov 78）后，角色主体的开场极远景里两人只占 11.2% 屏高（实测
 *   r100-W6 基线），观感等同空镜。修法：`cut shot=extreme_wide` 且 subject 是本宏里真实存在
 *   的角色时，view=high → view=level（保留 lens=wide_spatial——实测去 lens 会把另一角色挤出
 *   画幅，见 Temp/round100-repro/r100-W6nolens/W6combo）。
 * 只动「角色主体」的极远景；无角色（环境空镜 subject=center 等）的 view=high 不动；
 * 非 extreme_wide 不动。幂等：改后不再含 view=high 的极远景角色行。
 */
export function normalizeExtremeWideFraming(macroText) {
  if (!macroText || !String(macroText).trim()) return { text: macroText, changes: [] };
  let macro;
  try {
    macro = parseMacroLanguage(macroText);
  } catch {
    return { text: macroText, changes: [] };
  }
  const charIds = new Set((macro.characters || []).map(c => c && c.id).filter(Boolean));
  if (!charIds.size) return { text: macroText, changes: [] };
  const changes = [];
  const lines = String(macroText).split('\n');
  const out = lines.map(line => {
    const t = line.trim();
    if (!/^\d+(?:\.\d+)?:\s*cut\b/.test(t) || !/\bshot\s*=\s*extreme_wide\b/.test(t)) return line;
    const subj = t.match(/\bsubject\s*=\s*([\w-]+)/);
    if (!subj || !charIds.has(subj[1])) return line;      // 环境空镜不动
    if (!/\bview\s*=\s*high\b/.test(t)) return line;       // 非 high 不动（幂等 + 尊重 level/low）
    changes.push({ time: t.match(/^(\d+(?:\.\d+)?):/)[1], subject: subj[1] });
    return line.replace(/\bview\s*=\s*high\b/, 'view=level');
  }).join('\n');
  return { text: out, changes };
}

/**
 * 第100轮 W3：walk/run 镜随行（确定性后处理）。
 *
 * 病灶：切镜瞬间主体正在 walk/run、该镜无任何尾机位/关系参数时，camera_cut 用切点瞬时坐标
 *   hardCut 后钉死 → 主体走两步出画（实测第3镜 6.84–10.0s 空镜 3.15s）。执行层早有
 *   `relation=follows`（cameraCtrl.follow 持续跟随）通道，只是生成侧从不写。
 * 修法：对「subject 是角色、镜窗 [t, t+dur] 与该角色的 walk/run（位移 >0.5 格）有交集」的
 *   静态 cut 行追加 ` relation=follows`——机位保持切镜构图随人平移，不改景别/焦距。
 * 不动：汇流副本行（copyOf=，配方机位自管）、过肩镜（over=）、已带尾机位（az_end/dist_end/
 *   elev_end）、rig=、moves=、已声明 relation= 的行；无 dur 的镜不判（保守）。
 * 幂等：已带 relation= 的行跳过。
 */
export function autoFollowWalkCuts(macroText) {
  if (!macroText || !String(macroText).trim()) return { text: macroText, changes: [] };
  let macro;
  try {
    macro = parseMacroLanguage(macroText);
  } catch {
    return { text: macroText, changes: [] };
  }
  const movers = new Map();
  for (const ch of (macro.characters || [])) {
    const list = (ch.actions || [])
      .filter(a => a && (a.type === 'walk' || a.type === 'run') && Number.isFinite(a.time))
      .map(a => {
        const pts = normalizeMacroPath(a.path);
        let dist = 0;
        if (pts && pts.length > 1) {
          for (let i = 1; i < pts.length; i++) {
            dist += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
          }
        }
        return { t0: a.time, t1: a.time + (Number.isFinite(a.duration) ? a.duration : 2), dist };
      })
      .filter(m => m.dist > 0.5);
    if (list.length) movers.set(ch.id, list);
  }
  if (!movers.size) return { text: macroText, changes: [] };
  const changes = [];
  const lines = String(macroText).split('\n');
  const out = lines.map(line => {
    const t = line.trim();
    if (!/^\d+(?:\.\d+)?:\s*cut\b/.test(t) || t.startsWith('#')) return line;
    if (/\bcopyOf\s*=/.test(t)) return line;
    if (/\bover\s*=/.test(t)) return line;
    if (/\b(az_end|dist_end|elev_end)\s*=/.test(t)) return line;
    if (/\brig\s*=/.test(t)) return line;
    if (/\bmoves\s*=/.test(t)) return line;
    if (/\brelation\s*=\s*\w+/.test(t)) return line;
    const subj = t.match(/\bsubject\s*=\s*([\w-]+)/);
    if (!subj) return line;
    const moves = movers.get(subj[1]);
    if (!moves) return line;
    const tm = t.match(/^(\d+(?:\.\d+)?):/);
    const dm = t.match(/\bdur\s*=\s*([\d.]+)/);
    if (!tm) return line;
    const t0 = parseFloat(tm[1]);
    const t1 = t0 + (dm ? parseFloat(dm[1]) : 0);
    if (!Number.isFinite(t1) || t1 <= t0) return line;
    const hit = moves.some(m => m.t0 < t1 - 1e-6 && m.t1 > t0 + 1e-6);
    if (!hit) return line;
    changes.push({ time: t0, subject: subj[1] });
    return `${line} relation=follows`;
  }).join('\n');
  return { text: out, changes };
}

/**
 * 第100轮 W5：汇流副本 `dur=` 重定时为实际驻留（确定性后处理）。
 *
 * 病灶：applyRecipe 的副本 duration = 全尾段（group.time+D − 自身起，标注 2/1.5/1/0.5），
 *   而实播是后到压前（rank=100+lane），每刀只驻留到下一相机事件 → 实际 0.48/0.50/0.48/2.48，
 *   标注与画面不符。修法：每条 copyOf+lane 行的 dur= 改写为「下一相机事件时刻 − 本行时刻」
 *   （末条自然落到下一主轨 cut）。只改标注、不改播放排序（实测改 dur 不改变驻留）。
 * 只动带 copyOf= 且 lane= 的镜头行；主轨/动作/字幕行不动；无后继相机事件保持原值。
 * 幂等：与目标值差 <0.005 不改写。
 */
export function retimeLaneDurations(macroText) {
  if (!macroText || !String(macroText).trim()) return { text: macroText, changes: [] };
  let macro;
  try {
    macro = parseMacroLanguage(macroText);
  } catch {
    return { text: macroText, changes: [] };
  }
  // 会接管 activeCam 的节点时刻（group/converge 只是标记，不接管）
  const camTimes = (macro.camera || [])
    .filter(n => n && Number.isFinite(n.time) && n.type !== 'group' && n.type !== 'converge')
    .map(n => n.time)
    .sort((a, b) => a - b);
  const changes = [];
  const lines = String(macroText).split('\n');
  const out = lines.map(line => {
    const t = line.trim();
    if (!/^\d+(?:\.\d+)?:\s/.test(t) || t.startsWith('#')) return line;
    if (!/\bcopyOf\s*=\s*[\w-]+/.test(t) || !/\blane\s*=\s*\d+/.test(t)) return line;
    const tm = t.match(/^(\d+(?:\.\d+)?):/);
    if (!tm) return line;
    const t0 = parseFloat(tm[1]);
    if (!Number.isFinite(t0)) return line;
    const next = camTimes.find(x => x > t0 + 1e-6);
    if (!Number.isFinite(next)) return line;
    const newDur = Math.round((next - t0) * 100) / 100;
    if (!(newDur > 0)) return line;
    const dm = t.match(/\bdur\s*=\s*([\d.]+)/);
    if (dm) {
      const cur = parseFloat(dm[1]);
      if (Number.isFinite(cur) && Math.abs(cur - newDur) < 0.005) return line;
      changes.push({ time: t0, from: cur, to: newDur });
      return line.replace(/\bdur\s*=\s*[\d.]+/, `dur=${newDur}`);
    }
    changes.push({ time: t0, from: null, to: newDur });
    return `${line} dur=${newDur}`;
  }).join('\n');
  return { text: out, changes };
}

/**
 * ② 分镜文本后处理：给每个「镜头N (…s)：…」行尾部追加**本镜覆盖的动作卡清单**：
 *   单卡 `〔nid=n001〕`、多卡 `〔nid=n001+n003〕`。
 *
 * 【为什么是一份清单，不是一个 id】
 *   nid 是**动作卡**的身份键，不是镜头的身份键。一个镜头可以同时拍到多张卡
 *   （过肩镜 subject 与 over 同框、双人同框、入场两人同时走），只记一个 nid
 *   就等于「跨层引用不完整」。多卡用 `+` 连接——与唯一的下游读取口径一致：
 *   `storyboard_to_story.js:106` 的 `_nidTagRe` 把括号内按 `+`（含全角＋）切分、
 *   逐 id 成颗粒，其文件头 R1 明写 `n001` 与 `n001+n003` 走**同一条**解析路径。
 *   全仓没有第二处读 `〔nid=…〕`（已 grep 复核）。
 *
 * 【覆盖张数从哪里来】——不猜人名、不按中文动作词表硬匹配
 *   上游 `_storyToStoryboardCinematic`（translation-agent.js:875-888）把本镜所属编舞
 *   phase 的 `actions[]` 渲染成 `phaseName（A动作、B动作）`，每个动作渲染为
 *   `charLabel + 动作名`，`charLabel` 取自 `a.char`（cinematic-analyzer 只产 'A'/'B'）；
 *   而镜头与 phase 是**一一对应切分**的（`_phaseAlignedCameraPlan`，一 phase 一镜头）。
 *   所以 desc 里「带角色标签的动作 token 数」= 本镜覆盖的动作卡张数：
 *   token 即卡，`A指向、A点头` 是 2 张卡（同角色两个动作也各是一张卡，不按角色数数）。
 *
 * 【编号纪律】
 *   · 第 k 个**待标注**镜头的主 nid 仍是 n00k —— 与改前同一序列，单卡镜头逐字节不变。
 *   · 同一镜头第 2..N 张卡从「全部镜头主号段之后」继续取号，
 *     故新增的多卡取号**不会把任何镜头的主 nid 推乱**（旧编号零漂移）。
 *   · 取号只依赖行序与 token 序，不依赖对象遍历顺序。
 *
 * 【放行尾为什么安全】
 *   分镜行最后一段是轨迹段（`→` 之后），`parseShotLine` 的 fmt=4/3/2 都把行尾并入
 *   trajectory，而 dimSrc = 视角+角度+距离+描述、**排除 trajectory**
 *   （translation-agent.js:1395），故不改动景别/距离/器械/调度解析。
 *   注意：这一说法只对「带 → 的行」成立——不带 → 的行行尾落在 desc 段，
 *   但标注是纯 ASCII `〔nid=nNNN〕`，不含任何中文词表词，落 desc 也不改变解析结果。
 *
 * @param {string} storyboardText 原始分镜文本
 * @returns {string} 追加覆盖清单后的分镜文本
 */
export function annotateStoryboardWithNids(storyboardText) {
  if (!storyboardText || !String(storyboardText).trim()) return storyboardText;
  const lines = String(storyboardText).split('\n');

  // ① 先按出现顺序挑出待标注的镜头行：第 k 个待标注镜头 → 主 nid n00k（改前同一分配）。
  //    已带清单的行原样保留（幂等：单卡/多卡两种形态都算已标注，不叠加、不重编号）。
  const pending = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!/^\s*镜头\s*\d+\s*[（(]/.test(line)) continue;   // 非镜头行不动
    if (/〔nid=n\d+(?:\+n\d+)*〕/.test(line)) continue;     // 已有清单 → 幂等跳过
    pending.push({ at: i, extra: Math.max(0, countShotCards(line) - 1) });
  }
  if (!pending.length) return storyboardText;   // 无镜头行 / 全已标注 ⇒ 逐字节原样

  // ② 取号：先按序发完所有镜头的主号（n001..n00K），再按行序补发多卡号的尾巴号段。
  //    单卡输入时尾巴号段一次都不会被取用 ⇒ 与改前逐字节一致。
  const nextNid = makeNidCounter();
  const mainIds = pending.map(() => nextNid());
  const out = lines.slice();
  for (let k = 0; k < pending.length; k++) {
    const ids = [mainIds[k]];
    for (let e = 0; e < pending[k].extra; e++) ids.push(nextNid());
    out[pending[k].at] = out[pending[k].at] + ` 〔nid=${ids.join('+')}〕`;
  }
  return out.join('\n');
}

/**
 * 取分镜行的「描述及其后」区段（动作卡清单只可能出现在这里）。
 * 四段/三段格式（`景别·视角 | 距离 | 描述 → 轨迹`）取第 2 个 `|` 之后；
 * 二段格式（`景别 | 描述 → 轨迹`）取第 1 个 `|` 之后；无 `|` 则取整行。
 * @param {string} line
 * @returns {string}
 */
function descRegionOf(line) {
  const pipes = [];
  for (let i = 0; i < line.length; i++) if (line[i] === '|') pipes.push(i);
  if (pipes.length >= 2) return line.slice(pipes[1] + 1);
  if (pipes.length === 1) return line.slice(pipes[0] + 1);
  return line;
}

/**
 * 数本镜覆盖的动作卡张数。
 *
 * 一个动作卡 token = `（`/`(`/`、` 之后紧跟**上游给定的角色标签 A|B**，再接动作名。
 * 标签来自 `a.char`（上游渲染，不是从文本猜人名）；因此这里不依赖任何角色名/动作词表。
 * 数不到 token（该行 desc 没有动作清单枚举）返回 0，由调用方按「1 张卡」处理——
 * 这与改前把整行当一张卡的口径一致，不是兜底数值。
 *
 * @param {string} line 分镜镜头行
 * @returns {number} token 数（0 = 行内没有动作枚举）
 */
function countShotCards(line) {
  const desc = descRegionOf(line);
  // 每次新建正则：带 g 的 RegExp 有 lastIndex 状态，复用会跨行漏匹配
  const re = /[（(、]\s*([AB])([^\s（(）、，,→|]+)/g;
  let n = 0;
  while (re.exec(desc) !== null) n++;
  return n;
}

/**
 * 取某轨在 atTime 正在进行的那个动作节点（节点对象本身，含 nodeId）。
 * 实现单源在 js/converge-detect.mjs（CLI 与本转换器共用），本处只做 track→nodes 的适配。
 * @returns {object|null}
 */
function activeNodeOn(track, atTime) {
  return resolveActiveNodeAt(track ? track.nodes : null, atTime);
}

/**
 * 取某轨在 atTime 正在进行的动作时长（叠层分母 D）。
 * 与 cli-core.mjs:491-500 同口径。
 */
function activeDurOn(track, atTime) {
  const node = activeNodeOn(track, atTime);
  return node ? node.duration : null;
}

/**
 * 取某轨在 atTime 正在进行的动作 nid（副本 copyOf 的候选）。
 * 节点存在但未标注 nid（nodeId 缺失）时返回 null——由调用方按「缺源」显式处理。
 */
function activeNidOn(track, atTime) {
  const node = activeNodeOn(track, atTime);
  return (node && node.nodeId) ? node.nodeId : null;
}

/**
 * 第91轮：同刻作者 cut 优先——副本行继承作者镜头规格。
 *
 * 【问题】注入器为汇流窗口追加的 F1-F4 副本行带配方静态算出的 dist/fx/fov；
 *   buildMacro 的 camOrder 同刻按 lane 排序（副本 lane≥1 排在作者 lane=0 之后），
 *   播放期 _orderCameraEvents 又把副本定级 rank=100+lane（永远压过普通镜头 rank=50）
 *   ⇒ 同刻执行层最后写入的是副本机位，把作者显式写的镜头覆盖掉
 *   （fight_30 39.5：作者 ots_close 应得 fov≈20.29，实测被 lane1 副本 18.74 覆盖）。
 *   实测换行序无效（buildMacro 与 _orderCameraEvents 各自重排）⇒ 只能在数据层让副本
 *   服从作者同刻镜头。
 *
 * 【规则】副本行同刻（±0.01s，即 [0,1) 秒同一时刻）在 [镜头] 块内存在作者 cut/shot 行
 *   （无 copyOf=；作者行自带 lane= 不作排除——normalizeOrphanLaneLines 会剥离它）时：
 *   继承作者该行的镜头规格参数（shot=/subject=/over=/view=/support=/anchor=/az=/dist=/fx=/fov=/lens=
 *   原样取作者行），剥离副本自带的构图覆盖，保留副本身份与节奏（copyOf=/lane=/dur=，
 *   以及作者行没有的 rig=）；作者行的 lane=/dur= 不进副本。无同刻作者行 ⇒ 原样返回（零回归）。
 *
 * @param {string} line 副本 cut 行
 * @param {string} macroText 注入前宏文本（含作者 [镜头] 块）
 * @returns {string} 继承后的副本行，或原行
 */
function _inheritAuthoredShotForCopy(line, macroText) {
  const m = String(line).match(/^\s*(\d+(?:\.\d+)?)\s*:\s*(cut|shot)\b(.*)$/);
  if (!m) return line;
  const t = parseFloat(m[1]);
  const kind = m[2];
  const ownParams = m[3] || '';
  if (!/\bcopyOf=/.test(ownParams)) return line; // 只处理副本行

  // 找作者同刻镜头行：在 [镜头] 块内、无 copyOf=、lane 非正数（非副本标记）、带 shot=
  // 同刻多条作者行时取文件顺序最后一条（无注入时它最后执行、即作者意图的上屏镜头）。
  let section = null;
  let authorParams = null;
  for (const raw of String(macroText).split('\n')) {
    const tl = raw.trim();
    if (/^\[[^\]]+\]$/.test(tl)) { section = tl; continue; }
    if (section !== '[镜头]') continue;
    if (!tl || tl.startsWith('#') || tl.startsWith('//')) continue;
    const lm = tl.match(/^(\d+(?:\.\d+)?)\s*:\s*(cut|shot)\b(.*)$/);
    if (!lm) continue;
    if (/\bcopyOf=/.test(lm[3])) continue;
    if (Math.abs(parseFloat(lm[1]) - t) > 0.01) continue;
    if (!/\bshot=/.test(lm[3])) continue;
    authorParams = lm[3].trim();
  }
  if (!authorParams) return line;

  // 作者规格参数原样继承；副本自身节奏/身份参数保留（dur/copyOf/lane/rig）。
  // 作者行里的 lane=/dur= 是作者镜头自己的属性，不进副本（副本有自己的 lane 与 dur）。
  const authorTokens = authorParams.split(/\s+/).filter(tk => tk && !/^(lane|dur|copyOf)=/.test(tk));
  const ownTokens = ownParams.trim().split(/\s+/).filter(Boolean);
  const ownRig = ownTokens.find(tk => /^rig=/.test(tk));
  const ownDur = ownTokens.find(tk => /^dur=/.test(tk));
  const ownCopy = ownTokens.find(tk => /^copyOf=/.test(tk));
  const ownLane = ownTokens.find(tk => /^lane=/.test(tk));
  const authorHasRig = authorTokens.some(tk => /^rig=/.test(tk));

  let out = `${m[1]}: ${kind} ${authorTokens.join(' ')}`;
  if (ownDur) out += ` ${ownDur}`;
  if (ownCopy) out += ` ${ownCopy}`;
  if (ownLane) out += ` ${ownLane}`;
  if (ownRig && !authorHasRig) out += ` ${ownRig}`;
  return out;
}

/**
 * ③ 宏文本后处理：双人重叠窗口自动追加 group 主行 + F1-F4 副本行。
 *
 * 流程：
 *   a. parseMacroLanguage 解析已标注 nid 的宏文本 → AST
 *   b. 建 tracks（角色 id/position/nodes），跑 detectConvergeCandidates
 *   c. 对每个候选，逐成员取「c.time 正在进行的动作 nid」组成 sourceNodes{lead,support}，
 *      调 buildComboApplyLines 拿 groupLine + copyLines（缺源 lane 显式标 sourceMissing）
 *   d. groupLine 补 subjects=A,B（任务要求 type=group + subjects=A,B）
 *   e. 把新镜头行按时间排序插入 [镜头] 块
 *
 * 幂等：已有 group/converge 镜头的窗口不重复注入（detectConvergeCandidates 内置去重）。
 *
 * @param {string} macroText 已标注 nid 的宏文本
 * @returns {string} 追加 group+副本行后的宏文本
 */
export function injectGroupCopiesIntoMacro(macroText, opts = {}) {
  if (!macroText || !String(macroText).trim()) return macroText;

  let macro;
  try {
    macro = parseMacroLanguage(macroText);
  } catch {
    return macroText; // 解析失败不破坏原产物
  }

  // WP35-01 / WP35-02：默认保护作者精排镜头段落（可显式传 authorCutPolicy:'legacy' 恢复旧行为）。
  //   原设计本意：自动汇流是给“未排镜头/只有零散镜头”的段落补多机位正反打，不应改写作者已排好的密集切镜。
  //   局部密度判据：候选窗 [time, time+duration] 前后各 0.65s 邻域内作者非副本切镜（非 lane 副本）≥3 个 ⇒ 视为作者已精排，整窗跳过。
  //   实证边界：精排首片 bride25 全部 12 个候选窗邻域手排切点 ≥3；fight_30 的 6 个候选窗全部 ≤2（不误伤其正常四拍注入）。
  const authorCutPolicy = opts.authorCutPolicy !== undefined ? opts.authorCutPolicy : 'protect';
  const authoredCuts = (macro.camera || [])
    .filter(m => m && !m.copyOf && (m.type === 'cut' || m.type === 'shot') && !(Number(m.lane) > 0) && Number.isFinite(m.time))
    .map(m => m.time)
    .sort((a, b) => a - b);
  const isAuthorDirectedWindow = (c) => {
    if (authorCutPolicy !== 'protect' || !authoredCuts.length) return false;
    const inWin = authoredCuts.filter(t => t >= c.time - 0.65 && t <= c.time + c.duration + 0.65).length;
    return inWin >= 3;
  };

  // 建 tracks（与 cli-core.mjs:457-473 同口径）
  const tracks = (macro.characters || [])
    .filter(c => c.visible !== false)
    .map(c => ({
      id: c.id,
      position: c.position,
      nodes: (c.actions || []).map(a => ({
        time: a.time,
        duration: Number.isFinite(a.duration) ? a.duration : 2,
        type: a.type,
        nodeId: a.nodeId,
        position: a.position || undefined,
        path: a.path ? normalizeMacroPath(a.path) : undefined,
      })),
    }));

  if (tracks.length < 2) return macroText; // 单人片不汇流

  // 现有 group/converge 镜头 → 幂等去重
  // 【第122轮·根因二号】旧口径只看「group 声明存在」就跳过 ⇒ LLM/人写了 group 但没写（或写丢了）
  //   副本行的宏永远得不到补全，汇流图 F1-F4 空。新口径：窗口内**已带源副本行（≥2 条 copyOf）**
  //   才算齐全、才幂等跳过；不齐全的窗口仍作为注入候选，但**只补副本行、不重复插 group 行**。
  const existingGroups = (macro.camera || [])
    .filter(n => n.type === 'group' || n.type === 'converge')
    .map(n => {
      const gStart = Number.isFinite(n.time) ? n.time : 0;
      const gEnd = gStart + (Number.isFinite(n.duration) ? n.duration : 2);
      const copyCount = (macro.camera || []).filter(m => m.copyOf
        && Number.isFinite(m.time) && m.time >= gStart - 1e-6 && m.time <= gEnd + 1e-6).length;
      return { group: n.group, time: n.time, duration: n.duration, complete: copyCount >= 2 };
    });
  const completeGroups = existingGroups
    .filter(g => g.complete)
    .map(({ group, time, duration }) => ({ group, time, duration }));

  const candidates = detectConvergeCandidates(tracks, { existingGroups: completeGroups });
  if (!candidates.length) return macroText;

  // 对每个候选生成 groupLine + copyLines
  const byId = new Map(tracks.map(t => [t.id, t]));
  const newLines = [];
  for (const c of candidates) {
    // WP35-01：作者已精排覆盖的窗口不再机械注入汇流组/副本（从根源消除手排 38 刀被冲成 74 刀）。
    if (isAuthorDirectedWindow(c)) continue;

    const mIds = c.group.split(',').map(s => s.trim()).filter(Boolean);
    const members = mIds.map(id => {
      const tr = byId.get(id);
      const pos = tr ? resolveTrackPosAt(tr.nodes, tr.position, c.time) : null;
      return { id, x: pos ? pos[0] : 0, z: pos ? pos[2] : 0, duration: activeDurOn(tr, c.time) };
    });
    // 每个成员各取一次「c.time 正在进行的动作 nid」，按角色名组源动作表（第48轮·2→3 分配维度）。
    // lead = 候选首位成员、support = 次位成员（与 buildComboApplyLines 的 charA/charB 同序）。
    // 取不到 nid 的成员留 null：对应 lane 的 copyOf 会是 null + sourceMissing，绝不跨角色回落。
    const sourceNodes = {
      lead: activeNidOn(byId.get(mIds[0]), c.time),
      support: mIds.length > 1 ? activeNidOn(byId.get(mIds[1]), c.time) : null,
    };
    // R4：顺序覆盖切片只在「末片」注入 F1–F4 同刻副本。
    //   判据：lead 当前源动作之后紧邻（间隔 < 2.5s）还存在同类型、同时长的下一片动作
    //   ⇒ 本窗口是前片，跳过；等扫描到末片 nid 时再生成唯一一组 group + 副本。
    if (sourceNodes.lead) {
      const leadNodes = (byId.get(mIds[0])?.nodes || []);
      const cur = leadNodes.find(n => n.nodeId === sourceNodes.lead);
      if (cur && Number.isFinite(cur.time)) {
        const curDur = Number.isFinite(cur.duration) ? cur.duration : 2;
        const hasNextSlice = leadNodes.some(n =>
          n.nodeId !== cur.nodeId && n.type === cur.type
          && Number.isFinite(n.time) && n.time > cur.time + 1e-6 && n.time - cur.time <= curDur + 0.8
          && Math.abs((Number.isFinite(n.duration) ? n.duration : 2) - curDur) <= 0.05);
        if (hasNextSlice) continue;
      }
    }
    // 第100轮 W4：各角色在候选时刻的世界朝向（face=/face_start/face_end 解析，缺省 0）。
    // ★ 第101轮 W5：改用 facingOfCharAtResolved —— 识别 `face target=X`（按两人 t 时刻位置
    //   反解世界朝向）；数值槽路径与原 facingOfCharAt 同算法。
    const facings = {
      lead: facingOfCharAtResolved(macro, mIds[0], c.time),
      support: mIds.length > 1 ? facingOfCharAtResolved(macro, mIds[1], c.time) : 0,
    };
    // 两成员都没有 nid → 这一窗口无任何真实来源可指，不注入（与改前「无 nid 不注入」同口径）。
    if (!sourceNodes.lead && !sourceNodes.support) continue;

    // ★ 第101轮 W3（E3）：组窗上界 = 该候选时刻之后最近一条主轨 cut/shot（无 copyOf）。
    //   副本行不得越过作者主轨下一切点继续抢画面。
    const nextMainCut = (() => {
      let min = null;
      for (const cm of (macro.camera || [])) {
        if (!cm || !Number.isFinite(cm.time) || cm.time <= c.time + 1e-6) continue;
        if (cm.copyOf) continue;
        if (cm.type !== 'cut' && cm.type !== 'shot') continue;
        if (min == null || cm.time < min) min = cm.time;
      }
      return min;
    })();
    const combo = buildComboApplyLines({ candidate: c, members, sourceNodes, facings, windowEnd: nextMainCut });
    // groupLine 补 subjects=A,B（任务要求）
    let groupLine = combo.groupLine.replace(
      /^(\d+(?:\.\d+)?:\s*group\s+group=[\w,]+)/,
      (m, head) => `${head} subjects=${c.group}`
    );
    // WP15 降级修复：自动注入的汇流组补确定性稳定身份 convergeId。
    // 旧实现 group 行只有 group/subjects/radius/dur，导入后 node.convergeId 为空：
    //   · 单组工程的 coverage/schedule 阶段无法从投影解析唯一汇流组，直接 converge-id-required；
    //   · 多组工程跳过原因里也列不出可选组（availableConvergeIds 为空）。
    // 编号由组窗口起点与成员派生（同输入同输出），并避开文本里已有的 convergeId。
    {
      const baseCid = `g-${Math.round(c.time * 100)}-${mIds.join('')}`;
      const existingCids = new Set([...String(macroText).matchAll(/\bconvergeId=([\w-]+)/g)].map(m => m[1]));
      let cid = baseCid;
      let suffix = 2;
      while (existingCids.has(cid)) cid = `${baseCid}-${suffix++}`;
      groupLine = `${groupLine} convergeId=${cid}`;
    }
    // 【第122轮·根因二号】窗口已有 group 声明（只是副本不全）⇒ 只补副本行，不重复插 group 行。
    //   判定用「交集 ≥ 候选窗长一半」（与 converge-detect.mjs 同一轮放宽的口径一致），
    //   手写 group 常从窗口中段起，完全覆盖判定会漏。
    const cSpan = Math.max(c.duration, 1e-6);
    const covered = existingGroups.some(g => {
      const gMembers = String(g.group || '').split(',').map(s => s.trim()).sort().join(',');
      const cMembers = c.group.split(',').map(s => s.trim()).sort().join(',');
      if (gMembers !== cMembers) return false;
      const gStart = Number.isFinite(g.time) ? g.time : 0;
      const gEnd = gStart + (Number.isFinite(g.duration) ? g.duration : 2);
      const overlap = Math.min(c.time + c.duration, gEnd) - Math.max(c.time, gStart);
      return overlap >= cSpan * 0.5;
    });
    // 【第122轮·根因三号】缺源 lane 的行不再照出。combo-presets 旧口径「行照出不带 copyOf=，
    //   保住四拍节奏」与第120/121轮口径冲突：这种行落库即占机位轨的指令卡（琥珀警示），
    //   且会被 normalizeOrphanLaneLines 剥离——产了也活不成，还制造告警噪音。缺源 = 该 lane
    //   此刻没有真实来源动作，产一张假镜头卡是发明语义。不产，记账进 console（skipped 已带明细）。
    const missingLanes = new Set((combo.skipped || []).map(s => String(s.lane)));
    // 【第123轮·不动点修正】副本行幂等键 = (copyOf, lane)：同一源动作拷进同一条机位轴
    //   两份必然是缺陷，任何形态的重跑都不得再产。此前唯一去重手段是「窗口内 ≥2 条 copyOf
    //   算齐全」，但副本行的 time 取源动作时刻、group 窗可短至 dur=0.5 ⇒ 窗内按时圈副本
    //   结构性圈不全（实测 3 个窗只圈进 1 条）⇒ 每轮重注入重复副本（预设宏二跑 56→64）。
    //   按键过滤后，注入产物自身成为管线不动点：齐全误判再触发候选，键已存在 ⇒ 零新增。
    //   真缺副本（lane 缺 / 源动作换了 nid）键不在集合里 ⇒ 照补，第122轮「补全缺失」语义不变。
    const existingCopyKeys = new Set(
      (macro.camera || [])
        .filter(m => m.copyOf)
        .map(m => `${m.copyOf}|${Number.isFinite(m.lane) ? m.lane : 0}`)
    );
    const isDupCopy = (line) => {
      const c = line.match(/\bcopyOf=([\w-]+)/);
      if (!c) return false;
      const l = line.match(/\blane=(\d+)/);
      return existingCopyKeys.has(`${c[1]}|${l ? Number(l[1]) : 0}`);
    };
    const rawCopyLines = missingLanes.size
      ? combo.copyLines.filter(l => {
          const m = l.match(/\blane=(\d+)/);
          return !(m && missingLanes.has(m[1]));
        })
      : combo.copyLines;
    // 第91轮：同刻同主体/过肩者的作者 cut 优先——配方副本行（OVER_SHOULDER 全景档 +
    //   注入前位置反推的 dist/fx/fov）在 camOrder 里 lane 更高 ⇒ 最后生效，会把预设
    //   作者写的 ots_close 近景档覆盖掉（fight_30 39.5 实测 fov 18.74 而非 20.29；
    //   cinematic_conversation 4s 副本 fov 38.31 覆盖 ots_close）。同刻同 subject+over
    //   的作者 cut 存在时，副本行继承作者镜头规格（保 copyOf/lane/dur，动态求解）。
    const copyLines = rawCopyLines.map(l => _inheritAuthoredShotForCopy(l, macroText));
    const freshCopyLines = copyLines.filter(l => !isDupCopy(l));
    const dupCount = copyLines.length - freshCopyLines.length;
    if (dupCount > 0) {
      console.warn(`[nid-group] 副本行按 (copyOf,lane) 键去重：跳过 ${dupCount} 条已存在副本`);
    }

    // WP35-02：仅保留原有 missingLanes 缺源过滤与去重结果；若一组一条有效副本都没产，则不写孤立 group 行、不刷缺源噪音。
    const finalCopyLines = freshCopyLines;
    if (finalCopyLines.length === 0) continue;
    if (missingLanes.size) {
      console.warn(`[nid-group] 缺源 lane 不产副本行：${[...missingLanes].join(',')}（sourceMissing）`);
    }
    if (covered) {
      newLines.push(...finalCopyLines);
    } else {
      // 未覆盖窗（无 group 声明）：group 行照插一次 ⇒ 下一轮 covered=true，天然收敛。
      newLines.push(groupLine, ...finalCopyLines);
    }
  }

  if (!newLines.length) return macroText;

  // 把 newLines 按时间排序插入 [镜头] 块
  return insertCameraLines(macroText, newLines);
}

/**
 * 把若干新镜头行按时间合并进现有 [镜头] 块，保持时间有序。
 *
 * 不重新序列化整个宏——只动 [镜头] 块内部的行顺序，
 * [场景]/[人物]/[字幕] 块逐字节保留。
 */
function insertCameraLines(macroText, newLines) {
  const lines = String(macroText).split('\n');
  // 找 [镜头] 块
  let camStart = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\[镜头\]/.test(lines[i].trim())) { camStart = i; break; }
  }
  if (camStart < 0) return macroText; // 无镜头块（异常），原样返回

  // 找镜头块结束（下一个 [xxx] 头、# 注释行、或 EOF）
  let camEnd = lines.length;
  for (let i = camStart + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (/^\[[^\]]+\]/.test(t)) { camEnd = i; break; }
    // # 开头的诊断注释行是宏产物尾部的翻译诊断，不属于镜头块
    if (/^#/.test(t)) { camEnd = i; break; }
  }

  // 现有镜头行（跳过空行）
  const existingCamLines = lines.slice(camStart + 1, camEnd).filter(l => l.trim());
  const allCamLines = [...existingCamLines, ...newLines];

  // 按行首时间排序
  const timeOf = (line) => {
    const m = line.match(/^(\d+(?:\.\d+)?)\s*:/);
    return m ? parseFloat(m[1]) : 0;
  };
  allCamLines.sort((a, b) => timeOf(a) - timeOf(b));

  // 重组
  const head = lines.slice(0, camStart + 1);
  const tail = lines.slice(camEnd);
  return [...head, ...allCamLines, ...tail].join('\n');
}

// ════════════════════════════════════════════════════════════════════════════
// 【第121轮】孤 lane 规范化 —— 播放器第120轮统一口径的生成侧对齐
// ════════════════════════════════════════════════════════════════════════════
/**
 * normalizeOrphanLaneLines(macroText) → { text, warnings }
 *
 * 口径来源（第119/120轮裁决，契约 31 §2.6）：
 *   `lane=` 是机位泳道号，**只允许出现在副本行**（与 `copyOf=` 同行，F1–F4 机位卡来源）。
 *   镜头指令（无 copyOf）带 lane 1~4 = 数据瑕疵：占机位轨、不参与成片取景，
 *   播放器导入时标琥珀警示（js/cut-player.js 导入告警 `instr_on_copy_lane`）。
 *
 * 本函数在**生成侧**把这类行规范化：剥离 `lane=N`，镜头降级为相机轴指令（lane 省略），
 * 镜头本身参与成片；机位指定意图经 warnings 通道告知（正确表达 = 汇流组：group 父镜头
 * + 4 条 copyOf+lane 副本行）。lane=0 是显式相机轴声明，合法，原样保留。
 *
 * 为什么剥离而不是拒收/补 copyOf：拒收会让整个 LLM 产物降级到本地链（质量损失大于
 * 一条镜头的机位号）；补 copyOf 无源可指（副本必须指向已存在的动作节点 nid）。
 * 剥离是唯一能让「画面拍出来」且不发明语义的修复。
 *
 * 消费方：server.mjs api 成功分支注入链（第118轮链路第4步）与
 *   js/converters/local/story_to_macro.js 本地全链（两处同源，第118轮等价性约束）。
 *
 * @param {string} macroText 宏语言全文
 * @returns {{text: string, warnings: Array<{line:string,time:number,type:string,key:string,reason:string,detail:string}>}}
 */
export function normalizeOrphanLaneLines(macroText) {
  const warnings = [];
  if (typeof macroText !== 'string' || !macroText.trim()) {
    return { text: macroText, warnings };
  }
  const lines = macroText.split('\n');
  let section = null;
  const out = lines.map((line) => {
    const t = line.trim();
    if (/^\[.+\]$/.test(t)) { section = t; return line; }
    if (section !== '[镜头]' || !t || t.startsWith('#') || t.startsWith('//')) return line;
    if (!/^\d+(?:\.\d+)?\s*:/.test(t)) return line;          // 只认「时间: 类型 参数」镜头行
    if (/\bcopyOf\s*=/.test(t)) return line;                  // 副本行合法，lane 属于它
    const m = t.match(/\blane\s*=\s*(\d+)\b/);
    if (!m) return line;
    const lane = parseInt(m[1], 10);
    if (lane <= 0) return line;                               // lane=0 显式相机轴声明，合法
    const fixed = t.replace(/\s*\blane\s*=\s*\d+\b/g, '').replace(/ {2,}/g, ' ').replace(/ $/, '');
    const timeMatch = t.match(/^(\d+(?:\.\d+)?)\s*:/);
    const typeMatch = t.match(/^\d+(?:\.\d+)?\s*:\s*([A-Za-z_]+)/);
    warnings.push({
      line: `（镜头行）${t}`,
      time: timeMatch ? parseFloat(timeMatch[1]) : 0,
      type: typeMatch ? typeMatch[1] : 'cut',
      key: 'lane',
      reason: 'orphan_lane_stripped',
      detail: `lane=${lane} 没有与 copyOf= 同行（不是机位副本行），已剥离降级为相机轴指令——镜头本身可拍；机位指定请用汇流组（group 父镜头 + copyOf+lane 副本行）表达`,
    });
    return line.replace(t, fixed);
  });
  return { text: out.join('\n'), warnings };
}

/**
 * 第101轮 W6：缺省锚点补齐（确定性后处理，供不经翻译生成器的入口复用：IR/旧 LLM/投递链）。
 *
 * 病灶：translation-agent（W2）会给生成行写 anchor=，但 macro-ir 直出 / 旧 /api/convert LLM 链 /
 *   手写与预设宏的「角色主体 cut/shot」行没有 anchor ⇒ 镜头退回 SHOT_LOOK_HEIGHT 高度近似。
 * 规则：仅 [镜头] 块内 cut/shot 行；subject=X 且 X 是本宏人物段真实角色 id（不含 center）；
 *   行内无 anchor=；shot= 可经 defaultAnchorForShot（W1 单一真源）识别 → 行尾追加 anchor=<id>。
 * 不动：subject=center / 无 subject / orbit/move/follow / 已有 anchor= / 非法或未知景别（交 W4 告警）。
 * 幂等：二次调用 0 改动。解析失败原样返回。
 * @param {string} macroText
 * @returns {{text:string, changes:Array<{time:number,subject:string,anchor:string}>}}
 */
export function applyDefaultAnchors(macroText) {
  if (!macroText || !String(macroText).trim()) return { text: macroText, changes: [] };
  let macro;
  try { macro = parseMacroLanguage(macroText); } catch { return { text: macroText, changes: [] }; }
  const charIds = new Set((macro.characters || []).map(c => c && c.id).filter(Boolean));
  if (!charIds.size) return { text: macroText, changes: [] };
  const changes = [];
  let inCamera = false;
  const out = String(macroText).split('\n').map(line => {
    const t = line.trim();
    if (/^\[.+\]$/.test(t)) { inCamera = /^\[镜头\]$/.test(t); return line; }
    if (!inCamera || !t || t.startsWith('#') || t.startsWith('//')) return line;
    const m = t.match(/^(\d+(?:\.\d+)?):\s*(cut|shot)\b(.*)$/);
    if (!m) return line;
    if (/\banchor\s*=/.test(t)) return line;
    const subj = t.match(/\bsubject\s*=\s*([\w-]+)/);
    if (!subj || !charIds.has(subj[1])) return line;
    const shot = t.match(/\bshot\s*=\s*([^\s,;]+)/);
    if (!shot) return line;
    const a = defaultAnchorForShot(shot[1]);
    if (!a) return line;
    changes.push({ time: parseFloat(m[1]), subject: subj[1], anchor: a });
    return `${line.replace(/\s+$/, '')} anchor=${a}`;
  }).join('\n');
  return { text: out, changes };
}
