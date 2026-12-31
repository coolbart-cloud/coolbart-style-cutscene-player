/**
 * _verify-camera-coverage.mjs — Wave11 动作→机位覆盖反查 自检脚本
 *
 * 跑法：node js/converters/local/_verify-camera-coverage.mjs
 *
 * 三组断言：
 *   A. 电影级问候预设（cinematic-greeting.mjs）原本就是导演精剪：所有动作要么落在
 *      全景段、要么落在正拍本角色的切点上——补漏应**零插入**（不跟导演已定的切点打架）。
 *   B. 构造一个「动作起点落在别人机位里」的宏：未覆盖动作确实被补了 cut。
 *   C. 补过的宏再跑一遍：不重复插（幂等/不动点）。
 */

import { ensureCameraCoverageForAllActions } from './_camera-coverage.mjs?v=202612292140';
import { cinematicGreeting } from '../../../过期/旧预设冗余-20261228/presets/cinematic/cinematic-greeting.mjs?v=202612292140';

let failures = 0;
function check(name, cond, detail) {
  if (cond) {
    console.log(`  ✓ ${name}`);
  } else {
    failures++;
    console.error(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`);
  }
}

// ── 测试 A：cinematic-greeting 精剪宏不应被乱补 ──
console.log('\n[A] cinematic-greeting 原精剪宏：不应插入竞争 cut');
{
  const macro = cinematicGreeting.macro;
  const { text, warnings } = ensureCameraCoverageForAllActions(macro);
  check('原宏逐字节不变（零插入）', text === macro,
    `插入了 ${(text === macro) ? 0 : '变化'}`);
  if (text !== macro) {
    console.log('--- 差异后的镜头块 ---');
    console.log(text.split('[镜头]')[1].split('[')[0].trim());
  }
  // A@23 落在导演 cut=B 的切点上、A@28 落在 fade_out 上：应被记为 on_existing_cut_point 而非强插
  const onCut = warnings.filter(w => w.reason === 'action_on_existing_cut_point');
  console.log(`  (on_existing_cut_point 警告 ${onCut.length} 条: ` +
    onCut.map(w => `${w.char}@${w.time}`).join(', ') + ')');
  check('存在 on_existing_cut_point 警告（导演切点不被强插）', onCut.length >= 1,
    `期望 ≥1 条，实得 ${onCut.length}`);
}

// ── 测试 B：未覆盖动作确实被补 cut ──
console.log('\n[B] 未覆盖动作补 cut');
{
  // 机位全程对着 A（0~10s），B 在第 3 秒挥手 —— 观众看不到 B。
  const macro = `[场景]
type=test

[人物A]
skin=hero pos=-5,15,0
0: idle dur=10

[人物B]
skin=guard pos=5,15,0
3: wave dur=2

[镜头]
0: cut shot=medium subject=A
10: fade_out dur=1
`;
  const { text, warnings } = ensureCameraCoverageForAllActions(macro);
  const camBlock = '[镜头]' + text.split('[镜头]')[1].split('[')[0];
  check('补了一条 subject=B 的 cut', /^3:\s*cut\s+shot=medium\s+subject=B\s*$/m.test(camBlock),
    `镜头块:\n${camBlock}`);
  check('没有动到 A 自己的 cut', /^0:\s*cut\s+shot=medium\s+subject=A\s*$/m.test(camBlock));
  console.log('  补后镜头块:');
  console.log(camBlock.trim().split('\n').map(l => '    ' + l).join('\n'));

  // ── 测试 C：幂等（对补过的宏再跑一遍，零新增）──
  console.log('\n[C] 幂等：对补过的宏再跑，不重复插');
  const second = ensureCameraCoverageForAllActions(text);
  check('二跑后逐字节不变', second.text === text,
    `二跑又改了：\n${second.text}`);
  const third = ensureCameraCoverageForAllActions(second.text);
  check('三跑仍不动点', third.text === text);
}

// ── 测试 D：F1-F4 同尾叠层里「落在别人窗口」的动作逐个补 ──
console.log('\n[D] 副本叠层（F1=A/F2=B/F3=A/F4=B）里错位的动作被补');
{
  // 模拟 injectGroupCopiesIntoMacro 产物：组主行 + 4 条同尾副本。
  // 覆盖段：[0,2)={A} [2,4)={B} [4,6)={A} [6,8)={B}
  // B@1 落在 F1(A) 段、A@3 落在 F2(B) 段、B@5 落在 F3(A) 段 → 都该补。
  // A@0 落在 F1(A) 段、B@7 落在 F4(B) 段 → 已覆盖，不补。
  const macro = `[场景]
type=test

[人物A]
skin=hero pos=-5,15,0
0: idle dur=8
3: nod dur=1

[人物B]
skin=guard pos=5,15,0
1: wave dur=1
5: turn dur=1
7: idle dur=1

[镜头]
0: group group=A,B subjects=A,B dur=8
0: cut shot=OVER_SHOULDER subject=A over=B dur=8 copyOf=n001 lane=1
2: cut shot=OVER_SHOULDER subject=B over=A dur=6 copyOf=n002 lane=2
4: cut shot=CLOSE_UP subject=A dur=4 copyOf=n003 lane=3
6: cut shot=CLOSE_UP subject=B dur=2 copyOf=n004 lane=4
`;
  const { text } = ensureCameraCoverageForAllActions(macro);
  const camBlock = '[镜头]' + text.split('[镜头]')[1].split('[')[0];
  console.log('  补后镜头块:');
  console.log(camBlock.trim().split('\n').map(l => '    ' + l).join('\n'));
  check('补了 B@1', /^1:\s*cut\s+shot=medium\s+subject=B\s*$/m.test(camBlock));
  check('补了 A@3', /^3:\s*cut\s+shot=medium\s+subject=A\s*$/m.test(camBlock));
  check('补了 B@5', /^5:\s*cut\s+shot=medium\s+subject=B\s*$/m.test(camBlock));
  check('A@0 已覆盖不重复', (camBlock.match(/^0:\s*cut\s+shot=medium\s+subject=A\s*$/gm) || []).length === 0);
  check('B@7 已覆盖不重复', (camBlock.match(/^7:\s*cut\s+shot=medium\s+subject=B\s*$/gm) || []).length === 0);

  // 幂等
  const second = ensureCameraCoverageForAllActions(text);
  check('[D] 幂等：二跑零新增', second.text === text,
    `二跑改动:\n${second.text}`);
}

// ── 测试 E：空输入 / 解析失败不炸 ──
console.log('\n[E] 鲁棒性');
{
  check('空串原样返回', ensureCameraCoverageForAllActions('').text === '');
  check('纯空白原样返回', ensureCameraCoverageForAllActions('   \n  ').text.trim() === '');
}

console.log(`\n${failures === 0 ? '全部通过 ✓' : `失败 ${failures} 项 ✗`}`);
process.exit(failures === 0 ? 0 : 1);
