/**
 * P-pose-to-seq.mjs — L4 姿态→序列（第12轮 W4）
 * ============================================================
 * 守什么：
 *   L4 = 把关键点序列转为可播放的关节序列。
 *   通路：buildPoseSequence → exportSequenceTo5010
 *   消耗：L3 产出的关节角（18 关节）
 *   产出：可播放的关节序列 + 宏文本
 *
 * 断言来源：13-工作项-功能链修复.md §5.3
 *
 * 用法：node 判据/P-pose-to-seq.mjs
 */
import {
  buildPoseSequence, exportSequenceTo5010,
  JOINT_NAMES, validateJoints,
} from '../js/pose-algorithm/pose-sequence-builder.js?v=202612292140';
import { NEUTRAL_POSE } from '../js/pose-algorithm/layered-lock.js?v=202612292140';
import { parseMacroLanguage } from '../js/macro-system.js?v=202612292140';

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; fails.push(name); console.log(`  ✗ ${name}${extra ? ' | ' + extra : ''}`); }
}

// 构造两个姿态
function mkPose(overrides = {}) {
  return { ...JSON.parse(JSON.stringify(NEUTRAL_POSE)), ...overrides };
}

const startPose = mkPose();
const endPose = mkPose({ leftArm: { x: 1.0, y: 0, z: 0 } });

// ═══════════ L4-1 序列生成返回非空序列 ═══════════
console.log('\n── L4-1 序列生成 ───────────────────────────────────');
{
  const seq = buildPoseSequence(startPose, endPose, { startTime: 0, endTime: 2, interval: 0.5 });
  ok(seq !== null && seq !== undefined, 'L4-1a 返回非空序列');
  ok(seq.character && Array.isArray(seq.character.actions),
    `L4-1b character.actions 是数组`, `实际 ${typeof seq.character?.actions}`);
  ok(seq.character.actions.length > 0,
    `L4-1c actions 非空`, `实际 ${seq.character.actions.length} 个`);
}

// ═══════════ L4-2 每帧关节数大于零 ═══════════
console.log('\n── L4-2 每帧关节数 ─────────────────────────────────');
{
  const seq = buildPoseSequence(startPose, endPose, { startTime: 0, endTime: 2, interval: 0.5 });
  let allHaveJoints = true;
  for (const [i, act] of seq.character.actions.entries()) {
    if (!act.joints || Object.keys(act.joints).length === 0) {
      allHaveJoints = false;
      console.log(`    action[${i}] 缺 joints`);
    }
  }
  ok(allHaveJoints, `L4-2a 每个 action 都有关节数据`);
  ok(seq.character.actions[0].joints &&
     Object.keys(seq.character.actions[0].joints).length === 18,
    `L4-2b 首个 action 含 18 个关节`,
    `实际 ${Object.keys(seq.character.actions[0]?.joints || {}).length}`);
}

// ═══════════ L4-3 不同姿态产出不同序列 ═══════════
console.log('\n── L4-3 不同输入 → 不同输出 ─────────────────────────');
{
  const s1 = buildPoseSequence(mkPose(), mkPose({ leftArm: { x: 1.0, y: 0, z: 0 } }), { startTime: 0, endTime: 2, interval: 0.5 });
  const s2 = buildPoseSequence(mkPose(), mkPose({ rightArm: { x: -1.0, y: 0, z: 0 } }), { startTime: 0, endTime: 2, interval: 0.5 });
  const j1 = JSON.stringify(s1.character.actions.map(a => a.joints));
  const j2 = JSON.stringify(s2.character.actions.map(a => a.joints));
  ok(j1 !== j2, 'L4-3a 不同姿态产出不同序列');
}

// ═══════════ L4-4 相同姿态两次产出相同 ═══════════
console.log('\n── L4-4 确定性 ─────────────────────────────────────');
{
  const s1 = buildPoseSequence(mkPose(), mkPose({ leftArm: { x: 1.0, y: 0, z: 0 } }), { startTime: 0, endTime: 2, interval: 0.5 });
  const s2 = buildPoseSequence(mkPose(), mkPose({ leftArm: { x: 1.0, y: 0, z: 0 } }), { startTime: 0, endTime: 2, interval: 0.5 });
  const j1 = JSON.stringify(s1.character.actions.map(a => a.joints));
  const j2 = JSON.stringify(s2.character.actions.map(a => a.joints));
  ok(j1 === j2, 'L4-4a 相同姿态两次产出相同');
}

// ═══════════ L4-5 序列可被宏解析器解析 ═══════════
console.log('\n── L4-5 宏文本可解析 ───────────────────────────────');
{
  const seq = buildPoseSequence(startPose, endPose, { startTime: 0, endTime: 2, interval: 0.5 });
  const exported = exportSequenceTo5010(seq, { characterId: 'a', skin: 'hero' });

  ok(typeof exported.macroText === 'string' && exported.macroText.length > 0,
    `L4-5a macroText 非空`, `长度 ${exported.macroText?.length || 0}`);
  ok(exported.macroText.includes('[场景]'), 'L4-5b 含 [场景] 块');
  ok(exported.macroText.includes('[人物A]'), 'L4-5c 含 [人物A] 块');
  ok(exported.frameCount > 0, `L4-5d frameCount > 0`, `实际 ${exported.frameCount}`);

  // 真解析器验证
  const parsed = parseMacroLanguage(exported.macroText);
  ok(parsed && typeof parsed === 'object',
    'L4-5e parseMacroLanguage 解析通过');
}

// ═══════════ L4-6 产物字段（produces 声明）═══════════
console.log('\n── L4-6 产物字段 ───────────────────────────────────');
{
  const seq = buildPoseSequence(startPose, endPose, { startTime: 0, endTime: 2, interval: 0.5 });
  const exported = exportSequenceTo5010(seq, { characterId: 'a', skin: 'hero' });

  ok(typeof exported.keyframeCount === 'number' && exported.keyframeCount > 0,
    `L4-6a keyframeCount > 0`, `实际 ${exported.keyframeCount}`);
  ok(typeof exported.duration === 'number' && exported.duration > 0,
    `L4-6b duration > 0`, `实际 ${exported.duration}`);
  ok(exported.cleanFrames && typeof exported.cleanFrames === 'object',
    'L4-6c cleanFrames 对象存在');
  // frames 数组（在 cleanFrames 中）
  const frames = exported.cleanFrames?.frames || exported.cleanFrames?.cleanFrames;
  ok(Array.isArray(frames) && frames.length > 0,
    `L4-6d frames 数组非空`, `实际 ${Array.isArray(frames) ? frames.length : typeof frames}`);
}

// ═══════════ 汇总 ═══════════
console.log(`\n${'═'.repeat(50)}`);
console.log(`P-pose-to-seq：通过 ${pass} / 失败 ${fail}`);
if (fail > 0) console.log(`失败项：${fails.join(' | ')}`);
process.exit(fail ? 1 : 0);
