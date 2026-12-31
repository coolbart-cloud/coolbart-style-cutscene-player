#!/usr/bin/env node
/**
 * P-83-camera-map — 动作→景别映射覆盖注册表 + 角度/情绪递进值域对账（第83轮 E2 · W83-7）
 *
 * 守什么：
 *   A1 注册表 ACTION_TYPE_KEYS 每个动作至少进一条逐动作映射，或标 na（不独立配镜）。
 *   A2 映射键不悬空：actionShotMapping 键 ⊆ 注册表动作键；景别值 ∈ camera.shotTypes；
 *      角度值 ∈ camera.angles（不新增角度值域）。
 *   A3 情绪递进段：强度区间落在 emotionPeakIntensity 区间内，角度取值在既有值域；
 *      每条映射带来源依据；情绪只作选镜依据，不新增宏字段。
 *
 * 数据现读 js/prompt-kb/camera.json + js/node-registry.js；无写死名单。
 * sideEffect none，纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { ACTION_TYPE_KEYS } from '../js/node-registry.js?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const cam = JSON.parse(fs.readFileSync(path.join(ROOT, 'js', 'prompt-kb', 'camera.json'), 'utf8'));

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };

const registry = new Set(ACTION_TYPE_KEYS);
const mapping = cam.actionShotMapping || {};
const shotKeys = new Set(Object.keys(cam.shotTypes || {}));
const angleKeys = new Set(Object.keys(cam.angles || {}));

// ── A1 注册表全覆盖（映射或标 na）────────────────────────
{
  const missing = [...registry].filter((k) => !mapping[k]);
  if (!missing.length) pass(`注册表 ${registry.size} 个动作全部进入逐动作映射（含 na 标记）`);
  else fail(`注册表动作未覆盖：${missing.join(',')}`);
}

// ── A2 无悬空动作引用；景别/角度值域对账 ──────────────────
{
  const dangling = Object.keys(mapping).filter((k) => k !== '_note' && !registry.has(k));
  if (!dangling.length) pass('映射键全部落在注册表动作键内（无悬空引用）');
  else fail(`悬空动作引用：${dangling.join(',')}`);

  const badShot = [];
  const badAngle = [];
  const noSource = [];
  for (const [act, v] of Object.entries(mapping)) {
    if (act === '_note') continue;
    if (v.na) continue;
    for (const s of v.shots || []) if (!shotKeys.has(s)) badShot.push(`${act}:${s}`);
    if (!v.source) noSource.push(act);
  }
  if (!badShot.length) pass('映射景别值全部 ∈ shotTypes 值域');
  else fail(`悬空景别引用：${badShot.join(',')}`);
  if (!noSource.length) pass('每条逐动作映射带来源依据');
  else fail(`缺来源依据：${noSource.join(',')}`);

  const emBad = [];
  for (const e of cam.emotionProgression || []) {
    for (const a of String(e.angle).split('/')) if (!angleKeys.has(a)) emBad.push(`${e.level}:${a}`);
  }
  if (!emBad.length) pass('情绪递进角度取值全部 ∈ angles 值域');
  else fail(`情绪递进悬空角度：${emBad.join(',')}`);
}

// ── A3 情绪递进区间对账 ───────────────────────────────────
{
  const tiers = cam.emotionProgression || [];
  if (tiers.length >= 1) pass(`情绪递进 ${tiers.length} 档在位`);
  else fail('情绪递进段为空');

  const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'js', 'prompt-kb', 'rules.json'), 'utf8'));
  const peak = rules.intensityRules && rules.intensityRules.emotionPeakIntensity;
  let rangeBad = [];
  for (const e of tiers) {
    const [lo, hi] = e.intensityRange || [];
    if (typeof lo !== 'number' || typeof hi !== 'number' || lo > hi) rangeBad.push(`${e.level}:${lo}-${hi}`);
    if (Array.isArray(peak) && peak.length === 2 && (lo < peak[0] || hi > peak[1])) {
      rangeBad.push(`${e.level}:越界${lo}-${hi}`);
    }
  }
  if (!rangeBad.length) pass('情绪强度区间落在 emotionPeakIntensity 区间内且下界≤上界');
  else fail(`情绪区间异常：${rangeBad.join(',')}`);
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
