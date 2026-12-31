#!/usr/bin/env node
/**
 * P317-gait-gender-four-links.mjs — 2026-12-29
 * 男女步态四环节追溯闭环判据（离线）：
 *   L 本地 1→2（分镜头 cast-looks 头）→ 本地 2→3 / 本地 1→3：女角色写 body=female；
 *   A API 1→2 分镜文本携带 # cast-looks 头 → 本地 2→3、API 2→3（独立/带 castCharacters）均写 body=female；
 *   P 12 个场景预设中 4 个含女性线索的预设（A/C）已写 body=female 并同步 characters[].body，其余 8 个保持缺省；
 *   D 作者手册第 6 节新增 H1 性别/素体/步态条目；
 *   S cut-player syncCharBody 在异步 attachBody 之前同步写 ch.gait（播放态首段 walk 选女步态的静态守门）。
 *
 * 用法：node 判据/P317-gait-gender-four-links.mjs
 */
import path from 'node:path';
import { readFileSync } from 'node:fs';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

const { story_to_storyboard } = await import('../js/converters/local/story_to_storyboard.js?v=202612292140');
const { storyboard_to_macro } = await import('../js/converters/local/storyboard_to_macro.js?v=202612292140');
const { story_to_macro } = await import('../js/converters/local/story_to_macro.js?v=202612292140');
const { runStoryboardIrPipeline } = await import('../js/converters/storyboard-ir-pipeline.js?v=202612292140');
const { runMacroIrPipeline } = await import('../js/converters/macro-ir-pipeline.js?v=202612292140');
const { runStoryToMacroPipeline } = await import('../js/converters/story-to-macro-pipeline.js?v=202612292140');
const { loadPreset } = await import('../js/presets/index.mjs?v=202612292140');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, detail) {
  if (cond) { pass++; console.log('  ok  ' + label); }
  else { fail++; fails.push(label + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}
const identityOf = (macro, id) => {
  const m = macro.match(new RegExp(`\\[人物${id}\\][^\\n]*\\n([^\\n]+)`));
  return m ? m[1] : '';
};
const bodyTokens = (line) => (line.match(/\bbody=([a-z]+)/g) || []);
const story = '年轻的女医生林医生走进房间，她对老兵点头。老兵握紧枪。';

console.log('\n[L] 本地 1→2→2→3 与 1→3');
let localSb = '';
{
  const r1 = story_to_storyboard(story);
  localSb = r1.output || '';
  const head = localSb.split('\n')[0] || '';
  ok(/^# cast-looks:/.test(head) && /A gender=f/.test(head), '本地 1→2 输出首行带 # cast-looks 且 A gender=f', head);
  ok(/B gender=m/.test(head), '本地 1→2 cast-looks 同时记录 B gender=m', head);
  const r2 = storyboard_to_macro(localSb);
  const out = r2.output || '';
  const a = identityOf(out, 'A');
  const b = identityOf(out, 'B');
  ok(/skin=doctor_f_young_\d+/.test(a) && bodyTokens(a).includes('body=female') && bodyTokens(a).length === 1, '本地 2→3 A 落女医生皮肤并唯一写 body=female', a);
  ok(bodyTokens(b).length === 0, '本地 2→3 B（男）不写 body', b);
  const full = story_to_macro(story).output || '';
  const a3 = identityOf(full, 'A');
  ok(bodyTokens(a3).includes('body=female') && /garment=mc outfit=0/.test(a3), '本地 1→3 全链 A 写 body=female 且成对 MC 服装', a3);
}

console.log('\n[A] API 1→2 → 本地 2→3 / API 2→3 / API 1→3');
let apiSb = '';
let apiCharIR = null;
{
  const beat = {
    scene: { mood: '紧张', time: '白天', type: 'castle' },
    characters: [
      { name: '林医生', skin: 'hero', pos: [-4, 15, 0], looks: { gender: 'f', age: 'young', role: 'doctor' } },
      { name: '老兵', skin: 'guard', pos: [4, 15, 0], looks: { gender: 'm', age: 'elder', role: 'knight' } },
    ],
    beats: [{ at: 0, emotion: 'calm', intensity: 0.5 }],
    visualContract: { palette: '冷色' },
    shotNotes: [{ at: 0, note: '建立大厅' }],
  };
  const plan = {
    shots: [{ at: 0, beatIndex: 0, cameraType: 'cut', shotType: 'wide', subject: 'A', dur: 2 }],
    actions: [{ charIndex: 0, at: 0, actionType: 'wave', dur: 2 }],
    subtitles: [],
  };
  const irPromptLog = [];
  const api12 = await runStoryboardIrPipeline({
    story: '年轻的女医生林医生向老兵挥手。',
    maxRepairRounds: 1,
    llmInvoke: async (system, user) => {
      irPromptLog.push(String(system || '') + '\n' + String(user || ''));
      if (system.includes('故事分析器')) return JSON.stringify(beat);
      if (system.includes('镜头规划器')) return JSON.stringify(plan);
      return '{}';
    },
  });
  apiSb = api12.storyboardText || '';
  apiCharIR = (api12.ir && api12.ir.characters) || null;
  ok(api12.ok === true, 'API 1→2 mock 管线成功', (api12.errors || []).join(';'));
  const head = apiSb.split('\n')[0] || '';
  ok(/^# cast-looks: A gender=f;age=young;role=doctor/.test(head), 'API 1→2 分镜文本首行前置 # cast-looks 且 A 资料完整', head);
  ok(/\| B gender=m;age=elder;role=knight/.test(head), 'API 1→2 cast-looks 同时携带 B gender=m', head);
  ok(irPromptLog.some((s) => /looks/.test(s) && /gender/.test(s) && /doctor/.test(s)), 'API 1→2 beat 提示词含 looks/gender/role 契约');

  const localFromApi = storyboard_to_macro(apiSb).output || '';
  const la = identityOf(localFromApi, 'A');
  const lb = identityOf(localFromApi, 'B');
  ok(/doctor_f_young_\d+/.test(la) && bodyTokens(la).includes('body=female'), 'API 1→2 文本交本地 2→3：A 写 body=female', la);
  ok(bodyTokens(lb).length === 0, 'API 1→2 文本交本地 2→3：B 不写 body', lb);

  const macroIR = {
    scene: { type: 'castle' },
    camera: [{ time: 0, type: 'cut', shotType: 'MEDIUM', subject: 'A', duration: 3 }],
    characters: [
      { skin: 'hero', position: [-4, 15, 0], actions: [{ time: 0.4, type: 'wave', duration: 2.33 }] },
      { skin: 'guard', position: [4, 15, 0], actions: [{ time: 0.4, type: 'nod', duration: 1 }] },
    ],
    subtitles: [],
  };
  const api23 = await runMacroIrPipeline({
    storyboard: apiSb, maxRepairRounds: 1,
    llmInvoke: async () => JSON.stringify(macroIR),
  });
  ok(api23.ok === true, 'API 2→3（独立、不传 castCharacters）mock 管线成功', (api23.errors || []).join(';'));
  const m23a = identityOf(api23.macroText || '', 'A');
  const m23b = identityOf(api23.macroText || '', 'B');
  ok(/doctor_f_young_\d+/.test(m23a) && bodyTokens(m23a).includes('body=female'), 'API 2→3 独立从分镜头解析性别并写 body=female', m23a);
  ok(bodyTokens(m23b).length === 0, 'API 2→3 独立 B 不写 body', m23b);

  const api23c = await runMacroIrPipeline({
    storyboard: apiSb, maxRepairRounds: 1, castCharacters: apiCharIR,
    llmInvoke: async () => JSON.stringify(macroIR),
  });
  ok(api23c.ok === true && bodyTokens(identityOf(api23c.macroText || '', 'A')).includes('body=female'),
    'API 2→3 带 castCharacters（1→3 交接）仍写 body=female', identityOf(api23c.macroText || '', 'A'));

  const chained = await runStoryToMacroPipeline({
    story: '年轻的女医生林医生在城堡大厅向守卫挥手。',
    maxSbRepairRounds: 1, maxMacroRepairRounds: 1,
    llmInvoke: async (system) => {
      if (system.includes('故事分析器')) {
        return JSON.stringify({
          scene: { mood: '紧张', time: '白天', type: 'castle' },
          characters: [{ name: '林医生', skin: 'hero', pos: [-4, 15, 0], looks: { gender: 'f', age: 'young', role: 'doctor' } }],
          beats: [{ at: 0, emotion: 'calm', intensity: 0.5 }],
          visualContract: { palette: '冷色' },
          shotNotes: [{ at: 0, note: '建立大厅' }],
        });
      }
      if (system.includes('镜头规划器')) {
        return JSON.stringify({
          shots: [{ at: 0, beatIndex: 0, cameraType: 'cut', shotType: 'wide', subject: 'A', dur: 2 }],
          actions: [{ charIndex: 0, at: 0, actionType: 'wave', dur: 2 }],
          subtitles: [],
        });
      }
      return JSON.stringify(macroIR);
    },
  });
  ok(chained.ok === true, 'API 1→3 mock 串联成功', (chained.errors || []).join(';'));
  const ca = identityOf(chained.macroText || '', 'A');
  ok(/doctor_f_young_\d+/.test(ca) && bodyTokens(ca).includes('body=female') && /garment=mc outfit=0/.test(ca),
    'API 1→3 宏 A 继承 looks 性别写 body=female 且成对服装', ca);
  ok(!/body=female/.test(chained.macroText || '') || !bodyTokens(ca).includes('body=male'), 'API 1→3 A 无 body=male 冲突', ca);
}

console.log('\n[P] 12 个场景预设的男女身份宏');
const femalePresets = {
  hallSpar30: { id: 'A', skin: 'hero' },
  snowRidge40: { id: 'C', skin: 'villager' },
  snowPlatform35: { id: 'A', skin: 'hero' },
  rainGrove45: { id: 'C', skin: 'villager' },
};
const allIds = ['cliffDuel25', 'arenaFinale30', 'hallSpar30', 'duskPressure30', 'dimStorehouse38', 'rainLane35', 'corridorAmbush35', 'snowRidge40', 'mudTrial36', 'snowPlatform35', 'rainGrove45', 'rainDuel40'];
{
  for (const [pid, spec] of Object.entries(femalePresets)) {
    const p = await loadPreset(pid);
    const line = identityOf(p.macro || '', spec.id);
    ok(bodyTokens(line).includes('body=female') && bodyTokens(line).length === 1, `${pid} 宏角色 ${spec.id} 写 body=female`, line);
    ok(new RegExp(`skin=${spec.skin} `).test(line), `${pid} 角色 ${spec.id} 保留原 skin=${spec.skin}`, line);
    const c = (p.characters || []).find((x) => x.id === spec.id || x.slot === spec.id || x.name === spec.id);
    const cp = (p.characters || []).find((x) => x.body === 'female');
    ok(!!cp && (!c || c.body === 'female'), `${pid} characters[] 同步 body="female"`, JSON.stringify((p.characters || []).map((x) => ({ id: x.id, body: x.body }))));
  }
  let othersOk = 0, othersLoaded = 0, bad = [];
  for (const pid of allIds) {
    if (femalePresets[pid]) continue;
    const p = await loadPreset(pid);
    if (p && p.macro) othersLoaded++;
    const hasFemale = /body=female/.test(p.macro || '') || (p.characters || []).some((c) => c.body === 'female' || c.body === 'male');
    if (!hasFemale) othersOk++; else bad.push(pid);
  }
  ok(othersLoaded === 8, '其余 8 个预设均可正常加载', `loaded=${othersLoaded}`);
  ok(othersOk === 8, '其余 8 个预设不写 body=female（保持缺省男步态/U 类外观）', bad.join(','));
  const hp = await loadPreset('hallSpar30');
  ok((hp.characters || []).find((x) => x.id === 'A' || x.name === 'A' || x.slot === 'A')?.body === 'female', 'hallSpar30 角色 A 的 characters[].body 为 female', JSON.stringify(hp.characters?.[0]));
}

console.log('\n[D] 作者手册第 6 节 H1 条目');
{
  const html = read('docs/macro-author-guide.html');
  ok(/<h3>H\. 性别、素体与步态/.test(html), '作者手册章节标题 H 已存在');
  ok(/<span class="no">H1<\/span>/.test(html) && /body=female/.test(html), 'H1 条目存在并写明 body=female');
  ok(/walking_female/.test(html) && /cast-looks/.test(html), 'H1 说明 walking_female 路由与 cast-looks 转换链');
  ok(/body=male/.test(html) && /UAL 黄体/.test(html), 'H1 提醒 body=male 是 UAL 黄体而非普通男步态开关');
}

console.log('\n[S] 播放态首段步态同步守门（静态）');
{
  const html = read('cut-player.html');
  const i = html.indexOf('function syncCharBody(ch, want)');
  const gaitAt = html.indexOf("ch.gait = (want === 'female') ? 'female' : 'male';", i);
  const kindAt = html.indexOf('if (ch.__cpBodyKind === want) return;', i);
  const attachAt = html.indexOf('attachBody(ch, want).then', i);
  ok(i > 0 && gaitAt > i, 'syncCharBody 内存在按 want 同步写 ch.gait 的语句');
  ok(gaitAt > 0 && kindAt > gaitAt && attachAt > gaitAt, 'ch.gait 同步赋值位于 __cpBodyKind 早退与异步 attachBody 之前');
  const chars = read('js/characters.js');
  ok(/walking_female/.test(chars) && /this\.gait\s*===\s*'female'/.test(chars), 'characters.js 的 walkAlong 仍按 gait 路由 walking_female');
}

console.log('\n────────────────────────');
console.log(`通过 ${pass} / 失败 ${fail}`);
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);