/**
 * w10-combat-ui.mjs — W10 最小攻击/防守配对面板
 *
 * 第一版不改动旧动作卡片的单拖放协议：在动作库底部提供“成对创建”表单和已建配对的换轴入口。
 * 后续二级菜单/双轴拖放可复用本模块的 collectCatalog/createPair/moveEndpoint，不另写业务规则。
 */

import { getActionMeta } from './node-registry.js?v=202612292140';
import { repairW10DerivedArtifactsForHost } from './w10-derived-repair-service.mjs?v=202612292140';
import { W10_DEFAULT_REPAIR_POLICIES } from './w10-derived-repair-plan.mjs?v=202612292140';
import { inspectW10DerivedArtifacts } from './w10-derived-status.mjs?v=202612292140';
import {
  isCombatBakeCurrent,
} from './combat-interaction.mjs?v=202612292140';
import {
  W10_DISTANCE_PRESET_TABLE,
  W10_PAIR_SPEED_MAX,
  normalizeDistancePreset,
  engagementRoleOfAction,
  isEngagementActionEligible,
  resolveEngagementProfile,
  resolvePairEngagement,
  defaultDistanceForPair,
} from './w10-engagement-profile.mjs?v=202612292140';
import {
  getCombatState,
  applyCombatPair,
  applyCombatAttackToDefense,
  moveCombatEndpointTrack,
  alignCombatEdgeContact,
  bakeCombatEdgeOffsets,
  clearCombatEdgeBake,
  undoLastCombatPair,
  preflightCombatEdge,
  setCombatEdgeDistancePreset,
  replaceCombatNodeAction,
  setCombatEdgeSpeedCurve,
  setCombatEdgeDefenseShare,
  restoreCombatEdgeCurveDefault,
  readCombatPairCurve,
  getCombatEdgeInteraction,
} from './combat-pair-service.mjs?v=202612292140';
import {
  resolveCardPreset,
  W10_WEAPON_PAIR_PRESETS,
} from './w10-pair-presets.mjs?v=202612292140';

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function finiteNumber(value, fallback = null) {
  if (value === '' || value === null || value === undefined) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * WP23：库卡/时间线动作的统一攻守角色真源。
 * 直接复用 W10 档案层 engagementRoleOfAction，不按库分类名硬编码。
 */
export function resolveW10ActionRole(actionType) {
  if (!actionType) return null;
  const meta = getActionMeta(actionType);
  if (!meta) return null;
  const role = engagementRoleOfAction(actionType, meta);
  return role === 'attack' || role === 'defense' ? role : null;
}

/**
 * WP25：极简曲线控件与右侧自动定位只针对“武器进攻/武器防守”卡。
 * 复用 W10 角色与档案真源；投掷/飞行类不做近战根位移，不进入这套控件。
 */
export function resolveW10WeaponRole(actionType) {
  const role = resolveW10ActionRole(actionType);
  if (!role) return null;
  const meta = getActionMeta(actionType) || {};
  const weaponCandidate = (role === 'attack' && meta.stance === 'attack' && meta.weapon === 'held')
    || (role === 'defense' && meta.stance === 'defense' && meta.weapon === 'incoming');
  if (!weaponCandidate) return null;
  const profile = resolveEngagementProfile(actionType, { role, meta });
  if (!profile || !profile.eligible || !profile.supportsRootWarp || profile.mode === 'thrown') return null;
  return role;
}

/** WP25：选中动作绑定的 W10 配对 id 列表（按状态顺序稳定）。 */
export function collectW10CurveEdgeIds(host = {}, selectedNodeId = null) {
  if (!selectedNodeId) return [];
  const state = getCombatState(host);
  const id = String(selectedNodeId);
  return (state.edges || [])
    .filter((edge) => String(edge.attackNodeId) === id || String(edge.defenseNodeId) === id)
    .map((edge) => String(edge.id));
}

/**
 * WP23：选中动作 → 点击右侧动作卡的替换关系判定（UI 点击门禁与服务层共用角色真源）。
 * - 同动作：无需替换；
 * - 选中攻/防角色动作：只有同角色卡可进入替换确认，异角色或普通卡返回 role-mismatch（无对应关系）；
 * - 选中普通动作（无攻防角色）：保留通用原位替换路径。
 */
export function evaluateW10ReplaceRelation(selectedNode, actionType) {
  if (!selectedNode) {
    return { ok: false, code: 'no-selected-node', selectedRole: null, actionRole: null };
  }
  const selectedRole = resolveW10ActionRole(selectedNode.type);
  const actionRole = resolveW10ActionRole(actionType);
  if (selectedNode.type === actionType) {
    return { ok: false, code: 'same-action', selectedRole, actionRole };
  }
  if ((selectedRole === 'attack' || selectedRole === 'defense') && actionRole !== selectedRole) {
    return { ok: false, code: 'role-mismatch', selectedRole, actionRole };
  }
  return { ok: true, code: 'replaceable', selectedRole, actionRole };
}

function distancePresetOptionsHtml(selectedValue) {
  const selected = normalizeDistancePreset(selectedValue) || 'single';
  return Object.values(W10_DISTANCE_PRESET_TABLE).map((preset) => (
    `<option value="${esc(preset.id)}"${preset.id === selected ? ' selected' : ''}>${esc(preset.label)}</option>`
  )).join('');
}

/**
 * 【W10 实测修复 20261222】把服务层错误码翻译成用户可执行的中文提示。
 * 未知 code 保留原文（不丢诊断信息）；冲突节点/轴由调用结果附加。
 */
export function describeW10Failure(result, fallbackPrefix = '操作失败') {
  const code = result?.code || 'unknown';
  let text;
  switch (code) {
    case 'same-character-track':
      text = '攻击与防守不能落在同一人物轴；请把该端点拖到对手以外的人物轴。';
      break;
    case 'target-track-is-combat-counterpart':
      text = '换轴被拒绝：目标轴上仍是该配对的对手端点，攻击与防守必须分属不同人物。';
      break;
    case 'time-negative': {
      const need = finiteNumber(result?.time, null);
      if (result?.role === 'defense') {
        text = need !== null
          ? `按攻击接触帧反推会把防守起点推到 ${need.toFixed(2)}s（早于 0s）。请后移攻击节点，或右移防守节点后再对齐。`
          : '按攻击接触帧反推会把防守起点推到 0s 以前。请后移攻击节点，或右移防守节点后再对齐。';
      } else {
        text = need !== null
          ? `按接触相位对齐会把攻击起点推到 ${need.toFixed(2)}s（早于 0s）。请后移防守节点，或右移攻击节点后再对齐。`
          : '按接触相位对齐会把攻击起点推到 0s 以前。请后移防守节点，或右移攻击节点后再对齐。';
      }
      break;
    }
    case 'time-overlap':
      text = result?.role === 'defense'
        ? '对齐后的防守区间会与同一轴上的相邻节点重叠，请先错开相邻节点再对齐。'
        : '对齐后的攻击区间会与同一轴上的相邻节点重叠，请先错开相邻节点再对齐。';
      break;
    case 'w10-distance-preset-invalid':
      text = '互动距离曲线预设无效，仅支持单次接触/贴身缠斗/命中回弹。';
      break;
    case 'attack-node-rejected':
    case 'defense-node-rejected':
      text = '时间轴拒绝插入节点（可能越过尾帧限制），请调整落点时间或尾帧。';
      break;
    case 'defense-node-not-found':
    case 'w10-endpoint-not-found':
    case 'node-not-found':
      text = '配对端点节点不存在（可能已被删除），请重新建立配对。';
      break;
    case 'w10-edge-not-found':
      text = '配对不存在或已被撤销，请刷新面板。';
      break;
    case 'no-w10-history':
      text = '没有可撤销的 W10 操作。';
      break;
    case 'pair-tracks-required':
    case 'attack-track-required':
      text = '缺少目标人物轴，请拖到具体人物轨道。';
      break;
    case 'w10-drop-track-required':
      text = '请拖到人物时间轴的轨道区域。';
      break;
    case 'w10-counterpart-track-required':
      text = '至少需要两条人物轴才能放置攻防成对动作；请先新增另一条人物轴。';
      break;
    case 'w10-drop-time-invalid':
      text = '落点时间无效，请拖到时间轴 0s 之后的位置。';
      break;
    case 'w10-card-draft-invalid':
      text = '卡片配对数据无效，请关闭动作菜单后重新拖放。';
      break;
    case 'attack-role-invalid':
      text = '所选动作不是合法的攻击动作。';
      break;
    case 'defense-role-invalid':
      text = '所选动作不是合法的防守动作。';
      break;
    case 'target-contact-unresolved':
      text = '无法解析防守方接触帧：该动作缺少接触相位或时长信息。';
      break;
    case 'node-time-rejected':
      text = '时间轴拒绝移动该节点（可能与相邻节点冲突）。';
      break;
    case 'combat-binding-invalid':
      text = '配对绑定校验未通过，请重新建立配对。';
      break;
    case 'w10-thrown-no-root-warp':
      text = '投掷/飞行类动作不做近战根位移固化；请用接触时间对齐或移动调度处理。';
      break;
    case 'w10-out-of-range':
      text = '双方基础距离超出有效范围；不会整段瞬移，只按交战档案允许上限做有限修正。';
      break;
    case 'engagement-profile-unresolved':
      text = '该攻防动作组合不在 W10 有效距离档案内。';
      break;
    case 'cut-player-add-node-required':
      text = '时间轴尚未就绪，无法创建动作节点。';
      break;
    case 'host-required':
      text = '工作台尚未就绪。';
      break;
    case 'unsupported-align-role':
      text = '当前版本只支持把攻击端对齐到防守端。';
      break;
    case 'w10-card-role-invalid':
      text = '该动作卡不具备攻击/防守预设资格。';
      break;
    case 'preset-not-engagement-action':
    case 'preset-not-weapon-action':
      text = '该动作不是武器攻/防预设卡，仍按普通单块拖放。';
      break;
    case 'preset-missing':
    case 'preset-incompatible':
    case 'preset-partner-invalid':
      text = '攻守预设缺失或与当前档案不兼容，请检查后台预设表。';
      break;
    case 'replace-action-required':
    case 'replace-action-unknown':
      text = '替换目标动作无效或不在动作注册表中。';
      break;
    case 'replace-not-action-node':
      text = '当前选中的不是可替换的动作节点。';
      break;
    case 'replace-role-mismatch':
      text = '替换被拒绝：已绑定动作必须保持原有攻/防角色（攻击只能换成攻击，防守只能换成防守）。';
      break;
    case 'replace-profile-invalid':
    case 'replace-counterpart-missing':
      text = '替换被拒绝：新动作与已绑定对端的攻守档案不兼容，或对端动作已缺失；时间线未改动。';
      break;
    case 'replace-role-ambiguous':
      text = '替换被拒绝：该节点同时绑定为攻击端与防守端，状态异常。';
      break;
    case 'replace-contact-time-conflict':
      text = '替换被拒绝：替换后的接触帧会与同轴相邻动作冲突，时间线未改动。';
      break;
    case 'w10-pair-time-conflict':
      text = '配对动作需要同步移动，但对端会被推到 0s 之前或与同轴相邻动作重叠，本次拖动未生效。';
      break;
    case 'w10-curve-window-empty':
      text = '当前配对在接触帧前后没有足够的动作重叠窗口，无法建立这条距离曲线。';
      break;
    case 'w10-curve-base-invalid':
      text = '当前配对缺少有效的基础接触距离，无法按速度生成距离曲线。';
      break;
    default:
      text = `${fallbackPrefix}：${code}`;
  }
  if (result?.conflictTracks) text += `（冲突轴：${result.conflictTracks}）`;
  if (result?.conflictNodeId) text += `（冲突节点 ${result.conflictNodeId}）`;
  return text;
}

export function collectCombatCatalog(library = {}) {
  // WP21-W10-1：扫描动作库全部类别（不只 weapon_attack/weapon_defense），
  // 用档案层角色判定接受武器与徒手最小集；draw_sword / hit / combo 等仍排除。
  const seen = new Map();
  for (const items of Object.values(library || {})) {
    for (const def of asArray(items)) {
      if (!def?.type || seen.has(def.type)) continue;
      const meta = getActionMeta(def.type) || {};
      const role = engagementRoleOfAction(def.type, meta);
      if (!role) continue;
      if (!isEngagementActionEligible(def.type, role, { meta })) continue;
      seen.set(def.type, {
        role,
        item: {
          type: def.type,
          label: def.label || meta.cn?.[0] || def.type,
          duration: finiteNumber(def.duration ?? meta.duration, 2),
          meta,
        },
      });
    }
  }
  return {
    attacks: [...seen.values()].filter((entry) => entry.role === 'attack').map((entry) => entry.item),
    defenses: [...seen.values()].filter((entry) => entry.role === 'defense').map((entry) => entry.item),
  };
}

export function collectTrackOptions(host = {}) {
  return asArray(host.tracks).map((track) => ({
    id: String(track.id),
    label: track.label || track.name || `人物 ${track.id}`,
  }));
}

export function collectDefenseNodeOptions(host = {}) {
  const options = [];
  for (const track of asArray(host.tracks)) {
    for (const node of asArray(track.nodes)) {
      const meta = getActionMeta(node.type);
      if (!isEngagementActionEligible(node.type, 'defense', { meta })) continue;
      options.push({
        id: String(node.id),
        label: `${track.id} · ${nodeLabel(node)} @${Number(node.time || 0).toFixed(1)}s`,
      });
    }
  }
  return options;
}

export function findNodeTrack(host = {}, nodeId) {
  const id = String(nodeId);
  for (const track of asArray(host.tracks)) {
    if (asArray(track.nodes).some((node) => String(node.id) === id)) return String(track.id);
  }
  return null;
}

function findNode(host, nodeId) {
  for (const track of asArray(host.tracks)) {
    const node = asArray(track.nodes).find((item) => String(item.id) === String(nodeId));
    if (node) return node;
  }
  return null;
}

function nodeLabel(node) {
  if (!node) return '缺失动作';
  const meta = getActionMeta(node.type) || {};
  // 【W10 实测修复 20261222】导入重建的节点 label 可能只是英文 type（旧版
  // importMacroLanguage 恒写 act.type）。此时优先注册表中文名；用户自定义且不同于
  // type 的 label 原样保留，最后才退回 type。
  if (node.label && node.label !== node.type) return node.label;
  return meta.cn?.[0] || node.label || node.type;
}

export function collectBridgeRows(host = {}) {
  const state = getCombatState(host);
  return state.edges.map((edge) => {
    const attack = findNode(host, edge.attackNodeId);
    const defense = findNode(host, edge.defenseNodeId);
    const attackTrackId = findNodeTrack(host, edge.attackNodeId);
    const defenseTrackId = findNodeTrack(host, edge.defenseNodeId);
    const contactDrift = finiteNumber(edge.attackContactAt) !== null && finiteNumber(edge.defenseContactAt) !== null
      ? Number((edge.attackContactAt - edge.defenseContactAt).toFixed(3))
      : null;
    const bakeCurrent = Boolean(edge.bake) && isCombatBakeCurrent(edge.bake, {
      edge,
      attack,
      defense,
      attackTrackId,
      defenseTrackId,
      weights: edge.bake?.weights,
      warpIn: edge.bake?.warp?.in,
      warpOut: edge.bake?.warp?.out,
    });
    const pair = resolvePairEngagement(attack?.type, defense?.type, { engagementMode: edge.engagementMode, metadata: edge.metadata });
    let feasibility = null;
    try {
      // WP21-W10-2：面板预检必须与实时播放同一位置源（回放采样器），否则有走位也按出生点误报超范围。
      const probe = preflightCombatEdge(host, edge.id, { useReplaySampler: true });
      if (probe && 'status' in probe) feasibility = probe;
    } catch {
      // 面板行渲染不因预检异常中断。
    }
    return {
      edgeId: edge.id,
      bridgeId: edge.bridgeId,
      distance: edge.distance,
      distancePreset: normalizeDistancePreset(edge.distancePreset) || 'single',
      distanceKeyCount: Array.isArray(edge.distanceKeys) ? edge.distanceKeys.length : 0,
      profile: pair.ok ? {
        mode: pair.mode,
        profileId: pair.profileId,
        minRange: pair.minRange,
        maxRange: pair.maxRange,
        maxCorrection: pair.maxCorrection,
        supportsRootWarp: pair.supportsRootWarp,
      } : null,
      feasibility,
      contactDrift,
      needsContactAlign: contactDrift !== null && Math.abs(contactDrift) > 0.12,
      bake: edge.bake ? {
        current: bakeCurrent,
        stale: !bakeCurrent,
        attackKeys: edge.bake.curves?.attack?.length || 0,
        defenseKeys: edge.bake.curves?.defense?.length || 0,
      } : null,
      attack: {
        nodeId: edge.attackNodeId,
        label: nodeLabel(attack),
        trackId: attackTrackId,
        time: attack?.time ?? null,
      },
      defense: {
        nodeId: edge.defenseNodeId,
        label: nodeLabel(defense),
        trackId: defenseTrackId,
        time: defense?.time ?? null,
      },
    };
  });
}

export function createPairFromForm(host = {}, form = {}) {
  const tracks = collectTrackOptions(host);
  const first = tracks[0]?.id;
  const second = tracks[1]?.id;
  const contactAt = finiteNumber(form.contactAt, 2);
  // 默认距离由攻防动作档案派生；不再写死单一近战常量。
  const profileDefaultDistance = defaultDistanceForPair(form.attackType, form.defenseType || '');
  const distance = finiteNumber(form.distance, profileDefaultDistance);
  const distancePreset = normalizeDistancePreset(form.distancePreset) || 'single';

  if (form.defenseNodeId && form.defenseNodeId !== '__new__') {
    return applyCombatAttackToDefense(host, {
      attackType: form.attackType,
      attackTrackId: form.attackTrackId || first,
      defenseNodeId: form.defenseNodeId,
      contactAt: form.contactAt === '' || form.contactAt == null ? undefined : contactAt,
      distance,
      distancePreset,
    });
  }

  return applyCombatPair(host, {
    attackType: form.attackType,
    defenseType: form.defenseType,
    attackTrackId: form.attackTrackId || first,
    defenseTrackId: form.defenseTrackId || second,
    contactAt,
    distance,
    distancePreset,
  });
}

export function moveEdgeEndpoint(host = {}, edgeId, role, targetTrackId) {
  const state = getCombatState(host);
  const edge = state.edges.find((item) => item.id === edgeId);
  if (!edge) return { ok: false, code: 'w10-edge-not-found' };
  const nodeId = role === 'defense' ? edge.defenseNodeId : edge.attackNodeId;
  return moveCombatEndpointTrack(host, nodeId, targetTrackId);
}

export function alignEdgeContact(host = {}, edgeId, options = {}) {
  return alignCombatEdgeContact(host, edgeId, options);
}

export function alignDefenseEdgeContact(host = {}, edgeId) {
  return alignCombatEdgeContact(host, edgeId, { role: 'defense' });
}

export function bakeEdgeOffsets(host = {}, edgeId, options = {}) {
  // WP21-W10-2：不传显示采样器时，服务层会优先用 host.createW10ReplayPositionSampler()（实时位置同源）。
  return bakeCombatEdgeOffsets(host, edgeId, options);
}

export function clearEdgeBake(host = {}, edgeId) {
  return clearCombatEdgeBake(host, edgeId);
}

export const W10_CARD_DND_MIME = 'application/x-w10-combat-card-v1';

function roleOfActionType(actionType) {
  const meta = getActionMeta(actionType);
  return engagementRoleOfAction(actionType, meta);
}

/**
 * 动作卡片二级菜单确认后生成的拖放草稿。
 * 草稿只描述“被拖的是哪一端、另一端落到哪条轴/哪个已有承接节点”，不提前创建节点。
 */
export function buildCardPairDraft(host = {}, options = {}) {
  const role = options.role || roleOfActionType(options.actionType);
  if (role !== 'attack' && role !== 'defense') return { ok: false, code: 'w10-card-role-invalid' };
  if (!options.actionType) return { ok: false, code: 'w10-card-action-required' };

  const tracks = collectTrackOptions(host);
  const defaultOtherTrack = role === 'attack' ? tracks[1]?.id || tracks[0]?.id : tracks[0]?.id;
  const pairDefault = role === 'attack'
    ? defaultDistanceForPair(options.actionType, options.defenseType || '')
    : defaultDistanceForPair(options.attackType || '', options.actionType);
  const distance = finiteNumber(options.distance, pairDefault);
  const distancePreset = normalizeDistancePreset(options.distancePreset) || 'single';

  if (role === 'attack') {
    const defenseNodeId = options.defenseNodeId && options.defenseNodeId !== '__new__'
      ? String(options.defenseNodeId)
      : '';
    if (defenseNodeId) {
      const defenseNode = collectDefenseNodeOptions(host).some((node) => node.id === defenseNodeId);
      if (!defenseNode) return { ok: false, code: 'w10-defense-node-not-found' };
      return {
        ok: true,
        draft: {
          schema: W10_CARD_DND_MIME,
          role,
          attackType: options.actionType,
          defenseNodeId,
          distance,
          distancePreset,
        },
      };
    }

    const defenseType = options.defenseType;
    const defenseTrackId = options.defenseTrackId || defaultOtherTrack;
    if (!defenseType) return { ok: false, code: 'w10-defense-type-required' };
    if (!defenseTrackId) return { ok: false, code: 'w10-defense-track-required' };
    return {
      ok: true,
      draft: {
        schema: W10_CARD_DND_MIME,
        role,
        attackType: options.actionType,
        defenseType,
        attackTrackId: options.attackTrackId || '',
        defenseTrackId,
        distance,
        distancePreset,
      },
    };
  }

  const attackType = options.attackType;
  const attackTrackId = options.attackTrackId || defaultOtherTrack;
  if (!attackType) return { ok: false, code: 'w10-attack-type-required' };
  if (!attackTrackId) return { ok: false, code: 'w10-attack-track-required' };
  return {
    ok: true,
    draft: {
      schema: W10_CARD_DND_MIME,
      role,
      defenseType: options.actionType,
      attackType,
      defenseTrackId: options.defenseTrackId || '',
      attackTrackId,
      distance,
      distancePreset,
    },
  };
}

/**
 * 卡片拖到某一条人物时间轴后的提交点。
 * time 是被拖动作的开始时间；另一端由服务按接触相位自动对齐。
 */
export function commitCardDrop(host = {}, draft = {}, drop = {}) {
  if (!draft || draft.schema !== W10_CARD_DND_MIME) {
    return { ok: false, code: 'w10-card-draft-invalid' };
  }
  const trackId = drop.trackId;
  const time = finiteNumber(drop.time, null);
  if (!trackId) return { ok: false, code: 'w10-drop-track-required' };
  if (time === null || time < 0) return { ok: false, code: 'w10-drop-time-invalid' };

  if (draft.role === 'attack') {
    if (draft.defenseNodeId) {
      // WP25：已有防守承接节点是接触帧锚点。追加攻击不再把落点时间当起点硬写，
      // 否则新攻击与防守接触帧错位，时间锁/速度曲线窗口都会失配；由服务按防守接触反推攻击起点。
      return applyCombatAttackToDefense(host, {
        attackType: draft.attackType,
        attackTrackId: trackId,
        defenseNodeId: draft.defenseNodeId,
        distance: draft.distance,
        distancePreset: draft.distancePreset,
      });
    }
    const defenseTrackId = pickCounterpartTrack(host, trackId, draft.defenseTrackId);
    if (!defenseTrackId) return { ok: false, code: 'w10-counterpart-track-required' };
    return applyCombatPair(host, {
      attackType: draft.attackType,
      defenseType: draft.defenseType,
      attackTrackId: trackId,
      defenseTrackId,
      attackTime: time,
      distance: draft.distance,
      distancePreset: draft.distancePreset,
    });
  }

  const attackTrackId = pickCounterpartTrack(host, trackId, draft.attackTrackId);
  if (!attackTrackId) return { ok: false, code: 'w10-counterpart-track-required' };
  return applyCombatPair(host, {
    attackType: draft.attackType,
    defenseType: draft.defenseType,
    attackTrackId,
    defenseTrackId: trackId,
    defenseTime: time,
    distance: draft.distance,
    distancePreset: draft.distancePreset,
  });
}

export function readCardDraftFromDataTransfer(dataTransfer) {
  if (!dataTransfer || typeof dataTransfer.getData !== 'function') return null;
  const raw = dataTransfer.getData(W10_CARD_DND_MIME);
  if (!raw) return null;
  try {
    const draft = JSON.parse(raw);
    return draft?.schema === W10_CARD_DND_MIME ? draft : null;
  } catch {
    return null;
  }
}

function optionHtml(options, selectedId) {
  return options.map((option) => {
    const value = typeof option === 'string' ? option : option.id;
    const label = typeof option === 'string' ? option : option.label;
    return `<option value="${esc(value)}"${String(value) === String(selectedId) ? ' selected' : ''}>${esc(label)}</option>`;
  }).join('');
}

function actionOptions(items, selectedType) {
  return items.map((item) => (
    `<option value="${esc(item.type)}"${item.type === selectedType ? ' selected' : ''}>${esc(item.label)} · ${item.duration.toFixed(1)}s</option>`
  )).join('');
}

const W10_PANEL_STYLE = `
  #w10CombatMount{border-top:1px solid rgba(148,163,184,.25);padding:10px 12px 14px;margin-top:8px;background:rgba(15,23,42,.38)}
  .w10-title{font-weight:700;font-size:12px;color:#fecaca;margin-bottom:7px}
  .w10-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:11px}
  #w10CombatMount select,#w10CombatMount input{width:100%;box-sizing:border-box;background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:5px;padding:4px}
  .w10-actions{display:flex;gap:6px;margin-top:8px}
  .w10-actions button{flex:1;border:0;border-radius:6px;padding:7px 8px;font-weight:700;cursor:pointer}
  #w10UndoBtn{background:#334155;color:#e2e8f0}
  #w10BatchRepairBtn{background:#1d4ed8;color:#f8fafc}
  #w10BatchRepairBtn:disabled{opacity:.45;cursor:not-allowed}
  #w10Message{font-size:11px;line-height:1.5;color:#fca5a5;margin-top:7px;min-height:16px}
  #w10CardMessage{font-size:11px;line-height:1.5;color:#fca5a5;padding:4px 12px 8px;min-height:16px}
  #w10ReplaceConfirmBar{position:sticky;top:0;z-index:60;margin:6px 8px;padding:8px;border:1px solid #b45309;border-radius:7px;background:#451a03;font-size:11px;color:#fde68a;line-height:1.5;box-shadow:0 4px 12px rgba(0,0,0,.45)}
  #w10ReplaceConfirmBar .w10-replace-actions{display:flex;gap:6px;margin-top:6px}
  #w10ReplaceConfirmBar button{flex:1;border:0;border-radius:5px;padding:5px 7px;font-size:11px;font-weight:700;cursor:pointer}
  #w10ReplaceConfirmBtn{background:#d97706;color:#fff}
  #w10ReplaceCancelBtn{background:#334155;color:#e2e8f0}
  #w10RoleNoticeBar{position:sticky;top:0;z-index:59;margin:6px 8px;padding:8px;border:1px solid #d97706;border-radius:7px;background:#422006;font-size:11px;color:#fde68a;line-height:1.5;box-shadow:0 4px 12px rgba(0,0,0,.45)}
  .w10-selection-card{border:1px solid rgba(148,163,184,.22);border-radius:7px;padding:7px;background:rgba(2,6,23,.35);font-size:11px;line-height:1.7;color:#cbd5e1}
  .w10-selection-card b{color:#f8fafc;font-size:12px}
  .w10-selection-meta{color:#94a3b8;font-size:10px;margin-top:3px}
  .w10-selection-hint{color:#93c5fd;font-size:10px;margin-top:5px}
  .w10-edge-list{margin-top:9px;display:flex;flex-direction:column;gap:7px}
  .w10-edge-row{border:1px solid rgba(148,163,184,.22);border-radius:7px;padding:7px;background:rgba(2,6,23,.35)}
  .w10-edge-line{display:flex;gap:5px;align-items:center;font-size:11px;margin-bottom:5px;flex-wrap:wrap}
  .w10-edge-line em{margin-left:auto;color:#93c5fd;font-style:normal}
  .w10-edge-row label{display:grid;grid-template-columns:52px 1fr;align-items:center;gap:5px;font-size:10px;color:#cbd5e1;margin-top:4px}
  .w10-edge-meta{font-size:10px;color:#94a3b8;margin-top:6px}
  .w10-edge-actions{display:flex;gap:5px;margin-top:6px;flex-wrap:wrap}
  .w10-edge-actions button{border:1px solid #334155;background:#1e293b;color:#e2e8f0;border-radius:5px;padding:4px 7px;font-size:10px;cursor:pointer}
  .w10-edge-actions button.w10-hot{border-color:#b45309;background:#78350f;color:#fef3c7}
  .w10-empty{font-size:11px;color:#94a3b8;padding:6px 0}
  .w10-preset-badge{position:absolute;right:3px;top:3px;padding:1px 4px;border-radius:4px;background:rgba(127,29,29,.85);color:#fecaca;font-size:8px;line-height:1.5;pointer-events:auto;cursor:pointer;border:1px solid rgba(252,165,165,.35)}
  .lib-item.w10-picked{outline:2px solid #f59e0b;outline-offset:-2px}
  .lib-item.w10-recommend-range{outline:1.5px dashed rgba(125,211,252,.48);outline-offset:-2px;background:rgba(56,189,248,.06)}
  .lib-item.w10-selected{outline:2px solid #38bdf8;outline-offset:-2px;background:rgba(56,189,248,.16);box-shadow:0 0 0 1px rgba(56,189,248,.55),0 0 12px rgba(56,189,248,.35)}
  .lib-item[data-w10-preset="true"]{position:relative}
  .lib-category.w10-region-active{background:rgba(56,189,248,.12);border-radius:5px;box-shadow:inset 2px 0 0 #38bdf8;color:#e0f2fe}
  /* 配对搭档滚轮环（触发卡片左侧飞层）：右缘贴所点卡片左缘，纵向中线与所点卡片中心对齐；三卡窗口里“已选”固定落在正中行并与一级卡片框框对齐，候选分布在条的上下；滚轮在条上或动作库里拨动时整条卡片滑动（首尾循环），正中行卡片自动成为已选（无需点击） */
  .w10-pair-cascade{position:fixed;z-index:330;box-sizing:border-box;width:103px;height:238px;padding:8px;overflow:hidden;background:#1e293b;border:1px solid var(--border,#334155);border-radius:8px;box-shadow:0 10px 26px rgba(0,0,0,.55);animation:w10PairDrawerIn .16s ease-out}
  @keyframes w10PairDrawerIn{from{transform:translateX(-24px);opacity:.25}to{transform:translateX(0);opacity:1}}
  .w10-cascade-viewport{position:relative;width:100%;height:100%;overflow:hidden}
  .w10-cascade-partners{position:relative;display:flex;flex-direction:column;gap:6px;transition:transform .16s cubic-bezier(.22,1,.36,1);will-change:transform}
  .lib-item.w10-cascade-card{position:relative;width:100%;height:69.2px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;align-items:center;cursor:grab;user-select:none;flex:0 0 auto}
  .lib-item.w10-cascade-card:active{cursor:grabbing}
  .lib-item.w10-cascade-partner-active{outline:2px solid #34d399;outline-offset:-2px;background:rgba(16,185,129,.14)}
  /* WP33 六改后补：滚轮条打开时，把“左侧竖条 + 右侧所点一级卡片”并集包成一条闭合外轮廓（旋转的 T 形/空心俄罗斯方块），
     条与卡片交界的内部边框临时隐去，只保留这一条比侧栏边框更淡的中性浅灰描边，避免与其它侧栏高亮色重叠 */
  .w10-pair-cascade.w10-cascade-attached{border-color:transparent;box-shadow:none}
  .lib-item.w10-cascade-anchor{outline:none!important;border-color:transparent!important;box-shadow:none!important}
  .w10-pair-cascade-outline{position:fixed;z-index:331;pointer-events:none;box-sizing:border-box;animation:w10CascadeOutlineIn .16s ease-out;filter:drop-shadow(0 8px 14px rgba(0,0,0,.45))}
  .w10-pair-cascade-outline svg{display:block;overflow:visible}
  @keyframes w10CascadeOutlineIn{from{opacity:0}to{opacity:1}}
  .w10-cascade-chosen-tag{position:absolute;right:3px;top:3px;font-size:8px;color:#6ee7b7;background:rgba(6,78,59,.9);border-radius:3px;padding:1px 4px}
  #w10CombatMount.w10-mini-active{position:sticky;bottom:0;z-index:55;margin-top:6px;border:1px solid rgba(56,189,248,.35);border-radius:8px;background:rgba(8,17,32,.96);box-shadow:0 -6px 16px rgba(0,0,0,.35)}
  .w10-mini-panel{display:flex;flex-direction:column;gap:7px;font-size:11px;color:#cbd5e1}
  .w10-mini-row{display:flex;gap:6px;align-items:center}
  #w10CurveResetBtn{flex:0 0 auto;border:1px solid #475569;border-radius:5px;background:#1e293b;color:#e2e8f0;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer}
  #w10CurveResetBtn:hover{background:#334155}
  #w10CurveDirectionSwitch{flex:1;display:flex;gap:0;border:1px solid #475569;border-radius:5px;background:#0f172a;padding:2px;cursor:pointer}
  #w10CurveDirectionSwitch span{flex:1;text-align:center;padding:3px 6px;border-radius:4px;color:#94a3b8;font-size:11px}
  #w10CurveDirectionSwitch span.active{background:#1d4ed8;color:#f8fafc;font-weight:700}
  .w10-mini-slider{display:grid;grid-template-columns:30px 1fr 62px;align-items:center;gap:6px;font-size:10px;color:#94a3b8}
  .w10-mini-slider input[type="range"]{width:100%;margin:0;padding:0;background:transparent;accent-color:#38bdf8;cursor:pointer}
  .w10-mini-slider .w10-mini-val{text-align:right;color:#e2e8f0;font-variant-numeric:tabular-nums}
  .w10-mini-readout{font-size:10px;line-height:1.45;color:#93c5fd;font-variant-numeric:tabular-nums}
`;

export function renderPresetCardControlsHtml(preset) {
  if (!preset?.ok) return '';
  // WP33：去掉卡片底部冗余 <select> 下拉（推荐搭配改为点击卡片弹出的卡片式两级选框选择）。
  return `<span class="w10-preset-badge" data-w10-card-preset-badge="1" data-w10-card-preset="1" title="点击展开攻守配对卡片选框；拖出会同时生成攻击与防守两个卡片">双块</span>`;
}

function _roleTag(role) {
  return role === 'attack' ? '武器进攻' : '防守动作';
}

function _libCardDisplay(type, libraryList = []) {
  const fromLib = (Array.isArray(libraryList) ? libraryList : []).find((d) => d && String(d.type) === String(type));
  const meta = getActionMeta(type) || {};
  return {
    label: fromLib?.label || meta.cn?.[0] || meta.label || type,
    icon: fromLib?.icon || meta.icon || '⚔️',
    duration: finiteNumber(fromLib?.duration ?? meta.duration, 1),
  };
}

/** WP33：卡片式两级选框纯数据模型（一级=所点武器卡；二级=推荐搭档卡列表）。 */
export function buildPairCascadeModel(actionType, options = {}) {
  const preset = resolveCardPreset(actionType);
  if (!preset.ok) return { ok: false, code: preset.code || 'preset-missing', actionType };
  const libraryList = Array.isArray(options.libraryList) ? options.libraryList : [];
  const chosenPartner = preset.partners.includes(options.chosenPartner) ? options.chosenPartner : preset.defaultPartner;
  const pDisplay = _libCardDisplay(actionType, libraryList);
  const partnerRole = preset.role === 'attack' ? 'defense' : 'attack';
  return {
    ok: true,
    actionType: String(actionType),
    role: preset.role,
    roleLabel: _roleTag(preset.role),
    chosenPartner,
    primary: { type: String(actionType), label: pDisplay.label, icon: pDisplay.icon, duration: pDisplay.duration, role: preset.role, roleLabel: _roleTag(preset.role) },
    partners: preset.partners.map((pt) => {
      const d = _libCardDisplay(pt, libraryList);
      return { type: pt, label: d.label, icon: d.icon, duration: d.duration, role: partnerRole, roleLabel: _roleTag(partnerRole), active: pt === chosenPartner };
    }),
  };
}

function _cascadeCatClass(role) {
  return role === 'attack' ? 'cat-weapon_attack' : 'cat-weapon_defense';
}

/**
 * WP33：配对搭档滚轮条内部 HTML——只渲染与侧边栏同款同尺寸的可选搭档卡。
 * 不再有弹框标题、关闭按钮、主卡重复区和说明文字；卡片结构完全复用侧栏 .lib-item（icon + label），
 * 时长与角色放进 title 悬停提示；绝不使用 select。外层 .w10-cascade-viewport 是固定三卡窗口，
 * 运行时由滚轮拨动整条 .w10-cascade-partners，停在中央焦点的卡片自动成为已选。
 */
/**
 * WP33：有限滚轮环的展示顺序——单份卡片、不循环；把“已选/最推荐”的搭档放到正中槽位 centerSlot = floor((n-1)/2)：
 * 正中槽位及其下方按推荐次序依次放后续候选，剩余候选从紧邻上方往回填到最顶端。
 * 例：8 个候选、默认序号 0 → 展示为 [r7,r6,r5,r0,r1,r2,r3,r4]，r0 在正中，上方 3 张、下方 4 张，向上/向下滚到首尾即止。
 */
export function orderCascadePartners(partners, chosenPartner) {
  const list = Array.isArray(partners) ? partners.slice() : [];
  const n = list.length;
  if (n <= 2) return list;
  const chosenIdx = Math.max(0, list.findIndex((p) => String(p?.type) === String(chosenPartner)));
  const centerSlot = Math.floor((n - 1) / 2);
  const belowCount = n - 1 - centerSlot;
  const out = new Array(n);
  for (let i = centerSlot; i < n; i++) out[i] = list[(chosenIdx + (i - centerSlot)) % n];
  for (let i = centerSlot - 1; i >= 0; i--) out[i] = list[(chosenIdx + belowCount + (centerSlot - i)) % n];
  return out;
}

/**
 * WP33：滚轮条 + 所点一级卡片的“并集外轮廓”几何（旋转的 T 形 / 空心俄罗斯方块）。
 * 输入视口坐标下的竖条矩形 {left,top,right,bottom} 与卡片矩形 {left,top,right,bottom}（卡片左缘贴条右缘、纵向落在条内），
 * 输出一条闭合 SVG 路径（8 个转角、内外圆角：条圆角 drawerRadius、卡片圆角 cardRadius）及带 pad 的外包盒，供 fixed 叠加层定位。
 */
export function buildCascadeOutlineGeometry(drawerBox, cardBox, opts = {}) {
  const d = drawerBox || {};
  const c = cardBox || {};
  const x0 = Number(d.left);
  const y0 = Number(d.top);
  const xr = Number(d.right);
  const x1 = Number(c.left);
  const x2 = Number(c.right);
  const y1 = Number(c.top);
  const y2 = Number(c.bottom);
  const y3 = Number(d.bottom);
  if (![x0, y0, x1, x2, y1, y2, y3].every(Number.isFinite)) return null;
  if (!(x2 > x1 && x1 > x0 && y3 > y2 && y2 > y1 && y1 > y0)) return null;
  // 只接受“卡片左缘贴条右缘”的并集；条与卡片脱开（滚走/错位/有缝隙）时拒绝出图。
  if (Number.isFinite(xr) && Math.abs(xr - x1) > 1.5) return null;
  const rD = Number(opts.drawerRadius) || 8;
  const rC = Number(opts.cardRadius) || 6;
  const pad = Number.isFinite(Number(opts.pad)) ? Number(opts.pad) : 2;
  // 顺时针 8 顶点：[x, y, 圆角]：条左上→条右上→凹角(卡片左上)→卡片右上→卡片右下→凹角(卡片左下)→条右下→条左下
  const pts = [
    [x0, y0, rD], [x1, y0, rD],
    [x1, y1, rC], [x2, y1, rC], [x2, y2, rC], [x1, y2, rC],
    [x1, y3, rD], [x0, y3, rD],
  ];
  const n = pts.length;
  const starts = new Array(n);
  const ends = new Array(n);
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const cur = pts[i];
    const next = pts[(i + 1) % n];
    const v1x = prev[0] - cur[0], v1y = prev[1] - cur[1];
    const v2x = next[0] - cur[0], v2y = next[1] - cur[1];
    const l1 = Math.hypot(v1x, v1y) || 1;
    const l2 = Math.hypot(v2x, v2y) || 1;
    const r = Math.max(0, Math.min(cur[2], l1 / 2, l2 / 2));
    starts[i] = [cur[0] + (v1x / l1) * r, cur[1] + (v1y / l1) * r];
    ends[i] = [cur[0] + (v2x / l2) * r, cur[1] + (v2y / l2) * r];
  }
  const left = x0 - pad;
  const top = y0 - pad;
  const fx = (v) => Math.round((v - left) * 100) / 100;
  const fy = (v) => Math.round((v - top) * 100) / 100;
  let path = `M ${fx(starts[0][0])} ${fy(starts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const cur = pts[i];
    const end = ends[i];
    path += ` Q ${fx(cur[0])} ${fy(cur[1])} ${fx(end[0])} ${fy(end[1])}`;
    const ns = starts[(i + 1) % n];
    path += ` L ${fx(ns[0])} ${fy(ns[1])}`;
  }
  path += ' Z';
  return { d: path, left, top, width: (x2 - x0) + pad * 2, height: (y3 - y0) + pad * 2, pad };
}

export function renderPairCascadeHtml(model) {
  if (!model?.ok) return '';
  const partnerCards = orderCascadePartners(model.partners, model.chosenPartner).map((p) => {
    const tip = `${p.label} · ${Number(p.duration).toFixed(1)}s · ${_roleTag(p.role)}（滚轮拨动到焦点行即自动选中；拖到人物轴即落成对的两张卡）`;
    return `<div class="lib-item ${_cascadeCatClass(p.role)} w10-cascade-card${p.active ? ' w10-cascade-partner-active' : ''}" draggable="true" role="option" aria-selected="${p.active ? 'true' : 'false'}" title="${esc(tip)}" data-cascade-level="2" data-partner-type="${esc(p.type)}" data-type="${esc(p.type)}">`
      + `<div class="icon">${esc(p.icon)}</div><div class="label">${esc(p.label)}</div>`
      + (p.active ? '<span class="w10-cascade-chosen-tag">已选</span>' : '')
      + '</div>';
  }).join('');
  return `<div class="w10-cascade-viewport" data-w10-wheel="1" role="listbox" aria-label="可选搭档卡（滚轮上下拨动自动选中）"><div class="w10-cascade-partners">${partnerCards}</div></div>`;
}

/**
 * WP33：推荐可选范围纯计算——按预设对照关系（resolveCardPreset）计算同一大区里推荐的高亮卡集合。
 * - 已落配对有对手卡：推荐「与该对手卡存在预设绑定」的同角色卡（例如选中某把武器进攻、对手是剑格挡，则推荐所有推荐配剑格挡的进攻卡）；
 * - 未找到对手卡：推荐与该动作默认搭档存在绑定关系的同角色卡；
 * - 仅推荐制：非推荐卡不在此过滤，点击时仍走原替换确认。
 */
export function resolveRecommendedCardsForSelection(host, selectedNode, candidateTypes = []) {
  if (!selectedNode?.type) return { ok: false, recommendedTypes: [], role: null, categoryClass: '', partnerType: null };
  const preset = resolveCardPreset(String(selectedNode.type));
  if (!preset.ok) return { ok: false, recommendedTypes: [], role: null, categoryClass: '', partnerType: null };
  let pool = Array.isArray(candidateTypes) && candidateTypes.length ? candidateTypes.slice() : null;
  if (!pool) {
    const set = new Set();
    for (const [atk, entry] of Object.entries(W10_WEAPON_PAIR_PRESETS)) {
      set.add(atk);
      for (const d of (entry.defenses || [])) set.add(d);
    }
    pool = [...set];
  }
  let partnerType = null;
  try {
    for (const edge of (getCombatState(host || {}).edges || [])) {
      let otherId = null;
      if (String(edge.attackNodeId) === String(selectedNode.id)) otherId = edge.defenseNodeId;
      else if (String(edge.defenseNodeId) === String(selectedNode.id)) otherId = edge.attackNodeId;
      if (otherId) {
        const otherNode = findNode(host, otherId);
        if (otherNode?.type) { partnerType = String(otherNode.type); break; }
      }
    }
  } catch (_) { /* host 极简时无 combat state，走默认搭档兜底 */ }
  const anchorType = partnerType || preset.defaultPartner;
  const recommended = new Set();
  for (const t of pool) {
    const p = resolveCardPreset(String(t));
    if (!p.ok || p.role !== preset.role) continue;
    if (p.partners.includes(anchorType)) recommended.add(String(t));
  }
  return {
    ok: true,
    selectedType: String(selectedNode.type),
    role: preset.role,
    categoryClass: preset.role === 'attack' ? 'cat-weapon_attack' : 'cat-weapon_defense',
    partnerType: anchorType,
    recommendedTypes: [...recommended],
  };
}

/**
 * 预设卡直拖草稿：不提前决定另一端人物轴，由落点轴动态选择另一条人物轴；
 * 落成两个动作块，不再经过旧二级菜单。
 */
export function buildPresetCardDraft(host = {}, options = {}) {
  const preset = resolveCardPreset(options.actionType);
  if (!preset.ok) return preset;
  const partnerType = options.partnerType || preset.defaultPartner;
  if (!preset.partners.includes(partnerType)) {
    return { ok: false, code: 'preset-partner-invalid', actionType: options.actionType, partnerType };
  }
  const role = preset.role;
  const attackType = role === 'attack' ? options.actionType : partnerType;
  const defenseType = role === 'defense' ? options.actionType : partnerType;
  const distance = finiteNumber(options.distance, defaultDistanceForPair(attackType, defenseType));
  const distancePreset = normalizeDistancePreset(options.distancePreset) || 'single';
  return {
    ok: true,
    draft: {
      schema: W10_CARD_DND_MIME,
      role,
      attackType,
      defenseType,
      attackTrackId: '',
      defenseTrackId: '',
      presetId: role === 'attack' ? `${attackType}->${defenseType}` : `${attackType}->${defenseType}`,
      distance,
      distancePreset,
    },
  };
}

function isCharacterTrackOption(track) {
  if (!track) return false;
  const id = String(track.id ?? '');
  if (!id) return false;
  if (track.isCharacterTrack === false) return false;
  if (track.isCameraTrack === true || track.kind === 'camera' || track.kind === 'cameraTrack') return false;
  if (id.startsWith('cam')) return false;
  return true;
}

function pickCounterpartTrack(host, dropTrackId, preferredTrackId) {
  const dropId = String(dropTrackId || '');
  const preferred = String(preferredTrackId || '');
  const tracks = asArray(host?.tracks).filter(isCharacterTrackOption);
  if (preferred && preferred !== dropId && tracks.some((track) => String(track.id) === preferred)) {
    return preferred;
  }
  const other = tracks.find((track) => String(track.id) !== dropId);
  if (other) return String(other.id);
  // 测试/极简 host 可能没有 isCharacterTrack 标记：退回“任意不同 id 的轨道”。
  const fallback = asArray(host?.tracks).find((track) => String(track?.id ?? '') && String(track.id) !== dropId);
  return fallback ? String(fallback.id) : null;
}

function renderRowsHtml(host, rows) {
  const tracks = collectTrackOptions(host);
  if (!rows.length) return '<div class="w10-empty">尚未建立攻击/防守配对。</div>';
  return rows.map((row) => `
    <div class="w10-edge-row" data-edge-id="${esc(row.edgeId)}">
      <div class="w10-edge-line">
        <b>${esc(row.attack.label)}</b>
        <span>→</span>
        <b>${esc(row.defense.label)}</b>
        <em>${esc(row.distance ?? '—')}m</em>
      </div>
      <label>攻击轴
        <select data-w10-role="attack" data-edge-id="${esc(row.edgeId)}">
          ${optionHtml(tracks, row.attack.trackId)}
        </select>
      </label>
      <label>防守轴
        <select data-w10-role="defense" data-edge-id="${esc(row.edgeId)}">
          ${optionHtml(tracks, row.defense.trackId)}
        </select>
      </label>
      <label>互动距离
        <select data-w10-edge-preset data-edge-id="${esc(row.edgeId)}">
          ${distancePresetOptionsHtml(row.distancePreset)}
        </select>
      </label>
      <div class="w10-edge-meta">
        ${row.contactDrift === null ? '接触时间未解析' : `接触漂移 ${row.contactDrift.toFixed(2)}s`}
        ${row.distanceKeyCount ? ` · 自定义距离键 ${row.distanceKeyCount} 点` : ` · ${W10_DISTANCE_PRESET_TABLE[row.distancePreset]?.label || '单次接触'}`}
        ${row.profile ? ` · ${row.profile.mode} ${row.profile.minRange}~${row.profile.maxRange}m / 限幅${row.profile.maxCorrection}m` : ''}
        ${row.feasibility?.status === 'out-of-range' ? ' · ⚠ 超出有效距离（只做限幅修正）' : ''}
        ${row.feasibility?.status === 'unsupported' && row.feasibility?.warning?.code === 'w10-thrown-no-root-warp' ? ' · 投掷类不触发近战位移' : ''}
        ${row.bake ? ` · ${row.bake.stale ? '位移曲线已过期' : `已固化 ${row.bake.attackKeys + row.bake.defenseKeys} 点`}` : ' · 播放时实时求解'}
      </div>
      <div class="w10-edge-actions">
        <button type="button" data-w10-edge-action="align" data-edge-id="${esc(row.edgeId)}"${row.needsContactAlign ? ' class="w10-hot"' : ''}>攻击对齐防守</button>
        <button type="button" data-w10-edge-action="align-defense" data-edge-id="${esc(row.edgeId)}">防守对齐攻击</button>
        <button type="button" data-w10-edge-action="bake" data-edge-id="${esc(row.edgeId)}">${row.bake ? '重新固化位移' : '固化位移'}</button>
        ${row.bake ? `<button type="button" data-w10-edge-action="unbake" data-edge-id="${esc(row.edgeId)}">清除曲线</button>` : ''}
      </div>
    </div>
  `).join('');
}

/**
 * 兼容导出：返回当前 host 的配对行 HTML（不再包含旧“格斗成对动作”手工创建表单）。
 * 实际侧栏渲染由 renderSelectionDetailHtml 按选中动作收敛展示。
 */
export function renderPanelHtml(host = {}, catalog = {}, formState = {}) {
  const rows = collectBridgeRows(host);
  return `
    <style>${W10_PANEL_STYLE}</style>
    <div class="w10-title">⚔ 已建立配对（选中动作后显示详情与操作）</div>
    <div class="w10-edge-list">${renderRowsHtml(host, rows)}</div>
  `;
}

function selectionNodeInfoHtml(host, node, trackId, boundRowCount) {
  const meta = getActionMeta(node.type) || {};
  const track = asArray(host.tracks).find((item) => String(item.id) === String(trackId));
  const trackLabel = track?.label || track?.name || trackId || '未归属人物轴';
  const role = engagementRoleOfAction(node.type, meta);
  const roleLabel = role === 'attack' ? '攻击动作' : role === 'defense' ? '防守动作' : '动作';
  const boundLead = boundRowCount ? `已绑定 ${boundRowCount} 条攻守配对。` : '';
  const syncTail = boundRowCount ? '并同步更新配对' : '';
  const hintText = role === 'attack'
    ? `${boundLead}点击右侧攻击动作卡会先确认再原位替换${syncTail}；点击防守卡或其他动作卡不会替换，只提示“无对应关系”。`
    : role === 'defense'
      ? `${boundLead}点击右侧防守动作卡会先确认再原位替换${syncTail}；点击攻击卡或其他动作卡不会替换，只提示“无对应关系”。`
      : `${boundLead}点击右侧其他动作卡会先确认再原位替换；未选中动作时点击卡片只是拾取，拖到人物轴才落块。`;
  return `
    <div class="w10-selection-card" data-w10-selected-node="${esc(node.id)}">
      <b>${esc(nodeLabel(node))}</b>
      <div class="w10-selection-meta">类型 ${esc(node.type)} · ${esc(roleLabel)} · 人物轴 ${esc(trackLabel)} · @${Number(node.time || 0).toFixed(1)}s · 时长 ${Number(node.duration || 0).toFixed(1)}s</div>
      <div class="w10-selection-hint">${hintText}</div>
    </div>
  `;
}

function pairDefenseShareSuffix(interaction) {
  if (!interaction || interaction.defenseShare === undefined || interaction.defenseShare === null) return '';
  const effective = Number(interaction.defenseShare);
  const shareText = Number.isFinite(effective) ? `${Math.round(effective * 100)}%` : '0%';
  if (interaction.defenseShareBypassedByPath) {
    const requested = Number(interaction.requestedDefenseShare);
    const reqText = Number.isFinite(requested) ? `${Math.round(requested * 100)}%` : '—';
    return ` · 守方带移动路径，分担 ${reqText} 已旁路`;
  }
  if (effective > 1e-6) return ` · 守方分担 ${shareText}`;
  return '';
}

function pairCurveReadoutText(interaction) {
  if (!interaction?.ok) return '';
  const isEvade = interaction.mode === 'evade_weapon';
  const prefix = isEvade ? '闪避追距 · 不锁接触点 · ' : '';
  const curve = interaction.curve || {};
  const base = Number(interaction.baseDistance);
  const desired = Number(interaction.desiredDistance);
  const delta = Number(interaction.delta);
  const deltaText = `${delta >= 0 ? '+' : ''}${delta.toFixed(2)}`;
  const shareSuffix = pairDefenseShareSuffix(interaction);
  const keyCount = Array.isArray(curve.keys) ? curve.keys.length : 0;
  if (curve.active && curve.speed > 0) {
    const dirLabel = curve.direction === 'separate' ? '相离' : (curve.direction === 'approach+separate' ? '相近+相离' : '相近');
    return `${prefix}${dirLabel} ${Number(curve.speed).toFixed(1)}m/s · 当前目标 ${desired.toFixed(2)}m（${deltaText}）${shareSuffix}`;
  }
  if (curve.active && (keyCount > 2 || (!curve.legacy && keyCount > 0))) {
    // WP39-D：显式多键距离曲线不是“旧自定义曲线”，按真实形态读作多段距离曲线。
    return `${prefix}多段距离曲线（${keyCount} 键）· 当前目标 ${desired.toFixed(2)}m（${deltaText}）${shareSuffix}`;
  }
  if (curve.active) {
    return `${prefix}旧自定义曲线 · 当前目标 ${desired.toFixed(2)}m（${deltaText}）${shareSuffix}`;
  }
  return `${prefix}固定期望距离 ${Number.isFinite(base) ? base.toFixed(2) : '—'}m（${Number(interaction.time).toFixed(2)}s）${shareSuffix}`;
}

/**
 * WP25：极简攻守互动控件（只包含：复原键、相近/相离开关、时间线滑轴、速度滑轴）。
 * 只在选中的是“已绑定武器攻/防动作”时返回 HTML；普通动作、未绑定动作、投掷类返回空。
 * 不渲染旧的对齐/换轴/预设下拉/批量修复/详情卡。
 */
export function renderPairCurvePanelHtml(host = {}, selectedNodeId = null, options = {}) {
  const selectedId = selectedNodeId != null ? String(selectedNodeId) : '';
  if (!selectedId) return '';
  const node = findNode(host, selectedId);
  if (!node) return '';
  if (!resolveW10WeaponRole(node.type)) return '';
  const edgeIds = collectW10CurveEdgeIds(host, selectedId);
  if (!edgeIds.length) return '';
  const primaryEdgeId = edgeIds[0];
  const rawTime = options.time != null ? Number(options.time) : NaN;
  let interaction = getCombatEdgeInteraction(host, primaryEdgeId, Number.isFinite(rawTime) ? rawTime : null);
  if (!interaction.ok) return '';
  const range = interaction.range || { start: interaction.contactAt, end: interaction.contactAt, contactAt: interaction.contactAt };
  let selectedTime = Number.isFinite(rawTime) ? rawTime : range.contactAt;
  selectedTime = Math.max(range.start, Math.min(range.end, selectedTime));
  interaction = getCombatEdgeInteraction(host, primaryEdgeId, selectedTime);
  if (!interaction.ok) return '';
  const curve = interaction.curve || {};
  const direction = curve.direction === 'separate' ? 'separate' : 'approach';
  const speedVal = Number((curve.active && Number(curve.speed) > 0 ? Number(curve.speed) : 0).toFixed(1));
  const readout = pairCurveReadoutText(interaction);
  const isEvade = interaction.mode === 'evade_weapon';
  // WP37-04：evade 也允许设相近/相离速度曲线；仅 thrown 类不做根位移曲线控件。
  const curveDisabled = interaction.mode === 'thrown' ? ' disabled' : '';
  const directionTitle = isEvade ? '移动防守按距离曲线追距/放距，不锁接触点' : '切换相近/相离方向';
  // WP39-D：防守方分担比例（defenseShare）透明化——可读可调，移动防守/投掷按其真实生效口径禁用或标注旁路。
  const shareValue = Number(interaction.requestedDefenseShare ?? interaction.defenseShare ?? 0);
  const sharePct = Math.round((Number.isFinite(shareValue) ? Math.max(0, Math.min(1, shareValue)) : 0) * 100);
  const shareBypassed = interaction.defenseShareBypassedByPath === true;
  const shareDisabled = (isEvade || interaction.mode === 'thrown' || shareBypassed) ? ' disabled' : '';
  const shareHint = shareBypassed
    ? '防守方带移动路径：分担比例已写入但播放时按 0 旁路（位移由 path 执行）'
    : (isEvade ? '移动防守由 path 追距/放距，不参与二次修正分担' : '防守方在二次修正中分担的相对位移比例（仅近战对峙生效）');
  return `
    <div id="w10PairCurvePanel" class="w10-mini-panel" data-w10-curve-panel="1" data-edge-ids="${esc(edgeIds.join(','))}" data-direction="${esc(direction)}" data-speed="${speedVal}" data-mode="${esc(interaction.mode || 'melee_weapon')}" data-defense-share="${esc(shareValue)}">
      <div class="w10-mini-row">
        <button id="w10CurveResetBtn" type="button" title="复原当前配对的接近/相离曲线；再次点击可恢复上次设置"${curveDisabled}>复原</button>
        <button id="w10CurveDirectionSwitch" type="button" role="switch" aria-checked="${direction === 'separate' ? 'true' : 'false'}" data-direction="${esc(direction)}" title="${directionTitle}"${curveDisabled}>
          <span class="${direction === 'approach' ? 'active' : ''}" data-dir="approach">相近</span>
          <span class="${direction === 'separate' ? 'active' : ''}" data-dir="separate">相离</span>
        </button>
      </div>
      <label class="w10-mini-slider">
        <span>时间</span>
        <input id="w10CurveTimeSlider" type="range" min="${range.start}" max="${range.end}" step="0.01" value="${selectedTime}" aria-label="配对互动时间">
        <span class="w10-mini-val" id="w10CurveTimeVal">${selectedTime.toFixed(2)}s</span>
      </label>
      <label class="w10-mini-slider">
        <span>速度</span>
        <input id="w10CurveSpeedSlider" type="range" min="0" max="${W10_PAIR_SPEED_MAX}" step="0.1" value="${speedVal}" aria-label="相近或相离平均速度"${curveDisabled}>
        <span class="w10-mini-val" id="w10CurveSpeedVal">${speedVal.toFixed(1)}m/s</span>
      </label>
      <label class="w10-mini-slider" title="${esc(shareHint)}">
        <span>守方</span>
        <input id="w10CurveDefenseShareSlider" type="range" min="0" max="1" step="0.05" value="${shareValue}" aria-label="防守方分担比例"${shareDisabled}>
        <span class="w10-mini-val" id="w10CurveDefenseShareVal">${sharePct}%</span>
      </label>
      ${shareBypassed ? `<div class="w10-mini-readout" id="w10DefenseShareBypassHint">${esc(shareHint)}</div>` : ''}
      <div class="w10-mini-readout" id="w10CurveReadout" aria-live="polite">${esc(readout)}</div>
    </div>
  `;
}

/**
 * 选中态详情：未选中返回空；普通动作只展示动作信息；已绑定动作展示配对详情与操作。
 */
export function renderSelectionDetailHtml(host = {}, catalog = {}, options = {}) {
  const selectedNodeId = options.selectedNodeId != null ? String(options.selectedNodeId) : '';
  if (!selectedNodeId) return '';
  const node = findNode(host, selectedNodeId);
  if (!node) return '';
  const trackId = findNodeTrack(host, selectedNodeId);
  const rows = collectBridgeRows(host).filter((row) => (
    String(row.attack.nodeId) === selectedNodeId || String(row.defense.nodeId) === selectedNodeId
  ));
  const staleBakeCount = rows.filter((row) => row.bake?.stale).length;
  let repairSummary = { stale: staleBakeCount, invalid: 0, missingEndpoints: 0 };
  try {
    const diagnosis = inspectW10DerivedArtifacts(host);
    if (diagnosis?.ok && diagnosis.summary) repairSummary = diagnosis.summary;
  } catch {
    // 诊断失败时退回行级 stale 统计；不阻断详情渲染。
  }
  const repairCount = (repairSummary.stale || 0)
    + (repairSummary.invalid || 0)
    + (repairSummary.missingEndpoints || 0);

  if (!rows.length) {
    return `
      ${selectionNodeInfoHtml(host, node, trackId, 0)}
      <div id="w10Message" aria-live="polite"></div>
    `;
  }
  return `
    <div class="w10-title">🎬 选中动作与格斗配对详情</div>
    ${selectionNodeInfoHtml(host, node, trackId, rows.length)}
    <div class="w10-edge-list">${renderRowsHtml(host, rows)}</div>
    <div class="w10-actions">
      <button id="w10UndoBtn" type="button">撤销</button>
      <button id="w10BatchRepairBtn" type="button"${repairCount ? '' : ' disabled'} title="批量修复 W10 派生：过期重烘焙、invalid 清除坏快照、缺失端点清除失联曲线；均可逐条撤销">批量修复派生${repairCount ? `（${repairCount}）` : ''}</button>
    </div>
    <div id="w10Message" aria-live="polite"></div>
  `;
}

/** 兼容旧判据引用：旧二级配对菜单已退场，仅返回提示（UI 不再调用）。 */
export function renderCardMenuHtml(host = {}, catalog = {}, actionType = '', role = 'attack') {
  const preset = resolveCardPreset(actionType);
  if (preset.ok) {
    return `<div class="w10-card-menu-title">预设卡直拖（旧二级菜单已下线）</div>
      <div class="w10-card-hint">${esc(actionType)}：${preset.presets.map((item) => esc(item.partnerLabel)).join(' / ')}；拖到人物轴直接生成攻防两块。</div>`;
  }
  return `<div class="w10-card-menu-title">预设卡直拖（旧二级菜单已下线）</div>
    <div class="w10-card-hint">普通动作卡仍按单块拖放；武器攻/防卡使用后台预设直接拖出双块。</div>`;
}

export function mountW10CombatPanel(options = {}) {
  const container = options.container;
  const getHost = options.getHost || (() => ({}));
  const refreshAll = options.refreshAll || (() => {});
  const getLibrary = options.getLibrary || (() => ({}));
  const getSelectedNodeId = options.getSelectedNodeId || (() => null);
  const getSelectedActionNode = options.getSelectedActionNode || null;
  let lastMessage = { text: '', isError: true, tone: '' };
  let pendingReplace = null;
  let roleNotice = null;
  let pickedActionType = '';
  let suppressClickUntil = 0;
  let cardMessageEl = null;
  let lastScrolledSelectionKey = '';

  function ensureDomHooks() {
    if (typeof document === 'undefined') return;
    const libTab = container?.closest?.('#libTab') || document.getElementById('libTab');
    if (libTab && !cardMessageEl) {
      cardMessageEl = document.getElementById('w10CardMessage');
      if (!cardMessageEl) {
        cardMessageEl = document.createElement('div');
        cardMessageEl.id = 'w10CardMessage';
        cardMessageEl.setAttribute('aria-live', 'polite');
        if (container?.parentNode === libTab) libTab.insertBefore(cardMessageEl, container);
        else libTab.appendChild(cardMessageEl);
      }
    }
  }

  function applyMessage() {
    const targets = [container?.querySelector('#w10Message'), cardMessageEl].filter(Boolean);
    const color = lastMessage.tone === 'warn'
      ? '#fcd34d'
      : (lastMessage.isError ? '#fca5a5' : '#86efac');
    for (const el of targets) {
      el.textContent = lastMessage.text || '';
      el.style.color = color;
    }
  }

  function message(text, isError = true, tone = '') {
    lastMessage = { text: text || '', isError, tone };
    applyMessage();
  }

  function selectedActionNode() {
    const id = getSelectedNodeId ? getSelectedNodeId() : null;
    if (!id) return null;
    const host = getHost() || {};
    if (typeof getSelectedActionNode === 'function') {
      const node = getSelectedActionNode(id);
      if (node) return node;
    }
    const node = findNode(host, id);
    if (!node) return null;
    if (typeof host._isFreeCamNode === 'function' && host._isFreeCamNode(node)) return null;
    return node;
  }

  function flattenLibrary() {
    const list = [];
    for (const items of Object.values(getLibrary() || {})) {
      for (const def of asArray(items)) {
        if (def?.type) list.push(def);
      }
    }
    return list;
  }

  function libraryDefFor(actionType, card = null) {
    const found = flattenLibrary().find((def) => def.type === actionType);
    if (found) return { ...found };
    const meta = getActionMeta(actionType) || {};
    const dataset = card?.dataset || {};
    let joints = null;
    if (dataset.joints) {
      try { joints = JSON.parse(dataset.joints); } catch { joints = null; }
    }
    return {
      type: actionType,
      label: dataset.label || meta.cn?.[0] || actionType,
      duration: finiteNumber(dataset.duration, meta.duration ?? 2),
      intensity: finiteNumber(dataset.intensity, 1),
      joints,
      animState: meta.stance || 'neutral',
    };
  }

  function hideRoleNotice() {
    roleNotice = null;
    if (typeof document === 'undefined') return;
    const bar = document.getElementById('w10RoleNoticeBar');
    if (bar) bar.style.display = 'none';
  }

  function hideReplaceConfirm() {
    pendingReplace = null;
    hideRoleNotice();
    if (typeof document === 'undefined') return;
    const bar = document.getElementById('w10ReplaceConfirmBar');
    if (bar) bar.style.display = 'none';
  }

  function showRoleNotice(selectedNode, text) {
    roleNotice = { nodeId: String(selectedNode.id), text };
    if (typeof document === 'undefined') return;
    const libTab = container?.closest?.('#libTab') || document.getElementById('libTab');
    if (!libTab) return;
    let bar = document.getElementById('w10RoleNoticeBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'w10RoleNoticeBar';
      bar.setAttribute('role', 'status');
      bar.setAttribute('aria-live', 'polite');
      libTab.insertBefore(bar, libTab.firstChild || null);
    }
    bar.textContent = text;
    bar.style.display = '';
  }

  function renderReplaceConfirm(selectedNode, actionType) {
    if (typeof document === 'undefined') return;
    ensureDomHooks();
    hideRoleNotice();
    const libTab = container?.closest?.('#libTab') || document.getElementById('libTab');
    if (!libTab) return;
    let bar = document.getElementById('w10ReplaceConfirmBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'w10ReplaceConfirmBar';
      bar.setAttribute('role', 'status');
      libTab.insertBefore(bar, libTab.firstChild || null);
    }
    const def = libraryDefFor(actionType);
    const newLabel = def.label || getActionMeta(actionType)?.cn?.[0] || actionType;
    const host = getHost() || {};
    const state = getCombatState(host);
    const boundCount = (state.edges || []).filter((edge) => (
      String(edge.attackNodeId) === String(selectedNode.id) || String(edge.defenseNodeId) === String(selectedNode.id)
    )).length;
    bar.innerHTML = `
      <div id="w10ReplaceConfirmText">现有动作：${esc(nodeLabel(selectedNode))} → 替换为：${esc(newLabel)}${boundCount ? `（同步更新 ${boundCount} 条攻守配对）` : ''}</div>
      <div class="w10-replace-actions">
        <button id="w10ReplaceConfirmBtn" type="button">确认替换</button>
        <button id="w10ReplaceCancelBtn" type="button">取消</button>
      </div>
    `;
    bar.style.display = '';
    bar.querySelector('#w10ReplaceCancelBtn')?.addEventListener('click', () => {
      hideReplaceConfirm();
      message('已取消替换。', false);
    });
    bar.querySelector('#w10ReplaceConfirmBtn')?.addEventListener('click', () => {
      if (!pendingReplace) return;
      const current = findNode(getHost() || {}, pendingReplace.nodeId);
      if (!current) {
        hideReplaceConfirm();
        message('现有动作已不存在，替换取消。', true);
        refresh();
        return;
      }
      const hostNow = getHost() || {};
      const defNow = libraryDefFor(pendingReplace.actionType);
      const oldLabel = nodeLabel(current);
      const result = replaceCombatNodeAction(hostNow, pendingReplace.nodeId, defNow, {
        metadata: { source: 'w10-library-confirm-replace' },
      });
      if (!result.ok) {
        message(`替换失败：${describeW10Failure(result, '替换失败')}`, true);
        return;
      }
      const edgeNote = result.edgeIds?.length ? `，同步更新 ${result.edgeIds.length} 条攻守配对` : '';
      message(result.changed
        ? `已将「${oldLabel}」替换为「${defNow.label || pendingReplace.actionType}」${edgeNote}。`
        : '动作未变化，无需替换。', false);
      pendingReplace = null;
      hideReplaceConfirm();
      const currentTime = Number(hostNow.timeline?.currentTime);
      if (result.changed && typeof hostNow.seek === 'function' && Number.isFinite(currentTime)) {
        try { hostNow.seek(currentTime); } catch { /* refreshAll 会重建时间线。 */ }
      }
      refreshAll();
      refresh();
    });
  }

  function showReplaceConfirm(actionType) {
    const selectedNode = selectedActionNode();
    if (!selectedNode) return false;
    if (selectedNode.type === actionType) {
      message(`当前选中的已经是「${nodeLabel(selectedNode)}」，无需替换。`, false);
      hideReplaceConfirm();
      return true;
    }
    const relation = evaluateW10ReplaceRelation(selectedNode, actionType);
    if (!relation.ok && relation.code === 'role-mismatch') {
      hideReplaceConfirm();
      const oldRoleName = relation.selectedRole === 'attack' ? '攻击动作' : '防守动作';
      const clickedRoleName = relation.actionRole === 'attack'
        ? '攻击动作'
        : relation.actionRole === 'defense' ? '防守动作' : '其他动作';
      const newLabel = libraryDefFor(actionType).label || getActionMeta(actionType)?.cn?.[0] || actionType;
      const noticeText = `无对应关系：当前选中的是${oldRoleName}「${nodeLabel(selectedNode)}」，只能替换为${oldRoleName}卡；「${newLabel}」属于${clickedRoleName}卡，不会替换。`;
      message(noticeText, true, 'warn');
      showRoleNotice(selectedNode, noticeText);
      return true;
    }
    hideRoleNotice();
    pendingReplace = { nodeId: String(selectedNode.id), actionType };
    renderReplaceConfirm(selectedNode, actionType);
    return true;
  }

  function currentLibraryScope() {
    if (typeof document === 'undefined') return null;
    return container?.closest?.('#libTab') || document.getElementById('libTab');
  }

  const chosenPartnerByCard = Object.create(null);
  let cascadeEl = null;
  let cascadeOpenFor = null;
  let cascadeOutsideHandler = null;
  let lastRecommendedSnapshot = { ok: false, recommendedTypes: [] };
  // 滚轮环运行时状态：cascadePartners 是有限搭档列表的展示顺序（长度 n，单份卡片、不循环）。
  // cascadeActiveIndex 即“已选”搭档在展示数组里的下标；打开时已选/最推荐项排在上方有 k 张、下方有 n-1-k 张的正中槽位，
  // 滚轮向上、向下都只在本列表范围内步进，到两端即止（不循环、不克隆副本）。
  let cascadePartners = [];
  let cascadeActiveIndex = 0;
  let cascadeWheelAcc = 0;
  let cascadeWheelLockUntil = 0;
  let cascadeWheelHandler = null;
  // 并集外轮廓（旋转 T 形单边框）：所点一级卡片 DOM、fixed 描边叠加层与其 scroll/resize 同步句柄。
  let cascadeAnchorCard = null;
  let cascadeOutlineEl = null;
  let cascadeOutlineHandler = null;

  function removeCascadeOutline() {
    if (cascadeOutlineHandler && typeof window !== 'undefined') {
      window.removeEventListener('scroll', cascadeOutlineHandler, true);
      window.removeEventListener('resize', cascadeOutlineHandler);
      cascadeOutlineHandler = null;
    }
    if (cascadeOutlineEl?.parentNode) cascadeOutlineEl.parentNode.removeChild(cascadeOutlineEl);
    cascadeOutlineEl = null;
    if (cascadeAnchorCard) cascadeAnchorCard.classList.remove('w10-cascade-anchor');
    cascadeAnchorCard = null;
  }

  /** 按“条（fixed left/top，不随入场动画偏移）+ 所点卡片实时矩形”重算并集外轮廓；卡片滚离条或不再贴合时先隐藏描边，避免画出错位形状。 */
  function syncCascadeOutline() {
    if (!cascadeEl || !cascadeAnchorCard || !cascadeOutlineEl) return;
    const dw = cascadeEl.offsetWidth || 103;
    const dh = cascadeEl.offsetHeight || 238;
    const left = parseFloat(cascadeEl.style.left);
    const top = parseFloat(cascadeEl.style.top);
    const cr = cascadeAnchorCard.getBoundingClientRect?.();
    if (!Number.isFinite(left) || !Number.isFinite(top) || !cr || !(cr.width > 0)) {
      cascadeOutlineEl.style.visibility = 'hidden';
      return;
    }
    const geo = buildCascadeOutlineGeometry(
      { left, top, right: left + dw, bottom: top + dh },
      { left: cr.left, right: cr.right, top: cr.top, bottom: cr.bottom },
    );
    if (!geo || Math.abs(cr.left - (left + dw)) > 1.5 || cr.top < top - 0.5 || cr.bottom > top + dh + 0.5) {
      cascadeOutlineEl.style.visibility = 'hidden';
      return;
    }
    cascadeOutlineEl.style.visibility = '';
    cascadeOutlineEl.style.left = `${geo.left}px`;
    cascadeOutlineEl.style.top = `${geo.top}px`;
    cascadeOutlineEl.style.width = `${geo.width}px`;
    cascadeOutlineEl.style.height = `${geo.height}px`;
    const svg = cascadeOutlineEl.querySelector('svg');
    const pathEl = cascadeOutlineEl.querySelector('path');
    if (svg) {
      svg.setAttribute('viewBox', `0 0 ${geo.width} ${geo.height}`);
      svg.setAttribute('width', String(geo.width));
      svg.setAttribute('height', String(geo.height));
    }
    if (pathEl) pathEl.setAttribute('d', geo.d);
  }

  function closePairCascade() {
    if (cascadeWheelHandler && typeof window !== 'undefined') {
      window.removeEventListener('wheel', cascadeWheelHandler, true);
      cascadeWheelHandler = null;
    }
    removeCascadeOutline();
    if (cascadeOutsideHandler && typeof document !== 'undefined') {
      document.removeEventListener('pointerdown', cascadeOutsideHandler, true);
      cascadeOutsideHandler = null;
    }
    if (cascadeEl && cascadeEl.parentNode) cascadeEl.parentNode.removeChild(cascadeEl);
    cascadeEl = null;
    cascadeOpenFor = null;
    cascadePartners = [];
    cascadeActiveIndex = 0;
    cascadeWheelAcc = 0;
    cascadeWheelLockUntil = 0;
  }

  function writePairDragData(dataTransfer, actionType, partnerType, role) {
    const draftResult = buildPresetCardDraft(getHost(), {
      actionType,
      role,
      partnerType,
    });
    if (!draftResult.ok) return draftResult;
    if (dataTransfer) {
      dataTransfer.setData(W10_CARD_DND_MIME, JSON.stringify(draftResult.draft));
      dataTransfer.setData('application/x-cut-src', 'w10-card');
      dataTransfer.effectAllowed = 'copy';
    }
    return draftResult;
  }

  /** 把某张搭档记为当前主卡的已选搭档，并同步侧栏拾取高亮与提示（滚轮焦点变化 / 点选 / 拖动共用）。 */
  function applyPartnerChoice(primaryType, partnerType) {
    chosenPartnerByCard[primaryType] = partnerType;
    hideRoleNotice();
    pickedActionType = primaryType;
    const scope = currentLibraryScope() || document;
    scope.querySelectorAll?.('.lib-item.w10-picked').forEach((n) => n.classList.remove('w10-picked'));
    scope.querySelectorAll?.('.lib-item[data-type]').forEach((n) => {
      if (n.dataset.type === primaryType) n.classList.add('w10-picked');
    });
    message(`已选搭配：${nodeLabel({ type: primaryType })} + ${nodeLabel({ type: partnerType })}（拖这张搭档卡或侧栏主卡到人物轴，即落成对的两张卡）。`, false);
  }

  /**
   * 重绘滚轮环焦点：cascadeActiveIndex 指向的卡片加绿色高亮与“已选”角标，其余移除；
   * 整条 .w10-cascade-partners 用 translateY 滑动，让该卡片的中线停在窗口正中行（与一级卡片框框对齐）；
   * 列表有限：滑到首/尾时按窗口边缘夹紧，不越界、不循环。
   */
  function paintCascadeActive() {
    if (!cascadeEl) return;
    const viewport = cascadeEl.querySelector('.w10-cascade-viewport');
    const strip = cascadeEl.querySelector('.w10-cascade-partners');
    const cards = Array.from(cascadeEl.querySelectorAll('[data-cascade-level="2"]'));
    if (!viewport || !strip || !cards.length) return;
    const pos = Math.max(0, Math.min(cards.length - 1, cascadeActiveIndex));
    cards.forEach((el, i) => {
      const on = i === pos;
      el.classList.toggle('w10-cascade-partner-active', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
      const tag = el.querySelector('.w10-cascade-chosen-tag');
      if (on && !tag) {
        const span = document.createElement('span');
        span.className = 'w10-cascade-chosen-tag';
        span.textContent = '已选';
        el.appendChild(span);
      } else if (!on && tag) {
        tag.remove();
      }
    });
    const activeCard = cards[pos];
    // 用渲染后的真实几何量算位移（offsetTop/offsetHeight 会取整，导致已选框与一级卡片差约 1px）：
    // 已选卡与视口当前中线之差 delta，叠加当前实际 translate 后反推出让两者中线重合的目标位移。
    const vpRect = viewport.getBoundingClientRect();
    const ar = activeCard.getBoundingClientRect();
    const matrix = typeof getComputedStyle === 'function' ? getComputedStyle(strip).transform : 'none';
    const curTy = (matrix && matrix.startsWith('matrix(')) ? (parseFloat(matrix.slice(7, -1).split(',')[5]) || 0) : 0;
    const delta = (ar.top + ar.height / 2) - (vpRect.top + vpRect.height / 2);
    const maxShift = Math.max(0, strip.getBoundingClientRect().height - vpRect.height);
    let ty = Math.max(-maxShift, Math.min(0, curTy - delta));
    ty = Math.round(ty * 10) / 10;
    strip.style.transform = `translateY(${ty}px)`;
  }

  /** 滚轮步进：dir=+1 下一张 / -1 上一张；有限列表，到首端/尾端即止（不循环）。焦点变化即自动改写已选搭档。 */
  function stepCascade(dir) {
    if (!cascadeEl || !cascadeOpenFor) return false;
    const primaryType = cascadeOpenFor;
    const n = cascadePartners.length;
    if (!n) return false;
    const next = Math.max(0, Math.min(n - 1, cascadeActiveIndex + dir));
    if (next === cascadeActiveIndex) {
      paintCascadeActive();
      return false;
    }
    cascadeActiveIndex = next;
    applyPartnerChoice(primaryType, cascadePartners[next]);
    paintCascadeActive();
    return true;
  }

  /**
   * 窗口级滚轮捕获：鼠标停在滚轮条上、或仍停在动作库（刚点卡片的位置）上拨动滚轮，都驱动同一根条步进，
   * 并阻止动作库/页面跟着滚走；在页面其他区域（画布缩放、镜头功能区、时间线）滚轮保持原行为。
   */
  function handleCascadeWheel(ev) {
    if (!cascadeEl) return;
    const target = ev.target;
    const inDrawer = !!(target && cascadeEl.contains && cascadeEl.contains(target));
    const libScope = currentLibraryScope();
    const inLibrary = !!(libScope && target && libScope.contains && libScope.contains(target));
    if (!inDrawer && !inLibrary) return;
    ev.preventDefault();
    const unit = ev.deltaMode === 1 ? 16 : (ev.deltaMode === 2 ? 400 : 1);
    const dy = Number(ev.deltaY || 0) * unit;
    if (!Number.isFinite(dy) || dy === 0) return;
    const now = Date.now();
    if (now < cascadeWheelLockUntil) { cascadeWheelAcc = 0; return; }
    cascadeWheelAcc += dy;
    if (Math.abs(cascadeWheelAcc) < 18) return;
    const dir = cascadeWheelAcc > 0 ? 1 : -1;
    cascadeWheelAcc = 0;
    cascadeWheelLockUntil = now + 120;
    stepCascade(dir);
  }

  function renderCascadeBody(primaryType) {
    if (!cascadeEl) return;
    const preset = resolveCardPreset(primaryType);
    const model = buildPairCascadeModel(primaryType, {
      chosenPartner: chosenPartnerByCard[primaryType],
      libraryList: flattenLibrary(),
    });
    cascadeEl.innerHTML = renderPairCascadeHtml(model);
    if (!model.ok || !preset.ok) { cascadePartners = []; return; }
    // 展示顺序与 renderPairCascadeHtml 一致：已选/最推荐项旋转到正中槽位（上方 k 张、下方 n-1-k 张），单份卡片、不循环。
    cascadePartners = orderCascadePartners(model.partners, String(model.chosenPartner)).map((p) => String(p.type));
    const chosenIdx = cascadePartners.indexOf(String(model.chosenPartner));
    cascadeActiveIndex = chosenIdx >= 0 ? chosenIdx : 0;
    cascadeWheelAcc = 0;
    const strip = cascadeEl.querySelector('.w10-cascade-partners');
    if (strip) strip.style.transition = 'none';
    paintCascadeActive();
    if (strip) {
      void strip.offsetHeight;
      strip.style.transition = '';
    }
    const allCards = () => (cascadeEl ? Array.from(cascadeEl.querySelectorAll('[data-cascade-level="2"]')) : []);
    allCards().forEach((el) => {
      const partnerType = el.dataset.partnerType || el.dataset.type;
      el.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (Date.now() < suppressClickUntil) return;
        const idx = allCards().indexOf(el);
        if (idx < 0) return;
        cascadeActiveIndex = idx;
        applyPartnerChoice(primaryType, partnerType);
        paintCascadeActive();
      });
      el.addEventListener('dragstart', (ev) => {
        // 直接拖滑出条里的搭档卡：被拖的这张搭档落在落点人物轴，原主卡作为搭档落另一条轴。
        const res = writePairDragData(ev.dataTransfer, partnerType, primaryType, model.role === 'attack' ? 'defense' : 'attack');
        if (!res.ok) { ev.preventDefault(); return; }
        suppressClickUntil = Date.now() + 500;
        // 拖动某张搭档即视为选定它；延后到 dragstart 结束再同步焦点与高亮，避免打断拖拽。
        setTimeout(() => {
          if (!cascadeEl || cascadeOpenFor !== primaryType) return;
          const idx = allCards().indexOf(el);
          if (idx < 0) return;
          cascadeActiveIndex = idx;
          chosenPartnerByCard[primaryType] = partnerType;
          paintCascadeActive();
        }, 60);
      });
    });
  }

  function openPairCascade(actionType, anchorCard = null) {
    if (typeof document === 'undefined') return null;
    const model = buildPairCascadeModel(actionType, { chosenPartner: chosenPartnerByCard[actionType], libraryList: flattenLibrary() });
    if (!model.ok) return null;
    closePairCascade();
    cascadeEl = document.createElement('div');
    cascadeEl.className = 'w10-pair-cascade';
    cascadeEl.id = 'w10PairCascadeLayer';
    cascadeEl.dataset.w10CascadeFor = String(actionType);
    document.body.appendChild(cascadeEl);
    cascadeOpenFor = String(actionType);
    cascadeWheelHandler = handleCascadeWheel;
    window.addEventListener('wheel', cascadeWheelHandler, { passive: false, capture: true });
    renderCascadeBody(String(actionType));
    // 触发卡片左侧滚轮环：右缘紧贴所点卡片左缘（zero gap；无卡片几何时退到动作库左缘）；
    // 纵向中线与所点卡片中心对齐，使窗口正中行的“已选”框框与一级卡片齐平，候选卡在上下两行；整体夹在视口内。
    const libRect = currentLibraryScope()?.getBoundingClientRect?.();
    const rect = anchorCard?.getBoundingClientRect?.();
    const drawerRect = cascadeEl.getBoundingClientRect();
    const drawerW = drawerRect.width || 103;
    const drawerH = drawerRect.height || 238;
    const viewportH = window.innerHeight || 600;
    let left = null;
    if (rect && rect.width > 0) left = rect.left - drawerW;
    else if (libRect && libRect.width > 0) left = libRect.left - drawerW;
    if (left === null) left = 8;
    cascadeEl.style.left = `${Math.round(Math.max(4, left) * 10) / 10}px`;
    const anchorCenter = rect ? rect.top + rect.height / 2 : 72 + drawerH / 2;
    const top = Math.max(8, Math.min(anchorCenter - drawerH / 2, Math.max(8, viewportH - drawerH - 8)));
    cascadeEl.style.top = `${Math.round(top * 10) / 10}px`;
    // 并集外轮廓：条与所点卡片合成一条闭合的浅灰细边（条内边框/卡片琥珀拾取框临时隐去，避免内部接缝与色彩冲突）。
    if (anchorCard && rect && rect.width > 0) {
      cascadeAnchorCard = anchorCard;
      anchorCard.classList.add('w10-cascade-anchor');
      cascadeEl.classList.add('w10-cascade-attached');
      cascadeOutlineEl = document.createElement('div');
      cascadeOutlineEl.className = 'w10-pair-cascade-outline';
      cascadeOutlineEl.dataset.w10CascadeOutlineFor = String(actionType);
      cascadeOutlineEl.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path fill="none" stroke="rgba(203,213,225,.5)" stroke-width="1.2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>';
      document.body.appendChild(cascadeOutlineEl);
      syncCascadeOutline();
      cascadeOutlineHandler = () => syncCascadeOutline();
      window.addEventListener('scroll', cascadeOutlineHandler, true);
      window.addEventListener('resize', cascadeOutlineHandler);
    }
    cascadeOutsideHandler = (ev) => {
      if (!cascadeEl) return;
      if (cascadeEl.contains(ev.target)) return;
      if (ev.target?.closest?.(`[data-type="${String(actionType)}"]`) && !ev.target.closest('.w10-pair-cascade')) return;
      closePairCascade();
    };
    document.addEventListener('pointerdown', cascadeOutsideHandler, true);
    return cascadeEl;
  }

  function syncLibrarySelection(options = {}) {
    const result = { selectedNodeId: null, selectedType: null, cardFound: false, scrolled: false, recommendedTypes: [] };
    const scope = currentLibraryScope();
    if (!scope) return result;
    const selectedNode = selectedActionNode();
    const selectedType = selectedNode?.type ? String(selectedNode.type) : '';
    result.selectedNodeId = selectedNode ? String(selectedNode.id) : null;
    result.selectedType = selectedType || null;
    scope.querySelectorAll?.('.lib-item.w10-selected').forEach((el) => {
      el.classList.remove('w10-selected');
      delete el.dataset.w10SelectedCard;
      el.removeAttribute('aria-current');
    });
    scope.querySelectorAll?.('.lib-item.w10-recommend-range').forEach((el) => {
      el.classList.remove('w10-recommend-range');
      delete el.dataset.w10Recommended;
    });
    scope.querySelectorAll?.('.lib-category.w10-region-active').forEach((el) => el.classList.remove('w10-region-active'));
    if (selectedNode) {
      // 选中态与“未选中拾取待拖”互斥：时间线已有选中动作时，清掉残留的拾取框。
      pickedActionType = '';
      scope.querySelectorAll?.('.lib-item.w10-picked').forEach((el) => el.classList.remove('w10-picked'));
      if (cascadeEl) closePairCascade();
    }
    let matched = null;
    if (selectedType) {
      scope.querySelectorAll?.('.lib-item[data-type]').forEach((el) => {
        if (matched || el.dataset.type !== selectedType || el.closest?.('.w10-pair-cascade')) return;
        matched = el;
      });
      if (matched) {
        matched.classList.add('w10-selected');
        matched.dataset.w10SelectedCard = 'true';
        matched.setAttribute('aria-current', 'true');
        result.cardFound = true;
      }
    }
    // WP33：推荐可选范围（淡色虚线框）——只来自预设对照关系计算；推荐范围外的卡片仍可点击走替换确认。
    const candidateTypes = [];
    scope.querySelectorAll?.('.lib-item[data-type]').forEach((el) => {
      if (!el.closest?.('.w10-pair-cascade')) candidateTypes.push(el.dataset.type);
    });
    const recommend = resolveRecommendedCardsForSelection(getHost() || {}, selectedNode, candidateTypes);
    lastRecommendedSnapshot = recommend;
    result.recommendedTypes = recommend.recommendedTypes.slice();
    if (recommend.ok) {
      scope.querySelectorAll?.('.lib-item[data-type]').forEach((el) => {
        if (el.closest?.('.w10-pair-cascade')) return;
        if (recommend.recommendedTypes.includes(String(el.dataset.type))) {
          el.classList.add('w10-recommend-range');
          el.dataset.w10Recommended = '1';
        }
      });
    }
    const key = selectedNode ? `${selectedNode.id}:${selectedType}` : '';
    const libTab = scope.id === 'libTab' ? scope : document.getElementById('libTab');
    const libraryVisible = !libTab || libTab.style.display !== 'none';
    // WP33：右侧动作库自动跳到对应大区对全部武器预设卡生效（不仅限 supportsRootWarp 的卡）。
    const jumpEligible = Boolean(selectedNode && (resolveW10WeaponRole(selectedType) || resolveCardPreset(selectedType).ok));
    result.jumpEligible = jumpEligible;
    if (jumpEligible && matched) {
      const roleHint = presetRoleOfCardType(selectedType);
      const catCls = recommend.categoryClass || (roleHint === 'attack' ? 'cat-weapon_attack' : roleHint === 'defense' ? 'cat-weapon_defense' : '');
      const header = catCls ? scope.querySelector?.(`.lib-category.${catCls}`) : null;
      if (header) header.classList.add('w10-region-active');
      result.regionClass = header?.classList?.contains('cat-weapon_attack') ? 'cat-weapon_attack' : (header ? 'cat-weapon_defense' : null);
    }
    if (jumpEligible && matched && libraryVisible && typeof matched.scrollIntoView === 'function'
      && (options.forceScroll || key !== lastScrolledSelectionKey)) {
      try {
        matched.scrollIntoView({ block: 'center', inline: 'nearest' });
        result.scrolled = true;
      } catch {
        // 非浏览器或隐藏容器无布局时忽略滚动，选中态仍通过 class/data 属性表达。
      }
      lastScrolledSelectionKey = key;
    }
    if (!selectedNode) lastScrolledSelectionKey = '';
    return result;
  }

  function bindPairCurveControls(host, scope, edgeIds) {
    const panel = scope?.querySelector?.('#w10PairCurvePanel');
    if (!panel || !edgeIds.length) return;
    const primaryEdgeId = edgeIds[0];
    const directionEl = panel.querySelector('#w10CurveDirectionSwitch');
    const resetBtn = panel.querySelector('#w10CurveResetBtn');
    const timeInput = panel.querySelector('#w10CurveTimeSlider');
    const speedInput = panel.querySelector('#w10CurveSpeedSlider');
    const shareInput = panel.querySelector('#w10CurveDefenseShareSlider');
    const timeValEl = panel.querySelector('#w10CurveTimeVal');
    const speedValEl = panel.querySelector('#w10CurveSpeedVal');
    const shareValEl = panel.querySelector('#w10CurveDefenseShareVal');
    const readoutEl = panel.querySelector('#w10CurveReadout');
    let direction = panel.dataset.direction === 'separate' ? 'separate' : 'approach';

    function renderLocalReadout(time) {
      const info = getCombatEdgeInteraction(host, primaryEdgeId, time);
      if (!info.ok) return;
      if (timeValEl) timeValEl.textContent = `${Number(time).toFixed(2)}s`;
      if (readoutEl) readoutEl.textContent = pairCurveReadoutText(info);
    }

    function seekIfPossible(time) {
      const t = Number(time);
      if (!Number.isFinite(t)) return;
      if (typeof host.seek === 'function') {
        try { host.seek(t); return; } catch { /* 落到只改时间指针。 */ }
      }
      if (host.timeline) host.timeline.currentTime = t;
    }

    timeInput?.addEventListener('input', () => {
      const t = Number(timeInput.value);
      if (!Number.isFinite(t)) return;
      renderLocalReadout(t);
      // 时间线滑轴只做局部预览：把真实播放头移到该时刻，不改写动作节点时间。
      seekIfPossible(t);
    });

    speedInput?.addEventListener('input', () => {
      const speed = Number(speedInput.value);
      if (speedValEl) speedValEl.textContent = `${Number.isFinite(speed) ? speed.toFixed(1) : '0.0'}m/s`;
    });

    speedInput?.addEventListener('change', () => {
      const speed = Number(speedInput.value);
      if (!Number.isFinite(speed)) return;
      let lastResult = null;
      for (const edgeId of edgeIds) {
        const result = setCombatEdgeSpeedCurve(host, edgeId, { direction, speed });
        if (!result.ok) { lastResult = result; break; }
        lastResult = result;
      }
      if (lastResult && !lastResult.ok) {
        message(describeW10Failure(lastResult, '距离曲线设置失败'), true);
        refresh();
        return;
      }
      const dirLabel = direction === 'separate' ? '相离' : '相近';
      if (speed > 0) {
        message(`已设置${dirLabel} ${speed.toFixed(1)}m/s：按平均速度反推接触${direction === 'approach' ? '前' : '后'}距离曲线。`, false);
      } else {
        message('速度归零：已恢复固定接触距离。', false);
      }
      const currentTime = Number(host.timeline?.currentTime);
      if (Number.isFinite(currentTime)) seekIfPossible(currentTime);
      refresh();
    });

    shareInput?.addEventListener('input', () => {
      const share = Number(shareInput.value);
      if (shareValEl) shareValEl.textContent = `${Math.round((Number.isFinite(share) ? Math.max(0, Math.min(1, share)) : 0) * 100)}%`;
    });

    shareInput?.addEventListener('change', () => {
      const share = Number(shareInput.value);
      if (!Number.isFinite(share)) return;
      let lastResult = null;
      for (const edgeId of edgeIds) {
        const result = setCombatEdgeDefenseShare(host, edgeId, share);
        if (!result.ok) { lastResult = result; break; }
        lastResult = result;
      }
      if (lastResult && !lastResult.ok) {
        message(describeW10Failure(lastResult, '防守方分担比例设置失败'), true);
        refresh();
        return;
      }
      const pct = `${Math.round(Math.max(0, Math.min(1, share)) * 100)}%`;
      message(lastResult?.bypassedByPath
        ? `守方分担 ${pct} 已写入，但防守方带移动路径，播放时按 0 旁路。`
        : `已设置守方分担 ${pct}（二次修正由攻守双方按比例分担）。`, false);
      const currentTime = Number(host.timeline?.currentTime);
      if (Number.isFinite(currentTime)) seekIfPossible(currentTime);
      refresh();
    });

    directionEl?.addEventListener('click', () => {
      direction = direction === 'separate' ? 'approach' : 'separate';
      const speed = Number(speedInput?.value) || 0;
      let lastResult = null;
      for (const edgeId of edgeIds) {
        const result = setCombatEdgeSpeedCurve(host, edgeId, { direction, speed });
        if (!result.ok) { lastResult = result; break; }
        lastResult = result;
      }
      if (lastResult && !lastResult.ok) {
        message(describeW10Failure(lastResult, '距离方向切换失败'), true);
        refresh();
        return;
      }
      const dirLabel = direction === 'separate' ? '相离' : '相近';
      message(speed > 0
        ? `方向已切换为${dirLabel}，距离曲线已重算。`
        : `方向已设为${dirLabel}；拖动速度滑轴生效。`, false);
      const currentTime = Number(host.timeline?.currentTime);
      if (speed > 0 && Number.isFinite(currentTime)) seekIfPossible(currentTime);
      refresh();
    });

    resetBtn?.addEventListener('click', () => {
      let lastResult = null;
      for (const edgeId of edgeIds) {
        const result = restoreCombatEdgeCurveDefault(host, edgeId);
        if (!result.ok) { lastResult = result; break; }
        lastResult = result;
      }
      if (lastResult && !lastResult.ok) {
        message(describeW10Failure(lastResult, '复原失败'), true);
        refresh();
        return;
      }
      if (lastResult?.replayed) {
        message('已恢复上次保存的接近/相离设置。', false);
      } else if (lastResult?.changed && lastResult?.restoredDefault) {
        message('已复原为固定接触距离；再次点击「复原」可恢复上次设置。', false);
      } else {
        message('当前已经是默认固定接触距离。', false);
      }
      const currentTime = Number(host.timeline?.currentTime);
      if (Number.isFinite(currentTime)) seekIfPossible(currentTime);
      refresh();
    });
  }

  function refresh() {
    if (!container) return;
    ensureDomHooks();
    const host = getHost() || {};
    const catalog = collectCombatCatalog(getLibrary());
    const selectedId = getSelectedNodeId ? getSelectedNodeId() : null;
    const selectedNode = selectedId ? findNode(host, selectedId) : null;
    // WP24：侧栏不再渲染“选中动作与格斗配对详情”面板。换轴/替换/配对已由时间线跨轨拖动、
    // 动作库同角色确认替换与预设直拖承载；此处只同步动作库选中态和单行消息，后台服务、
    // 纯 HTML 渲染函数及历史/撤销/派生修复能力保持不动。可选 detailPanel 仅作后台/调试显式开启。
    const showDetailPanel = options.detailPanel === true;
    const curveEdgeIds = selectedNode && !showDetailPanel ? collectW10CurveEdgeIds(host, selectedId) : [];
    const pairCurveHtml = curveEdgeIds.length ? renderPairCurvePanelHtml(host, selectedId, {
      time: host.timeline?.currentTime,
      library: getLibrary(),
    }) : '';
    let mode = 'hidden';
    if (!selectedNode) {
      container.innerHTML = '';
      container.style.display = 'none';
      container.classList?.remove?.('w10-mini-active');
      if (pendingReplace || roleNotice) hideReplaceConfirm();
    } else if (showDetailPanel) {
      mode = 'detail';
      container.style.display = '';
      container.classList?.remove?.('w10-mini-active');
      container.innerHTML = `<style>${W10_PANEL_STYLE}</style>${renderSelectionDetailHtml(host, catalog, { selectedNodeId: selectedId })}`;
      if (pendingReplace && String(pendingReplace.nodeId) !== String(selectedNode.id)) hideReplaceConfirm();
      if (roleNotice && String(roleNotice.nodeId) !== String(selectedNode.id)) hideRoleNotice();
    } else if (pairCurveHtml) {
      // WP25：选中已绑定武器攻/防动作时，只挂三件套（复原/相近-相离/两条横轴），旧详情面板保持不渲染。
      mode = 'mini';
      container.style.display = '';
      container.classList?.add?.('w10-mini-active');
      container.innerHTML = pairCurveHtml;
      if (pendingReplace && String(pendingReplace.nodeId) !== String(selectedNode.id)) hideReplaceConfirm();
      if (roleNotice && String(roleNotice.nodeId) !== String(selectedNode.id)) hideRoleNotice();
    } else {
      container.innerHTML = '';
      container.style.display = 'none';
      container.classList?.remove?.('w10-mini-active');
      if (pendingReplace && String(pendingReplace.nodeId) !== String(selectedNode.id)) hideReplaceConfirm();
      if (roleNotice && String(roleNotice.nodeId) !== String(selectedNode.id)) hideRoleNotice();
    }
    syncLibrarySelection();
    applyMessage();
    if (mode === 'mini') {
      bindPairCurveControls(host, container, curveEdgeIds);
      return;
    }
    if (!container.innerHTML) return;

    container.querySelector('#w10UndoBtn')?.addEventListener('click', () => {
      const undoResult = undoLastCombatPair(host);
      if (!undoResult.ok) {
        message('没有可撤销的 W10 创建/换轴/自动配对/替换操作。');
        return;
      }
      message('已撤销最近一次 W10 操作。', false);
      refreshAll();
      refresh();
    });

    container.querySelector('#w10BatchRepairBtn')?.addEventListener('click', () => {
      // WP14-G：按播放时长体系整体目标统一默认策略：派生 bake 应与上游保持同帧一致且可撤销。
      // 复用 repair service 的原子批回滚；stale 重烘焙、invalid/缺失端点清除都只改派生快照并进入 W10 历史。
      const result = repairW10DerivedArtifactsForHost(host, { ...W10_DEFAULT_REPAIR_POLICIES });
      if (!result.ok) {
        message(result.rolledBack
          ? `批量修复失败，已回滚 ${result.rolledBackCount || 0} 条：${result.code || 'unknown'}`
          : `批量修复失败：${result.code || 'unknown'}`);
        refresh();
        return;
      }
      if (!result.changed) {
        message('没有需要修复的派生曲线。', false);
        return;
      }
      message(`已完成 ${result.repairSummary?.executed ?? 0} 条 W10 派生修复。`, false);
      const currentTime = Number(host.timeline?.currentTime);
      if (typeof host.seek === 'function' && Number.isFinite(currentTime)) {
        try { host.seek(currentTime); } catch { /* refreshAll 仍会重建 DOM。 */ }
      }
      refreshAll();
      refresh();
    });

    container.querySelectorAll('select[data-w10-role]').forEach((select) => {
      select.addEventListener('change', () => {
        const result = moveEdgeEndpoint(
          host,
          select.dataset.edgeId,
          select.dataset.w10Role,
          select.value,
        );
        if (!result.ok) {
          const conflictTracks = Array.isArray(result.conflicts)
            ? result.conflicts.map((item) => item.trackId).join(',')
            : '';
          message(`换轴失败：${result.code || 'unknown'}${conflictTracks ? `（对手仍在 ${conflictTracks} 轴）` : ''}`);
          refresh();
          return;
        }
        message('已把端点换到另一人物轴，配对 id 保持不变。', false);
        const currentTime = Number(host.timeline?.currentTime);
        if (result.moved && typeof host.seek === 'function' && Number.isFinite(currentTime)) {
          try { host.seek(currentTime); } catch { /* refreshAll 仍会重建 DOM；播放时会再次加载时间线。 */ }
        }
        refreshAll();
        refresh();
      });
    });

    container.querySelectorAll('select[data-w10-edge-preset]').forEach((select) => {
      select.addEventListener('change', () => {
        const result = setCombatEdgeDistancePreset(host, select.dataset.edgeId, select.value);
        if (!result.ok) {
          message(describeW10Failure(result, '互动距离曲线设置失败'));
          refresh();
          return;
        }
        message(result.changed
          ? `互动距离已切换为「${W10_DISTANCE_PRESET_TABLE[result.distancePreset]?.label || result.distancePreset}」，旧固化曲线已失效。`
          : '互动距离曲线未变化。', false);
        const currentTime = Number(host.timeline?.currentTime);
        if (result.changed && typeof host.seek === 'function' && Number.isFinite(currentTime)) {
          try { host.seek(currentTime); } catch { /* refresh 仍会重建 DOM。 */ }
        }
        refreshAll();
        refresh();
      });
    });

    container.querySelectorAll('button[data-w10-edge-action]').forEach((button) => {
      button.addEventListener('click', () => {
        const edgeId = button.dataset.edgeId;
        const action = button.dataset.w10EdgeAction;
        let result;
        if (action === 'align') result = alignEdgeContact(host, edgeId);
        else if (action === 'align-defense') result = alignDefenseEdgeContact(host, edgeId);
        else if (action === 'bake') result = bakeEdgeOffsets(host, edgeId);
        else if (action === 'unbake') result = clearEdgeBake(host, edgeId);
        else return;

        if (!result.ok) {
          message(describeW10Failure(result, '操作失败'));
          refresh();
          return;
        }

        if (action === 'align') message('攻击接触帧已对齐防守承接节点。', false);
        if (action === 'align-defense') message('防守承接节点已按攻击接触帧对齐。', false);
        if (action === 'bake') {
          const limited = (result.warnings || []).some((w) => w.code === 'w10-out-of-range');
          const reach = result.engagement?.range
            ? `（${result.engagement.mode} 有效范围 ${result.engagement.range.min}~${result.engagement.range.max}m）`
            : '';
          message(limited
            ? `已固化位移曲线${reach}；距离不足/过远部分只做限幅，未整段瞬移。`
            : `已固化当前接触距离补偿曲线${reach}。`, false);
        }
        if (action === 'unbake') message('已清除固化曲线，恢复实时求解。', false);

        const currentTime = Number(host.timeline?.currentTime);
        if (typeof host.seek === 'function' && Number.isFinite(currentTime)) {
          try { host.seek(currentTime); } catch { /* 刷新面板后播放/取帧会重新采样。 */ }
        }
        refreshAll();
        refresh();
      });
    });
  }

  function commitDrop(trackId, time, draft) {
    const result = commitCardDrop(getHost(), draft, { trackId, time });
    if (result.ok) {
      message(`卡片配对已落到 ${trackId} 轴。`, false);
      refreshAll();
      refresh();
    } else {
      // 【W10 实测修复 20261222】旧逻辑只在成功时提示，同轴拖放等失败被静默吞掉，
      // 用户看到旧消息不变、节点也没新增。失败必须给出可读原因。
      message(describeW10Failure(result, '拖放失败'));
    }
    return result;
  }

  function presetRoleOfCardType(actionType) {
    return resolveCardPreset(actionType)?.role || null;
  }

  function handleCardClick(card, def) {
    if (Date.now() < suppressClickUntil) return;
    const selectedNode = selectedActionNode();
    if (selectedNode) {
      // 已选中时间线上的卡：点击库中任一同角色卡（含推荐范围外）都走原“现有动作→替换为”确认调换。
      closePairCascade();
      showReplaceConfirm(def.type);
      return;
    }
    hideRoleNotice();
    pickedActionType = def.type;
    const scope = card?.closest?.('#libTab') || document;
    scope?.querySelectorAll?.('.lib-item.w10-picked').forEach((el) => el.classList.remove('w10-picked'));
    card?.classList?.add('w10-picked');
    const preset = resolveCardPreset(def.type);
    if (preset.ok && !card?.closest?.('.w10-pair-cascade')) {
      if (cascadeOpenFor === String(def.type)) {
        closePairCascade();
        message(`已收起「${def.label || nodeLabel({ type: def.type })}」搭档卡条；拖出卡片仍会生成攻防两个卡片。`, false);
      } else {
        const partnerType = chosenPartnerByCard[def.type] || preset.defaultPartner;
        message(`已拾取「${def.label || nodeLabel({ type: def.type })}」：动作库左侧弹出可选搭档卡片（当前 ${nodeLabel({ type: partnerType })}）；在动作库或卡片条上拨动滚轮即可自动切换搭档（焦点行高亮即已选），拖到人物轴即落成对的两张卡。`, false);
        openPairCascade(String(def.type), card);
      }
      return;
    }
    closePairCascade();
    const hint = preset.ok ? '（拖出会生成攻防两块并默认分属两条人物轴）' : '';
    message(`已拾取「${def.label || nodeLabel({ type: def.type })}」：拖到人物时间轴即可放置${hint}。`, false);
  }

  function enhanceLibrary(root) {
    if (typeof document === 'undefined') return 0;
    ensureDomHooks();
    const scope = root || document;
    let count = 0;
    scope.querySelectorAll?.('.lib-item[data-type]').forEach((card) => {
      if (card.dataset.w10Enhanced === '1' || card.dataset.cascadeLevel || card.closest?.('.w10-pair-cascade')) return;
      const actionType = card.dataset.type;
      if (!actionType) return;
      card.dataset.w10Enhanced = '1';
      count += 1;

      card.addEventListener('click', (event) => {
        if (event.target.closest?.('select, button, .seq-bar')) return;
        event.preventDefault();
        event.stopPropagation();
        handleCardClick(card, libraryDefFor(actionType, card));
      });

      const preset = resolveCardPreset(actionType);
      if (!preset.ok) return;
      card.dataset.w10Preset = 'true';
      card.dataset.w10Role = preset.role;
      card.insertAdjacentHTML('beforeend', renderPresetCardControlsHtml(preset));
      card.querySelector('[data-w10-card-preset-badge]')?.addEventListener('mousedown', (event) => event.stopPropagation());
      card.querySelector('[data-w10-card-preset-badge]')?.addEventListener('click', (event) => {
        event.stopPropagation();
        event.preventDefault();
        handleCardClick(card, libraryDefFor(actionType, card));
      });

      // 捕获阶段覆盖 renderLibrary 的单块拖拽协议：只在预设卡上写 W10 成对草稿（搭档来自级联选框，不再读下拉框）。
      card.addEventListener('dragstart', (event) => {
        const partnerType = chosenPartnerByCard[actionType] || preset.defaultPartner;
        const draftResult = buildPresetCardDraft(getHost(), {
          actionType,
          role: preset.role,
          partnerType,
        });
        if (!draftResult.ok) {
          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'none';
          message(describeW10Failure(draftResult, '预设卡拖放失败'));
          return;
        }
        event.dataTransfer.setData(W10_CARD_DND_MIME, JSON.stringify(draftResult.draft));
        event.dataTransfer.setData('application/x-cut-src', 'w10-card');
        event.dataTransfer.effectAllowed = 'copy';
        suppressClickUntil = Date.now() + 500;
        message(`正在拖出配对：${nodeLabel({ type: actionType })} + ${nodeLabel({ type: partnerType })}（落点人物轴放${preset.role === 'attack' ? '进攻' : '防守'}卡，另一轴放搭档卡）`, false);
      }, true);
    });
    syncLibrarySelection();
    return count;
  }

  if (typeof document !== 'undefined') {
    ensureDomHooks();
    const style = document.createElement('style');
    style.id = 'w10-combat-ui-style';
    style.textContent = W10_PANEL_STYLE;
    document.head.appendChild(style);
    document.addEventListener('pointerdown', (event) => {
      if (event.target.closest?.('#w10ReplaceConfirmBar, #w10RoleNoticeBar, .lib-item[data-type], .w10-pair-cascade')) return;
      if (pendingReplace || roleNotice) hideReplaceConfirm();
    });
  }

  function moveNodeToTrack(nodeId, targetTrackId) {
    const host = getHost() || {};
    const result = moveCombatEndpointTrack(host, nodeId, targetTrackId);
    if (!result.ok) {
      const conflictTracks = Array.isArray(result.conflicts)
        ? result.conflicts.map((item) => item.trackId).join(',')
        : '';
      message(`换轴失败：${describeW10Failure(result, '换轴失败')}${conflictTracks && !String(describeW10Failure(result, '')).includes('对手') ? `（对手仍在 ${conflictTracks} 轴）` : ''}`, true);
      refresh();
      return result;
    }
    message(`已将该动作换到 ${targetTrackId} 轴；时间与配对 id 保持不变。`, false);
    const currentTime = Number(host.timeline?.currentTime);
    if (result.moved && typeof host.seek === 'function' && Number.isFinite(currentTime)) {
      try { host.seek(currentTime); } catch { /* refreshAll 会重建时间线。 */ }
    }
    refreshAll();
    refresh();
    return result;
  }

  refresh();
  return {
    refresh,
    container,
    enhanceLibrary,
    commitDrop,
    moveNodeToTrack,
    showReplaceConfirm,
    syncLibrarySelection,
    openPairCascade,
    closePairCascade,
    getPairCascadeState: () => ({
      openFor: cascadeOpenFor,
      chosenPartnerByCard: { ...chosenPartnerByCard },
      activePartner: cascadePartners[cascadeActiveIndex] || null,
      activeIndex: cascadeActiveIndex,
      partners: cascadePartners.slice(),
    }),
    getRecommendedCards: () => ({ ...lastRecommendedSnapshot, recommendedTypes: (lastRecommendedSnapshot.recommendedTypes || []).slice() }),
    revealSelectedCard: () => syncLibrarySelection({ forceScroll: true }),
    getRoleNotice: () => roleNotice,
    getPendingReplace: () => pendingReplace,
    getPickedActionType: () => pickedActionType,
    getCurveState: (edgeId = null) => {
      const hostNow = getHost() || {};
      const id = edgeId || collectW10CurveEdgeIds(hostNow, getSelectedNodeId ? getSelectedNodeId() : null)[0];
      return id ? readCombatPairCurve(hostNow, id) : { ok: false, code: 'w10-edge-not-found' };
    },
    getCurvePanelSnapshot: () => {
      const hostNow = getHost() || {};
      const selectedId = getSelectedNodeId ? getSelectedNodeId() : null;
      const edgeIds = collectW10CurveEdgeIds(hostNow, selectedId);
      const edgeId = edgeIds[0] || null;
      const time = Number(hostNow.timeline?.currentTime);
      return {
        selectedNodeId: selectedId ? String(selectedId) : null,
        edgeIds,
        panelVisible: Boolean(container?.querySelector?.('#w10PairCurvePanel')),
        curve: edgeId ? readCombatPairCurve(hostNow, edgeId) : null,
        interaction: edgeId ? getCombatEdgeInteraction(hostNow, edgeId, Number.isFinite(time) ? time : null) : null,
      };
    },
    sampleCurveAt: (time, edgeId = null) => {
      const hostNow = getHost() || {};
      const id = edgeId || collectW10CurveEdgeIds(hostNow, getSelectedNodeId ? getSelectedNodeId() : null)[0];
      return id ? getCombatEdgeInteraction(hostNow, id, time) : { ok: false, code: 'w10-edge-not-found' };
    },
    W10_CARD_DND_MIME,
  };
}