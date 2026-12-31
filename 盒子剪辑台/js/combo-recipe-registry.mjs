/**
 * W8-9b：组合配方目录读取（mtime 失效 + ESM 缓存破坏）。
 *
 * Node 长驻服务对动态 import() 的模块有进程内缓存；仅改文件不会因浏览器 ?v= 刷新。
 * 这里按文件 mtimeMs 缓存模块，文件变更后用带 update 查询参数的 file URL 重新导入。
 * 下划线开头的模块（如 _explain.mjs）是共享实现，不作为配方返回；坏文件跳过且不污染缓存。
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { deriveRecipeCapabilities } from './combo-recipe-capabilities.mjs?v=202612292140';

const moduleCache = new Map();

function isRecipeFile(file) {
  return file.endsWith('.mjs') && !file.startsWith('_');
}

async function loadRecipeFile(recipesDir, file) {
  const fullPath = path.join(recipesDir, file);
  const stat = fs.statSync(fullPath);
  const mtimeMs = stat.mtimeMs;
  const cached = moduleCache.get(file);
  if (cached && cached.mtimeMs === mtimeMs && cached.module) {
    return cached.module;
  }

  const baseUrl = pathToFileURL(fullPath).href;
  const url = `${baseUrl}?update=${Math.round(mtimeMs)}`;
  const mod = await import(url);
  moduleCache.set(file, { mtimeMs, module: mod });
  return mod;
}

/**
 * @returns {Promise<{recipes: Array, errors: Array<{file:string,error:string}>}>}
 */
export async function listComboRecipes(recipesDir) {
  if (!recipesDir || !fs.existsSync(recipesDir)) return { recipes: [], errors: [] };
  const files = fs.readdirSync(recipesDir).filter(isRecipeFile).sort();
  const recipes = [];
  const errors = [];

  for (const file of files) {
    try {
      const mod = await loadRecipeFile(recipesDir, file);
      const recipe = mod.default;
      if (!recipe || !recipe.id) continue;
      recipes.push({
        id: recipe.id,
        name: recipe.name || recipe.id,
        description: recipe.description || '',
        needsMembers: recipe.needsMembers || 2,
        file,
        kind: recipe.kind || 'single',
        laneCount: (recipe.kind === 'sequence')
          ? (Array.isArray(recipe.steps) ? recipe.steps.length : 0)
          : (Array.isArray(recipe.lanes) ? recipe.lanes.length : 0),
        baseLeadFraction: Number.isFinite(Number(recipe.baseLeadFraction)) ? Number(recipe.baseLeadFraction) : 0,
        ...deriveRecipeCapabilities(recipe),
      });
    } catch (error) {
      errors.push({ file, error: error?.message || String(error) });
    }
  }
  return { recipes, errors };
}

/** 测试/重启场景清空缓存。 */
export function clearRecipeRegistryCache() {
  moduleCache.clear();
}
