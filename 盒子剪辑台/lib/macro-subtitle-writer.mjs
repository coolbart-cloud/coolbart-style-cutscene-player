/**
 * macro-subtitle-writer.mjs — 字幕段行级 upsert 与 caption sidecar 更新。
 *
 * 为什么不整篇 macroToLanguage：
 *   CLI 导入 SRT 只应改动 [字幕] 数据行；场景、镜头、人物、依赖、特效、注释和
 *   空行应保持原文本。本模块按解析器同一过滤口径定位字幕行，更新命中行并追加新行。
 *
 * 边界：
 *   不处理删除字幕；不重排其他段；不把 sourceCueIds 等 W8 字段塞进宏文本，
 *   这些字段继续写入工程 sidecar。
 */

import {
  parseSubtitleLine,
  serializeSubtitleLine,
} from '../js/macro-system.js?v=202612292140';
import {
  PROJECT_SIDECAR_SCHEMA,
  captionFingerprint,
} from '../js/interchange/project-document.mjs?v=202612292140';

function findSubtitleSection(lines) {
  let start = -1;
  let end = lines.length;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = String(lines[i] || '').trim();
    if (!(trimmed.startsWith('[') && trimmed.endsWith(']'))) continue;
    const title = trimmed.slice(1, -1).trim();

    if (title === '字幕') {
      start = i;
      end = lines.length;
      for (let j = i + 1; j < lines.length; j += 1) {
        const next = String(lines[j] || '').trim();
        if (next.startsWith('[') && next.endsWith(']')) {
          end = j;
          break;
        }
      }
      break;
    }
  }

  return { start, end };
}

function isIgnoredMacroLine(line) {
  const trimmed = String(line || '').trim();
  return !trimmed || trimmed.startsWith('//');
}

function collectSubtitleDataIndexes(lines, start, end) {
  const indexes = [];
  for (let i = start + 1; i < end; i += 1) {
    if (isIgnoredMacroLine(lines[i])) continue;
    if (parseSubtitleLine(String(lines[i]).trim())) indexes.push(i);
  }
  return indexes;
}

function sourceCueIdsOf(caption) {
  return Array.isArray(caption?.sourceCueIds) ? caption.sourceCueIds.map(String) : [];
}

function sameCueIdentity(oldRecord, caption) {
  const oldIds = sourceCueIdsOf(oldRecord);
  const nextIds = sourceCueIdsOf(caption);
  if (oldIds.length && nextIds.some((id) => oldIds.includes(id))) return true;

  if (oldRecord?.fingerprint && caption) {
    return oldRecord.fingerprint === captionFingerprint(caption);
  }
  return false;
}

/**
 * 将 planCueImport 生成的操作应用到宏文本和内存字幕数组。
 *
 * @param {string} macroText 原宏文本
 * @param {object} host createTimelineHostFromDocument 生成的只读 host（本函数会更新 subtitles）
 * @param {object} plan planCueImport 结果
 * @returns {{ok:true, macroText:string, added:number, updated:number, rejected:Array, lineCount:number}}
 */
export function applyCuePlanToMacroText(macroText, host, plan) {
  const text = String(macroText || '');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const { start, end } = findSubtitleSection(lines);
  const dataIndexes = start >= 0 ? collectSubtitleDataIndexes(lines, start, end) : [];

  const subtitles = Array.isArray(host?.subtitles) ? host.subtitles : [];
  const tailDuration = Number(host?.tailDuration);
  const hasTail = Number.isFinite(tailDuration) && tailDuration > 0;

  const rejected = [];
  const appendedLines = [];
  let added = 0;
  let updated = 0;

  const findTargetIndex = (operation) => {
    if (operation.existingId != null) {
      const byId = subtitles.findIndex((item) => String(item.id) === String(operation.existingId));
      if (byId >= 0) return byId;
    }
    const incoming = operation.incoming;
    return subtitles.findIndex((item) => {
      const oldIds = sourceCueIdsOf(item);
      const nextIds = sourceCueIdsOf(incoming);
      if (nextIds.some((id) => oldIds.includes(id))) return true;
      return captionFingerprint(item) === captionFingerprint(incoming);
    });
  };

  for (const operation of plan.operations || []) {
    const data = operation.incoming;
    const duration = Number(data.duration);
    const endTime = Number(data.time) + (Number.isFinite(duration) ? duration : 0);

    if (hasTail && endTime > tailDuration + 1e-6) {
      rejected.push({
        cueId: data.cueId,
        time: data.time,
        endTime,
        reason: 'beyond-tail-duration',
      });
      continue;
    }

    if (operation.op === 'update') {
      const index = findTargetIndex(operation);
      if (index < 0) {
        rejected.push({ cueId: data.cueId, reason: 'update-target-missing' });
        continue;
      }

      const target = subtitles[index];
      const oldCueIds = sourceCueIdsOf(target);
      Object.assign(target, {
        time: data.time,
        duration: data.duration,
        speaker: data.speaker,
        text: data.text,
        durationSource: data.durationSource,
        cueIndex: data.cueIndex,
        dialogueId: target.dialogueId || data.dialogueId,
        speakerId: data.speakerId,
        sourceCueIds: Array.from(new Set([...oldCueIds, ...data.sourceCueIds])),
      });

      const lineIndex = dataIndexes[index];
      if (lineIndex == null) {
        // 数据行与解析字幕顺序必须一一对应；若不对应，宁可不写也不追加重复行。
        rejected.push({ cueId: data.cueId, reason: 'macro-line-index-missing' });
        continue;
      }
      lines[lineIndex] = serializeSubtitleLine(target);
      updated += 1;
      continue;
    }

    const created = {
      id: `cli-cue-${data.cueId}`,
      ...data,
      sourceCueIds: [...data.sourceCueIds],
    };
    subtitles.push(created);
    appendedLines.push(serializeSubtitleLine(created));
    added += 1;
  }

  if (rejected.length) {
    return {
      ok: false,
      code: rejected.some((item) => item.reason === 'beyond-tail-duration')
        ? 'CUE_BEYOND_TAIL_DURATION'
        : 'CUE_APPLY_REJECTED',
      rejected,
      added: 0,
      updated: 0,
      macroText: text,
    };
  }

  if (appendedLines.length) {
    if (start < 0) {
      const prefix = text.length && !text.endsWith('\n') ? eol + eol : (text.length ? eol : '');
      const section = `[字幕]${eol}${appendedLines.join(eol)}${eol}`;
      return {
        ok: true,
        macroText: text + prefix + section,
        added,
        updated,
        rejected,
        lineCount: dataIndexes.length + appendedLines.length,
      };
    }

    let insertAt = end;
    while (insertAt - 1 > start && isIgnoredMacroLine(lines[insertAt - 1])) insertAt -= 1;
    lines.splice(insertAt, 0, ...appendedLines);
  }

  return {
    ok: true,
    macroText: lines.join(eol),
    added,
    updated,
    rejected,
    lineCount: dataIndexes.length + appendedLines.length,
  };
}

/**
 * 用最终字幕数组生成 caption sidecar，同时保留旧 action/camera 记录、
 * artifacts 和未知顶层字段。更新 cue 时按 sourceCueIds/指纹继承旧记录中的未知字段。
 */
export function buildUpdatedProjectSidecar(doc, host) {
  const oldSidecar = doc.sidecar && typeof doc.sidecar === 'object' ? doc.sidecar : {};
  const oldCaptions = Array.isArray(oldSidecar.captions) ? oldSidecar.captions : [];
  const usedOld = new Set();

  const captionRecords = (host.subtitles || [])
    .map((caption) => {
      const hasSchedulingField = [
        'dialogueId',
        'speakerId',
        'sourceCueIds',
        'shotPlanId',
        'durationSource',
        'cueIndex',
        'manualLock',
        'lockedFields',
      ].some((key) => caption[key] !== undefined && caption[key] !== null);
      if (!hasSchedulingField) return null;

      const record = {
        id: caption.id != null ? String(caption.id) : null,
        fingerprint: captionFingerprint(caption),
        time: Number(caption.time),
        speaker: caption.speaker || '',
        text: caption.text || '',
      };

      for (const key of [
        'dialogueId',
        'speakerId',
        'sourceCueIds',
        'shotPlanId',
        'durationSource',
        'cueIndex',
        'manualLock',
        'lockedFields',
      ]) {
        if (caption[key] !== undefined && caption[key] !== null) record[key] = caption[key];
      }

      const oldIndex = oldCaptions.findIndex((old, index) =>
        !usedOld.has(index) && sameCueIdentity(old, caption));
      if (oldIndex >= 0) {
        usedOld.add(oldIndex);
        return { ...oldCaptions[oldIndex], ...record };
      }
      return record;
    })
    .filter(Boolean);

  // 当前导入不删除字幕；未匹配旧 caption 记录保留，避免未知扩展被静默抹掉。
  for (let i = 0; i < oldCaptions.length; i += 1) {
    if (!usedOld.has(i)) captionRecords.push(oldCaptions[i]);
  }

  return {
    ...oldSidecar,
    schema: PROJECT_SIDECAR_SCHEMA,
    version: Number.isInteger(oldSidecar.version) ? oldSidecar.version : 1,
    nodes: Array.isArray(oldSidecar.nodes) ? oldSidecar.nodes : [],
    cameraNodes: Array.isArray(oldSidecar.cameraNodes) ? oldSidecar.cameraNodes : [],
    captions: captionRecords,
    ...(oldSidecar.artifacts ? { artifacts: oldSidecar.artifacts } : {}),
  };
}
