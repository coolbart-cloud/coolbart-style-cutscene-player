/**
 * timeline-project-host.mjs — CLI 只读时间线宿主。
 *
 * M1 边界：
 *   这里只把 parseMacroLanguage 的结果整理成 project-document 指纹合并所需的
 *   最小 host 形状（tracks / cameraTrack.nodes / subtitles），用于 inspect 诊断
 *   sidecar 能按 id/指纹匹配多少记录。
 *
 *   它不是 CutPlayer：不初始化 Three.js、不创建角色、不播放，也不能承载
 *   applyScheduleBatch 等写事务。写命令必须在后续工单中接入经过验证的宏→节点
 *   纯映射/序列化闭环，不能把本只读宿主误当成可保存的编辑态。
 */

import fs from 'node:fs/promises';

import { parseMacroLanguage } from '../js/macro-system.js?v=202612292140';
import {
  parseProjectDocument,
  mergeSchedulingSidecar,
} from '../js/interchange/project-document.mjs?v=202612292140';
import { normalizeSpeakerMap } from '../js/w8-cue-importer.mjs?v=202612292140';
import { getActionMeta } from '../js/node-registry.js?v=202612292140';
import { planLegacyIdentityMigration } from '../js/legacy-identity-migration.mjs?v=202612292140';

const MOVEMENT_TYPES = new Set([
  'walk',
  'run',
  'fly',
  'leap_fwd',
  'leap_back',
  'slide',
]);

/** 与 CutPlayer.importMacroLanguage 的 category 派生保持同一顺序。 */
function deriveActionCategory(action) {
  const type = action?.type;
  if (MOVEMENT_TYPES.has(type)) return 'movement';
  if (type === 'pose') return 'pose';

  const meta = getActionMeta(type);
  if (meta?.stance === 'attack') return 'weapon_attack';
  if (meta?.stance === 'defense') return 'weapon_defense';

  const registryCategory = meta?.category;
  if (registryCategory && registryCategory !== 'standard') return registryCategory;
  return Number(action?.intensity) > 1 ? 'exaggerated' : 'standard';
}

/** 与 CutPlayer 导入一致：宏路径字符串归一化为坐标数组，供路径指纹比较。 */
function normalizePath(path) {
  if (!path) return undefined;
  if (Array.isArray(path)) {
    return path.map((point) => Array.isArray(point) ? [...point] : point);
  }
  if (typeof path !== 'string') return path;
  return path.split(';').map((segment) =>
    segment.trim().split(',').map(Number)
  );
}

function syntheticId(prefix, index) {
  // 与 CutPlayer 运行时随机 id 刻意区分：它只能作为无 nid 时的内存占位，
  // sidecar 合并仍以语义指纹为主，不能伪装成旧工程真实 id。
  return `headless-${prefix}-${index}`;
}

/**
 * 从已解析工程文档构造只读指纹 host，并执行 sidecar 合并诊断。
 * 合并会把可恢复的稀疏字段写到内存节点上；调用方不得据此直接序列化整份时间线。
 */
export function createTimelineHostFromDocument(doc) {
  if (!doc || typeof doc.macroText !== 'string') {
    throw new Error('createTimelineHostFromDocument 需要含 macroText 的工程文档');
  }

  const macro = parseMacroLanguage(doc.macroText);
  const tracks = (macro.characters || []).map((character, characterIndex) => ({
    id: character.id,
    nodes: (character.actions || []).map((action, actionIndex) => {
      const id = action.seqGroup || action.nodeId || syntheticId(`a${characterIndex}-`, actionIndex);
      const node = {
        ...action,
        id: String(id),
        characterId: character.id,
        category: deriveActionCategory(action),
      };
      const path = normalizePath(action.path);
      if (path !== undefined) node.path = path;
      return node;
    }),
  }));

  const cameraTrack = {
    nodes: (macro.camera || []).map((camera, index) => ({
      ...camera,
      id: camera.id != null ? String(camera.id) : syntheticId('c', index),
    })),
  };

  const subtitles = (macro.subtitles || []).map((caption, index) => ({
    ...caption,
    id: caption.id != null ? String(caption.id) : syntheticId('s', index),
  }));

  const host = {
    tracks,
    cameraTrack,
    subtitles,
    dependencies: macro.dependencies || [],
    effects: macro.effects || [],
    tailDuration: macro.scene?.duration != null && macro.scene.duration > 0
      ? macro.scene.duration
      : null,
  };

  const speakerMaps = normalizeSpeakerMap(doc.state?.speakerMaps || null);
  // W8DATA-01：迁移规划必须先于 sidecar 指纹合并读取“宏重建后的原始指纹”。
  const identityMigration = planLegacyIdentityMigration(host, doc);
  let sidecarMerge = null;
  if (doc.sidecar && typeof doc.sidecar === 'object') {
    sidecarMerge = mergeSchedulingSidecar(host, doc.sidecar);
  }

  return {
    host,
    macro,
    speakerMaps,
    identityMigration,
    sidecarMerge,
    macroWarnings: Array.isArray(macro.warnings) ? macro.warnings : [],
  };
}

/** 读取并解析磁盘上的 .voxel.json；只读，不创建备份或临时文件。 */
export async function loadVoxelProject(filePath) {
  const text = await fs.readFile(filePath, 'utf8');
  const doc = parseProjectDocument(text);
  const timeline = createTimelineHostFromDocument(doc);
  return { filePath, text, doc, ...timeline };
}
