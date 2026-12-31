// P-blueprint-atlas.mjs — WP36-2 真实样本分区索引与俯视缩略图判据
import fs from 'node:fs';
import { openBlueprint } from '../studio/js/blueprint/blueprint-readers.js';
import { buildAtlas, colorForType } from '../studio/js/blueprint/atlas.js';

const SAMPLES = new URL('../../导入样本研究/', import.meta.url);
const EXPECT_ROADS_NONAIR = 350540;
const EXPECT_ONSEN_NONAIR = 2770852;
const EXPECT_HALL_NONAIR = 11461;
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}
async function atlasOf(name, opts = {}) {
  const bp = await openBlueprint(new Uint8Array(fs.readFileSync(new URL(name, SAMPLES))), name);
  return { bp, atlas: buildAtlas(bp, opts) };
}

// ROADS：细长非 128 整数倍，验证多 tile 与尾块
const { atlas: roads } = await atlasOf('ROADS.schematic');
check('ROADS tile网格2列×10行', roads.cols === 2 && roads.rows === 10, `${roads.cols}×${roads.rows}`);
const ROADS_LEN = 1228;
check('ROADS 尾块尺寸正确', roads.tiles[1].x1 === 235 && roads.tiles[roads.tiles.length - 1].z1 === ROADS_LEN);
check('ROADS 非空气总数一致', roads.totals.nonAir === EXPECT_ROADS_NONAIR, String(roads.totals.nonAir));
check('ROADS RLE段数约33万', roads.totals.runs > 300000, String(roads.totals.runs));
check('ROADS 预估存档超localStorage', roads.totals.estJsonBytes > 4 * 1024 * 1024, String(roads.totals.estJsonBytes));
check('ROADS 缩略图存在', roads.preview.pixels.length === roads.preview.width * roads.preview.height);
check('ROADS 顶层材质图例含语义材质与六位色', roads.preview.legend.some(m => m.label === '草地') && roads.preview.legend.some(m => m.label === '白羊毛') && roads.preview.legend.every(m => /^#[0-9a-f]{6}$/i.test(m.color)), JSON.stringify(roads.preview.legend.slice(0, 3)));
check('ROADS 高度阴影数组完整且产生差异', Array.isArray(roads.preview.shadedPixels) && roads.preview.shadedPixels.length === roads.preview.pixels.length && roads.preview.heightRange > 0 && roads.preview.shadedPixels.some((c, i) => c !== roads.preview.pixels[i]));
check('legacy 数字ID按映射语义着色', colorForType(12) === '#d8c58a' && colorForType(2) === '#5fa84a' && colorForType(1) === '#8a8a8a');
check('litematic 字符串名称按语义着色', colorForType('minecraft:jungle_slab') === '#b07a45' && colorForType('minecraft:stone_bricks') === '#8c929a' && colorForType('minecraft:red_wool') === '#b54a44');

// onsen：真实 3×3 分区图
const { atlas: onsen } = await atlasOf('onsen10513723.schematic');
check('onsen tile网格3×3', onsen.cols === 3 && onsen.rows === 3, `${onsen.cols}×${onsen.rows}`);
check('onsen 非空气总数一致', onsen.totals.nonAir === EXPECT_ONSEN_NONAIR, String(onsen.totals.nonAir));
check('onsen 预估存档约10MB', onsen.totals.estJsonBytes > 9 * 1024 * 1024, String(onsen.totals.estJsonBytes));
check('onsen 各tile非空气求和等于总数', onsen.tiles.reduce((s, t) => s + t.nonAir, 0) === onsen.totals.nonAir);
check('onsen 存在非空tile', onsen.tiles.some(t => t.nonAir > 0));
check('onsen 索引结果是可JSON序列化Atlas', JSON.stringify(onsen).length > 1000);

// trade-hall-large litematic
const { atlas: hall } = await atlasOf('trade-hall-large.litematic');
check('trade-hall 非空气总数一致', hall.totals.nonAir === EXPECT_HALL_NONAIR, String(hall.totals.nonAir));
check('trade-hall 单tile网格1×1', hall.cols === 1 && hall.rows === 1);
check('trade-hall 预估存档较小', hall.totals.estJsonBytes < 512 * 1024, String(hall.totals.estJsonBytes));

// 均一顶层（如 Delta 这类顶层全沙、无高差）：应明确产出 uniformTop 与单一材质图例，而不是误报成空预览
const sandBp = {
  format: 'legacy-schematic', width: 64, height: 5, length: 64, origin: { x: 0, y: 0, z: 0 },
  typeAt: (x, y, z) => y === 0 ? 2 : (y <= 4 ? 12 : null),
};
const sandAtlas = buildAtlas(sandBp, { tileSize: 16, previewSize: 16 });
check('均一顶层产出 uniformTop 与单一材质图例', sandAtlas.preview.uniformTop === true && sandAtlas.preview.heightRange === 0 && sandAtlas.preview.legend.length === 1 && sandAtlas.preview.legend[0].label === '沙子' && sandAtlas.preview.legend[0].pct === 100);
check('均一顶层仍输出完整非空画布像素', sandAtlas.preview.shadedPixels.length === sandAtlas.preview.width * sandAtlas.preview.height && sandAtlas.preview.shadedPixels.every(c => c === '#d8c58a'));

console.log(`\n结果: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);

