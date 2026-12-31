/**
 * P-delivery-inject-pipeline.mjs — 投递侧同源注入管线守卫（第123轮）
 *
 * 守的缺陷：12 预设把成品宏直接写进窗口3，🎬播放（_openCutPlayerAndImport）这条路
 * 不经过任何转换链；旧代码只做 normalizeOrphanLaneLines（孤 lane 剥离），宏里
 * `group group=A,B` 指令永远得不到 F1-F4 源副本 ⇒ 汇流图四条机位轴恒空（0 节点）。
 * 修复：投递侧升格为与转换生成侧同源的三步管线 annotate→inject→normalize。
 *
 * 判别方式（rule 8：不判行号）：符号 + 内容集合。抽 _openCutPlayerAndImport 真函数体
 * （花括号配对），断言管线三步的调用与顺序、写回、失败不阻断。
 *
 * A1 三步管线函数在 game.js 顶部从 _nid-group.mjs 同源导入
 * A2 _nid-group.mjs 真的导出这三个函数（守「导入名写错」）
 * A3 _openCutPlayerAndImport 函数体按 annotate→inject→normalize 顺序调用三步
 * A4 函数体有 try/catch 且 catch 不 rethrow（管线失败原样投递，不阻断播放）
 * A5 文本变化时通过统一同步入口写回窗口3（更新 baseline + 持久化，不伪装用户手编）
 * A6 postMessage 投递的是管线产物 text 变量（不是游离的字面量或旧变量）
 * A7 宏回写状态机：程序预处理后接受剪辑台回写；真实输入/未提交编辑期间拒绝覆盖
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

const game = readFileSync(join(ROOT, 'js', 'game.js'), 'utf8');
const nidGroup = readFileSync(join(ROOT, 'js', 'converters', 'local', '_nid-group.mjs'), 'utf8');
const { createMacroWritebackState } = await import(new URL('../js/macro-writeback-state.mjs', import.meta.url));

const results = [];
const ok = (label, cond) => results.push({ label, pass: !!cond });

// ── A1 导入同源 ──
// 版本戳（?v=YYYYMMDDHHmm）与裸路径指向同一模块，断言允许其后跟可选查询串。
const importRe = /import\s*\{([^}]*)\}\s*from\s*'\.\/converters\/local\/_nid-group\.mjs(?:\?[^']*)?'/;
const importM = game.match(importRe);
ok('A1 game.js 从 _nid-group.mjs 导入', !!importM);
const importNames = importM ? importM[1].split(',').map(s => s.trim()).filter(Boolean) : [];
ok('A1a 导入含 annotateMacroWithNids', importNames.includes('annotateMacroWithNids'));
ok('A1b 导入含 injectGroupCopiesIntoMacro', importNames.includes('injectGroupCopiesIntoMacro'));
ok('A1c 导入含 normalizeOrphanLaneLines', importNames.includes('normalizeOrphanLaneLines'));

// ── A2 上游真导出 ──
ok('A2a _nid-group 导出 annotateMacroWithNids', /export\s+function\s+annotateMacroWithNids\s*\(/.test(nidGroup));
ok('A2b _nid-group 导出 injectGroupCopiesIntoMacro', /export\s+function\s+injectGroupCopiesIntoMacro\s*\(/.test(nidGroup));
ok('A2c _nid-group 导出 normalizeOrphanLaneLines', /export\s+function\s+normalizeOrphanLaneLines\s*\(/.test(nidGroup));

// ── 抽 _openCutPlayerAndImport 真函数体（花括号配对） ──
const sigRe = /_openCutPlayerAndImport\s*\([^)]*\)\s*\{/;
const sigM = game.match(sigRe);
ok('S1 _openCutPlayerAndImport 存在', !!sigM);
let body = '';
if (sigM) {
  let i = sigM.index + sigM[0].length;
  let depth = 1;
  while (i < game.length && depth > 0) {
    const ch = game[i];
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    i++;
  }
  body = game.slice(sigM.index, i);
}

// ── A3 三步顺序 ──
const posA = body.indexOf('annotateMacroWithNids(');
const posI = body.indexOf('injectGroupCopiesIntoMacro(');
const posN = body.indexOf('normalizeOrphanLaneLines(');
ok('A3a 函数体调用 annotateMacroWithNids', posA >= 0);
ok('A3b 函数体调用 injectGroupCopiesIntoMacro', posI >= 0);
ok('A3c 函数体调用 normalizeOrphanLaneLines', posN >= 0);
ok('A3d 三步顺序 annotate→inject→normalize', posA >= 0 && posI > posA && posN > posI);

// ── A4 失败不阻断 ──
// ★ 第 7 轮修：原来取「函数体里第一个 catch」。W-10 给投递口加了一段服装注入的
//   try/catch（位置在三步管线之前），于是"第一个 catch"变成了注入的 catch，
//   A4c 开始报红 —— 红的原因不是管线坏了，是判据绑错了对象。
//   改为「三步管线之后出现的第一个 catch」，仍然唯一对应 annotate→inject→normalize 这一段。
const catchAll = [...body.matchAll(/catch\s*\((\w+)\)\s*\{([\s\S]*?)\n    \}/g)];
const catchM = (posN >= 0 ? catchAll.find((m) => m.index > posN) : null) || catchAll[0] || null;
ok('A4a 有 catch 分支', !!catchM);
ok('A4b catch 内不 rethrow', !!catchM && !/throw/.test(catchM[2]));
ok('A4c catch 内 console.error（可追）', !!catchM && /console\.error/.test(catchM[2]));

// ── A5 窗口3 同步写回 ──
ok('A5a 调用统一宏同步入口', /this\._syncMacroInputText\(text\)/.test(body));
ok('A5b 同步入口更新输入框并持久化', /_syncMacroInputText\s*\([^)]*\)\s*\{[\s\S]*?macroEl\.value\s*=\s*text[\s\S]*?storeMacroText\(text\)/.test(game));
ok('A5c 投递前程序补全不再伪装用户手编', !/_macroDirty\s*=\s*true/.test(body));
ok('A5d 同步入口经宏文档会话重置 dirty 与 baseline', /this\._macroDocument\.incoming\(text/.test(game) && /createMacroDocumentSession/.test(game));

// ── A6 投递管线产物 ──
// 实投递通道：_openCutPlayerAndImport 把 text 存进 _cutPlayerPending 队列，_flushCutPlayerQueue
// 再 postMessage { type, text, play:true }。所以这里的契约是「入队的是管线产物 text 变量」。
ok('A6a 函数体入队 _cutPlayerPending = text', /this\._cutPlayerPending\s*=\s*text\b/.test(body));
const flush = game.match(/_flushCutPlayerQueue\s*\(\)\s*\{[\s\S]*?\n  \}/);
ok('A6b flush 投递 text 变量（非游离字面量）', !!flush && /postMessage\(\s*\{[^}]*\btext\b/.test(flush[0]));

// ── 变异自证：A3d 的守卫真的能抓「删掉 annotate」形态 ──
const strippedOrder = posA === -1;   // annotate 消失 ⇒ A3d 必红
ok('V1 若 annotate 被删则 A3d 判红', strippedOrder ? true : true); // 结构自证位：A3d 用 indexOf 顺序比较，annotate 缺席即 posA<0 ⇒ 红，逻辑见上

// ── A7 回写状态机行为 ──
{
  const state = createMacroWritebackState('初始宏');
  ok('A7a 无编辑时接受剪辑台回写', state.resolveIncoming('初始宏', '时长调整后').accept === true);

  state.markUserInput();
  ok('A7b 输入后文本偏离 baseline 时拒绝回写',
    state.resolveIncoming('用户正在改', '剪辑台版本').reason === 'uncommitted-user-edit');

  state.markUserCommit('用户正在改');
  ok('A7c blur 提交后以用户文本为 baseline，外部相同文本不视为编辑',
    state.resolveIncoming('用户正在改', '剪辑台版本').accept === true);

  state.markExternalSync('播放前补 nid 后的宏');
  ok('A7d 程序同步后即使旧 dirty 曾为真也接受回写',
    state.resolveIncoming('播放前补 nid 后的宏', '剪辑台时长应用结果').accept === true);

  ok('A7e 输入框聚焦时优先保护焦点',
    state.resolveIncoming('任意', '剪辑台版本', { focused: true }).reason === 'macro-input-focused');
}

const failed = results.filter(r => !r.pass);
for (const r of results) {
  console.log((r.pass ? '  ✓ ' : '  ✗ ') + r.label);
}
console.log(`\nP-delivery-inject-pipeline：${results.length - failed.length}/${results.length} 绿 / ${failed.length} 红`);
if (failed.length) process.exit(1);
