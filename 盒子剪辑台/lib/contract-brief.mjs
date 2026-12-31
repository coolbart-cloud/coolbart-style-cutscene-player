/**
 * lib/contract-brief.mjs — 契约 → system prompt 紧凑序列化（第221轮从 server.mjs 抽出）
 *
 * ★ 为什么抽出来：原实现内嵌在 server.mjs 内，**无法单测** —— 第221轮要给契约的 `lintRules`
 *   接上消费（此前它是零消费死键），若不能单测，「注入是否真的生效」只能靠读代码自证。
 *   抽成独立模块后可用 `node ._verify/r221-contract-brief-test.mjs` 直接验证产出文本。
 *
 * 职责：只做「契约 JSON → 紧凑文本」，不读文件、不调 LLM、零副作用。
 */

/**
 * 把 contract 的枚举/lint/语法紧凑序列化，用于注入 system prompt（控制 token 用量）。
 *
 * ★ 第247轮（P3）新增第二参数 opts.macroKeys（默认 true）：
 *   为 false 时裁剪【宏语言区块】【镜头参数键】【动作参数键】三组 macroGrammar 裸键清单 ——
 *   1→2 分镜（E1）、2→1 散文（E3）、3→1 散文（E5）不产出宏文本，尾部裸键对 LLM 是噪音。
 *   枚举、lint 硬门禁、storyboardContract 对所有端点保留；r221 P8 断言 actionParams 常驻，
 *   故默认（不传 opts / macroKeys=true）时整段原样输出，单测不受影响。
 * @param {object|null} contract docs/cli-contract.json 的内容
 * @param {{macroKeys?: boolean}} [opts]
 * @returns {string} 注入用文本
 */
export function buildContractBrief(contract, opts = {}) {
  const { macroKeys = true } = opts;
  if (!contract) return '（契约文件不可用，请严格遵循提示词中的格式规则）';
  const e = contract.enums || {};
  const lines = [];
  lines.push('【合法枚举 · 只能用这些值】');
  // ★ 第218轮：计数从契约**派生**（原为硬编码 (31)(8)(20)(15)(5)(8)(6)(3)，
  //   契约一变 prompt 即说谎——属「把某个快照数值当成固定真理」）。
  const arr = (k) => Array.isArray(e[k]) ? e[k] : [];
  lines.push(`动作 type（${arr('actions').length}）：` + arr('actions').join(' '));
  lines.push(`镜头 type（${arr('cameraTypes').length}）：` + arr('cameraTypes').join(' '));
  lines.push(`运镜 rig（${arr('rigMoves').length}）：` + arr('rigMoves').join(' '));
  lines.push(`景别 shotType（${arr('shotTypes').length}）：` + arr('shotTypes').join(' '));
  lines.push(`镜头 lens（${arr('lens').length}）：` + arr('lens').join(' '));
  lines.push(`机位 support（${arr('support').length}）：` + arr('support').join(' '));
  lines.push(`关系 relation（${arr('relation').length}）：` + arr('relation').join(' '));
  lines.push(`视角 view（${arr('view').length}）：` + arr('view').join(' '));
  const g = contract.macroGrammar || {};
  // ★ 第247轮（P3）：macroKeys=false（E1/E3/E5）时整组裁剪裸键清单，降噪；默认 true 原样输出。
  if (macroKeys) {
    if (g.blocks) lines.push('【宏语言区块】' + g.blocks.map(b => b.name).join(' '));
    // ★ 第8轮：契约键 `cameraParams31` → `cameraParams`（原名含数字 31，实际项数一直不符）。
    //   不保留旧键名兼容——保留就等于让「名字与内容不符」的写法继续活在代码里。
    //   契约与消费者同仓同步改，回退风险由 判据/r221 P8d 与 P-cli-contract-parity 双守。
    if (g.cameraParams) lines.push('【镜头参数键】' + g.cameraParams.join(' '));
    // ★ 第243轮：接入 actionParams —— 此前契约里的 actionParams(18键) 是死键（零注入），
    //   API不知道动作侧字段（intensity/face/path/pos/joints等）的标准拼写，LLM自由发挥导致值域断裂。
    if (g.actionParams) lines.push('【动作参数键】' + g.actionParams.join(' '));
  }
  const sc = contract.storyboardContract || {};
  if (sc.blocks) {
    lines.push('【结构化分镜区块 · 你必须输出这 5 个区块】' + sc.blocks.join(' '));
    lines.push('★ 动作行写在 [人物A]/[人物B] 区块内，不存在独立的 [动作A] 区块');
  }
  if (sc.defaults) {
    lines.push('【缺省补全规则】' + sc.defaults.map(d => `${d.field}→${d.default}`).join('；'));
  }
  // ★ 第221轮：接入 lintRules —— 此前契约里的 lintRules 是**死键**（零消费，实测 1.7KB 空转）。
  //   它描述的是真实生产门禁 `lib/cli-core.mjs:lintMacro` 的 7 条硬判据：
  //   让 LLM **预先知道什么会被判失败**，比 lint 失败后再 repair 更省轮次。
  const lr = contract.lintRules || {};
  if (Array.isArray(lr.checks) && lr.checks.length) {
    lines.push('【硬门禁 · 违反即判失败】');
    for (const c of lr.checks) lines.push('  · ' + c.rule);
  }
  if (Array.isArray(lr.notChecked) && lr.notChecked.length) {
    lines.push('【lint 不检查（不要以为会被拦）】' + lr.notChecked.join('；'));
  }
  return lines.join('\n');
}
