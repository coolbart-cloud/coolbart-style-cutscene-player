#!/usr/bin/env node
/**
 * P-cli-doc-io.mjs — CLI `doc` 读写内核的原地保真与语义正确性
 * ============================================================
 * 为什么需要这条判据：
 *   `lib/cli-doc.mjs` 是 CLI 的字段读写内核（`doc ls/get/set/unset/check`），
 *   它对外承诺两件事：
 *     ① **原地**：只改目标行的目标 key=value，其余字节逐字节不变（注释、空行、参数顺序、行尾）。
 *     ② **语义**：写进去的值必须被真解析器 `parseMacroLanguage` 读到正确位置。
 *   这两条承诺此前只有手工实测，没有断言守着。实测已经抓出两处真缺陷：
 *     · `blend2d` 正则不认负号 ⇒ 负值写入被静默丢弃（已在 macro-system.js 修）；
 *     · `cmdSet` 用 `split(/\r?\n/)` + `join('\n')` ⇒ 一份 CRLF 文件写一次整篇变 LF，
 *       内容比较「只变 1 行」，字节上却是整篇重写（已改带捕获组 split）。
 *     后者的教训直接决定本判据的形态：**必须按字节判，不能按行判**。按行判会放过它。
 *
 * 与 P-cli-contract-parity 的分工（不重叠）：
 *   · 那条守**静态契约**：契约里的参数清单必须等于从源码派生的清单，别名表必须自洽（H 组）。
 *   · 本条守**动态行为**：真写一遍，看字节有没有多改、看真解析器有没有读到。
 *
 * 断言分组（A~H）：
 *   A 原地保真：行数 / 注释 / 空行 / 非目标行字节 / 行尾（LF·CRLF·混用）/ 写回旧值可逐字节还原
 *   B 宏短名 ⇄ node 长名：全表逐个实测双向同值，且落笔一律写短名
 *   C 场景多行一节点：字段各落自己那一行，不串行
 *   D 原型污染：三键硬拒、扫描不污染 Object.prototype、check 报得出来
 *   E 护栏分层：宏层独有键 / 段专属集 / 契约禁令 / 拼写建议 / 值形态
 *   F 结构级语义：写入前后对真解析结果做深度 diff，差异路径必须恰为目标字段
 *   G unset：删字段不删行、幂等、字节级只动目标片段
 *   H 诊断命令：check 抓拼错、ls 覆盖全部可寻址节点
 *
 * requires: none（纯 Node 离线：macro-system.js 与 cam-param-guard.js 都是零 DOM 的 ESM，
 *           实测 Node 可直接 import；不需要 5010、不需要浏览器、不需要 Python）
 * sideEffect: none（只读，不写任何文件；夹具在内存里生成）
 */

import { macroToLanguage, parseMacroLanguage } from '../js/macro-system.js?v=202612292140';
import { MACRO_LIBRARY } from '../过期/旧预设冗余-20261228/legacy-macro-library.mjs?v=202612292140';
import {
  scanLines, cmdLs, cmdGet, cmdSet, cmdUnset, cmdCheck,
  normalizeField, checkFieldForKind, valueToText,
} from '../lib/cli-doc.mjs?v=202612292140';
import { MACRO_TO_NODE, toMacroField } from '../lib/macro-params.mjs?v=202612292140';
// ★ 原型污染键清单从护栏层 import，不在此复制第二份字面量（manifest rule 9：
//   同一份清单只允许一处字面量）。此处再抄一份键名会被 check C8 判成重复清单
//   ——那个拦截是对的：抄一份就意味着将来加键时必漏改一处。
//   注意：连注释里都不许把它们排成字面量清单，C8 扫的是源码文本不是 AST。
import { PROTO_KEYS } from '../js/cam-param-guard.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (detail !== undefined ? '  → ' + detail : '')); }
};
const head = (s) => console.log('\n' + s);

// ============================================================
// 夹具：产品序列化器的真实输出 + 只加注释/空行的注入
// ============================================================
/**
 * ★ 为什么夹具是「派生 + 注入」而不是手写一段宏文本：
 *   手写夹具会随语法漂移变成过时的假样本（写的时候能过，语法一改就没人知道它已不代表现实）。
 *   正文取自 `macroToLanguage(MACRO_LIBRARY.greeting)`，必然可被当前 `parseMacroLanguage`
 *   接受；注入部分只加 `//` 注释行、空行、一条 `blend2d` 负值、以及依赖段/特效段。
 *   于是夹具**可重算**（manifest rule 3），不是冻结快照。
 */
const CORE = macroToLanguage(MACRO_LIBRARY.greeting);

const FIXTURE = CORE
  .replace('[场景]', '// 场景段：这份文件被人手改过，注释必须原地保留\n// 第二条注释：删掉任意一条都算破坏\n[场景]')
  .replace('[镜头]', '\n[镜头]')
  // ★ 第90轮：greeting 入场 walk 落点/速度已改（工单-第90轮），夹具注入锚同步
  .replace('0.5: walk path=-8,15,0;-1.25,15,0 speed=2',
    '0.5: walk path=-8,15,0;-1.25,15,0 speed=2 blend2d=-0.1,0.2')
  .replace('[人物B]', '// 人物 B 的台词节奏偏慢\n[人物B]')
  + '\n[依赖]\nfrom=A@6 to=B@6.5 on=start delay=0.2\n'
  + '\n[特效]\n5: snow pos=0,10,0 count=20 dur=3\n';

/**
 * 解析器侧「写一个宏参数会连带产出第二个 node 字段」的已知情形。
 * ★ 必须是数据、不许只写在注释里（manifest rule 13）：`scene.time=day` 同时产出
 *   `scene.time` 与 `scene.timeOfDay` —— 这是解析器的口径，不是 CLI 多写了一次。
 *   有这一条，F 组的「差异路径必须恰为目标字段」才敢对 time 也严格要求。
 */
const PARSER_DERIVED = { 'scene.time': ['scene.time', 'scene.timeOfDay'] };
const derivedLeafFor = (addr) => PARSER_DERIVED[addr] || null;

// ============================================================
// 通用工具
// ============================================================
/** 按原始行尾切分（保留分隔符），用于**字节级**比较 */
const partsOf = (t) => t.split(/(\r?\n)/);

/**
 * 两个文本在「原始分片」层面的差异。
 * 返回 { lenDiff, changedParts:[下标...] }。分片下标 i 为偶数 ⇒ 第 i/2 行正文；
 * 为奇数 ⇒ 第 (i-1)/2 行之后的行尾。
 * ★ 为什么不用「按行比较」：按行比较会先把行尾剥掉，于是「整篇行尾被改写」看不出来
 *   —— 那正是本轮实测到的 CRLF 缺陷，按行判它是绿的。
 */
function rawDiff(a, b) {
  const pa = partsOf(a), pb = partsOf(b);
  if (pa.length !== pb.length) return { lenDiff: [pa.length, pb.length], changedParts: [] };
  const changedParts = [];
  for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) changedParts.push(i);
  return { lenDiff: null, changedParts };
}

const linesOf = (t) => t.split(/\r?\n/);
const commentLines = (t) => linesOf(t).filter((l) => l.trim().startsWith('//'));
const blankCount = (t) => linesOf(t).filter((l) => l.trim() === '').length;
const eolSig = (t) => partsOf(t).filter((_, i) => i % 2 === 1);

/** 深度 diff：返回差异路径数组（`camera[3].startAngle` / `characters[0].actions[3].duration`） */
function deepDiff(a, b, pre = '') {
  const out = [];
  const isObj = (v) => v !== null && typeof v === 'object';
  if (!isObj(a) || !isObj(b)) { if (a !== b) out.push(pre || '$'); return out; }
  if (Array.isArray(a) !== Array.isArray(b)) { out.push(pre || '$'); return out; }
  if (Array.isArray(a)) {
    if (a.length !== b.length) out.push(pre + '.length');
    for (let i = 0; i < Math.min(a.length, b.length); i++) out.push(...deepDiff(a[i], b[i], `${pre}[${i}]`));
    return out;
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const p = pre ? `${pre}.${k}` : k;
    if (!(k in a) || !(k in b)) { out.push(p); continue; }
    out.push(...deepDiff(a[k], b[k], p));
  }
  return out;
}
const leafOf = (p) => (p.includes('.') ? p.slice(p.lastIndexOf('.') + 1) : p);
const containerOf = (p) => (p.includes('.') ? p.slice(0, p.lastIndexOf('.')) : '');

/** 目标字段所在行号（1 基文本行，0 基数组下标由调用方换算） */
function lineOfField(text, addr, macroKey) {
  const nodes = scanLines(text);
  // 直接按地址前缀找节点：本判据用的地址都是「节点地址 + 字段」的形式
  const nodeAddr = addr.slice(0, addr.lastIndexOf('.'));
  const n = nodes.find((x) => x.addr === nodeAddr);
  if (!n) return null;
  return (n.fieldLines && n.fieldLines[macroKey] !== undefined) ? n.fieldLines[macroKey] : n.lineIndex;
}

console.log('P-cli-doc-io — CLI doc 读写内核：原地保真 + 语义正确');
console.log(`  夹具：macroToLanguage(MACRO_LIBRARY.greeting) + 注入注释/空行/依赖/特效（${linesOf(FIXTURE).length} 行，${scanLines(FIXTURE).length} 个可寻址节点）`);
console.log('  真解析器：parseMacroLanguage（不是本判据自己写的模拟器）');

// ============================================================
// A · 原地保真（字节级）
// ============================================================
head('A 原地保真（字节级：非目标行一个字节都不许动）');

const FOG_LINE = lineOfField(FIXTURE, 'scene.fog', 'fog');
const setFog = cmdSet(FIXTURE, 'scene.fog', '0.6');

ok(setFog.code === 0 && setFog.changed === true, 'A1 set scene.fog 成功且报告已改动', setFog.stderr && setFog.stderr.trim());

const aDiff = rawDiff(FIXTURE, setFog.text || '');
ok(aDiff.lenDiff === null, 'A2 行数不变（分片数恒定）', aDiff.lenDiff && `分片 ${aDiff.lenDiff[0]} → ${aDiff.lenDiff[1]}`);
ok(aDiff.changedParts.length === 1 && aDiff.changedParts[0] === 2 * FOG_LINE,
  'A3 全文只有「目标行正文」这一个分片变化（行尾分片不动）',
  `实际变化分片 [${aDiff.changedParts.join(',')}]，期望 [${2 * FOG_LINE}]（fog 在第 ${FOG_LINE + 1} 行）`);

ok(JSON.stringify(commentLines(FIXTURE)) === JSON.stringify(commentLines(setFog.text || '')),
  'A4 注释条数与内容逐字节不变',
  `${commentLines(FIXTURE).length} 条 → ${commentLines(setFog.text || '').length} 条`);
ok(blankCount(FIXTURE) === blankCount(setFog.text || ''), 'A5 空行数不变',
  `${blankCount(FIXTURE)} → ${blankCount(setFog.text || '')}`);

// 写回旧值应逐字节还原（证明「除了那段 value 的字节，什么都没动」）
const roundTrip = cmdSet(setFog.text, 'scene.fog', '0.08');
ok(roundTrip.code === 0 && roundTrip.text === FIXTURE,
  'A6 写入新值再写回旧值 ⇒ 全文逐字节等于原文',
  roundTrip.text === FIXTURE ? '' : `首个差异分片 [${rawDiff(FIXTURE, roundTrip.text || '').changedParts.slice(0, 3).join(',')}]`);

// CRLF：整篇行尾必须原地
const CRLF = linesOf(FIXTURE).map((l, i, arr) => (i === arr.length - 1 ? l : l + '\r\n')).join('');
const setCrlf = cmdSet(CRLF, 'scene.fog', '0.6');
ok(setCrlf.code === 0
  && eolSig(CRLF).length === eolSig(setCrlf.text || '').length
  && JSON.stringify(eolSig(CRLF)) === JSON.stringify(eolSig(setCrlf.text || '')),
'A7 CRLF 文件写入后每行行尾仍是 CRLF（不得被 join 成 LF）',
  `行尾签名长度 ${eolSig(CRLF).length} → ${eolSig(setCrlf.text || '').length}；含 CR 行数 ${(CRLF.match(/\r\n/g) || []).length} → ${((setCrlf.text || '').match(/\r\n/g) || []).length}`);

// 混用行尾：只有第 2 行是 CRLF，其余 LF —— 写别的行不许顺手把它统一了
const MIXED = FIXTURE.split('\n').map((l, i, arr) => (i === arr.length - 1 ? l : l + (i === 1 ? '\r\n' : '\n'))).join('');
const setMixed = cmdSet(MIXED, 'scene.fog', '0.6');
ok(JSON.stringify(eolSig(MIXED)) === JSON.stringify(eolSig(setMixed.text || '')),
  'A8 混用行尾（第 2 行 CRLF、其余 LF）写入后每个行尾逐字节不变',
  `行尾签名变了：${JSON.stringify(eolSig(MIXED).slice(0, 4))} → ${JSON.stringify(eolSig(setMixed.text || '').slice(0, 4))}`);

// ============================================================
// B · 宏短名 ⇄ node 长名
// ============================================================
head('B 宏短名 ⇄ node 长名（同一字段两个名字，读写双向都得通）');

// 穷举：夹具里出现的每个参数，凡在别名表里的，短名与长名取到的值必须相同
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
let aliasChecked = 0;
const aliasBad = [];
for (const n of scanLines(FIXTURE)) {
  for (const k of Object.keys(n.params)) {
    if (!hasOwn(MACRO_TO_NODE, k)) continue;
    const long = MACRO_TO_NODE[k];
    if (long.includes('.')) continue;           // 两级路径不参与单值寻址
    const a = cmdGet(FIXTURE, `${n.addr}.${k}`);
    const b = cmdGet(FIXTURE, `${n.addr}.${long}`);
    aliasChecked++;
    if (a.code !== 0 || b.code !== 0 || a.stdout.trim() !== b.stdout.trim()) {
      aliasBad.push(`${n.addr}.${k}/${long}(短=${a.code}:${(a.stdout || a.stderr).trim().slice(0, 20)} 长=${b.code}:${(b.stdout || b.stderr).trim().slice(0, 20)})`);
    }
  }
}
ok(aliasChecked >= 10, `B1 夹具里命中别名表的字段足够多（实测 ${aliasChecked} 处）`, aliasChecked < 10 ? '夹具没覆盖到别名，断言无意义' : '');
ok(aliasBad.length === 0, 'B2 每一处短名与长名读到同一个值', aliasBad.slice(0, 3).join(' | '));

// 落笔必须写短名：写长名进去解析器不认
const setLong = cmdSet(FIXTURE, 'cam#3.startAngle', '0.75');
const camLine = linesOf(setLong.text || '')[lineOfField(FIXTURE, 'cam#3.angle', 'angle')];
ok(setLong.code === 0 && /(^|\s)angle=0\.75(\s|$)/.test(camLine || '') && !/startAngle=/.test(camLine || ''),
  'B3 用长名 startAngle 写入，文本里落的必须是短名 angle=（写长名解析器不认）',
  `目标行=「${(camLine || '').trim()}」`);

const reLong = parseMacroLanguage(setLong.text || '');
ok(reLong.camera[3].startAngle === 0.75, 'B4 长名写入后真解析器读到 camera[3].startAngle=0.75',
  JSON.stringify(reLong.camera[3] && reLong.camera[3].startAngle));

// 别名是「按节点类型」生效的：场景段的 night 不能被当成 az
ok(normalizeField('camera', 'azimuth').key === 'az', 'B5 camera 段：azimuth → az');
ok(normalizeField('scene', 'azimuth').key === 'azimuth', 'B6 scene 段不做别名（同一字符串在不同段落含义不同，不许跨段套别名）');
ok(toMacroField('handProps').ok === false && /hand_left/.test(toMacroField('handProps').reason),
  'B7 两级路径父名 handProps 明确拒绝并给 hand_left/hand_right 指引',
  toMacroField('handProps').ok ? '竟然放行了' : toMacroField('handProps').reason);

const setTwoLevel = cmdSet(FIXTURE, 'cam#0.handProps', 'sword');
ok(setTwoLevel.code !== 0 && /hand_left/.test(setTwoLevel.stderr || ''),
  'B8 set 到 handProps 被拒且给出正确替代写法', (setTwoLevel.stderr || '').trim().slice(0, 80));

// 别名是按段生效的，两个「看起来该套别名、实际套了会造错」的陷阱必须钉住
ok(normalizeField('scene', 'duration').key === 'duration' && normalizeField('camera', 'duration').key === 'dur',
  'B9 scene.duration（尾帧总时长）不得被改写成 dur；camera.duration 才映射成 dur',
  `scene=${normalizeField('scene', 'duration').key} camera=${normalizeField('camera', 'duration').key}`);
ok(normalizeField('dependency', 'fromChar').key === 'fromChar',
  'B10 依赖段的 fromChar 不套别名（from=A@6 是复合值，没有一对一长名）',
  normalizeField('dependency', 'fromChar').key);

// ============================================================
// C · 场景：多行一个节点
// ============================================================
head('C 场景多行一节点（type/weather/time/fog 各占一行，写入必须落到自己那一行）');

const sceneNode = scanLines(FIXTURE).find((n) => n.kind === 'scene');
const sceneFieldLines = ['type', 'time', 'fog', 'particles']
  .filter((k) => sceneNode.fieldLines[k] !== undefined)
  .map((k) => sceneNode.fieldLines[k]);
ok(new Set(sceneFieldLines).size === sceneFieldLines.length && sceneFieldLines.length >= 4,
  'C1 场景各字段确实分散在不同行（fieldLines 互不相同）',
  JSON.stringify(sceneNode.fieldLines));

const setType = cmdSet(FIXTURE, 'scene.type', 'desert');
const typeLine = sceneNode.fieldLines.type;
const dType = rawDiff(FIXTURE, setType.text || '');
ok(setType.code === 0 && dType.changedParts.length === 1 && dType.changedParts[0] === 2 * typeLine,
  'C2 set scene.type 只改 type 那一行，fog/time 行不动',
  `变化分片 [${dType.changedParts.join(',')}]，期望 [${2 * typeLine}]`);

const dFog = deepDiff(parseMacroLanguage(FIXTURE), parseMacroLanguage(setFog.text || ''));
ok(JSON.stringify(dFog) === JSON.stringify(['scene.fog']),
  'C3 set scene.fog 的真解析差异恰为 [scene.fog]', JSON.stringify(dFog));

const setTime = cmdSet(FIXTURE, 'scene.time', 'night');
const dTime = deepDiff(parseMacroLanguage(FIXTURE), parseMacroLanguage(setTime.text || ''));
ok(JSON.stringify(dTime) === JSON.stringify(derivedLeafFor('scene.time')),
  'C4 set scene.time 的差异恰为解析器派生对 [scene.time, scene.timeOfDay]（多出来的那条是解析器口径，不是 CLI 多写）',
  JSON.stringify(dTime));

// ============================================================
// D · 原型污染
// ============================================================
head('D 原型污染（`__proto__` 不是「认不认识」的问题，是危险）');

ok(PROTO_KEYS.size >= 3,
  `D0 原型污染键清单非空（实测 ${PROTO_KEYS.size} 个：${[...PROTO_KEYS].join(' ')}）`,
  '清单被清空 ⇒ 下面三条断言会变成空转');
for (const protoKey of PROTO_KEYS) {
  const r = cmdSet(FIXTURE, `cam#0.${protoKey}`, 'evil');
  ok(r.code !== 0 && /原型污染/.test(r.stderr || ''),
    `D1 set ${protoKey} 被硬拒且说明是原型污染键`, (r.stderr || '').trim().slice(0, 70));
}
const gProto = cmdGet(FIXTURE, 'cam#0.__proto__');
ok(gProto.code !== 0, 'D2 get __proto__ 同样拒绝（不许把 Object.prototype 当值返回）',
  gProto.stdout && gProto.stdout.trim().slice(0, 40));

// 文本里真的写着 __proto__=evil 时：扫描器要把它当**自己的键**收下，且不许污染全局原型
const POISONED = FIXTURE.replace('0: cut shot=wide subject=center',
  '0: cut shot=wide subject=center __proto__=evil constructor=bad');
const poisonedNodes = scanLines(POISONED);
const cam0 = poisonedNodes.find((n) => n.addr === 'cam#0');
ok(cam0 && Object.keys(cam0.params).includes('__proto__') && cam0.params.__proto__ === 'evil',
  'D3 扫描器把 __proto__ 收成自己的键（值读得出来 = evil）',
  cam0 ? Object.keys(cam0.params).filter((k) => /proto|constructor/.test(k)).join(',') || '（没收到）' : '没有 cam#0');
ok(Object.prototype.evil === undefined && !('evil' in {}),
  'D4 扫描后 Object.prototype 未被污染（`Object.prototype.evil` 仍为 undefined）',
  `({}).evil = ${({}).evil}`);
ok(cmdCheck(POISONED).issueCount >= 2, 'D5 check 把 __proto__ / constructor 都报成问题',
  `issueCount=${cmdCheck(POISONED).issueCount}`);

// ============================================================
// E · 护栏分层
// ============================================================
head('E 护栏分层（宏层独有键 / 段专属集 / 契约禁令 / 拼写建议 / 值形态）');

const eNid = cmdSet(FIXTURE, 'cam#0.nid', 'c9');
ok(eNid.code !== 0 && /悬空/.test(eNid.stderr || ''), 'E1 改 nid 被拒（理由必须提到引用会悬空）', (eNid.stderr || '').trim().slice(0, 60));
const eMoves = cmdSet(FIXTURE, 'cam#0.moves', '1');
ok(eMoves.code !== 0 && /type/.test(eMoves.stderr || ''), 'E2 改 moves 被拒并指向「去改 type」', (eMoves.stderr || '').trim().slice(0, 60));
// ★ seq 是「读起来无害、实际是身份」的字段：导入期 oldId = act.seqGroup || act.nodeId，
//   它就是该节点的稳定 id。上轮曾判它可写并注「不落 node 字段」，两处都错，此处是回归守。
const eSeq = cmdSet(FIXTURE, 'A#0.seq', 'c9');
ok(eSeq.code !== 0 && /seqGroup|稳定 id/.test(eSeq.stderr || ''),
  'E3 改 seq 被拒（它在导入期就是节点稳定 id，改它等于改 nid）', (eSeq.stderr || '').trim().slice(0, 80));

// 合法内容不该被 check 报成问题：nid / moves 存在是正常的，只是不许 set 改
const WITH_IDS = FIXTURE.replace('0: cut shot=wide subject=center',
  '0: cut shot=wide subject=center nid=c1 moves=1');
ok(cmdCheck(WITH_IDS).issueCount === 0,
  'E4 文本里的 nid / moves 不被 check 报（「不可写」≠「不认识」）',
  `issueCount=${cmdCheck(WITH_IDS).issueCount}，报出：${cmdCheck(WITH_IDS).stdout.split('\n').filter((l) => l.includes('·')).slice(0, 2).join(' | ')}`);

const eSeg = cmdSet(FIXTURE, 'scene.az', '45');
ok(eSeg.code !== 0 && /场景段/.test(eSeg.stderr || ''), 'E5 场景段不许写镜头参数（段专属允许集）', (eSeg.stderr || '').trim().slice(0, 70));

const eTypo = cmdSet(FIXTURE, 'A#3.intensityy', '1');
ok(eTypo.code !== 0 && /intensity/.test(eTypo.stderr || ''),
  'E6 拼错字段名被拒且给出最近字段建议', (eTypo.stderr || '').trim().slice(0, 90));

const eCopy = cmdSet(FIXTURE, 'cam#0.copyOf', 'A#1');
ok(eCopy.code !== 0 && /契约|N-04/.test(eCopy.stderr || ''),
  'E7 契约裁决 cliWritable:false 的字段（copyOf）被硬拒，不是只给警告',
  (eCopy.stderr || '').trim().slice(0, 90));
const eAttach = cmdSet(FIXTURE, 'cam#0.attachTo', 'A#1');
ok(eAttach.code === 0, 'E8 契约裁决 cliWritable:true 的字段（attachTo）放行',
  (eAttach.stderr || '').trim().slice(0, 80));

ok(valueToText('dur', '4').ok && valueToText('dur', '4').text === '4', 'E9 纯数字原样');
ok(valueToText('center', '[1,2,3]').text === '1,2,3', 'E10 JSON 数组按宏语法摊成 x,y,z');
ok(valueToText('path', '[[0,0,0],[5,0,0]]').text === '0,0,0;5,0,0', 'E11 嵌套数组摊成 x,y,z;x,y,z');
ok(valueToText('dur', 'a b').ok === false, 'E12 含空白的裸值被拒（宏语言按空白分 token）');
ok(valueToText('dur', '4\n5').ok === false, 'E13 含换行的值被拒（会破坏行结构）');
ok(valueToText('joints', '{bad json}').ok === false, 'E14 声称是对象却 JSON 解析失败 ⇒ 拒，不猜');

// ============================================================
// F · 结构级语义（对真解析结果做深度 diff）
// ============================================================
head('F 结构级语义（写入前后对真解析结果 diff，差异路径必须恰为目标字段）');

/**
 * 每条：[地址, 新值, 期望差异路径]
 * ★ 期望路径写的是 **node 侧长名 + 真实容器路径**，不是宏短名 ——
 *   这样断言才有意义：短名漏进 node 的事会被抓到。
 */
const CASES = [
  ['cam#3.angle', '0.75', 'camera[3].startAngle'],
  ['cam#3.dur', '7', 'camera[3].duration'],
  ['cam#3.radius', '12', 'camera[3].radius'],
  ['A#3.dur', '4', 'characters[0].actions[3].duration'],
  ['A#3.intensity', '1.9', 'characters[0].actions[3].intensity'],
  ['A#0.blend2d', '-0.5,-0.5', 'characters[0].actions[0].blend2d'],
  ['A.pos', '0,16,0', 'characters[0].position'],
  ['scene.fog', '0.6', 'scene.fog'],
  ['sub#0.dur', '3', 'subtitles[0].duration'],
  ['dep#0.on', 'complete', 'dependencies[0].on'],
  ['fx#0.count', '30', 'effects[0].count'],
  ['fx#0.pos', '1,2,3', 'effects[0].position'],
];

const fBad = [];
let fChecked = 0;
// F0：先确认夹具结构与 CASES 里的地址对得上。
// ★ 为什么要有这一步：夹具正文派生自 MACRO_LIBRARY.greeting，若将来有人改了那个库宏
//   （多一条镜头、少一条动作），CASES 里的 cam#3 / A#3 会指到别的地方，于是 F2 报的
//   「差异落在别的字段」会把人指向 cli-doc 的错，而真正原因是**夹具漂了**。
//   先把这两件事分开报，免得下一个修的人走错方向。
const presentAddrs = new Set(scanLines(FIXTURE).map((n) => n.addr));
const missingAddrs = [...new Set(CASES.map(([a]) => a.slice(0, a.lastIndexOf('.'))))]
  .filter((a) => !presentAddrs.has(a));
ok(missingAddrs.length === 0,
  `F0 夹具里存在 CASES 引用的全部节点地址（实测 ${presentAddrs.size} 个可寻址节点）`,
  `夹具已漂移，缺节点: ${missingAddrs.join(',')}（改的是 MACRO_LIBRARY.greeting，不是 cli-doc）`);
for (const [addr, val, expectPath] of CASES) {
  let res, parsed;
  try {
    res = cmdSet(FIXTURE, addr, val);
    if (res.code !== 0) { fBad.push(`${addr}: 写入失败 ${(res.stderr || '').trim().slice(0, 40)}`); continue; }
    parsed = parseMacroLanguage(res.text);
  } catch (e) {
    fBad.push(`${addr}: 写入后真解析器抛异常 ${e.message}`);
    continue;
  }
  const d = deepDiff(parseMacroLanguage(FIXTURE), parsed);
  fChecked++;
  // ★ 差异**必须全部落在期望字段内部**，且不得为空。
  //   为什么不是「恰好 1 条路径」：向量字段天然分解成逐分量路径。
  //   实测：blend2d={x,y} ⇒ blend2d.x / blend2d.y 两条；position=[x,y,z] ⇒ 三条。
  //   这是真实的值结构，不是多写了字段。判据该问的是「有没有跑到别的字段去」：
  //     · 空差异 ⇒ 值被静默丢弃（blend2d 负号 bug 就是这种形态）；
  //     · 落在 expectPath 之外 ⇒ 写错了字段/串到了别的节点。
  const inside = (p) => p === expectPath || p.startsWith(expectPath + '.') || p.startsWith(expectPath + '[');
  if (d.length === 0) { fBad.push(`${addr}: 差异为空（值被静默丢弃）`); continue; }
  const outside = d.filter((p) => !inside(p));
  if (outside.length) { fBad.push(`${addr}: 差异溢出到 ${outside.join(',')}（期望全在 ${expectPath} 内）`); }
}
ok(fChecked === CASES.length, `F1 全部 ${CASES.length} 个地址写入后真解析器都能解析（不抛异常）`,
  fBad.filter((s) => s.includes('抛异常') || s.includes('写入失败')).join(' | '));
ok(fBad.length === 0, 'F2 每处写入的差异非空，且全部落在该地址对应的 node 字段内部（无溢出到别的字段/节点）', fBad.slice(0, 4).join(' | '));

// blend2d 负值：这是本轮在 macro-system.js 修掉的真 bug，此处做回归守
const blend = parseMacroLanguage(cmdSet(FIXTURE, 'A#0.blend2d', '-0.5,-0.5').text);
ok(blend.characters[0].actions[0].blend2d
  && blend.characters[0].actions[0].blend2d.x === -0.5
  && blend.characters[0].actions[0].blend2d.y === -0.5,
'F3 blend2d 负值写入后真解析器读到 {x:-0.5, y:-0.5}（回归守：正则曾不认负号，整字段被静默丢弃）',
  JSON.stringify(blend.characters[0].actions[0].blend2d));

// 「宏层写得进」与「在不在运行时 node 白名单」是两件事：speed 不在白名单，但真被消费
const speedGuard = checkFieldForKind('action', 'speed');
const setSpeed = cmdSet(FIXTURE, 'A#0.speed', '2.5');
const speedParsed = parseMacroLanguage(setSpeed.text || '');
ok(speedGuard.ok === true && setSpeed.code === 0 && speedParsed.characters[0].actions[0].speed === 2.5,
  'F4 speed 不在运行时 node 白名单内，但宏层写入后真被消费 ⇒ 护栏只能给警告，不许说「不生效」',
  `guard.ok=${speedGuard.ok} set.code=${setSpeed.code} parsed=${speedParsed.characters[0].actions[0].speed}`);

// ============================================================
// G · unset
// ============================================================
head('G unset（删字段不删行——删行会让后续 #i 地址整体前移）');

const unBlend = cmdUnset(FIXTURE, 'A#0.blend2d');
ok(unBlend.code === 0 && unBlend.changed === true && !/blend2d=/.test(unBlend.text || ''),
  'G1 unset 把字段从文本里删掉', (unBlend.stderr || '').trim().slice(0, 60));
ok(linesOf(unBlend.text || '').length === linesOf(FIXTURE).length, 'G2 unset 不删行（行数不变）',
  `${linesOf(FIXTURE).length} → ${linesOf(unBlend.text || '').length}`);
ok(rawDiff(FIXTURE, unBlend.text || '').changedParts.length === 1, 'G3 unset 只动目标行正文一个分片',
  `变化分片 [${rawDiff(FIXTURE, unBlend.text || '').changedParts.join(',')}]`);

const unDiff = deepDiff(parseMacroLanguage(FIXTURE), parseMacroLanguage(unBlend.text || ''));
ok(JSON.stringify(unDiff) === JSON.stringify(['characters[0].actions[0].blend2d']),
  'G4 unset 后真解析结果里该字段消失（差异恰为该路径）', JSON.stringify(unDiff));

const unAbsent = cmdUnset(FIXTURE, 'cam#0.lens');
ok(unAbsent.code === 0 && !unAbsent.changed, 'G5 unset 不存在的字段 ⇒ 退出码 0 且不报告改动（幂等）',
  `code=${unAbsent.code} changed=${unAbsent.changed}`);

const unNid = cmdUnset(WITH_IDS, 'cam#0.nid');
ok(unNid.code !== 0 && /悬空/.test(unNid.stderr || ''), 'G6 unset nid 被拒（删 nid 同样让引用悬空）',
  (unNid.stderr || '').trim().slice(0, 60));

// 单参数行删空：保留空行，并明确告知（CLI 不删行）
const unType = cmdUnset(FIXTURE, 'scene.type');
ok(unType.code === 0
  && linesOf(unType.text || '').length === linesOf(FIXTURE).length
  && /保留空行/.test(unType.stdout || ''),
'unset 单参数行后保留空行并明确告知（不删行）', (unType.stdout || '').trim().slice(0, 80));

// ============================================================
// H · 诊断命令
// ============================================================
head('H 诊断命令');

const chkClean = cmdCheck(FIXTURE);
ok(chkClean.code === 0 && chkClean.issueCount === 0, 'H1 合法夹具 check 报 0 处、退出码 0',
  `code=${chkClean.code} issueCount=${chkClean.issueCount}`);

const TYPO = FIXTURE.replace('0: cut shot=wide subject=center', '0: cut shot=wide subjectt=center azzimuth=45');
const chkTypo = cmdCheck(TYPO);
ok(chkTypo.code === 1 && chkTypo.issueCount === 2, 'H2 两处拼错（subjectt / azzimuth）都被抓到、退出码 1',
  `code=${chkTypo.code} issueCount=${chkTypo.issueCount}`);

const ls = cmdLs(FIXTURE, null);
const lsNodeCount = scanLines(FIXTURE).length;
ok(ls.code === 0 && new RegExp(`共 ${lsNodeCount} 个可寻址节点`).test(ls.stdout || ''),
  'H3 ls 报出的节点数与扫描结果一致', `期望 ${lsNodeCount}`);
ok(scanLines(FIXTURE).filter((n) => n.kind === 'scene').length === 1,
  'H4 场景被合并成 1 个节点（不是 type/weather/time/fog 各算一个）',
  `scene 节点数=${scanLines(FIXTURE).filter((n) => n.kind === 'scene').length}`);

const lsOne = cmdLs(FIXTURE, 'cam#3');
ok(lsOne.code === 0 && /cam#3/.test(lsOne.stdout || '') && !/cam#4/.test(lsOne.stdout || ''),
  'H5 ls 带地址过滤只列该节点', (lsOne.stdout || '').split('\n').slice(0, 3).join(' / '));

console.log('');
console.log(`通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
