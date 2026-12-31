// P-blueprint-partial-import.mjs — WP36-4 选区提取：只读取选中选区块，不整图展开
import fs from 'node:fs';
import { openBlueprint } from '../studio/js/blueprint/blueprint-readers.js';
import { buildAtlas } from '../studio/js/blueprint/atlas.js';
import { extractSelection } from '../studio/js/blueprint/selection-extractor.js';

const SAMPLES = new URL('../../导入样本研究/', import.meta.url);
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

// onsen 中心 tile（tileX=1, tileZ=1）局部提取
const onsenBytes = new Uint8Array(fs.readFileSync(new URL('onsen10513723.schematic', SAMPLES)));
const onsen = await openBlueprint(onsenBytes, 'onsen10513723.schematic');
const atlas = buildAtlas(onsen);
const center = atlas.tiles.find(t => t.tileX === 1 && t.tileZ === 1);
const ex = extractSelection(onsen, { tiles: [center], tileSize: 128 });
check('中心tile提取非空气数等于atlas统计', ex.blocks.length === center.nonAir, `${ex.blocks.length} vs ${center.nonAir}`);
check('提取方块全部落在选中范围', ex.blocks.every(b => b.x >= 128 && b.x < 256 && b.z >= 128 && b.z < 256));
check('扫描格数仅限选中tile体积', ex.stats.scannedCells === 128 * 128 * onsen.height, String(ex.stats.scannedCells));
check('单tile方块数远小于整城', ex.blocks.length < onsen.totalsNonAir || ex.blocks.length < 2770852);
// 选两个tile也不越界
const two = extractSelection(onsen, { tiles: [center, atlas.tiles.find(t => t.tileX === 0 && t.tileZ === 2)], tileSize: 128 });
check('多选tile仅覆盖各自范围', two.blocks.every(b => (b.x >= 128 && b.x < 256 && b.z >= 128 && b.z < 256) || (b.x < 128 && b.z >= 256 && b.z < 340)));

// litematic 局部矩形
const hall = await openBlueprint(new Uint8Array(fs.readFileSync(new URL('trade-hall-large.litematic', SAMPLES))), 'trade-hall-large.litematic');
const exHall = extractSelection(hall, { x0: 0, z0: 0, x1: 32, z1: 32 });
check('litematic局部提取非空', exHall.blocks.length > 0);
check('litematic局部提取全部在32×32范围', exHall.blocks.every(b => b.x < 32 && b.z < 32));

// 空选区报错
let err = '';
try { extractSelection(onsen, { tiles: [] }); } catch (e) { err = e.message; }
check('空选区返回可读错误', /选区为空/.test(err), err);

// 固定外部地皮 400×400，单次地图切分窗口 200×200；预览格 100 让 2×2 恰好等于 200×200
import { STUDIO_MAX_BOUNDS, STUDIO_MAX_SIZE, STUDIO_PLOT_SIZE, STUDIO_PLOT_BOUNDS, PREVIEW_TILE_SIZE, clipPlacementToBounds, composePartialPlacement, stepTileSelection, resolveTileRect } from '../studio/js/blueprint-partial.js';
import { fixedPlotBounds, computeDynamicPlotBounds, boundsSize, clampBoundsToPlot } from '../studio/js/studio-plot.js';
import { computeExpansionBounds } from '../studio/js/ground-expander.js';
check('固定影棚地皮为居中 400×400', STUDIO_PLOT_SIZE === 400 && STUDIO_PLOT_BOUNDS.minX === -200 && STUDIO_PLOT_BOUNDS.maxX === 199 && STUDIO_PLOT_BOUNDS.minZ === -200 && STUDIO_PLOT_BOUNDS.maxZ === 199 && boundsSize(fixedPlotBounds()).columns === STUDIO_PLOT_SIZE * STUDIO_PLOT_SIZE);
check('最大边界常量对齐固定 400 地皮', STUDIO_MAX_BOUNDS.minX === -200 && STUDIO_MAX_BOUNDS.maxX === 199 && STUDIO_MAX_BOUNDS.minZ === -200 && STUDIO_MAX_BOUNDS.maxZ === 199);
check('预览格 100×100 两格刚好 200×200 单次窗口', PREVIEW_TILE_SIZE === 100 && PREVIEW_TILE_SIZE * 2 === STUDIO_MAX_SIZE && STUDIO_MAX_SIZE === 200);
const dyn = computeDynamicPlotBounds(20, 10, 5, 7);
check('自建建筑动态地皮=长宽×3且建筑居中1/9', dyn.minX === -15 && dyn.maxX === 44 && dyn.minZ === -3 && dyn.maxZ === 26 && boundsSize(dyn).width === 60 && boundsSize(dyn).length === 30);
const dynBig = computeDynamicPlotBounds(300, 100, 0, 0);
check('动态地皮夹取在固定400×400内', dynBig.minX === -200 && dynBig.maxX === 199 && dynBig.minZ === -100 && dynBig.maxZ === 199 && boundsSize(dynBig).width === 400 && boundsSize(dynBig).length === 300);
let clampErr = '';
try { clampBoundsToPlot({ minX: 300, maxX: 350, minZ: 300, maxZ: 350 }); } catch (e) { clampErr = e.message; }
check('完全超出固定地皮的旧范围报错', /完全超出/.test(clampErr), clampErr);
const exp30 = computeExpansionBounds(10, 10, 0, 0, null);
check('自建建筑地皮按当前占地计算为30×30', exp30.minX === -10 && exp30.maxX === 19 && exp30.minZ === -10 && exp30.maxZ === 19);
check('当前地皮与建筑匹配时不再重复扩展', computeExpansionBounds(10, 10, 0, 0, exp30) === null);
const expShrink = computeExpansionBounds(4, 4, 0, 0, exp30);
check('新建筑更小/移位时按新占地重算（可缩，不并集旧地皮）', !!expShrink && expShrink.minX === -4 && expShrink.maxX === 7 && expShrink.minZ === -4 && expShrink.maxZ === 7, JSON.stringify(expShrink));
const fakePlaced = {
  ops: [
    { x: 180, y: 20, z: 190, type: 1 }, { x: 199, y: 20, z: 199, type: 2 },
    { x: 200, y: 20, z: 195, type: 3 }, { x: 180, y: 20, z: 200, type: 4 },
  ],
  stats: { placed: 4, clipped: 0 },
  bounds: { originX: 180, originY: 14, originZ: 190, width: 100, height: 50, length: 100 },
};
const clipped = clipPlacementToBounds(fakePlaced, STUDIO_MAX_BOUNDS);
check('越界矩形按交集截取尺寸', clipped.bounds.originX === 180 && clipped.bounds.originZ === 190 && clipped.bounds.width === 20 && clipped.bounds.length === 10, JSON.stringify(clipped.bounds));
check('越界方块被剔除且计数准确', clipped.ops.length === 2 && clipped.stats.clippedByBounds === 2 && clipped.ops.every(o => o.x <= 199 && o.z <= 199));
let boundErr = '';
try { clipPlacementToBounds({ ...fakePlaced, bounds: { originX: 250, originZ: 0, width: 10, length: 10, height: 1, originY: 14 } }); } catch (e) { boundErr = e.message; }
check('完全越界目标报可读错误', /最大边界.*400×400/.test(boundErr), boundErr);

// 全选 300×300 但目标只容纳 120×120：compose 应先按边界求交集，只扫描界内源体素
const synthTiles = [];
for (let tz = 0; tz < 3; tz++) for (let tx = 0; tx < 3; tx++) synthTiles.push({ tileX: tx, tileZ: tz, x0: tx * 100, x1: Math.min(300, (tx + 1) * 100), z0: tz * 100, z1: Math.min(300, (tz + 1) * 100), nonAir: 0, runs: 0, estBytes: 0 });
const synthAtlas = { cols: 3, rows: 3, tiles: synthTiles };
let typeAtCalls = 0;
const synthBp = { width: 300, height: 1, length: 300, typeAt: (x, y, z) => { typeAtCalls++; return (x % 2 === 0 && z % 2 === 0) ? 'minecraft:stone' : 'minecraft:air'; } };
const limited = composePartialPlacement(synthBp, synthAtlas, { tileX0: 0, tileZ0: 0, tileX1: 2, tileZ1: 2 }, { originX: 80, originY: 14, originZ: 80, maxBounds: STUDIO_MAX_BOUNDS, maxHeight: 64, mapState: () => 1 });
check('越界全选只扫描固定地皮界内 120×120 源体素', typeAtCalls === 120 * 120 && limited.bounds.width === 120 && limited.bounds.length === 120 && limited.stats.boundsClipped === true, `calls=${typeAtCalls} bounds=${JSON.stringify(limited.bounds)}`);
check('边界内放置坐标不越界', limited.ops.every(o => o.x >= 80 && o.x <= 199 && o.z >= 80 && o.z <= 199));

// 地图式连续窗口：sourceRect 任意源矩形；居中原点放满 200×200 时不裁切，只扫描窗口内 200×200
typeAtCalls = 0;
const winPlaced = composePartialPlacement(synthBp, synthAtlas, null, {
  sourceRect: { x0: 50, z0: 80, width: 200, length: 200 },
  originX: -100, originY: 14, originZ: -100, maxBounds: STUDIO_MAX_BOUNDS, maxHeight: 64, mapState: () => 1,
});
check('连续窗口 sourceRect 只扫 200×200 且不裁切', typeAtCalls === 200 * 200 && winPlaced.stats.sourceX0 === 50 && winPlaced.stats.sourceZ0 === 80 && winPlaced.stats.boundsClipped === false && winPlaced.bounds.width === 200 && winPlaced.bounds.length === 200, `calls=${typeAtCalls} stats=${JSON.stringify(winPlaced.stats)} bounds=${JSON.stringify(winPlaced.bounds)}`);
check('连续窗口落点完整覆盖 200×200 窗口', winPlaced.bounds.originX === -100 && winPlaced.bounds.originZ === -100 && winPlaced.ops.every(o => o.x >= -100 && o.x <= 99 && o.z >= -100 && o.z <= 99));
const winClip = composePartialPlacement(synthBp, synthAtlas, null, {
  sourceRect: { x0: 50, z0: 80, width: 200, length: 200 },
  originX: 150, originY: 14, originZ: 150, maxBounds: STUDIO_MAX_BOUNDS, maxHeight: 64, mapState: () => 1,
});
check('窗口原点手动越出400地皮时只截取界内 50×50', winClip.stats.boundsClipped === true && winClip.bounds.width === 50 && winClip.bounds.length === 50 && winClip.stats.sourceX0 === 50 && winClip.stats.sourceZ0 === 80, `bounds=${JSON.stringify(winClip.bounds)} stats=${JSON.stringify(winClip.stats)}`);
check('Atlas 记录非空气 Y 范围用于自动贴地', Number.isFinite(atlas.totals.minY) && Number.isFinite(atlas.totals.maxY) && atlas.totals.minY <= atlas.totals.maxY, JSON.stringify(atlas.totals));

// 两次点击拉矩形状态机：第一次落起点，第二次才扩成矩形；第三下另起新框（修单 tile 永远选不成大区域）
const sel1 = stepTileSelection(null, { tileX: 0, tileZ: 0 });
check('首次点击进入拉框态并落到起点', sel1.start.tileX === 0 && sel1.start.tileZ === 0 && sel1.end.tileX === 0 && sel1.end.tileZ === 0 && sel1.selecting === true, JSON.stringify(sel1));
const sel2 = stepTileSelection(sel1, { tileX: 1, tileZ: 2 });
check('第二次点击扩成跨分区矩形并结束拉框', sel2.start.tileX === 0 && sel2.start.tileZ === 0 && sel2.end.tileX === 1 && sel2.end.tileZ === 2 && sel2.selecting === false, JSON.stringify(sel2));
check('两次点击矩形覆盖 onsen 两列三行（X0–255 / Z0–345）', (() => { const r = resolveTileRect(atlas, { tileX0: sel2.start.tileX, tileZ0: sel2.start.tileZ, tileX1: sel2.end.tileX, tileZ1: sel2.end.tileZ }); return r.x0 === 0 && r.x1 === 256 && r.z0 === 0 && r.z1 === 346 && r.width === 256 && r.length === 346; })());
const sel3 = stepTileSelection(sel2, { tileX: 1, tileZ: 3 });
check('完成后第三次点击另起新选区', sel3.start.tileX === 1 && sel3.start.tileZ === 3 && sel3.end.tileX === 1 && sel3.end.tileZ === 3 && sel3.selecting === true, JSON.stringify(sel3));

console.log(`\n结果: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);