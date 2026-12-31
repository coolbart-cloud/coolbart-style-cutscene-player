#!/usr/bin/env node
/**
 * P-w8-runtime-contract.mjs — W8-F0 活动时间/持久化契约审计。
 * 只锁已由当前源码和真实解析器验证的事实；不依赖行号。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
let green = 0, red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ` — ${detail}` : '')); console.log('  ✗ ' + label + (detail ? ` — ${detail}` : '')); }
}

const contractPath = path.join(ROOT, 'docs/interchange/voxel-runtime-contract.json');
ok(fs.existsSync(contractPath), 'F0-1 运行时契约机读文件存在');
const contract = JSON.parse(fs.readFileSync(contractPath, 'utf8'));
ok(contract.schema === 'voxel.runtime-contract/v1', 'F0-2 契约 schema 正确');

const playerSrc = fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');
const macroSrc = fs.readFileSync(path.join(ROOT, 'js/macro-system.js'), 'utf8');

for (const symbol of [
  'buildMacro()',
  '_applyResolvedTimes(macro)',
  '_buildPlayMacro()',
  'addSubtitle(time, speaker, text, duration = 2)',
  'getTotalDuration()',
]) {
  ok(playerSrc.includes(symbol), `F0-3 cut-player 存在 ${symbol}`);
}

for (const symbol of ['function parseSubtitleLine(line)', 'export function macroToTimeline(macro)']) {
  ok(macroSrc.includes(symbol), `F0-4 macro-system 存在 ${symbol}`);
}

ok(!/time:\s*sub\.time\s*\+\s*\(sub\.duration\s*\?\?\s*3\)/.test(macroSrc),
  'F0-5 字幕隐藏结束点不再保留 3s 旧兜底');
ok(/duration:\s*sub\.duration\s*\?\?\s*2/.test(macroSrc),
  'F0-6 字幕编译期缺省时长与解析/播放器统一为 2s');

const macroSystem = await import(pathToFileURL(path.join(ROOT, 'js/macro-system.js')).href);
const macroText = [
  '[字幕]',
  '3: A "显式时长" dur=2.5',
  '4: B "缺省时长"',
].join('\n');
const parsed = macroSystem.parseMacroLanguage(macroText);
ok(parsed.subtitles.length === 2, 'F0-7 测试宏解析出两条字幕', String(parsed.subtitles.length));
ok(parsed.subtitles[0].duration === 2.5, 'F0-8 显式字幕 dur=2.5 不被默认值覆盖');
ok(parsed.subtitles[1].duration === 2, 'F0-9 缺省字幕解析为 2s', String(parsed.subtitles[1]?.duration));

const timeline = macroSystem.macroToTimeline(parsed);
const hides = timeline.filter(e => e.action?.type === 'subtitle_hide');
ok(hides.length === 2, 'F0-10 两条字幕均生成隐藏事件');
ok(hides[0].time === 5.5 && hides[1].time === 6,
  'F0-11 隐藏时间分别为 5.5s/6s，缺省值不再按 3s 延后',
  hides.map(h => h.time).join(','));

ok(contract.time.resolvedPlaybackTime.status === 'active'
  && contract.time.authoringStaticTime.status === 'active',
  'F0-12 静态作者时间与播放解析时间双轨已记录');
ok(contract.groupWindow.status === 'not-centralized'
  && Array.isArray(contract.groupWindow.resolutionOrder),
  'F0-13 组窗口尚未集中化这一前置缺口被显式登记');
ok(contract.persistence.undoStack.status !== 'active',
  'F0-14 未把不存在的统一撤销栈伪装为已有能力');

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) console.log('失败项：\n' + fails.map(x => ' - ' + x).join('\n'));
process.exit(red ? 1 : 0);
