#!/usr/bin/env node
/**
 * P-75-local.mjs — local 路径迭代判据（第75轮：台词链 / 场景检测 / subject 括注 / 预设资产 / 深参密度）
 * ============================================================
 * A组 台词链（E7）：弯引号台词不得切断成孤儿引号镜；字幕段必须出现
 *   （病灶三处：_splitStorySentences / _splitClauses / dialogPattern 全是 ASCII 引号类，
 *    弯引号台词从未被保护，句号在台词内被切 ⇒ 右半引号独占一镜；字幕段恒空）。
 * B组 场景检测（E8）：引号内台词不得污染场景判定（「世界上有那么多酒馆」≠ 场景是酒馆）；
 *    咖啡馆/寺庙等新词正确映射。
 * C组 subject 括注（第75轮·T3）：单角色镜带 （subject=X），双人镜不写，parseShotLine 读回。
 * D组 预设资产（E10/E11）：pant_on_knee / fade_in 结构补齐；dir 死字段清零。
 * E组 深参密度回归保护（E13）：固定输入 local 2→3 深参计数下限。
 *
 * sideEffect: none（只读；D 组读预设文件不写）
 * requires: none（纯 Node 离线）
 */
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';
import { storyboard_to_macro } from '../js/converters/local/storyboard_to_macro.js?v=202612292140';
import { parseShotLine } from '../js/translation-agent.js?v=202612292140';
import { CINEMATIC_MACRO_LIBRARY } from '../过期/旧预设冗余-20261228/cinematic-presets.js?v=202612292140';
import fs from 'fs';

const results = [];
const assert = (name, ok, detail = '') => results.push({ name, ok, detail });

// ══ A组：台词链 ══
{
  const out = story_to_storyboard('深夜咖啡馆。A独坐吧台。A低声说：“世界上有那么多酒馆。”B点头。').output;
  const shotLines = out.split('\n').filter(l => /^镜头\d/.test(l));
  assert('A1 台词不得切断成孤儿引号镜（负向控制）',
    !shotLines.some(l => /^[「」『』""'']*[」』""'']+$/.test((l.match(/\|([^|]*)\|/) || ['', ''])[1].trim())),
    JSON.stringify(shotLines.map(l => (l.match(/\|([^|]*)\|/) || ['', ''])[1].trim())).slice(0, 160));
  assert('A2 字幕段必须出现且含完整台词', /字幕\d?：?[^，]*，\s*"世界上有那么多酒馆。"/.test(out), out.split('\n').filter(l => /字幕/.test(l)).join(' / ').slice(0, 120));
  // 直角引号台词同样受保护
  const out2 = story_to_storyboard('院子里。A说：「你来了。」B点头。').output;
  assert('A3 直角引号台词同样完整', /你来了/.test(out2), out2.split('\n').filter(l => /字幕|镜头/.test(l)).join(' / ').slice(0, 140));
}

// ══ B组：场景检测 ══
{
  const r1 = storyboard_to_macro(story_to_storyboard('海边悬崖。A对B说：“村庄里有集市。”').output).output;
  assert('B1 台词不污染场景（悬崖→非 village）', !/^type=village$/m.test(String(r1)), (String(r1).match(/^type=.+$/m) || [''])[0]);
  const r2 = storyboard_to_macro(story_to_storyboard('寺庙的院子里。A拜佛。').output).output;
  assert('B2 寺庙→temple', /^type=temple$/m.test(String(r2)), (String(r2).match(/^type=.+$/m) || [''])[0]);
  const r3 = storyboard_to_macro(story_to_storyboard('村庄的广场上。A走向B。').output).output;
  assert('B3 村庄→village（既有键零回归）', /^type=village$/m.test(String(r3)), (String(r3).match(/^type=.+$/m) || [''])[0]);
}

// ══ C组：subject 括注 ══
{
  const out = story_to_storyboard('广场上。A独坐吧台。B走近A，两人对视。').output;
  const lines = out.split('\n').filter(l => /^镜头\d/.test(l));
  const single = lines.find(l => /独坐/.test(l));
  const pSingle = single && parseShotLine(single);
  assert('C1 单角色镜带 subject=A 括注', pSingle && pSingle.deepKeys && pSingle.deepKeys.subject === 'A', JSON.stringify(pSingle && pSingle.deepKeys));
  const dual = lines.find(l => /对视|走近/.test(l));
  let dualClean = true;
  if (dual) { const p = parseShotLine(dual); dualClean = !(p.deepKeys && p.deepKeys.subject); }
  assert('C2 双人镜不写 subject（负向控制）', dualClean, dual ? JSON.stringify(parseShotLine(dual).deepKeys) : '无双人镜');
}

// ══ D组：预设资产 ══
{
  const f25 = CINEMATIC_MACRO_LIBRARY.cinematic_fight_25;
  const f30 = CINEMATIC_MACRO_LIBRARY.cinematic_fight_30;
  const A25 = f25.characters.find(c => c.id === 'A');
  const A30 = f30.characters.find(c => c.id === 'A');
  assert('D1 fight_25 结构含 pant_on_knee@24.5', A25.actions.some(a => a.type === 'pant_on_knee' && a.time === 24.5), JSON.stringify(A25.actions.find(a => a.type === 'pant_on_knee')));
  assert('D2 fight_30 结构含 pant_on_knee@30.5', A30.actions.some(a => a.type === 'pant_on_knee' && a.time === 30.5), '');
  const cine4 = ['cinematic_greeting', 'cinematic_conversation', 'cinematic_celebration', 'cinematic_fight_30'];
  const noFadeIn = cine4.filter(pid => !(CINEMATIC_MACRO_LIBRARY[pid].camera || []).some(c => c.type === 'fade_in'));
  assert('D3 四预设结构含 fade_in', noFadeIn.length === 0, noFadeIn.join(','));
  const presetFiles = ['cinematic-fight-25', 'cinematic-fight-30', 'cinematic-fight-35'];
  const dirLeft = presetFiles.map(f => (fs.readFileSync(new URL(`../过期/旧预设冗余-20261228/presets/cinematic/${f}.mjs`, import.meta.url), 'utf8').match(/dir:\s*-?\d+/g) || []).length);
  assert('D4 dir 死字段清零', dirLeft.every(n => n === 0), dirLeft.join(','));
}

// ══ E组：深参密度回归保护（阈值取自第73轮 E13 实测）══
{
  const SB = [
    '[场景] 村庄 | 夜晚',
    '镜头1 (0.0-3.0s)：远景·俯视 | 距离12 | 深夜咖啡馆（固定机位·静止守候） → 固定机位 〔nid=n001〕',
    '镜头2 (3.0-7.5s)：中景·平视 | 距离5 | A独坐吧台低头看酒杯（固定机位·静止守候） → 固定机位 〔nid=n002〕',
    '镜头3 (7.5-13.5s)：中景·平视 | 距离5 | B推门走进来·停在门口（固定机位·静止守候） → 固定机位 〔nid=n003〕',
    '镜头4 (13.5-18.0s)：中景·平视 | 距离5 | A缓缓抬头·两人对视（固定机位·静止守候） → 固定机位 〔nid=n004〕',
  ].join('\n');
  const out = String(storyboard_to_macro(SB).output || '');
  const count = re => (out.match(re) || []).length;
  const stat = { copyOf: count(/copyOf=/g), lane: count(/lane=/g), fov: count(/fov=/g), support: count(/support=/g) };
  assert('E1 copyOf≥6', stat.copyOf >= 6, JSON.stringify(stat));
  assert('E2 lane≥6', stat.lane >= 6, '');
  assert('E3 fov≥4', stat.fov >= 4, '');
  assert('E4 support≥2', stat.support >= 2, '');
}

let pass = 0, fail = 0;
for (const r of results) { console.log((r.ok ? '✓' : '✗') + ' ' + r.name + (r.detail ? '  [' + r.detail + ']' : '')); r.ok ? pass++ : fail++; }
console.log(`\nP-75-local: 通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
