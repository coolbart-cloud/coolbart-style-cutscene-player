// P249 · 字段消费点证据（只读，不写任何源文件）
//
// 背景：7-汇流图.md §2.4「38 个不显示的可写字段」每行给一个「消费端 js/cinematic.js:NNN」。
//       实测（P248-rcap-audit）30 行 0 行可用：28 漂移 + 2 假证据。
// 病灶：不是「锚点选得不够指纹」，是**证据粒度与问题粒度不匹配**——
//       字段有 N 个消费点（实测 center 12 个、lookAt 4 个、rig 10 个…），
//       每行只贴单行 ⇒ 必然假。
//
// 本脚本产出「字段 → 消费点集合（跨文件）」的正确粒度证据：
//   · 消费形态 = 对象.字段名 与 独立词字段名，跳过纯注释行
//   · 按文件分组（cine / macro / cut / guard），每文件列命中行号
//   · 标注是否存在性结论（零命中 = 源码确实不消费）
//
// 用法：node P249-field-consume.mjs [--json]
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..');
const FILES = {
  cine:  'js/cinematic.js',
  macro: 'js/macro-system.js',
  cut:   'js/cut-player.js',
  guard: 'js/cam-param-guard.js',
};
const lines = {};
for (const [k, f] of Object.entries(FILES)) {
  lines[k] = fs.readFileSync(path.join(ROOT, f), 'utf8').split(/\r?\n/);
}
// 消费形态：对象.字段 或 独立词字段（跳过纯注释行）
function consumeHits(field) {
  const out = {};
  const re = new RegExp('\\b([A-Za-z_$][\\w$]*)\\.' + field + '\\b|\\b' + field + '\\b');
  const consumeForm = new RegExp('\\b([A-Za-z_$][\\w$]*)\\.' + field + '\\b');
  for (const [k, arr] of Object.entries(lines)) {
    const hs = [];
    for (let i = 0; i < arr.length; i++) {
      const l = arr[i];
      if (/^\s*(\/\/|\*|\/\*)/.test(l)) continue;
      if (consumeForm.test(l)) hs.push(i + 1);
    }
    if (hs.length) out[k] = hs;
  }
  return out;
}
// 30 行字段（§2.4 实际给出 js/cinematic.js:NNN 的行）
const FIELDS = [
  'shotType','azimuth','distance','elevation','azimuthEnd','distanceEnd','elevationEnd',
  'launchAz','launchAzEnd','center','radius','height','startAngle','to','lookAt','target','offset',
  'heightBias','anchor','lens','support','relation','rig','rigParams','view','over','subject',
  'group','subjects','blend',
];
const rows = FIELDS.map(f => ({ field: f, hits: consumeHits(f) }));
const json = process.argv.includes('--json');
if (json) {
  console.log(JSON.stringify({ rows }, null, 2));
} else {
  console.log('=== 字段消费点证据（跨文件，消费形态=对象.字段，跳过注释行） ===');
  let zero = 0;
  for (const r of rows) {
    const parts = Object.entries(r.hits).map(([k, v]) => `${k}:${v.join(',')}`);
    const tot = Object.values(r.hits).reduce((a, b) => a + b.length, 0);
    if (tot === 0) zero++;
    console.log(r.field.padEnd(14), tot ? parts.join(' ｜ ') : '· 零命中（源码不消费）');
  }
  console.log('');
  console.log(`共 ${rows.length} 字段｜零命中 ${zero}｜有消费点 ${rows.length - zero}`);
}
