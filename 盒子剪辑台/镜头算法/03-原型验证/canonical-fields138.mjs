/**
 * canonical-fields138.mjs — 镜头参数三层字段名「单一事实源」
 *
 * 【用途】
 * 过场动画引擎的镜头参数在三层之间流转，每层用不同字段名：
 *   宏文本层  parseCameraLine  / macroToLanguage   （js/macro-system.js）
 *   数据层    cam 对象快照 / addCameraNode          （js/cut-player.js）
 *   执行层    执行事件 viewAngle 等                 （js/cinematic-grammar.js）
 * 这些改名规则原先硬编码在 macro-system.js 的 parseCameraLine（宏文本→数据）与
 * macroToLanguage（数据→宏文本）里，没有单一事实源。CLI 转换层要接入就必须知道
 * 全部规则。本模块把这些规则抽成**纯数据 + 纯函数**，供 CLI 引用。
 *
 * 【硬性约束】
 * 1. 本文件不 import 任何现有模块 —— 它是纯数据 + 纯函数，零依赖、零 npm 包。
 * 2. 本文件**不修改任何现有文件**，只新增自己一个。只读地对照 macro-system.js /
 *    cut-player.js / cinematic-grammar.js 的既有实现。
 * 3. 静默丢字段是本项目最严重的历史教训，因此：
 *    认得的键一律归一；**认不认识的键原样保留并在结果里标记**，绝不丢弃。
 *    无宏文本通道的字段（rigParams）必须显式报告无法表达，不许假装它有。
 *
 * 【两个必须避开的语义陷阱 —— 本项目已犯过的错】
 *   陷阱 1：view ≠ elevation
 *     view 是三值字符串枚举（'low' 仰视 / 'high' 俯视 / 'level' 平视），
 *     elevation 是连续弧度数字。两者数学上最终都影响机位高度（见
 *     cinematic-grammar.js resolveShotPose 704-708），极易被误认为同一维度，
 *     但它们是**独立维度**，在本映射表里是两个独立 canonical 条目，绝不可合并。
 *   陷阱 2：startAngle ≠ azimuth
 *     startAngle（宏文本键 angle=）是 orbit 环绕运镜的**起始角度**，由
 *     Math.atan2(offset[2], offset[0]) 算出（macro-system.js 1305），属"轨迹"维度；
 *     azimuth 是"取景方位角"。语义完全不同，**不得归入 azimuth 的别名集合**，
 *     本模块把它单列在 NON_CANONICAL_MACRO_FIELDS 并注明与 azimuth 无关。
 *
 * 【核实来源】（本次编写时逐条对照，非推测）
 *   az= →azimuth        macro-system.js 181 / 224 / 440
 *   shot=→shotType      macro-system.js 178 / 221 / 437
 *   elev=→elevation     macro-system.js 183 / 226 / 442（弧度：py = … + sin(elev)*d，grammar 481）
 *   view=→view          macro-system.js 189 / 231 / 447（三值枚举，grammar 693-698）
 *   viewAngle 是执行层别名 macro-system.js 1333 / 1367 `viewAngle: cam.view || null`
 *   dist=→distance      macro-system.js 182 / 225 / 441
 *   rigParams 仅数据层  cut-player.js 1176 / 1231 / 1473；macroToLanguage 无对应写出分支
 *   face=/face_start=/face_end= → facing/startFacing/endFacing  macro-system.js 280-283 / 295-298 / 517-522
 *   launchAz 是输入态中间量，非 azimuth 别名
 *                      cinematic-grammar.js 539 resolveLaunchAzimuth(facing, launchAz)，cut-player.js 1218
 *   angle=→startAngle   macro-system.js 173 / 217 / 473；来源 atan2(offset.z, offset.x) 见 1305
 *
 * 【运行】
 *   node 镜头算法/03-原型验证/canonical-fields138.mjs   → 打印自检真实结果
 *   import { toCanonical, fromCanonical, roundTripCheck } from './canonical-fields138.mjs?v=202612292140'
 */

/* ============================================================
 * 一、7 个 canonical 标准的元数据
 * ==========================================================*/

/**
 * CANONICAL_FIELDS —— 镜头参数 7 个标准名的唯一元数据来源。
 * kind:   number | string | enum | object
 * unit:   弧度 / 格 / 无
 * macroKey: 对应宏文本键；null 表示**无宏文本通道**（不要假装它有）
 */
export const CANONICAL_FIELDS = [
  {
    canonical: 'azimuth',
    kind: 'number',
    unit: '弧度',
    macroKey: 'az=',
    desc: '取景方位角。宏文本 az= / 数据层 azimuth。绝对角。注意：launchAz 不是它的别名（见 INPUT_STATE_FIELDS）',
  },
  {
    canonical: 'shotType',
    kind: 'string',
    unit: '无',
    macroKey: 'shot=',
    desc: '景别。宏文本 shot= / 数据层 shotType',
  },
  {
    canonical: 'elevation',
    kind: 'number',
    unit: '弧度',
    macroKey: 'elev=',
    desc: '俯仰，弧度，正值抬高机位（py = … + sin(elev)*dist）。⚠️ 与 view 是独立维度，绝不可合并',
  },
  {
    canonical: 'view',
    kind: 'enum',
    unit: '无',
    macroKey: 'view=',
    desc: "视角语义三值枚举：'low'=仰视 / 'high'=俯视 / 'level'=平视。执行层别名为 viewAngle。⚠️ 与 elevation 是独立维度，绝不可合并",
    enum: ['low', 'high', 'level'],
  },
  {
    canonical: 'distance',
    kind: 'number',
    unit: '格',
    macroKey: 'dist=',
    desc: '距离。宏文本 dist= / 数据层 distance',
  },
  {
    canonical: 'rigParams',
    kind: 'object',
    unit: '无',
    macroKey: null, // 已知缺口：有数据层无宏文本通道
    desc: '运镜幅度参数对象。数据层有（cut-player.js 透传），宏文本无写出分支 → 走宏文本会静默丢幅度，故本模块显式报告无法表达',
  },
  {
    canonical: 'facing',
    kind: 'number',
    unit: '弧度',
    macroKey: 'face=',
    desc: '人物朝向。非移动动作用单值 facing(face=)；移动动作用首尾双值 startFacing(face_start=)+endFacing(face_end=)，见 FACING_DUAL_MACRO_KEYS',
  },
];

/**
 * FACING_DUAL_MACRO_KEYS —— facing 的移动动作双值变体。
 * 单列而非塞进 facing 的 aliases：单值 facing 与首尾双值是两种不同的数据形态，
 * 合并会让移动动作的端点朝向退化成单值。
 */
export const FACING_DUAL_MACRO_KEYS = {
  startFacing: 'face_start=',
  endFacing: 'face_end=',
};

/**
 * INPUT_STATE_FIELDS —— 输入态中间量：**不是**任何 canonical 字段的别名。
 * launchAz 是"相对人物朝向的发射角"，需 resolveLaunchAzimuth(facing, launchAz)
 * （cinematic-grammar.js 539，三角关系 azimuth = −launchAz − facing）才成为 azimuth。
 * 两者不是同一个字段；本模块只保留 launchAz，不代做换算（换算需 facing，超出本模块职责）。
 */
export const INPUT_STATE_FIELDS = {
  launchAz: {
    desc: '相对人物朝向的发射相对角（弧度）。输入态中间量，尚未换算成 azimuth',
    resolvedBy: 'resolveLaunchAzimuth(facing, launchAz)',
  },
  launchAzEnd: {
    desc: '移动动作终点发射相对角。同上，输入态中间量',
    resolvedBy: 'resolveLaunchAzimuth(facingEnd, launchAzEnd)',
  },
};

/**
 * NON_CANONICAL_MACRO_FIELDS —— 宏文本层存在、但**不属于** 7 个 canonical 镜头条目的字段。
 * 单列是为了把"轨迹维度"和"取景维度"物理隔开，防止后人把 startAngle 当成 azimuth 的别名。
 */
export const NON_CANONICAL_MACRO_FIELDS = [
  {
    field: 'startAngle',
    macroKey: 'angle=',
    kind: 'number',
    unit: '弧度',
    desc: 'orbit 环绕运镜的起始角度，属"轨迹"维度，由 Math.atan2(offset.z, offset.x) 算出（macro-system.js 1305）',
    unrelatedTo: 'azimuth', // ⚠️ 与 azimuth 无关，禁止归入其别名集合
  },
];

/* ============================================================
 * 二、正向 / 反向映射表
 * ==========================================================*/

/**
 * MACRO_KEY_TO_CANONICAL —— 正向映射：任意层的输入键 → canonical 名。
 * 键覆盖三类来源：宏文本键（az/shot/elev/view/dist/face/face_start/face_end）、
 * 数据层名（azimuth/shotType/…）、执行层别名（viewAngle）。
 * ⚠️ 这里刻意**不含** angle / startAngle（见 NON_CANONICAL_MACRO_FIELDS），
 *    也刻意**不含** launchAz（见 INPUT_STATE_FIELDS）。
 */
export const MACRO_KEY_TO_CANONICAL = Object.freeze({
  // azimuth：只认 az 与自身的 canonical 名
  az: 'azimuth',
  azimuth: 'azimuth',
  // shotType
  shot: 'shotType',
  shotType: 'shotType',
  // elevation（独立于 view）
  elev: 'elevation',
  elevation: 'elevation',
  // view（三值枚举，执行层别名 viewAngle）
  view: 'view',
  viewAngle: 'view',
  // distance
  dist: 'distance',
  distance: 'distance',
  // rigParams（无宏文本键，只有数据层名）
  rigParams: 'rigParams',
  // facing 单值
  face: 'facing',
  facing: 'facing',
  // facing 移动动作双值
  face_start: 'startFacing',
  startFacing: 'startFacing',
  face_end: 'endFacing',
  endFacing: 'endFacing',
});

/**
 * CANONICAL_TO_MACRO_KEY —— 反向映射：canonical 名 → 宏文本键。
 * rigParams 的值为 **null**，这就是"无宏文本键"这一事实的机器可读表达。
 * fromCanonical 遇到 null 会走 warnings 报告，绝不静默丢。
 */
export const CANONICAL_TO_MACRO_KEY = Object.freeze(
  CANONICAL_FIELDS.reduce((acc, f) => {
    acc[f.canonical] = f.macroKey; // rigParams → null
    return acc;
  }, {})
);

/** AZIMUTH_ALIASES —— azimuth 的别名集合，单独暴露以便断言 startAngle 不在其中 */
export const AZIMUTH_ALIASES = Object.freeze(['az', 'azimuth']);

/** VIEW_ENUM —— view 的合法三值 */
export const VIEW_ENUM = Object.freeze(['low', 'high', 'level']);

/* ============================================================
 * 三、端到端转换
 * ==========================================================*/

/** 浅比较：用于往返校验判断值是否改变（对象走 JSON 比较，够用且无依赖） */
function sameValue(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Object.is(a, b);
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
}

/**
 * toCanonical —— 把任意层的镜头对象规范化成只含 canonical 键的结果。
 *
 * @param {object} camObject 镜头数据对象（键可能是宏文本名 / 数据层名 / 执行层别名）
 * @returns {{fields:object, passthrough:object, notes:Array}}
 *   fields      —— 只含 canonical 键（含 facing 双值 startFacing/endFacing）
 *   passthrough —— 认不出的键，**原样保留**（静默丢字段是本项目最严重的历史教训）
 *   notes       —— 标注信息，如 launchAz「输入态中间量，尚未换算」
 *
 * 规则：
 *   - 认得的所有别名都归一（含 viewAngle → view）
 *   - 不认识的键原样保留并在 passthrough 里列出
 *   - launchAz / launchAzEnd 保留在 passthrough 并标注，绝不代做 facing 换算
 *   - view 的值做三值枚举校验；越界值保留但标注（不丢、也不擅自改写）
 */
export function toCanonical(camObject) {
  const fields = {};
  const passthrough = {};
  const notes = [];

  if (!camObject || typeof camObject !== 'object') {
    return { fields, passthrough, notes };
  }

  for (const [rawKey, value] of Object.entries(camObject)) {
    // 1) 输入态中间量：保留 + 标注，不代做换算（需要 facing，超出本模块职责）
    if (Object.prototype.hasOwnProperty.call(INPUT_STATE_FIELDS, rawKey)) {
      passthrough[rawKey] = value;
      notes.push({
        key: rawKey,
        code: 'INPUT_STATE_UNRESOLVED',
        message: `${rawKey} 是输入态中间量，尚未换算（需 ${INPUT_STATE_FIELDS[rawKey].resolvedBy}）；本模块不做换算`,
      });
      continue;
    }

    // 2) 非 canonical 的宏文本字段（轨迹维度等）：原样保留 + 标注归属
    // 注：macroKey 带尾随的 '='（如 'angle='），比较时要剥掉，否则 'angle=' ≠ 'angle' 匹配不上，
    // 轨迹字段会被错标成普通未知键，语义标注就丢了。
    const nonCanon = NON_CANONICAL_MACRO_FIELDS.find(
      (n) => n.field === rawKey || n.macroKey.replace(/=$/, '') === rawKey
    );
    if (nonCanon && !MACRO_KEY_TO_CANONICAL[rawKey]) {
      passthrough[rawKey] = value;
      notes.push({
        key: rawKey,
        code: 'NON_CANONICAL',
        message: `${nonCanon.field}（宏文本键 ${nonCanon.macroKey}）是"${nonCanon.desc}"，与 ${nonCanon.unrelatedTo} 无关，不参与 canonical 归一`,
      });
      continue;
    }

    // 3) 正向映射：归一到 canonical
    const canonical = MACRO_KEY_TO_CANONICAL[rawKey];
    if (canonical) {
      fields[canonical] = value;
      // view 三值枚举校验：越界不丢、不改写，只标注
      if (canonical === 'view' && !VIEW_ENUM.includes(value)) {
        notes.push({
          key: rawKey,
          code: 'VIEW_ENUM_OUT_OF_RANGE',
          message: `view=${value} 不在三值枚举 [${VIEW_ENUM.join(',')}] 内，原值保留未改写`,
        });
      }
      continue;
    }

    // 4) 认不出的键：原样保留 + 标记（绝不静默丢弃）
    passthrough[rawKey] = value;
    notes.push({
      key: rawKey,
      code: 'UNKNOWN_KEY',
      message: `未知键 "${rawKey}"，已原样保留在 passthrough，未丢弃`,
    });
  }

  return { fields, passthrough, notes };
}

/**
 * fromCanonical —— canonical 对象 → 宏文本键形式。
 *
 * @param {object} canonicalObject 只含 canonical 键的对象
 * @returns {{fields:object, warnings:Array}}
 *   fields   —— 宏文本键形式（az=/shot=/elev=/view=/dist=/face=…）
 *   warnings —— 无宏文本通道的字段在此**显式报告**（当前仅 rigParams）
 *
 * rigParams 走 macroKey === null 分支：进 warnings，绝不静默丢。
 */
export function fromCanonical(canonicalObject) {
  const fields = {};
  const warnings = [];

  if (!canonicalObject || typeof canonicalObject !== 'object') {
    return { fields, warnings };
  }

  // 先处理 7 个 canonical 标准名（含 rigParams → null 的显式报告）
  for (const meta of CANONICAL_FIELDS) {
    const value = canonicalObject[meta.canonical];
    if (value === undefined) continue;

    if (meta.macroKey === null) {
      // 无宏文本通道：显式报告，不静默丢
      warnings.push({
        code: 'NO_MACRO_CHANNEL',
        key: meta.canonical,
        message: `${meta.canonical} 无宏文本键（macroKey=null），走宏文本无法表达，将丢失：${JSON.stringify(value)}`,
      });
      continue;
    }
    fields[meta.macroKey.replace(/=$/, '')] = value;
  }

  // facing 移动动作双值
  for (const [canonical, macroKey] of Object.entries(FACING_DUAL_MACRO_KEYS)) {
    const value = canonicalObject[canonical];
    if (value === undefined) continue;
    fields[macroKey.replace(/=$/, '')] = value;
  }

  // 其余键（非 canonical）原样带过去，不丢
  const known = new Set([
    ...CANONICAL_FIELDS.map((f) => f.canonical),
    ...Object.keys(FACING_DUAL_MACRO_KEYS),
  ]);
  for (const [key, value] of Object.entries(canonicalObject)) {
    if (known.has(key)) continue;
    fields[key] = value;
    warnings.push({
      code: 'NON_CANONICAL_PASSTHROUGH',
      key,
      message: `${key} 非 canonical 字段，未做宏文本改名，原样带出`,
    });
  }

  return { fields, warnings };
}

/**
 * roundTripCheck —— 往返校验：toCanonical → fromCanonical → 再 toCanonical。
 * 报告哪些字段在往返中丢失或改变。
 *
 * @param {object} camObject 任意层的镜头对象
 * @returns {{ok:boolean, preserved:string[], lost:string[], changed:string[], warnings:Array, notes:Array, trace:object}}
 *   preserved —— 值原样保住的 canonical 字段
 *   lost     —— 往返中消失的字段（应恰好是 rigParams）
 *   changed  —— 往返中值被改动的字段（正常应为空）
 */
export function roundTripCheck(camObject) {
  const pass1 = toCanonical(camObject);
  const back = fromCanonical(pass1.fields);
  const pass2 = toCanonical(back.fields);

  const preserved = [];
  const lost = [];
  const changed = [];

  for (const [key, value] of Object.entries(pass1.fields)) {
    if (!Object.prototype.hasOwnProperty.call(pass2.fields, key)) {
      lost.push(key);
      continue;
    }
    if (sameValue(value, pass2.fields[key])) preserved.push(key);
    else changed.push(key);
  }
  // 第二遍新冒出来的键（fromCanonical 带出的非 canonical 键被 toCanonical 归一）也算变化
  for (const key of Object.keys(pass2.fields)) {
    if (!Object.prototype.hasOwnProperty.call(pass1.fields, key) && !lost.includes(key)) {
      changed.push(key);
    }
  }

  return {
    ok: lost.length === 0 && changed.length === 0,
    preserved,
    lost,
    changed,
    warnings: back.warnings,
    notes: pass1.notes,
    trace: { pass1, macroFields: back.fields, pass2 },
  };
}

/* ============================================================
 * 四、可执行自检
 * ==========================================================*/

function makeRecorder() {
  const results = [];
  return {
    check(cond, name, detail = '') {
      results.push({ name, pass: !!cond, detail });
      return !!cond;
    },
    results,
    get passed() { return results.filter((r) => r.pass).length; },
    get failed() { return results.length - results.filter((r) => r.pass).length; },
  };
}

/**
 * SAMPLE_ALL_FIELDS —— 含全部 7 个 canonical 字段的往返测试样例。
 * rigParams 有意放进去：它是预期会丢的那个（无宏文本通道）。
 */
export const SAMPLE_ALL_FIELDS = Object.freeze({
  az: -1.5707963,
  shot: 'MEDIUM',
  elev: 0.3490659,
  view: 'high',
  dist: 12.5,
  rigParams: { amp: 1.4, ease: 'easeInOutCubic' },
  face: 0.5235988,
});

/**
 * runSelfAssertions —— 校验映射表自身的一致性。用 Node 直接跑本文件即调用。
 * @returns {{passed:number, failed:number, total:number, ok:boolean, results:Array}}
 */
export function runSelfAssertions() {
  const rec = makeRecorder();

  // --- 断言组 1：结构完整性 ---
  rec.check(CANONICAL_FIELDS.length === 7, 'CANONICAL_FIELDS 恰好 7 个标准名', `实际 ${CANONICAL_FIELDS.length}`);
  rec.check(
    CANONICAL_FIELDS.every((f) => f.canonical && f.kind && f.unit !== undefined && 'macroKey' in f && f.desc),
    '每个字段都含 canonical/kind/unit/macroKey/desc'
  );
  const kinds = new Set(CANONICAL_FIELDS.map((f) => f.kind));
  rec.check(
    ['number', 'string', 'enum', 'object'].every((k) => kinds.has(k)),
    'kind 覆盖 number/string/enum/object 四类',
    [...kinds].join(',')
  );
  rec.check(
    Object.keys(CANONICAL_TO_MACRO_KEY).length === 7,
    '反向映射恰好 7 项',
    `实际 ${Object.keys(CANONICAL_TO_MACRO_KEY).length}`
  );

  // --- 断言组 2：正反映射互逆 ---
  const inverses = CANONICAL_FIELDS
    .filter((f) => f.macroKey !== null)
    .map((f) => ({ canonical: f.canonical, macroKey: f.macroKey, back: MACRO_KEY_TO_CANONICAL[f.macroKey.replace(/=$/, '')] }));
  const brokenInverse = inverses.filter((i) => i.back !== i.canonical);
  rec.check(
    brokenInverse.length === 0,
    '正向→反向互逆：每个有宏文本键的 key 都能映射回来',
    brokenInverse.length ? JSON.stringify(brokenInverse) : `${inverses.length} 项全通`
  );
  rec.check(
    CANONICAL_TO_MACRO_KEY.azimuth === 'az=' && MACRO_KEY_TO_CANONICAL.az === 'azimuth',
    'azimuth ↔ az= 双向一致'
  );
  rec.check(
    CANONICAL_TO_MACRO_KEY.view === 'view=' && MACRO_KEY_TO_CANONICAL.viewAngle === 'view',
    'view ↔ view=，且执行层别名 viewAngle → view'
  );
  // facing 双值互逆
  const dualOk = Object.entries(FACING_DUAL_MACRO_KEYS).every(
    ([c, mk]) => CANONICAL_TO_MACRO_KEY[c] === undefined && MACRO_KEY_TO_CANONICAL[mk.replace(/=$/, '')] === c
  );
  rec.check(dualOk, 'facing 双值 face_start/=startFacing、face_end/=endFacing 映射正确');

  // --- 断言组 3：陷阱 1 —— view 与 elevation 必须是两个独立条目 ---
  const viewMeta = CANONICAL_FIELDS.find((f) => f.canonical === 'view');
  const elevMeta = CANONICAL_FIELDS.find((f) => f.canonical === 'elevation');
  rec.check(!!viewMeta && !!elevMeta, 'view 与 elevation 都存在于 CANONICAL_FIELDS');
  rec.check(viewMeta.kind === 'enum' && elevMeta.kind === 'number', 'view=enum、elevation=number，kind 不同');
  rec.check(
    JSON.stringify(viewMeta.enum) === JSON.stringify(['low', 'high', 'level']),
    "view 是三值枚举 low/high/level",
    JSON.stringify(viewMeta.enum)
  );
  rec.check(viewMeta.macroKey !== elevMeta.macroKey, 'view 与 elevation 宏文本键不同');
  rec.check(
    MACRO_KEY_TO_CANONICAL.view === 'view' && MACRO_KEY_TO_CANONICAL.elev === 'elevation'
      && MACRO_KEY_TO_CANONICAL.elevation === 'elevation',
    'view/elev/elevation 各自映射到独立 canonical，无交叉'
  );
  rec.check(
    !CANONICAL_FIELDS.some((f) => f.aliases && f.aliases.includes('elevation') && f.canonical === 'view'),
    'view 的别名集合里不含 elevation（防后人合并）'
  );

  // --- 断言组 4：陷阱 2 —— startAngle 不在 azimuth 别名集合里 ---
  const startAngleMeta = NON_CANONICAL_MACRO_FIELDS.find((n) => n.field === 'startAngle');
  rec.check(!!startAngleMeta, 'startAngle 单列在 NON_CANONICAL_MACRO_FIELDS');
  rec.check(startAngleMeta.unrelatedTo === 'azimuth', 'startAngle 明确标注与 azimuth 无关');
  rec.check(
    !AZIMUTH_ALIASES.includes('startAngle') && !AZIMUTH_ALIASES.includes('angle'),
    'startAngle / angle 都不在 AZIMUTH_ALIASES 内',
    `AZIMUTH_ALIASES=[${AZIMUTH_ALIASES.join(',')}]`
  );
  rec.check(MACRO_KEY_TO_CANONICAL.angle === undefined, 'angle= 未进入正向映射表');
  rec.check(CANONICAL_TO_MACRO_KEY.startAngle === undefined, 'startAngle 未混入 7 个 canonical 反向映射');

  // --- 断言组 5：rigParams 的「无宏文本键」被正确表达 ---
  rec.check(CANONICAL_TO_MACRO_KEY.rigParams === null, 'rigParams 反向映射为 null（无宏文本键）');
  rec.check(
    CANONICAL_FIELDS.find((f) => f.canonical === 'rigParams').macroKey === null,
    'rigParams 元数据 macroKey=null'
  );
  const rpBack = fromCanonical({ rigParams: { amp: 2 } });
  rec.check(rpBack.fields.rigParams === undefined, 'fromCanonical 不把 rigParams 塞进宏文本字段');
  rec.check(
    rpBack.warnings.some((w) => w.code === 'NO_MACRO_CHANNEL' && w.key === 'rigParams'),
    'fromCanonical 对 rigParams 发出 NO_MACRO_CHANNEL 警告（显式报告，未静默丢）'
  );

  // --- 断言组 6：launchAz 是输入态中间量，不代做换算 ---
  const lz = toCanonical({ az: 1.0, launchAz: 0.5, facing: 0.2 });
  rec.check(lz.fields.launchAz === undefined, 'launchAz 未被误归一成 canonical azimuth');
  rec.check(lz.passthrough.launchAz === 0.5, 'launchAz 原值保留在 passthrough');
  rec.check(
    lz.notes.some((n) => n.code === 'INPUT_STATE_UNRESOLVED' && n.key === 'launchAz'),
    'launchAz 被标注为「输入态中间量，尚未换算」'
  );
  rec.check(lz.fields.azimuth === 1.0, 'launchAz 存在时 azimuth 原值未被改写（没做换算）');

  // --- 断言组 7：未知键不丢 ---
  const unk = toCanonical({ az: 0.3, totallyUnknownKey: 42 });
  rec.check(unk.passthrough.totallyUnknownKey === 42, '未知键原样保留在 passthrough');
  rec.check(
    unk.notes.some((n) => n.code === 'UNKNOWN_KEY' && n.key === 'totallyUnknownKey'),
    '未知键在结果里被标记出来'
  );

  // --- 断言组 8：往返测试（含全部 7 个字段） ---
  const rt = roundTripCheck(SAMPLE_ALL_FIELDS);
  const expectedPreserved = ['azimuth', 'shotType', 'elevation', 'view', 'distance', 'facing'];
  rec.check(
    expectedPreserved.every((k) => rt.preserved.includes(k)),
    '往返：除 rigParams 外 6 个字段全部保住',
    `preserved=[${rt.preserved.join(',')}] lost=[${rt.lost.join(',')}]`
  );
  rec.check(rt.preserved.length === 6, '保住字段数 = 6', `实际 ${rt.preserved.length}`);
  rec.check(
    rt.lost.length === 1 && rt.lost[0] === 'rigParams',
    '往返：唯一丢失的是 rigParams',
    `lost=[${rt.lost.join(',')}]`
  );
  rec.check(rt.changed.length === 0, '往返：无字段被悄悄改值', `changed=[${rt.changed.join(',')}]`);
  rec.check(
    rt.warnings.some((w) => w.code === 'NO_MACRO_CHANNEL' && w.key === 'rigParams'),
    '往返：rigParams 被显式报告为无宏文本通道'
  );
  // 宏文本键形态核对
  const mf = rt.trace.macroFields;
  rec.check(mf.az === SAMPLE_ALL_FIELDS.az, '宏文本键形态：az 值一致');
  rec.check(mf.shot === SAMPLE_ALL_FIELDS.shot, '宏文本键形态：shot 值一致');
  rec.check(mf.elev === SAMPLE_ALL_FIELDS.elev, '宏文本键形态：elev 值一致');
  rec.check(mf.view === SAMPLE_ALL_FIELDS.view, '宏文本键形态：view 值一致');
  rec.check(mf.dist === SAMPLE_ALL_FIELDS.dist, '宏文本键形态：dist 值一致');
  rec.check(mf.face === SAMPLE_ALL_FIELDS.face, '宏文本键形态：face 值一致');

  // --- 断言组 9：移动动作双值朝向往返 ---
  const rtDual = roundTripCheck({ face_start: 0.1, face_end: 1.2, az: 0.5 });
  rec.check(
    rtDual.preserved.includes('startFacing') && rtDual.preserved.includes('endFacing')
      && rtDual.preserved.includes('azimuth'),
    '往返：移动动作首尾双朝向 startFacing/endFacing 与 azimuth 都保住',
    `preserved=[${rtDual.preserved.join(',')}]`
  );

  // --- 断言组 10：startAngle 往返不被当作 azimuth ---
  const rtAngle = roundTripCheck({ angle: 0.3, az: 0.9 });
  rec.check(rtAngle.trace.pass1.fields.startAngle === undefined, 'angle= 未被归一成 azimuth');
  rec.check(rtAngle.trace.pass1.passthrough.angle === 0.3, 'angle= 原样保留在 passthrough');
  rec.check(
    rtAngle.notes.some((n) => n.code === 'NON_CANONICAL' && n.key === 'angle'),
    'angle= 被标注为 NON_CANONICAL（轨迹维度，与 azimuth 无关）'
  );

  return {
    ok: rec.failed === 0,
    passed: rec.passed,
    failed: rec.failed,
    total: rec.results.length,
    results: rec.results,
  };
}

/* ============================================================
 * 五、直接运行时打印自检结果
 * ==========================================================*/

// 仅当本文件被 node 直接执行时才打印；被 import 时保持安静。
const isDirectRun = (() => {
  try {
    return process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).href;
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  const r = runSelfAssertions();
  console.log('=== canonical-fields138 自检 ===');
  console.log(`Node ${process.version}`);
  console.log('');
  for (const item of r.results) {
    const tag = item.pass ? 'PASS' : 'FAIL';
    const extra = item.detail ? `  (${item.detail})` : '';
    console.log(`[${tag}] ${item.name}${extra}`);
  }
  console.log('');
  console.log(`结果: ${r.passed}/${r.total} 通过, ${r.failed} 失败`);

  console.log('');
  console.log('=== 往返校验现场 ===');
  const rt = roundTripCheck(SAMPLE_ALL_FIELDS);
  console.log(`输入(宏文本键) : ${JSON.stringify(SAMPLE_ALL_FIELDS)}`);
  console.log(`canonical      : ${JSON.stringify(rt.trace.pass1.fields)}`);
  console.log(`宏文本键形态   : ${JSON.stringify(rt.trace.macroFields)}`);
  console.log(`再 canonical   : ${JSON.stringify(rt.trace.pass2.fields)}`);
  console.log(`保住 (${rt.preserved.length})     : ${rt.preserved.join(', ')}`);
  console.log(`丢失 (${rt.lost.length})     : ${rt.lost.join(', ')}`);
  console.log(`改值 (${rt.changed.length})     : ${rt.changed.join(', ') || '(无)'}`);
  console.log('警告:');
  for (const w of rt.warnings) console.log(`  - [${w.code}] ${w.message}`);

  process.exitCode = r.ok ? 0 : 1;
}