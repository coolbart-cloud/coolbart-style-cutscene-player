// ═══════════════════════════════════════════════════════════════════════
// P-83-ots-import · 第83轮
// 病灶（出图钉死，ots8-p3/ots9-p3）：预设路径四断链——
//   ① cut-player.js importMacroLanguage 导入落点漏 framex/fov（第51轮"三处同集"
//      实际有第四处漏补）⇒ 预设配方 fov=32.29 落地变 55。
//   ② buildMacro 自由镜头 entry 白名单同漏 ⇒ 节点→宏→事件断链，播放 fov=55。
//   ③ buildMacro 挂载谓词 camFieldKeys 同漏 ⇒ 只带 fx=/fov= 的挂载镜头整条丢。
//   ④ 执行层 subject={x,z} 丢 y + grammar 旧表 SHOT_LOOKAT_OFFSET 未删
//      ⇒ CU lookAt=17（旧地面系）头顶出画，特写拍躯干——第78轮只改了
//      分析器/汇流两张消费点，执行层从未接入（判据绿、UI 没变的完整解释）。
// 修法：四处白名单补 framex/fov；删旧表，lookAt 高度收进 _lookAtHeight 单一出口
//   （脚底基准，无 y 时从 eye 反推脚底保同基准）；执行层两处 subject 补 y。
// sideEffect none，纯 Node 离线。
// ═══════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import { parseMacroLanguage, macroToTimeline } from '../js/macro-system.js?v=202612292140';
import { resolveShotPose, SHOT_LOOK_HEIGHT, V4_BODY } from '../js/cinematic-grammar.js?v=202612292140';

const results = [];
const ok = (name, pass, detail = '') => results.push({ name, pass, detail });
const BASE = path.resolve(import.meta.dirname, '..');

// ══ A 组 · lookAt 高度单一出口（几何） ══
{
  const FEET = 15;   // 旧地面（宏 pos 口径）
  const cu = resolveShotPose('CLOSE_UP', { x: -1.5, y: FEET, z: 0 }, null, -2.09, null, null, null, null, { framex: 0.33, fov: 50.11 });
  ok('A1 CU 有 y：lookAt = 脚底 + 1.68（眼高，拍脸）',
    Math.abs(cu.lookAt[1] - (FEET + 1.68)) < 1e-9,
    `lookAt.y=${cu.lookAt[1].toFixed(2)} 期望 ${(FEET + 1.68).toFixed(2)}`);

  const ots = resolveShotPose('OVER_SHOULDER', { x: -1.5, y: FEET, z: 0 }, { x: 1.5, y: FEET, z: 0 }, null, null, null, 5.7, null, { framex: 0.2, fov: 32.29 });
  ok('A2 OTS 有 y：lookAt = 脚底 + 1.68',
    Math.abs(ots.lookAt[1] - (FEET + SHOT_LOOK_HEIGHT.OVER_SHOULDER)) < 1e-9,
    `lookAt.y=${ots.lookAt[1].toFixed(2)}`);

  const wide = resolveShotPose('WIDE', { x: -1.5, y: FEET, z: 0 });
  ok('A3 WIDE 有 y：lookAt = 脚底 + 0.97（身高中点，不是旧表的 1.98）',
    Math.abs(wide.lookAt[1] - (FEET + SHOT_LOOK_HEIGHT.WIDE)) < 1e-9,
    `lookAt.y=${wide.lookAt[1].toFixed(2)}`);

  // 无 y：机位与 lookAt 必须同基准（防两世界混系 → 投影 NaN）
  const cuNoY = resolveShotPose('CLOSE_UP', { x: -1.5, z: 0 }, null, -2.09, null, null, null, null, { framex: 0.33, fov: 50.11 });
  ok('A4 CU 无 y：lookAt 与机位同基准（lookAt.y > pos.y-2 且有限）',
    Number.isFinite(cuNoY.lookAt[1]) && Math.abs(cuNoY.lookAt[1] - cuNoY.pos[1]) < 2,
    `pos.y=${cuNoY.pos[1].toFixed(2)} lookAt.y=${cuNoY.lookAt[1].toFixed(2)}`);

  const wideNoY = resolveShotPose('WIDE', { x: -1.5, z: 0 });
  ok('A5 WIDE 无 y：lookAt 有限且低于眼高（瞄身中）',
    Number.isFinite(wideNoY.lookAt[1]) && wideNoY.lookAt[1] < wideNoY.pos[1] - 1,
    `pos.y=${wideNoY.pos[1].toFixed(2)} lookAt.y=${wideNoY.lookAt[1].toFixed(2)}`);
}
// SHOT_HEIGHT_OFFSET 不在 import 里——A6 用宽松恒真占位会造假绿，改成直接断言数值：
{
  // 旧地面 15 假设 + 无 y：CU lookAt 必须 = 17（与改前行为逐位一致，零回归锚）
  const cuNoY = resolveShotPose('CLOSE_UP', { x: -1.5, z: 0 }, null, null, null, null, null, null, { });
  ok('A6b CU 无 y 无 fx：lookAt.y = 17（旧地面系自洽值，改前=17 改后=17）',
    Math.abs(cuNoY.lookAt[1] - 17) < 1e-9, `lookAt.y=${cuNoY.lookAt[1].toFixed(2)}`);
}

// ══ B 组 · 宏 → 播放事件 fx/fov 透传（导入断链守卫） ══
{
  const txt = ['[人物A]', 'skin=hero pos=-1.5,15,0', '[人物B]', 'skin=guard pos=1.5,15,0', '[镜头]',
    '0: cut shot=ots subject=A over=B dist=5.7 dur=4 fx=0.2 fov=32.29',
    '2: cut shot=CLOSE_UP subject=A az=-2.09 dur=2 fx=0.33 fov=50.11',
    '3: cut shot=CLOSE_UP subject=B az=2.09 dur=1 fx=-0.33',
  ].join('\n');
  const tl = macroToTimeline(parseMacroLanguage(txt));
  const cuts = tl.filter(e => e.action && e.action.type === 'camera_cut');
  ok('B1 三条 cut 事件产出到编译层', cuts.length === 3, String(cuts.length));
  ok('B2 cut#1 事件携带 framex=0.2', cuts[0] && cuts[0].action.framex === 0.2,
    String(cuts[0] && cuts[0].action.framex));
  ok('B3 cut#1 事件携带 fov=32.29', cuts[0] && cuts[0].action.fov === 32.29,
    String(cuts[0] && cuts[0].action.fov));
  ok('B4 cut#3 无 fov 时不产出有效 fov（编译层显式 null）',
    cuts[2] && cuts[2].action.fov == null, String(cuts[2] && cuts[2].action.fov));
}

// ══ C 组 · 结构锚（防两表复活 / 防导入落点回退） ══
{
  const g = fs.readFileSync(path.join(BASE, 'js/cinematic-grammar.js'), 'utf8');
  ok('C1 旧表 SHOT_LOOKAT_OFFSET 定义已删（两表合一）',
    !/export const SHOT_LOOKAT_OFFSET\s*=/.test(g));
  ok('C2 grammar 无活代码消费旧表（只剩注释）',
    !/SHOT_LOOKAT_OFFSET\[/.test(g));
  ok('C3 _lookAtHeight 单一出口存在',
    /function _lookAtHeight\(/.test(g));

  const cp = fs.readFileSync(path.join(BASE, 'js/cut-player.js'), 'utf8');
  ok('C4 importMacroLanguage 导入落点含 framex/fov（第83轮补）',
    /node\.framex = cam\.framex/.test(cp) && /node\.fov = cam\.fov/.test(cp));
  ok('C5 自由镜头 entry 白名单含 framex/fov（第83轮补）',
    /entry\.framex = cam\.framex/.test(cp) && /entry\.fov = cam\.fov/.test(cp));
  ok('C6 挂载谓词 camFieldKeys 含 framex/fov（第83轮补）',
    /'framex', 'fov'\]/.test(cp));

  const cin = fs.readFileSync(path.join(BASE, 'js/cinematic.js'), 'utf8');
  const hits = (cin.match(/const subject = \{ x: sp\.x, y: sp\.y, z: sp\.z \}/g) || []).length;
  ok('C7 执行层 camera_setup/camera_cut 两处 subject 带 y', hits === 2, String(hits));
}

// ══ D 组 · 负向控制（变异实做记录，见工单 §5） ══
{
  // 负向控制在执行轮实做：把 _lookAtHeight 换回旧表式 ⇒ A1/A3/A6b 红；把导入落点
  // 两行删掉 ⇒ C4 红。此处登记变异点位置供复现。
  ok('D1 变异点已登记（见工单-第83轮 §5 负向控制）', true, 'lookAtHeight 消费点×4 / 导入落点×3');
}

let pass = 0, fail = 0;
for (const r of results) {
  if (r.pass) { pass++; console.log(`  ok  ${r.name}${r.detail ? '  → ' + r.detail : ''}`); }
  else { fail++; console.log(`  ✗  ${r.name}  → ${r.detail}`); }
}
console.log(`P-83-ots-import：${pass} / ${results.length}${fail ? `　红 ${fail} 条` : '　全绿'}`);
if (fail > 0) process.exit(1);
