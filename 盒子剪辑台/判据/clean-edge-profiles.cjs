/**
 * clean-edge-profiles.cjs — 归集「泄漏型」Edge profile 目录（第220轮·兜底）
 *
 * 背景
 *   第220轮已把 246 个探针的 profile 名**固定化**（去掉 `-${Date.now()}`），使源头不再新建目录。
 *   本脚本是**兜底闸**：防未来新写的探针再次用时间戳命名而重新开始泄漏。
 *
 * 判据（精确，不误伤固定名）
 *   目录名以 `edge-` 开头，**且**以 13 位数字结尾，且该数字 > 1e12（毫秒时间戳，约 2001 年后）。
 *   ⇒ 固定名 `edge-r144`（无数字尾）/ `edge-lib-9401`（4 位端口）/ `edge-r210-scene` 均不受影响。
 *
 * ★ 处置方式：**同盘 mv 归集**，不删除。原因（第220轮实测）：
 *   首版用「逐文件 unlink 递归删除」，1126 个文件耗时 **9 分钟**，把 F01 回归从 2:10 拖到 11:18 —— 
 *   兜底不该拖慢主流程。同盘 `fs.renameSync` 是**原子改名、瞬间完成**。
 *   归集到 `归档/垃圾-待手动删除/` 亦符合本项目「垃圾由人手动删除」的既定惯例。
 *
 * 用法
 *   node clean-edge-profiles.cjs          # 归集（mv）
 *   node clean-edge-profiles.cjs --dry    # 只列出
 *
 * 退出码：始终 0（清理是兜底，失败不得中断调用方 —— 如 F01-regress.sh）。
 */
const fs = require('node:fs');
const path = require('node:path');

const SANDBOX = path.join(__dirname, '..');          // 盒子剪辑台/
const DIR = path.join(SANDBOX, '判据');
const PROJ_ROOT = path.join(SANDBOX, '..');          // 像素方块世界/
const TRASH = path.join(PROJ_ROOT, '归档', '垃圾-待手动删除', 'edge-profile-自动归集');
const DRY = process.argv.includes('--dry');

const TS_RE = /-(\d{13})$/;
let ents = [];
try { ents = fs.readdirSync(DIR, { withFileTypes: true }); } catch (e) {
  console.log('[clean-edge] 无法读取 判据，跳过');
  process.exit(0);
}

const leaked = ents.filter(e => {
  if (!e.isDirectory() || !e.name.startsWith('edge-')) return false;
  const m = e.name.match(TS_RE);
  return m && Number(m[1]) > 1e12;
});

if (!leaked.length) {
  console.log('[clean-edge] 无泄漏型 profile（正常）');
  process.exit(0);
}

if (!DRY) { try { fs.mkdirSync(TRASH, { recursive: true }); } catch (e) {} }

for (const e of leaked) {
  const src = path.join(DIR, e.name);
  if (DRY) { console.log(`[clean-edge][dry] ${e.name}`); continue; }
  // 目标重名（罕见）则加序号，**绝不删除**（避免又引入慢路径）
  let dst = path.join(TRASH, e.name);
  for (let k = 2; fs.existsSync(dst); k++) dst = path.join(TRASH, `${e.name}-${k}`);
  try {
    fs.renameSync(src, dst);       // 同盘 ⇒ 原子改名，瞬间完成
    console.log(`[clean-edge] 归集 ${e.name}`);
  } catch (err) {
    // 目录被 Edge 占用时 rename 会失败；留给下次（不阻断调用方）
    console.log(`[clean-edge] 跳过（占用中）：${e.name}  ${err.code || err.message}`);
  }
}
console.log(`[clean-edge] 泄漏型目录 ${leaked.length} 个；归集目标 ${path.relative(PROJ_ROOT, TRASH)}${DRY ? '（dry-run）' : ''}`);
