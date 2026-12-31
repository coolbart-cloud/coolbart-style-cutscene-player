#!/usr/bin/env node
/**
 * P-83-fewshot-parity — 两套样例对齐 + 三类连续样例在位（第83轮 E2 · W83-6）
 *
 * 守什么：
 *   A1 docs/fewshot.jsonl 为现行真源；FS07–FS12 均在位，A 链不再 slice(0,6) 静默截断。
 *   A2 三类连续样例在位：对话过肩交替连续段 / 战斗动作链 / 跨镜连续（朝向·手持物延续）。
 *   A3 js/prompt-kb/fewshot.json 按 aligns 回指 jsonl FS10–FS12，两套样例三类口径对齐。
 *   B 负向控制：既有 9 条（FS01–FS09）输入/输出/注解不改写（与改前备份逐字段对账）；
 *      服务端源码不得残留 slice(0, 6) 截断。
 *
 * 数据现读 docs/fewshot.jsonl、js/prompt-kb/fewshot.json、server.mjs；备份目录只读对账。
 * sideEffect none，纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const readJsonl = (p) => fs.readFileSync(p, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));

const jsonlPath = path.join(ROOT, 'docs', 'fewshot.jsonl');
const fewJsonPath = path.join(ROOT, 'js', 'prompt-kb', 'fewshot.json');
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');

const jsonl = readJsonl(jsonlPath);
const few = JSON.parse(fs.readFileSync(fewJsonPath, 'utf8'));
const byId = Object.fromEntries(jsonl.map((f) => [f.id, f]));

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };

// ── A1 既有/新增样例在位；无静默截断 ───────────────────────
{
  for (const id of ['FS07-standoff-low-push', 'FS08-climax-orbit-crane', 'FS09-dialog-ots-reverse',
    'FS10-dialog-ots-three-turn', 'FS11-combat-action-chain', 'FS12-cross-shot-continuity']) {
    if (byId[id]) pass(`jsonl 在位：${id}`);
    else fail(`jsonl 缺样例：${id}`);
  }

  if (!/\.slice\(\s*0\s*,\s*6\s*\)/.test(serverSrc)) {
    pass('server.mjs 无 slice(0,6) 静默截断（A 链/1→3 全量注入）');
  } else fail('server.mjs 残留 slice(0,6) 截断');
}

// ── A2 三类连续样例口径对账 ──────────────────────────────
{
  const fs10 = byId['FS10-dialog-ots-three-turn'];
  if (fs10 && /过肩/.test(fs10.desc) && /三连|交替/.test(fs10.desc) && (fs10.input.match(/over_shoulder/g) || []).length >= 3) {
    pass('对话过肩交替连续段：三连正反打样例在位');
  } else fail('对话过肩交替连续段样例缺失或口径不符');

  const fs11 = byId['FS11-combat-action-chain'];
  const combatHits = ['attack', 'dodge', 'backstep', 'hit'].filter((a) => fs11 && fs11.input.includes(a));
  if (fs11 && /战斗动作链/.test(fs11.desc) && combatHits.length >= 4) {
    pass(`战斗动作链样例在位（${combatHits.join('/')}）`);
  } else fail('战斗动作链样例缺失或口径不符');

  const fs12 = byId['FS12-cross-shot-continuity'];
  if (fs12 && /跨镜连续/.test(fs12.desc) && fs12.input.includes('hand_right') && /face=/.test(fs12.input)) {
    pass('跨镜连续样例在位（朝向/手持物延续）');
  } else fail('跨镜连续样例缺失或口径不符');
}

// ── A3 两套样例 aligns 对齐 ───────────────────────────────
{
  const aligns = few.examples.map((e) => e.aligns).filter(Boolean);
  for (const id of ['FS10-dialog-ots-three-turn', 'FS11-combat-action-chain', 'FS12-cross-shot-continuity']) {
    if (aligns.includes(id)) pass(`fewshot.json 对齐回指：${id}`);
    else fail(`fewshot.json 缺对齐回指：${id}`);
  }
  if (few.examples.length === 15) pass(`fewshot.json 样例总数 15（legacy 12 + 对齐 3）`);
  else fail(`fewshot.json 样例总数 ${few.examples.length} ≠ 15`);
}

// ── B 既有 9 条不改写（与改前备份逐字段对账）──────────────
{
  const backupPath = path.join(ROOT, '..', '..', '_方块世界-过程归集', '批次-20261214', 'E2', 'docs', 'fewshot.jsonl');
  if (!fs.existsSync(backupPath)) {
    fail(`改前备份不存在：${backupPath}`);
  } else {
    const backup = readJsonl(backupPath);
    const backupById = Object.fromEntries(backup.map((f) => [f.id, f]));
    const FIELDS = ['desc', 'scene', 'input', 'output', 'roundtripOk', 'roundtrip', 'ok'];
    let diff = 0;
    for (let i = 1; i <= 9; i++) {
      const cur = jsonl[i - 1];
      const old = backupById[cur.id];
      if (!old) { fail(`备份缺既有样例 ${cur.id}`); diff++; continue; }
      for (const f of FIELDS) {
        if (JSON.stringify(cur[f]) !== JSON.stringify(old[f])) {
          fail(`既有样例 ${cur.id} 字段 ${f} 被改写`);
          diff++;
        }
      }
    }
    if (!diff) pass('既有 9 条输入/输出/注解与备份逐字段一致（未改写）');
  }
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
