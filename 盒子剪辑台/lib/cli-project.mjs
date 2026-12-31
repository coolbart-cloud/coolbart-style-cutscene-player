/**
 * cli-project.mjs — `.voxel.json` 工程容器的只读检查内核。
 *
 * 定位：
 *   现有 `doc` 命令面向 `.macro` 宏文本行级编辑；本模块面向 `.voxel.json`
 *   工程文档容器，负责 project inspect / validate / timeline stats。
 *
 * 边界（M1）：
 *   · 只读。不写工程、不做身份迁移、不执行调度事务。
 *   · 不实例化依赖 DOM/Three.js 的 CutPlayer。
 *   · 统计来自 parseProjectDocument + parseMacroLanguage + 稀疏 sidecar，
 *     不把解析器警告伪装成写盘失败。
 */

import {
  parseProjectDocument,
  PROJECT_FILE_EXT,
  PROJECT_SIDECAR_SCHEMA,
} from '../js/interchange/project-document.mjs?v=202612292140';
import { createTimelineHostFromDocument } from './timeline-project-host.mjs?v=202612292140';
import { LEGACY_IDENTITY_MIGRATION_SCHEMA } from '../js/legacy-identity-migration.mjs?v=202612292140';

export const PROJECT_CLI_SCHEMA = 'voxel.cli-project-result/v1';

const asArray = (value) => Array.isArray(value) ? value : [];
const isGroupNode = (node) => {
  const type = String(node?.type || '').toLowerCase();
  return type === 'group' || type === 'converge';
};
const hasNonEmpty = (value) => value !== undefined && value !== null && String(value).trim() !== '';

function countMacro(macro) {
  const characters = asArray(macro?.characters);
  const camera = asArray(macro?.camera);
  const subtitles = asArray(macro?.subtitles);
  const dependencies = asArray(macro?.dependencies);
  const effects = asArray(macro?.effects);

  let actions = 0;
  let actionConvergeIds = 0;
  for (const character of characters) {
    const nodes = asArray(character?.actions ?? character?.nodes);
    actions += nodes.length;
    for (const node of nodes) {
      if (hasNonEmpty(node?.convergeId)) actionConvergeIds += 1;
    }
  }

  let groupCount = 0;
  let groupWithConvergeId = 0;
  let groupWithoutConvergeId = 0;
  let cameraConvergeIds = 0;
  for (const node of camera) {
    if (hasNonEmpty(node?.convergeId)) cameraConvergeIds += 1;
    if (isGroupNode(node)) {
      groupCount += 1;
      if (hasNonEmpty(node.convergeId)) groupWithConvergeId += 1;
      else groupWithoutConvergeId += 1;
    }
  }

  return {
    characters: characters.length,
    actions,
    cameraNodes: camera.length,
    groupNodes: groupCount,
    subtitles: subtitles.length,
    dependencies: dependencies.length,
    effects: effects.length,
    identity: {
      actionConvergeIds,
      cameraConvergeIds,
      groupWithConvergeId,
      groupWithoutConvergeId,
    },
  };
}

function countSidecar(sidecar) {
  if (!sidecar || typeof sidecar !== 'object') {
    return {
      present: false,
      schema: null,
      nodes: 0,
      cameraNodes: 0,
      captions: 0,
      captionCueLinks: 0,
      captionShotPlanLinks: 0,
      nodeConvergeIds: 0,
      cameraStepKeys: 0,
    };
  }

  const nodes = asArray(sidecar.nodes);
  const cameraNodes = asArray(sidecar.cameraNodes);
  const captions = asArray(sidecar.captions);

  return {
    present: true,
    schema: sidecar.schema || null,
    version: sidecar.version ?? null,
    nodes: nodes.length,
    cameraNodes: cameraNodes.length,
    captions: captions.length,
    captionCueLinks: captions.filter((item) => asArray(item?.sourceCueIds).length > 0).length,
    captionShotPlanLinks: captions.filter((item) => hasNonEmpty(item?.shotPlanId)).length,
    nodeConvergeIds: nodes.filter((item) => hasNonEmpty(item?.convergeId)).length,
    cameraStepKeys: cameraNodes.filter((item) => hasNonEmpty(item?.seqStepKey)).length,
  };
}

function summarizeSpeakerMaps(maps) {
  const scopes = Object.entries(maps?.byConvergence || {}).map(([scope, mapping]) => ({
    scope,
    speakers: Object.keys(mapping || {}).length,
  }));
  return {
    schema: maps?.schema || 'voxel.speaker-map/v1',
    globalSpeakers: Object.keys(maps?.global || {}).length,
    scopes,
  };
}

export function summarizeSidecarMerge(merge) {
  if (!merge) return null;
  return {
    matchedNodes: merge.matchedNodes,
    matchedNodesById: merge.matchedNodesById,
    matchedNodesByFingerprint: merge.matchedNodesByFingerprint,
    matchedCameraNodes: merge.matchedCameraNodes,
    matchedCameraNodesById: merge.matchedCameraNodesById,
    matchedCameraNodesByFingerprint: merge.matchedCameraNodesByFingerprint,
    matchedCaptions: merge.matchedCaptions,
    assignedFields: merge.assignedFields,
    missingNodeIds: merge.missingNodeIds,
    missingCameraNodeIds: merge.missingCameraNodeIds,
    missingCaptionFingerprints: merge.missingCaptionFingerprints,
    // WP09-F：WP09-D 冲突诊断必须贯穿只读投影，不能在内核返回后被白名单裁掉。
    onConflict: merge.onConflict ?? null,
    conflictCount: merge.conflictCount ?? (Array.isArray(merge.conflicts) ? merge.conflicts.length : 0),
    conflicts: Array.isArray(merge.conflicts) ? merge.conflicts : [],
    droppedSidecarNodeIds: Array.isArray(merge.droppedSidecarNodeIds) ? merge.droppedSidecarNodeIds : [],
    warnings: merge.warnings,
  };
}

function summarizeIdentityMigration(migration) {
  if (!migration) return null;
  return {
    schema: migration.schema || LEGACY_IDENTITY_MIGRATION_SCHEMA,
    phase: migration.phase || 'plan-only',
    documentVersion: migration.documentVersion ?? 1,
    migrationChain: migration.migrationChain || [],
    counts: migration.counts || {},
    convergePromotions: migration.convergePromotions || [],
    ambiguous: migration.ambiguous || [],
    unmatchedSidecar: migration.unmatchedSidecar || [],
    parentRelationsUnknown: migration.parentRelationsUnknown || [],
  };
}

function validateSidecarShape(doc, errors, warnings) {
  if (doc.sidecar == null) return;
  const sidecar = doc.sidecar;
  if (typeof sidecar !== 'object' || Array.isArray(sidecar)) {
    errors.push({ code: 'SIDECAR_INVALID_SHAPE', message: 'sidecar 必须是对象' });
    return;
  }
  if (sidecar.schema && sidecar.schema !== PROJECT_SIDECAR_SCHEMA) {
    warnings.push({
      code: 'SIDECAR_SCHEMA_UNKNOWN',
      message: `sidecar schema 为 ${String(sidecar.schema)}，当前识别 ${PROJECT_SIDECAR_SCHEMA}`,
    });
  }
  for (const key of ['nodes', 'cameraNodes', 'captions']) {
    if (sidecar[key] !== undefined && !Array.isArray(sidecar[key])) {
      errors.push({ code: 'SIDECAR_FIELD_NOT_ARRAY', message: `sidecar.${key} 必须是数组` });
    }
  }
}

/**
 * 检查工程文本。不抛异常；所有可预期错误进入 result.errors。
 * @returns {{code:number, stdout:string, stderr:string, result:object}}
 */
export function inspectProjectText(text, options = {}) {
  const asJson = options.json !== false;
  const errors = [];
  const warnings = [];
  let doc = null;
  let timeline = null;

  try {
    doc = parseProjectDocument(text);
  } catch (error) {
    errors.push({
      code: error.code || 'PROJECT_PARSE_FAILED',
      message: error.message || String(error),
    });
  }

  if (doc) {
    validateSidecarShape(doc, errors, warnings);
    const sidecarShapeInvalid = errors.some((error) => String(error.code).startsWith('SIDECAR_'));
    if (!sidecarShapeInvalid) {
      try {
        timeline = createTimelineHostFromDocument(doc);
        for (const warning of timeline.macroWarnings) {
          warnings.push({
            code: 'MACRO_WARNING',
            message: typeof warning === 'string' ? warning : (warning?.message || warning?.code || '宏解析警告'),
          });
        }
        for (const message of timeline.sidecarMerge?.warnings || []) {
          warnings.push({ code: 'SIDECAR_MERGE_WARNING', message });
        }
      } catch (error) {
        errors.push({
          code: 'MACRO_PARSE_FAILED',
          message: error.message || String(error),
        });
      }
    }
  }

  const macro = timeline?.macro || null;
  const macroCounts = macro ? countMacro(macro) : null;
  const sidecarCounts = doc ? countSidecar(doc.sidecar) : countSidecar(null);
  const sidecarMerge = summarizeSidecarMerge(timeline?.sidecarMerge);
  const identityMigration = summarizeIdentityMigration(timeline?.identityMigration);
  const speakers = timeline ? summarizeSpeakerMaps(timeline.speakerMaps) : null;
  const format = doc?.format ? {
    filmAspect: doc.format.filmAspect ?? null,
    exchangeFps: doc.format.exchangeFps ?? null,
    exportWidth: doc.format.exportWidth ?? null,
    exportHeight: doc.format.exportHeight ?? null,
  } : null;

  if (macroCounts?.identity.groupWithoutConvergeId) {
    warnings.push({
      code: 'LEGACY_GROUP_WITHOUT_CONVERGE_ID',
      message: `${macroCounts.identity.groupWithoutConvergeId} 个汇流/步骤组缺少 convergeId；检查命令只读，不会改写工程文件。`,
    });
  }

  if (identityMigration?.counts?.ambiguous) {
    warnings.push({
      code: 'LEGACY_IDENTITY_AMBIGUOUS',
      message: `${identityMigration.counts.ambiguous} 项旧身份指纹存在多候选或冲突；迁移规划不自动猜配。`,
    });
  }

  if (identityMigration?.counts?.parentRelationsUnknown) {
    warnings.push({
      code: 'LEGACY_PARENT_RELATION_UNKNOWN',
      message: `${identityMigration.counts.parentRelationsUnknown} 个 converge 引用缺少可证明的根组父子关系；未自动建立链接。`,
    });
  }

  const result = {
    ok: errors.length === 0,
    schema: PROJECT_CLI_SCHEMA,
    command: options.command || 'project.inspect',
    fileExt: PROJECT_FILE_EXT,
    project: doc ? {
      schema: doc.schema,
      version: doc.version,
      name: doc.name || null,
      createdAt: doc.createdAt || null,
      macroChars: doc.macroText.length,
    } : null,
    format,
    macro: macroCounts,
    sidecar: sidecarCounts,
    sidecarMerge,
    identityMigration,
    speakerMaps: speakers,
    errors,
    warnings,
  };

  return formatResult(result, asJson);
}

/**
 * 校验工程。当前与 inspect 使用同一解析边界，但输出命令名为 project.validate，
 * 且只有结构性错误使退出码为 1；宏解析警告不自动视为失败。
 */
export function validateProjectText(text, options = {}) {
  const res = inspectProjectText(text, { ...options, command: 'project.validate' });
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    return { code: 1, stdout: '', stderr: res.stderr || '工程校验失败：结果序列化异常\n' };
  }
  parsed.command = 'project.validate';
  parsed.valid = parsed.ok;
  const stdout = options.json === false ? formatHuman(parsed) : JSON.stringify(parsed, null, 2);
  return { code: parsed.valid ? 0 : 1, stdout: stdout + '\n', stderr: '' };
}

function formatResult(result, asJson) {
  const stdout = asJson ? JSON.stringify(result, null, 2) : formatHuman(result);
  return {
    code: result.ok ? 0 : 1,
    stdout: stdout + '\n',
    stderr: '',
    result,
  };
}

function formatHuman(r) {
  if (!r.project) {
    const lines = ['工程检查失败：'];
    for (const e of r.errors) lines.push(`  [${e.code}] ${e.message}`);
    return lines.join('\n');
  }

  const lines = [
    `工程：${r.project.name || '(未命名)'} (${r.project.schema} v${r.project.version})`,
    `宏文本：${r.project.macroChars} 字符`,
  ];

  if (r.format) {
    lines.push(`格式：画幅 ${r.format.filmAspect ?? '?'}，交换 fps ${r.format.exchangeFps ?? '?'}，导出尺寸 ${r.format.exportWidth ?? 'null'}×${r.format.exportHeight ?? 'null'}`);
  }

  if (r.macro) {
    const m = r.macro;
    lines.push(`时间线：角色 ${m.characters} / 动作 ${m.actions} / 镜头 ${m.cameraNodes} / 组 ${m.groupNodes} / 字幕 ${m.subtitles} / 依赖 ${m.dependencies}`);
    lines.push(`身份：相机 convergeId ${m.identity.cameraConvergeIds}，动作 convergeId ${m.identity.actionConvergeIds}，组稳定 id ${m.identity.groupWithConvergeId}/${m.groupNodes}`);
  }

  if (r.sidecar.present) {
    const s = r.sidecar;
    lines.push(`Sidecar：动作 ${s.nodes} / 相机 ${s.cameraNodes} / 字幕 ${s.captions}；cue 链接 ${s.captionCueLinks}，ShotPlan 链接 ${s.captionShotPlanLinks}，步骤键 ${s.cameraStepKeys}`);
    const m = r.sidecarMerge;
    if (m) {
      lines.push(`Sidecar 匹配：动作 ${m.matchedNodes}（id ${m.matchedNodesById}/指纹 ${m.matchedNodesByFingerprint}），相机 ${m.matchedCameraNodes}（id ${m.matchedCameraNodesById}/指纹 ${m.matchedCameraNodesByFingerprint}），字幕 ${m.matchedCaptions}，回填字段 ${m.assignedFields}`);
      const missing = m.missingNodeIds.length + m.missingCameraNodeIds.length + m.missingCaptionFingerprints.length;
      if (missing) lines.push(`Sidecar 未匹配：动作 ${m.missingNodeIds.length} / 相机 ${m.missingCameraNodeIds.length} / 字幕 ${m.missingCaptionFingerprints.length}`);
      if (m.conflictCount > 0) {
        lines.push(`Sidecar 时序冲突：${m.conflictCount} 个节点宏时序相对调度数据漂移（策略 ${m.onConflict || 'report-only'}）；详见 --json sidecarMerge.conflicts`);
      }
    }
  } else {
    lines.push('Sidecar：无');
  }

  if (r.identityMigration) {
    const m = r.identityMigration.counts || {};
    lines.push(`身份迁移：可提升组 ${m.convergePromotions || 0}，指纹匹配 ${m.fingerprintMatches || 0}，歧义 ${m.ambiguous || 0}，未匹配 sidecar ${m.unmatchedSidecar || 0}，父子关系待证 ${m.parentRelationsUnknown || 0}`);
  }

  if (r.speakerMaps) {
    const scopes = r.speakerMaps.scopes.map((s) => `${s.scope}:${s.speakers}`).join(', ');
    lines.push(`说话人映射：global ${r.speakerMaps.globalSpeakers}；作用域 ${scopes || '无'}`);
  }

  if (r.warnings.length) {
    lines.push('警告：');
    for (const w of r.warnings) lines.push(`  [${w.code}] ${w.message}`);
  }
  if (r.errors.length) {
    lines.push('错误：');
    for (const e of r.errors) lines.push(`  [${e.code}] ${e.message}`);
  }

  return lines.join('\n');
}

export function projectCommandHelp() {
  return [
    'project inspect <file.voxel.json> [--json]   读取工程容器并输出统计/诊断',
    'project validate <file.voxel.json> [--json]  校验工程 JSON、schema、宏入口和 sidecar 形状',
    'timeline stats <file.voxel.json> [--json]    project inspect 的时间线统计别名',
  'timeline describe <file> [--json] [--track --kind]  逐节点时间/播放策略只读清单（见 timeline describe --help）',
    'project serve                                JSON-lines 工程长会话（stdin/stdout，AI/编辑器共用）',
  ].join('\n');
}
