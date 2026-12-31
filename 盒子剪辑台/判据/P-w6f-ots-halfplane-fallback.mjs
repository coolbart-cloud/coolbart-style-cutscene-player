// 判据 P-w6f-ots-halfplane-fallback.mjs
// W6f：camera_cut 播放事件载荷不携带 time 时，_groupHalfNormal 必须回退到当前时间线时刻，
// 否则无 copyOf 的 recipe=reverse_close 宏拿不到汇流组半平面，fx=+0.30 会被求解器判不可达。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const src = fs.readFileSync(path.join(root, 'js', 'cut-player.js'), 'utf8');

let green = 0, red = 0;
const fails = [];
const ok = (cond, label, detail = '') => {
  if (cond) { green++; console.log('  ✓ ' + label); }
  else { red++; fails.push(label); console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
};

const m = src.match(/_groupHalfNormal\(node\)\s*\{[\s\S]{0,2600}?const tRef\s*=\s*([\s\S]{0,420}?);/);
const body = m ? m[1] : '';
ok(!!m, 'F1 _groupHalfNormal 中存在 tRef 赋值');
ok(/Number\.isFinite\(node\.time\)\s*\?\s*node\.time/.test(body),
  'F2 node.time 有限时保持第一优先级（旧路径零回归）', body);
ok(/Number\.isFinite\(act\.time\)\s*\?\s*act\.time/.test(body),
  'F3 copyOf 回溯得到的 act.time 保持第二优先级', body);
ok(/this\.timeline\s*&&\s*Number\.isFinite\(this\.timeline\.currentTime\)\s*\?\s*this\.timeline\.currentTime/.test(body),
  'F4 两者皆缺时回退到时间线当前时刻（无 copyOf 宏可拿到 group 半平面）', body);

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) { console.log('失败项：\n' + fails.map(x => ' - ' + x).join('\n')); process.exit(1); }