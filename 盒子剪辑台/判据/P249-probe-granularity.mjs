// P249 · 指纹粒度探测（只读，不写任何源文件）
// 问题：30 行字段要用什么形态的「唯一代码指纹」替代行号？
// 比较三种候选：
//   G1 字段名独立词 \bfield\b
//   G2 字段名+任意对象前缀 \.\bfield\b
//   G3 字段名+指定对象前缀 (action|cam|endCam|...)\.field
// 输出每种粒度在 js/cinematic.js 的命中数，供挑选「唯一」粒度。
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..');
const CIN = fs.readFileSync(path.join(ROOT, 'js', 'cinematic.js'), 'utf8').split(/\r?\n/);
// 跳过纯注释行（与 P248-rcap-audit 的消费形态一致，但本次更保守：只要行非注释）
const code = CIN.map((l,i)=>({l, n:i+1})).filter(({l})=>!/^\s*(\/\/|\*|\/\*)/.test(l));

const FIELDS = ['shotType','azimuth','distance','elevation','azimuthEnd','distanceEnd','elevationEnd',
  'launchAz','launchAzEnd','center','radius','height','startAngle','to','lookAt','target','offset',
  'heightBias','anchor','lens','support','relation','rig','rigParams','view','over','subject',
  'group','subjects','blend'];

function hits(re){ const a=[]; for(const {l,n} of code) if(re.test(l)) a.push(n); return a; }

console.log('=== 指纹粒度探测 · js/cinematic.js（非注释行 '+code.length+' / 全文 '+CIN.length+'） ===');
console.log('字段'.padEnd(14), 'G1 \\b'.padEnd(18), 'G2 \\.[a-z]'.padEnd(18), 'G3 (action|cam).'.padEnd(20), 'DUP?');
let g1u=0,g2u=0,g3u=0, g1dup=0,g2dup=0,g3dup=0;
for(const f of FIELDS){
  const g1 = hits(new RegExp('\\b'+f+'\\b'));
  const g2 = hits(new RegExp('\\.'+f+'\\b'));
  const g3 = hits(new RegExp('\\b(action|cam|endCam|endPose|a|def|node|copyNode|c)\\.'+f+'\\b'));
  const u1=g1.length===1,u2=g2.length===1,u3=g3.length===1;
  if(u1)g1u++; else if(g1.length>1)g1dup++;
  if(u2)g2u++; else if(g2.length>1)g2dup++;
  if(u3)g3u++; else if(g3.length>1)g3dup++;
  console.log(f.padEnd(14),
    (g1.length?g1.length+' 行':'0').padEnd(18),
    (g2.length?g2.length+' 行':'0').padEnd(18),
    (g3.length?g3.length+' 行':'0').padEnd(20),
    (u1?'':'G1!' )+(u2?'':' G2!')+(u3?'':' G3!'));
}
console.log('');
console.log('唯一命中（==1）:  G1='+g1u+'/'+FIELDS.length+'  G2='+g2u+'/'+FIELDS.length+'  G3='+g3u+'/'+FIELDS.length);
console.log('重复命中（>1）:   G1='+g1dup+'  G2='+g2dup+'  G3='+g3dup);
