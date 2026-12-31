#!/usr/bin/env node
/**
 * P-l47fg-converge-gate.mjs — L47-F 汇流生成点全接线 + L47-G 生成后只读复检（第66轮）。
 *
 * 病灶（第65轮审计）：
 *   F：全仓 group 生成点 4 处，接线 3 处（addConvergeBtn:4218 / 平铺:8080 / 配方步骤:15109）。
 *      扫描汇流面板「＋ 生成」直接 addCameraNode，不过 validateConvergeStance
 *      ⇒ 一攻一守可经此入口生成混编组。
 *   G：闸门只在生成时跑；生成后把成员动作拖进组窗口、或改动作类型，可造出混编组
 *      且卡片无任何提示（renderFlowGraph 不复核）。
 *
 * 修法：
 *   F：第四入口补同一校验（同文案）；本判据把「生成点清单 + 每点必接线」写成机器扫描
 *      （按 addCameraNode({type:'group' 现场提取，不写死行号），第五入口再漏会被抓。
 *   G：flowCameraTexts 对 group/converge 组卡按合并集 M 现算 stance（getActionMeta 与
 *      validateConvergeStance 同一真值源），混编时时序层追加「· 攻守混编」警示并染红
 *      （只读，不阻断渲染）。
 *
 * 注：宏导入（importMacroLanguage）是已生成项目的数据回放，不是生成决策，不设闸门；
 *     导入的混编组同样会被 G 的复检标出 —— 显示层兜底，不阻断往返。
 */
import path from 'node:path';
import { readFileSync } from 'node:fs';
// 版本戳：判据动态加载产品模块时必须与产品内部说明符同 URL，否则同一模块分裂成两个实例。
const AV = JSON.parse(readFileSync(path.join(path.resolve('.'), 'asset-version.json'), 'utf8')).v;
const F_ = (p) => 'file:///' + path.join(path.resolve('.'), p).replace(/\\/g, '/') + '?v=' + AV;

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (detail ? ' —— ' + detail : '')); }
};

const HTML = 'cut-player.html';
const readSrc = () => readFileSync(path.resolve('.', HTML), 'utf8');

// ═══ 生成点扫描（判据核心，A 组与 D 组变异共用）═══
// 提取全部「addCameraNode(<obj 字面量含 type: 'group'>)」生成点；
// 每点向前 45 行内必须出现 validateConvergeStance 调用（同一 handler 内）。
function scanGenerationPoints(src) {
  const lines = src.split(/\r?\n/);
  const points = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/addCameraNode\(/.test(lines[i])) continue;
    // 生成点判定：本行至其后 3 行内出现 type: 'group'
    const window = lines.slice(i, i + 3).join('\n');
    if (!/type:\s*'group'/.test(window)) continue;
    // 接线判定：向上 45 行内有 validateConvergeStance(
    const back = lines.slice(Math.max(0, i - 45), i + 1).join('\n');
    const gated = /validateConvergeStance\(/.test(back);
    points.push({ line: i + 1, gated });
  }
  return points;
}

console.log('=== A. 生成点全清单 + 每点必接线必反馈（现场提取，不写死行号） ===');
{
  const src = readSrc();
  const pts = scanGenerationPoints(src);
  ok(pts.length === 4, 'group 生成点共 4 处（增减一处都算清单漂移，须人工确认后改本判据）',
    '实际 ' + pts.length + ' @ ' + pts.map(p => p.line).join('/'));
  const ungated = pts.filter(p => !p.gated);
  ok(ungated.length === 0, '4 处生成点全部接 validateConvergeStance（无漏网入口）',
    ungated.length ? '未接线 @ ' + ungated.map(p => p.line).join('/') : '');
  // 反馈形态四处有意不同（第66轮取证）：主入口 4223 / 扫描入口 14927 长文案 alert；
  // 平铺 8086 短文案 alert；配方步骤 15143 批量语义 console.warn + skippedS 计数。
  // 断言「必有反馈」而非「同文案」——静默拒绝（拒了但用户无感知）才算缺陷。
  const lines = src.split(/\r?\n/);
  for (const p of pts) {
    const back = lines.slice(Math.max(0, p.line - 1 - 45), p.line).join('\n');
    ok(/validateConvergeStance\(/.test(back) && /(alert\(|console\.warn\(|skippedS\+\+)/.test(back),
      `生成点 :${p.line} 接线且被拒时有用户可感知反馈`);
  }
  const alertCount = (src.match(/汇流组生成被拒/g) || []).length;
  ok(alertCount === 3, 'alert 文案 3 处（4223/8086/14927；15109 为批量跳过语义）', '实际 ' + alertCount);
}

console.log('=== B. validateConvergeStance 真跑（CutPlayer 离线） ===');
const { CutPlayer } = await import(F_('js/cut-player.js'));
CutPlayer.prototype._init = function () {};
function mkScene(aType, bType) {
  const p = new CutPlayer({ clientWidth: 800, clientHeight: 500 });
  const tA = p.addTrack('hero', [0, 15, 0]); tA.id = 'A';
  const tB = p.addTrack('hero', [8, 15, 0]); tB.id = 'B';
  p.addNode('A', { type: aType, duration: 1.2, target: 'B' }, 1.0);
  p.addNode('B', { type: bType, duration: 1.2, target: 'A' }, 1.0);
  return p;
}
{
  const p = mkScene('throw_light', 'parry_kick');
  const v = p.validateConvergeStance(['A', 'B'], 1.5);
  ok(v.ok === false && v.conflicts.length === 2, '一攻一守拒（conflicts 两端列出）',
    JSON.stringify(v));
  const p2 = mkScene('throw_light', 'throw_heavy');
  ok(p2.validateConvergeStance(['A', 'B'], 1.5).ok === true, '两攻放（对掷语义成立）');
  const p3 = mkScene('parry_kick', 'dodge_weapon');
  ok(p3.validateConvergeStance(['A', 'B'], 1.5).ok === true, '两守放（各自来袭语义成立）');
  const p4 = mkScene('throw_light', 'idle');
  ok(p4.validateConvergeStance(['A', 'B'], 1.5).ok === true, '武器动作与非武器动作混编不受限（用户裁决第4项口径）');
  const p5 = mkScene('throw_light', 'parry_kick');
  ok(p5.validateConvergeStance(['A', 'B'], 9.5).ok === true, '窗外时刻不参与判定（接管窗语义 n.time<=t<n.time+dur）');
}

console.log('=== C. L47-G 只读复检（html 源静态断言） ===');
{
  const src = readSrc();
  // 版本戳（?v=YYYYMMDDHHmm）与裸路径指向同一模块，断言允许其后跟可选查询串。
  ok(/import\s*\{\s*getActionMeta\s*\}\s*from\s*'\.\/js\/node-registry\.js(?:\?[^']*)?'/.test(src),
    'html 主模块 import getActionMeta（与 validateConvergeStance 同真值源）');
  ok(/let mixedStance = false;/.test(src) && /mixedStance = seenA && seenD;/.test(src),
    'flowCameraTexts 对组卡按合并集 M 现算 stance（seenA/seenD 汇编）');
  ok(/if\s*\(mixedStance\)\s*timeLine \+= ' · 攻守混编';/.test(src),
    '混编时时序层追加「· 攻守混编」文字');
  ok(/texts\.mixedStance \? '#fca5a5'/.test(src),
    'renderFourLayerCard 时序层对混编卡染警示色（消费 texts.mixedStance）');
  ok(/node\.type === 'group' \|\| node\.type === 'converge'/.test(src),
    '复检只对 group/converge 组卡（不误伤副本卡/自由镜头卡）');
}

console.log('=== D. 变异自证：剥离第四入口闸门，扫描必须红 ===');
{
  const src = readSrc();
  const marker = '【第66轮·L47-F（原名 L37-F）】武器态势校验';
  const i0 = src.indexOf(marker);
  ok(i0 > 0, '第四入口闸门注释标记存在（定位锚）');
  // 变异：删掉从标记到 addCameraNode 调用之间的闸门段（内存字符串，不落盘）
  const iEnd = src.indexOf('player.addCameraNode(', i0);
  const mutated = src.slice(0, i0) + src.slice(iEnd);
  const pts = scanGenerationPoints(mutated);
  const ungated = pts.filter(p => !p.gated);
  ok(ungated.length === 1, '剥离闸门后扫描恰好抓到 1 个未接线生成点（判据有判别力）',
    '未接线数 ' + ungated.length);
  ok(scanGenerationPoints(src).every(p => p.gated), '真源码仍全接线（变异未落盘、真态回绿）');
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
