/**
 * structure-contract.js — sequencer ↔ validator 结构契约（纯函数，Node ESM）
 *
 * 背景：
 *   sequencer 生成的设计悬挑（屋檐、屋顶满铺底层、室内楼梯、门台阶）被
 *   building-validator.js 的 checkStructuralSupport 误判为"悬挑过长"，
 *   自动 addSupportColumn 加 type=3(STONE) 石头柱。validator 不能修改，
 *   本模块在 sequencer 侧做两件事：
 *     1. annotateDesignIntent —— 给设计悬挑方块打 metadata 标记（isDesignOverhang）；
 *     2. filterValidatorSupports —— validator 跑完后，把"落在设计悬挑正下方"的
 *        新增石头柱删掉（后处理过滤）。
 *
 * 方块格式：{x, y, z, type}；本模块只追加 metadata 属性，不改 x/y/z/type。
 * 纯函数：所有函数返回新数组 / 新集合，不修改入参。
 */

import { STRING_ID_MAP } from './block-mapper.js?v=202612292140';
import { filterBySemantics } from './structural-semantics.js?v=202612292140';

/* ================ 工具 ================ */

/**
 * 坐标 key
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @returns {string}
 */
function key(x, y, z) {
  return `${x},${y},${z}`;
}

/** 与 building-validator.js 对齐的石头类型（addSupportColumn 使用） */
export const CONTRACT_STONE_TYPE = 3;

/* ================ 1. annotateDesignIntent ================ */

/**
 * 标记设计意图悬挑。
 *
 * 识别四类设计悬挑（依据 sequencer context，容错缺字段）：
 *   1. 屋檐        context.details.eaves（category='eave'），overhangType='eave'
 *   2. 门台阶      context.details.steps（category='door_step'/'default_step'），
 *                  overhangType='door_step'
 *   3. 室内楼梯   sequencer 输出中 type 含 'stairs' 且 y < context.roof.yMin
 *                  （排除屋顶坡面楼梯），overhangType='interior_stair'
 *   4. 屋顶底层   context.roof.blocks 中 y === context.roof.yMin 的全部方块——
 *                  屋顶满铺底层（屋檐板）。这是关键：validator 会把室内挑空上方的
 *                  屋顶底层误判为"无支撑中层板"并在室内加石柱；整层标记后，
 *                  其正下方新增的石柱都会被 filterValidatorSupports 移除。
 *
 * 不修改方块的 x/y/z/type，只追加 metadata 属性。返回新数组（map）。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks sequencer 输出
 * @param {object} context sequencer context（boundary/walls/roof/floors/openings/details）
 * @returns {Array} 带 metadata 标记的新方块数组
 */
export function annotateDesignIntent(blocks, context) {
  const ctx = context || {};
  const roofYMin = ctx.roof && ctx.roof.yMin != null ? ctx.roof.yMin : null;

  // key -> overhangType：收集所有设计悬挑位置
  const overhangMap = new Map();

  // 1. 屋檐（details.eaves）
  for (const e of (ctx.details && ctx.details.eaves) || []) {
    if (e && e.x != null) overhangMap.set(key(e.x, e.y, e.z), 'eave');
  }

  // 2. 门台阶（details.steps）
  for (const s of (ctx.details && ctx.details.steps) || []) {
    if (!s || s.x == null) continue;
    if (s.category === 'door_step' || s.category === 'default_step') {
      overhangMap.set(key(s.x, s.y, s.z), 'door_step');
    }
  }

  // 3. 屋顶底层整层（y === roof.yMin）
  if (ctx.roof && Array.isArray(ctx.roof.blocks) && roofYMin != null) {
    for (const rb of ctx.roof.blocks) {
      if (rb && rb.x != null && rb.y === roofYMin) {
        const k = key(rb.x, rb.y, rb.z);
        if (!overhangMap.has(k)) overhangMap.set(k, 'roof_slab');
      }
    }
  }

  // 4. 室内楼梯（type 含 stairs 且在屋顶底层之下，排除屋顶坡面楼梯与屋檐）
  for (const b of blocks) {
    if (typeof b.type !== 'string') continue;
    if (!b.type.includes('stairs')) continue;
    if (roofYMin != null && b.y >= roofYMin) continue;
    const k = key(b.x, b.y, b.z);
    if (!overhangMap.has(k)) overhangMap.set(k, 'interior_stair');
  }

  // map 返回新数组；命中则追加 metadata
  return blocks.map((b) => {
    const ot = overhangMap.get(key(b.x, b.y, b.z));
    if (ot) return { ...b, isDesignOverhang: true, overhangType: ot };
    return { ...b };
  });
}

/* ================ 2. isUnderDesignOverhang ================ */

/**
 * 判断坐标 (x,y,z) 是否位于某个设计悬挑方块的正下方同列。
 * 从 (x, y+1, z) 起沿同一 (x,z) 列向上遍历，命中设计悬挑集合即返回 true。
 *
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {Set<string>} designOverhangSet 设计悬挑位置 key 集合（"x,y,z"）
 * @param {number} [yLimit=64] 向上遍历的 y 上限（防止异常集合死循环）
 * @returns {boolean}
 */
export function isUnderDesignOverhang(x, y, z, designOverhangSet, yLimit = 64) {
  if (!designOverhangSet || designOverhangSet.size === 0) return false;
  for (let yy = y + 1; yy <= yLimit; yy++) {
    if (designOverhangSet.has(key(x, yy, z))) return true;
  }
  return false;
}

/* ================ 3. filterValidatorSupports ================ */

/**
 * 过滤 validator 误加的石头支撑柱。
 *
 * 对比 annotated originalBlocks 与 validatorOutput：
 *   - 原始位置集合 origSet（"x,y,z"）来自 originalBlocks；
 *   - 设计悬挑集合 designSet 来自 originalBlocks 中 isDesignOverhang=true 的方块；
 *   - 原始位置 → 原始字符串类型映射 origTypeMap（用于恢复被覆写的方块）；
 *
 * 处理两类误加损害：
 *   1. 新增石头块：validatorOutput 中 type===CONTRACT_STONE_TYPE(3) 且不在 origSet
 *      （addSupportColumn 在空隙里新立的石柱）。正上方同列有设计悬挑 → 丢弃。
 *   2. 覆写石头块：type===3 但位置在 origSet 且原始类型不是 'stone'
 *      （addSupportColumn 穿过已有方块时 setCell 把地板/楼梯等覆写成了 stone）。
 *      正上方同列有设计悬挑 → 恢复为原始类型（按 STRING_ID_MAP 转回数字 BlockType）。
 *
 * 不修改入参，返回新数组。
 *
 * @param {Array} originalBlocks annotateDesignIntent 处理后的 sequencer 原始输出
 * @param {Array} validatorOutput validateAndFix 返回的 blocks
 * @returns {{blocks: Array, removedColumns: number, totalColumns: number, restoredOverwrites: number}}
 *   blocks             过滤/恢复后的新方块数组
 *   removedColumns     被丢弃的新增石头柱块数
 *   totalColumns       validator 新增石头柱块总数（过滤前，不含覆写）
 *   restoredOverwrites 被恢复原类型的覆写块数
 */
export function filterValidatorSupports(originalBlocks, validatorOutput) {
  const origSet = new Set();
  const origTypeMap = new Map();
  const designSet = new Set();
  for (const b of originalBlocks || []) {
    if (!b || b.x == null) continue;
    const k = key(b.x, b.y, b.z);
    origSet.add(k);
    origTypeMap.set(k, b.type);
    if (b.isDesignOverhang) designSet.add(k);
  }

  // 向上遍历上限：取输出方块最大 y，再留 8 格余量
  let yLimit = 64;
  if (Array.isArray(validatorOutput)) {
    let yMax = -Infinity;
    for (const b of validatorOutput) {
      if (b && b.y > yMax) yMax = b.y;
    }
    if (Number.isFinite(yMax)) yLimit = yMax + 8;
  }

  let totalColumns = 0;
  let removedColumns = 0;
  let restoredOverwrites = 0;
  const kept = [];

  for (const b of validatorOutput || []) {
    if (!b || b.x == null) continue;
    const k = key(b.x, b.y, b.z);

    if (b.type !== CONTRACT_STONE_TYPE) {
      kept.push(b);
      continue;
    }

    const wasOriginal = origSet.has(k);
    const origType = wasOriginal ? origTypeMap.get(k) : undefined;
    // 覆写：位置原本存在且原始类型不是 stone（字符串 'stone'）
    const isOverwritten = wasOriginal && origType !== 'stone';
    // 新增：位置原本不存在
    const isNewStone = !wasOriginal;

    if (isNewStone) {
      totalColumns++;
      if (isUnderDesignOverhang(b.x, b.y, b.z, designSet, yLimit)) {
        removedColumns++;
        continue; // 丢弃误加柱
      }
      kept.push(b);
      continue;
    }

    if (isOverwritten) {
      // 覆写块：若在设计悬挑正下方，恢复原始类型；否则保留 validator 的覆写
      if (isUnderDesignOverhang(b.x, b.y, b.z, designSet, yLimit)) {
        const restored = STRING_ID_MAP[origType];
        if (restored != null) {
          restoredOverwrites++;
          kept.push({ ...b, type: restored });
          continue;
        }
        // 映射表查不到：保守起见保留原样，不强行恢复
      }
      kept.push(b);
      continue;
    }

    // 原本就是 stone：原样保留
    kept.push(b);
  }

  return { blocks: kept, removedColumns, totalColumns, restoredOverwrites };
}

/* ================ 4. preValidate（备选方案，保留） ================ */

/**
 * 预验证方案：在 validator 输入前做预处理。
 *
 * 由于 validator 内部逻辑不可修改，任何"隐形支撑"标记都无法阻止
 * checkStructuralSupport 加柱，因此本函数当前作为占位备选实现：
 * 直接返回 blocks 不变（由调用方决定是否启用）。主修复路径为
 * filterValidatorSupports 后处理。
 *
 * @param {Array} blocks sequencer 输出
 * @returns {Array} 原样返回
 */
export function preValidate(blocks) {
  return blocks;
}

/* ================ 5. filterValidatorReport（阶段1 P0-1 追加） ================ */

/**
 * 过滤/降级 validator report 中的结构性误报。
 *
 * checkStructuralSupport 对设计悬挑（地基扩展、屋檐）会误报 error。
 * 本函数在不修改 building-validator.js 的前提下，对 report.issues 做后处理：
 *   - y < 0（地基层，地基扩展悬挑）的 structural_support error → 降为 warning
 *   - y >= bounds.ymax - 1（屋顶层，建筑顶部 2 层）的 structural_support error → 降为 warning
 *
 * 不修改入参，返回新 report 对象。
 *
 * @param {object} report validateAndFix 返回的 report
 * @param {Array} blocks 用于计算包围盒的方块数组（通常是校验输出）
 * @returns {{report: object, downgradedCount: number}} 新 report + 被降级的 issue 数
 */
export function filterValidatorReport(report, blocks) {
  if (!report || !Array.isArray(report.issues) || report.issues.length === 0) {
    return { report: report || { issues: [], warnings: [] }, downgradedCount: 0 };
  }

  // 计算包围盒
  let ymin = Infinity, ymax = -Infinity;
  let hasBlocks = false;
  for (const b of blocks || []) {
    if (!b || b.y == null || !Number.isFinite(b.y)) continue;
    hasBlocks = true;
    if (b.y < ymin) ymin = b.y;
    if (b.y > ymax) ymax = b.y;
  }
  if (!hasBlocks) {
    return { report, downgradedCount: 0 };
  }

  const roofThreshold = ymax - 1; // 屋顶层：顶部 2 层（ymax-1 和 ymax）
  const newIssues = [];
  const newWarnings = [...(report.warnings || [])];
  let downgraded = 0;

  for (const issue of report.issues) {
    if (issue.check !== 'structural_support') {
      newIssues.push(issue);
      continue;
    }
    // 从 issue.tip 或 issue 本身提取 y 坐标
    const tipY = issue.tip?.y ?? issue.y;
    if (tipY == null || !Number.isFinite(tipY)) {
      newIssues.push(issue);
      continue;
    }
    // 地基层（y < 0，地基扩展悬挑）或屋顶层（y >= ymax-1）→ 降级为 warning
    if (tipY < 0 || tipY >= roofThreshold) {
      newWarnings.push({
        ...issue,
        level: 'warning',
        message: `[设计悬挑降级] ${issue.message}（地基层/屋顶层，合理建筑元素）`,
        downgradedFrom: 'error',
      });
      downgraded++;
    } else {
      newIssues.push(issue);
    }
  }

  return {
    report: { ...report, issues: newIssues, warnings: newWarnings },
    downgradedCount: downgraded,
  };
}

/* ================ 6. filterValidatorReportSemantic（语义过滤，追加） ================ */

/**
 * 基于层语义的校验报告过滤（替代 filterValidatorReport 的硬编码 y 坐标方案）。
 *
 * 与 filterValidatorReport 的区别：
 *   - 旧方案：用 y<0 / y>=ymax-1 启发式判断地基/屋顶，硬绑定阈值；
 *   - 新方案：用 annotatedBlocks 的 layer metadata 精确匹配建筑部件，
 *     按 LAYER_RULES 对照表应用不同规则（地基/屋檐移除，屋顶6格，墙体3格）。
 *
 * 内部委托给 structural-semantics.js 的 filterBySemantics。
 * 不修改入参，返回新 report 对象。
 *
 * @param {object} report validateAndFix 返回的 report
 * @param {Array} annotatedBlocks 经过 annotateLayerSemantics 处理的方块数组（携带 layer）
 * @returns {{report: object, removedCount: number, keptCount: number}}
 */
export function filterValidatorReportSemantic(report, annotatedBlocks) {
  const result = filterBySemantics(report, annotatedBlocks);
  return {
    report: result.report,
    removedCount: result.removedCount,
    keptCount: result.keptCount,
  };
}

export default {
  annotateDesignIntent,
  filterValidatorSupports,
  filterValidatorReport,
  filterValidatorReportSemantic,
  isUnderDesignOverhang,
  preValidate,
  CONTRACT_STONE_TYPE,
};
