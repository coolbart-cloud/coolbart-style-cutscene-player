#!/usr/bin/env node
/**
 * P-83-field-sem-act — 动作侧字段语义入库（第83轮 E2 · W83-5）
 *
 * 守什么：
 *   A1 act 段非空；字段结构与 shot 段同型（semantic/values/required_with）。
 *   A2 act 字段集合与 07-Node手册 动作侧行 1–26 篇目对平；运行时无消费者的
 *      派生/内部/拒绝表死字段只在 values 标注，不新增手册外字段。
 *   A3 C 链（2→3）fieldBrief 以 includeAct 接入 act 段；A 链只消费 shot 段。
 *   B 负向控制：shot 段字段集合按契约演进（第106轮 W1 新增 anchorEnd 后为 33）；act 段缺结构键即报项。
 *
 * 数据现读 docs/field-semantics.json + server.mjs 源码；无写死名单。
 * sideEffect none，纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const fieldSem = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'field-semantics.json'), 'utf8'));
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');

/** 07-Node手册 动作侧行 1–26（权威表行号见手册 README）；引擎专属无消费字段不补语义。 */
const EXPECTED_ACT = [
  'type', 'time', 'duration', 'intensity', 'blend', 'blend2d', 'joints', 'transition',
  'facing', 'startFacing', 'endFacing', 'path', 'position', 'target', 'handProps', 'variant',
  'category', 'oneshot', 'animState', 'label', 'speed', 'id', 'nodeId', 'seqGroup', 'triggers', 'attachTo',
];

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };

// ── A1 act 段非空 + 结构同型 ─────────────────────────────
{
  const act = fieldSem.act || {};
  if (Object.keys(act).length) pass(`act 段非空（${Object.keys(act).length} 字段）`);
  else fail('act 段为空或缺失');

  const shapeBad = [];
  for (const [k, v] of Object.entries(act)) {
    if (!v || typeof v.semantic !== 'string' || typeof v.values !== 'string' || !Array.isArray(v.required_with)) {
      shapeBad.push(k);
    }
  }
  if (!shapeBad.length) pass('act 字段结构与 shot 段同型（semantic/values/required_with）');
  else fail('act 字段结构缺键：' + shapeBad.join(','));
}

// ── A2 字段集合与手册篇目对平 ─────────────────────────────
{
  const act = fieldSem.act || {};
  const actKeys = Object.keys(act).sort().join(',');
  const expKeys = [...EXPECTED_ACT].sort().join(',');
  if (actKeys === expKeys) pass('act 字段与动作手册篇目 26 条对平');
  else {
    const missing = EXPECTED_ACT.filter((k) => !act[k]);
    const extra = Object.keys(act).filter((k) => !EXPECTED_ACT.includes(k));
    fail(`act 篇目未对平：缺 ${missing.join(',') || '—'} / 多 ${extra.join(',') || '—'}`);
  }
}

// ── A3 C 链接入 act 段；A 链不带 includeAct ───────────────
{
  if (/buildFieldBrief\(kb\.fieldSem,\s*\{\s*includeAct:\s*true\s*\}\)/.test(serverSrc)) {
    pass('C 链 fieldBrief 带 includeAct（动作字段语义进 C 背景）');
  } else fail('C 链未以 includeAct 接入 act 段');

  const aChain = (serverSrc.match(/async function handleStoryToStoryboard[\s\S]*?(?=\nasync function )/) || [])[0] || '';
  if (!/includeAct/.test(aChain)) pass('A 链 fieldBrief 只消费 shot 段（未带 includeAct）');
  else fail('A 链误带 includeAct');
}

// ── B 负向控制：shot 段不被破坏 ───────────────────────────
{
  const shot = fieldSem.shot || {};
  const anchorEndOk = shot.anchorEnd
    && /anchor_end/.test(shot.anchorEnd.values || '')
    && Array.isArray(shot.anchorEnd.required_with)
    && shot.anchorEnd.required_with.includes('cut')
    && shot.anchorEnd.required_with.includes('shot');
  if (Object.keys(shot).length === 33 && anchorEndOk) {
    pass('shot 段 33 字段且第106轮 anchorEnd 语义完整');
  } else {
    fail(`shot 段字段数 ${Object.keys(shot).length} ≠ 33 或 anchorEnd 语义不完整`);
  }
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
