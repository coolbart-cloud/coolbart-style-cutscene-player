/**
 * P-s13-o32.mjs — 守 03-U1（K1 o=32 能力面盘点）+ 03-U2（K2 target 落 node）
 * ============================================================
 * 【第94轮改判 · 第一段词汇面升级（translation-engine 结构化透传）已落地】
 *   A 自由文本通道（03 真实链语料面：第一段产自由分镜 → storyboardToMacroText）：
 *     path/position/variant/elevation/lens/center/radius/height/startAngle 可触发。
 *   B 结构化透传通道（载体能力面：_structuredStoryboardToMacro 镜头行逐字透传）：
 *     az_end/dist_end/elev_end/to/lookAt/offset/heightBias/easing/face_start/face_end/
 *     face数字/handProps/joints/transition/blend/anchor/launchAz/side/trajectory/
 *     propOverrides 可透传。
 *     ★ 第93轮判定「03 端到端断点在第一段词汇面（第一段只产 cut/group/rig/fade，
 *       不产 move/follow/pose/converge 结构化行）」——第94轮已修复：story_to_storyboard
 *       生成步骤新增结构化透传分支（isStructuredStoryboard 命中 ⇒ 逐字透传不重写），
 *       E 组为本判据的 03 端到端锁档。
 *   C 改判证据：isMovement=宏键 moves=（解析落 node，:448-449；本地链不写，引擎序列化侧写）、
 *     rigParams=宏键在（UI 建模滑杆写）、blend2d=无宏键（引擎内部摆位，设计不产出）。
 *   D target（03-U2 验收 a）：face target=B → act.target='B'（消费点 cut-player:1354-58/
 *     :3326 face 对准）；follow target=A → cam.target（消费点 :2238/:2603 follow 相机）。
 *   E 端到端（第94轮新增）：结构化故事输入 → local story_to_macro 真链（第一段透传 +
 *     第二段规划器 + lint + nid/group后处理）→ parseMacroLanguage 落 node。
 * 每项断言两级：宏文本含键 + parseMacroLanguage 落 node 字段。
 * R32 纪律：B/E 组样本全部用宏合法语法（与 P-cam-key-coverage 同源约束），语法写错会假红。
 */
const lines = [];
let pass = 0, fail = 0;
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}

const ROOT = new URL('../', import.meta.url);
const { storyboardToMacroText } = await import(new URL('lib/cli-core.mjs', ROOT));
const { parseMacroLanguage } = await import(new URL('js/macro-system.js', ROOT));
const { story_to_macro } = await import(new URL('js/converters/local/story_to_macro.js', ROOT));
const { story_to_storyboard } = await import(new URL('js/converters/local/story_to_storyboard.js', ROOT));

// 工具：跑第二段并解析成 node（忽略 # 注释诊断行）
const run2 = (sb) => {
  const r = storyboardToMacroText(sb);
  if (r.code !== 0) return { ok: false, err: r.stderr, macro: '', p: null };
  const macro = r.stdout;
  const p = parseMacroLanguage(macro);
  return { ok: true, macro, p };
};
const findCam = (p, type) => (p.camera || []).find(c => c.type === type);
const allActs = (p) => (p.characters || []).flatMap(c => c.actions || []);

// ══════════ A 自由文本通道（03 真实链语料面）══════════
group('A 自由文本通道（真实 03 链）');

{
  const r = run2('场景：荒原\n镜头1 (0.0-5.0s)：全景 | 描述：左手前飞');
  const fly = allActs(r.p).find(a => a.type === 'fly');
  ok(r.ok && fly && Array.isArray(fly.path) === false && typeof fly.path === 'string' && fly.path.split(';').length === 2,
    'A1 path：fly 产 path 两点（node 为分号串）', JSON.stringify(fly));
  ok(fly && fly.variant === 'left', 'A2 variant：左手前飞 → variant=left 落 node', JSON.stringify(fly && fly.variant));
}
{
  const r = run2('场景：荒原\n镜头1 (0.0-3.0s)：远景·俯拍30度 | 角度45 | 距离8 | 两人对峙');
  const cam = findCam(r.p, 'cut');
  ok(r.ok && cam && typeof cam.elevation === 'number' && Math.abs(cam.elevation - 0.52) < 0.01,
    'A3 elevation：俯拍30度 → node.elevation≈0.52（弧度）', JSON.stringify(cam));
}
{
  const r = run2('场景：荒原\n镜头1 (0.0-3.0s)：远景拍A：对峙，长焦压缩');
  const cam = findCam(r.p, 'cut');
  ok(r.ok && cam && typeof cam.lens === 'string' && cam.lens.length > 0,
    'A4 lens：长焦压缩 → node.lens 落地', JSON.stringify(cam));
}
{
  const r = run2('场景：荒原\n镜头1 (0.0-5.0s)：远景拍A：两人对峙，环绕轨迹：圆形 radius=10 height=22 30°');
  const cam = findCam(r.p, 'orbit');
  ok(r.ok && cam && Array.isArray(cam.center) && cam.center.length === 3, 'A5 center：环绕 → node.center 三元组', JSON.stringify(cam));
  ok(cam && cam.radius === 10, 'A6 radius：radius=10 落 node');
  ok(cam && cam.height === 22, 'A7 height：height=22 落 node');
  ok(cam && cam.startAngle === 0, 'A8 startAngle：落 node=0（★第93轮修：规划器改写短名 angle=，长名 startAngle= 曾被解析器静默丢弃）', JSON.stringify(cam));
}
{
  const r = run2('场景：荒原\n镜头1 (0.0-3.0s)：远景拍A：对峙');
  const ch = (r.p.characters || [])[0];
  ok(r.ok && Array.isArray(ch.position) && ch.position.length === 3,
    'A9 position：pos= → node.position（人物行）', JSON.stringify(ch.position));
}

// ══════════ B 结构化透传通道（载体能力面）══════════
group('B 结构化透传通道（第二段载体面；端到端见 E 组）');

const SB_MOVE_FOLLOW = [
  '[场景]', 'type=plains', '',
  '[人物A]', 'skin=hero pos=0,0,0', '0.5: wave dur=2', '',
  '[人物B]', 'skin=guard pos=3,0,0', '1.0: nod dur=2', '',
  '[镜头]', '0: fade_in dur=1.0',
  '0: move to=8,12,8 lookAt=0,17,0 az_end=1.5 dist_end=10 elev_end=0.2 dur=2',
  '2: follow target=A offset=12,10,12 dur=4',
  '6: fade_out dur=1.0',
].join('\n');
{
  const r = run2(SB_MOVE_FOLLOW);
  const mv = findCam(r.p, 'move'), fo = findCam(r.p, 'follow');
  ok(r.ok && mv, 'B0 前置：move 行透传且过 lint');
  ok(mv && JSON.stringify(mv.to) === '[8,12,8]', 'B1 to= 落 node.to', JSON.stringify(mv));
  ok(mv && JSON.stringify(mv.lookAt) === '[0,17,0]', 'B2 lookAt= 落 node.lookAt');
  ok(mv && mv.azimuthEnd === 1.5, 'B3 az_end= 落 node.azimuthEnd');
  ok(mv && mv.distanceEnd === 10, 'B4 dist_end= 落 node.distanceEnd');
  ok(mv && mv.elevationEnd === 0.2, 'B5 elev_end= 落 node.elevationEnd');
  ok(fo && fo.target === 'A', 'B6 follow target= 落 node.target');
  ok(fo && JSON.stringify(fo.offset) === '[12,10,12]', 'B7 offset= 落 node.offset', JSON.stringify(fo));
}

const SB_KEYS = [
  '[场景]', 'type=plains', '',
  '[人物A]', 'skin=hero pos=0,0,0',
  '0.5: wave dur=2 blend=0.3 face=1.57',
  '1.0: pose dur=3 joints={"leftArm":0.5} transition=0.4 hand_left=sword',
  '2.0: walk path=0,0,0;4,0,0 face_start=0 face_end=1.57 speed=3', '',
  '[人物B]', 'skin=guard pos=3,0,0', '1.0: nod dur=2', '',
  '[镜头]', '0: fade_in dur=1.0',
  '0: cut shot=MEDIUM subject=A anchor=head launchAz=0.3 side=left trajectory=拉镜 dur=2',
  '2: converge group=A,B radius=8 heightBias=2 easing=smoothStep dur=1.5',
  '4: fade_out dur=1.0',
].join('\n');
{
  const r = run2(SB_KEYS);
  ok(r.ok, 'B8 前置：混排键宏过 lint', r.err);
  const acts = allActs(r.p);
  const wave = acts.find(a => a.type === 'wave');
  const pose = acts.find(a => a.type === 'pose');
  const walk = acts.find(a => a.type === 'walk');
  ok(wave && wave.blend === 0.3, 'B9 blend= 落 node.blend', JSON.stringify(wave));
  ok(wave && wave.facing === 1.57, 'B10 face=数字 → node.facing（facing 载体键）', JSON.stringify(wave));
  ok(pose && pose.joints && pose.joints.leftArm === 0.5, 'B11 joints= 落 node.joints', JSON.stringify(pose));
  ok(pose && pose.transition === 0.4, 'B12 transition= 落 node.transition');
  ok(pose && pose.handProps && pose.handProps.left === 'sword',
    'B13 hand_left=（DSL 手持物键，:924 序列化/:540 解析）落 node.handProps.left（值域 \\w+ 英文 id；中文值静默丢——值域窄事实登记）', JSON.stringify(pose && pose.handProps));
  ok(walk && walk.startFacing === 0 && walk.endFacing === 1.57, 'B14 face_start=/face_end= 落 node.startFacing/endFacing', JSON.stringify(walk));
  const cut = findCam(r.p, 'cut');
  ok(cut && cut.anchor === 'head', 'B15 anchor=（英文部位 id）落 node.anchor', JSON.stringify(cut));
  ok(cut && cut.launchAz === 0.3, 'B16 launchAz= 落 node.launchAz');
  ok(cut && cut.side === 'left', 'B17 side= 落 node.side');
  ok(cut && cut.trajectory === '拉镜', 'B18 trajectory= 落 node.trajectory');
  const cv = findCam(r.p, 'converge');
  ok(cv && cv.heightBias === 2, 'B19 heightBias= 落 node.heightBias', JSON.stringify(cv));
  ok(cv && cv.easing === 'smoothStep', 'B20 easing= 落 node.easing');
}
{
  const r = run2([
    '[场景]', 'type=plains', '',
    '[人物A]', 'skin=hero pos=0,0,0', '0.5: wave dur=2 prop_spawn={"act":"spawn","propId":"sword"}', '',
    '[人物B]', 'skin=guard pos=3,0,0', '1.0: nod dur=2', '',
    '[镜头]', '0: fade_in dur=1.0', '0: cut shot=MEDIUM subject=A dur=2', '3: fade_out dur=1.0',
  ].join('\n'));
  const wave = allActs(r.p).find(a => a.type === 'wave');
  ok(r.ok && wave && wave.propOverrides && wave.propOverrides.spawn && wave.propOverrides.spawn.act === 'spawn',
    'B21 prop_spawn=（DSL 道具五键之一，:571-588）落 node.propOverrides.spawn', JSON.stringify(wave && wave.propOverrides));
}

// ══════════ C 改判证据（isMovement/rigParams/blend2d）══════════
group('C 改判证据');
{
  const r = run2([
    '[场景]', 'type=plains', '',
    '[人物A]', 'skin=hero pos=0,0,0', '0.5: wave dur=2', '',
    '[人物B]', 'skin=guard pos=3,0,0', '1.0: nod dur=2', '',
    '[镜头]', '0: fade_in dur=1.0', '0: cut shot=WIDE subject=A moves=1 dur=3', '9: fade_out dur=1.0',
  ].join('\n'));
  const cam = findCam(r.p, 'cut');
  ok(r.ok && cam && cam.isMovement === true,
    'C1 isMovement 载体键=moves= 落 node.isMovement（本地链不写，引擎序列化侧写——矩阵 o 格据此改判）', JSON.stringify(cam));
  ok(!/blend2d/.test(r.macro), 'C2 本地链不产 blend2d（载体键 blend2d=x,y 在：:501 解析/:539 落 node；引擎内部摆位，LLM/规划器均不产出——04 提示词「省略」明文）');
  // rigParams：DSL 键在（parseCameraLine :439 decodeRigParams），写入方是 UI 建模滑杆
  const r2 = run2([
    '[场景]', 'type=plains', '',
    '[人物A]', 'skin=hero pos=0,0,0', '0.5: wave dur=2', '',
    '[人物B]', 'skin=guard pos=3,0,0', '1.0: nod dur=2', '',
    '[镜头]', '0: fade_in dur=1.0', '1: rig rig=dolly_out subject=center dur=2', '9: fade_out dur=1.0',
  ].join('\n'));
  ok(r2.ok && findCam(r2.p, 'rig'), 'C3 rig 通道正常（rigParams 由 UI 写入，本地链不产出——登记不改判为缺陷）');
}

// ══════════ D target 消费（03-U2 验收 a）══════════
group('D target 落 node 与消费点');
{
  const r = run2([
    '[场景]', 'type=plains', '',
    '[人物A]', 'skin=hero pos=0,0,0', '0.5: face target=B dur=1', '',
    '[人物B]', 'skin=guard pos=3,0,0', '1.0: nod dur=2', '',
    '[镜头]', '0: fade_in dur=1.0', '0: cut shot=MEDIUM subject=A dur=2', '3: fade_out dur=1.0',
  ].join('\n'));
  const face = allActs(r.p).find(a => a.type === 'face');
  ok(r.ok && face && face.target === 'B',
    'D1 face target=B 落 act.target（消费点 cut-player:1354-58/:3326 face 对准另一角色）', JSON.stringify(face));
  const r2 = run2(SB_MOVE_FOLLOW);
  const fo = findCam(r2.p, 'follow');
  ok(fo && fo.target === 'A',
    'D2 follow target=A 落 cam.target（消费点 cut-player:2238/:2603 follow 相机通道）');
}

// ══════════ E 03 端到端（第94轮第一段词汇面升级锁档）══════════
group('E 03 端到端：结构化故事 → story_to_macro 真链（第一段透传升级）');
{
  // 与 B 组同源样本（R32：宏合法语法），但走 local story_to_macro 全链：
  // 第一段 translationEngine.convert（结构化 ⇒ 逐字透传）→ injectCinematicVocab
  // （结构化行原样）→ storyboardToMacroText（lint 硬门禁）→ nid/group 后处理 → 复检。
  const r = story_to_macro(SB_KEYS);
  ok(r.ok, 'E0 前置：结构化故事过 03 全链 lint', JSON.stringify(r.errors));
  const p = r.ok ? parseMacroLanguage(r.output) : null;
  const acts = p ? (p.characters || []).flatMap(c => c.actions || []) : [];
  const pose = acts.find(a => a.type === 'pose');
  const wave = acts.find(a => a.type === 'wave');
  const walk = acts.find(a => a.type === 'walk');
  const cv = p ? (p.camera || []).find(c => c.type === 'converge') : null;
  ok(pose && pose.joints && pose.joints.leftArm === 0.5, 'E1 joints= 端到端落 node.joints（第一段曾整体丢弃该行）', JSON.stringify(pose));
  ok(pose && pose.handProps && pose.handProps.left === 'sword', 'E2 hand_left= 端到端落 node.handProps.left');
  ok(pose && pose.transition === 0.4, 'E3 transition= 端到端落 node.transition');
  ok(wave && wave.blend === 0.3 && wave.facing === 1.57, 'E4 blend=/face=数字 端到端落 node');
  ok(walk && walk.startFacing === 0 && walk.endFacing === 1.57, 'E5 face_start=/face_end= 端到端落 node');
  ok(cv && cv.radius === 8 && cv.heightBias === 2 && cv.easing === 'smoothStep', 'E6 converge 全键端到端落 node', JSON.stringify(cv));
}
{
  const r = story_to_macro(SB_MOVE_FOLLOW);
  ok(r.ok, 'E7 前置：move/follow 样本过 03 全链', JSON.stringify(r.errors));
  const p = r.ok ? parseMacroLanguage(r.output) : null;
  const mv = p ? (p.camera || []).find(c => c.type === 'move') : null;
  const fo = p ? (p.camera || []).find(c => c.type === 'follow') : null;
  ok(mv && JSON.stringify(mv.to) === '[8,12,8]' && mv.azimuthEnd === 1.5 && mv.distanceEnd === 10 && mv.elevationEnd === 0.2,
    'E8 move to=/az_end=/dist_end=/elev_end= 端到端落 node', JSON.stringify(mv));
  ok(mv && JSON.stringify(mv.lookAt) === '[0,17,0]', 'E9 lookAt= 端到端落 node.lookAt');
  ok(fo && fo.target === 'A' && JSON.stringify(fo.offset) === '[12,10,12]',
    'E10 follow target=/offset= 端到端落 node（消费点 cut-player:2238/:2603）', JSON.stringify(fo));
}
{
  // 第一段透传本身：结构化输入 → story_to_storyboard 输出逐字节保全
  //（injectCinematicVocab 与 annotateStoryboardWithNids 只处理「镜头N (…」行，DSL 行原样）
  const r = story_to_storyboard(SB_KEYS);
  ok(r.ok && r.output === SB_KEYS + '\n', 'E11 第一段逐字透传：01 链输出与输入逐字节一致（nid/器械注入零扰动）',
    r.ok ? `len ${r.output.length} vs ${SB_KEYS.length + 1}` : JSON.stringify(r.errors));
}

console.log(lines.join('\n'));
console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
