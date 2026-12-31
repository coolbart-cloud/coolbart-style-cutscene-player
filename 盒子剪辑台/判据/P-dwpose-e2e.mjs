#!/usr/bin/env node
/**
 * P-dwpose-e2e.mjs — 图像入口 L2（角色关键点提取）的真实端点判据
 *
 * 为什么需要它（第5轮）：
 *   `/api/detect-pose-dwpose` 从 2026-10-13 之后再没被任何门禁碰过。selftest-5010 只打
 *   health / settings / blueprint-assets / convert 四条端点（39 个端点里 4 个），姿态链一条都没覆盖。
 *   结果是 10-15 / 10-17 两次 WorkBuddy 升级把 Python 依赖整体清掉，功能静默变 500，
 *   而「7 页面 / 18 模块 / 3 API」全绿 —— 绿灯是真的，只是测的范围恰好绕开所有需要外部进程的地方。
 *
 * 这条判据的作用不是「证明它能跑」，而是「让它坏掉这件事能被机器发现」。
 * 所以依赖缺失时它必须红。红是可接受的状态，跳过不是：本文件没有 skip 分支，也不读环境变量来决定是否放行。
 *
 * 断言（全部只读，不写仓库）：
 *   A1 基准图字节完整（md5 与冻结值一致 —— 图被换掉就不是同一张输入，基线的可复现性作废）
 *   A2 端点返回 HTTP 200（非 200 时报出上游 error 原文，并按错因给中文指引）
 *   A3 success === true
 *   A4 keypoint_count === 18
 *   A5 joints 恰 18 个键
 *   A6 keypoints_normalized 若返回，则每个点落在 [-0.05, 1.05]（归一化区间，留边界容差）
 *   A7 耗时 < 120 秒（冷启动要重载 128.2 MiB 模型，10-13 实测 10~50 秒）
 *
 * 前置：5010 在线，且该 server 进程的 Python 解释器已按 判据/../requirements.txt 装好依赖。
 *   解释器由 server.mjs 的 POSEPYTHON 环境变量指定；本脚本不启动 server，也不改环境。
 *
 * 用法：
 *   node 判据/P-dwpose-e2e.mjs
 *   PORT=5013 node 判据/P-dwpose-e2e.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DIR = import.meta.dirname;
const PORT = Number(process.env.PORT || 5010);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const IMG = path.join(DIR, '基准', 'pose-input.png');
/** 冻结值：与 manifest.baselines[pose-input.png].note 里的 md5 必须一致 */
const IMG_MD5 = 'df756d2f1ff5e8f4e1ffc4d6cdaff383';

let pass = 0, fail = 0;
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (ok) pass++; else fail++;
  console.log(`  ${ok ? 'v' : 'x'} ${name}${detail && !ok ? '  [' + detail + ']' : ''}`);
}

console.log(`P-dwpose-e2e  目标 ${BASE_URL}/api/detect-pose-dwpose  基准图 基准/pose-input.png`);

// ── A1 基准图字节完整 ────────────────────────────────
let b64 = null;
if (!fs.existsSync(IMG)) {
  check('A1 基准图存在', false, IMG + ' 不在');
} else {
  const buf = fs.readFileSync(IMG);
  const md5 = crypto.createHash('md5').update(buf).digest('hex');
  check('A1 基准图字节完整（md5 与冻结值一致）', md5 === IMG_MD5,
    `实际 ${md5} / 声明 ${IMG_MD5}，${buf.length} B`);
  b64 = 'data:image/png;base64,' + buf.toString('base64');
}

if (!b64) {
  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  process.exit(1);
}

// ── 探活（只用来区分「server 没起」和「端点坏了」）─────
let alive = false;
try {
  const r = await fetch(`${BASE_URL}/api/health`, { signal: AbortSignal.timeout(5000) });
  alive = r.ok;
} catch { alive = false; }
if (!alive) {
  check(`A2 端点可达（${BASE_URL}/api/health）`, false,
    'server 未在线。先起服务：POSEPYTHON=<venv>/Scripts/python.exe node start-server-daemon.mjs 5010');
  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  process.exit(1);
}

// ── A2 真实调用 ──────────────────────────────────────
const t0 = Date.now();
let status = 0, body = null, raw = '';
try {
  const res = await fetch(`${BASE_URL}/api/detect-pose-dwpose`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ image: b64 }),
    signal: AbortSignal.timeout(180000),
  });
  status = res.status;
  raw = await res.text();
  try { body = JSON.parse(raw); } catch { body = null; }
} catch (e) {
  check('A2 端点返回 HTTP 200', false, '请求失败：' + e.message);
}
const secs = (Date.now() - t0) / 1000;

if (status !== 200) {
  const msg = (body && body.error) ? String(body.error) : raw.slice(0, 300);
  check('A2 端点返回 HTTP 200', false, `HTTP ${status}：${msg}`);
  // 按错因给可操作指引 —— 不算通过，只帮人少走一步
  if (/ModuleNotFoundError|No module named/i.test(msg)) {
    console.log('     ↳ 解释器缺包。按 判据/../requirements.txt 装到独立 venv，再用 POSEPYTHON 指向它（部署环境.md §2.2）');
  } else if (/ENOENT|spawn/i.test(msg)) {
    console.log('     ↳ 找不到 Python 解释器。设 POSEPYTHON=<venv>/Scripts/python.exe 后重启 server（部署环境.md §2.2）');
  } else if (/onnx|model|\.onnx/i.test(msg)) {
    console.log('     ↳ 模型读取失败。dwpose_models/ 必须与 盒子剪辑台/ 同级同包，脚本按 __file__ 相对读取');
  }
} else {
  check('A2 端点返回 HTTP 200', true);
  check('A3 success === true', body && body.success === true, body ? JSON.stringify(body).slice(0, 160) : 'body 非 JSON');
  check('A4 keypoint_count === 18', body && body.keypoint_count === 18, '实际 ' + (body && body.keypoint_count));

  const joints = (body && body.joints) || {};
  const jn = Object.keys(joints).length;
  check('A5 joints 恰 18 个键', jn === 18, '实际 ' + jn);

  const norm = (body && body.keypoints_normalized) || {};
  const nk = Object.keys(norm);
  if (!nk.length) {
    check('A6 keypoints_normalized 每点落在归一化区间', false, '该字段为空（L3 姿态重建无输入）');
  } else {
    const badPt = nk.filter(k => {
      const p = norm[k] || {};
      const x = Number(p.x), y = Number(p.y);
      return !Number.isFinite(x) || !Number.isFinite(y) || x < -0.05 || x > 1.05 || y < -0.05 || y > 1.05;
    });
    check(`A6 keypoints_normalized 每点落在归一化区间（${nk.length} 点）`, badPt.length === 0,
      '越界/非数值：' + badPt.slice(0, 5).join(','));
  }

  check('A7 耗时 < 120 秒', secs < 120, secs.toFixed(1) + 's');
  console.log(`     耗时 ${secs.toFixed(1)}s`);

  // ── A8/A9 消费契约字段 ──────────────────────────────
  // 为什么必须有这两条：L2 的 produces 声明了 camera_pose_pnp 与 elapsed，
  // 而本判据此前从不读它们。下游 dwpose-pipeline.js 真在读 camera_pose_pnp ——
  // 后端哪天不返回它，本判据仍全绿，L3 静默拿到 {}。声明式连接冒充验证式连接。
  // 第 7 轮补此二条，使 produces 的每个字段都有断言读过（manifest rule 10）。
  const pnp = body && body.camera_pose_pnp;
  check('A8 camera_pose_pnp 存在且为对象（L3 姿态重建的输入）',
    pnp !== null && typeof pnp === 'object',
    '实际 ' + (pnp === undefined ? 'undefined（字段未返回）' : JSON.stringify(pnp).slice(0, 120)));
  check('A9 elapsed 为正数（耗时上报通道存在）',
    body && Number.isFinite(Number(body.elapsed)) && Number(body.elapsed) > 0,
    '实际 ' + JSON.stringify(body && body.elapsed));
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
if (fail) console.log('（失败项见上方 x 行。L2 是 broken 还是 ok，以这条判据为准，不以「点了一下没报错」为准）');
process.exit(fail ? 1 : 0);
