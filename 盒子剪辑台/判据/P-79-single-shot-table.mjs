/**
 * P-79-single-shot-table — 景别决策单表化判据（工单-第79轮）。
 *
 * 守什么。storyboardToMacro 曾有两套景别决策：第一张 = decidePhaseShot
 * （js/shot-lexicon.js，统一表）；第二张 = translation-agent.js 回退分支里的
 * 14 分支 if-else 链（中文景别字面量）+ 假「正反打」隔镜注入。铁律：同一概念
 * 不许两张表。工单-第79轮 D1 实测（2026-12-15）：13 预设 + 3 剧本经
 * storyboardToMacro，进入第二张表的次数 = 0 ⇒ 死代码 ⇒ D2.1 删除路线。
 *
 * 断言组：
 *   A 死代码判定 —— 打点计数可用；13 预设 + 3 剧本进入次数 = 0（与执行记录一致）。
 *   B 表唯一 —— 回退分支不再自持中文景别决策（退化分支只从 SHOT_LEXICON 取值）；
 *     假「正反打」注入已删除；js/** 内「正反打」只出现在已登记的词典/组合镜头名。
 *   C 负向控制 —— 在源码字符串里塞入 `shotType = '中景'`，B1 检查必须报红；
 *     恢复后转绿（内存内注入，不落盘）。
 *   D 零回归 —— 13 预设 + 3 剧本的 storyboardToMacro 宏产物与改前备份
 *     （js/translation-agent.js.备份-第94轮前，第94轮滚动后、第96轮修复再滚动（96 修复：战斗段显式时长生效 + 去重切片连续性豁免；逐例 diff 仅 fight-25 新增 1 条 kick dur=0.58，其余 15 例逐字节相同））逐字节相同。
 *
 * sideEffect: none。纯 Node 离线；不写文件、不启服务。
 * D 组依赖备份文件 js/translation-agent.js.备份-第94轮前（项目备份惯例保留，见
 * 记忆铁律「升版跳 .备份 载体」——备份目录不受升版戳改写）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passCount = 0, failCount = 0;
const ok = (cond, label, detail = '') => {
  if (cond) { passCount++; console.log(`  ✓ ${label}${detail ? '（' + detail + '）' : ''}`); }
  else { failCount++; console.log(`  ✗ ${label}${detail ? '（' + detail + '）' : ''}`); }
};

// —— B1 检查函数（可复用于 C 组内存注入）——
// 规则：源码中不允许出现「把中文景别字面量赋给决策变量」的语句
// （第二张表的形态：shotType = '中景' / shotType = '特写' …）。
// 词典位置（SHOT_VIEW_RE / LEGACY_SHOT_CN / shotNames 映射 / 注释）不在此列。
const B1_PATTERN = /\b(shotType|framingShot)\s*=\s*'(?:大远景|极远景|远景|全景|中远景|中近景|中景|近景|大特写|极特写|特写|过肩镜头|胸顶超近景)'/g;
const b1Check = (src) => (src.match(B1_PATTERN) || []).length;

const taPath = path.join(ROOT, 'js', 'translation-agent.js');
const taSrc = readFileSync(taPath, 'utf-8');

// ============ A 组 死代码判定 ============
console.log('\n── A 组 死代码判定 ──');
const { storyboardToMacro, storyToStoryboard, fallbackShotTableStats } =
  await import(`../js/translation-agent.js?v=202612292140`);

ok(fallbackShotTableStats && typeof fallbackShotTableStats === 'object'
  && 'calls' in fallbackShotTableStats && 'entered' in fallbackShotTableStats,
  'A1 打点计数可用（fallbackShotTableStats 导出且含 calls/entered）');

{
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
  const inputs = [
    ...await loadPreset('basic'), ...await loadPreset('cinematic'),
  ];
  const stories = [
    '昏暗的餐厅里，两个杀手面对面坐在餐桌旁。文森特咬了一口汉堡，抬手比划着谈论欧洲旅行。朱尔斯点点头，抬手打断他，说起昨晚做的梦。两人对视一眼，同时点头，起身离开。',
    '荒野公路上，一辆黑色轿车狂奔。突然前方窜出一只野猪，司机猛打方向盘急刹车。他爬出车窗，惊魂未定地瘫坐在地上。',
    '清晨的山谷里，雾气缓缓流动。一个旅人背着行囊走上小路，停下脚步，眺望远处的山峰。',
  ];
  const before = { calls: fallbackShotTableStats.calls, entered: fallbackShotTableStats.entered };
  for (const [, sb] of inputs) storyboardToMacro(sb);
  for (const s of stories) storyboardToMacro(String(storyToStoryboard(s) || ''));
  const enteredNow = fallbackShotTableStats.entered - before.entered;
  const callsNow = fallbackShotTableStats.calls - before.calls;
  ok(callsNow === inputs.length + stories.length,
    `A2a 打点覆盖全部输入（calls +${callsNow} = 预设 ${inputs.length} + 剧本 ${stories.length}）`);
  ok(enteredNow === 0,
    'A2b 第二张表进入次数 = 0（工单 §5 执行记录：13 预设 + 3 剧本，死代码）',
    `entered +${enteredNow}`);
}

// ============ B 组 表唯一 ============
console.log('\n── B 组 表唯一 ──');
ok(b1Check(taSrc) === 0,
  'B1 translation-agent.js 无「中文景别字面量赋给决策变量」语句（第二张表形态清零）',
  `命中 ${b1Check(taSrc)} 处`);
ok(!/trajectory = trajectory \|\| '正反打'/.test(taSrc),
  'B2a 假「正反打」隔镜注入已删除（工单 §2 D2.4）');
{
  // B2b/B3：js/**（含 lib）内「正反打」只出现在已登记位置：
  //   · translation-agent.js：CAMERA_MOVE_RE 词典 + 移动映射表 + 注释 + 组合镜头名（真过肩 F1-F4）
  //   · 其余文件：只允许注释
  const jsRoot = path.join(ROOT, 'js');
  const libRoot = path.join(ROOT, 'lib');
  const offenders = [];
  // js/presets/** 是样例语料（storyboard/macro 文本夹），不是决策逻辑，不入扫描。
  const scan = (dir, rel) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) { if (f.name !== 'presets') scan(p, rel); continue; }
      if (!/\.(mjs|js|cjs)$/.test(f.name) || f.name.includes('.备份')) continue;
      const lines = readFileSync(p, 'utf-8').split(/\r?\n/);
      lines.forEach((l, i) => {
        if (!l.includes('正反打')) return;
        const isComment = /^\s*(\/\/|\*|\/\*)/.test(l);                        // 注释/JSDoc 行
        // 已登记词典行：CAMERA_MOVE_RE / '固定机位' / 第86轮过肩拆分别名表。
        //   判据按行内容放行（表体行不含表名）：凡「正反打」与 OTS_CLOSE/OTS_WIDE
        //   同行的，都是过肩近景/全景的正式中文名登记（SHOT_ALIAS/SHOT_LEXICON 表体），
        //   不是假过肩注入。
        const isDict = /CAMERA_MOVE_RE|'固定机位'|OTS_CLOSE|OTS_WIDE/.test(l);                    // 已登记词典行
        const isComboName = /name:\s*'[^']*正反打/.test(l);                    // 真过肩组合镜头/配方名
        // 编舞模板的 desc 标签（CAMERA_CHOREOGRAPHY 行，真过肩 shotType=OVER_SHOULDER
        // 的人类可读元数据，工单 §5 D3 已登记：cinematic-analyzer.js :474/:480/:481）
        const isTemplateDesc = /desc:\s*'正反打/.test(l);
        // 报错/警告/诊断文案（如 combo-presets buildComboApplyLines 的 TypeError、
        // shot-critic.js 的 detail 模板串——第81轮镜头质检的报错文案，同属消息类）
        // ★ 第90轮：game.js 投递管线提示条 parts.push(`补正反打走位 …`) 同属消息类
        const isMessage = /(TypeError|Error|console\.warn)\s*\(?.*正反打/.test(l)
          || (/detail:/.test(l) && /正反打/.test(l))
          || (/parts\.push\(/.test(l) && /正反打/.test(l));
        // 配方元数据 description 与轨迹词典正则（re: /...正反打.../，recognizer 词典）
        const isMeta = /description:.*正反打|re:\s*\/[^/]*正反打/.test(l);
        // 规则语料元数据（translation-rules.js 的 purpose 标签）。
        // ★ 已登记缺口（工单 §5 D3，不改）：该文件 SHOT_SEQUENCING_RULES 含
        //   中文 shotType 值（39 处），是潜在的第三张景别表——属另一个工单。
        const isRuleMeta = /purpose:.*正反打|principle:.*正反打/.test(l);
        // CLI 帮助文案（lib/cli-core.mjs L.push 提示行，枚举词表的人类可读展示）
        const isCliHelp = /L\.push\(/.test(l) && /正反打/.test(l);
        if (!isComment && !isDict && !isComboName && !isTemplateDesc && !isMessage && !isMeta && !isRuleMeta && !isCliHelp) {
          offenders.push(`${path.relative(ROOT, p)}:${i + 1} ${l.trim().slice(0, 80)}`);
        }
      });
    }
  };
  scan(jsRoot, 'js'); if (readdirSync(ROOT).includes('lib')) scan(libRoot, 'lib');
  ok(offenders.length === 0,
    'B3 js/** 内「正反打」只出现在注释或已登记词典/组合镜头名（假过肩清零）',
    offenders.length ? offenders.slice(0, 3).join(' | ') : 'ok');
}

// ============ C 组 负向控制 ============
console.log('\n── C 组 负向控制 ──');
{
  const injected = taSrc.replace(
    'const shotType = i === 0 ? SHOT_LEXICON[\'WIDE\'].cn : SHOT_LEXICON[\'MEDIUM\'].cn;',
    "const shotType = '中景'; const shotType2 = i === 0 ? SHOT_LEXICON['WIDE'].cn : SHOT_LEXICON['MEDIUM'].cn;",
  );
  ok(injected !== taSrc, 'C1 注入锚命中（退化分支行存在于源码）');
  ok(b1Check(injected) >= 1, 'C1 注入 shotType = \'中景\' 后 B1 检查报红',
    `命中 ${b1Check(injected)} 处`);
  ok(b1Check(taSrc) === 0, 'C2 恢复原串后 B1 检查转绿（内存内完成，文件未动）');
}

// ============ D 组 零回归 ============
console.log('\n── D 组 零回归 ──');
{
  const backupPath = path.join(ROOT, 'js', 'translation-agent.js.备份-第94轮前');
  const backupExists = readdirSync(path.join(ROOT, 'js')).includes('translation-agent.js.备份-第94轮前');
  ok(backupExists, 'D0 改前备份在位（js/translation-agent.js.备份-第94轮前，第94轮滚动后、第96轮修复再滚动（96 修复：战斗段显式时长生效 + 去重切片连续性豁免；逐例 diff 仅 fight-25 新增 1 条 kick dur=0.58，其余 15 例逐字节相同））');
  if (backupExists) {
    // .备份 扩展名 Node 无法直接 import（ERR_UNKNOWN_FILE_EXTENSION，第85轮同坑）：
    // 复制成同目录临时 .mjs 再导入，用完即删（其相对导入 './shot-lexicon.js?v=…' 才能解析）。
    const tmpPath = path.join(ROOT, 'js', '_tmp-baseline-p79.mjs');
    const { readFileSync: rf, writeFileSync: wf, unlinkSync } = await import('node:fs');
    wf(tmpPath, rf(backupPath, 'utf8').replace(/\.\/presets\/basic\//g, '../过期/旧预设冗余-20261228/presets/basic/'), 'utf8');
    try {
      const oldM = await import(`file:///${tmpPath.replace(/\\/g, '/')}?v=${Date.now()}`);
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
        // ★ WP32：5 个移动防守动作（retreat_dodge/roll_out/dodge_weapon/dodge/backstep）合同变更——旧输出缺 path 或伪造通用 path=... speed=3 且丢 dur；
//   新输出带真实 dur + planDefenseMotion 规划的 path/face。零回归比对对这类行只锁「时刻 + 动作类型」，属性差异属 WP32 有意变更。
        if (/^\s*[\d.]+:\s*(?:retreat_dodge|roll_out|dodge_weapon|dodge|backstep)\b/.test(x)) x = x.replace(/^(\s*[\d.]+:\s*(?:retreat_dodge|roll_out|dodge_weapon|dodge|backstep))\b.*$/, '$1');
        return x.replace(/\bsubject=center\b/g, 'subject=A');
      }).filter(l => !/^#/.test(l)).join('\n'); // WP32：以 # 开头的诊断注释行（如「动作窗口回压」）不属宏正文，零回归只比正文
      let same = 0; const diffs = [];
      // ★ 口径更新（第81轮）：工单-第81轮 D3.2 明写「只加诊断」——宏尾部可能新增
      //   # === 镜头质检 === 注释块。零回归口径 = 剥该诊断块 + 去尾空行后逐字节相同。
      const stripDiag = (t) => {
        const i = t.indexOf('# === 镜头质检 ===');
        if (i >= 0) t = t.slice(0, i);
        return t.replace(/(?:\r?\n)+$/, '');
      };
      for (const [name, sb] of inputs) {
        const a = w2norm(stripDiag(String(oldM.storyboardToMacro(sb))));
        const b = w2norm(stripDiag(String(storyboardToMacro(sb))));
        if (a === b) same++; else diffs.push(name);
      }
      // R7-E 审计换锚：13 预设继续与第94轮前备份逐字节对比（旧转换器单表守卫）；
      //   3 个剧本因 WP18-5 事件流/显式反应/主体归因/80键取景已有意变化，改用 WP18-5-R 之后
      //   冻结的宏基线比对（不再拿旧备份冻结旧 bug 产物）。
      const { readFileSync } = await import('node:fs');
      const baselinePath = path.join(ROOT, '判据', '基准', 'WP18-5-R-story-macros.json');
      const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
      for (let i = 0; i < stories.length; i++) {
        let sb = String(storyToStoryboard(stories[i]) || '');
        // ★ 第96轮：剥覆盖切片标记后再比对。本判据守的是「单表不重复」（同一输入的宏转换确定且同源）。
        sb = sb.replace(/（持续[\d.]+秒，覆盖\d+\/\d+）/g, '');
        const cur = w2norm(stripDiag(String(storyboardToMacro(sb))));
        const base = w2norm(stripDiag(String(baseline.stories[i]?.macro || '')));
        if (cur === base) same++;
        else diffs.push('剧本' + (i + 1));
      }
      ok(diffs.length === 0,
        `D1 宏产物一致（W2归一后）：${same}/${inputs.length + stories.length}（13 预设 vs 改前备份 + 3 剧本 vs WP18-5-R 基线）`,
        diffs.slice(0, 3).join(' | '));
    } finally {
      unlinkSync(tmpPath);
    }
  }
}

console.log(`\n结果：${passCount} 过 / ${failCount} 败`);
process.exit(failCount ? 1 : 0);
