#!/usr/bin/env node
/**
 * P-w8-recipe-registry.mjs — W8-9b：配方 DTO 能力字段与 mtime 缓存失效。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const capsMod = await import(pathToFileURL(path.join(ROOT, 'js/combo-recipe-capabilities.mjs')).href);
const registryMod = await import(pathToFileURL(path.join(ROOT, 'js/combo-recipe-registry.mjs')).href);

const { deriveRecipeCapabilities, RECIPE_CAPABILITY_FIELDS } = capsMod;
const { listComboRecipes, clearRecipeRegistryCache } = registryMod;

let green = 0;
let red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ` — ${detail}` : '')); console.log('  ✗ ' + label + (detail ? ` — ${detail}` : '')); }
}

console.log('A 组 能力派生：无生产者时为 null，不硬编码布尔');
{
  const empty = deriveRecipeCapabilities({ id: 'x' });
  ok(RECIPE_CAPABILITY_FIELDS.every(k => empty[k] === null),
    'A1 旧配方缺省四个能力字段均为 null', JSON.stringify(empty));
  const explicit = deriveRecipeCapabilities({
    id: 'y',
    capabilities: { forceOtsConverge: true, spacing: 'near-ots', sequenceMode: 'shot-plan', shotPlanSupport: false },
  });
  ok(explicit.forceOtsConverge === true && explicit.spacing === 'near-ots'
    && explicit.sequenceMode === 'shot-plan' && explicit.shotPlanSupport === false,
    'A2 显式 capabilities 原样透传（含 false）');
  const w8 = deriveRecipeCapabilities({ w8: { spacing: 'far' } });
  ok(w8.spacing === 'far' && w8.forceOtsConverge === null, 'A3 兼容 w8 命名空间');
}

console.log('B 组 真实配方目录 DTO');
{
  clearRecipeRegistryCache();
  const dir = path.join(ROOT, 'js/combo-recipes');
  const { recipes, errors } = await listComboRecipes(dir);
  ok(errors.length === 0, 'B1 所有非下划线配方模块可导入', JSON.stringify(errors));
  ok(recipes.length >= 20, `B2 配方数量 >=20（实际 ${recipes.length}）`);
  const sample = recipes[0];
  ok(['id', 'name', 'description', 'needsMembers', 'file', ...RECIPE_CAPABILITY_FIELDS]
    .every(k => Object.prototype.hasOwnProperty.call(sample, k)),
    'B3 DTO 含原五字段与四个能力字段', JSON.stringify(sample));
  ok(recipes.every(r => typeof r.needsMembers === 'number'), 'B4 needsMembers 均为数字');
}

console.log('C 组 mtime 变化后缓存破坏（临时目录）');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'w8-recipe-cache-'));
  try {
    const file = path.join(tmp, 'cache_probe.mjs');
    const write = (name) => {
      fs.writeFileSync(file, `export default { id:'cache_probe', name:${JSON.stringify(name)}, needsMembers:2 };`, 'utf8');
      const future = Date.now() / 1000 + 10;
      fs.utimesSync(file, future, future);
    };
    write('v1');
    clearRecipeRegistryCache();
    const first = await listComboRecipes(tmp);
    ok(first.recipes[0]?.name === 'v1', 'C1 首次读取 v1', JSON.stringify(first.recipes));

    write('v2');
    const second = await listComboRecipes(tmp);
    ok(second.recipes[0]?.name === 'v2', 'C2 mtime 更新后不重启服务即读到 v2', JSON.stringify(second.recipes));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) console.log('失败项：\n' + fails.map(x => ' - ' + x).join('\n'));
process.exit(red ? 1 : 0);
