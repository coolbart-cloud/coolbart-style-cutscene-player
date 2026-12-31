#!/usr/bin/env node
/**
 * P-w28-mode-and-player-pair.mjs — WP28-4 模式/降级 UI 合同与 WP28-5 播放器导入配对判据
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { autoBindCombatPairs } from '../js/combat-pair-service.mjs?v=202612292140';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const ok = (cond, name, detail = '') => { results.push({ ok: !!cond, name, detail: String(detail || '') }); };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// A. 模式单一真源：#apiModeToggle 唯一，无 #llmModeSelect 死下拉
const indexHtml = read('index.html');
ok((indexHtml.match(/id="apiModeToggle"/g) || []).length === 1, 'A1 模式开关 #apiModeToggle 在主页存在且唯一');
ok(!indexHtml.includes('llmModeSelect'), 'A2 主页不再存在无代码消费的 #llmModeSelect 死下拉');
const gameSrc = read('js/game.js');
ok(!gameSrc.includes('llmModeSelect'), 'A3 game.js 不引用已删除的 #llmModeSelect');

// B. 超时/取消/降级持久提示合同
const api23Src = read('js/converters/api/storyboard_to_macro.js');
// WP29：响应等待不设固定时限（原 150s 截断已撤）；仅保留外部 AbortSignal 主动取消。
ok(api23Src.includes('signal: ctrl.signal') && api23Src.includes('opts?.signal') && !api23Src.includes('setTimeout') && !api23Src.includes('timeoutMs'), 'B1 api/storyboard_to_macro.js 不设前端固定超时，仅外部 AbortSignal 取消');
ok(api23Src.includes('combatRelations: r.combatRelations') && api23Src.includes('!apiFailure.degradable'), 'B2 本地降级透传 combat* 且非可降级 API 错误仍如实上报');
ok(gameSrc.includes('_setMacroDegradedNotice') && gameSrc.includes('macroDegradedNotice'), 'B3 game.js 具备 2→3 / 1→3 宏窗口常驻降级提示条');
ok(gameSrc.includes("panel.dataset.degraded") && gameSrc.includes('catch (err)'), 'B4 降级时推理面板不 5s 自动关闭且 _convertWindow 有异常 catch 收口');

// C. cut-player.html 全部内联脚本语法有效（防止内联编辑破坏整块 module script）
const cpHtml = read('cut-player.html');
const inlineBlocks = [...cpHtml.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)]
  .map((m) => m[1]).filter((s) => s.includes('import ') || s.length > 500);
let inlineSyntaxOk = inlineBlocks.length >= 1;
const badDetails = [];
for (let i = 0; i < inlineBlocks.length; i++) {
  if (!inlineBlocks[i].includes('import ') && !inlineBlocks[i].includes('await ')) continue;
  const tmp = path.join(os.tmpdir(), `wp28-cp-inline-check-${process.pid}-${i}.mjs`);
  try {
    fs.writeFileSync(tmp, inlineBlocks[i], 'utf8');
    const r = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8' });
    if (r.status !== 0) { inlineSyntaxOk = false; badDetails.push(String(r.stderr || '').slice(0, 180)); }
  } finally {
    try { fs.unlinkSync(tmp); } catch (_) {}
  }
}
ok(inlineSyntaxOk, 'C1 cut-player.html 内联 module 脚本 node --check 通过', badDetails.join(' ; '));

// D. 播放器导入统一配对：applyMacroTextPreservingScheduling 内含提案绑定+自动配对，且 pickNode 兼容 nid/无 target
const cpJs = read('js/cut-player.js');
ok(cpJs.includes('applyCombatRelationsFromProposal(options.combatRelations') && cpJs.includes("this.autoBindCombatPairsFromTimeline({ source: options.autoPairSource"), 'D1 手动导入/抽屉重应用宏入口统一落 W10 提案与自动配对');
ok(cpJs.includes("String(n['nid'] || '') === String(nodeId)") && cpJs.includes("basis = 'type+time'"), 'D2 提案匹配支持 nid 身份与无 target 宏动作回退');
ok(cpJs.includes('autoPairFallback') && cpJs.includes("source: 'proposal-fallback'"), 'D3 显式提案部分失败时自动配对补齐未绑节点');

// E. 行为级：autoBindCombatPairs 未绑配对→绑定，重复执行→幂等不重配
const host = {
  tracks: [
    { id: 'A', nodes: [{ id: 'n1', type: 'thrust_step', time: 2.4, duration: 1.2, target: 'B' }] },
    { id: 'B', nodes: [{ id: 'n2', type: 'sword_parry', time: 2.6, duration: 1.2, target: 'A' }] },
  ],
};
const r1 = autoBindCombatPairs(host, { source: 'wp28-judge' });
const edgesAfter1 = (host._w10Combat?.edges || []).length;
const r2 = autoBindCombatPairs(host, { source: 'wp28-judge-repeat' });
const edgesAfter2 = (host._w10Combat?.edges || []).length;
ok(r1.ok && r1.applied.length === 1 && edgesAfter1 === 1, 'E1 时间线一攻一守未绑时 autoBind 实际建立 W10 边', `applied=${r1.applied.length} edges=${edgesAfter1}`);
ok(r2.ok && r2.applied.length === 0 && edgesAfter2 === 1, 'E2 已绑定节点再次进入自动配对幂等跳过，不重复建边/错配', `applied2=${r2.applied.length} edges=${edgesAfter2}`);

const pass = results.filter((r) => r.ok).length;
for (const r of results) if (!r.ok) console.log('  x', r.name, r.detail);
console.log(`\nP-w28-mode-and-player-pair: 通过 ${pass} / 失败 ${results.length - pass}`);
console.log(JSON.stringify({ judgment: 'P-w28-mode-and-player-pair', passed: pass, failed: results.length - pass }));
process.exit(pass === results.length ? 0 : 1);
