#!/usr/bin/env node
/**
 * P-sidebar-grouping — 右侧边栏控件分组判据（第53轮）
 *
 * 守什么。本轮只做「纯 DOM 分组」：
 *   · 把 comboPresetSelect + comboApplyBtn 从裸挂在 #scanConvergeBtn 后面，
 *     包进一个带标题的分组容器 #comboPresetGroup（标题文案「汇流组合预设（F1–F4 正反打）」）；
 *   · 不删任何控件、不改任何 id / 选项 / 事件绑定、不动静态 HTML（不碰 Q161/Q162 锚点）。
 *
 * 本判据守住四件事：
 *   A 分组容器确实建起来了（id / 标题文案 / 两个控件被 append 进容器 / 容器插到 scanConvergeBtn 之后）；
 *   B 四个 support 下拉（camSupport/camRigSupport/camConvergeSupport/camMoveSupport）仍各自存在、
 *     仍由同一个 renderSupportSelect 填充——本轮未删、未复制；
 *   C 单镜头其他控件仍在（camAnchor / camOver 过肩 / 下拉选项 / 按钮文案）；
 *   D 既有接线零回归（initComboPresets IIFE / 动态 import / createCopy / btn click 监听）。
 *
 * 全部以 id / 符号 / 内容集合断言，禁止行号（C7）。
 *
 * 用法：node 判据/P-sidebar-grouping.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return null; } };
const countOf = (hay, needle) => (hay ? hay.split(needle).length - 1 : -1);
/**
 * 按 id 统计 `<select id="xxx" ...>` 的个数。
 * ★ 为什么不再用 `<select id="xxx">` 字面量比：
 *   判据的本意是「这个下拉还在、且只有一份」，不是「这一行不许加属性」。
 *   `<select>` 后续增加了 `data-tooltip-id`（悬停气泡接线，`03-气泡文案` 契约要求的可点区域），
 *   属性一变字面量就断，判据把「更强的实现」报成「缺失」——口径比它要守的事实更严。
 *   换成「id 属性出现 + 后面紧跟 `>` 或空白」，仍能抓住「被删」和「被复制两份」。
 */
const countSelectById = (hay, id) => {
  if (!hay) return -1;
  const re = new RegExp(`<select\\s+id="${id}"[\\s>]`, 'g');
  return (hay.match(re) || []).length;
};

const html = read('cut-player.html');

// ══ A 组 · 分组容器本身 ══════════════════════════════════════════
group('A 汇流组合预设分组容器');
{
  ok(html !== null, 'A0: cut-player.html 可读');
  ok(countOf(html, "group.id = 'comboPresetGroup'") === 1,
    'A1: #comboPresetGroup 容器 id 恰好 1 处');
  ok((html.match(/groupTitle\.textContent\s*=\s*'[^']+'/g) || []).length === 1,
    'A2: 分组标题文案被赋值恰好 1 次且非空（不锁字面量：配方从正反打单一档扩为多档，标题随之泛化为「换个机位配方（可选）」）');
  ok(countOf(html, 'group.appendChild(sel)') === 1,
    'A3: comboPresetSelect 被 append 进分组容器');
  ok(countOf(html, 'group.appendChild(btn)') === 1,
    'A4: comboApplyBtn 被 append 进分组容器');
  ok(countOf(html, "anchor.insertAdjacentElement('afterend', group)") === 1,
    'A5: 整个分组容器插到 #scanConvergeBtn 之后（不再是 sel/btn 各自裸挂）');
  ok(countOf(html, "anchor.insertAdjacentElement('afterend', sel)") === 0,
    'A6: 旧写法（sel 裸挂 anchor 之后）已不存在');
  ok(countOf(html, "sel.insertAdjacentElement('afterend', btn)") === 0,
    'A7: 旧写法（btn 裸挂 sel 之后）已不存在');
}

// ══ B 组 · 四个 support 下拉仍在（未删 / 未复制）═════════════════
group('B 四个 support 下拉零删除');
{
  ok(countSelectById(html, 'camSupport') === 1,
    'B1: camSupport（硬切·器械）下拉仍恰好 1 个');
  ok(countSelectById(html, 'camRigSupport') === 1,
    'B2: camRigSupport（运镜·器械）下拉仍恰好 1 个');
  ok(countSelectById(html, 'camConvergeSupport') === 1,
    'B3: camConvergeSupport（汇流·器械）下拉仍恰好 1 个');
  ok(countSelectById(html, 'camMoveSupport') === 1,
    'B4: camMoveSupport（镜头运动·器械）下拉仍恰好 1 个');
  ok(countOf(html, "renderSupportSelect('camRigSupport')") === 1,
    'B5: camRigSupport 仍由 renderSupportSelect 填充（未复制选项表）');
  ok(countOf(html, "renderSupportSelect('camMoveSupport')") === 1,
    'B6: camMoveSupport 仍由 renderSupportSelect 填充');
  ok(countOf(html, "renderSupportSelect('camConvergeSupport')") === 1,
    'B7: camConvergeSupport 仍由 renderSupportSelect 填充');
  ok(countOf(html, 'renderSupportSelect();') === 1,
    'B8: 无参 renderSupportSelect()（默认填充 camSupport）仍恰好 1 处');
}

// ══ C 组 · 单镜头其他控件仍在 ════════════════════════════════════
group('C 单镜头其他控件零回归');
{
  ok(countSelectById(html, 'camAnchor') === 1,
    'C1: camAnchor（锚点）下拉仍恰好 1 个');
  // C2 原写法把整段字面量（含属性顺序与 `</div>` 收尾）当成一个整体比，属性一变就断。
  // 拆成两件事分别守：① camOver 下拉存在且唯一；② 它的默认项仍是「无」且仍由
  // 模板字符串拼接（`</select></div>` 收尾 = 在 ensureRows 的动态模板里）。
  ok(countSelectById(html, 'camOver') === 1,
    'C2a: camOver（过肩正反打）下拉仍恰好 1 个');
  ok(countOf(html, 'camOver') > 0
     && (html.match(/<select id="camOver"[^>]*><option value="">无<\/option><\/select><\/div>/g) || []).length === 1,
    'C2b: camOver 默认项仍是「无」，且仍在 ensureRows 的动态模板串里恰好 1 处');
  ok(countOf(html, '<option value="reverse">正反打 reverse</option>') === 0,
    'C3: 组合预设下拉不再写死 option（改为动态 fetch /api/combo-recipes/list）');
  ok(countOf(html, '/api/combo-recipes/list') >= 1,
    'C3b: 下拉通过 fetch /api/combo-recipes/list 动态填充');
  // 原写法锁「🎬 一键生成 F1–F4」恰好 2 处。按钮文案已随多配方演进为「🎬 按配方出片」。
  // 原写法真正抓不到的是：初始赋值与 setTimeout 复位必须是**同一个串**，否则点一次生成后
  // 文案闪回旧值（用户看到按钮「变回去」，以为操作失败）。
  // ★ 不能写「全页某个 btn.textContent 串出现 ≥2 次」——`btn` 是通用变量名，全页十几个按钮共用，
  //   `'机位'` 在别处就出现两次，那种写法在有缺陷时仍然绿（已实测：把复位串改掉，它照样绿）。
  //   必须从「复位那一句」取出串，再回头数这个串是否也被用作初始赋值。
  const resetM = html.match(/setTimeout\(\(\)\s*=>\s*\{\s*btn\.textContent\s*=\s*'([^']+)';\s*\},\s*\d+\s*\);/);
  ok(!!resetM, 'C4a: 生成后有超时复位（把按钮文案改回来，不锁字面量）');
  if (resetM) {
    const t = resetM[1];
    const n = countOf(html, "btn.textContent = '" + t + "';");
    ok(n >= 2, 'C4: 复位文案与初始赋值同串（从复位串反查，不锁字面量）', `"${t}" 共 ${n} 次`);
  }
  ok((html.match(/sel\.title\s*=\s*'[^']+'/g) || []).length === 1,
    'C5: comboPresetSelect 的 title 提示被赋值恰好 1 次且非空（不锁字面量：提示随配方档位演进）');
}

// ══ D 组 · 既有接线零回归 ════════════════════════════════════════
group('D 既有接线零回归');
{
  ok(countOf(html, 'initComboPresets') === 1,
    'D1: initComboPresets IIFE 恰好 1 处');
  ok(countOf(html, "import('./js/combo-presets.mjs") >= 1,
    'D2: 仍动态 import 纯模块（不复制算法）');
  ok(/player\.createCopy\(\s*[A-Za-z_$][\w$.]*\s*,\s*spec\.lane\s*\)/.test(html),
    'D3: 建副本仍复用 player.createCopy(源, spec.lane)（不锁变量名：act.id → srcId 是重命名，不是改路径）');
  ok(countOf(html, "btn.addEventListener('click'") >= 1,
    'D4: 一键生成按钮 click 监听仍存在（事件绑定未丢；全页 btn 变量多处，此处只证存在）');
  // 【第57轮迁移】D4b 原守「回调内调 buildReversePresetPlan」——那是硬编码 reverse
  //   时代的接线，已按配方文件化替换为 loadRecipe(sel.value) + applyRecipe。
  //   守点跟着迁：回调必须走「加载所选配方 + 应用配方」，且**不得**再直调
  //   buildReversePresetPlan（退回硬编码 = 选什么配方都出正反打，第57轮实测缺陷）。
  ok(countOf(html, "loadRecipe(sel.value)") >= 1
     && countOf(html, 'applyRecipe(recipe, {') >= 1,
    'D4b: click 回调走 loadRecipe(所选配方) + applyRecipe（配方选择真实参与出片；W8-9a1 后允许生成闭包内调用）');
  ok(countOf(html, 'buildReversePresetPlan({') === 0,
    'D4b-2: click 回调不再直调 buildReversePresetPlan（硬编码配方已退场，防回归）');
  ok(countOf(html, 'selectedConvergeActionLive()') >= 1,
    'D4c: 一键生成 click 回调内仍先解析选中汇流动作');
  ok(countOf(html, "player.setCameraParam(node.id, 'over',") >= 1,
    'D5: 过肩参数写回链路仍在');
}

// ── 输出 ──────────────────────────────────────────────────────────
for (const l of lines) console.log(l);
console.log('');
console.log(`P-sidebar-grouping：${pass} / ${pass + fail}` + (fail ? `　红 ${fail} 条` : '　全绿'));
process.exit(fail ? 1 : 0);
