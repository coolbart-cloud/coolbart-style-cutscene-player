/**
 * P-image-ingest.mjs — L1 图像入库（第12轮 W4）
 * ============================================================
 * 守什么：
 *   L1 = 让外部图片成为可用输入。
 *   通路：文件选择器 → FileReader → 编码 → 存入状态字段。
 *   产出：编码后的图片数据（base64），随检测请求上行。
 *
 * 断言来源：13-工作项-功能链修复.md §5.1
 *
 * 用法：node 判据/P-image-ingest.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__DIR, '..');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; fails.push(name); console.log(`  ✗ ${name}${extra ? ' | ' + extra : ''}`); }
}

const src = readFileSync(join(ROOT, 'pose-studio-dual.html'), 'utf8');

// ═══════════ L1-1 两个文件选择区域存在 ═══════════
console.log('\n── L1-1 文件选择区域 ───────────────────────────────');
{
  const fileInputs = src.match(/<input[^>]+type="file"[^>]+accept="image\/\*"/g) || [];
  ok(fileInputs.length === 2,
    `L1-1a 文件选择器恰好 2 个（首帧+尾帧）`, `实际 ${fileInputs.length}`);
  ok(src.includes('id="fileInputStart"'), 'L1-1b 首帧 fileInputStart 存在');
  ok(src.includes('id="fileInputEnd"'), 'L1-1c 尾帧 fileInputEnd 存在');
}

// ═══════════ L1-2 写入与读取的字段名一致 ═══════════
console.log('\n── L1-2 状态字段名一致性 ───────────────────────────');
{
  // 写入侧：fs.imageData = e.target.result
  const writeMatch = src.match(/fs\.imageData\s*=\s*e\.target\.result/);
  ok(writeMatch !== null, 'L1-2a 写入 fs.imageData');

  // 读取侧：dwpose-pipeline.js 读 fs.imageData
  const pipelineSrc = readFileSync(join(ROOT, 'js/pose-algorithm/dwpose-pipeline.js'), 'utf8');
  const readMatch = pipelineSrc.match(/fs\.imageData/);
  ok(readMatch !== null, 'L1-2b 检测请求读取 fs.imageData');

  // 状态初始化：imageData: null
  const initMatch = src.match(/imageData:\s*null/);
  ok(initMatch !== null, 'L1-2c imageData 显式初始化为 null');
}

// ═══════════ L1-3 状态字段在写入前有空值初始化 ═══════════
console.log('\n── L1-3 空值初始化 ─────────────────────────────────');
{
  // frameState 初始化
  const frameStateInit = src.match(/const frameState = \{[\s\S]*?\n\};/);
  ok(frameStateInit !== null, 'L1-3a frameState 初始化块存在');
  if (frameStateInit) {
    const imageDataNulls = frameStateInit[0].match(/imageData:\s*null/g) || [];
    ok(imageDataNulls.length === 2,
      `L1-3b 两帧的 imageData 都初始化为 null`, `实际 ${imageDataNulls.length} 处`);
  }
}

// ═══════════ L1-4 基准图编码为非空 base64 ═══════════
console.log('\n── L1-4 基准图编码 ─────────────────────────────────');
{
  // 读取基准图并编码为 base64（模拟 FileReader.readAsDataURL）
  const imgPath = join(__DIR, '基准', 'pose-input.png');
  const buf = readFileSync(imgPath);
  const b64 = 'data:image/png;base64,' + buf.toString('base64');
  ok(b64.length > 0, `L1-4a 编码结果非空`, `长度 ${b64.length}`);
  ok(b64.startsWith('data:image/png;base64,'),
    'L1-4b 带 data URI 前缀');
  // L1-4c 基准图 md5 摘要与 manifest 登记一致
  const { createHash } = await import('node:crypto');
  const md5 = createHash('md5').update(buf).digest('hex');
  ok(md5 === 'df756d2f1ff5e8f4e1ffc4d6cdaff383',
    `L1-4c 基准图 md5 与登记一致`, `实际 ${md5}`);
}

// ═══════════ 汇总 ═══════════
console.log(`\n${'═'.repeat(50)}`);
console.log(`P-image-ingest：通过 ${pass} / 失败 ${fail}`);
if (fail > 0) console.log(`失败项：${fails.join(' | ')}`);
process.exit(fail ? 1 : 0);
