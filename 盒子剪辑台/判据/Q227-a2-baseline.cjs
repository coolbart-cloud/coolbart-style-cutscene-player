/**
 * Q227-a2-baseline.cjs — A2 行为基线（第227轮 · 切分 storyboardToMacro 的安全网）
 *
 * 用途：把 `storyboardToMacro`（translation-agent.js:1437-2116，约 680 行）拆成节点前，
 *   先用**固定输入集**跑现实现，把产物 md5 存档。之后每外提一块就跑一次比对，
 *   产物必须**逐字节一致**才继续 —— 这是「不许表面修正」的硬验收。
 *
 * 用法：
 *   node Q227-a2-baseline.cjs            # 与已存基线比对（默认）
 *   node Q227-a2-baseline.cjs --save     # 存档为基线（**仅在切分前跑一次**）
 *   node Q227-a2-baseline.cjs --save --note "第227轮切分前基线"
 *
 * 输入集设计（覆盖 4 种分镜行格式 + 结构化 + 字幕 + 交战 + 入场 + 边界）：
 *   fmt=4 四段 / fmt=3 三段 / fmt=2 二段 / fmt=1 旧格式 / 结构化五区块 /
 *   字幕行 / 交战动作 / 角色入场 / 单镜头 / 空输入 / 非分镜文本
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { storyboardToMacroText } = require('../lib/cli-core.mjs');

const BASE = path.join(__dirname, '基准/BASELINE-a2.json');

const CASES = [
  ['fmt4-四段', [
    '镜头1 (0-2.6s)：远景·俯视 | 俯视 | 距离12 | 英雄走进场景，向守卫挥手 → 降镜',
    '镜头2 (2.6-6.2s)：中景·平视 | 平视 | 距离8 | 守卫站起来鞠躬回应 → 固定机位',
  ].join('\n')],
  ['fmt3-三段', [
    '镜头1 (0-2.6s)：远景·俯视 | 俯视 | 英雄走进场景，向守卫挥手 → 降镜',
    '镜头2 (2.6-6.2s)：中景·平视 | 平视 | 守卫站起来鞠躬回应 → 固定机位',
  ].join('\n')],
  ['fmt2-二段', [
    '镜头1 (0-2.6s)：远景·俯视 | 英雄走进场景，向守卫挥手 → 降镜',
    '镜头2 (2.6-6.2s)：中景·平视 | 守卫站起来鞠躬回应',
  ].join('\n')],
  ['fmt2-逗号分隔', [
    '镜头1 (0-2.6s)：远景·俯视，英雄走进场景，向守卫挥手',
    '镜头2 (2.6-6.2s)：中景·平视，守卫站起来鞠躬回应',
  ].join('\n')],
  ['fmt1-旧格式', [
    '镜头1 (0-2s)：远景，英雄走进场景',
    '镜头2 (2-5s)：中景，守卫鞠躬',
  ].join('\n')],
  ['结构化五区块', [
    '[场景]', 'type=plains', 'time=dusk', 'fog=0.08',
    '[人物A]', 'skin=hero', 'pos=-4,15,0',
    '0.5: wave dur=2.5',
    // ★ path 规范格式 = **点间 `;`、坐标间 `,`**（macro-system.js:669）。首版基线写成
    //   `path=0,15,0`（单点）与 `path=-4,15,0,0,15,0`（漏写 `;`）都被 lintMacro 正确拒绝。
    '3.1: walk path=-4,15,0;0,15,0 dur=2',
    '[人物B]', 'skin=guard', 'pos=4,15,0',
    '5.0: bow dur=2',
    '[镜头]',
    '0.5: cut shot=extreme_wide',
    '3.1: cut shot=wide',
    '3.1: move trajectory=拉镜 dur=2',
    '[字幕]', '3: 英雄 "你好！" dur=2',
  ].join('\n')],
  ['带字幕行', [
    '镜头1 (0-2.6s)：远景·俯视 | 英雄走进场景 → 降镜',
    '镜头2 (2.6-6.2s)：中景·平视 | 守卫鞠躬 → 固定机位',
    '字幕："你好啊"，"欢迎来到这里"',
  ].join('\n')],
  ['交战动作', [
    '镜头1 (0-2s)：中景·平视 | 英雄攻击守卫 → 快速跟拍',
    '镜头2 (2-4s)：近景·仰视 | 守卫闪避并反击 → 微摇',
    '镜头3 (4-6s)：中景·平视 | 英雄倒地 → 固定机位',
  ].join('\n')],
  ['角色入场', [
    '镜头1 (0-3s)：远景·俯视 | 英雄走入画面 → 缓慢推进',
    '镜头2 (3-6s)：中景·平视 | 守卫从左侧进入 → 横移',
    '镜头3 (6-9s)：近景·平视 | 两人对视 → 固定机位',
  ].join('\n')],
  ['单镜头', '镜头1 (0-2.6s)：远景·俯视 | 英雄挥手 → 固定机位'],
  ['多角色互动', [
    '镜头1 (0-2s)：中景·平视 | 两人互相点头致意 → 固定机位',
    '镜头2 (2-4s)：近景·平视 | 英雄转身指向远方 → 固定机位',
  ].join('\n')],
  ['环绕轨迹', [
    '镜头1 (0-4s)：中景·平视 | 英雄站在中央，环绕轨迹：圆形 radius=8 height=2 360° → 环绕',
  ].join('\n')],
  ['空输入', ''],
  ['非分镜文本', '这不是分镜，只是一段普通的文字描述，没有任何镜头标记。'],
  // ── 第230轮追加（覆盖此前缺的两个交战分支）──
  // 为什么必须加：第230轮变异「对峙也置 shotHasFight」时，单测 C4 变红而基线**全绿**
  //   ⇒ 证明原 14 用例只覆盖「攻击」分支，未覆盖「对峙」（hasFight 置位、shotHasFight 不置位
  //     这一对**语义相反**的标志）与「连续攻击」子分支。补上后才算覆盖完整。
  ['对峙僵持', [
    // ★ 必须带一个**社交意图**（点头）：这样「shotHasFight 是否被误置」才会反映到产物上。
    //   首版写成「两人对峙，气氛紧张 → 缓慢推进」，因描述里无社交动作可被抑制，
    //   变异「对峙也置 shotHasFight」时产物逐字节不变 ⇒ 用例不可判别（等于白加）。
    '镜头1 (0-3s)：中景·平视 | 两人对峙，英雄点头示弱 → 缓慢推进',
    '镜头2 (3-6s)：近景·平视 | 英雄缓缓抬起手 → 固定机位',
  ].join('\n')],
  ['连续攻击', [
    '镜头1 (0-4s)：中景·平视 | 英雄连续攻击守卫 → 快速跟拍',
  ].join('\n')],
  // 为什么必须加：第230轮变异「入场忽略传入 walked」时单测 E6 变红、基线**全绿**
  //   ⇒ 原「角色入场」用例是两个**不同角色**各入场一次，A_walked 置位与否不影响产物。
  //   必须让**同一角色**在第二个镜头再次「走入」，才能判别「防重复入场」是否真的生效。
  ['同角色二次入场', [
    '镜头1 (0-3s)：远景·俯视 | 英雄走入画面 → 缓慢推进',
    '镜头2 (3-6s)：中景·平视 | 英雄再次走入画面 → 固定机位',
  ].join('\n')],
];

const md5 = (s) => crypto.createHash('md5').update(s, 'utf8').digest('hex');

function runAll() {
  return CASES.map(([name, input]) => {
    let ok = false, out = '', err = '';
    try {
      const r = storyboardToMacroText(input);
      ok = r.code === 0;
      out = ok ? r.stdout : '';
      err = ok ? '' : (r.stderr || '');
    } catch (e) {
      err = 'THROW: ' + e.message;
    }
    return { name, ok, len: out.length, md5: md5(out), errLen: err.length };
  });
}

const SAVE = process.argv.includes('--save');
const ADD = process.argv.includes('--add');
const NOTE = process.argv.includes('--note') ? process.argv[process.argv.indexOf('--note') + 1] : '';

if (SAVE) {
  const data = {
    note: NOTE || 'A2 切分前行为基线',
    savedAt: new Date().toISOString(),
    caseCount: CASES.length,
    cases: runAll(),
  };
  fs.writeFileSync(BASE, JSON.stringify(data, null, 1) + '\n');
  console.log(`[baseline] 已存档 ${CASES.length} 个用例 → ${path.basename(BASE)}`);
  for (const c of data.cases) console.log(`  ${c.ok ? 'ok ' : 'REJ'} ${c.name.padEnd(14)} len=${String(c.len).padStart(4)} md5=${c.md5.slice(0, 12)}`);
  process.exit(0);
}

// ── 追加模式：只允许「在末尾追加新用例」──
// ★ 为什么不直接 --save：--save 会用当前代码重算**全部**期望值，等于把任何漂移一起接受（掩盖回归）。
//   --add 强制「既有用例逐字节一致」才写盘，新增用例单独存档。第230轮补「对峙/连击」覆盖时引入。
if (ADD) {
  if (!fs.existsSync(BASE)) { console.error('[baseline] 基线不存在，请先 --save'); process.exit(2); }
  const base = JSON.parse(fs.readFileSync(BASE, 'utf8'));
  const now = runAll();
  if (now.length <= base.cases.length) {
    console.error(`[baseline] --add 需要在 CASES 末尾新增用例（当前基线 ${base.cases.length}，现在 ${now.length}）`);
    process.exit(2);
  }
  let drift = 0;
  for (let i = 0; i < base.cases.length; i++) {
    const b = base.cases[i], c = now[i];
    if (c.name !== b.name || c.md5 !== b.md5 || c.ok !== b.ok) {
      drift++;
      console.error(`  ✗ 既有用例已漂移，拒绝追加：${b.name} → ${c.name} md5 ${b.md5.slice(0, 12)}→${c.md5.slice(0, 12)}`);
    }
  }
  if (drift > 0) {
    console.error(`[baseline] ${drift} 个既有用例发生变化 ⇒ 先查清原因，不能用 --add 掩盖`);
    process.exit(1);
  }
  const added = now.slice(base.cases.length);
  fs.writeFileSync(BASE, JSON.stringify({
    note: base.note, savedAt: new Date().toISOString(),
    caseCount: now.length, cases: now,
  }, null, 1) + '\n');
  console.log(`[baseline] 既有 ${base.cases.length} 个用例逐字节一致 ✓ ｜ 新增 ${added.length} 个：`
    + added.map(c => `${c.name}(len=${c.len})`).join(' '));
  process.exit(0);
}

// ── 比对模式 ──
if (!fs.existsSync(BASE)) {
  console.error('[baseline] 基线文件不存在，请先跑 --save');
  process.exit(2);
}
const base = JSON.parse(fs.readFileSync(BASE, 'utf8'));
const now = runAll();
let diff = 0;
if (base.cases.length !== now.length) {
  console.error(`[baseline] 用例数不一致：基线 ${base.cases.length} vs 现在 ${now.length}`);
  process.exit(1);
}
now.forEach((c, i) => {
  const b = base.cases[i];
  if (c.name !== b.name) { console.error(`[baseline] 用例名不一致 @${i}`); diff++; return; }
  if (c.md5 !== b.md5 || c.ok !== b.ok) {
    diff++;
    console.log(`  ✗ ${c.name}：基线 ok=${b.ok} len=${b.len} md5=${b.md5.slice(0, 12)}`
      + ` → 现在 ok=${c.ok} len=${c.len} md5=${c.md5.slice(0, 12)}`);
  } else {
    console.log(`  ✓ ${c.name}（len=${c.len} md5=${c.md5.slice(0, 12)}）`);
  }
});
console.log(diff === 0
  ? `\n[baseline] 全部 ${now.length} 个用例**逐字节一致** ✓`
  : `\n[baseline] ${diff} 个用例产物发生变化 ⇒ 需逐个人工确认是预期改进还是回归`);
// ★ 供 F01-regress.sh 的守卫段解析（统一格式：通过 N / 失败 N）
console.log(`通过 ${now.length - diff} / 失败 ${diff}`);
process.exit(diff === 0 ? 0 : 1);
