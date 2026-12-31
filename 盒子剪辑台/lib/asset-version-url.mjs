/**
 * asset-version-url.mjs —— 判据 / 工具共享的版本化模块 URL 底座。
 *
 * 为什么需要它：
 *   Node ESM 按解析后的完整 URL（含 query）区分模块实例。仓库全站模块引用统一带
 *   `?v=<asset-version.json.v>`；如果判据用 pathToFileURL(...).href 或 new URL(...)
 *   直接动态加载模块却不带同一个戳，就会出现“同一份源码在 Node 里被载成两个实例”，
 *   表现为导出函数 === 失败、单例/adapter 不共享、状态互相看不见（WP14-H 实测）。
 *
 * 约定：
 *   - 新判据动态加载项目内 .js/.mjs 时，优先用 versionedFileUrl()/importVersioned()；
 *   - 已有判据若保留自己的 helper，helper 内部也应调用 versionedFileUrl() 或 withAssetVersion()；
 *   - 版本真源只读 asset-version.json，不要在各处复制版本号。
 */
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const ASSET_VERSION = JSON.parse(
  readFileSync(resolve(PROJECT_ROOT, 'asset-version.json'), 'utf8')
).v;

/** 给已有模块 URL 追加当前真源 ?v=；已有 v= 时原样返回，避免重复。 */
export function withAssetVersion(href) {
  if (/[?&]v=/.test(href)) return href;
  const hashAt = href.indexOf('#');
  const base = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const hash = hashAt >= 0 ? href.slice(hashAt) : '';
  return base + (base.includes('?') ? '&' : '?') + 'v=' + ASSET_VERSION + hash;
}

/** 把项目相对路径（或绝对路径、file URL）变成带当前版本戳的模块 URL。 */
export function versionedFileUrl(target, base = PROJECT_ROOT) {
  if (typeof target === 'string' && target.startsWith('file:')) return withAssetVersion(target);
  const abs = isAbsolute(target) ? target : resolve(base, target);
  return withAssetVersion(pathToFileURL(abs).href);
}

/** 动态导入项目模块并自动带当前版本戳。 */
export function importVersioned(target, base = PROJECT_ROOT) {
  return import(versionedFileUrl(target, base));
}