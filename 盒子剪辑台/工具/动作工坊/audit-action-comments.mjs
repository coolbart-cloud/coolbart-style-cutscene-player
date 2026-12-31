#!/usr/bin/env node
/**
 * audit-action-comments.mjs — 动作源码里中文左右注释的**逐行定位辅助**
 *
 * ★ 第 14 轮起，签核权威已换成 `判据/P-action-side.mjs`，本脚本降级为辅助工具。
 *   原因：本脚本的核心规则是「注释之后 1~6 行内，找第一条 `ctx.(left|right)\w+Pivot` 赋值，
 *   比侧别」。这条规则有两个结构性盲区，实测漏掉 8 条真错：
 *     ① 注释与赋值相隔 > 6 行 —— 整条跳过（`draw_sword.js` 头注，赋值在 40 行后）
 *     ② 注释旁不是 `ctx.*Pivot` 形式 —— 整条跳过（`pump_fist.js` 的 `BASE = { rightArm: ... }`、
 *        `pointing.js` 的 `KEYFRAMES` 里的 `leftShoulder:`）
 *   盲区不是「注释太难判」，是「就近配对」这个取数方式本身不对。`P-action-side` 改用
 *   运行期幅度（喂 21 个进度点到真实骨架，量左右臂/腿 |rotation| 峰值），与代码排版无关。
 *
 * 本脚本还留着的原因：它给出**行号级定位**（`file:line` + 紧随的赋值行），
 * 人工改注释时用来找位置比看判据汇总快。但**不得用它判定「注释都对」**——
 * 它报 0 红不等于 0 错（第 13 轮就是在这个前提下把 13 条错判成「97 条待人工」）。
 *
 * 判据（仅供本脚本内部使用）：注释写的那一侧，必须等于紧随其后那条赋值的关节那一侧。
 *   翻正后 `leftArm` 驱动人物左手，字段名与物理手对齐，所以就近配对在本脚本的适用范围内仍成立。
 *
 * 为什么不能整批对调。第 13 轮实测发现两个文件规范相反：
 *   kicking.js  「左臂前摆」→ ctx.leftArmPivot   一致
 *   pump_fist.js「右拳振臂」→ BASE.leftArm        不一致（注释从一开始就错）
 *   统一改会改坏 kicking。
 *
 * 用法：
 *   node 工具/动作工坊/audit-action-comments.mjs          # 只报告
 *   node 工具/动作工坊/audit-action-comments.mjs --json   # 机器可读
 */

import fs from 'node:fs';
import path from 'node:path';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..', '..');
const ACT = path.join(ROOT, 'js', 'actions');

// 中文肢体词 → 族。只比「臂族 / 腿族」，不细分到具体关节：
//   "手"既可能指 Arm 也可能指 Wrist，细分会造成假红（kneel_cough 的「右手捂嘴」即此例）。
const WORD_FAMILY = {
  '臂': 'arm', '手': 'arm', '拳': 'arm', '腕': 'arm',
  '肩': 'arm', '肘': 'arm', '前臂': 'arm', '掌': 'arm', '指': 'arm',
  '腿': 'leg', '脚': 'leg', '踝': 'leg', '膝': 'leg', '小腿': 'leg', '大腿': 'leg',
};
const JOINT_FAMILY = {
  Arm: 'arm', Wrist: 'arm', Forearm: 'arm', Shoulder: 'arm',
  Leg: 'leg', Shin: 'leg', Ankle: 'leg',
};

const jsonOut = process.argv.includes('--json');
const rows = [];

for (const f of fs.readdirSync(ACT).filter(x => x.endsWith('.js'))) {
  const src = fs.readFileSync(path.join(ACT, f), 'utf8');
  const ls = src.split('\n');

  for (let i = 0; i < ls.length; i++) {
    const line = ls[i];
    if (!line.trim().startsWith('//') && !line.trim().startsWith('*')) continue;
    if (!/[左右]/.test(line)) continue;

    // 找出这条注释里所有「左/右 + 肢体词」
    const found = [];
    const re = /([左右])(前臂|小腿|大腿|[手臂腿拳脚肩腕肘膝掌指])/g;
    let m;
    while ((m = re.exec(line))) found.push({ side: m[1] === '左' ? 'left' : 'right', part: m[2] });
    if (!found.length) continue;
    // 双侧同现（"双臂"通过 "左…右…" 或 "左右"）→ 无法单条判定
    if (/左右/.test(line)) continue;

    // 取注释**之后** 1~6 行内的第一条带关节的赋值；没有则往前找 1~2 行
    const pick = (from, to, step) => {
      for (let k = from; step > 0 ? k < to : k > to; k += step) {
        const t = ls[k];
        if (!t || t.trim().startsWith('//') || t.trim().startsWith('*')) continue;
        const g = t.match(/ctx\.(left|right)(\w+)Pivot/);
        if (g) return { side: g[1], part: g[2], text: t.trim(), at: k + 1 };
      }
      return null;
    };
    const target = pick(i + 1, Math.min(i + 8, ls.length), 1);
    if (!target) continue;

    // 只在「注释的肢体」与「赋值的关节」属于同一类时比对，避免把注释里的
    // 「左腿」拿去和紧随其后的 rightArm 赋值配对。
    //
    // 第 14 轮修：族不同时**必须跳过**，不许拿注释里第一个肢体词硬比。
    // 反例（实测误报）：`uppercutting.js:76`「上勾：腰部猛转+左臂上冲」下方第一条
    // 带侧赋值是 `ctx.rightLegPivot`（腿族），旧逻辑用 found[0]='left' 去比 'right'，
    // 报出一条假红——注释根本没说腿。
    //
    // 一条注释可能同时描述左右两侧（"左手撑膝、右手捂嘴"、"左腿伸直…右腿弯曲支撑"）。
    // 此时紧接着的那条赋值只对应其中一侧。只要注释里**出现过**与代码同侧的同类肢体词，
    // 就算一致——不能因为注释的第一个词是"左"就判错。
    const tf = JOINT_FAMILY[target.part];
    const sameKind = found.filter(x => WORD_FAMILY[x.part] === tf);
    if (sameKind.length === 0) continue;   // 不同族：本脚本的就近配对不适用，交人工或 P-action-side
    const noteSideMatched = sameKind.find(x => x.side === target.side) || sameKind[0];
    const consistent = sameKind.some(x => x.side === target.side);

    rows.push({
      file: f, line: i + 1, comment: line.trim().slice(0, 70),
      noteSide: noteSideMatched.side, notePart: noteSideMatched.part,
      bothSides: new Set(found.map(x => x.side)).size > 1,
      codeSide: target.side, codePart: target.part,
      codeLine: target.at,
      ok: consistent,
    });
  }
}

const bad = rows.filter(r => !r.ok);

if (jsonOut) {
  console.log(JSON.stringify({ total: rows.length, bad: bad.length, rows }, null, 1));
} else {
  console.log(`=== 动作中文左右注释审计 ===`);
  console.log(`命中 ${rows.length} 条（可自动判定）  不一致 ${bad.length} 条\n`);
  for (const r of bad) {
    console.log(`✗ ${r.file}:${r.line}  注释「${r.notePart}」= ${r.noteSide}`);
    console.log(`    ${r.comment}`);
    console.log(`    代码 :${r.codeLine}  ${r.codeSide}${r.codePart}Pivot\n`);
  }
  const byFile = {};
  for (const r of bad) byFile[r.file] = (byFile[r.file] || 0) + 1;
  console.log('按文件：', Object.entries(byFile).map(([k, v]) => `${k}×${v}`).join('  ') || '无');
}
