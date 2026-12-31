#!/usr/bin/env node
/**
 * P-76-idem.mjs — 四步后处理幂等/不动点判据（第76轮·D1）
 * ============================================================
 * 病灶（工单-第74轮 §5.4 预警、§诚实遗留 第 2 条）：
 *   API 2→3 在序列化后接 local 四步（annotateMacroWithNids → injectGroupCopiesIntoMacro
 *   → ensureCameraCoverageForAllActions → normalizeOrphanLaneLines），但「四步对任意 LLM
 *   产物是否收敛」从未被测。不收敛的表现是：同一输入连跑两遍，第二遍还在加行——
 *   页面上看到的就是重复镜头/重复副本，而且每次运行结果不同。
 *
 * 本判据守三件事：
 *   A组 不动点：未过四步的宏跑一遍产生变化，再跑一遍必须与第一遍逐字节相同（连跑三次更稳）。
 *   B组 已收敛输入零改动：已经带 nid、带副本、有机位覆盖的产物再跑四步必须一个字节都不变。
 *   C组 边界不崩：缺 [镜头] 段的最小宏四步不得抛异常。
 *
 * sideEffect: none（纯读 + 内存里变换，不写任何文件）
 * requires: none（纯 Node 离线）
 */
import { annotateMacroWithNids, injectGroupCopiesIntoMacro, normalizeOrphanLaneLines }
  from '../js/converters/local/_nid-group.mjs?v=202612292140';
import { ensureCameraCoverageForAllActions }
  from '../js/converters/local/_camera-coverage.mjs?v=202612292140';
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';
import { storyboard_to_macro } from '../js/converters/local/storyboard_to_macro.js?v=202612292140';

const results = [];
const assert = (name, ok, detail = '') => results.push({ name, ok, detail });

/** 四步串联：与 macro-ir-pipeline.js 的调用顺序、返回值取法逐一对应。 */
function fourSteps(text) {
  let s = annotateMacroWithNids(text);
  s = injectGroupCopiesIntoMacro(s);
  s = ensureCameraCoverageForAllActions(s).text;
  s = normalizeOrphanLaneLines(s).text;
  return s;
}

/** 取首个差异行（不含行号——manifest 规则 8：判别对象不得是行号）。 */
function firstDiff(a, b) {
  const A = a.split('\n'), B = b.split('\n');
  for (let i = 0; i < Math.max(A.length, B.length); i++) {
    if (A[i] !== B[i]) return `${JSON.stringify(A[i] ?? null)} → ${JSON.stringify(B[i] ?? null)}`;
  }
  return '';
}

const STORY = '深夜咖啡馆。A独坐吧台，B推门进来。A说：“你来了。”B点头。';
const base = String(storyboard_to_macro(story_to_storyboard(STORY).output).output || '');

// ══ A组：不动点 ══
{
  // 模拟「未过四步」的 LLM 产物：剥掉 nid 标注与 group 行（四步的两种主要产出）。
  const raw = base.replace(/ nid=[\w-]+/g, '')
    .split('\n').filter((l) => !/^[\d.]+: group /.test(l)).join('\n');

  const x1 = fourSteps(raw);
  const x2 = fourSteps(x1);
  const x3 = fourSteps(x2);

  assert('A1 反向锚：未过四步的输入跑一遍必须真的变了（否则本组是假绿）',
    raw !== x1, `raw ${raw.length} → x1 ${x1.length}`);
  assert('A2 不动点：第二遍产物与第一遍逐字节相同',
    x1 === x2, firstDiff(x1, x2));
  assert('A3 三遍稳定：第三遍仍与第二遍相同',
    x2 === x3, firstDiff(x2, x3));
  assert('A4 四步产出 nid 标注（证明 annotate 真的参与了）',
    /nid=n\d+/.test(x1), (x1.match(/nid=n\d+/) || [''])[0]);
}

// ══ B组：已收敛输入零改动 ══
{
  // base 由 local 管线产出，内部已跑过四步 ⇒ 再跑必须一个字节不动。
  const again = fourSteps(base);
  assert('B1 已收敛产物再跑四步零改动（逐字节）',
    base === again, firstDiff(base, again));
  assert('B2 已收敛产物重复跑两次结果稳定',
    fourSteps(again) === again, firstDiff(again, fourSteps(again)));
}

// ══ C组：边界不崩 ══
{
  const minimal = '[场景]\ntype=plains\n\n[人物A]\n0: idle dur=1\n';
  let ok = true, detail = '';
  try {
    const m1 = fourSteps(minimal);
    const m2 = fourSteps(m1);
    ok = m1 === m2;
    detail = ok ? `len ${m1.length}` : firstDiff(m1, m2);
  } catch (e) {
    ok = false;
    detail = `抛异常：${e && e.message}`;
  }
  assert('C1 缺 [镜头] 段的最小宏：不抛异常且两遍一致', ok, detail);
}

let pass = 0, fail = 0;
for (const r of results) { console.log((r.ok ? '✓' : '✗') + ' ' + r.name + (r.detail ? '  [' + r.detail + ']' : '')); r.ok ? pass++ : fail++; }
console.log(`\nP-76-idem: 通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
