/* ★ 方法声明过时标记（2026-11-05 登记第84轮）★
 *
 * 本文件头部与正文注释里的算法方法描述已过时。
 * 现行算法方法指导 = 00-权威认知/06-12算法指导/07-分镜转宏-本地.md
 * 冲突裁决顺序（00-权威认知/00-索引与边界 §0 权威链）：
 *   运行中的代码 > 判据基准 > 指导文件 > 本文件注释。
 * 本标记只加注释，不改任何可执行语句。
 *
 ******************************************************************** */

/**
 * local/storyboard_to_macro.js — 分镜→宏（本地确定性算法 + CLI lint 门禁）
 *
 * 说明：与其它 local 文件不同，此方向历史上走 CLI 完整工作流
 * （lib/cli-core.mjs 的 storyboardToMacroText = storyboardToMacro + lintMacro 硬门禁），
 * 保证主页产出与 CLI 一致。这里保留该链路，输出带 ok/errors 供门禁判定。
 */
import { storyboardToMacroText, lintMacro } from '../../../lib/cli-core.mjs?v=202612131909';
import { isStructuredStoryboard, isFreeformStoryboard } from '../reverse-parse.js?v=202612131909';
import { annotateMacroWithNids, injectGroupCopiesIntoMacro } from './_nid-group.mjs?v=202612131909';
import { ACTION_TYPE_KEYS, CAMERA_TYPE_KEYS, RIG_MOVES_20 } from '../../node-registry.js?v=202612131909';
import { matchSupportFromText, matchRelationFromText } from '../../cinematic-grammar.js?v=202612131909';

export function storyboard_to_macro(input) {
  const text = String(input || '');
  // ★ 第223轮·输入格式门禁（E 类）：此前**无任何格式校验** ——
  //   实测「这不是分镜，随便一段文字」→ ok=true 且产出含 `0.5: walk path=…` 的默认宏
  //   （lint 只查语法、不查语义 ⇒ **静默产垃圾**，违反第214轮「不允许静默失败」纪律）。
  // ★ 第227轮（C-2）：判据改从 `reverse-parse.js` 的单一真值源 import
  //   （原为本文件内联正则，与 translation-engine.js:319 / translation-agent.js:1242 三份口径不一致）。
  const looksStructured = isStructuredStoryboard(text);
  const looksFreeform = isFreeformStoryboard(text);
  if (!looksStructured && !looksFreeform) {
    return {
      output: '',
      ok: false,
      errors: ['[local] 输入不像分镜脚本：既非结构化五区块（缺 [场景] + [人物A]），也无「镜头N (…)」行'],
      reasoning: {
        mode: 'cli-reject',
        procedure: { label: '输入格式门禁（第223轮新增）' },
        trace: [{ name: '输入格式门禁', goal: '结构化五区块 或 自由文本镜头行', summary: '⚠ 均不满足，拒绝转换' }],
        output: '',
        degradedReason: '',
      },
    };
  }
  const result = storyboardToMacroText(input);
  const ok = result.code === 0;
  let output = ok ? result.stdout : '';
  let errors = ok
    ? []
    : (result.stderr || '').split('\n').map(s => s.trim()).filter(Boolean);

  // ★ 组C·后处理：给每个动作节点补 nid=n001…；双人重叠窗口自动补 group + F1-F4 副本
  if (ok) {
    output = annotateMacroWithNids(output);
    output = injectGroupCopiesIntoMacro(output);
    const postErrs = lintMacro(output);
    if (postErrs.length) {
      return {
        output: '',
        ok: false,
        errors: ['[local] 后处理（nid/group注入）后 lint 未通过：', ...postErrs],
        reasoning: {
          mode: 'post-lint-error',
          procedure: { label: '后处理 nid/group 注入' },
          trace: [],
          output: '',
          degradedReason: postErrs.join('\n'),
        },
      };
    }
  }

  // ★ 第89轮（07-K3）：器械·调度覆盖检测 —— lint 只查语法，不查器械/调度覆盖；
  //   上游 01 未注入或手写裸分镜时产出缺这两键（运行时相机不动），旧行为=静默。
  //   检测按两种官方行形分治（反思审查修正：单一正则对两种格式均失准）：
  //   ① 自由文本镜头行「镜头N (…)」——器械/调度是中文括注（（手持·跟随）），
  //     用 cinematic-grammar 的 matchSupport/matchRelation 真源函数判，非 support= 字面量；
  //   ② 结构化五区块动作行「0.0: cut …」——support=/relation= 键值字面量。
  const lines = text.split('\n');
  const freeShotLines = lines.filter(l => /^\s*镜头\s*\d+\s*[（(]/.test(l));
  const structShotLines = lines.filter(l => /^\s*[\d.]+\s*:\s*(cut|shot|move|orbit|follow|rig|group|converge)\b/.test(l));
  const coveredFree = freeShotLines.filter(l => matchSupportFromText(l) !== null || matchRelationFromText(l) !== null);
  const coveredStruct = structShotLines.filter(l => /support=/.test(l) || /relation=/.test(l));
  const totalShots = freeShotLines.length + structShotLines.length;
  const uncovered = totalShots - (coveredFree.length + coveredStruct.length);
  const vocabSummary = totalShots === 0
    ? '未识别到可检测的镜头行（既无「镜头N (…)」行，也无结构化动作行）——覆盖检测未运行，不视为通过'
    : (uncovered === 0
      ? `${totalShots}/${totalShots} 行全覆盖`
      : `⚠ ${uncovered}/${totalShots} 行未带器械·调度词，对应镜头运行时相机保持缺省（不动）`);

  return {
    output,
    ok,
    errors,
    reasoning: {
      mode: ok ? 'cli' : 'cli-error',
      procedure: { label: 'CLI 规则引擎（storyboardToMacro + lint 门禁 + nid/group后处理）' },
      trace: [
        { name: '分镜→宏合成', goal: '规则引擎 storyboardToMacro', summary: ok ? '通过' : '⚠ 转换失败' },
        { name: 'lint 门禁', goal: `${ACTION_TYPE_KEYS.length}动作 / ${CAMERA_TYPE_KEYS.length}镜头 / ${RIG_MOVES_20.length}rig / path 硬判据`, summary: ok ? '通过（0 错误）' : `⚠ ${errors.length} 项未通过` },
        { name: '器械·调度覆盖', goal: '镜头行 support/relation 词覆盖检测', summary: vocabSummary },
      ],
      output,
      degradedReason: ok ? '' : (result.stderr || ''),
    },
  };
}
