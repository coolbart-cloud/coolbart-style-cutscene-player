/**
 * 显示层的唯一取数谓词。
 *
 * 本文件只回答一件事：给定一份截图索引与一个定位键，返回该定位键下的帧。
 * 它不读 DOM、不发请求、不写全局。三处调用方（动作库三格槽、时间轴徽标与
 * 弹层、截图页镜像槽）都必须经过本文件，不许各自写一份过滤规则。
 *
 * 依赖：只 import lib/frame-line.mjs。该文件零 import，浏览器可直接加载
 * （.mjs 的 MIME 为 text/javascript，server.mjs:301）。所以帧位表与八值
 * 清单在全仓只有一份字面量。
 *
 * 依据：32-工作项-取数与身份.md。
 */

import { KINDS, REVERSE_STATUS } from '../lib/frame-line.mjs?v=202612292140';

/** 帧位表。全仓唯一字面量在 lib/frame-line.mjs，这里只转发。 */
export const SEQ_KINDS = KINDS;

/** autoReverse 八值的中文说明。键与 REVERSE_STATUS 的值逐一对应。 */
export const AUTO_REVERSE_TEXT = Object.freeze({
  [REVERSE_STATUS.OK]: '帧行已写入',
  [REVERSE_STATUS.MANUAL]: '帧行取自人工文本',
  [REVERSE_STATUS.NO_MACRO]: '未交宏，帧行为空',
  [REVERSE_STATUS.MACRO_INVALID]: '宏无法解析，帧行为空',
  [REVERSE_STATUS.SCRIPT_FAIL]: '剧本里找不到这一行，帧行为空',
  [REVERSE_STATUS.NO_LINE]: '剧本行有多解，未写入',
  [REVERSE_STATUS.NODE_GONE]: '节点标识不在宏里，未写入',
  [REVERSE_STATUS.ERROR]: '帧行生成报错，帧行为空',
});

/**
 * 取 autoReverse 值的中文说明。
 *
 * @param {string} status - REVERSE_STATUS 的一个值
 * @returns {string} 中文说明。未定义的值返回「状态未定义「x」」，不返回空串 ——
 *                   空串分不出「没有这个状态」与「这个状态没有说明」。
 */
export function autoReverseText(status) {
  const t = AUTO_REVERSE_TEXT[status];
  return t === undefined ? `状态未定义「${status}」` : t;
}

/**
 * 单节点视图：取某一个动作节点的全部截图。
 *
 * nodeId 是唯一的第一定位键（32 §2.1）。按 nodeId 精确匹配。
 *
 * 失配时返空数组，**不退回按名字查**。回退会把截图挂到同名的另一个动作上，
 * 用户看到「截到了」，实际那张图是别人的。空的能被发现，错的不能。
 *
 * @param {Array<object>} index - buildShotIndex 的返回值
 * @param {string} nodeId - 动作节点的 nodeId
 * @returns {Array<object>} 该节点的截图条目。nodeId 为空返 []
 */
export function framesForNode(index, nodeId) {
  if (!Array.isArray(index) || !nodeId) return [];
  const key = String(nodeId);
  return index.filter((e) => e && String(e.nodeId) === key && !isImported(e));
}

/**
 * 导入图的判定。sidecar 缺 subjectKind 时按 'action' 补（lib/shot-store.mjs:184 同口径）。
 *
 * 为什么截图谓词必须排除导入图：索引里有两类对象 —— 截图（`action`/`shot`）与导入图
 * （`imported`）。两类都带 `kind` 与 `seq`，长得一样。不排除，徽标就会把导入图算进
 * 「已存 N 张」——「张」这个量同时指两个来源，用户分不出自己的图和拍的图（30 §4 硬规则 1）。
 * 导入图有独立出口 `importedForNode`，那里的返回值只有一个来源。
 */
function isImported(entry) {
  return String((entry && entry.subjectKind) || 'action') === 'imported';
}

/**
 * 汇总视图：取某一个动作名的全部截图，跨角色聚合。
 *
 * 用于右侧栏动作库的三格槽。动作库的一项没有节点，它回答「点头这个动作，
 * 我有几张图」。跨角色聚合在这里是正确的 —— 用户想知道「点头的图够不够
 * 用」，不关心是 A 的还是 B 的。
 *
 * 代价：汇总视图必须在格子上标角色位（32 §3.1）。不标就会出现一张卡装两个
 * 角色的图而用户不知道谁是哪个。
 *
 * @param {Array<object>} index - buildShotIndex 的返回值
 * @param {string} actionName - 动作名（中文）
 * @returns {Array<object>} 该动作名的截图条目。actionName 为空返 []
 */
export function framesForAction(index, actionName) {
  if (!Array.isArray(index) || !actionName) return [];
  return index.filter((e) => e && e.actionName === actionName && !isImported(e));
}

/** 序号比较。seq 在 sidecar 里可能是数字或字符串，统一转数字。 */
function seqOf(entry) {
  return Number(entry && entry.seq) || 0;
}

/** 次级排序键。序号相同时按截取时刻，晚的赢。ISO 串可字典序比较。 */
function capturedOf(entry) {
  return String((entry && entry.capturedAt) || '');
}

/**
 * 每个帧位取最新一张。
 *
 * 「最新」= seq 最大。现在三处调用方取的是 find(kind)，即序号最小的那张。
 * 用户重截一次首帧，序号变成 002，格子里显示的还是 001，用户以为没截上。
 *
 * @param {Array<object>} frames - 一个定位键下的截图条目
 * @returns {Object<string, object>} 键为帧位，值为该帧位最新的一张。
 *         没有图的帧位不出现在返回值里。
 */
export function newestPerKind(frames) {
  const out = {};
  if (!Array.isArray(frames)) return out;
  for (const e of frames) {
    if (!e || !e.kind) continue;
    const cur = out[e.kind];
    if (!cur || seqOf(e) > seqOf(cur) ||
        (seqOf(e) === seqOf(cur) && capturedOf(e) > capturedOf(cur))) {
      out[e.kind] = e;
    }
  }
  return out;
}

/**
 * 取一个帧位的最新一张。
 *
 * @param {Array<object>} frames - 一个定位键下的截图条目
 * @param {string} kind - 帧位，SEQ_KINDS 的一个值
 * @returns {object|null} 该帧位最新的一张。没有返 null
 */
export function pickFrame(frames, kind) {
  const map = newestPerKind(frames);
  return map[kind] || null;
}

/**
 * 帧位覆盖情况。只列有图的帧位，顺序按 SEQ_KINDS。
 *
 * @param {Array<object>} frames - 一个定位键下的截图条目
 * @returns {Array<{kind: string, count: number}>} 有图的帧位与该帧位的张数
 */
export function kindCoverage(frames) {
  const counts = {};
  if (Array.isArray(frames)) {
    for (const e of frames) {
      if (!e || !e.kind) continue;
      counts[e.kind] = (counts[e.kind] || 0) + 1;
    }
  }
  return SEQ_KINDS.filter((k) => counts[k]).map((k) => ({ kind: k, count: counts[k] }));
}

/**
 * 时间轴徽标的悬停提示。
 *
 * 「张」与「帧位」不许互借（30 §4 硬规则 1）。一个动作截了 4 张（首帧两张、
 * 中段一张、尾帧一张），必须写「已存 4 张，覆盖 2 个帧位」。写「已截 4/3 帧」
 * 不合法 —— 4 是张、3 是帧位，同一句里的两个「帧」指两个量。
 *
 * @param {Array<object>} frames - 一个定位键下的截图条目
 * @returns {string} 悬停提示文本
 */
export function badgeText(frames) {
  const list = Array.isArray(frames) ? frames : [];
  if (!list.length) return '未截图';
  const cov = kindCoverage(list);
  return `已存 ${list.length} 张，覆盖 ${cov.length} 个帧位：${cov.map((c) => c.kind).join('、')}`;
}

/**
 * 时间轴弹层的标题。
 *
 * @param {Array<object>} frames - 一个定位键下的截图条目
 * @returns {string} 弹层标题
 */
export function popTitle(frames) {
  const list = Array.isArray(frames) ? frames : [];
  const cov = kindCoverage(list);
  return `序列帧（${list.length} 张 / ${cov.length} 个帧位）`;
}

/**
 * 导入图视图：取某一个动作节点下的导入图。
 *
 * 这是 `framesForNode` 的对偶，只返回 `subjectKind === 'imported'` 的条目。
 * 两类对象必须分两个出口，因为它们的用途不同：
 *   · 截图是「这个动作被拍过什么」，用于徽标与动作库；
 *   · 导入图是「用户把这一格换成了自己的图」，只用于三格锚定替换（34 §4 批 9 第 3 件）。
 * 混在一个出口里，调用方就要自己再过滤一次 —— 分散在调用点的过滤规则必然分叉。
 *
 * nodeId 是唯一的第一定位键，与 `framesForNode` 同口径：失配返空数组，不退回按名字查。
 * 退回会把某个动作的导入图挂到同名的另一个动作上。
 *
 * @param {Array<object>} index - buildShotIndex 的返回值（或服务端 ?subjectKind=imported 的返回）
 * @param {string} nodeId - 目标动作节点的 nodeId
 * @returns {Array<object>} 该节点的导入图条目，按索引原序。nodeId 为空返 []
 */
export function importedForNode(index, nodeId) {
  if (!Array.isArray(index) || !nodeId) return [];
  const key = String(nodeId);
  return index.filter((e) => e && String(e.nodeId) === key && isImported(e));
}
