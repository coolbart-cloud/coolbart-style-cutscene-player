#!/usr/bin/env node
/**
 * P-l47e-mappings-verify.mjs — L47-E：12 算法对照规格的通用验证器（第66轮重建）。
 *
 * 病灶（第65轮审计）：
 *   js/converters/local/mappings/*.mjs（6 份 verification-spec）的 `_meta.note` 指向
 *   ._verify/r245-verify-*-local.mjs —— 该目录/脚本已不存在。即「12 算法对照」的
 *   规格层还在、验证层已死：规格声称的事实没有任何脚本在验（工单假绿形态）。
 *
 * 修法（总账二选一里选「重建验证层」，不选废弃——规格承载用户第⑤点要求的对照信息）：
 *   一个**数据驱动**通用验证器取代 6+6 个已删脚本：每份规格声明 converter 与 CASES
 *   （input + checks），本验证器真跑转换器、逐条评测 check（includes/regex/absent +
 *   required 分级）。规格新增用例自动被验，不再需要 per-endpoint 脚本。
 *   另：1to3 的动作词表正则改 ACTIONS 派生（判据断言四新动作在 expect.source 内）。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const F = (p) => 'file:///' + path.join(path.resolve('.'), p).replace(/\\/g, '/');

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (detail ? ' —— ' + detail : '')); }
};

const SPECS = [
  'js/converters/local/mappings/1to2-story-to-storyboard.mjs',
  'js/converters/local/mappings/1to3-story-to-macro.mjs',
  'js/converters/local/mappings/2to1-storyboard-to-story.mjs',
  'js/converters/local/mappings/2to3-storyboard-to-macro.mjs',
  'js/converters/local/mappings/3to1-macro-to-story.mjs',
  'js/converters/local/mappings/3to2-macro-to-storyboard.mjs',
];

// ── check 评测（纯函数，D 组变异自证共用）────────────────────────────
function evalCheck(check, output) {
  const asRegex = (e) => (e instanceof RegExp) ? e : new RegExp(e);
  if (check.kind === 'includes') return String(output).includes(check.expect);
  if (check.kind === 'regex') return asRegex(check.expect).test(output);
  if (check.kind === 'absent') return !asRegex(check.expect).test(output);
  throw new Error('未知 check.kind: ' + check.kind);
}

console.log('=== A. 六份规格 × 全用例 × 全 check 真跑（转换器 = 真实 local 实现） ===');
let totalChecks = 0, requiredFail = 0, optionalFail = 0;
const failDetail = [];
for (const specPath of SPECS) {
  const spec = await import(F(specPath));
  const META = spec.META, CASES = spec.CASES;
  ok(!!META && Array.isArray(CASES) && CASES.length > 0, `${path.basename(specPath)} META+CASES 结构完整（${CASES.length} 用例）`);
  // converter：META.converter 形如 'js/converters/local/story_to_storyboard.js'
  const convPath = META.converter.replace(/^\.\//, '');
  const fnName = path.basename(convPath).replace(/\.js$/, '');
  const convMod = await import(F(convPath));
  const fn = convMod[fnName];
  ok(typeof fn === 'function', `${META.direction} 转换器可加载：${fnName}()`);
  if (typeof fn !== 'function') continue;
  for (const c of CASES) {
    let ret;
    try { ret = fn(c.input); } catch (e) { failDetail.push(`${META.direction}/${c.id}: 转换器抛错 ${e.message}`); requiredFail++; continue; }
    // 转换器统一返回 { output, ok, errors, reasoning }（local/index.js 六路径同构）
    const out = (ret && typeof ret === 'object') ? ret.output : ret;
    if (typeof out !== 'string' || !out.length) {
      failDetail.push(`${META.direction}/${c.id}: 转换器输出空${ret && ret.errors ? ' errors=' + JSON.stringify(ret.errors) : ''}`);
      requiredFail++; continue;
    }
    for (const chk of (c.checks || [])) {
      totalChecks++;
      let passed = false;
      try { passed = evalCheck(chk, out); } catch (e) { failDetail.push(`${META.direction}/${c.id}/${chk.el}: 评测抛错 ${e.message}`); continue; }
      if (passed) continue;
      if (chk.required) { requiredFail++; failDetail.push(`${META.direction}/${c.id}/${chk.el} [required] kind=${chk.kind}`); }
      else { optionalFail++; failDetail.push(`${META.direction}/${c.id}/${chk.el} [optional] kind=${chk.kind}`); }
    }
  }
}
ok(requiredFail === 0, `全部 required check 通过（共 ${totalChecks} 条 check）`,
  requiredFail ? 'required 失败 ' + requiredFail + '：' + failDetail.filter(d => d.includes('[required]') || d.includes('抛错') || d.includes('空')).join('；') : '');
if (optionalFail > 0) console.log(`  · optional（载体不承载类）失败 ${optionalFail} 条（不红，登记）: ` + failDetail.filter(d => d.includes('[optional]')).join('；'));

console.log('=== B. 动作词表派生（L47-E①：四新动作必须在 expect 正则内） ===');
{
  const { ACTION_TYPE_KEYS, ACTIONS } = await import(F('js/node-registry.js'));
  ok(Array.isArray(ACTION_TYPE_KEYS) && ACTION_TYPE_KEYS.length >= 35, 'ACTION_TYPE_KEYS 可用（' + (ACTION_TYPE_KEYS || []).length + ' 键）');
  // 清单单一真源（check C8/rule 9）：带 stance 的动作集从注册表派生
  const weaponKeys = Object.keys(ACTIONS).filter(k => ACTIONS[k] && typeof ACTIONS[k] === 'object' && (ACTIONS[k].stance === 'attack' || ACTIONS[k].stance === 'defense'));
  const spec = await import(F(SPECS[1]));   // 1to3-story-to-macro
  const durCase = spec.CASES.flatMap(c => c.checks || []).find(ch => ch.el === 'action-dur');
  ok(!!durCase && durCase.expect instanceof RegExp, 'action-dur 的 expect 是真 RegExp（模块内动态构造）');
  const src = durCase ? durCase.expect.source : '';
  ok(weaponKeys.length >= 4, '带 stance 动作 ≥4（现 ' + weaponKeys.length + '）');
  for (const k of weaponKeys) {
    ok(src.includes(k), `词表含武器动作：${k}`);
  }
  // 死键反证：词表不该再含已删除的旧写法硬编码全表
  ok(!/wave\|nod\|bow\|cheer\|cast\|dodge\|attack\|kick\|point\|sit\|stand\|jump/.test(durCase.expect.source) || src.length > 200,
    '词表来自派生（长度随 ACTION_TYPE_KEYS 增长，非 12 键手写清单）');
}

console.log('=== C. _meta 指向 resurrect（不再指向已删除脚本） ===');
{
  for (const specPath of SPECS) {
    const spec = await import(F(specPath));
    const note = spec.META._meta.note || '';
    // ★ 断言按「死声明原句」匹配，不按 'r245-verify' 子串：note 里的历史引文
    //   （"取代已删除的 ._verify/r245-verify-*-local.mjs"）是允许的（R31 引文陷阱）。
    ok(!note.includes('仅用于._verify'), `${path.basename(specPath)} _meta 不再有「仅用于._verify」死声明`);
    ok(note.includes('P-l47e-mappings-verify'), `${path.basename(specPath)} _meta 指向本验证器`);
  }
}

console.log('=== D. 变异自证：评测器对坏输出必须红 ===');
{
  const spec = await import(F(SPECS[0]));   // 1to2
  const c = spec.CASES[0];
  const convMod = await import(F(spec.META.converter));
  const fn = convMod[path.basename(spec.META.converter).replace(/\.js$/, '')];
  const realOut = fn(c.input).output;
  const realPass = (c.checks || []).filter(chk => { try { return evalCheck(chk, realOut); } catch { return false; } }).length;
  ok(realPass === (c.checks || []).length, '真输出全过（基线）', realPass + '/' + (c.checks || []).length);
  // 变异：把真输出里的中文字符全抹掉 ⇒ includes 类中文断言必红
  const corrupted = realOut.replace(/[\u4e00-\u9fff]/g, '');
  const corruptPass = (c.checks || []).filter(chk => { try { return evalCheck(chk, corrupted); } catch { return false; } }).length;
  ok(corruptPass < realPass, '坏输出下通过数下降（评测器有判别力）', realPass + ' → ' + corruptPass);
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
