#!/usr/bin/env node
/**
 * P-w8-time-code.mjs — W8-2 时间交换内核。
 * 锁秒/帧/SRT/FCPXML 有理秒、共享切点和结束排他区间语义。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const tc = await import(pathToFileURL(path.join(ROOT, 'js/interchange/time-code.mjs')).href);

let green = 0, red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ` — ${detail}` : '')); console.log('  ✗ ' + label + (detail ? ` — ${detail}` : '')); }
}
const approx = (a, b, eps = 1e-9) => Number.isFinite(a) && Math.abs(a - b) <= eps;

console.log('A 组 帧率与秒帧换算');
{
  ok(tc.normalizeFps(30).rateNum === 30, 'A1 数字帧率归一');
  const ntsc = tc.normalizeFps('30000/1001');
  ok([ntsc.rateNum, ntsc.rateDen].join('/') === '30000/1001', 'A2 有理帧率字符串归一');
  ok(tc.secondsToFrames(4.75, 24) === 114, 'A3 4.75s@24fps = 114 帧');
  ok(tc.framesToSeconds(114, 24) === 4.75, 'A4 114 帧@24fps = 4.75s');
  ok(tc.secondsToFrames(0.1, 30) === 3, 'A5 0.1s@30fps 量化为 3 帧');
  ok(approx(tc.framesToSeconds(3, 30), 0.1), 'A6 3 帧@30fps 回到 0.1s（量化语义允许浮点误差）');
}

console.log('B 组 SRT 时间码');
{
  ok(tc.secondsToSrtTime(1.5) === '00:00:01,500', 'B1 1.5s 格式化为 SRT 毫秒码');
  ok(tc.srtTimeToSeconds('00:00:01,500') === 1.5, 'B2 逗号毫秒码解析');
  ok(tc.srtTimeToSeconds('00:00:01.500') === 1.5, 'B3 点分隔 VTT 风格也可解析');
  ok(tc.secondsToSrtTime(3661.25) === '01:01:01,250', 'B4 小时进位正确');
  let threw = false;
  try { tc.srtTimeToSeconds('1:2:3'); } catch { threw = true; }
  ok(threw, 'B5 非法 SRT 时间码抛错而不是静默 NaN');
}

console.log('C 组 FCPXML 有理秒');
{
  ok(tc.secondsToFcpxmlTime(4.75, 24) === '19/4s', 'C1 24fps 第114帧输出约分后的 FCPXML 有理时间 19/4s');
  ok(tc.secondsToFcpxmlTime(0.1, 30) === '1/10s', 'C2 3/30 约分后为 1/10s');
  ok(tc.secondsToFcpxmlTime(1, '30000/1001') === '1001/1000s', 'C3 1s 量化到第30帧后按 NTSC 有理帧时长表达为 1001/1000s');
}

console.log('D 组 共享切点与区间');
{
  const boundaries = tc.quantizeSharedBoundaries([0.1, 0.2, 0.35], 30);
  ok(boundaries.map(x => x.frame).join(',') === '3,6,11', 'D1 切点共享量化为 3/6/11 帧',
    JSON.stringify(boundaries));
  const shared = tc.quantizeSharedBoundaries([4.75, 4.7500000001], 24);
  ok(shared[1].shared === true && shared[0].frame === shared[1].frame,
    'D2 浮点近重复切点复用同一帧');

  const good = tc.projectFrameInterval(4.75, 6, 24);
  ok(good.ok && good.startFrame === 114 && good.endFrame === 144 && good.durationFrames === 30,
    'D3 结束排他区间为 114→144，时长 30 帧');

  const zero = tc.projectFrameInterval(0.1, 0.1001, 30);
  ok(!zero.ok && zero.code === 'zero-frame-duration', 'D4 量化后零帧区间被拒绝');

  const invalid = tc.validateInterval(2, 1);
  ok(!invalid.ok && invalid.code === 'non-positive-duration', 'D5 负时长区间无效');

  const overlaps = tc.findFrameOverlaps([
    { startFrame: 3, endFrame: 6 },
    { startFrame: 6, endFrame: 9 },
    { startFrame: 8, endFrame: 12 },
  ]);
  ok(overlaps.length === 1 && overlaps[0].previousIndex === 1 && overlaps[0].currentIndex === 2,
    'D6 相邻等帧边界合法，真正重叠被检出', JSON.stringify(overlaps));
}

console.log('E 组 timecode 兼容入口');
{
  ok(tc.timecodeToSeconds('00:00:01:12', 24) === 1.5, 'E1 HH:MM:SS:FF 按 fps 解析');
  ok(tc.timecodeToSeconds('00:00:01,500') === 1.5, 'E2 SRT 形式可由 timecode 入口解析');
}

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) console.log('失败项：\n' + fails.map(x => ' - ' + x).join('\n'));
process.exit(red ? 1 : 0);
