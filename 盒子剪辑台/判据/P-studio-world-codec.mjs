// P-studio-world-codec.mjs — 影棚世界存档 v3 紧凑编码与多读端兼容
import fs from 'node:fs';
import { encodeRunsV3, decodeRunsV3, decodeStudioBlocks, encodeStudioWorldData } from '../js/studio-world-codec.js';

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

const runs = [
  [-256, -256, 0, 13, 3], [-256, -256, 14, 14, 1], [-256, -256, 45, 48, 7],
  [0, 0, 14, 14, 1], [0, 0, 15, 30, 4], [0, 0, 89, 89, 7],
  [234, 255, 0, 13, 3], [234, 255, 14, 14, 2], [-199, 120, 10, 12, 9],
];
const encoded = encodeRunsV3(runs);
const decoded = decodeRunsV3(encoded);
const norm = arr => [...arr].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
check('v3 往返解码与原 RLE 完全一致', JSON.stringify(norm(decoded)) === JSON.stringify(norm(runs)));

// 构造接近真实大存档（约 6 万列 + 30 万段），验证 v3 体积显著低于 v2
const bigRuns = [];
for (let z = -64; z < 256; z++) {
  for (let x = -96; x < 243; x++) {
    bigRuns.push([x, z, 0, 13, 3]);
    bigRuns.push([x, z, 14, 14, 2]);
    if ((x + z) % 3 === 0) bigRuns.push([x, z, 15, 16, 1]);
    if ((x + z) % 17 === 0) bigRuns.push([x, z, 45, 48, 7]);
  }
}
const bigEncoded = encodeRunsV3(bigRuns);
const meta = { equipment: {}, groundBounds: { minX: -96, maxX: 242, minZ: -64, maxZ: 255 }, camera: { x: 1, y: 16, z: 1 }, blockCount: 777 };
const v3Obj = encodeStudioWorldData(meta, bigRuns);
const v3Json = JSON.stringify(v3Obj);
const v2Json = JSON.stringify({ v: 2, blocks: bigRuns, ...meta });
const ratio = v3Json.length / v2Json.length;
check('v3 编码显著缩小存档（<60% v2）', ratio < 0.6, `v3=${v3Json.length} v2=${v2Json.length} ratio=${ratio.toFixed(2)}`);
check('v3 大存档可完整解码并保持段数', decodeStudioBlocks(v3Obj).length === bigRuns.length);
check('v3 对象保留版本与元数据', v3Obj.v === 3 && v3Obj.encoding === 'rle-v3-b64' && typeof v3Obj.blocks === 'string' && v3Obj.groundBounds.maxX === 242);

// 读端兼容 v1/v2/v3
check('decodeStudioBlocks 兼容 v2 数组', decodeStudioBlocks({ v: 2, blocks: runs }).length === runs.length);
const v1 = [{ x: 1, y: 14, z: 2, t: 3 }];
check('decodeStudioBlocks 兼容 v1 对象数组', decodeStudioBlocks({ v: 1, blocks: v1 }).length === 1 && decodeStudioBlocks({ v: 1, blocks: v1 })[0].x === 1);
check('decodeStudioBlocks 空输入返回空数组', decodeStudioBlocks(null).length === 0 && decodeStudioBlocks({ v: 3, blocks: '' }).length === 0);

// 四个世界读取端都接入统一解码（20261231：主页/剪辑台经 studio-scene-bridge 单点解码）
const studioSrc = fs.readFileSync(new URL('../studio/js/studio.js', import.meta.url), 'utf8');
const gameSrc = fs.readFileSync(new URL('../js/game.js', import.meta.url), 'utf8');
const cutSrc = fs.readFileSync(new URL('../js/cut-player.js', import.meta.url), 'utf8');
const oldStudioSrc = fs.readFileSync(new URL('../js/studio.js', import.meta.url), 'utf8');
const bridgeSrc = fs.readFileSync(new URL('../js/studio-scene-bridge.js', import.meta.url), 'utf8');
check('影棚保存使用 v3 encodeStudioWorldData', /encodeStudioWorldData\(/.test(studioSrc));
check('影棚/主页面/剪辑台/旧影棚读端均接入 decodeStudioBlocks（主页/剪辑台经桥接）',
  /decodeStudioBlocks\(/.test(studioSrc) && /decodeStudioBlocks\(/.test(oldStudioSrc)
  && /decodeStudioBlocks\(/.test(bridgeSrc)
  && /studio-scene-bridge\.js/.test(gameSrc) && /studio-scene-bridge\.js/.test(cutSrc));

console.log(`\n结果: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
