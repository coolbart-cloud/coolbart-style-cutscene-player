/**
 * P-pose-l5-roundtrip — 姿态序列 → 宏语言 → 回读 的往返保真（第7轮）
 *
 * 守什么：
 *   把两帧姿态序列 exportSequenceTo5010 成宏文本，再 parseMacroLanguage 回读，
 *   逐值比对关节角。这是 L5「宏语言序列化」的出口契约，也是 L7 播放能消费
 *   character_pose 事件的前置——回读不到 pose 行，播放就无从谈起。
 *
 * 判别对象：帧数、关节数值逐值相等、回读类型名。不比对 duration 的绝对值——
 *   导出会给无 duration 的动作行补默认值，那是格式补全不是漂移（第7轮实测确认）。
 *
 * 前提：none（纯 Node，零环境依赖）
 * 用法：node 判据/P-pose-l5-roundtrip.mjs
 */
const B = new URL('../js/', import.meta.url).href;
const sb = await import(B + 'pose-algorithm/pose-sequence-builder.js');
const ms = await import(B + 'macro-system.js');

let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
};

const j0 = { leftUpperArm: { x: 0, y: 0, z: 0 }, rightUpperArm: { x: 0, y: 0, z: 0 }, hips: { x: 0, y: 0, z: 0 } };
const j1 = { leftUpperArm: { x: -0.8, y: 0.2, z: 0.1 }, rightUpperArm: { x: 0.5, y: -0.1, z: 0 }, hips: { x: 0, y: 0.05, z: 0 } };
const seq = {
  character: {
    actions: [
      { type: 'pose', time: 0, joints: j0 },
      { type: 'pose', time: 1, joints: j1 },
    ],
  },
};

// ── B1 导出非空且含 pose 行 ───────────────────────────
const out = sb.exportSequenceTo5010(seq, { fps: 10 });
ok(out && typeof out.macroText === 'string' && out.macroText.length > 0,
  'B1 exportSequenceTo5010 产出非空宏文本',
  out ? 'len=' + (out.macroText || '').length : 'null');
const exportedPoseLines = (String(out.macroText || '').match(/^\s*\d+(?:\.\d+)?:\s*pose\b/gm) || []).length;
ok(exportedPoseLines === 2,
  `B2 导出文本 pose 行数 = 输入动作数（2）`,
  `实际 ${exportedPoseLines}`);

// ── B3 回读 pose 行数 = 导出数（往返不丢帧）────────────
const parsed = ms.parseMacroLanguage(out.macroText);
const chars = (parsed && parsed.characters) || [];
ok(chars.length >= 1, 'B3 解析出至少 1 个角色', 'characters=' + chars.length);
const acts = (chars[0] && chars[0].actions) || [];
const poses = acts.filter(a => a.type === 'pose' || a.type === 'character_pose' || a.joints);
ok(poses.length === 2,
  `B4 回读 pose 行数 = 2（往返不丢帧）`,
  `实际 ${poses.length} / actions=${acts.length}`);

// ── B5 第 2 帧关节逐值相等（数值不掉精度）──────────────
const got = poses[1] && poses[1].joints;
if (!got) {
  ok(false, 'B5 第 2 帧 joints 回读到', 'poses[1] 无 joints');
} else {
  let bad = [];
  for (const jn of Object.keys(j1)) {
    for (const ax of ['x', 'y', 'z']) {
      const a = j1[jn][ax], b = Number(got[jn] && got[jn][ax]);
      if (!Number.isFinite(b) || Math.abs(a - b) > 1e-9) bad.push(`${jn}.${ax}: ${a} → ${b}`);
    }
  }
  ok(bad.length === 0, 'B5 第 2 帧每个关节 x/y/z 逐值等于输入（容差 1e-9）',
    bad.slice(0, 4).join(' ; '));
}

// ── B6 回读类型名是 character_pose / pose（L7 消费契约）──
const typeNames = [...new Set(poses.map(a => a.type).filter(Boolean))];
ok(typeNames.length > 0 && typeNames.every(t => t === 'pose' || t === 'character_pose'),
  'B6 回读事件类型名落在 {pose, character_pose}（L7 播放消费契约）',
  '实际 ' + JSON.stringify(typeNames));

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
