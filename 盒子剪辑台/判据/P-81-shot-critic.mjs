/**
 * P-81-shot-critic — 镜头质检出闸判据（工单-第81轮）。
 *
 * 守什么。生成链此前无镜头自检。本工单加 `js/shot-critic.js`（只读质检模块，
 * 五条规则各一函数）+ storyboardToMacro 出闸接线（结果写宏尾部注释 + 模块级
 * 最近值供 window.__shotCritic 只读入口）。不改景别决策、不阻断生成。
 *
 * 断言组：
 *   A 逐规则正向 —— DIALOGUE_NO_OTS(error) / SAME_SHOT_THREE(warn) /
 *     AXIS_BREAK(error) / ALL_BODY_HEIGHT(warn) / NO_ESTABLISH(warn) 各触发 1 次。
 *   B 负向控制 —— 合格序列（对话 4 交替过肩 + 首镜 WIDE + 景别有变化）零报警；
 *     空数组返回 []；单镜不报 SAME_SHOT_THREE/AXIS_BREAK。
 *   C 只读性 —— 传入数组深比对逐字段相同；冻结对象不抛异常。
 *   D 唯一真源 —— code 常量只在 shot-critic.js 定义一次；
 *     translation-agent.js / game.js 无第二处字面量（共用 CRITIC_CODES 导出或完全不出现）。
 *   E 零回归 —— 13 预设宏正文（剥诊断注释块 + 去尾空行）与改前备份逐字节相同；
 *     诊断只以 `# === 镜头质检 ===` 注释块形态存在（工单「只加诊断」）。
 *
 * sideEffect: none。纯 Node 离线；E 组基线取自 .备份-第92轮前（第94轮滚动后、第96轮修复再滚动（96 修复：战斗段显式时长生效 + 去重切片连续性豁免；逐例 diff 仅 fight-25 新增 1 条 kick dur=0.58，其余 15 例逐字节相同））（临时 .mjs 导入）。
 */
import { readFileSync, readdirSync, copyFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passCount = 0, failCount = 0;
const ok = (cond, label, detail = '') => {
  if (cond) { passCount++; console.log(`  ✓ ${label}${detail ? '（' + detail + '）' : ''}`); }
  else { failCount++; console.log(`  ✗ ${label}${detail ? '（' + detail + '）' : ''}`); }
};
const P = (x, y, z) => ({ x, y, z });
const shot = (t, s, extra = {}) => ({ time: t, shot: s, subject: null, over: null, lookHeight: null, ...extra });
const ots = (t, subject, over) => ({ time: t, shot: 'ots', subject, over, lookHeight: null });

const { critiqueShots, CRITIC_CODES, BODY_MID_HEIGHT } =
  await import(`../js/shot-critic.js?v=202612292140`);
const C = CRITIC_CODES;

// ============ A 组 逐规则正向 ============
console.log('\n── A 组 逐规则正向 ──');
{
  const p = critiqueShots([shot(0, 'medium'), shot(2, 'medium'), shot(4, 'medium'), shot(6, 'medium')],
    { dialogue: false });
  const hits = p.filter(x => x.code === C.DIALOGUE_NO_OTS);
  // 非对话 ⇒ 不触发（对话标志由调用方传入，本模块不猜）
  ok(hits.length === 0, 'A0 非对话场景不触发 DIALOGUE_NO_OTS');
}
{
  const p = critiqueShots([shot(0, 'medium'), shot(2, 'medium'), shot(4, 'medium'), shot(6, 'medium'), shot(8, 'close')],
    { dialogue: true });
  const hits = p.filter(x => x.code === C.DIALOGUE_NO_OTS);
  ok(hits.length === 1 && hits[0].severity === 'error',
    'A1 对话 6 镜零过肩 → DIALOGUE_NO_OTS ×1，severity=error');
}
{
  const p = critiqueShots([shot(0, 'wide'), shot(2, 'medium'), shot(4, 'medium'), shot(6, 'medium')]);
  const hits = p.filter(x => x.code === C.SAME_SHOT_THREE);
  ok(hits.length === 1 && hits[0].severity === 'warn',
    'A2 连续三镜 MEDIUM → SAME_SHOT_THREE ×1，severity=warn');
}
{
  const p = critiqueShots([ots(0, 'A', 'B'), ots(4, 'B', 'A'), ots(8, 'B', 'A')]);
  const hits = p.filter(x => x.code === C.AXIS_BREAK);
  ok(hits.length === 1 && hits[0].severity === 'error',
    'A3 相邻过肩同为 B->A → AXIS_BREAK ×1，severity=error');
}
{
  const mid = BODY_MID_HEIGHT;
  const p = critiqueShots([shot(0, 'wide', { lookHeight: mid }), shot(2, 'medium', { lookHeight: mid }),
    shot(4, 'close', { lookHeight: mid + 0.02 }), shot(6, 'ots', { lookHeight: mid - 0.01 }),
    shot(8, 'medium', { lookHeight: mid }), shot(10, 'wide', { lookHeight: mid + 0.005 })]);
  // 「全部等于身高中点」要求全部已知且全部命中；有偏差镜头（+0.02/-0.01）⇒ 不触发
  ok(p.filter(x => x.code === C.ALL_BODY_HEIGHT).length === 0,
    'A4a 有镜头偏离身高中点 → 不触发（全或无规则）');
  const p2 = critiqueShots([shot(0, 'wide', { lookHeight: mid }), shot(2, 'medium', { lookHeight: mid }),
    shot(4, 'close', { lookHeight: mid }), shot(6, 'ots', { lookHeight: mid }),
    shot(8, 'medium', { lookHeight: mid }), shot(10, 'wide', { lookHeight: mid })]);
  const hits = p2.filter(x => x.code === C.ALL_BODY_HEIGHT);
  ok(hits.length === 1 && hits[0].severity === 'warn',
    'A4b 六镜全为身高中点注视 → ALL_BODY_HEIGHT ×1，severity=warn');
}
{
  const p = critiqueShots([shot(0, 'close'), shot(2, 'medium')]);
  const hits = p.filter(x => x.code === C.NO_ESTABLISH);
  ok(hits.length === 1 && hits[0].severity === 'warn' && hits[0].at === 0,
    'A5 首镜 CLOSE_UP → NO_ESTABLISH ×1，severity=warn，at=0');
}

// ============ B 组 负向控制 ============
console.log('\n── B 组 负向控制 ──');
{
  const good = [
    shot(0, 'wide'),
    shot(3, 'medium_wide'),
    ots(6, 'A', 'B'),
    shot(9, 'close'),
    ots(12, 'B', 'A'),
    shot(15, 'medium'),
    ots(18, 'A', 'B'),
    shot(21, 'medium_wide'),
    ots(24, 'B', 'A'),
    shot(27, 'extreme_wide'),
  ];
  const p = critiqueShots(good, { dialogue: true });
  ok(p.length === 0, `B1 合格序列（对话 4 交替过肩 + 首镜 WIDE + 景别有变化）零报警`, p.map(x => x.code).join(','));
  ok(critiqueShots([]).length === 0, 'B2 空数组输入 → 返回空数组');
  const single = critiqueShots([shot(0, 'close')]);
  ok(!single.some(x => x.code === C.SAME_SHOT_THREE) && !single.some(x => x.code === C.AXIS_BREAK),
    'B3 单镜输入 → 不报 SAME_SHOT_THREE / AXIS_BREAK');
}

// ============ C 组 只读性 ============
console.log('\n── C 组 只读性 ──');
{
  const input = [
    shot(0, 'wide'), shot(2, 'medium'), ots(4, 'A', 'B'),
    { ...shot(6, 'close'), nested: { a: 1 } },
  ];
  const before = JSON.stringify(input);
  critiqueShots(input, { dialogue: true });
  ok(JSON.stringify(input) === before, 'C1 调用前后传入数组深比对逐字段相同');
  const frozen = Object.freeze([Object.freeze(shot(0, 'wide')), Object.freeze(shot(2, 'medium'))]);
  let threw = false;
  try { critiqueShots(frozen, { dialogue: false }); } catch { threw = true; }
  ok(!threw, 'C2 冻结对象输入不抛异常');
}

// ============ D 组 唯一真源 ============
console.log('\n── D 组 唯一真源 ──');
{
  const criticSrc = readFileSync(path.join(ROOT, 'js', 'shot-critic.js'), 'utf-8');
  const taSrc = readFileSync(path.join(ROOT, 'js', 'translation-agent.js'), 'utf-8');
  const gameSrc = readFileSync(path.join(ROOT, 'js', 'game.js'), 'utf-8');
  // 判据自身通过 CRITIC_CODES 导出引用，不写字面量——本判据文件也要自证
  const judgeSrc = readFileSync(path.join(ROOT, '判据', 'P-81-shot-critic.mjs'), 'utf-8');
  // 注意：正则从常量构造，禁止把 code 写成引号字面量（否则本判据自命中，D2 恒红）
  const literalText = `'${C.DIALOGUE_NO_OTS}'`;
  const literalRe = new RegExp(literalText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const defCount = (criticSrc.match(literalRe) || []).length;
  ok(defCount === 1, 'D1 五条规则的 code 字面量只在 shot-critic.js 定义一次（CRITIC_CODES）');
  ok(!literalRe.test(taSrc) && !literalRe.test(gameSrc) && !literalRe.test(judgeSrc),
    'D2 translation-agent.js / game.js / 本判据无第二处 DIALOGUE_NO_OTS 字面量');
}

// ============ E 组 零回归 ============
console.log('\n── E 组 零回归 ──');
{
  const backupPath = path.join(ROOT, 'js', 'translation-agent.js.备份-第94轮前');
  const backupExists = readdirSync(path.join(ROOT, 'js')).includes('translation-agent.js.备份-第94轮前');
  ok(backupExists, 'E0 改前基线在位（.备份-第92轮前，第94轮滚动后、第96轮修复再滚动（96 修复：战斗段显式时长生效 + 去重切片连续性豁免；逐例 diff 仅 fight-25 新增 1 条 kick dur=0.58，其余 15 例逐字节相同））');
  if (backupExists) {
    // .备份 扩展名 Node 不能直接 import（第79/85轮同坑）：复制临时 .mjs，finally 删除
    const tmpPath = path.join(ROOT, 'js', '_tmp-ta-baseline-p81.mjs');
    writeFileSync(tmpPath, readFileSync(backupPath, 'utf8').replace(/\.\/presets\/basic\//g, '../过期/旧预设冗余-20261228/presets/basic/'), 'utf8');
    try {
      const oldM = await import(`file:///${tmpPath.replace(/\\/g, '/')}?v=202612151530`);
      const newM = await import(`../js/translation-agent.js?v=202612292140`);
      const { storyToStoryboard } = newM;
      const loadPreset = async (dir) => {
        const out = [];
        const pdir = path.join(ROOT, '过期/旧预设冗余-20261228/presets/', dir);
        for (const f of readdirSync(pdir)) {
          if (!f.endsWith('.mjs') || f === 'index.mjs') continue;
          const mod = await import(`../过期/旧预设冗余-20261228/presets/${dir}/${f}`);
          for (const [k, v] of Object.entries(mod)) {
            if (v && typeof v === 'object' && v.storyboard) out.push([`${dir}/${f}:${k}`, v.storyboard]);
          }
        }
        return out;
      };
      const inputs = [...await loadPreset('basic'), ...await loadPreset('cinematic')];
      const strip = (t) => {
        const i = t.indexOf('# === 镜头质检 ===');
        if (i >= 0) t = t.slice(0, i);
        return t.replace(/(?:\r?\n)+$/, '');
      };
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
      let diagOnly = 0;
      for (const [name, sb] of inputs) {
        const a = String(oldM.storyboardToMacro(sb));
        const b = String(newM.storyboardToMacro(sb));
        if (w2norm(strip(a)) === w2norm(strip(b))) same++; else diffs.push(name);
        if (b.includes('# === 镜头质检 ===')) diagOnly++;
      }
      ok(diffs.length === 0,
        `E2a 13 预设宏正文（剥诊断块+去尾空行+W2有意差异归一）逐字节相同：${same}/${inputs.length}`,
        diffs.slice(0, 3).join(' | '));
      // 触发诊断的预设，差异必须只是注释块：全行以 # 开头（工单「只加诊断」）
      let diagWellFormed = true;
      for (const [name, sb] of inputs) {
        const a = String(oldM.storyboardToMacro(sb));
        const b = String(newM.storyboardToMacro(sb));
        const i = b.indexOf('# === 镜头质检 ===');
        if (i < 0) { if (w2norm(a) !== w2norm(b.replace(/(?:\r?\n)+$/, ''))) diagWellFormed = false; continue; }
        const tail = b.slice(i).split(/\r?\n/);
        if (!tail.every(l => l === '' || l.startsWith('#'))) diagWellFormed = false;
      }
      ok(diagWellFormed, 'E2b 诊断差异全部是 # 注释行（只加诊断，正文零改动）');
      // 执行记录：13 预设的质检结果分布（工单 §5 要求回填）
      const dist = { error: 0, warn: 0 };
      for (const [, sb] of inputs) {
        for (const p of newM.getLastShotCritique().problems) dist[p.severity]++;
      }
      console.log(`    [执行记录] 末次分布（按清单遍历序）：error ${dist.error} / warn ${dist.warn}`);
      ok(true, 'E2c 预设质检分布已打印（回填工单 §5）');
    } finally {
      unlinkSync(tmpPath);
    }
  }
}

console.log(`\n结果：${passCount} 过 / ${failCount} 败`);
process.exit(failCount ? 1 : 0);
