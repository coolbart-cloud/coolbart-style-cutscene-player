/**
 * P298-shot-text-contract.mjs — 自由文本槽的契约判据（第28轮新增）
 * ================================================================
 * 守的缺陷形态：**帧位行看起来对，实际是错的。** 三种真实形态：
 *   a. 序号与文件名不符（前端猜 max+1，与服务端分配的号差一）
 *   b. 标注盖到别的角色的人物行上（两个角色同名动作，未截图的一方凭空显示「有」
 *   c. 抽行多候选时随手取第一行（把别人的动作行写进本截图的 .txt）
 * 三种都不报错，只有逐字比对能发现。
 *
 * 为什么必须自拉 server：`.txt` 的内容只有在写盘那一刻才知道（序号由 allocateSeq 分配）。
 * 离线重算一份等于用判据实现替代产品实现，守的是判据自己。故本判据 spawn server 跑完自杀，
 * sideEffect 记 spawns-server（同 selftest-5010 的先例）。
 *
 * 为什么写进产品目录：`saveShot` 的落点是受控目录（lib/shot-store.mjs 的 SHOT_DIR）。
 * 判据用 import 拿这个常量，不另写字面量；跑完把本次产生的三件套逐个删除，
 * 结束时断言索引回到运行前的状态。
 *
 * 用法：node 判据/P298-shot-text-contract.mjs [端口，默认 5014]
 */
import { spawn } from 'node:child_process';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const PORT = Number(process.argv[2] || 5014);
const BASE = `http://127.0.0.1:${PORT}`;

const { KINDS, SYMBOLS, extractFrameLine, buildSeqMap, scopedFor, resolveFrameLine, REVERSE_STATUS } =
  await import('../lib/frame-line.mjs?v=202612292140');
const { SHOT_DIR } = await import('../lib/shot-store.mjs?v=202612292140');
const { extractITXt } = await import('../lib/png-text.mjs?v=202612292140');
const { macroToLanguage } = await import('../js/macro-system.js?v=202612292140');
const { story_to_macro } = await import('../js/converters/local/story_to_macro.js?v=202612292140');
const { story_to_storyboard } = await import('../js/converters/local/story_to_storyboard.js?v=202612292140');
const { storyboard_to_script, marksFor } = await import('../js/converters/local/storyboard_to_script.js?v=202612292140');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ok ' + name); }
  else { fail++; console.log('  NO ' + name + (extra ? ' | ' + extra : '')); }
}

/** 1x1 PNG。判据不验画面，只验文字通道。 */
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const STORY = '黄昏的草原上，英雄夏拉背着木剑走向前方。对手雷恩从雾中现身，拦住去路。夏拉停下脚步，握紧剑柄说：「让开。」雷恩冷笑一声：「休想。」';

// ──────────────────────────────────────────────────────────
// A 段：抽行与标注的模块语义（不需要 server）
// ──────────────────────────────────────────────────────────
console.log('\n[A] 抽行与标注语义（lib/frame-line.mjs）');
ok(JSON.stringify(KINDS) === JSON.stringify(['首帧', '中段', '尾帧']), 'A1 kind 三值顺序与契约一致', KINDS.join(','));
ok(SYMBOLS['首帧'] === '▲' && SYMBOLS['中段'] === '●' && SYMBOLS['尾帧'] === '■', 'A2 符号与 N-25 裁决一致');

const macro = (story_to_macro(STORY) || {}).output || '';
const sb = story_to_storyboard(STORY);
ok(!!macro && !!(sb && sb.ok), 'A3 生产路径能造出宏与分镜', `macro=${macro.length} sb=${(sb && sb.output || '').length}`);

// 一个角色的捕获：另一个角色做同名动作，其人物行不得出现该序号。
const oneActor = storyboard_to_script(sb.output, {
  factsText: macro,
  seqMap: buildSeqMap([{ actionName: '点头', actionType: 'nod', kind: '首帧', seq: 1, characterId: 'A' }]),
});
const markedLines = (oneActor.output || '').split('\n').filter((l) => /英雄\[A\].*点头/.test(l) || /对手\[B\].*点头/.test(l));
const heroLines = markedLines.filter((l) => /英雄\[A\]/.test(l));
const foeLines = markedLines.filter((l) => /对手\[B\]/.test(l));
ok(heroLines.length > 0 && heroLines.every((l) => /▲001/.test(l)), 'A4 A 的点头行带 ▲001', JSON.stringify(heroLines[0] || ''));
ok(foeLines.length > 0 && foeLines.every((l) => !/[▲●■]\d{3}/.test(l)),
  'A5 B 的点头行不带序号（未截图的角色不声明「有」）', JSON.stringify(foeLines[0] || ''));
ok((oneActor.output || '').indexOf('人物：英雄[A]') >= 0, 'A6 人物行带角色位标记');

const picked = extractFrameLine(oneActor.output || '', { kind: '首帧', seq: 1, actionKey: '点头' });
ok(/英雄\[A\]/.test(picked) && /▲001/.test(picked), 'A7 抽行只命中 A 的点头行', JSON.stringify(picked));

// 多候选同文本 → 取；不同文本 → 不取
const sameText = ['镜头1 (0.0-1.0s)', '人物：英雄[A] 点头[nod] ▲001 ● ■', '镜头2 (1.0-2.0s)', '人物：英雄[A] 点头[nod] ▲001 ● ■'].join('\n');
ok(/英雄\[A\]/.test(extractFrameLine(sameText, { kind: '首帧', seq: 1, actionKey: '点头' })),
  'A8 多候选但文本逐字相同时取一行（N-27）');
const diffText = ['人物：英雄[A] 点头[nod]（强度0.7） ▲001 ● ■', '人物：英雄[A] 点头[nod]（强度0.5） ▲001 ● ■'].join('\n');
ok(extractFrameLine(diffText, { kind: '首帧', seq: 1, actionKey: '点头' }) === '',
  'A9 名字通道：多候选且文本有差异时返空（不猜）');

// A9b~A9e 精确通道（第30轮 N-32）。
// 名字通道不猜，代价是抽不到。精确通道用 nodeId 解决抽不到，不动名字通道的判定。
{
  const rows = { n_a: [diffText.split('\n')[0]], n_b: [diffText.split('\n')[1]] };
  const ra = resolveFrameLine(diffText, { nodeId: 'n_a', rows });
  const rb = resolveFrameLine(diffText, { nodeId: 'n_b', rows });
  ok(ra.status === REVERSE_STATUS.OK && /强度0.7/.test(ra.line),
    'A9b 精确通道按 nodeId 命中第一行', ra.status + ' | ' + String(ra.line).slice(0, 40));
  ok(rb.status === REVERSE_STATUS.OK && /强度0.5/.test(rb.line),
    'A9c 精确通道按 nodeId 命中第二行', rb.status + ' | ' + String(rb.line).slice(0, 40));
  const gone = resolveFrameLine(diffText, { nodeId: 'n_missing', rows });
  ok(gone.status === REVERSE_STATUS.NODE_GONE && gone.line === '',
    'A9d nodeId 不在对照表里 → node-gone', gone.status);
  // 关键：有 nodeId 却缺行时不回退按名字找。
  // 回退会把这张截图挂到同名的另一个动作上，把「抽不到」换成「抽错」。
  const single = '人物：英雄[A] 点头[nod]（强度0.7） ▲001 ● ■';
  const noFallback = resolveFrameLine(single, { nodeId: 'n_x', rows: { n_y: [single] } });
  ok(noFallback.line === '' && noFallback.status === REVERSE_STATUS.NODE_GONE,
    'A9e 精确通道失配不回退名字通道（即使名字能匹配）', noFallback.status);
}
ok(extractFrameLine('人物：英雄[A] 点头[nod] ▲001 ● ■', { kind: '中段', seq: 1, actionKey: '点头' }) === '',
  'A10 该 kind 无命中时返空，不回退全表');
ok(/Hero/.test(extractFrameLine('人物：Hero walk（强度1） ▲001 ● ■\n人物：Side sidewalk（强度1） ▲002 ● ■',
  { kind: '首帧', seq: 1, actionType: 'walk' })), 'A11 拉丁标识按边界匹配（walk 不命中 sidewalk）');
ok(!scopedFor(buildSeqMap([{ actionName: '点头', kind: '首帧', seq: 1, characterId: 'A' }]), 'B')['点头'],
  'A12 登记表分桶：B 看不见 A 的条目');
// 未知角色位（desc 回退行）看得见唯一来源，但各桶冲突时不写号。
const soloScope = buildSeqMap([{ actionName: '点头', kind: '首帧', seq: 1, characterId: 'A' }]);
ok(JSON.stringify(scopedFor(soloScope, '')['点头']['首帧']) === '[1]', 'A13 无角色位：唯一来源可见');
const clash = buildSeqMap([
  { actionName: '点头', kind: '首帧', seq: 1, characterId: 'A' },
  { actionName: '点头', kind: '首帧', seq: 2, characterId: 'B' },
]);
ok(scopedFor(clash, '')['点头']['首帧'] === null, 'A14 无角色位：各桶序号冲突时不写号（不猜）');

// A15~A18 登记表形状的三条修正（第30轮 R4 / R5 / R6）。
// 三条都有同一个后果：标注写错或写不出，而抽行不报错。
{
  // A15 kind 层是数组，不是单值。重截三次，三个号都要在。
  const re = buildSeqMap([
    { actionName: '点头', actionType: 'nod', kind: '首帧', seq: 1, characterId: 'A' },
    { actionName: '点头', actionType: 'nod', kind: '首帧', seq: 2, characterId: 'A' },
    { actionName: '点头', actionType: 'nod', kind: '首帧', seq: 3, characterId: 'A' },
  ]);
  ok(JSON.stringify(re.A.nod['首帧']) === '[1,2,3]', 'A15 重截三次登记表留三个序号',
    JSON.stringify(re.A.nod['首帧']));
  const marks = marksFor(scopedFor(re, 'A'), 'nod', '点头');
  ok(marks === '▲001▲002▲003 ● ■', 'A16 标注写出全部序号，另两 kind 裸符号', marks);
  const reScript = '人物：英雄[A] 点头[nod]（强度0.8） ' + marks;
  ok([1, 2, 3].every((s) => extractFrameLine(reScript, { actionType: 'nod', actionKey: '点头', kind: '首帧', seq: s }) !== ''),
    'A17 三个序号各自都能抽到本行');

  // A18 角色位大小写归一。实测修复前 A 与 a 落进两个桶，按 A 查不到 a 的截图。
  const cs = buildSeqMap([
    { actionName: '点头', actionType: 'nod', kind: '首帧', seq: 1, characterId: 'A' },
    { actionName: '点头', actionType: 'nod', kind: '首帧', seq: 2, characterId: 'a' },
  ]);
  ok(Object.keys(cs).filter((k) => k === 'A' || k === 'a').length === 1,
    'A18 角色位大小写归一（A 与 a 同一个桶）', Object.keys(cs).join(','));

  // A19 同名不同型不互相覆盖。查表键序 type 在前，与抽行的 byType 优先一致。
  const variant = buildSeqMap([
    { actionName: '挥手', actionType: 'wave', kind: '首帧', seq: 1, characterId: 'A' },
    { actionName: '挥手', actionType: 'salute', kind: '首帧', seq: 2, characterId: 'A' },
  ]);
  const vs = scopedFor(variant, 'A');
  ok(marksFor(vs, 'wave', '挥手') === '▲001 ● ■' && marksFor(vs, 'salute', '挥手') === '▲002 ● ■',
    'A19 同名不同型各取各的号（type 优先，不合并）',
    marksFor(vs, 'wave', '挥手') + ' / ' + marksFor(vs, 'salute', '挥手'));
}

// ──────────────────────────────────────────────────────────
// B 段：服务端契约（真打 /api/shot-save）
// ──────────────────────────────────────────────────────────
console.log('\n[B] 服务端契约（自拉 server:' + PORT + '）');
const child = spawn(process.execPath, ['server.mjs'], {
  cwd: ROOT,
  env: { ...process.env, DEPLOY_RUN_PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', (d) => { log += d; });
child.stderr.on('data', (d) => { log += d; });

const created = [];
async function post(urlPath, body) {
  const r = await fetch(BASE + urlPath, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let json = null;
  try { json = await r.json(); } catch { /* 非 JSON 响应留 null */ }
  return { status: r.status, json };
}
async function waitUp(n = 60) {
  for (let i = 0; i < n; i++) {
    try {
      const r = await fetch(BASE + '/api/shot-index');
      if (r.status === 200) return true;
    } catch { /* 还没起来 */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

let up = false;
try {
  up = await waitUp();
  ok(up, 'B1 server 在 ' + PORT + ' 就绪', log.slice(-160));
  if (up) {
    const meta = {
      kind: '首帧', actionName: '点头', actionType: 'nod', nodeId: '', characterId: 'A',
      duration: 1.8, sourcePage: 'P298', labelOriginal: ' 点头 ',
      coverage: { camLane: '自由', charLane: '人物A' },
    };
    const r1 = await post('/api/shot-save', { png: TINY_PNG, metadata: meta, macro });
    const b1 = r1.json || {};
    if (b1.stem) created.push(b1.stem);
    ok(r1.status === 200 && b1.ok === true && !!b1.stem, 'B2 落盘成功', `status=${r1.status} err=${b1.error || ''}`);
    ok(b1.autoReverse === 'ok', 'B3 autoReverse 记 ok', `autoReverse=${b1.autoReverse}`);

    const txtPath = join(SHOT_DIR, String(b1.stem) + '.txt');
    const txt = existsSync(txtPath) ? await readFile(txtPath, 'utf8') : '';
    ok(txt.length > 0, 'B4 自由文本槽非空', JSON.stringify(txt).slice(0, 60));
    ok(txt.indexOf(SYMBOLS['首帧'] + String(b1.seq).padStart(3, '0')) >= 0,
      'B5 帧行序号等于本次分配序号（与文件名同源）', `seq=${b1.seq} txt=${JSON.stringify(txt).slice(0, 60)}`);
    ok(txt.indexOf('人物：') === 0, 'B6 帧行是人物行');
    ok(txt.indexOf('英雄[A]') >= 0, 'B7 帧行取的是本次角色的人物行');

    const pngBuf = await readFile(join(SHOT_DIR, String(b1.stem) + '.png'));
    const itxt = extractITXt(pngBuf);
    const title = itxt.find((t) => t.keyword === 'Title');
    const desc = itxt.find((t) => t.keyword === 'Description');
    ok(!!title && title.text === b1.stem, 'B8 iTXt Title 等于词干', title ? title.text : '(缺)');
    ok(!!desc && desc.text === txt, 'B9 iTXt Description 与 .txt 逐字节相同');

    const sideRaw = JSON.parse(await readFile(join(SHOT_DIR, String(b1.stem) + '.json'), 'utf8'));
    const keys = Object.keys(sideRaw);
    // 加字段必须同步本条：条数变了说明契约 14 §4.3 的字段表变了。
    ok(keys.length === 13, 'B10 sidecar 字段数 13（14 §4.3）', `n=${keys.length} keys=${keys.join(',')}`);
    ok(keys.every((k) => sideRaw[k] !== undefined), 'B11 sidecar 无未赋值字段');
    ok(sideRaw.actionType === 'nod', 'B12 sidecar.actionType 落盘', String(sideRaw.actionType));
    ok(sideRaw.labelOriginal === ' 点头 ', 'B13 sidecar.labelOriginal 保留原值（未被清洗）', JSON.stringify(sideRaw.labelOriginal));
    ok(sideRaw.actionName === '点头', 'B14 动作键是清洗后的 label', String(sideRaw.actionName));
    ok(/^[^_]+_首帧_\d{3}$/.test(String(b1.stem)), 'B15 文件名词干三段式 <动作键>_<kind>_<序号>', String(b1.stem));

    // 同 kind 再落一次：序号必须递增（allocateSeq 是唯一分配者）
    const r2 = await post('/api/shot-save', { png: TINY_PNG, metadata: meta, macro });
    const b2 = r2.json || {};
    if (b2.stem) created.push(b2.stem);
    ok(r2.status === 200 && b2.seq === b1.seq + 1, 'B16 同 kind 二次落盘序号递增', `seq1=${b1.seq} seq2=${b2.seq}`);
    const txt2 = existsSync(join(SHOT_DIR, String(b2.stem) + '.txt'))
      ? await readFile(join(SHOT_DIR, String(b2.stem) + '.txt'), 'utf8') : '';
    ok(txt2.indexOf(SYMBOLS['首帧'] + String(b2.seq).padStart(3, '0')) >= 0,
      'B17 第二次的帧行用的是第二次的序号', JSON.stringify(txt2).slice(0, 60));

    // 无宏：空文件只剩一种含义
    const r3 = await post('/api/shot-save', { png: TINY_PNG, metadata: { ...meta, kind: '尾帧' }, text: '' });
    const b3 = r3.json || {};
    if (b3.stem) created.push(b3.stem);
    const size3 = existsSync(join(SHOT_DIR, String(b3.stem) + '.txt'))
      ? (await readFile(join(SHOT_DIR, String(b3.stem) + '.txt'))).length : -1;
    ok(b3.autoReverse === 'no-macro' && size3 === 0, 'B18 无宏 → no-macro 且 .txt 0 字节', `ar=${b3.autoReverse} size=${size3}`);

    // 显式文本：人工覆盖通道
    const manual = '人工写的提示词';
    const r4 = await post('/api/shot-save', { png: TINY_PNG, metadata: { ...meta, kind: '中段' }, text: manual });
    const b4 = r4.json || {};
    if (b4.stem) created.push(b4.stem);
    const txt4 = existsSync(join(SHOT_DIR, String(b4.stem) + '.txt'))
      ? await readFile(join(SHOT_DIR, String(b4.stem) + '.txt'), 'utf8') : '';
    ok(b4.autoReverse === 'manual' && txt4 === manual, 'B19 显式 text → manual 且原样落盘', `ar=${b4.autoReverse} txt=${JSON.stringify(txt4)}`);

    // 索引能读到并带 textFile（索引条目不重复存词干，词干由 file 去掉 .png 得到）
    const idx = await (await fetch(BASE + '/api/shot-index')).json();
    const hit = (Array.isArray(idx) ? idx : []).filter((e) => created.includes(String(e.file).replace(/\.png$/, '')));
    ok(hit.length === created.length && hit.every((e) => /\.txt$/.test(String(e.textFile))),
      'B20 索引读出每条并给出 textFile', `hit=${hit.length}/${created.length}`);

    // ── C 段：精确通道（第30轮 N-32）。B 段用 story_to_macro 的宏，不含 nid，
    //    走的是名字通道。C 段用生产序列化器 macroToLanguage 造含 nid 的宏，
    //    验 nodeId 定位、同角色同名动作分离、重截后两张都可读。
    console.log('\n[C] 精确通道与重截（nodeId 定位）');
    const { macro_to_storyboard } = await import('../js/converters/local/macro_to_storyboard.js?v=202612292140');
    const macroObj = {
      characters: [
        { id: 'A', skin: 'hero', position: [0, 0, 0], actions: [
          { time: 1.0, type: 'nod', nodeId: 'n_c1a', intensity: 0.8, duration: 0.6 },
          { time: 5.0, type: 'nod', nodeId: 'n_c1b', intensity: 0.3, duration: 0.6 },
        ] },
        { id: 'B', skin: 'rival', position: [1, 0, 0], actions: [
          { time: 3.0, type: 'nod', nodeId: 'n_c1c', intensity: 0.5 },
        ] },
      ],
      camera: [],
      scene: { type: 'plain' },
    };
    const nidMacro = macroToLanguage(macroObj);
    ok(/nid=n_c1a/.test(String(nidMacro)) && /nid=n_c1b/.test(String(nidMacro)),
      'C1 生产序列化器写出 nid', String(nidMacro).split('\n').filter((l) => /nid=/.test(l)).join(' / ').slice(0, 80));

    const sbC = await macro_to_storyboard(String(nidMacro));
    const scC = storyboard_to_script(sbC.output, { factsText: String(nidMacro), seqMap: buildSeqMap([]) });
    const cNids = Object.keys(scC.rows || {});
    ok(cNids.length === 3, 'C2 三个动作各带回 nodeId（修复前分镜只解析出 1 个镜头）', cNids.join(','));
    ok(/\\|/.test(String(sbC.output)) && (String(sbC.output).match(/→/g) || []).length > 0,
      'C3 分镜的轨迹段在描述之后（parseShotLine 的格式要求）',
      String(sbC.output).split('\n').find((l) => /→/.test(l)) || '');

    const metaC = {
      kind: '首帧', actionName: '点头', actionType: 'nod', nodeId: 'n_c1a',
      characterId: 'A', duration: 0.6, sourcePage: 'P298-C', labelOriginal: '点头',
      coverage: { camLane: '自由', charLane: '人物A' },
    };
    const rC1 = await post('/api/shot-save', { png: TINY_PNG, metadata: metaC, macro: String(nidMacro) });
    const bC1 = rC1.json || {};
    if (bC1.stem) created.push(bC1.stem);
    ok(bC1.autoReverse === REVERSE_STATUS.OK, 'C4 带 nodeId 落盘 autoReverse=ok', String(bC1.autoReverse));
    const readTxt = async (stem) => {
      const p = join(SHOT_DIR, String(stem) + '.txt');
      return existsSync(p) ? await readFile(p, 'utf8') : '';
    };
    const txtC1 = await readTxt(bC1.stem);
    ok(/强度0.8/.test(txtC1),
      'C5 帧行取的是 nodeId 对应的那行（强度0.8，不是同名的强度0.3）', JSON.stringify(txtC1).slice(0, 80));

    // 同一个 node 再截一张。重截不得让先前那张失效。
    const rC2 = await post('/api/shot-save', { png: TINY_PNG, metadata: metaC, macro: String(nidMacro) });
    const bC2 = rC2.json || {};
    if (bC2.stem) created.push(bC2.stem);
    ok(bC2.seq === bC1.seq + 1 && bC2.autoReverse === REVERSE_STATUS.OK,
      'C6 同一 node 重截：序号递增且仍 ok', `seq ${bC1.seq}→${bC2.seq} ar=${bC2.autoReverse}`);
    const txtC1Again = await readTxt(bC1.stem);
    ok(txtC1Again === txtC1 && txtC1Again.length > 0,
      'C7 重截后先前那张的 .txt 不变且仍非空（R4）', `len=${txtC1Again.length}`);
    const txtC2 = await readTxt(bC2.stem);
    ok(txtC2.length > 0 && /强度0.8/.test(txtC2),
      'C8 重截的新那张也抽到同一行（两张都可读）', JSON.stringify(txtC2).slice(0, 80));
    ok(txtC2.indexOf(SYMBOLS['首帧'] + String(bC1.seq).padStart(3, '0')) >= 0
      && txtC2.indexOf(SYMBOLS['首帧'] + String(bC2.seq).padStart(3, '0')) >= 0,
      'C9 帧行写出该帧位全部序号（001 与 002 都在）', JSON.stringify(txtC2).slice(0, 80));

    // 同一 node 的第二张也要过镜像校验。
    const pngC2 = await readFile(join(SHOT_DIR, String(bC2.stem) + '.png'));
    const descC2 = extractITXt(pngC2).find((t) => t.keyword === 'Description');
    ok(!!descC2 && descC2.text === txtC2, 'C10 iTXt Description 与 .txt 逐字节相同（重截那张）');

    // nodeId 不在宏里：报 node-gone，不笼统记 no-line。
    const rC3 = await post('/api/shot-save', {
      png: TINY_PNG, metadata: { ...metaC, nodeId: 'n_notexist' }, macro: String(nidMacro),
    });
    const bC3 = rC3.json || {};
    if (bC3.stem) created.push(bC3.stem);
    ok(bC3.autoReverse === REVERSE_STATUS.NODE_GONE,
      'C11 nodeId 不在宏里 → node-gone（与 no-line 分开）', String(bC3.autoReverse));
    ok((await readTxt(bC3.stem)) === '', 'C12 node-gone 时 .txt 为空（不留错行）');
  }
} finally {
  // 清场：本次产生的三件套逐个删除，不留测试垃圾在受控目录。
  let removed = 0;
  for (const stem of created) {
    for (const ext of ['.png', '.json', '.txt']) {
      const f = join(SHOT_DIR, stem + ext);
      if (existsSync(f)) { await unlink(f); removed++; }
    }
  }
  child.kill();
  console.log(`\n  清场：删除 ${removed} 个文件（${created.length} 组三件套）`);
}

console.log(`\n===== P298：${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail ? 1 : 0);
