// P-blueprint-partial-write.mjs — WP36-3/4 分区选区到局部放置：只搬选中矩形，坐标平移、裁剪、映射与现有导入分流
import fs from 'node:fs';
import { openBlueprint } from '../studio/js/blueprint/blueprint-readers.js';
import { buildAtlas } from '../studio/js/blueprint/atlas.js';
import { extractSelection } from '../studio/js/blueprint/selection-extractor.js';
import { shouldUsePartialImport, resolveTileRect, composePartialPlacement } from '../studio/js/blueprint-partial.js';
import { BlockType } from '../studio/js/block-types.js';

const SAMPLES = new URL('../../导入样本研究/', import.meta.url);
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

check('大于64KB文件走分区导入', shouldUsePartialImport(150 * 1024));
check('小蓝图仍走旧整图导入', !shouldUsePartialImport(12 * 1024));

const hallBytes = new Uint8Array(fs.readFileSync(new URL('trade-hall-large.litematic', SAMPLES)));
const hall = await openBlueprint(hallBytes, 'trade-hall-large.litematic');
const hallAtlas = buildAtlas(hall);
const rect = resolveTileRect(hallAtlas, { tileX0: 0, tileZ0: 0, tileX1: 0, tileZ1: 0 });
check('分区矩形解析到首格尺寸', rect.width > 0 && rect.length > 0 && rect.width <= hallAtlas.tileSize && rect.length <= hallAtlas.tileSize);

const placed = composePartialPlacement(hall, hallAtlas, { tileX0: 0, tileZ0: 0, tileX1: 0, tileZ1: 0 }, { originX: 20, originY: 14, originZ: -10 });
const direct = extractSelection(hall, { x0: rect.x0, z0: rect.z0, x1: rect.x1, z1: rect.z1 });
check('局部放置方块数+映射为空气数=选中矩形非空气数', placed.stats.placed + placed.stats.skippedAir === placed.stats.sourceNonAir && placed.stats.sourceNonAir > 0, `${placed.stats.placed} vs ${placed.stats.sourceNonAir}`);
check('局部放置不包含未选分区方块', placed.stats.sourceNonAir < hallAtlas.totals.nonAir + 1 && direct.blocks.length === placed.stats.sourceNonAir);
check('局部放置坐标已平移到目标原点范围', placed.ops.every(o => o.x >= 20 && o.x < 20 + rect.width && o.z >= -10 && o.z < -10 + rect.length));
check('局部放置 Y 按 originY 平移', placed.ops.every(o => o.y >= 14 && o.y < 14 + hall.height));
check('局部放置方块类型为有效数字 BlockType', placed.ops.every(o => typeof o.type === 'number' && o.type !== BlockType.AIR));

const clippedPlaced = composePartialPlacement(hall, hallAtlas, { tileX0: 0, tileZ0: 0, tileX1: 0, tileZ1: 0 }, { originX: 0, originY: 254, originZ: 0, maxHeight: 256 });
check('超过世界高度上限的方块被裁剪而不是越界写入', clippedPlaced.stats.clipped > 0 && clippedPlaced.ops.every(o => o.y < 256));

const mapped = composePartialPlacement(hall, hallAtlas, { tileX0: 0, tileZ0: 0, tileX1: 0, tileZ1: 0 }, { originX: 0, originY: 14, originZ: 0, mapState: () => BlockType.GLASS });
check('自定义状态映射器可注入并生效', mapped.ops.length > 0 && mapped.ops.every(o => o.type === BlockType.GLASS));

let err = '';
try { resolveTileRect(hallAtlas, { tileX0: 99, tileZ0: 99, tileX1: 99, tileZ1: 99 }); } catch (e) { err = e.message; }
check('越界/空选区返回可读错误', /选区为空/.test(err), err);

console.log(`\n结果: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);

