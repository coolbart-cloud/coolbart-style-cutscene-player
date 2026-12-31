/**
 * P-w16-d-macro-exit-contract — WP16-D 转换出口宏合同、共享后处理执行器与入口收口。
 *
 * 判定意图（对应工单 §7）：
 *   A 合同与 profile 单一真源：schema/冻结、每个 profile 以 normalize-scene-type 开头、post-lint 收尾；
 *     api-ir 含三步+四步，api-llm/api-fallback/local 含各自必需步骤；
 *     validateMacroExitSteps 能识别步骤乱序/失败/非法跳过。
 *   B 同一结构化分镜四入口同源收敛：
 *     local 2→3（storyboard_to_macro）、local 1→3（story_to_macro）、API IR（runMacroIrPipeline mock LLM）、
 *     CLI `node cli.mjs macro <fixture>` 均产出通过 validateMacroExitContract 的宏，且 CLI 输出与 local 2→3 逐字节一致；
 *     1→3 与 2→3 夹具故事收敛为同一宏文本；API IR 契约 profile=api-ir。
 *   C 合同负例与边界：
 *     重复 nid → macro-nid-duplicate；缺 nid → macro-nid-missing；group 缺 convergeId → macro-convergeid-missing；
 *     copyOf 悬空 → macro-copyof-unresolved；无场景 → scene-type-missing；lint 失败 → macro-lint-error；
 *     旁白说话人被豁免、不可映射标签降级为 warning 不计失败；
 *     文本别名 grassland 在 normalize-scene-type 步改写为 plains；steps 轨迹乱序 → macro-exit-step-order-mismatch。
 *   D 入口收口静态锚：
 *     5 个入口（local 2→3、local 1→3、api-ir 管线、server LLM/降级链）全部委派唯一执行器；
 *     game.js 死方法/裸 storyboardToMacroText import 已删除；cli.mjs macro 子命令走 local 门面并保留失败出口合同文案。
 *
 * sideEffect: none。纯 Node 离线（spawnSync 只在系统临时目录写夹具，不碰项目文件）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  MACRO_EXIT_CONTRACT_SCHEMA,
  MACRO_EXIT_PROFILES,
  validateMacroExitContract,
  validateMacroExitSteps,
  runMacroExitPostProcess,
} from '../js/converters/macro-exit-contract.mjs?v=202612292140';
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';
import { storyboard_to_macro } from '../js/converters/local/storyboard_to_macro.js?v=202612292140';
import { story_to_macro } from '../js/converters/local/story_to_macro.js?v=202612292140';
import { runMacroIrPipeline } from '../js/converters/macro-ir-pipeline.js?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => {
  if (cond) { passN++; console.log('  ✓ ' + m); }
  else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); }
};
const codesOf = (v, severity) => [...new Set(v.violations.filter((x) => x.severity === severity).map((x) => x.code))];
const errCodes = (v) => codesOf(v, 'error');

console.log('A. 合同 schema / profile 单一真源 / steps 校验');
{
  ok(MACRO_EXIT_CONTRACT_SCHEMA === 'voxel.macro-exit-contract/v1', 'A1 schema 常量为 voxel.macro-exit-contract/v1');
  const names = Object.keys(MACRO_EXIT_PROFILES || {});
  const expectedProfiles = ['local-storyboard', 'local-story', 'api-ir', 'api-llm', 'api-fallback'];
  ok(expectedProfiles.every((p) => names.includes(p)), 'A2 五个入口 profile 均有定义', names.join(','));
  ok(names.every((p) => Array.isArray(MACRO_EXIT_PROFILES[p]) && MACRO_EXIT_PROFILES[p].length >= 8
    && MACRO_EXIT_PROFILES[p][0] === 'normalize-scene-type'
    && MACRO_EXIT_PROFILES[p][MACRO_EXIT_PROFILES[p].length - 1] === 'post-lint'),
    'A3 每个 profile 以 normalize-scene-type 开头、post-lint 收尾');
  ok(names.every((p) => new Set(MACRO_EXIT_PROFILES[p]).size === MACRO_EXIT_PROFILES[p].length),
    'A4 每个 profile 内步骤不重复（顺序表无歧义）');
  const core = ['dialogue-carriers', 'annotate-nids', 'inject-group-copies', 'camera-coverage', 'orphan-lanes', 'auto-follow-walk-cuts', 'retime-lane-durations', 'extreme-wide-framing'];
  ok(core.every((s) => MACRO_EXIT_PROFILES['local-storyboard'].includes(s) && MACRO_EXIT_PROFILES['local-story'].includes(s)),
    'A5 local 两 profile 含对白承载/机位覆盖/孤lane/四步');
  ok(['annotate-nids', 'inject-group-copies', 'camera-coverage', 'default-anchors', 'auto-follow-walk-cuts', 'retime-lane-durations', 'extreme-wide-framing']
    .every((s) => MACRO_EXIT_PROFILES['api-ir'].includes(s)), 'A6 api-ir 含锚点回填 + nid/group/覆盖 + 四步');
  ok(['dialogue-carriers', 'default-anchors', 'auto-follow-walk-cuts', 'retime-lane-durations', 'extreme-wide-framing']
    .every((s) => MACRO_EXIT_PROFILES['api-llm'].includes(s) && MACRO_EXIT_PROFILES['api-fallback'].includes(s)),
    'A7 api-llm 与 api-fallback 同形（对白承载 + 默认锚点 + 四步）');

  const good = MACRO_EXIT_PROFILES['api-llm'].map((name) => ({ name, status: 'done' }));
  const gv = validateMacroExitSteps(good, 'api-llm');
  ok(Array.isArray(gv) && gv.length === 0, 'A8 顺序完整且全 done 的步骤轨迹通过 validateMacroExitSteps（0 违规）', JSON.stringify(gv));
  const swapped = good.slice(); [swapped[1], swapped[2]] = [swapped[2], swapped[1]];
  ok(validateMacroExitSteps(swapped, 'api-llm').some((x) => x.code === 'macro-exit-step-order-mismatch'),
    'A9 步骤轨迹乱序 → macro-exit-step-order-mismatch');
  const failed = good.map((s, i) => (i === 2 ? { ...s, status: 'failed' } : s));
  ok(validateMacroExitSteps(failed, 'api-llm').some((x) => x.code === 'macro-exit-step-failed'), 'A10 步骤 status=failed → macro-exit-step-failed');
  const illegalSkip = good.map((s, i) => (i === 2 ? { ...s, status: 'skipped', reason: 'whatever' } : s));
  ok(validateMacroExitSteps(illegalSkip, 'api-llm').some((x) => x.code === 'macro-exit-step-skipped'), 'A11 非 wardrobe-disabled 原因的 skipped → macro-exit-step-skipped');
  const okSkip = MACRO_EXIT_PROFILES['api-llm'].map((name) => (name === 'dialogue-carriers'
    ? { name, status: 'skipped', reason: 'wardrobe-disabled' } : { name, status: 'done' }));
  ok(validateMacroExitSteps(okSkip, 'api-llm').length === 0, 'A12 唯一允许的 skip 原因 wardrobe-disabled 放行');
  ok(validateMacroExitSteps(good, 'no-such-profile').some((x) => x.code === 'macro-exit-profile-unknown'),
    'A13 未知 profile → macro-exit-profile-unknown');
}

const STORY = 'A和B在平原上对峙。两人挥手。镜头特写他的眼睛。两人告别离去。A上前阻拦。';
const STRUCTURED = '[场景]\ntype=plains\n\n[人物A]\nskin=hero\npos=-4,15,0\n\n[人物B]\nskin=guard\npos=4,15,0\n\n[镜头]\n0: cut shot=medium subject=A dur=4';

console.log('B. 同一分镜四入口同源收敛');
const local23 = storyboard_to_macro(story_to_storyboard(STORY).output);
const local13 = story_to_macro(STORY);
{
  ok(local23.ok === true && !!local23.exitContract && local23.exitContract.schema === MACRO_EXIT_CONTRACT_SCHEMA,
    'B1 local 2→3 成功且带 exitContract（共享 schema）', local23.errors?.join(' | '));
  ok(local23.exitContract?.profile === 'local-storyboard' && local23.exitContract?.ok === true,
    'B2 local 2→3 exitContract.profile=local-storyboard / ok=true');
  ok((local23.exitContract?.steps || []).every((s) => s.status === 'done' || s.reason === 'wardrobe-disabled'),
    'B3 local 2→3 步骤轨迹无 failed', JSON.stringify((local23.exitContract?.steps || []).filter((s) => !['done', 'skipped'].includes(s.status))));
  const v23 = validateMacroExitContract(local23.output, { profile: 'local-storyboard', steps: local23.exitContract.steps });
  ok(v23.ok === true && v23.violations.length === 0, 'B4 local 2→3 产物经 validateMacroExitContract 通过', JSON.stringify(v23.violations));

  ok(local13.ok === true && local13.exitContract?.profile === 'local-story' && local13.exitContract?.ok === true,
    'B5 local 1→3 成功且 exitContract.profile=local-story / ok=true', local13.errors?.join(' | '));
  const v13 = validateMacroExitContract(local13.output, { profile: 'local-story', steps: local13.exitContract.steps });
  ok(v13.ok === true && v13.violations.length === 0, 'B6 local 1→3 产物经出口合同通过', JSON.stringify(v13.violations));
  ok(local13.output === local23.output, 'B7 同一故事 1→3 与 2→3 收敛为逐字节相同的宏文本');

  const structuredLocal = storyboard_to_macro(STRUCTURED);
  ok(structuredLocal.ok === true && /\b0: cut shot=medium subject=A dur=4\b/.test(structuredLocal.output),
    'B8 结构化五区块夹具经 local 2→3 保留主镜头行（dur=4 未被四步篡改）');
}

// API IR（mock LLM 返回合法 IR）：同一结构化分镜走确定性后处理出口
let apiRes = null;
try {
  apiRes = await runMacroIrPipeline({
    storyboard: STRUCTURED,
    maxRepairRounds: 1,
    llmInvoke: async () => JSON.stringify({
      scene: { type: 'plains' },
      camera: [{ time: 0, type: 'cut', shotType: 'medium', subject: 'A', duration: 4, support: 'locked_off' }],
      characters: [
        { skin: 'hero', position: [-4, 15, 0], actions: [{ time: 1, type: 'talk', duration: 2 }] },
        { skin: 'guard', position: [4, 15, 0], actions: [] },
      ],
      subtitles: [{ time: 1, speaker: 'A', text: '你好，老朋友。' }],
      dependencies: [], effects: [],
    }),
  });
} catch (e) { apiRes = { ok: false, thrown: String(e && e.message || e) }; }
{
  ok(apiRes.ok === true, 'B9 API IR 管线 mock LLM 收敛 ok=true', apiRes.thrown || JSON.stringify(apiRes.conformanceViolations || []).slice(0, 200));
  ok(apiRes.exitContract?.profile === 'api-ir' && apiRes.exitContract?.ok === true,
    'B10 API IR exitContract.profile=api-ir / ok=true', JSON.stringify(apiRes.exitContract));
  const vApi = validateMacroExitContract(apiRes.macroText || '', { profile: 'api-ir', steps: apiRes.exitContract?.steps || [] });
  ok(vApi.ok === true && vApi.violations.length === 0, 'B11 API IR 宏文本经出口合同通过', JSON.stringify(vApi.violations));
  const sc = apiRes.sceneType ?? (apiRes.macroText || '').match(/type=([a-z_]+)/)?.[1];
  ok(sc === 'plains' || /type=plains/.test(apiRes.macroText || ''), 'B12 API IR 宏场景类型为 plains', String(sc));
}

// CLI macro 子命令：同源走 local storyboard_to_macro 门面
{
  const tmpGood = path.join(os.tmpdir(), `wp16d-cli-good-${process.pid}.txt`);
  const tmpBad = path.join(os.tmpdir(), `wp16d-cli-bad-${process.pid}.txt`);
  fs.writeFileSync(tmpGood, STRUCTURED, 'utf8');
  fs.writeFileSync(tmpBad, '这不是分镜，随便一段文字。', 'utf8');
  const cli = spawnSync(process.execPath, ['cli.mjs', 'macro', tmpGood], { cwd: ROOT, encoding: 'utf8' });
  const localS = storyboard_to_macro(STRUCTURED);
  ok(cli.status === 0 && cli.stdout.trimEnd() === localS.output.trimEnd(),
    'B13 CLI macro 成功：退出码 0 且 stdout 与 local 2→3 产物逐字节一致',
    `code=${cli.status} stderr=${String(cli.stderr || '').slice(0, 120)}`);
  const cliBad = spawnSync(process.execPath, ['cli.mjs', 'macro', tmpBad], { cwd: ROOT, encoding: 'utf8' });
  ok(cliBad.status === 1 && cliBad.stdout.length === 0 && /出口合同未通过/.test(String(cliBad.stderr || '')),
    'B14 CLI macro 失败：退出码 1、无 stdout 泄漏、stderr 带出口合同未通过文案',
    `code=${cliBad.status} stderr=${String(cliBad.stderr || '').replace(/\n/g, '|').slice(0, 120)}`);
  fs.rmSync(tmpGood, { force: true });
  fs.rmSync(tmpBad, { force: true });
}

console.log('C. 合同负例与边界');
{
  const base = '[场景]\ntype=plains\n\n[镜头]\n0: cut shot=medium subject=A dur=2\n\n[人物A]\nskin=hero\npos=-4,15,0\n0: nod nid=n001 dur=1\n1: wave nid=n002 dur=1\n';
  const ck = (text, opts = {}) => validateMacroExitContract(text, { profile: 'local-storyboard', ...opts });
  ok(ck(base).ok === true, 'C0 合法基线宏通过合同', JSON.stringify(ck(base).violations));
  ok(errCodes(ck(base.replace('1: wave nid=n002', '1: wave nid=n001'))).includes('macro-nid-duplicate'),
    'C1 重复动作 nodeId → macro-nid-duplicate');
  ok(errCodes(ck(base.replace('1: wave nid=n002', '1: wave'))).includes('macro-nid-missing'),
    'C2 动作缺 nodeId → macro-nid-missing');
  ok(errCodes(ck('[场景]\ntype=plains\n\n[镜头]\n0: group group=A,B subjects=A,B radius=8 dur=2\n\n[人物A]\nskin=hero\npos=-4,15,0\n0: nod nid=n001 dur=1\n'))
    .includes('macro-convergeid-missing'), 'C3 group 镜头缺 convergeId → macro-convergeid-missing');
  ok(errCodes(ck(base.replace('0: cut shot=medium subject=A dur=2', '0: cut shot=medium subject=A dur=2\n1: cut shot=close subject=A dur=1 copyOf=n009 lane=1')))
    .includes('macro-copyof-unresolved'), 'C4 copyOf 指向不存在 nid → macro-copyof-unresolved');
  ok(errCodes(ck('[镜头]\n0: cut shot=medium subject=A dur=2\n\n[人物A]\nskin=hero\npos=-4,15,0\n0: nod nid=n001 dur=1\n'))
    .includes('scene-type-missing'), 'C5 缺 [场景] → scene-type-missing');
  ok(errCodes(ck(base.replace('0: cut shot=medium subject=A dur=2', '0: cut shot=bogus subject=A dur=2'))).includes('macro-lint-error'),
    'C6 语法非法（shot 非法值）→ macro-lint-error');

  const narrator = ck(base + '\n[字幕]\n0.5: 旁白 "很久以前" dur=1\n');
  ok(narrator.ok === true && errCodes(narrator).length === 0, 'C7 旁白说话人豁免，不计 error', JSON.stringify(errCodes(narrator)));
  const labelText = base.replace('[人物A]\nskin=hero\npos=-4,15,0\n0: nod nid=n001 dur=1\n1: wave nid=n002 dur=1\n',
    '[人物A]\nskin=hero\nname=英雄\npos=-4,15,0\n0.5: talk nid=n001 dur=1\n') + '\n[字幕]\n0.5: 英雄 "你好" dur=1\n';
  const label = ck(labelText);
  ok(label.ok === true && codesOf(label, 'warning').includes('subtitle-speaker-label-passthrough'),
    'C8 不可映射的说话人标签降级为 warning（不计 error）', JSON.stringify([errCodes(label), codesOf(label, 'warning')]));

  const grass = runMacroExitPostProcess('[场景]\ntype=grassland\n\n[镜头]\n0: cut shot=medium subject=A dur=2\n\n[人物A]\nskin=hero\npos=-4,15,0\n0: nod nid=n001 dur=1\n', { profile: 'local-storyboard' });
  ok(/type=plains/.test(grass.text) && !/type=grassland/.test(grass.text)
    && grass.steps[0]?.name === 'normalize-scene-type' && grass.steps[0]?.status === 'done',
    'C9 场景别名 grassland 在 normalize-scene-type 步规范为 plains', grass.text.split('\n').slice(0, 2).join('|'));

  const badSteps = ck(base, { steps: [{ name: 'post-lint', status: 'done' }, { name: 'normalize-scene-type', status: 'done' }] });
  ok(badSteps.ok === false && badSteps.violations.some((x) => x.code === 'macro-exit-step-order-mismatch'),
    'C10 validateMacroExitContract 透读 steps 乱序 → macro-exit-step-order-mismatch');
}

console.log('D. 入口收口静态锚');
{
  const exits = [
    ['local 2→3', 'js/converters/local/storyboard_to_macro.js', /runMacroExitPostProcess\(output,\s*\{[\s\S]{0,160}?profile:\s*'local-storyboard'/],
    ['local 1→3', 'js/converters/local/story_to_macro.js', /runMacroExitPostProcess\(leg2\.stdout \|\| '',\s*\{[\s\S]{0,160}?profile:\s*'local-story'/],
    ['api-ir 管线', 'js/converters/macro-ir-pipeline.js', /runMacroExitPostProcess\(macroText,\s*\{[\s\S]{0,120}?profile:\s*'api-ir'/],
    ['server LLM 链', 'server.mjs', /runMacroExitPostProcess\(finalOutput,\s*\{\s*profile:\s*'api-llm'\s*\}\)/],
    ['server 降级链', 'server.mjs', /runMacroExitPostProcess\(output,\s*\{\s*profile:\s*'api-fallback'\s*\}\)/],
  ];
  for (const [label, file, re] of exits) {
    const src = read(file);
    ok(re.test(src), `D1 ${label} 委派共享执行器（${file}）`);
  }
  const pipe = read('js/converters/macro-ir-pipeline.js');
  ok(pipe.includes('exitContract'), 'D2 api-ir 管线把 exitContract 带入结果并可进修复轮');
  const srv = read('server.mjs');
  ok(/import\s*\{[^}]*runMacroExitPostProcess[^}]*\}\s*from\s*'\.\/js\/converters\/macro-exit-contract\.mjs/.test(srv),
    'D3 server.mjs 顶部静态 import 执行器');
  ok(srv.includes('exitContract'), 'D4 server.mjs 两链返回带 exitContract（降级失败保留原产物语义）');

  const game = read('js/game.js');
  ok(!/_convertStoryboardToMacro\s*\(/.test(game), 'D5 game.js 死方法 _convertStoryboardToMacro 已删除');
  ok(!/^import[^\n]*storyboardToMacroText/m.test(game) && !/storyboardToMacroText\s*\(/.test(game),
    'D6 game.js 不再 import/调用裸 storyboardToMacroText');

  const cli = read('cli.mjs');
  ok(/import\s*\{[^}]*storyboard_to_macro as storyboardToMacroExit[^}]*\}\s*from\s*'\.\/js\/converters\/local\/storyboard_to_macro\.js/.test(cli),
    'D7 cli.mjs 引入 local 门面 storyboardToMacroExit');
  ok(/case 'macro':\s*\{[\s\S]{0,260}?storyboardToMacroExit\(readInput\(src\)\)/.test(cli) && !/storyboardToMacroText\s*\(/.test(cli),
    'D8 cli.mjs macro 子命令走 local 门面且不再调用裸 storyboardToMacroText');
  ok(/出口合同未通过/.test(cli), 'D9 cli.mjs 失败分支保留出口合同提示文案');
}

console.log(`\nP-w16-d-macro-exit-contract：${passN}/${passN + failN}` + (failN ? `　红 ${failN}` : '　全绿'));
process.exit(failN ? 1 : 0);