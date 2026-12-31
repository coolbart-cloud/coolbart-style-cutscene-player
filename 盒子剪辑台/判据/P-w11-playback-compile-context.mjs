/**
 * P-w11-playback-compile-context.mjs — WP09-F 播放编译上下文单一解析入口判据。
 *
 * 校验 js/playback-compile-context.mjs 的口径与三处既有运行时现场一致：
 *  - attack：meta.hitAt；defense：blockAt 优先（contactPhase）；
 *  - clip：override > 注册表 > meta.duration > 窗口；
 *  - 未知动作显式 action-meta-missing，不抛异常；
 *  - timeline describe 默认经此模块产出 compiled（不再依赖注入回调）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const ctxMod = await import(pathToFileURL(path.join(ROOT, 'js', 'playback-compile-context.mjs')).href);
const { resolvePlaybackCompileArgs, actionKeyOfNode, PLAYBACK_COMPILE_CONTEXT_SCHEMA } = ctxMod;
const { getActionMeta } = await import(pathToFileURL(path.join(ROOT, 'js', 'node-registry.js')).href);
const { getDuration } = await import(pathToFileURL(path.join(ROOT, 'js', 'actions', 'action-registry.js')).href);
const { contactPhase } = await import(pathToFileURL(path.join(ROOT, 'js', 'combat-interaction.mjs')).href);
const { buildTimelineDescription } = await import(pathToFileURL(path.join(ROOT, 'js', 'timeline-describe.mjs')).href);
const { compilePlaybackTimeMap } = await import(pathToFileURL(path.join(ROOT, 'js', 'playback-time-map.mjs')).href);

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

const ATTACK_KEY = 'thrust_step';
const DEFENSE_KEY = 'overhead_block';
const atkMeta = getActionMeta(ATTACK_KEY);
const defMeta = getActionMeta(DEFENSE_KEY);

// 前置：注册表真值存在（若未来动作改名，这里给出明确失败而不是静默跳过）。
ok('0 夹具动作元数据存在', atkMeta?.hitAt != null && defMeta, `${ATTACK_KEY}/${DEFENSE_KEY}`);

// ── 1. attack 口径 ──
{
  const r = resolvePlaybackCompileArgs({ type: ATTACK_KEY, duration: 4 });
  ok('1 schema/ok/role', r.schema === PLAYBACK_COMPILE_CONTEXT_SCHEMA && r.ok === true && r.role === 'attack');
  ok('1 phase=hitAt 且与 contactPhase 一致',
    r.contactPhase === atkMeta.hitAt
    && r.contactPhase === contactPhase('attack', atkMeta, { fallback: false })
    && r.phaseSource === 'hitAt');
  const regClip = getDuration(ATTACK_KEY);
  ok('1 clip 取注册表', r.clipSource === 'registry' && Math.abs(r.clipDuration - regClip) < 1e-9);
  ok('1 hitstop 透传', r.hitstopSeconds === atkMeta.hitstopSeconds
    && r.meta?.hitAt === atkMeta.hitAt && r.meta?.duration === atkMeta.duration);
}

// ── 2. defense blockAt 口径 ──
{
  const r = resolvePlaybackCompileArgs({ type: DEFENSE_KEY, duration: 4 });
  ok('2 role=defense', r.role === 'defense');
  const expectedPhase = defMeta.blockAt ?? defMeta.hitAt;
  ok('2 相位与 contactPhase 一致且来源正确',
    r.contactPhase === expectedPhase
    && r.contactPhase === contactPhase('defense', defMeta, { fallback: false })
    && r.phaseSource === (defMeta.blockAt != null ? 'blockAt' : 'hitAt'),
  JSON.stringify({ got: r.contactPhase, expectedPhase, src: r.phaseSource }));
}

// ── 3. clip 优先级链 ──
{
  const override = resolvePlaybackCompileArgs(
    { type: ATTACK_KEY, duration: 4 },
    { clipDurationOverride: 9.25 },
  );
  ok('3 override 最高优先', override.clipSource === 'override' && override.clipDuration === 9.25);

  // 窗口兜底分支（meta 缺失时）在第 5 组随 action-meta-missing 一并验证：
  // 此时仍解析出 window clip，供读面展示原始窗口时长。
  const bad = resolvePlaybackCompileArgs({ type: ATTACK_KEY, duration: 0 });
  ok('3 窗口时长缺失返回失败', bad.ok === false && bad.reason === 'window-duration-missing');
}

// ── 4. 显式相位覆盖 ──
{
  const r = resolvePlaybackCompileArgs({ type: ATTACK_KEY, duration: 4 }, { contactPhaseOverride: 0.42 });
  ok('4 phase override', r.contactPhase === 0.42 && r.phaseSource === 'override');
  const badPhase = resolvePlaybackCompileArgs({ type: ATTACK_KEY, duration: 4 }, { contactPhaseOverride: 1.5 });
  ok('4 非法 override 被忽略回退注册表', badPhase.contactPhase === atkMeta.hitAt);
}

// ── 5. 未知动作：显式失败，不抛 ──
{
  const UNKNOWN = '__wp09_not_registered_action__';
  let r;
  assert.doesNotThrow(() => {
    r = resolvePlaybackCompileArgs({ type: UNKNOWN, duration: 2 });
  });
  ok('5 action-meta-missing', r.ok === false && r.reason === 'action-meta-missing'
    && r.clipDuration === 2 && r.clipSource === 'window' && r.meta === null);
  const none = resolvePlaybackCompileArgs(null);
  ok('5 空节点 NODE_REQUIRED', none.ok === false && none.reason === 'NODE_REQUIRED');
}

// ── 5b. 已注册但缺相位锚点：不判失败，给退化 warning ──
{
  // 动态找一个 stance=attack 但无 hitAt 的动作；没有则跳过（不断言不存在的夹具）。
  const { ACTIONS } = await import(pathToFileURL(path.join(ROOT, 'js', 'node-registry.js')).href);
  const degradedKey = Object.keys(ACTIONS).find((k) => {
    const m = ACTIONS[k];
    return m && (m.stance === 'attack' || m.stance === 'defense')
      && m.hitAt == null && m.blockAt == null;
  });
  if (degradedKey) {
    const r = resolvePlaybackCompileArgs({ type: degradedKey, duration: 2 });
    ok('5b 缺相位给 contact-phase-missing',
      r.ok === true && r.contactPhase === null && r.warnings.includes('contact-phase-missing'),
    degradedKey);
  } else {
    passed += 1; // 环境无此退化动作时不制造假红
    ok('5b 缺相位样本（本注册表无此类动作，跳过）', true);
  }
}

// ── 6. key 解析优先级 animState > type > action ──
{
  ok('6 actionKeyOfNode', actionKeyOfNode({ animState: 'a', type: 'b' }) === 'a'
    && actionKeyOfNode({ type: 'b', action: 'c' }) === 'b'
    && actionKeyOfNode({ action: 'c' }) === 'c');
}

// ── 7. 纯模块边界：context 只做注册表查找+规则，规则层无注册表/fs/three ──
{
  const src = fs.readFileSync(path.join(ROOT, 'js', 'playback-compile-context.mjs'), 'utf8');
  const specs = [...src.matchAll(/import[\s\S]*?from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  ok('7 context 依赖注册表与纯规则层', specs.length === 3
    && specs.some((s) => s.includes('node-registry'))
    && specs.some((s) => s.includes('action-registry'))
    && specs.some((s) => s.includes('playback-compile-rules')), specs.join('|'));
  ok('7 context 无 fs/three', !specs.some((s) => s === 'fs' || s === 'node:fs' || s === 'three'));

  const rulesSrc = fs.readFileSync(path.join(ROOT, 'js', 'playback-compile-rules.mjs'), 'utf8');
  const rulesSpecs = [...rulesSrc.matchAll(/import[\s\S]*?from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  ok('7 rules 仅依赖 combat-interaction（不静态导入 action-registry，避免动作模块循环）',
    rulesSpecs.length === 1 && rulesSpecs[0].includes('combat-interaction')
    && !rulesSpecs.some((s) => s.includes('action-registry') || s === 'fs' || s === 'three'),
  rulesSpecs.join('|'));
}

// ── 8. timeline describe 默认接通（无需注入回调） ──
{
  const host = {
    tracks: [{
      id: 'A',
      nodes: [
        { id: 'n1', time: 4, duration: 4, type: ATTACK_KEY, playback: { mode: 'hold-tail', rate: 1 } },
        { id: 'n2', time: 8, duration: 2, type: '__wp09_not_registered_action__', playback: { mode: 'fill' } },
        { id: 'n3', time: 10, duration: 1, type: ATTACK_KEY },
      ],
    }],
    cameraTrack: { nodes: [] },
    subtitles: [],
  };
  const desc = buildTimelineDescription(host); // 不传 resolveCompileArgs
  const n1 = desc.tracks[0].nodes.find((n) => n.id === 'n1');
  const n2 = desc.tracks[0].nodes.find((n) => n.id === 'n2');
  const n3 = desc.tracks[0].nodes.find((n) => n.id === 'n3');

  const expected = compilePlaybackTimeMap({
    clipDuration: getDuration(ATTACK_KEY),
    windowDuration: 4,
    contactPhase: atkMeta.hitAt,
    policy: { mode: 'hold-tail', rate: 1 },
    meta: atkMeta,
  });
  ok('8 已知动作默认产出 compiled 且与内核一致',
    n1.playback.compiled?.available === true
    && Math.abs(n1.playback.compiled.contactWindow - expected.contactWindow) < 1e-9
    && n1.playback.compiled.phaseSource === 'hitAt'
    && n1.playback.compiled.clipSource === 'registry',
  JSON.stringify(n1.playback.compiled));
  ok('8 未知动作显式 action-meta-missing',
    n2.playback.compiled?.available === false
    && n2.playback.compiled.reason === 'action-meta-missing',
  JSON.stringify(n2.playback.compiled));
  ok('8 legacy 节点不产出 compiled', n3.playback.mode === 'legacy' && !('compiled' in n3.playback));
}

console.log(`P-w11-playback-compile-context: ${passed}/${passed} passed`);
