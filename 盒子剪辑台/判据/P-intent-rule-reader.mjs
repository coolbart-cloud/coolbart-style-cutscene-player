// P-intent-rule-reader.mjs — WO-03 意图双读与显式约束对账判据
import { extractExplicitRules, reconcileIntentWithRules } from '../studio/js/intent-rule-reader.js';
import { parseIntent } from '../studio/js/building-intent.js';

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

// 1. 显式规则抽取：尺寸 / 层数 / 对称 / 禁用材料
const r1 = extractExplicitRules('建一座宽12深10高6的三层对称石屋，不要用石英，不要大理石');
check('尺寸宽12', r1.constraints.width === 12, JSON.stringify(r1.constraints));
check('尺寸深10', r1.constraints.depth === 10, JSON.stringify(r1.constraints));
check('尺寸高6', r1.constraints.height === 6, JSON.stringify(r1.constraints));
check('层数3', r1.constraints.floors === 3, JSON.stringify(r1.constraints));
check('对称true', r1.constraints.symmetrical === true, JSON.stringify(r1.constraints));
check('禁用石英/大理石去重', Array.isArray(r1.constraints.forbiddenMaterials) && r1.constraints.forbiddenMaterials.includes('quartz_block'), JSON.stringify(r1.constraints));

// 2. 中文层数 / 单层 / 不对称
const r2 = extractExplicitRules('两层小木屋，不对称布局');
check('中文两层→2', r2.constraints.floors === 2, JSON.stringify(r2.constraints));
check('不对称→false', r2.constraints.symmetrical === false);
const r3 = extractExplicitRules('单层平房');
check('单层/平房→1', r3.constraints.floors === 1);

// 3. 未提及字段不凭空补全
const r4 = extractExplicitRules('一座带烟囱的石头房子');
check('无显式尺寸不产生width', !('width' in r4.constraints));
check('无显式层数不产生floors', !('floors' in r4.constraints));

// 4. 对账：冲突以显式规则优先，且冲突记录不静默消失
const llmIntent = {
  type: 'house', scale: 'medium', style: 'medieval',
  materials: ['oak_planks', 'quartz_block', 'stone'],
  rooms: ['living_room'], features: ['chimney'],
  constraints: { width: 20, depth: 10, height: 3, floors: 1, symmetrical: false },
};
const rec = reconcileIntentWithRules(llmIntent, r1);
check('宽以显式12覆盖LLM20', rec.intent.constraints.width === 12, JSON.stringify(rec.intent.constraints));
check('层数以显式3覆盖LLM1', rec.intent.constraints.floors === 3, JSON.stringify(rec.intent.constraints));
check('石英被移除', !rec.intent.materials.includes('quartz_block'), JSON.stringify(rec.intent.materials));
check('保留原有其他材料', rec.intent.materials.includes('oak_planks') && rec.intent.materials.includes('stone'));
check('width冲突已记录', rec.conflicts.some(c => c.field === 'constraints.width' && c.llm === 20 && c.rule === 12));
check('floors冲突已记录', rec.conflicts.some(c => c.field === 'constraints.floors' && c.llm === 1 && c.rule === 3));
check('材料移除已记录', rec.conflicts.some(c => c.field === 'materials' && c.llm === 'quartz_block'));

// 5. 一致时不产生冲突
const consistent = reconcileIntentWithRules(JSON.parse(JSON.stringify(llmIntent)), { constraints: { width: 20, depth: 10, height: 3, floors: 1, symmetrical: false } });
check('一致时conflicts为空', consistent.conflicts.length === 0, JSON.stringify(consistent.conflicts));

// 6. parseIntent 真实链路：mock LLM 输出冲突意图 → 应被显式规则校正并带 conflicts
const mockClient = {
  async invoke() {
    return {
      content: JSON.stringify({
        type: 'house', scale: 'medium', style: 'medieval',
        materials: ['oak_planks', 'quartz_block'], rooms: ['living_room'], features: [],
        constraints: { width: 20, depth: 10, height: 6, symmetrical: false },
      }),
    };
  },
};
const parsed = await parseIntent('建一座宽12深10高三层的小屋，不要用石英', mockClient, { enableFallback: false });
check('parseIntent返回校正后宽度12', parsed.intent.constraints.width === 12, JSON.stringify(parsed.intent.constraints));
check('parseIntent返回校正后层数3', parsed.intent.constraints.floors === 3, JSON.stringify(parsed.intent.constraints));
check('parseIntent移除禁用石英', !parsed.intent.materials.includes('quartz_block'));
check('parseIntent返回conflicts', Array.isArray(parsed.conflicts) && parsed.conflicts.length >= 2, JSON.stringify(parsed.conflicts));

// 7. fallback 路径也带 conflicts 数组
const badClient = { async invoke() { throw new Error('offline'); } };
const fb = await parseIntent('宽8深8高6的小屋，不要用玻璃', badClient, { enableFallback: true, maxRetries: 1 });
check('fallback带conflicts数组', Array.isArray(fb.conflicts));
check('fallback宽度8生效', fb.intent.constraints.width === 8, JSON.stringify(fb.intent.constraints));

console.log(`\n结果: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
