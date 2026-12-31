/**
 * P-87-contract-slots.mjs — 第87轮 E5 · 分镜契约槽位清单与解析器槽位读写对齐
 * ============================================================================
 * 守什么（W87-1 / W87-2）：
 *   A1 契约文档 §4.4 槽位清单落盘，槽位来源键可追溯到现有字段，无新增宏键。
 *   A2 parseShotLine 读回主体清单（subject/subjects/group）与站位目标（target）深参。
 *   A3 1→2 写入对称：IR extras.subjects/group 在自由文本产物中随行写出。
 *   A4 2→3 回推一致：宏区块经 blockDataToStoryboardIR 保留多主体清单、站位、目标、对白归属。
 *   B1 负向控制：W86-2 无落点属性不进宏 Node 白名单/拒绝表。
 *   B2 零回归：IR 无 extras.group/subjects 时，自由文本产物不补写 subjects=/group=。
 *   B3 槽位键复用现有宏拼写：source 键在 macro-system.js 解析/序列化真源中存在。
 *
 * 不做产物逐字节相等断言；不扩宏白名单、不新增宏枚举。
 * 用法：node 判据/P-87-contract-slots.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseBlocks, blockDataToStoryboardIR } from '../js/converters/reverse-parse.js?v=202612292140';
import { parseShotLine } from '../js/translation-agent.js?v=202612292140';
import { irToStoryboardText } from '../js/converters/storyboard-ir.js?v=202612292140';
import { CAM_NODE_FIELD_WHITELIST, REJECTED_KEYS } from '../js/cam-param-guard.js?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const rt = { parseBlocks, blockDataToStoryboardIR };
const ta = { parseShotLine };
const sb = { irToStoryboardText };
const guard = { CAM_NODE_FIELD_WHITELIST, REJECTED_KEYS };

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; fails.push(name); console.log(`  ✗ ${name}${extra ? ' | ' + extra : ''}`); }
}

// ── A1 契约文档槽位清单落盘 ──────────────────────────────────────────────
console.log('\n── A1 契约槽位清单落盘 ─────────────────────────────');
const docPath = path.join(ROOT, '..', 'CLI手册', '13-分镜格式契约.md');
const doc = fs.readFileSync(docPath, 'utf8');
ok(doc.includes('4.4 分镜契约槽位清单'), 'A1a 契约文档含 §4.4 槽位清单章节');
// 槽位来源键：主体清单 subject/subjects/group；站位 position/target；对白归属 speaker/text
const SLOT_KEYS = ['subject', 'subjects', 'group', 'position', 'target', 'speaker', 'text'];
for (const k of SLOT_KEYS) {
  ok(doc.includes(k), `A1b 槽位来源键「${k}」在契约清单中可追溯`);
}
// W86-2 无落点属性的分层处置必须写进清单
for (const k of ['emotion', 'lighting', 'costume', 'prop-state']) {
  ok(doc.includes(k), `A1c 无落点属性「${k}」分层处置已登记`);
}

// ── A2 解析器读回槽位深参 ──────────────────────────────────────────────
console.log('\n── A2 parseShotLine 槽位读回 ─────────────────────');
const line = '镜头1 (0-3s)：中景·平视 | 两人对峙 → 固定机位 〔nid=n001〕（subject=A subjects=A,B group=A,B target=B over=B anchor=head）';
const parsed = ta.parseShotLine(line);
const dk = parsed.deepKeys || {};
ok(dk.subject === 'A', 'A2a 单主体 subject 读回', JSON.stringify(dk));
ok(dk.subjects === 'A,B', 'A2b 多主体清单 subjects 读回', JSON.stringify(dk));
ok(dk.group === 'A,B', 'A2c 汇流组 group 读回', JSON.stringify(dk));
ok(dk.target === 'B', 'A2d 跟随/动作目标 target 读回', JSON.stringify(dk));

// ── A3 1→2 写入对称 ─────────────────────────────────────────────────────
console.log('\n── A3 写入对称（IR → 自由文本）─────────────────────');
const irWithSlots = {
  scene: { type: 'plains' },
  characters: [{ skin: 'hero', pos: [-4, 15, 0] }],
  beats: [{ at: 0, emotion: '期待' }],
  shots: [{ at: 0, cameraType: 'cut', shotType: 'MEDIUM', subject: 'A', extras: { subjects: 'A,B', group: 'A,B' }, dur: 3 }],
  subtitles: [],
};
const freeform = sb.irToStoryboardText(irWithSlots).output;
ok(freeform.includes('subjects=A,B'), 'A3a 多主体清单 subjects 随行写出', freeform.slice(0, 120));
ok(freeform.includes('group=A,B'), 'A3b 汇流组 group 随行写出', freeform.slice(0, 120));

// ── A4 2→3 回推一致 ──────────────────────────────────────────────────────
console.log('\n── A4 回推一致（宏区块 → 分镜 IR）─────────────────────');
const macroBlocks = [
  '[场景]', 'type=forest',
  '[人物A]', 'skin=hero pos=-4,15,0', '0.5: nod target=B dur=1',
  '[人物B]', 'skin=guard pos=4,15,0',
  '[镜头]', '0: follow target=A dur=2', '1: converge group=A,B subjects=A,B radius=10 dur=2',
  '[字幕]', '3: A "你好" dur=2',
].join('\n');
const pr = rt.parseBlocks(macroBlocks);
ok(pr.ok === true, 'A4a 宏区块 parseBlocks 解析通过', pr.error || '');
const ir = rt.blockDataToStoryboardIR(pr.blockData);
const chA = ir.characters[0] || {};
ok(Array.isArray(chA.pos) && chA.pos.length === 3, 'A4b 角色站位 pos 三元组保留', JSON.stringify(chA.pos));
const act = (ir.actions || [])[0] || {};
ok(act.target === 'B', 'A4c 动作目标 target 保留', JSON.stringify(act));
const cam0 = ir.shots.find(s => s.cameraType === 'follow') || {};
const cam1 = ir.shots.find(s => s.cameraType === 'converge') || {};
ok((cam0.extras && cam0.extras.subject) || cam0.subject === 'A' || cam0.extras?.subject, 'A4d 跟随目标回落到主体槽', JSON.stringify(cam0));
ok(cam1.extras?.group === 'A,B' && cam1.extras?.subjects === 'A,B', 'A4e 汇流多主体清单 group/subjects 透传 extras', JSON.stringify(cam1.extras));
const sub = (ir.subtitles || [])[0] || {};
ok(sub.speaker === 'A' && sub.text === '你好', 'A4f 对白归属 speaker/text 保留', JSON.stringify(sub));

// ── B1 负向：无落点属性不进宏白名单 ───────────────────────────────────────
console.log('\n── B1 无落点属性不进白名单 ─────────────────────────────');
const union = new Set([...guard.CAM_NODE_FIELD_WHITELIST, ...Object.keys(guard.REJECTED_KEYS)]);
const NO_LAND_KEYS = ['speaker', 'text', 'emotion', 'lighting', 'costume', 'propState'];
for (const k of NO_LAND_KEYS) {
  ok(!union.has(k), `B1a 「${k}」不在宏 Node 白名单/拒绝表`);
}
// 解析器不为无落点属性建 Node 键：只扫镜头/动作/角色三类 Node 对象，
// 字幕段的 speaker/text 是故事层对白归属槽位（设计内），不在 Node 键扫描范围。
const bd = pr.blockData || {};
const nodeNodes = [
  ...(bd.camera || []),
  ...((bd.characters || []).flatMap(c => [c, ...(c.actions || [])])),
];
const nodeFlat = JSON.stringify(nodeNodes);
for (const k of NO_LAND_KEYS) {
  ok(!nodeFlat.includes(`"${k}"`), `B1b 镜头/动作/角色 Node 对象不含键「${k}」`);
}

// ── B2 零回归：无 extras 多主体时不补写 ──────────────────────────────────
console.log('\n── B2 零回归（无槽位不补写）─────────────────────────────');
const irPlain = {
  scene: { type: 'plains' },
  characters: [{ skin: 'hero', pos: [-4, 15, 0] }],
  beats: [{ at: 0, emotion: '期待' }],
  shots: [{ at: 0, cameraType: 'cut', shotType: 'MEDIUM', subject: 'A', dur: 3 }],
  subtitles: [],
};
const plain = sb.irToStoryboardText(irPlain).output;
ok(!plain.includes('subjects='), 'B2a 无多主体清单时不写 subjects=', plain.slice(0, 120));
ok(!plain.includes('group='), 'B2b 无汇流组时不写 group=', plain.slice(0, 120));

// ── B3 槽位键复用现有宏拼写 ─────────────────────────────────────────────
console.log('\n── B3 槽位键复用现有字段（无新造宏键）─────────────────────');
const macroSys = fs.readFileSync(path.join(ROOT, 'js', 'macro-system.js'), 'utf8');
for (const spell of ['subject=', 'subjects=', 'group=', 'target=', 'pos=']) {
  ok(macroSys.includes(spell), `B3a 现有宏拼写「${spell}」存在于 macro-system.js`);
}

// ── 汇总 ────────────────────────────────────────────────────────────────
console.log(`\n${'═'.repeat(50)}`);
console.log(`P-87-contract-slots：通过 ${pass} / 失败 ${fail}`);
if (fail > 0) console.log(`失败项：${fails.join(' | ')}`);
process.exit(fail ? 1 : 0);
