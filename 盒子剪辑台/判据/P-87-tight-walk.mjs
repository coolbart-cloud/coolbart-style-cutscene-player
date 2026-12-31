/**
 * P-87-tight-walk.mjs — 过肩近景走位判据（第87轮）。
 *
 * 守：显式 OTS_CLOSE（过肩近景）且双人间距 > GAP_MAX(3) 时，生成层插两条对称收敛
 * walk（终点间距 GAP_TARGET=2.5，walk 结束于 cut 前——执行层按实时位置取景）。
 * 位置追踪保守：自时间 0 起任一位移动作痕迹（walk/run/fly/leap/slide/jump/pos=）
 * ⇒ 该人物位置永久未知 ⇒ 宁可不插，不插错路径。
 * 单源：SCENE_SPAWN（人物段 pos= 单一真源，composeMacroText 与 normalize 补位共用）。
 * 病灶：对话场景生成层初始间距恒 8（:2308/:2312 字面量）⇒ 每个过肩近景都撞 18°
 * 下钳（第86轮 A6/C5）——用户裁决：选正反打必须触发角色走位，不靠焦段硬凑。
 *
 * sideEffect: none。纯 Node 离线。D 组零回归用改前备份复制为临时 .mjs 导入（用完即删）。
 */
import { existsSync, copyFileSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { planOtsCloseWalk, SCENE_SPAWN, OTS_TIGHT_WALK } from '../js/translation-agent.js?v=202612292140';
import { storyToStoryboard, storyboardToMacro } from '../js/translation-agent.js?v=202612292140';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
function ok(cond, label, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${label}${detail ? `（${detail}）` : ''}`); }
  else { fail++; console.log(`  ✗ ${label}${detail ? ` —— ${detail}` : ''}`); }
}

console.log('=== A 纯函数正向 ===');
{
  const pos = { A: SCENE_SPAWN.A.slice(), B: SCENE_SPAWN.B.slice() };
  const w = planOtsCloseWalk({
    startT: 4, charPos: pos, posKnown: { A: true, B: true },
    newRowsA: ['0: face target=B'], newRowsB: ['0: face target=A'],
  });
  ok(!!w.walkA && !!w.walkB, 'A1 干净+间距8 ⇒ 产出两条 walk');
  ok(/walk path=-4,15,0;-1\.25,15,0 speed=2$/.test(w.walkA) && /walk path=4,15,0;1\.25,15,0 speed=2$/.test(w.walkB),
    'A2 终点精确（±1.25，间距 2.5=GAP_TARGET），speed=2', `${w.walkA} | ${w.walkB}`);
  const t0a = parseFloat(w.walkA);
  ok(t0a >= 0 && t0a < 4, 'A3 时间窗合法（0 ≤ t0 < startT）', `t0=${t0a}`);
  ok(JSON.stringify(w.posA) === JSON.stringify([-1.25, 15, 0]),
    'A4 走位后位置状态更新为终点');
}
console.log('=== B 纯函数保守 ===');
{
  const pos = { A: SCENE_SPAWN.A.slice(), B: SCENE_SPAWN.B.slice() };
  const mk = (over) => planOtsCloseWalk({ startT: 4, charPos: pos, posKnown: { A: true, B: true }, ...over });
  ok(mk({ newRowsA: ['0.5: walk path=-4,15,0;-1,15,0 speed=2'], newRowsB: [] }).walkA === null
    && mk({ newRowsA: ['0.5: walk path=-4,15,0;-1,15,0 speed=2'], newRowsB: [] }).knownA === false,
    'B1 本镜新增 walk 行 ⇒ 该人物位置未知 ⇒ 不插');
  ok(mk({ newRowsA: ['1: idle pos=2,15,0'], newRowsB: [] }).knownA === false,
    'B2 本镜新增 pos= 动作 ⇒ 位置未知（fixed 发生点也是位移）');
  ok(planOtsCloseWalk({ startT: 4, charPos: pos, posKnown: { A: false, B: true }, newRowsA: [], newRowsB: [] }).walkA === null
    && planOtsCloseWalk({ startT: 4, charPos: pos, posKnown: { A: true, B: false }, newRowsA: [], newRowsB: [] }).walkB === null,
    'B3 posKnown 已未知 ⇒ 不插');
  const half = { A: [-1.25, 15, 0], B: [1.25, 15, 0] };
  ok(planOtsCloseWalk({ startT: 4, charPos: half, posKnown: { A: true, B: true }, newRowsA: [], newRowsB: [] }).walkA === null,
    'B4 间距已收敛（2.5）⇒ 不插（幂等）');
  const edge = { A: [-1.5, 15, 0], B: [1.5, 15, 0] };
  ok(planOtsCloseWalk({ startT: 4, charPos: edge, posKnown: { A: true, B: true }, newRowsA: [], newRowsB: [] }).walkA === null,
    'B5 边界 gap=GAP_MAX(3) ⇒ 不插');
  const near = { A: [-1.45, 15, 0], B: [1.45, 15, 0] };
  ok(planOtsCloseWalk({ startT: 4, charPos: near, posKnown: { A: true, B: true }, newRowsA: [], newRowsB: [] }).walkA === null,
    'B6 gap=2.9 < 上限 ⇒ 不插');
}
console.log('=== C 生成层接线 ===');
{
  const sb = '镜头1 (0-4s)：过肩近景·平视 | 距离3 | 两人对峙，A 盯着 B → 固定机位（subject=A over=B）\n'
    + '镜头2 (4-8s)：过肩近景·平视 | 距离3 | B 盯着 A → 固定机位（subject=B over=A）\n'
    + '字幕：A说你好\n字幕：B说好久不见';
  const macro = String(storyboardToMacro(sb));
  const walkRows = macro.split(/\r?\n/).filter(l => /walk path=-4,15,0;-1\.25|walk path=4,15,0;1\.25/.test(l));
  ok(walkRows.length === 2, 'C1 显式过肩近景分镜 ⇒ 产物恰含一对收敛 walk', `${walkRows.length} 条`);
  ok(/shot=ots_close subject=A over=B/.test(macro), 'C2 相机行 shot=ots_close subject/over 齐备');
  ok(walkRows.length === 0 || walkRows.every(l => parseFloat(l) < 4),
    'C3 walk 全部结束于第二镜 cut 前（时间窗）');
  const closeRows = macro.split(/\r?\n/).filter(l => /shot=ots_close/.test(l)).length;
  ok(walkRows.length === 2 && closeRows === 2,
    'C4 幂等：第二镜（已收敛）不再插 walk（2 walk 对 2 ots_close）', `walk=${walkRows.length} close=${closeRows}`);
  ok(/skin=hero pos=-4,15,0/.test(macro) && /skin=guard pos=4,15,0/.test(macro),
    'C5 人物段 pos 与 SCENE_SPAWN 同值（单源化产物不变）');
}
console.log('=== D 零回归（改前备份实跑） ===');
{
  const backup = path.join(ROOT, 'js', 'translation-agent.js.备份-第94轮前');
  const tmp = path.join(ROOT, 'js', '_tmp-baseline-p87.mjs');
  ok(existsSync(backup), 'D0 改前备份在位（js/translation-agent.js.备份-第94轮前）');
  if (existsSync(backup)) {
    writeFileSync(tmp, readFileSync(backup, 'utf8').replace(/\.\/presets\/basic\//g, '../过期/旧预设冗余-20261228/presets/basic/'), 'utf8');
    const oldM = await import(pathToFileURL(tmp).href + '?v=202612151647');
    const inputs = [];
    const pdir = (d) => path.join(ROOT, '过期/旧预设冗余-20261228/presets/', d);
    for (const dir of ['basic', 'cinematic']) {
      const { readdirSync } = await import('node:fs');
      for (const f of readdirSync(pdir(dir))) {
        if (!f.endsWith('.mjs') || f === 'index.mjs') continue;
        const mod = await import(`../过期/旧预设冗余-20261228/presets/${dir}/${f}`.replace(/\\/g, '/'));
        for (const [k, v] of Object.entries(mod)) {
          if (v && typeof v === 'object' && v.storyboard) inputs.push([`${dir}/${f}:${k}`, v.storyboard]);
        }
      }
    }
    const stories = [
      '昏暗的餐厅里，两个杀手面对面坐在餐桌旁。文森特咬了一口汉堡，抬手比划着谈论欧洲旅行。朱尔斯点点头，抬手打断他，说起昨晚做的梦。两人对视一眼，同时点头，起身离开。',
      '荒野公路上，一辆黑色轿车狂奔。突然前方窜出一只野猪，司机猛打方向盘急刹车。他爬出车窗，惊魂未定地瘫坐在地上。',
      '清晨的山谷里，雾气缓缓流动。一个旅人背着行囊走上小路，停下脚步，眺望远处的山峰。',
    ];
    const { defaultAnchorForShot } = await import('../js/cinematic-grammar.js?v=202612292140');
    // 第101轮 W2 口径：生成端不再落 subject=center（缺省落 A）并补 SHOT_DEFAULT_ANCHOR 默认锚点。
    // 零回归守卫 = 先把这两类「有意差异」归一（剥离与默认同值的 anchor= / center→A / rig 行锚点），
    // 其余逐字节仍必须相同（任何非预期改动都会留下差异）。
    const w2norm = (t) => String(t).split(/\r?\n/).map(l => {
      let x = l;
      if (/:\s*rig\b/.test(l)) x = x.replace(/\s+anchor=[\w-]+/g, '');
      else {
        const sm = l.match(/\bshot=([^\s]+)/);
        const def = sm ? defaultAnchorForShot(sm[1]) : null;
        if (def) x = x.replace(new RegExp(' anchor=' + def + '(?=\\s|$)'), '');
      }
      // ★ WP32：5 个移动防守动作合同变更（新输出带真实 dur + 规划 path/face，旧输出缺 path 或伪造 path/speed 且丢 dur）；
//   零回归比对对这类行只锁「时刻 + 动作类型」，属性差异属 WP32 有意变更。
      if (/^\s*[\d.]+:\s*(?:retreat_dodge|roll_out|dodge_weapon|dodge|backstep)\b/.test(x)) x = x.replace(/^(\s*[\d.]+:\s*(?:retreat_dodge|roll_out|dodge_weapon|dodge|backstep))\b.*$/, '$1');
      return x.replace(/\bsubject=center\b/g, 'subject=A');
    }).filter(l => !/^#/.test(l)).join('\n'); // WP32：以 # 开头的诊断注释行（如「动作窗口回压」）不属宏正文，零回归只比正文
    let same = 0; const diffs = [];
    for (const [name, sb] of inputs) {
      const a = w2norm(String(oldM.storyboardToMacro(sb)));
      const b = w2norm(String(storyboardToMacro(sb)));
      if (a === b) same++; else diffs.push(name);
    }
    // R7-E 审计换锚：13 预设继续对比改前备份；3 剧本改用 WP18-5-R 之后的冻结宏基线。
    {
      const { readFileSync } = await import('node:fs');
      const baselinePath = path.join(ROOT, '判据', '基准', 'WP18-5-R-story-macros.json');
      const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
      for (let i = 0; i < stories.length; i++) {
        let sb = String(storyToStoryboard(stories[i]) || '');
        // ★ 第96轮：剥覆盖切片标记（同 P-79 D1 口径——本判据守的是走位零波及，不是切片行为）
        sb = sb.replace(/（持续[\d.]+秒，覆盖\d+\/\d+）/g, '');
        const cur = w2norm(String(storyboardToMacro(sb)));
        const base = w2norm(String(baseline.stories[i]?.macro || ''));
        if (cur === base) same++;
        else diffs.push('剧本' + (i + 1));
      }
    }
    ok(diffs.length === 0,
      `D1 宏产物一致（W2归一后）：${same}/${inputs.length + stories.length}（13 预设 vs 改前备份 + 3 剧本 vs WP18-5-R 基线；均不含 OTS_CLOSE ⇒ 走位零波及）`,
      diffs.slice(0, 3).join(' | '));
  }
  if (existsSync(tmp)) unlinkSync(tmp);
  ok(!existsSync(tmp), 'D2 临时基线文件用完即删');
}
console.log(`\n结果：${pass} 绿 / ${fail} 红`);
if (fail > 0) process.exit(1);
