/**
 * W8UI-03 / W8CLI-02：SRT 说话人映射作用域的浏览器与 CLI 共享解析。
 *
 * 这里只识别工程中已有的根汇流组和显式作用域字符串，不依赖 DOM、Node fs 或 CLI
 * 输出格式。global 是“新映射写入位置”；cue 读取仍按 root:* → * → global 回退。
 */

export const SPEAKER_SCOPE_GLOBAL = 'global';
export const SPEAKER_SCOPE_DEFAULT = '*';
export const SPEAKER_SCOPE_ROOT_PREFIX = 'root:';
export const SPEAKER_SCOPE_STEP_PREFIX = 'step:';

const GROUP_TYPES = new Set(['group', 'converge']);

function isGroupNode(node) {
  return GROUP_TYPES.has(String(node?.type || '').toLowerCase());
}

/** 列出可作为 root:<id> 写入位置的根汇流相机组。 */
export function listSpeakerScopeCandidates(host = {}) {
  const cameraNodes = host?.cameraTrack?.nodes || [];
  return cameraNodes
    .filter(isGroupNode)
    .map((node) => {
      const time = Number(node.time);
      const duration = Number(node.duration);
      return {
        convergeId: node.convergeId != null ? String(node.convergeId) : null,
        type: String(node.type || 'group'),
        start: Number.isFinite(time) ? time : null,
        end: Number.isFinite(time) && Number.isFinite(duration) && duration > 0
          ? Math.round((time + duration) * 1000) / 1000
          : null,
        members: node.group || node.subjects || null,
      };
    });
}

export function listSpeakerScopeOptions(host = {}) {
  const candidates = listSpeakerScopeCandidates(host);
  const roots = Array.from(new Set(candidates.map((item) => item.convergeId).filter(Boolean)));
  return [
    { value: SPEAKER_SCOPE_GLOBAL, label: '全局映射（global）' },
    { value: SPEAKER_SCOPE_DEFAULT, label: '工程默认组（*）' },
    ...roots.map((id) => ({ value: `${SPEAKER_SCOPE_ROOT_PREFIX}${id}`, label: `当前汇流组 ${id}` })),
  ];
}

/**
 * 解析显式或自动作用域。
 *
 * @param {object} input
 * @param {string|null} input.requested global | * | root:<id> | step:<key> | auto
 * @param {object} input.host CutPlayer 数据宿主或 timeline host
 * @param {string|null} [input.preferredRootId] UI 当前选中组；仅 auto 时优先于歧义错误。
 */
export function resolveSpeakerScope({ requested = null, host, preferredRootId = null } = {}) {
  const candidates = listSpeakerScopeCandidates(host);
  const stableRoots = Array.from(new Set(
    candidates.map((item) => item.convergeId).filter(Boolean)
  ));
  const preferred = preferredRootId ? String(preferredRootId) : null;

  if (!requested || requested === 'auto') {
    if (preferred && stableRoots.includes(preferred)) {
      return {
        ok: true,
        writeScope: preferred,
        resolveConvergeId: preferred,
        kind: 'root',
        source: 'preferred-selection',
        candidates,
      };
    }
    if (stableRoots.length > 1) {
      return {
        ok: false,
        code: 'AMBIGUOUS_CONVERGE',
        message: `工程存在 ${stableRoots.length} 个稳定汇流根组，请显式选择作用域。`,
        candidates,
      };
    }
    if (stableRoots.length === 1) {
      return {
        ok: true,
        writeScope: stableRoots[0],
        resolveConvergeId: stableRoots[0],
        kind: 'root',
        source: 'unique-root',
        candidates,
      };
    }
    return {
      ok: true,
      writeScope: SPEAKER_SCOPE_DEFAULT,
      resolveConvergeId: SPEAKER_SCOPE_DEFAULT,
      kind: 'default',
      source: 'no-root',
      candidates,
    };
  }

  if (requested === SPEAKER_SCOPE_GLOBAL) {
    return {
      ok: true,
      writeScope: SPEAKER_SCOPE_GLOBAL,
      resolveConvergeId: SPEAKER_SCOPE_DEFAULT,
      kind: SPEAKER_SCOPE_GLOBAL,
      candidates,
    };
  }

  if (requested === SPEAKER_SCOPE_DEFAULT) {
    return {
      ok: true,
      writeScope: SPEAKER_SCOPE_DEFAULT,
      resolveConvergeId: SPEAKER_SCOPE_DEFAULT,
      kind: 'default',
      candidates,
    };
  }

  if (String(requested).startsWith(SPEAKER_SCOPE_STEP_PREFIX)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_STEP_SCOPE',
      message: 'step:<key> 作用域需要步骤组到根汇流组的父链解析；当前不能静默写入根组。',
      requested,
      candidates,
    };
  }

  if (String(requested).startsWith(SPEAKER_SCOPE_ROOT_PREFIX)) {
    const id = String(requested).slice(SPEAKER_SCOPE_ROOT_PREFIX.length).trim();
    if (!id) {
      return { ok: false, code: 'INVALID_SCOPE', message: 'root: 作用域缺少 convergeId。' };
    }
    if (!stableRoots.includes(id)) {
      return {
        ok: false,
        code: 'SCOPE_NOT_FOUND',
        message: `工程中找不到稳定汇流根组 ${id}。`,
        requested,
        candidates,
      };
    }
    return {
      ok: true,
      writeScope: id,
      resolveConvergeId: id,
      kind: 'root',
      candidates,
    };
  }

  return {
    ok: false,
    code: 'INVALID_SCOPE',
    message: `无法识别的作用域 ${requested}；支持 global、*、root:<convergeId>。`,
    requested,
  };
}

/**
 * UI 初始作用域：当前选中组 > 唯一根组 > 全局。
 *
 * 与 CLI auto 分开：AI/CLI 在多根组时必须收到 AMBIGUOUS_CONVERGE；人工 UI 在没有
 * 当前选中组时按工单默认 global，并保留下拉让用户显式切换，不猜某个 root。
 */
export function resolveInitialUiSpeakerScope({ host, preferredRootId = null } = {}) {
  const auto = resolveSpeakerScope({ requested: 'auto', host, preferredRootId });
  if (auto.ok && auto.kind === 'root') return auto;
  return resolveSpeakerScope({ requested: SPEAKER_SCOPE_GLOBAL, host });
}

/** 读取某个写入作用域下已保存的说话人映射；global 与 root/* 结构不同。 */
export function speakerMappingAtScope(speakerMaps = {}, scope = '*') {
  if (scope === SPEAKER_SCOPE_GLOBAL) return { ...(speakerMaps.global || {}) };
  return { ...(speakerMaps.byConvergence?.[scope] || {}) };
}
