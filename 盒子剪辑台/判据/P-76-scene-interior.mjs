#!/usr/bin/env node
/**
 * P-76-scene-interior.mjs — 室内场景键判据（第76轮·D3）
 * ============================================================
 * 病灶（工单-第75轮 §诚实遗留 第 3 条）：17 个场景键里没有任何室内键，
 *   「深夜咖啡馆」被就近归类成 village —— 播放端会真的建出一座村庄。
 *   这不是"模糊"，是**错景**。外部参照 HOWC（分层开集识别）的准则：
 *   「取有证据支撑的最具体层级，绝不自信地给出错误叶子」。
 *
 * 本判据守四件事：
 *   S组 正向：室内词必须判成 interior。
 *   回归：既有键一个都不能动（村庄/酒馆/寺庙/道场/森林）。
 *   负向：台词里的室内词不得污染室外场景（复用第75轮剥引号）。
 *   同源：分镜 IR 枚举与节点注册表枚举必须都含 interior（两处加键，不许只加一处）。
 *
 * sideEffect: none（只读）
 * requires: none（纯 Node 离线）
 */
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';
import { storyboard_to_macro } from '../js/converters/local/storyboard_to_macro.js?v=202612292140';
import { SB_IR_ENUMS } from '../js/converters/storyboard-ir.js?v=202612292140';
import { SCENE_TYPES_12 } from '../js/node-registry.js?v=202612292140';

const results = [];
const assert = (name, ok, detail = '') => results.push({ name, ok, detail });

const sceneOf = (story) => {
  const out = String(storyboard_to_macro(story_to_storyboard(story).output).output || '');
  return (out.match(/^type=(.+)$/m) || ['', ''])[1].trim();
};

// ══ S组 正向：室内词 ══
{
  const cases = [
    ['深夜咖啡馆。A独坐吧台。', 'interior', '咖啡馆'],
    ['餐厅里。A和B面对面坐着。', 'interior', '餐厅'],
    ['卧室。A躺下。', 'interior', '卧室'],
  ];
  for (const [story, want, label] of cases) {
    const got = sceneOf(story);
    assert(`S1 ${label}→${want}`, got === want, `实际 type=${got}`);
  }
}

// ══ S2 既有键零回归 ══
{
  const cases = [
    ['村庄的广场上。A走向B。', 'village', '村庄'],
    ['酒馆门口。A推门。', 'village', '酒馆'],
    ['寺庙的院子里。A拜佛。', 'temple', '寺庙'],
    ['道场中央。A行礼。', 'dojo', '道场'],
    ['森林深处。A穿过灌木。', 'forest', '森林'],
  ];
  for (const [story, want, label] of cases) {
    const got = sceneOf(story);
    assert(`S2 ${label}→${want}（既有键零回归）`, got === want, `实际 type=${got}`);
  }
}

// ══ S3 负向控制：台词不得污染 ══
{
  const got = sceneOf('海边悬崖。A对B说：“我们去咖啡馆坐坐。”');
  assert('S3 台词里的「咖啡馆」不得把悬崖判成 interior（负向控制）',
    got !== 'interior', `实际 type=${got}`);
}

// ══ S4 两处枚举同源 ══
{
  const a = (SB_IR_ENUMS.sceneTypes || []).includes('interior');
  const b = (SCENE_TYPES_12 || []).includes('interior');
  assert('S4-a 分镜 IR 枚举（storyboard-ir.js SCENE_TYPES）含 interior', a,
    `共 ${(SB_IR_ENUMS.sceneTypes || []).length} 键`);
  assert('S4-b 节点注册表枚举（node-registry.js）含 interior', b,
    `共 ${(SCENE_TYPES_12 || []).length} 键`);
}

let pass = 0, fail = 0;
for (const r of results) { console.log((r.ok ? '✓' : '✗') + ' ' + r.name + (r.detail ? '  [' + r.detail + ']' : '')); r.ok ? pass++ : fail++; }
console.log(`\nP-76-scene-interior: 通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
