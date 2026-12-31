// P-blueprint-format-detect.mjs — WP36-1 真实蓝图格式识别与读取判据
import fs from 'node:fs';
import { openBlueprint, detectFormat } from '../studio/js/blueprint/blueprint-readers.js';

const SAMPLES = new URL('../../导入样本研究/', import.meta.url);
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}
async function open(name) {
  const buf = fs.readFileSync(new URL(name, SAMPLES));
  return openBlueprint(new Uint8Array(buf), name);
}

const lib = await open('great-library.schematic');
check('sponge .schem 识别', lib.format === 'sponge-schem', lib.format);
check('great-library 尺寸39×36×39', lib.width === 39 && lib.height === 36 && lib.length === 39);
const roads = await open('ROADS.schematic');
check('legacy .schematic 识别', roads.format === 'legacy-schematic', roads.format);
const ROADS_L = 1228;
check('ROADS 尺寸235×76×1228', roads.width === 235 && roads.height === 76 && roads.length === ROADS_L);
const onsen = await open('onsen10513723.schematic');
check('onsen 尺寸340×267×346', onsen.width === 340 && onsen.height === 267 && onsen.length === 346);
const hall = await open('trade-hall-large.litematic');
check('litematic 识别', hall.format === 'litematic', hall.format);
check('trade-hall 尺寸57×20×57', hall.width === 57 && hall.height === 20 && hall.length === 57);

const d1 = await detectFormat(new Uint8Array(fs.readFileSync(new URL('village-desert-cartographer.litematic', SAMPLES))), 'village-desert-cartographer.litematic');
check('检测函数识别 litematic', d1.format === 'litematic');
let badErr = '';
try { await detectFormat(new Uint8Array([1, 2, 3, 4]), 'x.txt'); } catch (e) { badErr = e.message; }
check('非法文件返回可读错误', /NBT|不支持|失败/.test(badErr), badErr);

console.log(`\n结果: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
