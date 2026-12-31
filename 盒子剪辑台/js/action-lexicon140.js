/**
 * action-lexicon140.mjs —— 中文分镜 → 引擎动作 type 的唯一事实源
 * ============================================================================
 * 第140轮新增。解决阻断级缺口：此前**根本不存在**中文→type 的匹配层。
 *
 * 【原状·两套互不相认的清单】
 *   - 引擎侧  js/cut-player.js 的 ACTION_LIBRARY：31 个 type（UI 可选）
 *   - 词表侧  js/translation-rules.js 的 ACTION_VOCABULARY：23 条中文映射
 *   - 差集：引擎有词表无 8 个（run/fly/leap_fwd/leap_back/slide/look_at/remove/pose）
 *
 * 【原状·确定性退化（不是概率问题）】
 *   js/translation-engine.js 的匹配是 `action.keywords.some(k => input.includes(k))`
 *   —— 逐动作独立扫描、无互斥。因词表无 run，"奔跑" 只能命中 walk 的『奔』
 *   ⇒ **5 个移动类动作中的 5 个全部退化**，CLI 产出的分镜系统性变慢动作。
 *
 * 【本模块的职责边界】
 *   ✅ 提供 31 个 type 的完整中文词条 + 引擎元数据（needsPath/needsTarget）
 *   ✅ 提供**最长匹配优先**的 matchAction()（修掉"奔"被短词抢占）
 *   ✅ 自带自检断言，可独立运行
 *   ❌ 不修改任何现有文件（本轮先作为参考事实源，是否接线见变更日志）
 *
 * 【两条必须避开的语义陷阱（第138~139轮血泪）】
 *   1. pose 是 **type 级**（6 个变体：T字/举手/指点/思考者/马步/胜利），
 *      靠 `variant` 字段区分；变体名在引擎里是 label，不是独立 type。
 *   2. fly / leap_fwd / leap_back / slide 各有 3 个 variant（neutral/left/right），
 *      中文词条对应的是 **type 级**语义（如"前跃"⇒ leap_fwd），
 *      左右腿变体由 variant 参数决定，不进词表。
 */

/**
 * ★ 第210轮·与 node-registry 的派生关系
 * node-registry.js 是中英单一真值源（ACTIONS 含 cn/en）。本表 KEYWORDS 是它的
 * 中文投影快照，**真值在 node-registry**。runSelfAssertions() 的 S20/S21 断言
 * 两处不漂移；若漂移，改 node-registry 后同步本表。
 */
import * as _nodeRegistry from './node-registry.js?v=202612292140';

/** 31 个type 的中文词条。key 必须与 ACTION_LIBRARY.type 完全一致。 */
/**
 * 31 个 type 的中文词条。
 * ★ 第217轮·改为派生（原为手抄 31 条字面量，与 node-registry 重复）：
 *   直接从 node-registry 的 ACTIONS[].cn 派生 —— 真值改一处，本表自动跟随，
 *   从「事后断言检测漂移（S20/S21）」升级为「结构上不可能漂移」。
 *   实测派生结果与原子面量逐字相同（差异数 0），故为零行为变更。
 *
 * 历史经验（原字面量注释，保留备查）：
 *   · movement 组（needsPath=true）6 个都必须有词条。
 *   · run 的短词『奔』『跑』必须保留：若删掉，「他奔向远方」会变成无匹配（功能退化）。
 *     最长匹配保证「奔跑」仍归 run、裸『奔』归 run。
 */
export const KEYWORDS = Object.freeze(Object.fromEntries(
  Object.keys(_nodeRegistry.ACTIONS).map(t => [t, [...(_nodeRegistry.ACTIONS[t].cn || [])]])
));

/**
 * 引擎元数据（★ 第217轮·改为从 node-registry 派生，原为手抄字面量）。
 * needsPath=true 的动作必须额外产出路径点；needsTarget=true 的必须产出 target。
 * 实测派生结果与原子面量一致（needsPath: walk,run,fly,leap_fwd,leap_back,slide；
 * needsTarget: face,look_at），故为零行为变更。
 */
export const NEEDS_PATH = Object.freeze(Object.fromEntries(
  Object.entries(_nodeRegistry.ACTIONS)
    .filter(([, m]) => m.needsPath === true).map(([t]) => [t, true])
));
export const NEEDS_TARGET = Object.freeze(Object.fromEntries(
  Object.entries(_nodeRegistry.ACTIONS)
    .filter(([, m]) => m.needsTarget === true).map(([t]) => [t, true])
));

/**
 * 全部 31 个 type。
 *
 * ★★ 第218轮·设计裁定：**有意手抄，不从 node-registry 派生**（勿误「修」）。
 *   三条理由（均实读确认）：
 *   1. 本文件**零生产消费**（`js/` 全目录 grep `ALL_TYPES` 零命中）⇒ 顺序无产品语义。
 *   2. 它的副本对照是回归 F6 的**独立参照**：`verify-action-lexicon140.mjs` 断言
 *      「运行时副本 ≡ 验证副本」。若两份都改为 runtime 派生，F6 就变成**同源自比**
 *      （X 派生 vs X 派生恒相等）⇒ **交叉校验价值归零**。
 *   3. 漂移已由 `._verify/r217-lexicon-guard.mjs`（B1 组）兜住：集合 ≡ node-registry 真值，
 *      任何改名/增删立即报警。
 *   ⇒ 结论：手抄 + 守卫 ＞ 派生（派生会拆掉 F6 的意义）。顺序本身固定即可，无语义。
 */
export const ALL_TYPES = [
  'walk', 'run', 'fly', 'leap_fwd', 'leap_back', 'slide',
  'idle', 'wave', 'bow', 'nod', 'shake_head', 'point', 'look_around',
  'shrug', 'stretch', 'sit', 'stand', 'jump', 'face', 'stop', 'look_at', 'remove',
  'attack', 'kick', 'uppercut', 'hit', 'dodge', 'backstep', 'cast',
  'cheer', 'pose',
  // 第61轮：武器动作（攻/守两大类；手抄纪律不变——本表是独立参照，r217 B1 兜漂移）
  'throw_light', 'throw_heavy', 'parry_kick', 'dodge_weapon',
  // 第68轮：武器攻/守扩编各 14（43 号文档 §3/§4）
  'thrust_step', 'overhead_swing', 'rising_swing', 'sweep_cut', 'wrist_flick',
  'cloud_hew', 'flower_thrust', 'spin_parry_thrust', 'feint_lash', 'boomerang_throw',
  'lob_dive', 'ground_skimmer', 'hover_threat', 'throw_reclaim',
  'overhead_block', 'deflect_side', 'low_stop', 'retreat_dodge', 'roll_out',
  'sweep_block', 'spiral_unload', 'catch_return', 'pin_press', 'near_miss_wrap',
  'brush_up', 'turn_deflect', 'hover_parley', 'cast_counter',
  // Wave1B：四档倒地/体态反应（D15）
  'stagger', 'kneel_cough', 'fall_back_stiff', 'hang_off_edge',
  // Wave10: talk/pant_on_knee
  'talk', 'pant_on_knee', 'lie_down',
  // Wave4B：D9 武器类 6 个 + D11 复合动作 5 个
  'draw_sword', 'sheathe_sword', 'sword_parry', 'blade_shatter', 'plant_staff', 'whip_lash',
  'slam_desk', 'raise_fist_half', 'pump_fist', 'throw_head_back_yell', 'combo',
];

/** 建议时长（秒）—— 缺省时供 CLI 参考；引擎侧有则以其为准 */
export const DURATIONS = {
  walk: 3.0, run: 2.0, fly: 1.6, leap_fwd: 1.0, leap_back: 1.0, slide: 1.2,
  idle: 2.0, wave: 1.8, bow: 2.0, nod: 1.0, shake_head: 1.2, point: 1.5,
  look_around: 2.0, shrug: 1.5, stretch: 2.0, sit: 1.5, stand: 1.5,
  jump: 1.2, face: 0.5, stop: 0.5, look_at: 1.5, remove: 0.6,
  attack: 1.5, kick: 1.5, uppercut: 1.2, hit: 1.0, dodge: 1.0,
  backstep: 1.0, cast: 2.5, cheer: 1.8, pose: 2.0,
  talk: 3.0, pant_on_knee: 4.0, lie_down: 3.2,
};

/** 分类（供 CLI 做粗粒度编排） */
export const CATEGORIES = {
  walk: 'motion', run: 'motion', fly: 'motion', leap_fwd: 'motion',
  leap_back: 'motion', slide: 'motion', face: 'motion', stop: 'motion',
  idle: 'idle', stand: 'idle', sit: 'idle', look_around: 'idle', stretch: 'idle',
  jump: 'motion', remove: 'motion',
  wave: 'social', bow: 'social', nod: 'social', shake_head: 'social',
  point: 'social', shrug: 'social', look_at: 'social',
  attack: 'combat', kick: 'combat', uppercut: 'combat', hit: 'combat',
  dodge: 'combat', backstep: 'combat', cast: 'combat',
  cheer: 'emotion', pose: 'emotion',
  talk: 'social', pant_on_knee: 'pose', lie_down: 'pose',
};

/**
 * ★ 最长匹配优先的匹配算法（修掉旧实现的短词抢占问题）
 *
 * 旧实现（js/translation-engine.js）：
 *     action.keywords.some(k => input.includes(k))
 *   —— 逐动作独立扫描，"奔跑" 同时命中 walk 的『奔』，因词表无 run 而退化成 walk。
 *
 * 本实现：
 *   1. 收集所有 (type, keyword, 位置) 命中；
 *   2. **同一文本位置被多个 type 抢占时，最长关键词胜出**（"奔跑" 的 run(2字) 压过 walk(1字)）；
 *   3. 同长度时按 type 字典序（确定性，防跳变）；
 *   4. 全局得分 = 命中关键词总长度，长者优；
 *   5. 返回 top +全部候选（CLI 可自行决定是否取多动作）。
 *
 * @param {string} text 分镜文本（中文）
 * @returns {{type:string, score:number, keyword:string}|null}
 */
export function matchAction(text) {
  if (!text || typeof text !== 'string') return null;
  const hits = []; // {type, keyword, kwLen, at}

  for (const type of ALL_TYPES) {
    const kws = KEYWORDS[type] || [];
    for (const kw of kws) {
      let from = 0, at;
      // 支持同词多次出现
      while ((at = text.indexOf(kw, from)) !== -1) {
        hits.push({ type, keyword: kw, kwLen: kw.length, at });
        from = at + kw.length;
      }
    }
  }
  if (hits.length === 0) return null;

  // ── 步骤2/3：位置仲裁 —— 最长词占位，同长按 type 字典序 ──
  const byPos = new Map(); // at -> best hit
  for (const h of hits) {
    const cur = byPos.get(h.at);
    if (!cur
      || h.kwLen > cur.kwLen
      || (h.kwLen === cur.kwLen && h.type < cur.type)) {
      byPos.set(h.at, h);
    }
  }

  // ── 步骤4：全局得分 = 该 type 抢到的最长词 + 出现次数加成 ──
  //同时记录每个 type 真正命中的关键词（取它抢到的最长词）
  const score = new Map(); // type -> { sum, n, bestKw }
  for (const h of byPos.values()) {
    const cur = score.get(h.type) || { sum: 0, n: 0, bestKw: '' };
    cur.sum += h.kwLen;
    cur.n += 1;
    if (h.kwLen > cur.bestKw.length) cur.bestKw = h.keyword;
    score.set(h.type, cur);
  }

  const all = [...score.entries()]
    .map(([type, v]) => ({
      type,
      score: v.sum + (v.n - 1) * 0.5, // 同词多次出现略加权
      keyword: v.bestKw,
    }))
    .sort((a, b) => b.score - a.score || a.type.localeCompare(b.type));

  return { type: all[0].type, score: all[0].score, keyword: all[0].keyword, all };
}

/**
 * 批量匹配（CLI 主力入口）：返回按出现顺序排列的动作序列。
 * 相同 type 的相邻重复会合并（"他走了两步"不产出两个 walk）。
 */
export function matchActions(text) {
  if (!text || typeof text !== 'string') return [];
  const out = [];
  // 按最长词优先消耗文本，避免短词抢占长词
  let rest = text;
  let guard = 0;
  while (rest.length > 0 && guard++ < 200) {
    let best = null;
    for (const type of ALL_TYPES) {
      for (const kw of KEYWORDS[type] || []) {
        const at = rest.indexOf(kw);
        if (at < 0) continue;
        if (!best || kw.length > best.kw.length
          || (kw.length === best.kw.length && type < best.type)) {
          best = { type, kw, at };
        }
      }
    }
    if (!best) break;
    if (!out.length || out[out.length - 1].type !== best.type) {
      out.push({ type: best.type, keyword: best.kw, at: best.at });
    }
    rest = rest.slice(0, best.at) + ' '.repeat(best.kw.length) + rest.slice(best.at + best.kw.length);
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// 自检断言：直接 `node action-lexicon140.mjs` 可跑
// ─────────────────────────────────────────────────────────────
export function runSelfAssertions() {
  let p = 0, f = 0;
  const ok = (c, n, d = '') => {
    if (c) { p++; console.log(`  [PASS] ${n}${d ? '  ' + d : ''}`); }
    else { f++; console.log(`  [FAIL] ${n}${d ? '  ' + d : ''}`); }
  };

  ok(ALL_TYPES.length === 80, 'S1 ALL_TYPES 恰为 80', `实测=${ALL_TYPES.length}`);
  ok(new Set(ALL_TYPES).size === ALL_TYPES.length, 'S2 ALL_TYPES 无重复');
  const noKw = ALL_TYPES.filter(t => !KEYWORDS[t] || KEYWORDS[t].length === 0);
  ok(noKw.length === 0, 'S3 每个 type 都有词条', noKw.length ? `缺=${noKw.join(',')}` : '31/31');
  const noDur = ALL_TYPES.filter(t => DURATIONS[t] == null);
  ok(noDur.length === 0, 'S4 每个 type 都有建议时长', noDur.join(','));
  const noCat = ALL_TYPES.filter(t => !CATEGORIES[t]);
  ok(noCat.length === 0, 'S5 每个 type 都有分类', noCat.join(','));

  // ★ 核心可证伪断言
  const r1 = matchAction('他奔跑着冲向门口');
  ok(r1 && r1.type === 'run', 'S6 ★"奔跑"⇒run（修复前退化为 walk）', `实测=${r1?.type}`);
  ok(r1 && !r1.all.some(x => x.type === 'walk'),
    'S7 ★"奔跑"不产生 walk 候选', r1 ? `候选=${r1.all.map(x => `${x.type}:${x.score}`).join(',')}` : '');
  ok(matchAction('他慢慢走来')?.type === 'walk', 'S8 "走来"⇒walk（正例）');
  ok(matchAction('他挥了挥手')?.type === 'wave', 'S9 "挥手"⇒wave');
  ok(matchAction('角色离场')?.type === 'remove', 'S10 "离场"⇒remove（新增 type）');
  ok(matchAction('他一直盯着对手')?.type === 'look_at', 'S11 "盯着"⇒look_at（新增 type）');

  // 确定性
  const a = matchAction('他奔跑着冲向门口'), b = matchAction('他奔跑着冲向门口');
  ok(a.type === b.type, 'S12 匹配确定性');
  ok(NEEDS_PATH.run === true && NEEDS_PATH.walk === true, 'S13 needsPath 元数据');
  ok(NEEDS_TARGET.look_at === true && NEEDS_TARGET.face === true, 'S14 needsTarget 元数据');

  // 批量匹配不产生相邻重复
  const seq = matchActions('他先挥手然后走向门口');
  let adj = false;
  for (let i = 1; i < seq.length; i++) if (seq[i].type === seq[i - 1].type) adj = true;
  ok(!adj, 'S15 批量匹配无相邻重复', `序列=${seq.map(s => s.type).join('→')}`);
  ok(seq.some(s => s.type === 'wave') && seq.some(s => s.type === 'walk'),
    'S16 批量匹配能识别多动作', seq.map(s => s.type).join('→'));

  // 空输入不崩
  ok(matchAction('') === null, 'S17 空输入返回 null');
  ok(matchAction(null) === null, 'S18 null 输入返回 null');
  ok(Array.isArray(matchActions('')) && matchActions('').length === 0, 'S19 空输入批量返回空数组');

  // ★ 第210轮·派生一致性守卫：本表 KEYWORDS 必须与 node-registry 的 cn 字段对齐。
  //   【为什么】本表第140轮建时注释写明「本轮先作为参考事实源，是否接线见变更日志」，
  //   而该接线一直未做，导致三套中文词表并存、注释宣称的唯一事实源实际零 import。
  //   本轮让 node-registry 成为中英单一真值源（ACTIONS 已并入 cn/en），
  //   此处加守卫：本表不得与真值源漂移。若漂移，先改 node-registry，再同步本表。
  try {
    const reg = _nodeRegistry;
    const regCN = reg.deriveActionKeywordsCN();
    const regKeys = Object.keys(regCN).sort();
    const localKeys = ALL_TYPES.slice().sort();
    ok(JSON.stringify(regKeys) === JSON.stringify(localKeys),
      'S20 ★type 集合与 node-registry 一致（防漂移）',
      regKeys.length === localKeys.length ? `${regKeys.length} 个` : `reg=${regKeys.length} local=${localKeys.length}`);
    const drift = ALL_TYPES.filter(t => {
      const a = (KEYWORDS[t] || []).slice().sort();
      const b = (regCN[t] || []).slice().sort();
      return JSON.stringify(a) !== JSON.stringify(b);
    });
    ok(drift.length === 0, 'S21 ★中文词条与 node-registry cn 完全一致（防漂移）',
      drift.length ? `漂移=${drift.join(',')}` : '31/31 一致');
  } catch (e) {
    ok(false, 'S20/S21 派生守卫执行', `异常=${e.message}`);
  }

  console.log('='.repeat(56));
  console.log(`自检：通过 ${p} / 失败 ${f}`);
  console.log('='.repeat(56));
  return { pass: p, fail: f };
}

// 直接运行时执行自检。
// ★ 第140轮修正：原判断 `endsWith('action-lexicon140.mjs')` 在被 verify 脚本 import 时
//   也为真（argv[1] 是 verify 脚本，但本模块被 import 时 argv[1] 仍是 verify 名…——
//   实测表现为 verify 的输出被自检输出覆盖）。
//   正解：用 import.meta.url 与 process.argv[1] 的**绝对路径**比对，
//   只有「本文件就是主入口」时才跑自检。
import { realpathSync } from 'fs';
import { fileURLToPath as _f2p } from 'url';
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(_f2p(import.meta.url))) {
  const r = runSelfAssertions();
  process.exit(r.fail > 0 ? 1 : 0);
}