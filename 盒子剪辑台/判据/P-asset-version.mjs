#!/usr/bin/env node
/**
 * P-asset-version.mjs — 全站模块版本戳：真源唯一 + 全站同值
 *
 * 存在理由（第10轮·版本号单一真源）
 *   现象：影棚能看到新素体，剪辑台的 12 预设播放看到的还是旧造型。两边用的是**同一份**
 *         js/characters.js，差别只在说明符带的版本戳不同（剪辑台写死 ?v=84 一直没升）。
 *   ES 模块按**解析后的 URL** 去重：`x.js`、`x.js?v=84`、`x.js?v=2026…` 是三个实例。
 *   所以「同模块两种戳」= 同一份源码跑出两套状态，类身份 instanceof 也会失效。
 *
 *   反方向的错解：把所有 ?v= 删掉。那样确实不分裂了，但版本号机制也没了 ——
 *   排查时再没有「这两个页面拿的是不是同一版」的线索。本判据就是来钉住「都留着、且同值」。
 *
 * 判别方式
 *   不在这里重写扫描逻辑。扫描/改写只有一处实现：工具/升版.mjs。
 *   本判据只跑它的 --check 模式并判退出码，避免「同一概念两张表」（C8 的精神）。
 *
 * requires: none　sideEffect: none　用法：node 判据/P-asset-version.mjs
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SYNC = path.join(ROOT, '工具', '升版.mjs');

const r = spawnSync(process.execPath, [SYNC, '--check'], { cwd: ROOT, encoding: 'utf8' });
const out = ((r.stdout || '') + (r.stderr || '')).trim();
const lines = out.split(/\r?\n/).filter(Boolean);

let pass = 0;
let fail = 0;
const ok = (cond, name, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? '  →  ' + detail : '')); }
};

console.log('=== A 真源与一致性 ===');
// 退出码约定：0 一致 / 1 有不一致 / 2 真源本身不合法（缺文件、v 不是 12 位纯数字）
ok(r.status !== 2, 'A1 真源合法：asset-version.json 存在且 v 为 12 位纯数字（YYYYMMDDHHmm）',
  r.status === 2 ? lines[0] : '');
ok(r.status === 0, 'A2 全站版本戳与真源一致（无旧戳、无漏戳）',
  r.status === 1 ? lines.slice(0, 6).join(' / ') : '');

// 防「扫描不到任何文件」的假绿：脚本升级成白名单后，若根目录判定写错会 0 文件 0 引用直接通过。
const scale = out.match(/扫描\s*(\d+)\s*文件\s*\/\s*(\d+)\s*条/);
ok(!!scale && Number(scale[1]) > 0 && Number(scale[2]) > 0,
  'A3 扫描覆盖非空（防白名单写错导致空转假绿）',
  scale ? scale[0] : '未报告扫描规模');

console.log(`\nP-asset-version：${pass} / ${pass + fail}　红 ${fail} 条`);
process.exit(fail ? 1 : 0);
