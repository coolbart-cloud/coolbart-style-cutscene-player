/**
 * Q227-verify-a4-motion.mjs — 第227轮 A4 验证：motion_annotate（第210轮节点5 落地）
 *
 * 覆盖：
 *   M1-M2  两类真实缺口被显式登记（rig 型缺 rig / 移动主体无机位）
 *   M3-M4  有 rig 的镜头、absolute 镜头不被误报
 *   M5     非法 rig 复核提示
 *   M6     边界：null IR 不抛
 *   M7     ★ 不猜不兜底：调用前后 IR **深度相等**（不臆造 rig、不提升 cameraType）
 *   M8-M9  管线集成：trace 出现 motion_annotate，且 notes 透出
 */
import { motionAnnotate, runStoryboardIrPipeline } from '../js/converters/storyboard-ir-pipeline.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}  ${detail}`); }
};
const clone = (o) => JSON.parse(JSON.stringify(o));

const baseIR = () => ({
  scene: { type: 'plains' },
  characters: [{ skin: 'hero', pos: [0, 15, 0] }, { skin: 'guard', pos: [4, 15, 0] }],
  beats: [{ at: 0, emotion: '平静', intensity: 0.5 }],
  shots: [
    { at: 0, cameraType: 'shot', shotType: 'WIDE', beatIndex: 0 },
    { at: 3, cameraType: 'rig', shotType: 'MEDIUM', beatIndex: 0 },              // 缺口①：rig 型没给 rig
    { at: 6, cameraType: 'shot', shotType: 'CLOSE_UP', beatIndex: 0 },
    { at: 9, cameraType: 'follow', shotType: 'MEDIUM', beatIndex: 0 },           // absolute，不该误报
  ],
  actions: [
    { charIndex: 0, at: 0, actionType: 'sit', dur: 2 },
    { charIndex: 0, at: 6.5, actionType: 'walk', dur: 2, path: [[0, 15, 0], [4, 15, 0]] }, // 落在镜头3 窗口
    { charIndex: 1, at: 9.5, actionType: 'walk', dur: 2, path: [[4, 15, 0], [0, 15, 0]] }, // 落在 absolute 镜头
  ],
  subtitles: [],
});

console.log('\n=== M · motionAnnotate 单元 ===');
{
  const ir = baseIR();
  const before = clone(ir);
  const r = motionAnnotate(ir);
  ok(r.stats.rigTypeMissingRig === 1, 'M1 rig 型镜头缺 rig 被登记', `stats=${JSON.stringify(r.stats)}`);
  ok(r.stats.movingSubjectNoRig === 1, 'M2 移动主体无机位被登记（仅静态镜头那一条）', JSON.stringify(r.stats));
  ok(r.notes.some(n => n.includes('needsRig')), 'M3 缺口① 说明含 CAMERA_TYPES_8 依据', r.notes[0] || '');
  ok(JSON.stringify(ir) === JSON.stringify(before), 'M4 ★ IR 未被修改（不猜 rig / 不提升 cameraType）');
}
{
  const ir = baseIR();
  ir.shots[0].rig = 'dolly_in';
  const r = motionAnnotate(ir);
  ok(r.stats.withRig === 1 && !r.notes.some(n => n.startsWith('shots[0]')), 'M5 有合法 rig 的镜头不误报', JSON.stringify(r.stats));
}
{
  const ir = baseIR();
  ir.shots[0].rig = 'not_a_rig';
  const r = motionAnnotate(ir);
  ok(r.notes.some(n => n.includes('not_a_rig')), 'M6 非法 rig 被复核提示');
}
ok(motionAnnotate(null).notes.length === 1, 'M7 null IR → 不抛 + 有提示');
{
  const ir = baseIR();
  ir.shots = [{ at: 0, cameraType: 'shot', beatIndex: 0, rig: 'arc' }];
  const r = motionAnnotate(ir);
  ok(r.stats.withRig === 1 && r.notes.length === 0, 'M8 全部有 rig ⇒ 零提示', JSON.stringify(r.stats));
}

console.log('\n=== P · 管线集成（mock LLM）===');
{
  const story = '英雄走进草原，看见守卫坐在角落喝酒。英雄向他挥手打招呼。';
  // ★ 判别式必须用**仅出现在一个 prompt 里**的串：
  //   '情感节拍' 两个 prompt 都有（beat prompt 的标题 + shot prompt 的「已给出情感节拍」）⇒ 不可用作判别。
  //   用 '镜头规划'（仅 shot prompt 有）与 '不要规划镜头'（仅 beat prompt 有）。
  const llm = async (_sys, user) => {
    if (user.includes('镜头规划')) {
      return JSON.stringify({
        scene: { type: 'plains', mood: '平静', time: 'dusk', lighting: '暖光' },
        characters: [{ skin: 'hero', name: '英雄', pos: [-4, 15, 0] }, { skin: 'guard', name: '守卫', pos: [4, 15, 0] }],
        beats: [{ at: 0, emotion: '平静', intensity: 0.4 }, { at: 4, emotion: '温暖', intensity: 0.7 }],
        visualContract: { palette: '暖色', lighting: '夕阳', atmosphere: '宁静', props: ['酒馆'] },
      });
    }
    return JSON.stringify({
      shots: [
        { at: 0, beatIndex: 0, cameraType: 'shot', shotType: 'WIDE', dur: 4 },
        { at: 4, beatIndex: 1, cameraType: 'rig', shotType: 'MEDIUM', dur: 3 },   // 故意不给 rig
        { at: 7, beatIndex: 1, cameraType: 'shot', shotType: 'CLOSE_UP', dur: 3 },
      ],
      actions: [
        { charIndex: 0, at: 0, actionType: 'walk', dur: 3, path: [[-4, 15, 0], [0, 15, 0]] },
        { charIndex: 0, at: 7.5, actionType: 'walk', dur: 2, path: [[0, 15, 0], [4, 15, 0]] },
        { charIndex: 0, at: 4, actionType: 'wave', dur: 2, target: 'B' },
      ],
      subtitles: [{ at: 5, speaker: 'A', text: '你好', dur: 2 }],
    });
  };
  const r = await runStoryboardIrPipeline({ story, llmInvoke: llm, maxRepairRounds: 0 });
  const names = (r.trace || []).map(t => t.name);
  ok(names.includes('motion_annotate'), 'M9 trace 含 motion_annotate 节点', names.join(' → '));
  const mn = (r.trace || []).find(t => t.name === 'motion_annotate');
  ok(mn && /rig \d+\/\d+/.test(mn.summary), 'M10 motion_annotate summary 含 rig 统计', mn && mn.summary);
  ok(r.ok === true, 'M11 管线整体仍 ok（motion 提示不阻断）', `ok=${r.ok} errs=${(r.conformanceErrors || []).length}`);
  ok((r.notes || []).some(n => n.includes('needsRig')), 'M12 缺口① 透出到 notes', (r.notes || []).filter(n => n.includes('needsRig'))[0] || '');
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
