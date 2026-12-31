#!/usr/bin/env node
/**
 * P-w8-srt-adapter.mjs — W8-3 SRT 导入导出与 speaker sidecar。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const srt = await import(pathToFileURL(path.join(ROOT, 'js/interchange/srt-adapter.mjs')).href);

let green = 0, red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ` — ${detail}` : '')); console.log('  ✗ ' + label + (detail ? ` — ${detail}` : '')); }
}

console.log('A 组 导出');
{
  const text = srt.serializeSrt([
    { time: 0, duration: 2.5, speaker: 'A', text: '你好' },
    { start: 3, end: 4, text: '第二句' },
  ]);
  ok(text.includes('1\n00:00:00,000 --> 00:00:02,500\nA：你好'), 'A1 第一条 SRT 序号/时间/speaker 前缀正确', text);
  ok(text.includes('2\n00:00:03,000 --> 00:00:04,000\n第二句'), 'A2 start/end 形式可用');
  ok(text.endsWith('\n'), 'A3 SRT 以换行结尾');

  const noPrefix = srt.serializeSrt([{ start: 0, end: 1, speaker: 'A', text: '你好' }], { prefixSpeaker: false });
  ok(!noPrefix.includes('A：'), 'A4 可关闭正文 speaker 前缀，身份交给 sidecar');

  let threw = false;
  try { srt.serializeSrt([{ start: 2, end: 1, text: '坏区间' }]); } catch { threw = true; }
  ok(threw, 'A5 非法区间导出抛错');
}

console.log('B 组 解析');
{
  const input = [
    '1',
    '00:00:00,000 --> 00:00:02,500',
    'A：你好',
    '',
    '2',
    '00:00:03,000 --> 00:00:04,000',
    '多行',
    '台词',
    '',
  ].join('\n');
  const parsed = srt.parseSrt(input, { knownSpeakers: ['A'] });
  ok(parsed.errors.length === 0, 'B1 标准双块 SRT 无解析错误', JSON.stringify(parsed.errors));
  ok(parsed.cues.length === 2, 'B2 解析出两条字幕');
  ok(parsed.cues[0].speaker === 'A' && parsed.cues[0].text === '你好',
    'B3 已知 speaker 前缀被剥离', JSON.stringify(parsed.cues[0]));
  ok(parsed.cues[1].text === '多行\n台词', 'B4 多行正文保留换行');
  ok(parsed.cues[0].duration === 2.5, 'B5 duration 由结束减开始得到');

  const unknown = srt.parseSrt('1\n00:00:00,000 --> 00:00:01,000\n注意：这是正文冒号');
  ok(unknown.cues[0].speaker === null && unknown.cues[0].text === '注意：这是正文冒号',
    'B6 未提供角色名单时不把正文冒号误判为 speaker');

  const bad = srt.parseSrt('1\n这不是时间轴\n正文');
  ok(bad.errors.length === 1 && bad.errors[0].code === 'missing-time-range',
    'B7 坏时间块进入 errors 而不是中断', JSON.stringify(bad.errors));

  const monotonic = srt.parseSrt([
    '2\n00:00:05,000 --> 00:00:06,000\n后',
    '',
    '1\n00:00:00,000 --> 00:00:01,000\n前',
  ].join('\n'));
  ok(monotonic.warnings.some(w => w.code === 'non-monotonic-start'), 'B8 时间乱序产生警告但保留数据');
}

console.log('C 组 宏结构与 sidecar');
{
  const parsed = srt.parseSrt('1\n00:00:01,500 --> 00:00:03,000\nA：走吧', { knownSpeakers: ['A'] });
  const subs = srt.srtCuesToSubtitles(parsed.cues);
  ok(subs[0].time === 1.5 && subs[0].duration === 1.5 && subs[0].speaker === 'A' && subs[0].text === '走吧',
    'C1 可转为 macro-system 字幕结构并标记 explicit-srt');
  ok(subs[0].durationSource === 'explicit-srt', 'C2 duration 来源不伪装成语音估算');

  const sidecar = srt.buildSrtSidecar(parsed.cues, {
    sourceName: 'sample.srt',
    speakerMap: { A: 'lead' },
  });
  ok(sidecar.schema === 'voxel.srt-speaker-sidecar/v1', 'C3 sidecar schema 正确');
  ok(sidecar.cues[0].role === 'lead' && sidecar.sourceName === 'sample.srt',
    'C4 speaker 映射为项目角色且保留来源文件名');
}

console.log('D 组 往返');
{
  const original = [
    { time: 0, duration: 2, speaker: 'A', text: '第一句' },
    { time: 2.25, duration: 1.5, speaker: 'B', text: '第二句' },
  ];
  const text = srt.serializeSrt(original);
  const reparsed = srt.parseSrt(text, { knownSpeakers: ['A', 'B'] });
  ok(reparsed.errors.length === 0 && reparsed.cues.length === 2, 'D1 导出后再解析无错误且条数不变');
  ok(reparsed.cues[0].start === 0 && reparsed.cues[0].end === 2, 'D2 第一句时间往返');
  ok(reparsed.cues[1].start === 2.25 && reparsed.cues[1].end === 3.75, 'D3 毫秒非整数时间往返');
  ok(reparsed.cues[1].speaker === 'B' && reparsed.cues[1].text === '第二句', 'D4 speaker 与正文往返');
}

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) console.log('失败项：\n' + fails.map(x => ' - ' + x).join('\n'));
process.exit(red ? 1 : 0);
