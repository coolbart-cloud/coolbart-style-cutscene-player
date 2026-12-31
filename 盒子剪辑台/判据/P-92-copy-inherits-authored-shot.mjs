/**
 * P-92-copy-inherits-authored-shot — 第91轮：同刻作者 cut 优先（副本行继承作者镜头规格）
 *
 * 病灶（第91轮真机取证）：
 *   注入器为汇流窗口追加的 F1-F4 副本行带配方静态算出的 dist/fx/fov；
 *   播放期 _orderCameraEvents 把副本定级 rank=100+lane（永远压过普通镜头 rank=50），
 *   buildMacro 同刻又按 lane 排序（副本 lane≥1 排在作者 lane=0 之后）⇒ 同刻最后写入的
 *   是副本机位，把作者显式写的镜头覆盖掉：
 *     · fight_30 39.5 作者 ots_close 应得 fov≈20.29，被 lane1 副本 fov=18.74 覆盖；
 *     · cinematic_conversation 4s 作者 ots_close，被副本 fov=38.31 覆盖；
 *     · conversation 5s 作者 ots_close，被 lane3 副本 CLOSE_UP fov=50.11 覆盖。
 *   实测换行序无效（两处各自重排）⇒ 数据层让同刻副本继承作者规格。
 *
 * A 组：静态锚（_nid-group.mjs 存在继承函数与接线）。
 * B 组：契约（12 预设经完整投递管线后：副本行与同刻作者行规格一致；
 *       三处实证点逐条钉住；非同刻副本零回归；编译事件走动态求解；注入幂等）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { macroToLanguage, parseMacroLanguage, macroToTimeline } from '../js/macro-system.js?v=202612292140';
import { MACRO_LIBRARY } from '../过期/旧预设冗余-20261228/legacy-macro-library.mjs?v=202612292140';
import { CINEMATIC_MACRO_LIBRARY } from '../过期/旧预设冗余-20261228/cinematic-presets.js?v=202612292140';
import { injectOtsTightWalkIntoMacro } from '../js/translation-agent.js?v=202612292140';
import { annotateMacroWithNids, injectGroupCopiesIntoMacro, normalizeOrphanLaneLines } from '../js/converters/local/_nid-group.mjs?v=202612292140';

const BASE = path.resolve(import.meta.dirname, '..');
let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  x ' + name + (detail ? '   ' + detail : '')); }
};

console.log('P-92 同刻作者 cut 优先：副本行继承作者镜头规格');

/** 完整投递管线（与 game.js/_openCutPlayerAndImport 同序，不落库）。 */
const deliver = (macro) => {
  const a = annotateMacroWithNids(macro);
  const b = injectGroupCopiesIntoMacro(a);
  const n = normalizeOrphanLaneLines(b);
  return injectOtsTightWalkIntoMacro(n.text).text;
};
const lineTime = (l) => parseFloat((l.trim().match(/^(\d+(?:\.\d+)?)\s*:/) || [])[1]);
const isCutLike = (l) => /^\d+(?:\.\d+)?\s*:\s*(cut|shot)\b/.test(l.trim());
const isCopyCut = (l) => isCutLike(l) && /\bcopyOf=/.test(l);
/** 镜头规格参数序列（去掉副本身份/节奏 param：copyOf/lane/dur）。 */
const specOf = (l) => l.trim().split(/\s+/).slice(2).filter(tk => !/^(copyOf|lane|dur)=/.test(tk)).join(' ');

const all = { ...MACRO_LIBRARY, ...CINEMATIC_MACRO_LIBRARY };

// —— A 组：静态锚 ——
{
  console.log('A 组 静态锚');
  const src = fs.readFileSync(path.join(BASE, 'js', 'converters', 'local', '_nid-group.mjs'), 'utf8');
  ok(/function _inheritAuthoredShotForCopy\(line, macroText\)/.test(src)
     && /const copyLines = rawCopyLines\.map\(l => _inheritAuthoredShotForCopy\(l, macroText\)\);/.test(src)
     && /const freshCopyLines = copyLines\.filter\(l => !isDupCopy\(l\)\);/.test(src),
     'A1 _nid-group.mjs 定义并接线 _inheritAuthoredShotForCopy（在 isDupCopy 过滤之前）');
  ok(/const copyLines = rawCopyLines\.map\(l => _inheritAuthoredShotForCopy\(l, macroText\)\);/.test(src)
     && !/combo\.copyLines\.map\(l => _inheritAuthoredShotForCopy/.test(src),
     'A2 负向锚：继承只作用于缺失 lane 过滤后的 rawCopyLines，不绕过 missingLanes 过滤');
}

// —— B 组：契约 ——
{
  console.log('B 组 投递管线契约');
  const delivered = {};
  for (const [k, v] of Object.entries(all)) delivered[k] = deliver(macroToLanguage(v));

  // B1 全局不变量：凡与姓名作者 cut/shot 同刻（±0.01s）的副本行，规格参数与作者行一致（忽略 copyOf/lane/dur）
  const viol = [];
  let inheritedCount = 0;
  for (const [k, text] of Object.entries(delivered)) {
    const lines = text.split('\n');
    for (const l of lines) {
      if (!isCopyCut(l)) continue;
      const t = lineTime(l);
      const authors = lines.filter(x => isCutLike(x) && !/copyOf=/.test(x) && Math.abs(lineTime(x) - t) <= 0.01);
      if (!authors.length) continue;
      const winner = authors[authors.length - 1];
      inheritedCount++;
      if (specOf(l) !== specOf(winner)) viol.push(`${k}@${t}: copy[${specOf(l)}] != author[${specOf(winner)}]`);
    }
  }
  // 【审计修正】reverse 引入 baseLeadFraction=0.17 后，F1–F4 只在组起点之后起播、并在下一主轨 cut 前收束，
  //   不再与同刻作者 cut/shot 相撞（命中 0 行）。作者镜头天然独占原时刻，继承器保留给未来 baseLead=0 的路径。
  ok(viol.length === 0 && inheritedCount === 0,
     `B1 12 预设：底镜开场后副本不与同刻作者 cut/shot 相撞（命中 ${inheritedCount} 行，旧缺陷被时间层消除）`,
     viol.slice(0, 6).join(' | '));

  // B2 全球不变量：副本行身份与节奏字段不被继承剥离
  const broken = [];
  for (const [k, text] of Object.entries(delivered)) {
    for (const l of text.split('\n')) {
      if (!isCopyCut(l)) continue;
      if (!/\bcopyOf=[\w-]+/.test(l) || !/\blane=[1-4]\b/.test(l)) broken.push(`${k}: ${l.trim()}`);
    }
  }
  ok(broken.length === 0, 'B2 所有副本行仍带 copyOf= 与 lane=1~4（继承不丢副本身份）', broken.slice(0, 4).join(' | '));

  // B3 三处实证点（逐条钉住）：新时间模型下作者 ots_close 保持独占、不再被副本覆盖
  const at = (text, t) => text.split('\n').filter(l => isCopyCut(l) && Math.abs(lineTime(l) - t) <= 0.01);
  const f30 = at(delivered.fight_30, 39.5);
  ok(f30.length === 0 && /\b39\.5:\s*cut shot=ots_close\b/.test(delivered.fight_30),
     'B3 fight_30@39.5 副本已后移到 40.18s 起播（底镜 0.68s），作者 ots_close 行独占保留',
     f30.join(' || '));

  const cc4 = at(delivered.cinematic_conversation, 4);
  ok(cc4.length === 0 && /\b4:\s*cut shot=ots_close subject=A over=B\b/.test(delivered.cinematic_conversation)
     && !/\b4:[^\n]*38\.31/.test(delivered.cinematic_conversation),
     'B4 cinematic_conversation@4 副本后移，作者 ots_close 不再被配方 fov=38.31 覆盖',
     cc4.join(' || '));

  // 第101轮 W3（E3）：4s 组窗被下一主轨 cut（5s）夹住 D=1 → lane3 落 4.5、lane4 落 4.75；
  //   5s 不再有越界副本覆盖作者 ots_close（继承机制本身仍由 B3/B4 两处实证钉住）。
  //   注意此处看的是 5s 的**全部** cut 行（副本被夹没了，不能再用 at() 的 copyOf 过滤）。
  const cutsAt5 = delivered.conversation.split('\n')
    .filter(l => isCutLike(l) && Math.abs(lineTime(l) - 5) <= 0.01);
  ok(cutsAt5.length === 1 && /^5:\s*cut shot=ots_close subject=A over=B\b/.test(cutsAt5[0]) && !/\bcopyOf=/.test(cutsAt5[0]),
     'B5 conversation@5：组窗被主轨 cut=5 夹逼（lane3→4.5/lane4→4.75），5s 作者 ots_close 独占不被副本覆盖',
     cutsAt5.join(' || '));

  // B6 编译级：fight_30@39.5 只有作者 camera_cut，无副本同刻覆盖
  const parsed = parseMacroLanguage(delivered.fight_30);
  const tl = macroToTimeline(parsed);
  const evs = (tl.events || tl).filter(e => e.action && e.time === 39.5 && e.action.type === 'camera_cut');
  const authorEv = evs.find(e => !e.action.copyOf);
  const copyEv = evs.find(e => e.action.copyOf === 'n017' && e.action.lane === 1);
  ok(!!authorEv && !copyEv && authorEv.action.shotType === 'ots_close',
     'B6 编译事件：fight_30@39.5 仅作者 camera_cut(ots_close)，无同刻副本（fov/dist/framex 不再被覆盖）',
     JSON.stringify(evs.map(e => ({ shot: e.action.shotType, fov: e.action.fov, copyOf: e.action.copyOf, lane: e.action.lane }))));

  // B7 负向控制（零回归）：非同刻副本保持配方规格（底镜开场后 F2 落在 8.57s，不再与作者 8.38s 冲突）
  const f30all = delivered.fight_30.split('\n').filter(isCopyCut);
  const recipeCopy = f30all.find(l => Math.abs(lineTime(l) - 8.57) <= 0.01);
  ok(!!recipeCopy && /\bshot=OVER_SHOULDER\b/.test(recipeCopy) && /\bfov=10\b/.test(recipeCopy) && /\bdist=20\b/.test(recipeCopy),
     'B7 负向控制：非同刻副本（fight_30@8.57 lane2）仍保留配方规格 OVER_SHOULDER fov=10 dist=20',
     recipeCopy || 'missing');
  const f25 = delivered.fight_25;
  ok(at(f25, 17.5).length === 0 && /\b17\.5: cut shot=ots_close subject=B over=A\b/.test(f25),
     'B8 负向控制：fight_25@17.5 无同刻副本，作者 ots_close 行原样保留');

  // B9 幂等：inject∘inject === inject（继承改写后的产物仍是注入不动点）
  const a30 = annotateMacroWithNids(macroToLanguage(MACRO_LIBRARY.fight_30));
  const once = injectGroupCopiesIntoMacro(a30);
  const twice = injectGroupCopiesIntoMacro(once);
  ok(once === twice, 'B9 注入幂等：_nid-group.mjs 二次注入逐字节不变（含继承改写行）');
}

console.log(`\nP-92 合计：绿 ${pass} / 红 ${fail}`);
process.exit(fail > 0 ? 1 : 0);
