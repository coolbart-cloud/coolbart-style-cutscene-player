#!/usr/bin/env node
/**
 * P-w8-fixture-contract.mjs — W8-12a 确定性双人 fixture 契约。
 * 固定 Y/时间窗；投影与 W8-6 报告可重复，不依赖网络、图片、随机皮肤。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const projectionMod = await import(pathToFileURL(path.join(ROOT, 'js/interchange/timeline-projection.mjs')).href);
const scheduleMod = await import(pathToFileURL(path.join(ROOT, 'js/convergence-schedule.mjs')).href);
const fixtureMod = await import(pathToFileURL(path.join(ROOT, 'js/testing-w8-dual-shot.mjs')).href);

const { projectTimeline } = projectionMod;
const { buildConvergenceSchedule } = scheduleMod;
const { createDualShotHost, dualShotScheduleOptions, W8_FIXTURE_ID, W8_FIXTURE_Y } = fixtureMod;

let green = 0;
let red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ` — ${detail}` : '')); console.log('  ✗ ' + label + (detail ? ` — ${detail}` : '')); }
}
const approx = (a, b, eps = 1e-3) => Math.abs(Number(a) - b) <= eps;

const host = createDualShotHost();
ok(host.fixtureId === W8_FIXTURE_ID && W8_FIXTURE_Y === 0, 'A1 fixture 身份与固定 Y=0');
ok(host.tracks.every(t => t.position[1] === 0) && host.cameraTrack.nodes.length === 5,
  'A2 三轨出生高度一致且含组+F1–F4');

const projection = projectTimeline(host);
ok(projection && projection.schema && Array.isArray(projection.effective.tracks),
  'A3 可生成时间投影（effective.tracks）', projection?.schema);

const report = buildConvergenceSchedule(projection, dualShotScheduleOptions());
ok(report.status === 'need-ripple' && approx(report.ripple.delta, 2),
  'A4 固定输入稳定复现 need-ripple delta=2', `${report.status}/${report.ripple?.delta}`);
ok(report.ripple.closure.cameraCopyIds.length === 4
  && report.ripple.closure.captionIds.length === 1,
  'A5 闭包含 4 个相机副本与 1 条相交字幕', JSON.stringify(report.ripple.closure));

// 再算一次：纯只读，结果必须一致（无随机 id/时间漂移）。
const report2 = buildConvergenceSchedule(projectTimeline(createDualShotHost()), dualShotScheduleOptions());
ok(JSON.stringify({ s: report2.status, d: report2.ripple?.delta, c: report2.ripple?.closure })
  === JSON.stringify({ s: report.status, d: report.ripple?.delta, c: report.ripple?.closure }),
  'A6 两次构造报告关键字段一致');

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) console.log('失败项：\n' + fails.map(x => ' - ' + x).join('\n'));
process.exit(red ? 1 : 0);
