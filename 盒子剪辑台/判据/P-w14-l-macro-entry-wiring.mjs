#!/usr/bin/env node
/**
 * P-w14-l-macro-entry-wiring.mjs — WP14-L：宏播放自动时长的入口接线与三端默认值。
 *
 * 这是静态接线 + 默认值契约判据（真实页面点击证据由 WP14-N 浏览器验收归档）：
 * 1. 顶部 importMacroBtn、主页 postMessage 两条外部入口都走 __wp14AfterExternalMacroImport → 阶段桥全流水线；
 * 2. 抽屉「应用文本」仍保留二次确认闸门（__wp12TryConfirmPendingMacroTiming）；
 * 3. 外部入口导入视为本次确认，只授予 allowConfirmation/allowRipple，不授予覆盖手动锁/歧义绑定；
 * 4. CLI / serve 的派生运行时与流水线仍为显式 opt-in，不被本单改成静默开启。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
const cliMacro = fs.readFileSync(path.join(ROOT, 'lib', 'cli-project-macro.mjs'), 'utf8');
const cliServe = fs.readFileSync(path.join(ROOT, 'lib', 'cli-project-serve.mjs'), 'utf8');

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

function blockAfter(marker, length = 2600) {
  const at = html.indexOf(marker);
  assert.ok(at >= 0, `marker not found: ${marker}`);
  return html.slice(at, at + length);
}

console.log('A. 三条入口接线');
{
  const helper = blockAfter('function __wp14AfterExternalMacroImport', 1400);
  ok('A1 统一助手存在并调用 __wp12AfterMacroAppliedTiming（阶段桥全流水线）',
    helper.includes('__wp12AfterMacroAppliedTiming(currentText, appliedMsg)'), 'helper 未调用阶段桥预览');
  ok('A2 助手在 pending 时调用 __wp12TryConfirmPendingMacroTiming 完成本次确认',
    helper.includes('__wp12TryConfirmPendingMacroTiming(__wp14EditorMacroText(currentText))'));
  const helperArea = blockAfter('function __wp14EditorMacroText', 2600) + helper;
  ok('A3 外部入口确认只给 allowConfirmation/allowRipple（在既有 __wp12TryConfirmPendingMacroTiming 内），不出现 allowOverwriteManual:true/allowAmbiguousIdentity:true',
    !/__wp12TryConfirmPendingMacroTiming[\s\S]{0,300}allowOverwriteManual:\s*true/.test(html.replace(/\r/g, ''))
    && !/__wp12TryConfirmPendingMacroTiming[\s\S]{0,300}allowAmbiguousIdentity:\s*true/.test(html.replace(/\r/g, '')));
  const top = blockAfter("document.getElementById('importMacroBtn').addEventListener", 2000);
  ok('A4 顶部导入按钮改用 applyMacroTextPreservingScheduling + 统一流水线（不再裸 importMacroLanguage）',
    top.includes('applyMacroTextPreservingScheduling(text)')
    && top.includes('__wp14AfterExternalMacroImport(')
    && !top.includes('player.importMacroLanguage('));
  ok('A5 顶部导入保留原有刷新与告警（场景重建/refreshW8ScheduleButtons/_reportMacroWarnings）',
    top.includes('_generateScene(') && top.includes('refreshW8ScheduleButtons()') && top.includes('_reportMacroWarnings('));
  const pm = blockAfter('(function initMacroBridge()', 9000);
  const ackAt = pm.indexOf("type: 'cut-player:import-macro:ack', ok: true");
  const pipeAt = pm.indexOf('__wp14AfterExternalMacroImport(pipelineSource');
  const playAt = pm.indexOf('player.play();');
  ok('A6 主页 postMessage：先 ack ok:true，再推进统一流水线，最后才 play（播放消费已确认的新时长）',
    ackAt >= 0 && pipeAt > ackAt && playAt > pipeAt, JSON.stringify({ ackAt, pipeAt, playAt }));
  ok('A7 主页入口同时覆盖 projectDocument 与纯宏文本（pipelineSource 兼容两者）',
    pm.includes('const pipelineSource = hasProjectDocument ? null : String(d.text)')
    && pm.includes("phase: 'pipeline'"));
  const drawer = blockAfter("document.getElementById('macroApplyBtn').addEventListener", 5000);
  ok('A8 抽屉应用文本仍先走二次确认（文本未改再点一次），未被改成静默自动',
    drawer.includes('__wp12TryConfirmPendingMacroTiming(text)') && drawer.includes('__wp12AfterMacroAppliedTiming(text, appliedMsg)'));
  ok('A9 版本化模块标识：bridge 创建仍带 w10RepairGate/atomic 且经既有 createMacroApplyStageBridge',
    html.includes('createMacroApplyStageBridge(player, { w10RepairGate: true, atomic: true })'));
}
console.log('B. CLI / serve 默认值保持显式 opt-in');
{
  ok('B1 reapply-macro 流水线的 derivedRuntime 仍为 options.derivedRuntime === true',
    /derivedRuntime:\s*options\.derivedRuntime === true/.test(cliMacro));
  ok('B2 reapply-macro 确认/ripple 闸门仍为显式（confirm/allowConfirmation、repairW10 非默认）',
    /confirm:\s*options\.confirm === true \|\| options\.allowConfirmation === true/.test(cliMacro)
    && /allowW10Repair:\s*options\.repairW10 === true \|\| options\.allowW10Repair === true/.test(cliMacro));
  ok('B3 serve 的 derivedRuntime 仍要求 p.derivedRuntime === true（否则直接 null）',
    /function maybeRunServeDerivedRuntime[\s\S]{0,160}p\.derivedRuntime !== true && p\.derived_runtime !== true\) return null;/.test(cliServe));
}

console.log(`\nWP14-L macro entry wiring: ${passed} passed, 0 failed`);