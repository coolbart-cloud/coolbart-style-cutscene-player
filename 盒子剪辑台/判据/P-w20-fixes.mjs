#!/usr/bin/env node
/**
 * P-w20-fixes.mjs — WP20 四项边界修正回归判据
 *
 * WP20-1 对白承载压缩不得破坏字幕起点覆盖；同刻承载仍按自然时长收口且幂等。
 * WP20-2 分句首专名发现 + 方式副词排除 + 统一说话人解析（不再回退成「低声」）。
 * WP20-3 语义接地不再把皱眉/微笑替换成摇头/点头等伪造动作。
 * WP20-4 位移+说话同句：字幕按引号绑定真实说话镜头；2→3 不再把无括注字幕全压到 1.8s。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612260731';
const imp = (p) => import(pathToFileURL(path.join(ROOT, p)).href + V);

let pass = 0, fail = 0;
const ok = (cond, msg, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (detail ? ' — ' + detail : '')); }
};

const { buildRoleRegistry } = await imp('js/narrative/role-registry.mjs');
const ca = await imp('js/cinematic-analyzer.js');
const ta = await imp('js/translation-agent.js');
const { normalizeLocalDialogueCarriers } = await imp('js/converters/local/_dialogue-carrier.mjs');
const { parseMacroLanguage } = await imp('js/macro-system.js');
const { convert, setConvertMode } = await imp('js/converters/registry.js');
const { storyboardToMacroText } = await import(pathToFileURL(path.join(ROOT, 'lib/cli-core.mjs')).href + V);
const { Timeline } = await imp('js/cinematic.js');

const sample1 = '风暴后的码头上，林伯俯身系紧缆绳。苏晴抬手指向远处的灯塔，低声说：「灯灭了。」林伯抬头望去，缓缓点头。苏晴转身走向栈桥尽头，林伯跟在后面。';
const sample2 = '阿澈推开铁门走进仓库。阿澈弯腰检查地上的木箱，低声说：「少了三箱。」柳青环顾四周，抬手指向角落。柳青转身跑向门口，阿澈点头跟上。';
const sample3 = '周岚站在院中，抬眼望向墙头。周岚低声说：「谁在那里？」陈默低声说：「是我。」周岚沉默片刻，缓缓点头。陈默转身走向门口，周岚抬手示意他停下。';
const sample3Walk = '周岚站在院中，抬眼望向墙头。周岚低声说：「谁在那里？」陈默从墙后走出，低声说：「是我。」周岚沉默片刻，缓缓点头。陈默转身走向门口，周岚抬手示意他停下。';
const analyze = (s) => new ca.CinematicAnalyzer().analyzeStory(s);

// ── WP20-1 ──────────────────────────────────────────────────────
{
  const shifted = [
    '[人物A]', '0: walk path=0,15,0;2,15,0 speed=2 dur=1',
    '[人物B]', '6.8: nod dur=1.5',
    '[字幕]', '7.9: B "是我。" dur=2',
  ].join('\n');
  const r = normalizeLocalDialogueCarriers(shifted);
  const ast = parseMacroLanguage(r.text);
  const nod = (ast.characters || []).find(c => c.id === 'B')?.actions?.find(a => a.type === 'nod');
  ok(r.adjusted === 0 && nod && Math.abs(nod.duration - 1.5) < 1e-6,
    'WP20-1a 自然时长不覆盖字幕起点时不压缩承载动作（nod 6.8 dur1.5 保留覆盖 7.9）',
    JSON.stringify({ adjusted: r.adjusted, nod, notes: r.notes }));

  const sameCue = [
    '[人物A]', '0: nod dur=4',
    '[字幕]', '0: A "你好啊" dur=2',
  ].join('\n');
  const r2 = normalizeLocalDialogueCarriers(sameCue);
  const ast2 = parseMacroLanguage(r2.text);
  const nod2 = (ast2.characters || []).find(c => c.id === 'A')?.actions?.find(a => a.type === 'nod');
  ok(r2.adjusted === 1 && nod2 && Math.abs(nod2.duration - 1) < 1e-6,
    'WP20-1b 同刻承载仍按自然时长收口（nod 0 dur4→1）',
    JSON.stringify({ adjusted: r2.adjusted, nod2, notes: r2.notes }));

  const r3 = normalizeLocalDialogueCarriers(r.text);
  ok(r3.text === r.text && r3.added === 0 && r3.adjusted === 0,
    'WP20-1c 承载收口幂等（重跑文本逐字节不变）');

  setConvertMode('local');
  const sb = await convert('story_to_storyboard', sample3);
  const mk = await convert('storyboard_to_macro', sb.output);
  ok(sb.ok && mk.ok, 'WP20-1d 双说话人样本主页同源 1→2→3 不再被出口门禁拒绝',
    JSON.stringify({ sb: sb.ok, macro: mk.ok, err: mk.error || mk.errors }));
}

// ── WP20-2 ──────────────────────────────────────────────────────
{
  const reg = buildRoleRegistry(sample1);
  ok(reg.aliases.A.includes('林伯') && reg.aliases.B.includes('苏晴'),
    'WP20-2a 逗号后/句首组合的专名进入角色注册表（A=林伯，B=苏晴）', JSON.stringify(reg.aliases));
  ok(!(reg.unknownEntities || []).some(e => e.name === '低声'),
    'WP20-2b 方式副词「低声」不再进入未知说话实体', JSON.stringify(reg.unknownEntities));

  const a1 = analyze(sample1);
  ok(a1.subtitles.length === 1 && a1.subtitles[0].speaker === 'B',
    'WP20-2c 样本1字幕说话人为 B（苏晴），不是低声/A',
    JSON.stringify(a1.subtitles));

  const only = analyze('苏晴抬手指向远处，低声说：「灯灭了。」');
  ok(only.subtitles.length === 1 && only.subtitles[0].speaker === '苏晴',
    'WP20-2d 单次/非句首专名作说话主语时保留「苏晴」不退旁白或副词',
    JSON.stringify(only.subtitles));

  const reg2 = buildRoleRegistry('低声说：「灯灭了。」');
  ok(!(reg2.unknownEntities || []).some(e => e.name === '低声') && reg2.resolveSpeakerInText('低声说：') === null,
    'WP20-2e 负向：只有方式副词时不得产出说话人「低声」',
    JSON.stringify(reg2.unknownEntities));

  const a2 = analyze(sample2);
  ok(a2.subtitles.length === 1 && a2.subtitles[0].speaker === 'A',
    'WP20-2f 样本2「阿澈」单次句首仍可作说话主语（A）', JSON.stringify(a2.subtitles));

  const twoQ = ta.storyboardToMacro(ta.storyToStoryboard('英雄说“你好呀朋友”，接着说“欢迎回来吧”。'));
  ok(/0(?:\.0+)?: A "你好呀朋友"/.test(twoQ) && /2(?:\.0+)?: A "欢迎回来吧"/.test(twoQ) && !/接着/.test((twoQ.match(/\[字幕\][\s\S]*/) || [''])[0]),
    'WP20-2g 同句「接着说」继承上一引号说话人 A，不再把「接着」当人名',
    (twoQ.match(/\[字幕\][\s\S]*/) || [''])[0].replace(/\n/g, ' | '));

  const cafe = ta.storyboardToMacro(ta.storyToStoryboard('深夜咖啡馆。A独坐吧台。A低声说：“世界上有那么多酒馆。”B点头。'));
  ok(/6(?:\.0+)?: A "世界上有那么多酒馆。"/.test(cafe) && !/低声 "世界上/.test(cafe),
    'WP20-2h 显式角色标签 A 高声/低声说话归 A，不再被方式副词兜底成低声',
    (cafe.match(/\[字幕\][\s\S]*/) || [''])[0].replace(/\n/g, ' | '));
}

// ── WP20-3 ──────────────────────────────────────────────────────
{
  const sb = ta.storyToStoryboard('柳青皱眉环顾四周，抬手指向角落。');
  const mk = ta.storyboardToMacro(sb);
  ok(!/摇头|shake_head/.test(sb) && !/shake_head/.test(mk),
    'WP20-3a 皱眉不再被替换/识别成摇头', sb.split('\n').filter(l => /^镜头/.test(l)).join(' | '));
  ok(/环顾/.test(sb) && /指向/.test(sb) && /look_around/.test(mk) && /point/.test(mk),
    'WP20-3b 皱眉句中的真实动作（环顾/指向）仍保留');

  const mk2 = ta.storyboardToMacro(ta.storyToStoryboard('英雄微笑站立不动。'));
  ok(!/\bnod\b/.test(mk2), 'WP20-3c 微笑不再伪造点头动作', mk2.match(/[^\n]*nod[^\n]*/)?.[0] || 'none');

  const mk3 = ta.storyboardToMacro(ta.storyToStoryboard('英雄摇头。'));
  ok(/shake_head/.test(mk3), 'WP20-3d 正向：明确写出的摇头仍正常生成 shake_head');
}

// ── WP20-4 ──────────────────────────────────────────────────────
{
  const a = analyze(sample3Walk);
  const s1 = a.subtitles.find(s => s.text === '谁在那里？');
  const s2 = a.subtitles.find(s => s.text === '是我。');
  ok(s1 && s2 && s1.shotNo === 2 && s2.shotNo === 4 && Math.abs(s1.time - 5.9) < 1e-6 && Math.abs(s2.time - 14.4) < 1e-6,
    'WP20-4a 位移+说话同句：字幕按引号绑定真实说话镜头（5.9s/镜2、14.4s/镜4）',
    JSON.stringify(a.subtitles));

  setConvertMode('local');
  const sb = await convert('story_to_storyboard', sample3Walk);
  const subLines = sb.output.split('\n').filter(l => /^字幕/.test(l.trim()));
  ok(subLines.some(l => /^字幕1（镜头2）：A/.test(l)) && subLines.some(l => /^字幕2（镜头4）：B/.test(l)),
    'WP20-4b 分镜渲染字幕行带真实镜头括注（镜头2/镜头4）', JSON.stringify(subLines));

  const raw = storyboardToMacroText(sb.output);
  const subBlock = (raw.stdout.match(/\[字幕\][\s\S]*$/) || [''])[0];
  ok(/5\.9: A "谁在那里？" dur=2/.test(subBlock) && /14\.4: B "是我。" dur=2/.test(subBlock) && !/1\.8:/.test(subBlock),
    'WP20-4c 2→3 宏字幕时间来自真实镜头（5.9s/14.4s，不再双 1.8s 重叠）', subBlock.replace(/\n/g, ' | '));

  const aNormal = analyze(sample3);
  const ns = aNormal.subtitles;
  ok(ns.length === 2 && Math.abs(ns[0].time - 5.9) < 1e-6 && Math.abs(ns[1].time - 7.9) < 1e-6
    && !(ns[0].time < ns[1].time + ns[1].duration && ns[1].time < ns[0].time + ns[0].duration),
    'WP20-4d 同镜双说话人仍按台词时长顺延且不重叠（5.9s→7.9s）', JSON.stringify(ns));

  const legacy = ta.parseSubtitleLine('字幕2：B，"是我。"', [{ start: 0, end: 5.9 }, { start: 5.9, end: 11.8 }]);
  ok(legacy && legacy[0] && Math.abs(legacy[0].time - 7.67) < 0.1,
    'WP20-4e 无括注旧格式回退按字幕序号定位镜头（字幕2→第2镜 30%=7.67s，而非恒第1镜 1.77s）',
    JSON.stringify(legacy));
}

// ── WP20-5 ──────────────────────────────────────────────────────
{
  const storyNew = '雨后的石桥上，沈砚收起油纸伞，望向桥头。阿梨从桥头快步走来，低声说：「信送到了。」沈砚微笑说：「辛苦你了。」阿梨转身走向桥尾，沈砚抬手示意她停下。';
  const aNew = analyze(storyNew);
  ok(!aNew.storyEvents.some(e => e.actionType === 'stand'),
    'WP20-5a 「收起」不再因单字「起」误命中站立起身',
    JSON.stringify(aNew.storyEvents.map(e => `${e.actionType}:${e.kw}:${e.clauseId}`)));
  ok(!(aNew.roleRegistry.unknownEntities || []).some(e => /微笑|皱眉|蹙眉/.test(e.name)),
    'WP20-5b 表情状语不被并入未知说话实体（沈砚微笑→沈砚）',
    JSON.stringify(aNew.roleRegistry.unknownEntities));
  const n1 = aNew.subtitles.find(s => s.text === '信送到了。');
  const n2 = aNew.subtitles.find(s => s.text === '辛苦你了。');
  ok(n1 && n2 && n1.speaker === 'A' && n2.speaker === 'B' && n1.shotNo === 3 && n2.shotNo === 3
    && n1.time < n2.time && !(n1.time < n2.time + n2.duration && n2.time < n1.time + n1.duration),
    'WP20-5c 入场句内对白不再被整句 covered 吞掉：双字幕落在真实对白镜头并顺延不重叠',
    JSON.stringify(aNew.subtitles));
  const sbNew = ta.storyToStoryboard(storyNew);
  const mkNew = ta.storyboardToMacro(sbNew);
  ok(/字幕1（镜头3）：A/.test(sbNew) && /字幕2（镜头3）：B/.test(sbNew)
    && /11(?:\.0+)?: A "信送到了。"/.test(mkNew) && /13(?:\.0+)?: B "辛苦你了。"/.test(mkNew),
    'WP20-5d 入场+对白同句全链路宏门禁通过，字幕时刻/说话人正确',
    (mkNew.match(/\[字幕\][\s\S]*/) || [''])[0].replace(/\n/g, ' | '));
}

// ── WP20-8 退场子句不吞独立节拍 + 离场者按文本主语归属 ───────────
{
  const storyLeave = '院子门口，阿婆放下竹凳，抬头望向巷口。小石抱着纸箱跑来，喘着气说：「信送到了。」阿婆皱眉说：「快进屋。」小石点头转身离开，阿婆抬手示意他回来。';
  const r = analyze(storyLeave);
  const ph = r.choreography?.phases || [];
  const dep = ph.find(p => p.name === '告别离去');
  const nodPh = ph.filter(p => p.actionType === 'nod');
  const pointPh = ph.find(p => p.actionType === 'point');
  const nodEv = (r.storyEvents || []).find(e => e.actionType === 'nod');
  ok(dep && dep.actor === 'B' && dep.actions.every(a => a.char === 'B' && a.type === 'walk'),
    'WP20-8a 退场只由文本离开者 B（小石）行走，不再让 A/B 两人都挥手+行走',
    JSON.stringify(dep?.actions));
  ok(!!nodEv && nodPh.length > 0 && nodPh.every(p => (p.eventIds || []).includes(nodEv.occurrenceId)),
    'WP20-8b 「小石点头转身离开」里的点头事件不再被退场整子句吞掉，仍成 nod 节拍',
    JSON.stringify(ph.map(p => `${p.actionType || p.name}@${p.actor || '-'}`)));
  ok(pointPh && pointPh.actor === 'A' && r.subtitles.length === 2 && r.subtitles[0].speaker === 'B' && r.subtitles[1].speaker === 'A',
    'WP20-8c 同句阿婆抬手示意仍成 A 指向节拍，对白说话人 B/A 不变',
    JSON.stringify({ point: pointPh?.actions, subtitles: r.subtitles }));

  const mk = ta.storyboardToMacro(ta.storyToStoryboard(storyLeave));
  const aBlock = (mk.match(/\[人物A\][\s\S]*?(?=\n\[人物B\])/) || [''])[0];
  const bBlock = (mk.match(/\[人物B\][\s\S]*?(?=\n\[镜头\])/) || [''])[0];
  ok(/point/.test(aBlock) && !/\bwave\b|\bwalk\b/.test(aBlock)
    && /nod/.test(bBlock) && /\bwalk\b/.test(bBlock) && !/\bwave\b/.test(bBlock)
    && /B "信送到了。"/.test(mk) && /A "快进屋。"/.test(mk),
    'WP20-8d 宏层：A 只有 point，B 只有 nod+walk，无伪造挥手/双人离去；字幕仍 B/A',
    '\n' + mk);
}

// ── WP20-9 seek 快进后走/跑角色仍贴地（surfaceY），不再沉到 y=0 ─────────
{
  const mkChar = (withRefresh) => {
    const char = {
      groundY: 16,
      group: { position: { x: 4, y: 16, z: 0 } },
      setFacing() {},
      stopWalking() {},
    };
    if (withRefresh) char.refreshGround = function () { this.groundY = 16; this.group.position.y = 16; };
    return char;
  };
  const mkTl = (char) => new Timeline({ surfaceY: 16, characterMgr: { get: () => char } });
  const ev = [{ time: 6.2, action: { type: 'character_run', id: 'B', path: [[4, 0, 0], [1, 0, 0]], speed: 5, duration: 0.6 } }];
  const c1 = mkChar(true); mkTl(c1)._fastForwardContinuous(ev, 9.2);
  const c2 = mkChar(false); mkTl(c2)._fastForwardContinuous(ev, 9.2);
  ok(c1.group.position.x === 1 && c1.group.position.y === 16 && c2.group.position.x === 1 && c2.group.position.y === 16,
    'WP20-9 seek 快进执行走/跑事件后角色按地表贴地（surfaceY=16），不沉到 y=0 导致后续镜头拍空',
    JSON.stringify({ withRefresh: c1.group.position, fallback: c2.group.position }));
}

// ── WP20-9b seek 后静态 cut/覆盖镜按角色快进后的实时位置重新构图 ─────────
{
  const hardCuts = [];
  const charB = { groundY: 16, group: { position: { x: 1, y: 16, z: 0 } }, refreshGround() {}, setFacing() {}, stopWalking() {} };
  const charA = { groundY: 16, group: { position: { x: -4, y: 16, z: 0 } } };
  const tl = new Timeline({
    surfaceY: 16,
    characterMgr: { get: (id) => (id === 'B' ? charB : charA), characters: new Map() },
    camera: { aspect: 16 / 9 },
    cameraCtrl: { hardCut(pos, lookAt, fov) { hardCuts.push({ pos: [...pos], lookAt: [...lookAt], fov }); }, _fastForwardToEnd() {}, seekAnchorSlide() {}, setShake() {} },
    evaluateCopyValidity: () => ({ ok: true }),
  });
  tl._fastForwardContinuous([
    { time: 6.2, action: { type: 'character_run', id: 'B', path: [[4, 0, 0], [1, 0, 0]], speed: 5, duration: 0.6 } },
    { time: 8.6, action: { type: 'camera_cut', time: 8.6, subject: 'B', shotType: 'OTS_CLOSE', anchor: 'head', copyOf: 'n004', lane: 1 } },
  ], 9.6);
  ok(hardCuts.length === 1 && charB.group.position.x === 1 && charB.group.position.y === 16
    && Math.abs(hardCuts[0].pos[0] - 1) < 0.01,
    'WP20-9b seek 结束按快进后的 B(x=1,y=16) 重算静态覆盖镜机位，不再沿用出生点 x=4 拍空',
    JSON.stringify({ hardCuts, b: charB.group.position }));
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);