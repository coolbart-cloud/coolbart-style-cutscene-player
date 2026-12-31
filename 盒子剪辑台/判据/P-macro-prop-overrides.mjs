/**
 * P-macro-prop-overrides.mjs — L36-B · 宏级显式 prop 覆盖键（五键 + extra 恒叠加）
 *
 * 守什么：
 *   宏语言动作行的五个显式道具键 prop_spawn= / prop_pickup= / prop_drop= / prop_fly= / prop_focus=
 *   （JSON 值，与 joints= 同先例）。两层语义：
 *     · 有 propScript 预设的动作（武器四动作）：键值 = 部分补丁，浅合并进预设对应 act 步骤；
 *       prop_focus= 的 focus:false 显式压制预设镜头焦点跟随。
 *     · 无预设动作：键值 = 自定义轨道声明，展开为独立 prop_* 事件（at 缺省 0）。
 *   第64轮追加 prop_extra=[...]（JSON 数组，元素形状 = 预设步骤 {act, at, key, ...}）：
 *   **恒叠加**——不管有无预设，都在既有步骤之外追加整批自定义步骤，与五键的补丁/声明正交。
 *   全链四层闭合：解析（balancedJsonObject/balancedJsonArray 括号配平）→
 *   展开（expandPropSteps 唯一出口，extra 两分支追加）→
 *   往返（buildMacro 出口 / importMacroLanguage 落点 / macroToLanguage 序列化含 prop_extra=）→ 校验
 *   （macro-ir 归一化规则14/15 + validateMacroIR 形状硬校验含 extra 元素 + 契约参数清单自动带出）。
 *
 * 断言分组：
 *   A. 解析（五键装配 / 坏 JSON 丢弃 / 非对象丢弃 / joints 与 prop 键同行不互吞）
 *   B. 覆盖预设（补丁合并 / act 名不可改 / focus 压制 / 键前缀化）
 *   C. 自定义轨道（walk 上 spawn/fly/focus 展开独立事件 / at 生效 / 武器动作不双展开）
 *   D. 往返（macroToLanguage 只在覆盖时写键 / 重解析深相等 / 契约参数清单含五键+extra）
 *   E. 校验层（normalize 非对象删除 / validate 对无预设 fly/focus 缺 key 硬拒）
 *   F. 变异自证判别力（自定义轨道分支）
 *   G. extra 恒叠加（第64轮：解析 / 预设+叠加共存 / 第二把飞武 / 无预设共存 /
 *      往返 / validate 元素硬校验 / normalize 归一化 / 变异自证）
 */
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const toURL = (p) => pathToFileURL(p).href;

const MS = await import(toURL(join(ROOT, 'js/macro-system.js')));
const { parseActionLine, macroToTimeline, macroToLanguage } = MS;

let P = 0, F = 0;
const ok = (cond, label, extra) => {
  if (cond) { P++; console.log('  PASS ' + label); }
  else { F++; console.log('  FAIL ' + label + (extra ? ' —— ' + extra : '')); }
};
const mkMacro = (acts) => ({
  characters: [{ id: 'A', skin: 'hero', position: [0, 15, 0], visible: true, actions: acts }],
  camera: [], subtitles: [], dependencies: [], effects: [],
});
const propEvents = (macro) => macroToTimeline(macro)
  .filter(e => String(e.action.type).startsWith('prop_'))
  .map(e => ({ t: e.time, type: e.action.type, key: e.action.key || null, ...e.action }));

console.log('=== A. 解析 ===');
{
  const a = parseActionLine('2.0: throw_light target=B dur=1.2 prop_fly={"duration":0.9,"spin":8} prop_focus={"focus":false}');
  ok(a && a.propOverrides && a.propOverrides.fly && a.propOverrides.focus
    && a.propOverrides.fly.duration === 0.9 && a.propOverrides.focus.focus === false,
    '五键解析装配（fly/focus 补丁）', JSON.stringify(a && a.propOverrides));
  const b = parseActionLine('1.0: walk prop_spawn={"propId":"rock"');
  ok(b && !b.propOverrides, '括号不平衡 → 整键丢弃（不静默收一半）', JSON.stringify(b && b.propOverrides));
  const c = parseActionLine('1.0: walk prop_spawn=[1,2,3]');
  ok(c && !c.propOverrides, '非对象值（数组）→ 丢弃', JSON.stringify(c && c.propOverrides));
  const d = parseActionLine('0: pose dur=2 joints={"leftLeg":{"x":-1.8}} prop_spawn={"propId":"rock"}');
  ok(d && d.joints && d.joints.leftLeg && d.propOverrides && d.propOverrides.spawn
    && d.propOverrides.spawn.propId === 'rock',
    'joints 与 prop_spawn 同行互不吞（配平提取）',
    'joints=' + JSON.stringify(d && d.joints) + ' po=' + JSON.stringify(d && d.propOverrides));
  const e = parseActionLine('1.0: walk dur=2');
  ok(e && !e.propOverrides, '无覆盖键 → propOverrides 不落（字段稀疏）');
}

console.log('=== B. 覆盖预设（武器动作） ===');
{
  const a = parseActionLine('2.0: throw_light target=B dur=1.2 prop_fly={"duration":0.9,"spin":8}');
  const evs = propEvents(mkMacro([a]));
  const fly = evs.filter(e => e.type === 'prop_fly');
  ok(fly.length === 1 && fly[0].duration === 0.9 && fly[0].spin === 8,
    'fly 补丁合并：duration/spin 覆盖', JSON.stringify(fly));
  // 预设字段保留：toAnchor 来自预设（ref:target），resolve/land 保留
  ok(fly.length === 1 && fly[0].resolve === 'land' && !!fly[0].toAnchor,
    '预设未覆盖字段保留（resolve=land / toAnchor）', JSON.stringify(fly[0]));
  ok(fly.length === 1 && fly[0].key === '_A_thrown',
    'key 角色前缀化（预设 _thrown → _A_thrown）', fly[0] && fly[0].key);
  // act 名不可被补丁改写
  const b = parseActionLine('2.0: throw_light target=B prop_fly={"act":"spawn"}');
  const evs2 = propEvents(mkMacro([b]));
  ok(evs2.filter(e => e.type === 'prop_fly').length === 1,
    '补丁改写 act 名无效（覆盖的是参数不是步骤种类）', JSON.stringify(evs2.map(e => e.type)));
  // focus 压制
  const c = parseActionLine('2.0: throw_light target=B prop_focus={"focus":false}');
  const evs3 = propEvents(mkMacro([c]));
  ok(evs3.filter(e => e.type === 'prop_focus').length === 0
    && evs3.filter(e => e.type === 'prop_focus_release').length === 0,
    'prop_focus={"focus":false} 压制预设焦点跟随', JSON.stringify(evs3.map(e => e.type)));
  // focus offset 覆盖
  const d = parseActionLine('2.0: throw_light target=B prop_focus={"offset":[1,2,3]}');
  const evs4 = propEvents(mkMacro([d]));
  const fo = evs4.find(e => e.type === 'prop_focus');
  ok(fo && JSON.stringify(fo.offset) === JSON.stringify([1, 2, 3]),
    'prop_focus offset 覆盖预设 focusOffset', fo && JSON.stringify(fo.offset));
}

console.log('=== C. 自定义轨道（无预设动作） ===');
{
  const a = parseActionLine('1.0: walk path=0,15,0;3,15,0 dur=2'
    + ' prop_spawn={"at":0.5,"propId":"rock","key":"_rock"}'
    + ' prop_fly={"at":1.0,"key":"_rock","to":{"ref":"target","off":[0,1,0]},"duration":0.8,"resolve":"land"}'
    + ' prop_focus={"at":1.0,"key":"_rock","offset":[2,2,2],"release":true,"duration":0.8}');
  const evs = propEvents(mkMacro([a]));
  ok(evs.some(e => e.type === 'prop_spawn' && e.t === 1.5 && e.propId === 'rock' && e.key === '_A_rock'),
    'walk 自定义轨道：spawn@at 生效 + key 前缀化', JSON.stringify(evs.map(e => [e.t, e.type])));
  ok(evs.some(e => e.type === 'prop_fly' && e.t === 2.0 && e.key === '_A_rock'),
    'walk 自定义轨道：fly 独立事件（不依赖预设）');
  const fo = evs.find(e => e.type === 'prop_focus');
  const fr = evs.find(e => e.type === 'prop_focus_release');
  ok(fo && fo.t === 2.0 && fr && fr.t === 2.8,
    'walk 自定义轨道：focus 开跟 + release=起点+duration', fo && fr && (fo.t + '/' + fr.t));
  // 武器动作不双展开
  const w = parseActionLine('2.0: throw_light target=B dur=1.2 prop_fly={"duration":0.9}');
  const wevs = propEvents(mkMacro([w]));
  ok(wevs.filter(e => e.type === 'prop_fly').length === 1
    && wevs.filter(e => e.type === 'prop_ensure').length === 1,
    '武器动作走预设 merge 分支（fly 恰 1 次、ensure 保留），不双展开',
    JSON.stringify(wevs.map(e => e.type)));
}

console.log('=== D. 往返 ===');
{
  const a = parseActionLine('1.5: wave dur=2 prop_drop={"at":0.3,"side":"left"}');
  const text = macroToLanguage(mkMacro([a]));
  const line = text.split('\n').find(l => l.includes('wave'));
  ok(line && line.includes('prop_drop={"at":0.3,"side":"left"}'),
    'macroToLanguage 写回覆盖键（只写发生覆盖的键）', line);
  const clean = macroToLanguage(mkMacro([parseActionLine('1.5: wave dur=2')]));
  ok(!clean.includes('prop_'), '无覆盖 → 宏文本零 prop 键（缺省零冗余）');
  const re = parseActionLine(line.trim().replace(/^1(\.5)?:\s*/, '1.5: '));
  ok(re && re.propOverrides && JSON.stringify(re.propOverrides.drop) === JSON.stringify({ at: 0.3, side: 'left' }),
    '序列化 → 再解析 深相等', JSON.stringify(re && re.propOverrides));
  // 契约参数清单自动带出五键（机械派生，非手写）
  const { extractMacroParams } = await import(toURL(join(ROOT, 'lib/macro-params.mjs')));
  const mp = extractMacroParams(join(ROOT, 'js/macro-system.js'));
  const ap = mp.functions.parseActionLine.params;
  const need = ['prop_spawn', 'prop_pickup', 'prop_drop', 'prop_fly', 'prop_focus', 'prop_extra'];
  ok(need.every(k => ap.includes(k)), '契约参数清单（机械提取）含全部五键 + prop_extra',
    '缺：' + need.filter(k => !ap.includes(k)).join(','));
}

console.log('=== E. 校验层（macro-ir） ===');
{
  const ir = await import(toURL(join(ROOT, 'js/converters/macro-ir.js')));
  // 归一化规则14：非对象值删除
  const bad = { scene: null, camera: [], characters: [{ skin: 'hero', position: [0, 15, 0], actions: [{ time: 1, type: 'wave', propOverrides: 'oops' }] }] };
  const n = ir.normalizeMacroIR(bad);
  ok(n.ir.characters[0].actions[0].propOverrides === undefined
    && n.notes.some(s => s.includes('propOverrides')),
    'normalize：propOverrides 非对象 → 删除 + note', JSON.stringify(n.notes));
  // validate：无预设动作 fly/focus 缺 key 硬拒
  const v1 = ir.validateMacroIR({ scene: null, camera: [],
    characters: [{ skin: 'hero', position: [0, 15, 0], actions: [
      { time: 1, type: 'walk', propOverrides: { fly: { duration: 0.5 } } }] }] });
  ok(v1.some(s => s.includes('propOverrides.fly') && s.includes('key')),
    'validate：自定义轨道 fly 缺 key 硬拒', JSON.stringify(v1));
  // 武器动作（有预设）豁免
  const v2 = ir.validateMacroIR({ scene: null, camera: [],
    characters: [{ skin: 'hero', position: [0, 15, 0], actions: [
      { time: 1, type: 'throw_light', propOverrides: { fly: { duration: 0.5 } } }] }] });
  ok(!v2.some(s => s.includes('propOverrides')),
    'validate：有预设动作豁免 key 检查（预设自带 key）', JSON.stringify(v2));
  // IR → 宏文本 → 解析 round-trip
  const irObj = { scene: null, camera: [], characters: [{ skin: 'hero', position: [0, 15, 0], actions: [
    { time: 1, type: 'wave', propOverrides: { drop: { at: 0.3, side: 'left' } } }] }] };
  const txt = ir.serializeMacroIR(irObj);
  const l = txt.split('\n').find(x => x.includes('wave'));
  ok(l && l.includes('prop_drop='), 'serializeMacroIR 透传 propOverrides（委托 macroToLanguage）', l);
}

console.log('=== F. 变异自证判别力 ===');
{
  // 剥掉自定义轨道分支（守卫恒 false）后，walk 的 prop_spawn 必须消失 ⇒ 判别力成立
  const src = readFileSync(join(ROOT, 'js/macro-system.js'), 'utf8');
  const mutated = src.replace(
    "if (act.propOverrides && !(_meta && Array.isArray(_meta.propScript))) {",
    "if (false) {");
  ok(mutated !== src, '变异点存在（自定义轨道分支守卫）');
  if (mutated !== src) {
    // data: URL 解析不了相对导入（'./cinematic-grammar.js'）⇒ 写临时文件到 js/ 同目录再导入
    const tmp = join(ROOT, 'js', '.tmp-mutation-macro.mjs');
    writeFileSync(tmp, mutated);
    try {
      const m = await import(pathToFileURL(tmp).href);
      const a = m.parseActionLine('1.0: walk dur=2 prop_spawn={"propId":"rock","key":"_rock"}');
      const evs = m.macroToTimeline(mkMacro([a])).filter(e => String(e.action.type).startsWith('prop_'));
      ok(evs.length === 0, '变异体：walk 自定义轨道零 prop 事件（与正常体行为不同 → 判别力）',
        '事件数=' + evs.length);
    } catch (e) {
      ok(false, '变异体加载失败', e.message);
    } finally {
      // Windows 句柄占用可能 EPERM：重试三次，最后仍失败则点名（不静默留垃圾）
      for (let i = 0; i < 3; i++) {
        try { unlinkSync(tmp); break; } catch (e) { if (i === 2) console.warn('  [warn] 变异临时文件清理失败：' + tmp); }
      }
    }
  }
}

console.log('=== G. extra 恒叠加（第64轮） ===');
{
  // G1 解析：数组装配 + 非对象元素丢弃（合法 JSON 的字符串/数字，配平后逐元素过滤）
  const a = parseActionLine('2.0: throw_light target=B dur=1.2 prop_extra=['
    + '{"act":"spawn","at":0.3,"propId":"rock","key":"_rock"},'
    + '"junk",42,'
    + '{"act":"fly","at":0.5,"key":"_rock","to":{"ref":"target"},"duration":0.7,"resolve":"land"}]');
  ok(a && a.propOverrides && Array.isArray(a.propOverrides.extra) && a.propOverrides.extra.length === 2,
    'extra 数组装配：合法元素保留、非对象元素丢弃（2/4）', JSON.stringify(a && a.propOverrides));
  // G2 预设 + 叠加共存：预设事件原样、extra 事件追加、key 同样角色前缀化
  const evs = propEvents(mkMacro([a]));
  ok(evs.filter(e => e.type === 'prop_ensure').length === 1 && evs.filter(e => e.type === 'prop_drop').length === 1
    && evs.some(e => e.type === 'prop_fly' && e.key === '_A_thrown'),
    '预设事件原样保留（ensure/drop/fly@_A_thrown）', JSON.stringify(evs.map(e => [e.t, e.type, e.key])));
  ok(evs.some(e => e.type === 'prop_spawn' && e.t === 2.3 && e.propId === 'rock' && e.key === '_A_rock'),
    'extra spawn：at 相对动作起点（2.0+0.3）+ key 前缀化 _A_rock', JSON.stringify(evs.filter(e => e.type === 'prop_spawn')));
  // G3 第二把飞武：extra fly 与预设 fly 并存（叠加 ≠ 补丁——补丁改参数，叠加加步骤）
  const flys = evs.filter(e => e.type === 'prop_fly');
  ok(flys.length === 2 && flys.some(f => f.key === '_A_thrown') && flys.some(f => f.key === '_A_rock' && f.duration === 0.7),
    'extra fly 与预设 fly 并存（第二把飞武，各走各的 key）', JSON.stringify(flys.map(f => [f.key, f.duration])));
  // G4 无预设动作：五键声明 + extra 共存
  const b = parseActionLine('1.0: walk path=0,15,0;3,15,0 dur=2'
    + ' prop_spawn={"propId":"rock","key":"_r1"}'
    + ' prop_extra=[{"act":"drop","at":0.8},{"act":"pickup","at":1.2,"key":"_r1"}]');
  const bevs = propEvents(mkMacro([b]));
  ok(bevs.some(e => e.type === 'prop_spawn' && e.t === 1.0)
    && bevs.some(e => e.type === 'prop_drop' && e.t === 1.8)
    && bevs.some(e => e.type === 'prop_pickup' && e.t === 2.2 && e.key === '_A_r1'),
    '无预设动作：五键声明 + extra 叠加共存（at 各自生效）', JSON.stringify(bevs.map(e => [e.t, e.type, e.key])));
  // G5 往返：prop_extra= 写回 → 再解析深相等
  const text = macroToLanguage(mkMacro([a]));
  const line = text.split('\n').find(l => l.includes('throw_light'));
  ok(line && line.includes('prop_extra='), 'macroToLanguage 写回 prop_extra=', line && line.slice(-80));
  const re = parseActionLine(line.trim());
  ok(re && re.propOverrides && JSON.stringify(re.propOverrides.extra) === JSON.stringify(a.propOverrides.extra),
    'prop_extra 往返深相等', JSON.stringify(re && re.propOverrides));
  // G6 validate：extra 元素硬校验（缺 key / act 非法 / 有预设动作不豁免）
  const ir = await import(toURL(join(ROOT, 'js/converters/macro-ir.js')));
  const v1 = ir.validateMacroIR({ scene: null, camera: [],
    characters: [{ skin: 'hero', position: [0, 15, 0], actions: [
      { time: 1, type: 'walk', propOverrides: { extra: [{ act: 'fly', at: 0.5 }] } }] }] });
  ok(v1.some(s => s.includes('propOverrides.extra[0]') && s.includes('key')),
    'validate：extra fly 缺 key 硬拒（叠加步骤无预设可借 key）', JSON.stringify(v1));
  const v2 = ir.validateMacroIR({ scene: null, camera: [],
    characters: [{ skin: 'hero', position: [0, 15, 0], actions: [
      { time: 1, type: 'walk', propOverrides: { extra: [{ act: 'explode' }] } }] }] });
  ok(v2.some(s => s.includes('propOverrides.extra[0].act') && s.includes('非法')),
    'validate：extra act 非法硬拒（六 act 枚举）', JSON.stringify(v2));
  const v3 = ir.validateMacroIR({ scene: null, camera: [],
    characters: [{ skin: 'hero', position: [0, 15, 0], actions: [
      { time: 1, type: 'throw_light', propOverrides: { extra: [{ act: 'focus' }] } }] }] });
  ok(v3.some(s => s.includes('propOverrides.extra[0]') && s.includes('key')),
    'validate：有预设动作的 extra 缺 key 同样硬拒（extra 不享五键的预设豁免）', JSON.stringify(v3));
  // G7 normalize：非对象元素剔除 / 全剔后整键删除
  const n1 = ir.normalizeMacroIR({ scene: null, camera: [],
    characters: [{ skin: 'hero', position: [0, 15, 0], actions: [
      { time: 1, type: 'walk', propOverrides: { extra: [{ act: 'drop' }, 'junk', 42] } }] }] });
  ok(JSON.stringify(n1.ir.characters[0].actions[0].propOverrides.extra) === JSON.stringify([{ act: 'drop' }])
    && n1.notes.some(s => s.includes('extra')),
    'normalize：extra 非对象元素剔除 + note', JSON.stringify(n1.notes));
  const n2 = ir.normalizeMacroIR({ scene: null, camera: [],
    characters: [{ skin: 'hero', position: [0, 15, 0], actions: [
      { time: 1, type: 'walk', propOverrides: { extra: ['junk'] } }] }] });
  ok(n2.ir.characters[0].actions[0].propOverrides === undefined,
    'normalize：extra 全剔后 propOverrides 整键删除（不残留假键）', JSON.stringify(n2.ir.characters[0].actions[0]));
  // G8 变异自证：剥掉解析层的 extra 装配行 ⇒ extra 事件全部消失（判别力）
  const src = readFileSync(join(ROOT, 'js/macro-system.js'), 'utf8');
  const mutated = src.replace('action.propOverrides.extra = steps;', ';');
  ok(mutated !== src, '变异点存在（extra 装配语句）');
  if (mutated !== src) {
    const tmp = join(ROOT, 'js', '.tmp-mutation-extra.mjs');
    writeFileSync(tmp, mutated);
    try {
      const m = await import(pathToFileURL(tmp).href);
      const ma = m.parseActionLine('1.0: walk dur=2 prop_extra=[{"act":"drop","at":0.5}]');
      const mevs = m.macroToTimeline(mkMacro([ma])).filter(e => String(e.action.type).startsWith('prop_'));
      ok(mevs.length === 0, '变异体：extra 装配被剥后零 prop 事件（与正常体行为不同 → 判别力）',
        '事件数=' + mevs.length);
    } catch (e) {
      ok(false, '变异体加载失败', e.message);
    } finally {
      for (let i = 0; i < 3; i++) {
        try { unlinkSync(tmp); break; } catch (e) { if (i === 2) console.warn('  [warn] 变异临时文件清理失败：' + tmp); }
      }
    }
  }
}

console.log('\n' + '='.repeat(56));
console.log(`P-macro-prop-overrides：通过 ${P} / 失败 ${F}`);
process.exit(F === 0 ? 0 : 1);
