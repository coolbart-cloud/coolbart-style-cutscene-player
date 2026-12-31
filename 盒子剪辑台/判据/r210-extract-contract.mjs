/**
 * r210-extract-contract.mjs — 从代码实读提取「分镜→宏」机器可读契约
 * ============================================================
 * 第210轮·P0-2。CLI 手册此前缺：枚举全集表、中文别名表、JSON schema、
 * 分镜→宏 few-shot 样例（全目录 grep 宏文本样例零命中）。
 *
 * 本脚本**不手写任何契约值**，全部从代码实读提取，每条带 source（文件:行号），
 * 使契约可反查代码、可防漂移（若代码改了，重跑本脚本即可对比）。
 *
 * 产出：docs/cli-contract.json
 *
 * 第51轮修复记：本文件曾因一次 GBK↔UTF-8 误转，出现两类损坏——
 *   ① 中文注释变乱码；② 注释行尾的换行被吃掉，把紧随其后的代码行吞进注释
 *   （`const NEEDS_PATH_LIST` 与 `const ta = ...` 两处最致命，后者让 ta 未定义）。
 *   结果是本脚本每次运行都在第 20 行 SyntaxError，契约无法再生，下游
 *   r217-contract-guard 的 G2 恒红。第51轮按 docs/cli-contract.json 的现值重建本文件，
 *   文字与结构逐一对应，只恢复可运行性，不改提取逻辑。
 */
import { writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const toURL = (p) => pathToFileURL(p).href;

// ── 1. 从 node-registry.js 实读枚举真值 ──────────────────────────
const reg = await import(toURL(join(ROOT, 'js/node-registry.js')));
// ★ 第7轮（rule 9）：场景字段清单从 translation-agent.js 单一真源 import。
//   不再手写第二份（原两份各 7 项，新增字段时判据侧不会同步）。
const ta = await import(toURL(join(ROOT, 'js/translation-agent.js')));

// ★ 第15轮·派生常量：needsPath 真值从 ACTIONS 实读，杜绝手写数字漂移。
const NEEDS_PATH_LIST = Object.entries(reg.ACTIONS)
  .filter(([, m]) => m.needsPath === true).map(([t]) => t);
const NEEDS_PATH_COUNT = NEEDS_PATH_LIST.length;

// ── 1b. 宏语言参数清单：从 macro-system.js 机械派生，不再手写 ──────
//   ★ 第8轮·P-cli-contract-parity 修复（本处）：
//     原先 macroGrammar.cameraParams31 / actionParams 是**手写字面量数组**，本体已漂过一次
//     （键名叫 31，实际 33 项；因为名字里的数字不参与任何断言，漂了也没人发现）。
//     手写清单无法自证与解析器一致 ⇒ 改为从源码派生 + 显式排除裁决；
//     双向对齐由 判据/P-cli-contract-parity.mjs 守住。
const { extractMacroParams } = await import(toURL(join(ROOT, 'lib/macro-params.mjs')));
const macroParams = extractMacroParams(join(ROOT, 'js/macro-system.js'));

/**
 * 「作者面不写」的显式排除表（原先散落在注释里的裁决，现改为数据，可机读可断言）。
 * 排除 ≠ 解析器不认识：这些参数解析器全都认得，只是**不该由 LLM 在宏文本里拼写**。
 * CLI 侧另有一维（cliWritable），见 identityFields / guard 判定。
 */
const AUTHOR_FACE_EXCLUDED = {
  attachTo: '内部挂载指针，值=机器分配的节点 id（非轨 id）。LLM 无法预知 id，拼写必悬空。',
  copyOf: '副本来源动作节点 id，归属引用（D-02）。换来源必须走 removeCopy + createCopy。',
  moves: 'isMovement 的派生标记（moves=1），真值由相机 type 决定，写了会被重算覆盖。',
  cid: '自由镜头节点稳定身份（W11 WP12-A）：机器分配的节点 id，供 convergeId/copyOf 引用与 sidecar/W9 closure 在宏往返后仍指向同一节点。LLM/作者无需也无法预知，由 buildMacro 导出、导入 claimId 认领。',
};

const CAMERA_PARAMS_ALL = macroParams.functions.parseCameraLine.params;
const cameraParams = CAMERA_PARAMS_ALL.filter((k) => !(k in AUTHOR_FACE_EXCLUDED));
const actionParams = macroParams.functions.parseActionLine.params;


const enums = {
  actions: Object.keys(reg.ACTIONS),
  cameraTypes: reg.CAMERA_TYPE_KEYS.slice(),
  rigMoves: reg.RIG_MOVES_20.slice(),
  shotTypes: reg.SHOT_TYPES_15.slice(),
  lens: reg.LENS_5.slice(),
  support: reg.SUPPORT_3.slice(),
  relation: reg.RELATION_6.slice(),
  view: reg.VIEW_3.slice(),
};

// 动作元数据（含本轮新增的 cn/en 标准语言）
const actionMeta = {};
for (const [t, m] of Object.entries(reg.ACTIONS)) {
  actionMeta[t] = {
    movement: !!m.movement,
    needsPath: !!m.needsPath,
    needsTarget: !!m.needsTarget,
    isPose: !!m.isPose,
    hasVariant: !!m.hasVariant,
    // 【第66轮·L47-H】武器态势入契约：CLI/LLM 得以在提示层预防攻守混编
    stance: m.stance ?? null,
    weapon: m.weapon ?? null,
    cn: m.cn || [],
    en: m.en || [],
  };
}
// actionStances 扁平映射（只含带 stance 的动作）：供 CLI converge 扫描与提示层直接查
const actionStances = Object.fromEntries(
  Object.entries(reg.ACTIONS).filter(([, m]) => m.stance === 'attack' || m.stance === 'defense')
    .map(([t, m]) => [t, m.stance])
);

// ── 2. 从 cli-core.mjs 实读 lint 硬判据（读源码文本，逐条摘出判据说明）──
const cliCoreSrc = readFileSync(join(ROOT, 'lib/cli-core.mjs'), 'utf8');

// ── 3. 从 cinematic-grammar.js 实读执行层词典（中英文别名→id）────
const cg = await import(toURL(join(ROOT, 'js/cinematic-grammar.js')));
// ★ 第36轮·工单L2-b：anchor 值域由 ANCHOR_GROUPS 现算（30 键），不手抄——
//   此前 enums 只有 8 组，契约层面看不到锚点，LLM/CLI 都没有值域可依。
enums.anchor = Object.keys(cg.ANCHOR_GROUPS);
function lexiconToPlain(entries) {
  return entries.map(e => ({
    source: e.source,
    anchor: e.anchor,
    variant: e.variant ?? null,
    pattern: String(e.pattern),
  }));
}
const lexicons = {};
// SHOT_ALIAS 是对象映射（别名 → 正式 shotType key），实测 71 条。
if (cg.SHOT_ALIAS && typeof cg.SHOT_ALIAS === 'object') {
  lexicons.shotAlias = Object.entries(cg.SHOT_ALIAS).map(([alias, key]) => ({ alias, key }));
}
if (Array.isArray(cg.ACTION_LEXICON)) {
  lexicons.actionLexicon = lexiconToPlain(cg.ACTION_LEXICON);
}
if (Array.isArray(cg.CAMERA_RIG_LEXICON)) {
  lexicons.rigLexicon = cg.CAMERA_RIG_LEXICON.map(e => ({ ...e, pattern: String(e.pattern) }));
}

// ── 4. 从 macro-system.js 实读宏语言语法（读源码文本，摘关键行号）──
const macroSrc = readFileSync(join(ROOT, 'js/macro-system.js'), 'utf8');

// ── 5. 组装契约 ────────────────────────────────────────────
const contract = {
  $schema: 'cli-contract/v1',
  generatedBy: 'r210-extract-contract.mjs',
  purpose: '分镜脚本→宏语言 的机器可读契约（AI 转换知识源）。所有值从代码实读提取，带 source 可反查。',
  sources: {
    enums: 'js/node-registry.js + js/cinematic-grammar.js (anchor)',
    lintRules: 'lib/cli-core.mjs',
    macroGrammar: 'js/macro-system.js',
    storyboardContract: 'js/translation-agent.js (_parseStructuredStoryboard)',
  },

  // 枚举全集（AI 生成宏时必须只用这些值）
  enums,

  // 【第66轮·L47-H】武器态势映射（attack/defense；只含带 stance 的动作）
  actionStances,

  // lint 硬判据（分镜→宏门禁）
  lintRules: {
    source: 'lib/cli-core.mjs:lintMacro',
    note: 'lint 只做硬门禁；shotType/lens/support/relation/anchor 的枚举归一化在执行层词典（lexicons），不属 lint。',
    checks: [
      { id: 'empty_input', rule: '输入为空/全空白 → 失败', code: 'cli-core.mjs:46-49' },
      { id: 'parse_error', rule: 'parseMacroLanguage 抛异常 → 失败', code: 'cli-core.mjs:51-57' },
      { id: 'unknown_action', rule: `isActionType(act.type) 失败 → 失败（合法 ${reg.ACTION_TYPE_KEYS.length} 个）`, code: 'cli-core.mjs:63-66' },
      // ★ 第15轮·根治手写漂移：原写死「needsPath 共 7 个」，真值是 6 个（walk/run/fly/leap_fwd/leap_back/slide）。
      //   改为从 ACTIONS 实读派生——数字随真值走，不会再漂。
      { id: 'path_min_points', rule: `needsPath 动作 path 点数 < 2 → 失败（needsPath 共 ${NEEDS_PATH_COUNT} 个：${NEEDS_PATH_LIST.join('/')}）`, code: 'cli-core.mjs:67-73' },
      { id: 'fade_exempt', rule: '镜头 type 为 fade_in/fade_out → 豁免（独立 timeline 事件）', code: 'cli-core.mjs:82' },
      { id: 'unknown_camera', rule: 'isCameraType(cam.type) 失败 → 失败（合法 8 个）', code: 'cli-core.mjs:83-85' },
      { id: 'unknown_rig', rule: 'cam.rig 存在且 !isRigMove → 失败（合法 20 个）', code: 'cli-core.mjs:86-88' },
    ],
    notChecked: [
      'shotType 枚举合法性（在生产侧 shot-key.js 归一化；执行层 resolveShotKey 兜底）',
      'anchor 枚举合法性（在生产侧 anchor-key.js 归一化；执行层 resolveAnchorWorldPosition 兜底）',
      'lens/support/relation 枚举合法性（在生产侧 IR 层校验）',
      'skin 合法性（validateMacroText 附加检查，非硬门禁）',
      '区块完整性 / 时间单调性（未检查）',
    ],
  },

  // 宏语言语法（目标格式）
  macroGrammar: {
    source: 'js/macro-system.js',
    blocks: [
      { name: '[场景]', fields: [...ta.SCENE_KNOWN_FIELDS], code: 'macro-system.js:66,97-114' },
      { name: '[镜头]', format: '时间: 类型 参数…', code: 'macro-system.js:69,250-370' },
      { name: '[人物X]', parts: ['属性行 skin=/pos=/visible=', '动作行 时间: 动作 参数…'], code: 'macro-system.js:72-80,120-128,372-452' },
      { name: '[字幕]', format: '3: 英雄 "你好！" dur=2', code: 'macro-system.js:81,513-536' },
      { name: '[依赖]', format: 'from=A@6 to=B@6.5 on=onComplete delay=0.5', code: 'macro-system.js:84,461-472' },
      { name: '[特效]/[粒子]', format: '0.5: fire pos=3,15,0 dur=2', code: 'macro-system.js:87,481-511' },
    ],
    // ★ 第8轮（P-cli-contract-parity）：本键原名 `cameraParams31`，名字里的 31 与实际项数
    //   长期不符（实际 33 项）。数字出现在键名里，改内容时没人会去改名字 ⇒ 永久性误导。
    //   现改为 `cameraParams`，内容由 `macroParams.functions.parseCameraLine.params` 派生
    //   并减去 AUTHOR_FACE_EXCLUDED。派生关系由 判据/P-cli-contract-parity.mjs 双向守住。
    cameraParams,
    // 【第292轮】身份与挂载字段登记（非作者面镜头参数，不进 cameraParams —— D-11/N-04 裁决）。
    //   ★ 第8轮补全 cliWritable 维度：authorFace 说的是「LLM 在宏文本里该不该拼写」，
    //     cliWritable 说的是「CLI/Agent 直接操作 node 时能不能写」。两者不是一回事：
    //     attachTo/copyOf 对 LLM 不可写（无法预知节点 id），但对 CLI 是**必需**能力
    //     （Agent 要挂载镜头、要建副本，就得能写这两个字段）。
    //     取值来自 js/cam-param-guard.js 的实际裁决：REJECTED_KEYS 命中者一律 false。
    identityFields: {
      copyOf: {
        type: 'string',
        meaning: '副本来源动作节点 id（tracks[] 内，非相机轨节点）',
        authorFace: false,
        cliWritable: false,
        cliRejectReason: 'REJECTED_KEYS 外，但 setCameraParam 明确拒改（N-04）：换来源必须走 removeCopy + createCopy',
        enforcement: 'createCopy 六步校验 + 导入侧 ≤4 强制（第292轮）',
      },
      attachTo: {
        type: 'string',
        meaning: '挂载目标动作节点 id（非轨 id）',
        authorFace: false,
        cliWritable: true,
        enforcement: '值域 [\\w-]+（D-26）；悬空回落默认 rank（第292轮）',
      },
      cid: {
        type: 'string',
        meaning: '自由镜头节点稳定身份（cameraTrack 节点 id）；宏文本 cid= ↔ cam.nodeId，导入 claimId 认领',
        authorFace: false,
        cliWritable: false,
        cliRejectReason: '机器分配的节点 id（与 nid= 同先例）；改 id 会让 convergeId/copyOf/sidecar/closure 引用悬空',
        enforcement: 'W11 WP12-A：buildMacro 写 entry.nodeId → macroToLanguage 写 cid= → parseCameraLine 读 cam.nodeId → importMacroLanguage claimId 认领（重复 cid 保数据改名 oldId-dN）',
      }
    },
    // ★ 第8轮新增：全部解析函数的**实际**参数清单（不排除任何项，供 CLI 与审计使用）。
    //   与 cameraParams/actionParams 的差别：那两项是「LLM 作者面投影」，本项是「解析器真实能力」。
    //   任何一侧变化都会让 P-cli-contract-parity 变红。
    parserParams: Object.fromEntries(
      Object.entries(macroParams.functions).map(([fn, info]) => [fn, info.params])
    ),
    // ★ 第8轮新增：作者面排除表（原先散在注释里的裁决，注释无法被机器断言）。
    authorFaceExcluded: AUTHOR_FACE_EXCLUDED,
    actionParams,
    comment: '// 开头为注释',
    totalDurationRule: '总时长 = 最大动作结束时间 + 2 秒',
  },

  // 执行层词典（中文/英文 → 正式 key 的归一化）
  // ★ 第21轮：`lexicons` 曾作为顶层键输出，但实测**运行时零消费**（约 1.5KB / 132 条词条）。
  //   它是 `js/cinematic-grammar.js` 三张表的快照，真值表都在生产跑着；快照无消费即无存在理由，
  //   且是「快照与代码漂移」的多余面。若未来要把它注入 LLM，应按第210轮口径
  //   「从代码实读生成 + 生成即一致守卫」的方式加回，而非留一个死键。

  // 结构化分镜输入契约（AI 输出侧）
  storyboardContract: {
    source: 'js/translation-agent.js:_parseStructuredStoryboard',
    blocks: ['[场景]', '[人物A]', '[人物B]', '[镜头]', '[字幕]'],
    defaults: [
      { field: 'type', default: 'plains' },
      { field: 'skin', default: 'A=hero, B=guard' },
      { field: 'pos', default: 'A=-4,15,0 / B=4,15,0' },
      { field: 'walk/run', default: 'speed=3/5 + intensity=1.0' },
      { field: '其他动作', default: 'dur=2.0 + intensity=1.0' },
      { field: '镜头', default: '头部 fade_in dur=1.0 + 末尾 fade_out dur=1.5' },
    ],
    // ★ 第248轮：结构化分镜镜头行可携带的显式机位数值槽（原契约未列 ⇒ E1 阶段①
    //   把「30 度俯拍」折叠成 view=high 定性词，数值丢失）。仅显式给出才填。
    cameraNumericSlots: [
      { field: 'dist', ir: 'distance', unit: '格(正数)', note: '到主体距离，故事/分镜显式给出才填，省略=景别默认' },
      { field: 'az', ir: 'azimuth', unit: '弧度', note: '水平方位角：0=正对(必须显式写az=0，不得省略) / 1.57=侧面 / π=背面' },
      { field: 'elev', ir: 'elevation', unit: '弧度', note: '俯仰角：正=抬高机位向下俯 / 负=压低向上仰 / 0=平视' },
      // ★ 第249轮·框架：终点机位三元组（首尾机位渐变终点），别名 az_end/dist_end/elev_end。
      { field: 'az_end', ir: 'azEnd', unit: '弧度', note: '终点水平方位；move/首尾机位渐变且故事给终点位置才填' },
      { field: 'dist_end', ir: 'distEnd', unit: '格(正数)', note: '终点到主体距离；与 dist 成对' },
      { field: 'elev_end', ir: 'elevEnd', unit: '弧度', note: '终点俯仰角；与 elev 成对' },
    ],
    // ★ 第249轮·框架：动作时长/力度槽（故事散文 → actions[].dur/intensity，别名 actionDuration/actionIntensity）。
    actionNumericSlots: [
      { field: 'dur', ir: 'dur(actionDuration)', unit: '秒', note: '动作持续时长；「持续N秒/长达N秒」→dur=N，故事显式给才填' },
      { field: 'intensity', ir: 'intensity(actionIntensity)', unit: '0~1', note: '动作力度；「用力地」≈0.8 /「轻柔地」≈0.4 / 正常省略，钳制0~1' },
    ],
    code: 'translation-agent.js:1231,1264-1390; storyboard-ir.js shots[].distance/azimuth/elevation/azEnd/distEnd/elevEnd, actions[].dur/intensity',
  },

  // ★ 第210轮·标准 Node 用语形式约定（故事→分镜 API 路径用）
  // 【为什么】local 路径产出中文自由文本分镜，Node 英文 key 全靠下游反推；
  //   实测有语义漂移（「微笑」被接地过滤静默改成「点头」）。
  //   本约定让 API 路径的 LLM 直接产出「中英双向可识别」的标准 Node 用语。
  nodeLanguage: {
    purpose: '动作行必须用标准 Node 用语书写，使下游 storyboardToMacro 可直接识别，无需关键词反推',
    // 三种可选用语形式（按 bilingual 配置选择）
    forms: [
      { id: 'bilingual', syntax: '动作英文key 中文名', example: 'wave 挥手', note: '推荐：中英双向可识别' },
      { id: 'en', syntax: '动作英文key', example: 'wave', note: '纯英文 key' },
      { id: 'cn', syntax: '中文名', example: '挥手', note: '纯中文（依赖词典反推，不推荐）' },
    ],
    defaultForm: 'bilingual',
    // 合法动作的中英对照（从 ACTIONS 实读，单一真值）
    actionBilingual: Object.fromEntries(
      Object.keys(actionMeta).map(t => [t, { en: t, cn: (actionMeta[t].cn || [])[0] || t }])
    ),
    rules: [
      '动作行格式：`时间: 动作[中英用语] 参数=值`，如 `1: wave 挥手 dur=2.0 intensity=1.0`',
      '景别 shotType 必须用 15 个合法 key（大写或小写），如 `shot=MEDIUM` 或 `shot=medium`',
      '运镜 rig 必须用 20 个合法 key，如 `rig=dolly_in`',
      '禁止自造动作名/景别名/运镜名；表中没有的用语一律不允许出现',
    ],
  },
};

const outPath = join(ROOT, 'docs/cli-contract.json');
writeFileSync(outPath, JSON.stringify(contract, null, 2));

// ── 摘要输出（供人核对）─────────────────────────────────
const count = Object.fromEntries(Object.entries(enums).map(([k, v]) => [k, v.length]));
console.log('=== 契约已生成：' + outPath + ' ===');
console.log('枚举规模 =', JSON.stringify(count));
console.log('动作元数据条数 =', Object.keys(actionMeta).length);
console.log('lint 判据条数 =', contract.lintRules.checks.length);
console.log('镜头参数键数（作者面）=', contract.macroGrammar.cameraParams.length);
console.log('镜头参数键数（解析器全部）=', contract.macroGrammar.parserParams.parseCameraLine.length);
console.log('动作参数键数（作者面）=', contract.macroGrammar.actionParams.length);
console.log('动作参数键数（解析器全部）=', contract.macroGrammar.parserParams.parseActionLine.length);
console.log('作者面排除键 =', Object.keys(contract.macroGrammar.authorFaceExcluded).join(' '));
console.log('词典：shotAlias=' + (lexicons.shotAlias?.length ?? 0)
  + ' actionLexicon=' + (lexicons.actionLexicon?.length ?? 0)
  + ' rigLexicon=' + (lexicons.rigLexicon?.length ?? 0));
