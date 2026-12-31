/**
 * F04-guard-test.cjs — 任务04「CLI 写入口字段护栏」纯函数级测试
 *
 *跑法（cd到项目根）：
 *   process.execPath 判据/F04-guard-test.cjs
 *
 * 覆盖：表 A 五字段拒写 / 表 B type 警告不拒 / 表 C 白名单外拒写 /
 *       近似提示（distanc→distance）/ 原型污染键拒写 / delete 分支 /
 *       白名单完整性（与三处权威来源交叉核对）
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const ASSET_V = JSON.parse(fs.readFileSync(path.join(ROOT, 'asset-version.json'), 'utf8')).v;

// cam-param-guard.js 是 ESM，用动态 import 载入（必须带版本戳，避免与页面/其他判据按 URL 分裂成两个实例）
const GUARD_PATH = 'file:///' + path.join(ROOT, 'js/cam-param-guard.js').replace(/\\/g, '/') + '?v=' + ASSET_V;

let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, extra) {
  if (cond) { pass++; }
  else { fail++; failures.push(label + (extra ? '  →  ' + extra : '')); }
}

(async () => {
  const G = await import(GUARD_PATH);
  const { checkCamParamKey, CAM_NODE_FIELD_WHITELIST, CAM_NODE_FIELD_UNION, levenshtein, suggestNearestKey,
    REJECTED_KEYS, PROTO_KEYS } = G;

  // ============ 0. levenshtein 基本正确性 ============
  ok(levenshtein('distanc', 'distance') === 1, 'levenshtein(distanc,distance)==1');
  ok(levenshtein('abc', 'abc') === 0, 'levenshtein 相同串==0');
  ok(levenshtein('', 'abc') === 3, 'levenshtein 空串==长度');
  ok(levenshtein('kitten', 'sitting') === 3, 'levenshtein 经典例==3');

  // ============ 1. 表 A：拒绝表全集必须被拒 ============
  // ★ 第7轮：原为 10 键字面量副本（与 cam-param-guard.js 的 REJECTED_KEYS 重复，
  //   且第274轮审计发现 P242B5 另有一份缩成 5 键的第三份）。现从 REJECTED_KEYS 派生，
  //   新增拒绝键时本测试自动覆盖，不必改两处。
  const TABLE_A = Object.keys(REJECTED_KEYS);
  ok(TABLE_A.length >= 10, `表A 派生自 REJECTED_KEYS（${TABLE_A.length} 键，≥10）`);
  for (const k of TABLE_A) {
    const v = checkCamParamKey(k);
    ok(v.ok === false, `表A 拒写 ${k}`);
    ok(v.code === 'rejected', `表A ${k} code=rejected`, 'got ' + v.code);
    ok(typeof v.reason === 'string' && v.reason.length > 10, `表A ${k} 有可读理由`);
  }

  // ============ 2. 表 B：type 允许但带警告 ============
  {
    const v = checkCamParamKey('type');
    ok(v.ok === true, '表B type 不拒绝');
    ok(v.warning && v.warning.includes('setNodePosition') && v.warning.includes('setNodePath'),
      '表B type 警告点明两个守门', v.warning);
  }

  // ============ 3. 表 C：白名单外必须被拒 ============
  for (const k of ['distanc', 'xxx', '', 'notAField', 'Distance2']) {
    const v = checkCamParamKey(k);
    ok(v.ok === false, `表C 拒写 ${JSON.stringify(k)}`);
  }
  // 非字符串key 也必须被拒
  for (const k of [null, undefined, 123, {}, []]) {
    const v = checkCamParamKey(k);
    ok(v.ok === false && v.code === 'badkey', `表C 拒写非字符串 key ${JSON.stringify(k)}`);
  }

  // ============ 4. ★近似提示：distanc ⇒ 提示 distance ============
  {
    const v = checkCamParamKey('distanc');
    ok(v.ok === false, '近似: distanc 被拒');
    ok(v.suggestion === 'distance', '近似: suggestion==="distance"', 'got ' + v.suggestion);
    ok(v.reason.includes('distance'), '近似: reason 里含 distance', v.reason);
  }
  // 其它典型拼错
  ok(suggestNearestKey('azimut') === 'azimuth', '近似: azimut→azimuth', String(suggestNearestKey('azimut')));
  ok(suggestNearestKey('elvation') === 'elevation', '近似: elvation→elevation', String(suggestNearestKey('elvation')));
  ok(suggestNearestKey('anchr') === 'anchor', '近似: anchr→anchor', String(suggestNearestKey('anchr')));
  ok(suggestNearestKey('shottyp') === 'shotType', '近似: shottyp→shotType(大小写不敏感)', String(suggestNearestKey('shottyp')));
  // 距离 >1 不给提示（避免误导）
  ok(suggestNearestKey('zzzzzz') === null, '近似: 距离>1 不提示', String(suggestNearestKey('zzzzzz')));

  // ============ 5. ★原型污染键必须被拒 ============
  for (const k of PROTO_KEYS) {
    const v = checkCamParamKey(k);
    ok(v.ok === false, `原型污染键 ${k} 被拒`);
    ok(v.code === 'proto', `原型污染键 ${k} code=proto`, 'got ' + v.code);
  }
  // 真正验证：即便绕过门禁直接赋值，原型污染的危害面（说明门禁必要性）
  {
    const act = { id: 'n1', distance: 5 };
    const before = Object.getPrototypeOf(act);
    // eslint-disable-next-line no-proto
    act.__proto__ = { polluted: true };
    ok(Object.getPrototypeOf(act) !== before, '（实证）裸赋值 __proto__ 确实会改原型 ⇒ 门禁必要');
    delete act.polluted;
  }

  // ============ 6. 合法字段必须放行（任务书要求至少 5 个）============
  //   （T1 同步：label/animState/oneshot/characterId/transitionEasing 已移入表A 拒绝，从本表移除）
  const MUST_PASS = ['shotType', 'distance', 'rig', 'anchor', 'view',
    'azimuth', 'elevation', 'azimuthEnd', 'distanceEnd', 'elevationEnd',
    'launchAz', 'launchAzEnd', 'lens', 'support', 'relation', 'over',
    'subject', 'rigParams', 'intensity', 'joints', 'blend', 'transition',
    'facing', 'startFacing', 'endFacing', 'variant', 'path', 'position',
    'target', 'handProps', 'duration', 'time'];
  for (const k of MUST_PASS) {
    const v = checkCamParamKey(k);
    ok(v.ok === true, `合法字段放行 ${k}`, v.reason);
  }
  ok(MUST_PASS.length >= 5, '合法字段样本 >= 5个', 'got ' + MUST_PASS.length);

  // ============ 7. ★白名单完整性：与三处权威来源交叉核对 ============
  const fs = require('fs');
  const src = fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');

  /**
   * 按大括号配对从源码里抽出某个函数的**真身函数体**。
   * 不能用 indexOf(两次) 切Slice —— 注释里的函数名会命中，切出跨函数的区间，
   * 把别的函数体的 node.* 也算进来（第一版就因此误报「漏 category」）。
   */
  function extractFn(srcText, headerRe) {
    const m = srcText.search(headerRe);
    if (m < 0) throw new Error('函数未找到: ' + headerRe);
    let i = srcText.indexOf('{', m);
    if (i < 0) throw new Error('未找到函数体起始 brace: ' + headerRe);
    let depth = 0;
    for (let j = i; j < srcText.length; j++) {
      const c = srcText[j];
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) return srcText.slice(m, j + 1); }
    }
    throw new Error('大括号不配对: ' + headerRe);
  }

  // 7.1 _snapshotCamFields 实际产出的键（snap.X =）
  const snapFn = extractFn(src, /^\s*_snapshotCamFields\(node\)\s*\{/m);
  const snapKeys = [...new Set([...snapFn.matchAll(/snap\.(\w+)\s*=/g)].map(m => m[1]))];
  ok(snapKeys.length > 0, '交叉核对: 从 _snapshotCamFields 抓到 snap.* 键', 'n=' + snapKeys.length);
  const missingSnap = snapKeys.filter(k => !CAM_NODE_FIELD_WHITELIST.includes(k));
  ok(missingSnap.length === 0, '★_snapshotCamFields 的键全部在白名单内',
    '漏: ' + missingSnap.join(','));

  // 7.2 addCameraNode 落盘字段 node.X = camDef.X
  const acnFn = extractFn(src, /^\s*addCameraNode\(camDef\s*,/m);
  const acnKeys = [...new Set([...acnFn.matchAll(/node\.(\w+)\s*=/g)].map(m => m[1]))];
  // ★ 第246轮·B2：copyOf 是**有意的白名单外 schema 字段**（N-04 裁决）——
  //   副本来源 = 归属引用（D-02）：addCameraNode 建副本时由 camDef 写入，
  //   但用户/CLI 不可经 setCameraParam 改写（换来源必须 removeCopy + createCopy）。
  //   这是本测试 7.2 原有策略「schema 字段 ⊆ 白名单」的第一个显式例外，
  //   处理方式 = 显式登记理由 + 双向留证（不是悄悄放行）：
  //     留证 A：copyOf 确实被 addCameraNode 写出 ⇒ 排除项不是随手写的
  //     留证 B：checkCamParamKey('copyOf') 必须拒写 ⇒ N-04 持续有效；
  //             将来若有人把 copyOf 加进白名单，这条断言立刻变红（防回退）
  const ACN_INTENTIONAL = new Set(['copyOf']);
  const missingAcn = acnKeys.filter(k => !ACN_INTENTIONAL.has(k) && !CAM_NODE_FIELD_WHITELIST.includes(k));
  ok(missingAcn.length === 0, '★addCameraNode 的 node.* 字段全部在白名单内（或 ACN_INTENTIONAL 有意排除）',
    '漏: ' + missingAcn.join(','));
  ok(acnKeys.includes('copyOf'), '留证A: copyOf 确实被 addCameraNode 写出（故上方排除有据）');
  {
    const vCopy = checkCamParamKey('copyOf');
    ok(vCopy.ok === false, '留证B: copyOf 经 setCameraParam 拒写（N-04：换来源只能删旧建新）', 'got ' + vCopy.code);
  }

  // 7.3 _applyCamFieldsToNode 落盘字段
  const applyFn = extractFn(src, /^\s*_applyCamFieldsToNode\(node\s*,/m);
  const applyKeys = [...new Set([...applyFn.matchAll(/node\.(\w+)\s*=/g)].map(m => m[1]))];
  const missingApply = applyKeys.filter(k => !CAM_NODE_FIELD_WHITELIST.includes(k));
  ok(missingApply.length === 0, '★_applyCamFieldsToNode 的 node.* 字段全部在白名单内',
    '漏: ' + missingApply.join(','));

  // 7.4 addNode 动作节点本体字段（node 字面量 +后续赋值）
  const addNodeFn = extractFn(src, /^\s*addNode\(trackId\s*,/m);
  const addNodeKeys = [...new Set([...addNodeFn.matchAll(/\bnode\.(\w+)\s*=/g)].map(m => m[1]))];
  const missingAddNode = addNodeKeys.filter(k => !CAM_NODE_FIELD_WHITELIST.includes(k));
  ok(missingAddNode.length === 0, '★addNode 的 node.* 字段全部在白名单内',
    '漏: ' + missingAddNode.join(','));

  // 7.5 macroToLanguage 能写出的相机/动作键
  const msrc = fs.readFileSync(path.join(ROOT, 'js/macro-system.js'), 'utf8');
  const m2l = extractFn(msrc, /export function macroToLanguage\(/);
  const camKeys = [...new Set([...m2l.matchAll(/\bcam\.(\w+)/g)].map(m => m[1]))];
  const actKeys = [...new Set([...m2l.matchAll(/\bact\.(\w+)/g)].map(m => m[1]))];
  ok(camKeys.length > 0, '交叉核对: 从 macroToLanguage 抓到 cam.* 键', 'n=' + camKeys.length);
  ok(actKeys.length > 0, '交叉核对: 从 macroToLanguage 抓到 act.* 键', 'n=' + actKeys.length);
  // cam/act 的结构性键（time/type/duration/nodeId…）由 addNode/addCameraNode 覆盖。
  // ★speed 是**有意的排除**，不是漏项：macroToLanguage 里的 `act.speed` 属于宏层action 对象，
  //   由 buildMacro 从「折线长/duration」临时反推得出，从不落回动作节点（cut-player.js:1573
  //   只写 action.speed，注释亦明示speed 是派生物）⇒ 节点级写入必丢 ⇒ 表 A 拒绝。
  const STRUCTURAL = new Set(['time', 'type', 'duration', 'nodeId']);
  // ★trajectory 是**有意的排除**，不是漏项：第223轮裁决「编译层刻意不解析 trajectory=」
  //   （macro-system.js:372-377 注释，曾加过 `cam.trajectory` 后撤回——它对编译层是死字段）。
  //   它的解析（:464）与渲染（:717，move/orbit/follow 门控）构成宏文本往返，不经节点；
  //   唯一跨层消费者是分镜层 translation-agent 的 macroToStoryboard（bd.camera[].trajectory）。
  //   节点模型里没有它（cut-player.js / cut-player.html 全文零 .trajectory），进白名单是撒谎。
  // ★seqGroup 是**显式裁决键**（cli-doc.mjs IDENTITY_OR_DERIVED_KEYS，writable:false）：
  //   导入期成为该节点的稳定 id（oldId = act.seqGroup || act.nodeId），attachTo 按它重映射，
  //   非运行时可写字段——与 nodeId 进 REJECTED_KEYS 是同一裁决的宏层一半。
  // ★propOverrides 是**显式裁决键**（cli-doc.mjs:169-176 裁定为不可写复合对象，writable:false）：编辑器整体替换，不按动作字段单键写入。
  const INTENTIONAL_EXCLUDE = new Set(['speed', 'xxx', 'copyOf', 'trajectory', 'seqGroup', 'propOverrides']);// speed：表A，节点级无存储点；xxx：注释占位示例（macro-system.js `if (cam.xxx)`）；copyOf：第246轮 B2，schema 可写但 setCameraParam 拒改（N-04），与 7.2 的 ACN_INTENTIONAL 同一裁决；trajectory：第223轮，节点层刻意不落；seqGroup：显式裁决，导入期稳定 id；propOverrides：WP14-K，cli-doc.mjs 裁定为不可写复合对象，整体替换不单键写
  const KNOWN = k => STRUCTURAL.has(k) || INTENTIONAL_EXCLUDE.has(k);
  const camExtra = camKeys.filter(k => !KNOWN(k) && !CAM_NODE_FIELD_WHITELIST.includes(k));
  ok(camExtra.length === 0, '★macroToLanguage 的 cam.* 键全部在白名单内（或属结构/有意排除键）',
    '漏: ' + camExtra.join(','));
  const actExtra = actKeys.filter(k => !KNOWN(k) && !CAM_NODE_FIELD_WHITELIST.includes(k));
  ok(actExtra.length === 0, '★macroToLanguage 的 act.* 键全部在白名单内（或属结构/有意排除键）',
    '漏: ' + actExtra.join(','));
  //反向留证：speed 确实出现在 macroToLanguage（说明上面不是随手放行）
  ok(actKeys.includes('speed'), '反向留证: speed 确实被 macroToLanguage 写出（故表A 拒绝有理）');

  // ============ 8. delete 分支（用桩对象模拟 setCameraParam 的读写逻辑）============
  {
    // 复刻 setCameraParam 的护栏 + delete 语义（不依赖浏览器环境）
    function fakeSet(act, key, value) {
      const v = checkCamParamKey(key);
      if (!v.ok) return null;
      if (value === null || value === '' || value === undefined) delete act[key];
      else act[key] = value;
      return act;
    }
    const act = { id: 'n1', type: 'walk', distance: 5, shotType: 'medium' };

    // 8.1 清空合法字段 → 字段消失，返回 act
    let r = fakeSet(act, 'distance', null);
    ok(r === act && act.distance === undefined, 'delete 分支: 清空合法字段 distance 生效');
    ok(act.id === 'n1', 'delete 分支: 清空 distance 不影响 id');
    ok(act.type === 'walk', 'delete 分支: 清空 distance 不影响 type');

    // 8.2 用 '' 清空（与 null 同义）
    act.shotType = 'medium';
    r = fakeSet(act, 'shotType', '');
    ok(r === act && act.shotType === undefined, 'delete 分支: 空串同样触发清除');

    // 8.3 ★delete 一个表 A 字段 ⇒ 必须被拒，字段保留
    const act2 = { id: 'n2', type: 'walk', triggers: [{ to: 'n3' }], category: 'movement', speed: 2 };
    for (const k of ['id', 'triggers', 'category', 'speed']) {
      const rr = fakeSet(act2, k, null);
      ok(rr === null, `delete 分支: 拒删表A字段 ${k}`);
    }
    ok(act2.id === 'n2', 'delete 分支: id 未被删掉');
    ok(Array.isArray(act2.triggers) && act2.triggers.length === 1, 'delete 分支: triggers 未被删掉');
    ok(act2.category === 'movement', 'delete 分支: category 未被删掉');
    ok(act2.speed === 2, 'delete 分支: speed 未被删掉');

    // 8.4 ★delete 白名单外的 key ⇒ 被拒
    ok(fakeSet(act2, 'distanc', null) === null, 'delete 分支: 拒删白名单外 key distanc');
    ok(fakeSet(act2, 'xxx', null) === null, 'delete 分支: 拒删白名单外 key xxx');
    ok(fakeSet(act2, '', null) === null, 'delete 分支: 拒删空串 key');
    for (const k of PROTO_KEYS) {
      ok(fakeSet(act2, k, null) === null, `delete 分支: 拒删原型污染键 ${k}`);
    }
    ok(Object.getPrototypeOf(act2) === Object.prototype, 'delete 分支: 原型未被污染');

    // 8.5 写入合法字段
    const act3 = { id: 'n4', type: 'wave' };
    ok(fakeSet(act3, 'anchor', 'head') === act3 && act3.anchor === 'head', '写入合法字段 anchor 成功');
    ok(fakeSet(act3, 'type', 'walk') === act3 && act3.type === 'walk', '写入 type 成功（仅警告）');
  }

  // ============ 9. 白名单基本健全性 ============
  ok(CAM_NODE_FIELD_WHITELIST.length > 0, '白名单非空');
  ok(CAM_NODE_FIELD_WHITELIST.length === new Set(CAM_NODE_FIELD_WHITELIST).size, '白名单无重复键');
  ok(!CAM_NODE_FIELD_WHITELIST.includes('id'), '白名单不含 id');
  ok(!CAM_NODE_FIELD_WHITELIST.includes('triggers'), '白名单不含 triggers');
  ok(!CAM_NODE_FIELD_WHITELIST.includes('category'), '白名单不含 category');
  ok(!CAM_NODE_FIELD_WHITELIST.includes('speed'), '白名单不含 speed');
  ok(Object.isFrozen(CAM_NODE_FIELD_WHITELIST), '白名单已冻结（外部改不了）');
  // 并集 = 白名单 + 表A 10 键（T1 同步：原 5 键扩到 10 键）
  ok(CAM_NODE_FIELD_UNION.length === CAM_NODE_FIELD_WHITELIST.length + 10,
    '并集 = 白名单 + 表A 10 键',
    `union=${CAM_NODE_FIELD_UNION.length} wl=${CAM_NODE_FIELD_WHITELIST.length}`);

  // ============ 汇总 ============
  console.log(JSON.stringify({
    pass, fail,
    whitelistSize: CAM_NODE_FIELD_WHITELIST.length,
    unionSize: CAM_NODE_FIELD_UNION.length,
    snapshotKeys: snapKeys.length,
    addCameraNodeKeys: acnKeys.length,
    applyCamFieldsKeys: applyKeys.length,
    macroCamKeys: camKeys.length,
    macroActKeys: actKeys.length,
    failures,
  }, null, 2));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('EXCEPTION', e); process.exit(2); });