/**
 * wardrobe-planner.mjs — 第111轮 W5b：角色外观标签 → 宏衣橱决策。
 *
 * 决策只描述“写哪个 skin/garment/outfit”，不直接操作文本；
 * 文本写入由 wardrobe-writer.mjs 完成，便于判据分别验证。
 */

import { indexSkins, resolveSkin, isMcGarment, normalizeGender } from './skin-resolver.mjs?v=202612292140';

const NON_MC_GARMENTS = new Set(['soldier', 'xbot', 'none']);

function normGarment(v) {
  const g = String(v || '').trim().toLowerCase();
  return g || null;
}

/**
 * 身份标签 → 宏素体/步态 token。
 * 女性明确写 body=female（女素体 + 女步态）；男性不写 body=male，避免把方头体素
 * 角色误切成 UAL 外部男体——缺省/auto 本身就是男步态。宏里已有的显式 male/female
 * 素体由调用方以 look.body 传入，优先保留，不覆盖人工选择。
 */
function bodyFromLook(look) {
  const explicit = String(look.body || '').trim().toLowerCase();
  if (explicit === 'male' || explicit === 'female') return explicit;
  return normalizeGender(look.gender) === 'f' ? 'female' : null;
}

/**
 * @param {Array} looksList 角色标签（顺序对应 A/B/C 或显式 charId）
 * @param {object|Array} manifestOrIndex manifest / skins 数组 / indexSkins 结果
 * @param {object} [opts]
 * @param {boolean} [opts.forceMc=true] 无显式非 MC 服装时，自动转换默认 MC 成衣
 * @param {Set<string>} [opts.used] 外部已占用皮肤（跨多次规划去重）
 */
export function planCastWardrobe(looksList, manifestOrIndex, opts = {}) {
  const idx = manifestOrIndex?.byId ? manifestOrIndex : indexSkins(manifestOrIndex);
  const forceMc = opts.forceMc !== false;
  const used = opts.used || new Set();
  const legacyIds = new Set(opts.legacyIds || []);

  return (Array.isArray(looksList) ? looksList : []).map((look, i) => {
    const charId = look.charId || look.ref || String.fromCharCode(65 + i);
    const explicitGarment = normGarment(look.garment);
    const explicitSkin = look.explicitSkin || look.skin || null;
    const outfitState = Number.isInteger(look.outfitState) ? look.outfitState : null;

    // 1) 显式非 MC 服装：绝不把 MC 库 id 当成 soldier/xbot 贴图。
    if (explicitGarment && !isMcGarment(explicitGarment) && NON_MC_GARMENTS.has(explicitGarment)) {
      const explicitIsLegacy = explicitSkin && legacyIds.has(String(explicitSkin));
      return {
        charId,
        // MC 库 id 不写入其他服装的自动决策；null 表示保留宏里原有 skin token，不强行覆盖。
        skinId: explicitIsLegacy ? explicitSkin : (look.legacySkin || null),
        garment: explicitGarment,
        outfitState,
        body: bodyFromLook(look),
        mode: explicitGarment === 'none' ? 'none' : 'legacy',
        reasons: explicitSkin && !explicitIsLegacy ? ['explicit-non-mc-garment', 'mc-skin-preserved-not-applied'] : ['explicit-non-mc-garment'],
        fallback: false,
      };
    }

    // 2) MC 域：显式 id/别名或性别年龄职业裁决。
    const resolved = resolveSkin({
      explicitSkin,
      gender: look.gender,
      age: look.age,
      role: look.role,
      style: look.style,
      name: look.name,
    }, idx, used);
    used.add(resolved.id);

    const knownExplicit = explicitSkin
      ? Boolean(idx.byId.has(String(explicitSkin).toLowerCase()) || idx.byAlias.has(String(explicitSkin).toLowerCase()))
      : false;

    // 显式 garment=none 表示调用方明确不穿服装；只给皮肤值，不强行写 garment=mc/outfit=0。
    if (explicitGarment === 'none') {
      return {
        charId,
        skinId: resolved.id,
        garment: 'none',
        outfitState,
        body: bodyFromLook(look),
        mode: 'none',
        reasons: [...resolved.reasons, 'explicit-garment-none'],
        fallback: resolved.fallback,
        explicitMissing: Boolean(explicitSkin && !knownExplicit),
      };
    }

    const shouldWearMc = forceMc || explicitGarment === 'mc';
    return {
      charId,
      skinId: resolved.id,
      garment: shouldWearMc ? 'mc' : (explicitGarment || null),
      // 显式 outfitState=2（脱装）必须保留；否则自动成衣写 0。
      outfitState: outfitState ?? (shouldWearMc ? 0 : null),
      body: bodyFromLook(look),
      mode: 'mc',
      reasons: resolved.reasons,
      fallback: resolved.fallback,
      explicitMissing: Boolean(explicitSkin && !knownExplicit),
    };
  });
}
