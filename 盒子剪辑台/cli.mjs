#!/usr/bin/env node
/**
 * cli.mjs — 像素方块世界 · 过场动画 CLI（第184轮 · 薄入口）
 *
 * 定位：把「自然语言分镜」转成「核心引擎可识别的宏语言」的命令行工具。
 *
 * ★ 本 CLI 是「组装器」，不是「转换器」：
 *    外层（LLM 语义）→ 中间层（词典对照）→ 内层（预设落成）
 *    三个环节的能力都已存在于既有模块，本 CLI 只负责串起来 + 提供命令入口。
 *
 * ★ 单一事实源：所有合法 node 值以 js/node-registry.js 为准
 *    （31 动作 + 8 镜头 + 20 rig + 5 张枚举）。
 *
 * ★ 架构：本文件只做参数解析 + I/O + process.exit；
 *    全部可测逻辑在 lib/cli-core.mjs（纯函数，返回 {code, stdout, stderr}）。
 *    这样自检测试能在同进程内 import cli-core，无需 spawn 子进程
 *    （沙箱环境 spawn node.exe 恒 EBUSY）。
 *
 * 命令（共 7 个，见 六方对比认知库/CLI手册/12-CLI命令手册_底稿.md）：
 *   cli convert  <故事|分镜>   自然语言 → 宏语言（全链）
 *   cli analyze  <故事>        电影级转译（情感弧线+走位+编排+镜头计划，本地确定性）
 *   cli llm      <故事|分镜>   LLM 链路（未配置 key 时回落本地规则引擎）
 *   cli macro    <分镜>        分镜 → 宏语言
 *   cli validate <宏语言>      校验宏语言
 *   cli lint     <宏语言>      语法 lint（无输出 = 通过）
 *   cli fields                列出全部合法字段值
 *
 * 用法：
 *   node cli.mjs convert story.txt -o out.macro
 *   node cli.mjs validate out.macro
 *   node cli.mjs lint out.macro
 *   node cli.mjs fields
 *   cat out.macro | node cli.mjs lint -
 *
 * 退出码：0 成功 / 1 失败 / 2 用法错误
 */

import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { createInterface } from 'node:readline';
import {
  lintMacro,
  convertToMacro,
  validateMacroText,
  fieldsText,
  durationFieldsText,
  durationContractJson,
  analyzeToMacro,
  llmToMacro,
  convergeScanMacro,
} from './lib/cli-core.mjs?v=202612292140';
import { cmdLs, cmdGet, cmdSet, cmdUnset, cmdCheck } from './lib/cli-doc.mjs?v=202612292140';
// ★ WP16-D：`cli macro` 走完整转换出口门面（与 local 工作台同一份后处理 + 出口合同校验），
//   不再直接调用 cli-core 的裸 storyboardToMacroText（那只做底层转换+lint）。
import { storyboard_to_macro as storyboardToMacroExit } from './js/converters/local/storyboard_to_macro.js?v=202612292140';
import { applyPatchSync, PATCH_ERR } from './lib/cli-patch.mjs?v=202612292140';
import { handleMessage, initState, LIMITS } from './lib/cli-serve.mjs?v=202612292140';
import {
  inspectProjectText,
  validateProjectText,
  projectCommandHelp,
} from './lib/cli-project.mjs?v=202612292140';
import {
  parseSrtCommand,
  planSrtCommand,
  importSrtCommand,
  listSpeakersCommand,
  mapSpeakerCommand,
  parseMapAssignment,
  srtCommandHelp,
} from './lib/cli-srt.mjs?v=202612292140';
import {
  planDialogueCommand,
  dialogueCommandHelp,
} from './lib/cli-dialogue.mjs?v=202612292140';
import {
  planScheduleCommand,
  applyScheduleCommand,
  applyScheduleBatchCommand,
  scheduleCommandHelp,
} from './lib/cli-schedule.mjs?v=202612292140';
import {
  listRecipesCommand,
  planRecipeCommand,
  applyRecipeCommand,
  recipeCommandHelp,
} from './lib/cli-recipe.mjs?v=202612292140';
import {
  planTimingCommand,
  applyTimingCommand,
  autoPlanTimingCommand,
  autoApplyTimingCommand,
  planCoverageCommand,
  applyCoverageCommand,
  undoTimingCommand,
  redoTimingCommand,
  timingCommandHelp,
} from './lib/cli-timing.mjs?v=202612292140';
import {
  listCombatEdgesCommand,
  alignCombatCommand,
  preflightCombatCommand,
  previewCombatCommand,
  combatCommandHelp,
} from './lib/cli-combat.mjs?v=202612292140';
import {
  createCombatPairCommand,
  appendCombatAttackCommand,
  moveCombatEndpointCommand,
  bakeCombatEdgeCommand,
  clearCombatBakeCommand,
  getCombatCurveCommand,
  setCombatCurveCommand,
  resetCombatCurveCommand,
  setCombatShareCommand,
  applyCombatBatchCommand,
  undoCombatCommand,
  redoCombatCommand,
  combatMutationHelp,
} from './lib/cli-combat-mutations.mjs?v=202612292140';
import {
  reapplyMacroCommand,
  macroReapplyCommandHelp,
} from './lib/cli-project-macro.mjs?v=202612292140';
import {
  inspectCommandJournal,
  commandJournalHelp,
} from './lib/cli-command-journal.mjs?v=202612292140';
import {
  repairW10DerivedArtifactsCommand,
  derivedRepairHelp,
} from './lib/cli-combat-derived-repair.mjs?v=202612292140';
import {
  initProjectSessionState,
  handleProjectMessage,
  projectServeHelp,
  PROJECT_SERVE_METHODS,
} from './lib/cli-project-serve.mjs?v=202612292140';
import {
  describeTimelineCommand,
  timelineDescribeHelp,
} from './lib/cli-timeline-describe.mjs?v=202612292140';

const VERSION = '0.1.0';

function readInput(src) {
  if (!src || src === '-') {
    try { return readFileSync(0, 'utf8'); } catch (e) { return ''; }
  }
  return readFileSync(src, 'utf8');
}

/**
 * 原子写：临时文件 → 回读校验 → 重命名覆盖。
 *
 * ★ 第17轮（R-35 的完整修法）。四个写盘点必须共用这一份：
 *   `doc serve` 的 save、`doc set`/`doc unset` 的 commit、`doc patch`、各命令的 `-o`。
 *   两条理由：
 *     ① 直写（`writeFileSync(target)`）在磁盘满、配额超限、网络盘断开时
 *        **会在截断之后**失败，目标文件被清空成 0 字节。此时任何
 *        「目标文件未被修改」的提示都是假的（实测：注入 ENOSPC 后直写留下 0 字节）。
 *     ② 各写一套，失败时的清理与错误语义必然分叉。第13轮已在
 *        `atomicWrite` 与 `commit` 之间分叉过一次。
 *
 * 清理范围必须覆盖**写临时文件本身**。第一版把 `writeFileSync(tmp, t)` 留在 try 之外，
 * 写一半失败（ENOSPC）会留下含改后内容的 `.tmp-` 残留（实测 12 字节）。
 * 现在是：tmp 一旦可能被创建，就归 catch 管。
 */
function atomicWriteFile(target, text) {
  const tmp = target + '.tmp-' + Date.now() + '-' + process.pid;
  try {
    writeFileSync(tmp, text, 'utf8');
    const check = readFileSync(tmp, 'utf8');
    if (check !== text) throw new Error('回读校验失败：写入内容与内存不一致');
    renameSync(tmp, target);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* 清理失败不掩盖原始错误，仍抛 e */ }
    throw e;
  }
}

/**
 * 写盘失败必须给出可读错误，且必须保证「目标文件未被修改」这句话是真的。
 *
 * ★ 第17轮·R-36：原 `doc set` / `doc unset` / `doc patch` / `emit` 直接裸调
 *   `writeFileSync`。目标只读或路径是目录时抛出未捕获异常，Node 打印整段堆栈。
 *   两个后果：智能体拿到的是调用栈不是错误码；堆栈里带仓库绝对路径。
 *   同一件事在 `doc serve` 的 `doc.save` 上是结构化 `SAVE_FAILED`，两条路径语义不一致。
 *
 * ★ 「未被修改」这句由 `atomicWriteFile` 保证，不由提示文案保证。
 */
function writeOut(target, text) {
  try {
    atomicWriteFile(target, text);
  } catch (e) {
    process.stderr.write(`[cli] 写入失败：${e.code || 'UNKNOWN'} ${e.message}\n`);
    process.stderr.write(`[cli] 目标文件未被修改：${target}\n`);
    process.exit(1);
  }
}

function emit(res, out) {
  if (res.stdout) {
    if (out && out !== '-') {
      // ★ 第17轮：`-o` 也走 writeOut。原先这里裸调 writeFileSync，
      //   于是 `convert -o <目录>` 仍打完整堆栈（R-36 只修了 doc 子命令）。
      writeOut(out, res.stdout);
      process.stderr.write(`[cli] 已写入 ${out}（${res.stdout.length} 字符）\n`);
    } else {
      process.stdout.write(res.stdout.endsWith('\n') ? res.stdout : res.stdout + '\n');
    }
  }
  if (res.stderr) process.stderr.write(res.stderr);
  return res.code;
}

/**
 * 拆分位置参数与选项。
 *
 * ★ 第17轮·R-37（既有缺陷）：原实现是 `args.filter(a => !a.startsWith('--'))`，
 *   只过滤双横线。`-o` 是单横线，于是 `-o <路径>` 被当成位置参数，
 *   混进 `doc set` 的 value。
 *   实测 `doc set a.macro cam#0.azimuth 60 -o out.macro`
 *   → 值变成 `"60 -o out.macro"` → 报「值里含空白」并退出 2。
 *   help 里写的 `[-o 另存]` 因此从不生效（`doc unset` / `doc patch` 恰好不受影响，
 *   因为它们只取 pos 的前一两个元素）。
 *
 * 带值的单横线选项只有 `-o`。`-` 单独出现是 stdin 约定，不是选项。
 */
const OPT_WITH_VALUE = ['-o', '--server'];
function splitArgs(args) {
  const flags = [];
  const pos = [];
  let skipNext = false;
  for (const a of args) {
    if (skipNext) { skipNext = false; continue; }
    if (OPT_WITH_VALUE.includes(a)) { flags.push(a); skipNext = true; continue; }
    if (a.startsWith('--')) { flags.push(a); continue; }
    pos.push(a);
  }
  return { flags, pos };
}

function usage() {
  process.stderr.write(`像素方块世界 过场动画 CLI v${VERSION}

用法：node cli.mjs <命令> [参数]

命令：
  convert   <输入文件|-> [-o 输出]   自然语言 → 宏语言（规则引擎：故事→分镜→宏）
  analyze   <输入文件|-> [-o 输出]   电影级转译（情感弧线+走位+编排+镜头计划，本地确定性）
  llm       <输入文件|-> [-o 输出] [--server <url>]   LLM 主链转译（经 /api/convert，需 server 在线）
  macro     <输入文件|-> [-o 输出]   分镜 → 宏语言
  validate  <宏文件|->               校验宏语言（可读报告）
  lint      <宏文件|->               语法 lint（无输出 = 通过，有输出 = 错误）
  fields                           列出全部合法字段值（node-registry 单一真值）
  converge   <宏文件|-> [--apply] [--radius n] [--combo=reverse] [--cuts=0.25,0.5,0.75]   扫描多条人物轨，建议 group 汇流镜头行
  project   inspect|validate <file.voxel.json> [--json]   只读检查版本化剪辑工程
  project   reapply-macro <project> [macro] [-o|--in-place] [--pipeline] 宏重建、保留调度 sidecar 并可选全阶段流水线
  project   serve                                  JSON-lines 工程长会话（AI/编辑器复用同一 host，见 project serve --help）
  timeline  stats <file.voxel.json> [--json]             输出工程时间线与 W8 身份统计
  timeline  describe <file> [--json] [--track --kind]    逐节点 id/窗口/播放策略只读清单（AI 规划用）
  srt       parse|plan|import ...                        SRT 解析、导入预演与幂等写回（见 srt --help）
  speaker   list|map ...                                 查看/写入工程说话人作用域映射（见 speaker --help）
  dialogue  plan <project> ...                           只读生成对白镜头规划（见 dialogue --help）
  schedule  plan|apply|batch ...                        声明式调度计划、事务应用与批次（见 schedule --help）
  timing    plan|apply|coverage-plan|coverage-apply ... W9 对白节奏批次（见 timing --help）
  combat    edges|align|bake|clear-bake|repair-derived ... W10 战斗查询、对齐与显式派生修复（见 combat --help）
  journal   show <project> [--json]                 只读查看 W9/W10 全局事件顺序与 W10 派生状态
  recipe    list|plan|apply ...                         配方机位幂等放置与事务写回（见 recipe --help）
  doc       ls|get|set|unset|check|patch|serve   直接读写宏文本里的 node 字段（绕过翻译层，见 doc --help）

示例：
  node cli.mjs convert story.txt -o scene.macro
  node cli.mjs analyze story.txt -o scene.macro     # 电影级
  node cli.mjs llm story.txt -o scene.macro         # LLM 主链（需先起 server）
  node cli.mjs validate scene.macro
  node cli.mjs lint scene.macro
  node cli.mjs fields
  cat scene.macro | node cli.mjs lint -

退出码：0 成功 / 1 失败 / 2 用法错误
`);
}

function getOpt(args, name) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
}

/**
 * 从参数列表里找「输入源」：首个不是选项的值（`-` 视为 stdin 标记，不算选项）。
 * `-` 单独出现是 stdin 约定，`--server`/`-o` 等才是选项。
 */
function findSrc(args) {
  return args.find(a => a === '-' || !a.startsWith('-'));
}

/**
 * doc 子命令：直接读写宏文本里的 node 字段（绕过翻译层）。
 * 用法：
 *   node cli.mjs doc ls    [宏文件|-] [节点地址]     列出可寻址节点
 *   node cli.mjs doc get   <宏文件|-> <地址>         读一个字段
 *   node cli.mjs doc set   <宏文件|-> <地址> <值>    写一个字段（行级原地改，保留注释）
 *   node cli.mjs doc unset <宏文件|-> <地址>         删一个字段（回到缺省；不删行）
 *   node cli.mjs doc check [宏文件|-]                只读校验
 * ★ set/unset 默认**原地写回**原文件（语义同 sed -i）；-o 另存；--dry-run 只报不改。
 * ★ set 与 unset 的写回逻辑必须完全一致（同一段代码），否则两条写命令会分叉出两套行为。
 */
function docMain(args) {
  const sub = args[0];
  // ★ 第17轮·R-37：改用 splitArgs，`-o` 与其值不再混进位置参数。
  const { flags, pos } = splitArgs(args.slice(1));

  /** set / unset 共用的写回：file 为 '-' 时必须给 -o */
  const commit = (res, file) => {
    if (res.code !== 0) process.exit(emit(res, null));
    process.stderr.write(res.stdout);
    if (flags.includes('--dry-run') || !res.changed) process.exit(0);
    const out = getOpt(args, '-o');
    const target = out || (file && file !== '-' ? file : null);
    if (!target) { process.stderr.write('[cli] 从 stdin 读入时必须用 -o 指定输出文件\n'); process.exit(2); }
    writeOut(target, res.text);
    process.stderr.write(`[cli] 已写入 ${target}\n`);
    process.exit(0);
  };

  switch (sub) {
    case 'ls': {
      const [file, addr] = pos;
      const res = cmdLs(readInput(file), addr || null);
      process.exit(emit(res, null));
    }
    // eslint-disable-next-line no-fallthrough
    case 'get': {
      const [file, addr] = pos;
      if (!addr) { process.stderr.write('[cli] doc get 需要 <宏文件> <地址>\n'); process.exit(2); }
      process.exit(emit(cmdGet(readInput(file), addr), null));
    }
    case 'set': {
      const [file, addr, ...valueParts] = pos;
      if (!addr || valueParts.length === 0) {
        process.stderr.write('[cli] doc set 需要 <宏文件> <地址> <值>\n');
        process.exit(2);
      }
      const value = valueParts.join(' ');
      commit(cmdSet(readInput(file), addr, value, { dryRun: flags.includes('--dry-run') }), file);
      break;
    }
    case 'unset': {
      const [file, addr] = pos;
      if (!addr) { process.stderr.write('[cli] doc unset 需要 <宏文件> <地址>\n'); process.exit(2); }
      commit(cmdUnset(readInput(file), addr, { dryRun: flags.includes('--dry-run') }), file);
      break;
    }
    // eslint-disable-next-line no-fallthrough
    case 'check': {
      const [file] = pos;
      process.exit(emit(cmdCheck(readInput(file)), null));
    }
    // eslint-disable-next-line no-fallthrough
    case 'patch': {
      const [file, patchFile] = pos;
      if (!file || !patchFile) {
        process.stderr.write('[cli] doc patch 需要 <宏文件> <patch文件>\n');
        process.stderr.write('  patch 文件格式：{"edits":[{"addr":"cam#0.azimuth","value":"60"},...]}\n');
        process.exit(2);
      }
      const macroText = readInput(file);
      let patchData;
      try {
        patchData = JSON.parse(readFileSync(patchFile, 'utf8'));
      } catch (e) {
        process.stderr.write(`[cli] patch 文件不是合法 JSON：${e.message}\n`);
        process.exit(2);
      }
      const edits = patchData.edits;
      if (!Array.isArray(edits) || edits.length === 0) {
        process.stderr.write('[cli] patch 文件缺少 edits 数组或为空\n');
        process.exit(2);
      }
      const isDryRun = flags.includes('--dry-run');
      const r = applyPatchSync(macroText, edits);
      if (!r.ok) {
        for (const err of r.errors) {
          // 第13轮修正：阶段三失败没有单项下标（index 为 -1），不能打印成「第 0 项」。
          const where = err.index >= 0 ? `预检第 ${err.index + 1} 项` : '阶段三验证';
          process.stderr.write(`${where}失败：${err.code} — ${err.reason}\n`);
        }
        process.stderr.write(`未修改 ${file}\n`);
        process.exit(1);
      }
      // 成功
      process.stderr.write(`预检 ${edits.length} 项通过\n`);
      process.stderr.write(`应用 ${r.report.length} 项\n`);
      for (const line of r.report) process.stderr.write('  ' + line + '\n');
      // 第13轮修正：applyPatchSync 已含阶段三（真解析器）。原注释「不含真解析器」已不成立。
      process.stderr.write('验证 通过\n');
      if (isDryRun) {
        process.stderr.write('[dry-run] 未写盘\n');
        process.exit(0);
      }
      const out = getOpt(args, '-o');
      const target = out || (file !== '-' ? file : null);
      if (!target) { process.stderr.write('[cli] 从 stdin 读入时必须用 -o 指定输出文件\n'); process.exit(2); }
      writeOut(target, r.text);
      process.stderr.write(`已写入 ${target}\n`);
      process.exit(0);
    }
    case 'serve': {
      // JSON-lines over stdio。零端口。一行请求 → 一行响应。
      const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
      let state = initState();
      const injectOpts = {
        readFile: (p) => readFileSync(p, 'utf8'),
        // ★ 第17轮·R-35：改用模块级 atomicWriteFile。
        //   原实现内联，且 writeFileSync(tmp) 在 try 之外，写一半失败会残留。
        //   现在四个写盘点共用一份实现，见 atomicWriteFile 的注释。
        atomicWrite: atomicWriteFile,
      };
      const done = new Promise((resolve) => {
        rl.on('line', (line) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          const r = handleMessage(trimmed, state, injectOpts);
          state = r.state;
          process.stdout.write(JSON.stringify(r.response) + '\n');
          if (r.exit) { rl.close(); resolve(); }
        });
        rl.on('close', resolve);
      });
      done.then(() => process.exit(0));
      return;
    }
    // eslint-disable-next-line no-fallthrough
    case '-h':
    case '--help':
    case undefined:
      process.stderr.write(`doc — 直接读写宏文本里的 node 字段

  node cli.mjs doc ls    [宏文件|-] [节点地址]    列出可寻址节点
  node cli.mjs doc get   <宏文件|-> <地址>        读一个字段
  node cli.mjs doc set   <宏文件|-> <地址> <值>   写一个字段（原地，保留注释）
        [--dry-run] [-o 另存]
  node cli.mjs doc unset <宏文件|-> <地址>        删一个字段（回到缺省，不删行）
        [--dry-run] [-o 另存]
  node cli.mjs doc check [宏文件|-]               只读校验字段名
  node cli.mjs doc patch <宏文件> <patch文件>     批量写入（三阶段：预检/应用/验证）
        [--dry-run] [-o 另存]
  node cli.mjs doc serve                          常驻会话（stdin/stdout 各一行 JSON）。
        不开端口，不是 HTTP。请求 {"id","method","params"}，
        方法 doc.open/status/ls/get/set/unset/check/diff/save/revert/close + ping。

地址语法（7 类节点 / 11 种写法）：
  scene.<field>            场景（type/weather/time/fog/particles/duration/rate）
  cam#<i>.<field>          [镜头] 段第 i 个节点（0 基，文本顺序）
                           ★ 含 fade_in / fade_out —— 它们也占号，不只有 cut
  cam@<t>.<field>          time=t 的镜头（多条命中会报错）
  cam[<nid>].<field>       带 nid 的镜头（稳定寻址，插入删除不漂）
  <char>#<i>.<field>       角色 <char> 的第 i 个动作
  <char>@<t>.<field>       角色 <char> 在 t 的动作
  <char>[<nid>].<field>    角色 <char> 带 nid 的动作
  <char>.<field>           角色属性行（skin / pos / visible）
  sub#<i>.<field> / dep#<i>.<field> / fx#<i>.<field>

字段名接受宏短名与 node 长名两种写法（az / azimuth 等价），落笔一律用宏短名。
  覆盖镜头/动作/角色属性/字幕/特效五段。**场景段与依赖段不套别名**：
  scene.duration 是尾帧总时长（≠ 动作的 dur），依赖的 from=A@6 是复合值（node 侧叫 fromChar）。

示例（cam# 先用 doc ls 查，下标随文件而变；下列例子里 cam#2 是一条 cut）：
  node cli.mjs doc ls scene.macro
  node cli.mjs doc get scene.macro cam#2.azimuth
  node cli.mjs doc set scene.macro cam#2.azimuth 60 --dry-run
  node cli.mjs doc set scene.macro A@0.5.intensity 0.9
  node cli.mjs doc unset scene.macro cam#2.lens

★ doc set / unset 只改目标行的目标 key=value，其余字节（注释、空行、参数顺序、
  行尾 CRLF/LF）原样保留。unset 不删行——删行会让后续 #i 地址整体前移。
`);
      process.exit(sub ? 2 : 0);
  }
}

async function runProjectServe() {
  let state = initProjectSessionState();
  process.stderr.write('[cli] project serve：JSON-lines 工程长会话已启动；方法：'
    + PROJECT_SERVE_METHODS.join(', ') + '\n');

  const rl = createInterface({ input: process.stdin });
  for await (const line of rl) {
    const out = await handleProjectMessage(line, state, {
      readFile: (path) => readFileSync(path, 'utf8'),
      atomicWrite: atomicWriteFile,
    });
    state = out.state;
    if (out.response) {
      process.stdout.write(JSON.stringify(out.response) + '\n');
    }
    if (out.exit) {
      rl.close();
      process.exit(1);
    }
  }
}

function projectMain(topCommand, args) {
  if (topCommand === 'project' && args[0] === 'serve') {
    if (args.includes('--help') || args.includes('-h')) {
      process.stdout.write(projectServeHelp() + '\n');
      process.exit(0);
    }
    runProjectServe().catch((error) => {
      process.stderr.write(`[cli] project serve 致命错误：${error.message}\n`);
      process.exit(1);
    });
    return 0;
  }

  if (topCommand === 'project' && args[0] === 'reapply-macro') {
    macroReapplyMain(args.slice(1));
    return 0;
  }

  if (topCommand === 'timeline' && args[0] === 'describe') {
    const rest = args.slice(1);
    if (rest.includes('--help') || rest.includes('-h')) {
      process.stderr.write(timelineDescribeHelp() + '\n');
      process.exit(0);
    }
    const asJson = rest.includes('--json');
    const valueOf = (name) => {
      const i = rest.indexOf(name);
      if (i >= 0 && i + 1 < rest.length) return rest[i + 1];
      const eq = rest.find((a) => a.startsWith(`${name}=`));
      return eq ? eq.slice(name.length + 1) : undefined;
    };
    const file = rest.find((a) => !a.startsWith('--')
      && a !== valueOf('--track') && a !== valueOf('--kind'));
    if (!file) {
      process.stderr.write(`${timelineDescribeHelp()}\n`);
      process.exit(2);
    }
    const res = describeTimelineCommand(readInput(file), {
      trackId: valueOf('--track'),
      kind: valueOf('--kind'),
    });
    if (asJson) {
      process.stdout.write(res.stdout);
      process.exit(res.code);
    }
    process.stdout.write(`${res.human || ''}\n`);
    process.exit(res.code);
  }

  const sub = topCommand === 'timeline' ? 'stats' : args[0];
  const rest = topCommand === 'timeline' ? args : args.slice(1);
  const knownSubs = new Set(['inspect', 'validate', 'stats']);
  const file = rest.find((a) => !a.startsWith('--') && !knownSubs.has(a));
  const asJson = rest.includes('--json');

  if (sub === '-h' || sub === '--help') {
    process.stderr.write(projectCommandHelp() + '\n');
    process.exit(0);
  }
  if (!file) {
    process.stderr.write(projectCommandHelp() + '\n');
    process.exit(2);
  }

  const text = readInput(file);
  const options = { json: asJson };
  const result = sub === 'validate'
    ? validateProjectText(text, options)
    : inspectProjectText(text, { ...options, command: sub === 'stats' ? 'timeline.stats' : 'project.inspect' });
  process.exit(emit(result, null));
}

function parseValueOptions(args, valueNames) {
  const positionals = [];
  const values = Object.create(null);
  const repeatable = new Set(['--map']);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--json') { values.json = true; continue; }
    if (arg === '--in-place') { values.inPlace = true; continue; }
    if (arg === '--approach-envelope') { values.approachEnvelope = true; continue; }

    let matched = false;
    for (const name of valueNames) {
      if (arg === name) {
        const value = args[i + 1];
        if (value === undefined) { values[missingOptionKey(name)] = true; }
        else {
          if (repeatable.has(name)) {
            values[name] = values[name] || [];
            values[name].push(value);
          } else {
            values[name] = value;
          }
          i += 1;
        }
        matched = true;
        break;
      }
      if (arg.startsWith(name + '=')) {
        const value = arg.slice(name.length + 1);
        if (repeatable.has(name)) {
          values[name] = values[name] || [];
          values[name].push(value);
        } else {
          values[name] = value;
        }
        matched = true;
        break;
      }
    }
    if (matched) continue;
    if (!arg.startsWith('-')) positionals.push(arg);
  }
  return { positionals, values };
}

function missingOptionKey(name) {
  return `missing${name.replace(/^--?/, '').replace(/^\w/, (c) => c.toUpperCase())}`;
}

function emitCommandResult(res, asJson, fallbackHuman) {
  const body = asJson ? res.stdout : (res.human || fallbackHuman || res.stdout);
  process.stdout.write(String(body).endsWith('\n') ? body : body + '\n');
  return res.code;
}

function srtMain(args) {
  const sub = args[0];
  const { positionals, values } = parseValueOptions(args.slice(1), ['--scope', '--map', '-o']);
  if (!sub || sub === '-h' || sub === '--help' || values.missingScope || values.missingMap || values.missingO) {
    process.stderr.write(srtCommandHelp() + '\n');
    process.exit(sub === '-h' || sub === '--help' ? 0 : 2);
  }

  if (sub === 'parse') {
    if (!positionals[0]) {
      process.stderr.write(srtCommandHelp() + '\n');
      process.exit(2);
    }
    const res = parseSrtCommand(readInput(positionals[0]));
    process.exit(emitCommandResult(res, values.json));
  }

  if (sub === 'plan') {
    const [projectPath, srtPath] = positionals;
    if (!projectPath || !srtPath) {
      process.stderr.write(srtCommandHelp() + '\n');
      process.exit(2);
    }
    const mappings = [];
    for (const item of values['--map'] || []) {
      const mapping = parseMapAssignment(item);
      if (!mapping) {
        process.stderr.write(`无效 --map 参数：${item}；应为 原始说话人=项目角色\n`);
        process.exit(2);
      }
      mappings.push(mapping);
    }
    const res = planSrtCommand(readInput(projectPath), readInput(srtPath), {
      scope: values['--scope'] || null,
      mappings,
    });
    process.exit(emitCommandResult(res, values.json));
  }

  if (sub === 'import') {
    const [projectPath, srtPath] = positionals;
    if (!projectPath || !srtPath) {
      process.stderr.write(srtCommandHelp() + '\n');
      process.exit(2);
    }
    const mappings = [];
    for (const item of values['--map'] || []) {
      const mapping = parseMapAssignment(item);
      if (!mapping) {
        process.stderr.write(`无效 --map 参数：${item}；应为 原始说话人=项目角色\n`);
        process.exit(2);
      }
      mappings.push(mapping);
    }

    const res = importSrtCommand(readInput(projectPath), readInput(srtPath), {
      scope: values['--scope'] || null,
      mappings,
      forceSrtTimes: args.includes('--force-srt-times'),
    });
    if (res.code !== 0) {
      process.exit(emitCommandResult(res, values.json));
    }

    if (values.inPlace) {
      writeOut(projectPath, res.documentText);
    } else if (values['-o']) {
      writeOut(values['-o'], res.documentText);
    } else {
      process.stderr.write('srt import 需要 -o <新工程> 或显式 --in-place；未写盘。\n');
      process.exit(2);
    }
    process.exit(emitCommandResult(res, values.json));
  }

  process.stderr.write(srtCommandHelp() + '\n');
  process.exit(2);
}

function speakerMain(args) {
  const sub = args[0];
  const { positionals, values } = parseValueOptions(args.slice(1), ['--scope', '-o']);

  if (sub === 'list') {
    if (!positionals[0]) {
      process.stderr.write(srtCommandHelp() + '\n');
      process.exit(2);
    }
    const res = listSpeakersCommand(readInput(positionals[0]));
    process.exit(emitCommandResult(res, values.json));
  }

  if (sub === 'map') {
    const [projectPath, speaker, role] = positionals;
    if (!projectPath || !speaker || !role || values.missingScope || values.missingO) {
      process.stderr.write(srtCommandHelp() + '\n');
      process.exit(2);
    }
    const res = mapSpeakerCommand(
      readInput(projectPath),
      speaker,
      role,
      values['--scope'] || null
    );
    if (res.code !== 0) {
      process.exit(emitCommandResult(res, values.json));
    }

    if (values.inPlace) {
      writeOut(projectPath, res.documentText);
    } else if (values['-o']) {
      writeOut(values['-o'], res.documentText);
    } else {
      process.stderr.write('speaker map 需要 -o <新工程> 或显式 --in-place；未写盘。\n');
      process.exit(2);
    }
    process.exit(emitCommandResult(res, values.json));
  }

  process.stderr.write(srtCommandHelp() + '\n');
  process.exit(2);
}

function scheduleMain(args) {
  const sub = args[0];
  const { positionals, values } = parseValueOptions(args.slice(1), [
    '--request',
    '--plan',
    '--steps',
    '--save-plan',
    '-o',
  ]);
  const allowRipple = args.includes('--allow-ripple');

  if (!sub || sub === '-h' || sub === '--help' || values.missingRequest
    || values.missingPlan || values.missingSteps || values.missingSavePlan || values.missingO) {
    process.stderr.write(scheduleCommandHelp() + '\n');
    process.exit(sub === '-h' || sub === '--help' ? 0 : 2);
  }

  const projectPath = positionals[0];
  if (!projectPath) {
    process.stderr.write(scheduleCommandHelp() + '\n');
    process.exit(2);
  }
  const projectText = readInput(projectPath);

  if (sub === 'plan') {
    if (!values['--request']) {
      process.stderr.write('schedule plan 需要 --request <request.json>。\n');
      process.exit(2);
    }
    const res = planScheduleCommand(projectText, readInput(values['--request']));
    if (res.code === 0 && values['--save-plan']) {
      writeOut(values['--save-plan'], res.stdout);
      process.stderr.write(`[cli] 已保存计划 ${values['--save-plan']}\n`);
    }
    process.exit(emitCommandResult(res, values.json));
  }

  if (sub === 'apply') {
    const inputPath = values['--plan'] || values['--request'];
    if (!inputPath) {
      process.stderr.write('schedule apply 需要 --request 或 --plan。\n');
      process.exit(2);
    }
    const res = applyScheduleCommand(projectText, readInput(inputPath), {
      allowRipple,
      derivedRuntime: args.includes('--derived-runtime'),
      allowConfirmation: allowRipple,
    });
    if (res.code !== 0) process.exit(emitCommandResult(res, values.json));

    if (values.inPlace) {
      writeOut(projectPath, res.documentText);
    } else if (values['-o']) {
      writeOut(values['-o'], res.documentText);
    } else {
      process.stderr.write('schedule apply 需要 -o <新工程> 或显式 --in-place；未写盘。\n');
      process.exit(2);
    }
    process.exit(emitCommandResult(res, values.json));
  }

  if (sub === 'batch') {
    if (!values['--steps']) {
      process.stderr.write('schedule batch 需要 --steps <batch.json>。\n');
      process.exit(2);
    }
    const res = applyScheduleBatchCommand(projectText, readInput(values['--steps']), { allowRipple });
    if (res.code !== 0) process.exit(emitCommandResult(res, values.json));

    if (values.inPlace) {
      writeOut(projectPath, res.documentText);
    } else if (values['-o']) {
      writeOut(values['-o'], res.documentText);
    } else {
      process.stderr.write('schedule batch 需要 -o <新工程> 或显式 --in-place；未写盘。\n');
      process.exit(2);
    }
    process.exit(emitCommandResult(res, values.json));
  }

  process.stderr.write(scheduleCommandHelp() + '\n');
  process.exit(2);
}

async function recipeMain(args) {
  const sub = args[0];
  const { positionals, values } = parseValueOptions(args.slice(1), ['--request', '-o']);

  if (!sub || sub === '-h' || sub === '--help' || values.missingRequest || values.missingO) {
    process.stderr.write(recipeCommandHelp() + '\n');
    process.exit(sub === '-h' || sub === '--help' ? 0 : 2);
  }

  if (sub === 'list') {
    const res = await listRecipesCommand();
    process.exit(emitCommandResult(res, values.json));
  }

  const projectPath = positionals[0];
  if (!projectPath || !values['--request']) {
    process.stderr.write(recipeCommandHelp() + '\n');
    process.exit(2);
  }
  const projectText = readInput(projectPath);
  const requestText = readInput(values['--request']);

  if (sub === 'plan') {
    const res = await planRecipeCommand(projectText, requestText);
    process.exit(emitCommandResult(res, values.json));
  }

  if (sub === 'apply') {
    const res = await applyRecipeCommand(projectText, requestText);
    if (res.code !== 0) process.exit(emitCommandResult(res, values.json));

    if (values.inPlace) {
      writeOut(projectPath, res.documentText);
    } else if (values['-o']) {
      writeOut(values['-o'], res.documentText);
    } else {
      process.stderr.write('recipe apply 需要 -o <新工程> 或显式 --in-place；未写盘。\n');
      process.exit(2);
    }
    process.exit(emitCommandResult(res, values.json));
  }

  process.stderr.write(recipeCommandHelp() + '\n');
  process.exit(2);
}

async function dialogueMain(args) {
  const sub = args[0];
  const { positionals, values } = parseValueOptions(args.slice(1), [
    '--converge',
    '--start',
    '--end',
    '--recipe',
    '--capacity-policy',
    '--merge-gap',
    '--min-shot',
  ]);

  if (sub === '-h' || sub === '--help' || values.help) {
    process.stderr.write(dialogueCommandHelp() + '\n');
    process.exit(0);
  }

  if (sub !== 'plan' || !positionals[0] || values.missingConverge || values.missingStart
    || values.missingEnd || values.missingRecipe || values.missingCapacityPolicy
    || values.missingMergeGap || values.missingMinShot) {
    process.stderr.write(dialogueCommandHelp() + '\n');
    process.exit(2);
  }

  const numericOptions = [
    ['start', values['--start']],
    ['end', values['--end']],
    ['mergeGap', values['--merge-gap']],
    ['minimumShotDuration', values['--min-shot']],
  ];
  for (const [key, raw] of numericOptions) {
    if (raw !== undefined && !Number.isFinite(Number(raw))) {
      process.stderr.write(`--${key} 需要数字参数。\n`);
      process.exit(2);
    }
  }

  const res = await planDialogueCommand(readInput(positionals[0]), {
    converge: values['--converge'] || null,
    start: values['--start'],
    end: values['--end'],
    recipe: values['--recipe'] || null,
    capacityPolicy: values['--capacity-policy'] || null,
    mergeGap: values['--merge-gap'],
    minimumShotDuration: values['--min-shot'],
  });
  process.exit(emitCommandResult(res, values.json));
}

function timingMain(args) {
  const sub = args[0];
  const { positionals, values } = parseValueOptions(args.slice(1), [
    '--srt',
    '--group',
    '--start',
    '--end',
    '--plan',
    '--selected',
    '--role-map',
    '-o',
  ]);

  if (!sub || sub === '-h' || sub === '--help') {
    process.stderr.write(timingCommandHelp() + '\n');
    process.exit(sub === '-h' || sub === '--help' ? 0 : 2);
  }

  const projectPath = positionals[0];
  if (!projectPath) {
    process.stderr.write(timingCommandHelp() + '\n');
    process.exit(2);
  }

  const projectText = readInput(projectPath);

  if (sub === 'plan') {
    const srtText = values['--srt'] ? readInput(values['--srt']) : null;
    const res = planTimingCommand(projectText, {
      srtText,
      converge: values['--group'] || null,
      start: values['--start'],
      end: values['--end'],
      usePlaybackPolicies: args.includes('--use-playback-policies'),
    });
    process.exit(emitCommandResult(res, values.json));
  }

  if (sub === 'auto-plan') {
    const srtText = values['--srt'] ? readInput(values['--srt']) : null;
    const res = autoPlanTimingCommand(projectText, {
      srtText,
      converge: values['--group'] || null,
      start: values['--start'],
      end: values['--end'],
      usePlaybackPolicies: !args.includes('--no-playback-policies'),
    });
    process.exit(emitCommandResult(res, values.json));
  }

  if (sub === 'auto-apply') {
    const srtText = values['--srt'] ? readInput(values['--srt']) : null;
    const selectedKeys = values['--selected']
      ? String(values['--selected']).split(',').map((x) => x.trim()).filter(Boolean)
      : null;
    const res = autoApplyTimingCommand(projectText, {
      srtText,
      converge: values['--group'] || null,
      start: values['--start'],
      end: values['--end'],
      usePlaybackPolicies: !args.includes('--no-playback-policies'),
      allowRipple: args.includes('--allow-ripple'),
      allowConfirmation: args.includes('--confirm'),
      allowOverwriteManual: args.includes('--allow-overwrite-manual'),
      allowAmbiguousIdentity: args.includes('--allow-ambiguous-identity'),
      selectedKeys,
    });

    if (res.code !== 0 || !res.result?.documentText) {
      process.exit(emitCommandResult(res, true));
    }
    if (values['-o']) {
      writeOut(values['-o'], res.result.documentText);
      if (values.json) {
        const { documentText, ...receipt } = res.result;
        process.stdout.write(`${JSON.stringify({ ...receipt, outputPath: values['-o'] }, null, 2)}\n`);
      } else {
        process.stderr.write(`[cli] 已写入 ${values['-o']}\n`);
      }
      process.exit(0);
    }
    if (values.inPlace) {
      writeOut(projectPath, res.result.documentText);
      if (values.json) {
        const { documentText, ...receipt } = res.result;
        process.stdout.write(`${JSON.stringify({ ...receipt, outputPath: projectPath, inPlace: true }, null, 2)}\n`);
      } else {
        process.stderr.write(`[cli] 已原地更新 ${projectPath}\n`);
      }
      process.exit(0);
    }
    process.stderr.write('timing auto-apply 需要 -o <新工程> 或显式 --in-place；未写盘。\n');
    process.stdout.write(`${res.stdout}\n`);
    process.exit(2);
  }

  if (sub === 'coverage-plan') {
    const res = planCoverageCommand(projectText, {
      converge: values['--group'] || null,
      start: values['--start'],
      end: values['--end'],
      roleMap: values['--role-map'] || null,
      includeReactions: args.includes('--include-reactions'),
    });
    process.exit(emitCommandResult(res, values.json));
  }

  if (sub === 'coverage-apply') {
    const planPath = values['--plan'];
    if (!planPath) {
      process.stderr.write('timing coverage-apply 需要 --plan <coverage-plan.json>。\n');
      process.stderr.write(timingCommandHelp() + '\n');
      process.exit(2);
    }

    const selectedKeys = values['--selected']
      ? String(values['--selected']).split(',').map((x) => x.trim()).filter(Boolean)
      : null;
    const res = applyCoverageCommand(projectText, readInput(planPath), {
      selectedKeys,
      includeUnconfirmedReactions: args.includes('--include-reactions'),
      derivedRuntime: args.includes('--derived-runtime'),
      convergeId: values['--group'] || null,
      allowConfirmation: args.includes('--include-reactions') || args.includes('--allow-ripple'),
    });

    if (res.code !== 0 || !res.result?.documentText) {
      process.exit(emitCommandResult(res, true));
    }
    if (values['-o']) {
      writeOut(values['-o'], res.result.documentText);
      process.stderr.write(`[cli] 已写入 ${values['-o']}\n`);
      process.exit(0);
    }
    if (values.inPlace) {
      writeOut(projectPath, res.result.documentText);
      process.stderr.write(`[cli] 已原地更新 ${projectPath}\n`);
      process.exit(0);
    }
    process.stderr.write('coverage apply 需要 -o <新工程> 或显式 --in-place；未写盘。\n');
    process.stdout.write(`${res.stdout}\n`);
    process.exit(2);
  }

  if (sub === 'apply') {
    const planPath = values['--plan'];
    if (!planPath) {
      process.stderr.write('timing apply 需要 --plan <plan.json>。\n');
      process.stderr.write(timingCommandHelp() + '\n');
      process.exit(2);
    }

    const selectedKeys = values['--selected']
      ? String(values['--selected']).split(',').map((x) => x.trim()).filter(Boolean)
      : null;
    const res = applyTimingCommand(projectText, readInput(planPath), {
      allowRipple: args.includes('--allow-ripple'),
      allowOverwriteManual: args.includes('--allow-overwrite-manual'),
      allowAmbiguousIdentity: args.includes('--allow-ambiguous-identity'),
      selectedKeys,
      derivedRuntime: args.includes('--derived-runtime'),
      convergeId: values['--group'] || null,
      allowConfirmation: args.includes('--allow-ripple'),
    });

    if (res.code !== 0 || !res.result?.documentText) {
      process.exit(emitCommandResult(res, true));
    }

    if (values['-o']) {
      writeOut(values['-o'], res.result.documentText);
      if (values.json) {
        const { documentText, ...receipt } = res.result;
        process.stdout.write(`${JSON.stringify({ ...receipt, outputPath: values['-o'] }, null, 2)}\n`);
      } else {
        process.stderr.write(`[cli] 已写入 ${values['-o']}\n`);
      }
      process.exit(0);
    }
    if (values.inPlace) {
      writeOut(projectPath, res.result.documentText);
      if (values.json) {
        const { documentText, ...receipt } = res.result;
        process.stdout.write(`${JSON.stringify({ ...receipt, outputPath: projectPath, inPlace: true }, null, 2)}\n`);
      } else {
        process.stderr.write(`[cli] 已原地更新 ${projectPath}\n`);
      }
      process.exit(0);
    }

    process.stderr.write('timing apply 需要 -o <新工程> 或显式 --in-place；未写盘。\n');
    process.stdout.write(`${res.stdout}\n`);
    process.exit(2);
  }

  if (sub === 'undo' || sub === 'redo') {
    const res = sub === 'undo'
      ? undoTimingCommand(projectText, {
        derivedRuntime: args.includes('--derived-runtime'),
        convergeId: values['--group'] || null,
      })
      : redoTimingCommand(projectText, {
        derivedRuntime: args.includes('--derived-runtime'),
        convergeId: values['--group'] || null,
      });

    if (res.code !== 0 || !res.result?.documentText) {
      process.exit(emitCommandResult(res, true));
    }
    if (values['-o']) {
      writeOut(values['-o'], res.result.documentText);
      if (values.json) {
        const { documentText, ...receipt } = res.result;
        process.stdout.write(`${JSON.stringify({ ...receipt, outputPath: values['-o'] }, null, 2)}\n`);
      } else {
        process.stderr.write(`[cli] 已写入 ${values['-o']}\n`);
      }
      process.exit(0);
    }
    if (values.inPlace) {
      writeOut(projectPath, res.result.documentText);
      if (values.json) {
        const { documentText, ...receipt } = res.result;
        process.stdout.write(`${JSON.stringify({ ...receipt, outputPath: projectPath, inPlace: true }, null, 2)}\n`);
      } else {
        process.stderr.write(`[cli] 已原地更新 ${projectPath}\n`);
      }
      process.exit(0);
    }

    process.stderr.write(`timing ${sub} 需要 -o <新工程> 或显式 --in-place；未写盘。\n`);
    process.stdout.write(`${res.stdout}\n`);
    process.exit(2);
  }

  process.stderr.write(timingCommandHelp() + '\n');
  process.exit(2);
}

function macroReapplyMain(args) {
  const { positionals, values } = parseValueOptions(args, [
    '-o', '--on-conflict', '--merge-strategy', '--group', '--stages',
    '--mover', '--target',
    '--srt', '--cues', '--speaker-map', '--role-tracks', '--role-lanes',
  ]);
  const [projectPath, macroPath] = positionals;

  if (!projectPath || args.includes('-h') || args.includes('--help') || values.missingO) {
    process.stderr.write(macroReapplyCommandHelp() + '\n');
    process.exit(args.includes('-h') || args.includes('--help') ? 0 : 2);
  }

  const mergeStrategy = values['--merge-strategy'] || values['--on-conflict'] || 'report-only';
  if (!['report-only', 'ours', 'theirs', 'drop-sidecar'].includes(mergeStrategy)) {
    process.stderr.write(`无效合并策略=${mergeStrategy}；可选 report-only | ours | theirs | drop-sidecar。\n`);
    process.exit(2);
  }
  const onConflict = mergeStrategy === 'drop-sidecar' ? 'drop-sidecar' : 'report-only';

  const projectText = readInput(projectPath);
  const macroText = macroPath ? readInput(macroPath) : null;
  // WP14-F：外部输入面（SRT cues / speakerMap / roleTracks / roleLanes）复用既有 CLI 参数与解析器。
  const parseJsonOption = (raw, label) => {
    if (!raw) return undefined;
    const trimmed = String(raw).trim();
    const text = trimmed.startsWith('{') || trimmed.startsWith('[') ? trimmed : readInput(raw);
    try {
      return JSON.parse(text);
    } catch (error) {
      process.stderr.write(`${label} 不是合法 JSON：${error.message}\n`);
      process.exit(2);
    }
  };
  let cues;
  if (values['--srt']) {
    const parsedSrt = parseSrtCommand(readInput(values['--srt']));
    if (parsedSrt.code !== 0) {
      process.stderr.write(`${parsedSrt.stdout || JSON.stringify(parsedSrt.result)}\n`);
      process.exit(parsedSrt.code || 1);
    }
    cues = parsedSrt.result.cues;
  } else if (values['--cues']) {
    cues = parseJsonOption(values['--cues'], '--cues');
  }
  const speakerMap = parseJsonOption(values['--speaker-map'], '--speaker-map');
  const roleTracks = parseJsonOption(values['--role-tracks'], '--role-tracks');
  const roleLanes = parseJsonOption(values['--role-lanes'], '--role-lanes');
  const stages = values['--stages']
    ? String(values['--stages']).split(',').map((item) => item.trim()).filter(Boolean)
    : undefined;
  const pipeline = args.includes('--pipeline');
  const res = reapplyMacroCommand(projectText, macroText, {
    pipeline,
    atomic: pipeline ? !args.includes('--no-atomic') : false,
    confirm: args.includes('--confirm'),
    repairW10: args.includes('--repair-w10'),
    derivedRuntime: args.includes('--derived-runtime'),
    stages,
    onConflict,
    mergeStrategy,
    autoTiming: args.includes('--auto-timing') || args.includes('--auto-timing-apply'),
    autoTimingApply: args.includes('--auto-timing-apply'),
    allowConfirmation: args.includes('--confirm'),
    allowRipple: args.includes('--allow-ripple'),
    converge: values['--group'] || null,
    moverId: values['--mover'] || null,
    targetId: values['--target'] || null,
    autoDialogueScopes: !args.includes('--no-auto-dialogue-scopes'),
    cues,
    speakerMap,
    roleTracks,
    roleLanes,
  });

  if (res.code !== 0 || !res.result?.documentText) {
    process.exit(emitCommandResult(res, true));
  }

  if (values['-o']) {
    writeOut(values['-o'], res.result.documentText);
    if (values.json) {
      const { documentText, ...receipt } = res.result;
      process.stdout.write(`${JSON.stringify({ ...receipt, outputPath: values['-o'] }, null, 2)}\n`);
    } else {
      process.stderr.write(`[cli] 已写入 ${values['-o']}\n`);
    }
    process.exit(0);
  }
  if (values.inPlace) {
    writeOut(projectPath, res.result.documentText);
    if (values.json) {
      const { documentText, ...receipt } = res.result;
      process.stdout.write(`${JSON.stringify({ ...receipt, outputPath: projectPath, inPlace: true }, null, 2)}\n`);
    } else {
      process.stderr.write(`[cli] 已原地更新 ${projectPath}\n`);
    }
    process.exit(0);
  }

  process.stderr.write('project reapply-macro 需要 -o <新工程> 或显式 --in-place；未写盘。\n');
  process.stdout.write(`${res.stdout}\n`);
  process.exit(2);
}

function emitCombatMutationWrite(res, { outPath, inPlace, projectPath, asJson, usage }) {
  if (res.code !== 0 || !res.result?.documentText) {
    process.exit(emitCommandResult(res, true));
  }

  if (!outPath && !inPlace) {
    process.stderr.write(`${usage}\n`);
    process.stderr.write('需要 -o <新工程> 或显式 --in-place；未写盘。\n');
    process.stdout.write(`${res.stdout}\n`);
    process.exit(2);
  }

  if (outPath) {
    writeOut(outPath, res.result.documentText);
    process.stderr.write(`[cli] 已写入 ${outPath}\n`);
  } else {
    writeOut(projectPath, res.result.documentText);
    process.stderr.write(`[cli] 已原地更新 ${projectPath}\n`);
  }

  if (asJson) {
    const { documentText, ...receipt } = res.result;
    process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
  }
  process.exit(0);
}

function combatMain(args) {
  let sub = args[0];
  let curveAction = null;
  let restArgs = args.slice(1);
  if (sub === 'curve') {
    curveAction = args[1] || null;
    restArgs = args.slice(2);
  }
  const { positionals, values } = parseValueOptions(restArgs, [
    '--edge',
    '--role',
    '--attack-node',
    '--defense-node',
    '--attack-track',
    '--defense-track',
    '--target-track',
    '--to-track',
    '--attack-type',
    '--defense-type',
    '--contact',
    '--attack-time',
    '--defense-time',
    '--distance',
    '--attack-duration',
    '--defense-duration',
    '--sample-hz',
    '--time',
    '--start',
    '--end',
    '--warp-in',
    '--warp-out',
    '--direction',
    '--speed',
    '--before',
    '--after',
    '--defense-share',
    '--approach-speed',
    '--separate-speed',
    '--speed-cap',
    '--peak-frac',
    '--max-peak-delta',
    '--ops-file',
    '--ops-json',
    '--project-name',
    '-o',
  ]);

  const fullHelp = `${combatCommandHelp()}\n${combatMutationHelp()}\n${derivedRepairHelp()}`;

  if (!sub || sub === '-h' || sub === '--help') {
    process.stderr.write(`${fullHelp}\n`);
    process.exit(sub === '-h' || sub === '--help' ? 0 : 2);
  }

  const projectPath = positionals[0];
  if (!projectPath) {
    process.stderr.write(`${fullHelp}\n`);
    process.exit(2);
  }

  if (sub === 'curve') {
    if (!curveAction || curveAction === '-h' || curveAction === '--help') {
      process.stderr.write(`${fullHelp}\n`);
      process.exit(curveAction === '-h' || curveAction === '--help' ? 0 : 2);
    }
    if (!['get', 'set', 'reset'].includes(curveAction)) {
      process.stderr.write(`未知 combat curve 动作：${curveAction}（可用：get / set / reset）\n${fullHelp}\n`);
      process.exit(2);
    }
  }

  const projectText = readInput(projectPath);
  const numberOrUndefined = (value) => (value === undefined ? undefined : Number(value));

  if (sub === 'batch') {
    let ops = null;
    try {
      const opsText = values['--ops-json']
        ? String(values['--ops-json'])
        : readInput(values['--ops-file'] || positionals[1] || '');
      if (!opsText) throw new Error('缺少 ops 文件（位置参数第 2 个或 --ops-file，或用 --ops-json）');
      const parsed = JSON.parse(opsText);
      ops = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.operations) ? parsed.operations : null);
    } catch (error) {
      process.stderr.write(`combat batch ops 解析失败：${error.message}\n`);
      process.exit(2);
    }
    const batchResult = applyCombatBatchCommand(projectText, ops, {
      projectName: values['--project-name'] || undefined,
    });
    emitCombatMutationWrite(batchResult, {
      outPath: values['-o'] || null,
      inPlace: Boolean(values.inPlace),
      projectPath,
      asJson: Boolean(values.json),
      usage: combatMutationHelp(),
    });
  }

  if (sub === 'curve') {
    if (curveAction === 'get') {
      const res = getCombatCurveCommand(projectText, { edgeId: values['--edge'] || null });
      process.exit(emitCommandResult(res, values.json));
    }
    const curveOptions = {
      edgeId: values['--edge'] || null,
      direction: values['--direction'] || null,
      speed: numberOrUndefined(values['--speed']),
      before: numberOrUndefined(values['--before']),
      after: numberOrUndefined(values['--after']),
      defenseShare: numberOrUndefined(values['--defense-share']),
      approachSpeed: numberOrUndefined(values['--approach-speed']),
      separateSpeed: numberOrUndefined(values['--separate-speed']),
      approachEnvelope: values.approachEnvelope === true || values['--approach-envelope'] === 'true',
      speedCap: numberOrUndefined(values['--speed-cap']),
      peakFrac: numberOrUndefined(values['--peak-frac']),
      maxPeakDelta: numberOrUndefined(values['--max-peak-delta']),
    };
    const mutationResult = curveAction === 'set'
      ? setCombatCurveCommand(projectText, curveOptions)
      : resetCombatCurveCommand(projectText, curveOptions);
    emitCombatMutationWrite(mutationResult, {
      outPath: values['-o'] || null,
      inPlace: Boolean(values.inPlace),
      projectPath,
      asJson: Boolean(values.json),
      usage: combatMutationHelp(),
    });
  }

  if (sub === 'share') {
    const mutationResult = setCombatShareCommand(projectText, {
      edgeId: values['--edge'] || null,
      defenseShare: numberOrUndefined(values['--defense-share']),
    });
    emitCombatMutationWrite(mutationResult, {
      outPath: values['-o'] || null,
      inPlace: Boolean(values.inPlace),
      projectPath,
      asJson: Boolean(values.json),
      usage: combatMutationHelp(),
    });
  }

  if (sub === 'edges') {
    const res = listCombatEdgesCommand(projectText);
    process.exit(emitCommandResult(res, values.json));
  }

  if (sub === 'preflight') {
    const res = preflightCombatCommand(projectText, {
      edgeId: values['--edge'] || null,
      attackNodeId: values['--attack-node'] || null,
      defenseNodeId: values['--defense-node'] || null,
      time: numberOrUndefined(values['--time']),
    });
    process.exit(emitCommandResult(res, values.json));
  }

  if (sub === 'preview') {
    const res = previewCombatCommand(projectText, {
      edgeId: values['--edge'] || null,
      attackNodeId: values['--attack-node'] || null,
      defenseNodeId: values['--defense-node'] || null,
      time: numberOrUndefined(values['--time']),
      startTime: numberOrUndefined(values['--start']),
      endTime: numberOrUndefined(values['--end']),
      sampleHz: numberOrUndefined(values['--sample-hz']),
    });
    process.exit(emitCommandResult(res, values.json));
  }

  if (sub === 'align') {
    if (!values['--edge'] && (!values['--attack-node'] || !values['--defense-node'])) {
      process.stderr.write('combat align 需要 --edge <id>，或同时提供 --attack-node 与 --defense-node。\n');
      process.stderr.write(`${combatCommandHelp()}\n`);
      process.exit(2);
    }
    if (values['--role'] && !['attack', 'defense'].includes(values['--role'])) {
      process.stderr.write('--role 只能是 attack 或 defense。\n');
      process.exit(2);
    }

    const res = alignCombatCommand(projectText, {
      edgeId: values['--edge'] || null,
      attackNodeId: values['--attack-node'] || null,
      defenseNodeId: values['--defense-node'] || null,
      role: values['--role'] || 'defense',
    });

    if (res.code !== 0 || !res.result?.documentText) {
      process.exit(emitCommandResult(res, true));
    }

    if (values['-o']) {
      writeOut(values['-o'], res.result.documentText);
      process.stderr.write(`[cli] 已写入 ${values['-o']}\n`);
      process.exit(0);
    }
    if (values.inPlace) {
      writeOut(projectPath, res.result.documentText);
      process.stderr.write(`[cli] 已原地更新 ${projectPath}\n`);
      process.exit(0);
    }

    process.stderr.write('combat align 需要 -o <新工程> 或显式 --in-place；未写盘。\n');
    process.stdout.write(`${res.stdout}\n`);
    process.exit(2);
  }

  if (sub === 'repair-derived') {
    const res = repairW10DerivedArtifactsCommand(projectText, {
      dryRun: args.includes('--dry-run'),
      rebakeStale: args.includes('--rebake-stale'),
      clearInvalid: args.includes('--clear-invalid'),
      clearMissingEndpoints: args.includes('--clear-missing-endpoints'),
      edgeIds: values['--edge'] || null,
      sampleHz: numberOrUndefined(values['--sample-hz']),
      warpIn: numberOrUndefined(values['--warp-in']),
      warpOut: numberOrUndefined(values['--warp-out']),
    });

    if (res.code !== 0 || !res.result?.documentText) {
      process.exit(emitCommandResult(res, values.json));
    }

    emitCombatMutationWrite(res, {
      outPath: values['-o'] || null,
      inPlace: Boolean(values.inPlace),
      projectPath,
      asJson: Boolean(values.json),
      usage: derivedRepairHelp(),
    });
  }

  const mutationOptions = {
    edgeId: values['--edge'] || null,
    role: values['--role'] || null,
    attackNodeId: values['--attack-node'] || null,
    defenseNodeId: values['--defense-node'] || null,
    attackTrackId: values['--attack-track'] || null,
    defenseTrackId: values['--defense-track'] || null,
    targetTrackId: values['--to-track'] || values['--target-track'] || null,
    attackType: values['--attack-type'] || null,
    defenseType: values['--defense-type'] || null,
    defenseNodeId: values['--defense-node'] || null,
    contactAt: numberOrUndefined(values['--contact']),
    attackTime: numberOrUndefined(values['--attack-time']),
    defenseTime: numberOrUndefined(values['--defense-time']),
    distance: numberOrUndefined(values['--distance']),
    attackDuration: numberOrUndefined(values['--attack-duration']),
    defenseDuration: numberOrUndefined(values['--defense-duration']),
    sampleHz: numberOrUndefined(values['--sample-hz']),
    warpIn: numberOrUndefined(values['--warp-in']),
    warpOut: numberOrUndefined(values['--warp-out']),
    direction: values['--direction'] || null,
    speed: numberOrUndefined(values['--speed']),
    before: numberOrUndefined(values['--before']),
    after: numberOrUndefined(values['--after']),
  };

  let mutationResult = null;
  if (sub === 'create') {
    mutationResult = createCombatPairCommand(projectText, mutationOptions);
  } else if (sub === 'append') {
    mutationResult = appendCombatAttackCommand(projectText, mutationOptions);
  } else if (sub === 'move-endpoint') {
    mutationResult = moveCombatEndpointCommand(projectText, mutationOptions);
  } else if (sub === 'bake') {
    mutationResult = bakeCombatEdgeCommand(projectText, mutationOptions);
  } else if (sub === 'clear-bake') {
    mutationResult = clearCombatBakeCommand(projectText, mutationOptions);
  } else if (sub === 'undo') {
    mutationResult = undoCombatCommand(projectText, mutationOptions);
  } else if (sub === 'redo') {
    mutationResult = redoCombatCommand(projectText, mutationOptions);
  }

  if (mutationResult) {
    emitCombatMutationWrite(mutationResult, {
      outPath: values['-o'] || null,
      inPlace: Boolean(values.inPlace),
      projectPath,
      asJson: Boolean(values.json),
      usage: combatMutationHelp(),
    });
  }

  process.stderr.write(`${fullHelp}\n`);
  process.exit(2);
}

function journalMain(args) {
  const sub = args[0];
  const { positionals, values } = parseValueOptions(args.slice(1), []);

  if (!sub || sub === '-h' || sub === '--help') {
    process.stderr.write(`${commandJournalHelp()}\n`);
    process.exit(sub === '-h' || sub === '--help' ? 0 : 2);
  }

  if (sub !== 'show') {
    process.stderr.write(`${commandJournalHelp()}\n`);
    process.exit(2);
  }

  const projectPath = positionals[0];
  if (!projectPath) {
    process.stderr.write(`${commandJournalHelp()}\n`);
    process.exit(2);
  }

  const res = inspectCommandJournal(readInput(projectPath));
  process.exit(emitCommandResult(res, values.json));
}

function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const rest = argv.slice(1);

  switch (cmd) {
    case 'doc':
      docMain(rest);
      return;
    case 'project':
    case 'timeline':
      projectMain(cmd, rest);
      return;
    case 'srt':
      srtMain(rest);
      return;
    case 'speaker':
      speakerMain(rest);
      return;
    case 'dialogue':
      dialogueMain(rest);
      return;
    case 'schedule':
      scheduleMain(rest);
      return;
    case 'timing':
      timingMain(rest);
      return;
    case 'combat':
      combatMain(rest);
      return;
    case 'journal':
      journalMain(rest);
      return;
    case 'recipe':
      recipeMain(rest);
      return;
    case 'convert': {
      const src = findSrc(rest);
      process.exit(emit(convertToMacro(readInput(src)), getOpt(rest, '-o')));
    }
    case 'analyze': {
      const src = findSrc(rest);
      process.exit(emit(analyzeToMacro(readInput(src)), getOpt(rest, '-o')));
    }
    case 'llm': {
      const src = findSrc(rest);
      const base = getOpt(rest, '--server') || 'http://localhost:5010';
      const out = getOpt(rest, '-o');
      llmToMacro(readInput(src), base).then(res => {
        const code = emit(res, out);
        // ★ 不立即 process.exit（fetch 句柄未关闭会在 Windows 触发
        //   "Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)" 崩溃）。
        //   改用 exitCode，让事件循环自然排空后再退出。
        process.exitCode = code;
      }).catch(e => {
        process.stderr.write(`[cli] LLM 转译异常：${e.message}\n`);
        process.exitCode = 1;
      });
      return; // ★ 阻止 fall through 到 macro（llm 是异步，不能立即 exit）
    }
    case 'macro': {
      const src = findSrc(rest);
      const exitResult = storyboardToMacroExit(readInput(src));
      const res = exitResult.ok
        ? { code: 0, stdout: exitResult.output || '' }
        : {
          code: 1,
          stderr: '[cli] 出口合同未通过：\n' + (exitResult.errors || ['[cli] 未产出宏语言']).map(e => `  - ${e}`).join('\n') + '\n',
        };
      process.exit(emit(res, getOpt(rest, '-o')));
    }
    case 'validate': {
      const src = findSrc(rest);
      process.exit(emit(validateMacroText(readInput(src)), null));
    }
    case 'lint': {
      const src = findSrc(rest);
      const errs = lintMacro(readInput(src));
      if (errs.length === 0) process.exit(0);
      process.stdout.write(errs.join('\n') + '\n');
      process.exit(1);
    }
    case 'fields': {
      if (rest.includes('--duration')) {
        const eq = rest.find(a => String(a).startsWith('--duration='));
        const type = (eq ? eq.slice('--duration='.length) : rest.find(a => !a.startsWith('--'))) || '';
        if (rest.includes('--json')) {
          process.stdout.write(JSON.stringify(durationContractJson(type), null, 2) + '\n');
        } else {
          process.stdout.write(durationFieldsText(type));
        }
        process.exit(0);
      }
      process.exit(emit({ code: 0, stdout: fieldsText() }, null));
    }
    case 'converge': {
      // 自动汇流扫描：扫多条人物轨，发现时间重叠且距离合格的动作簇 → 建议 group 镜头。
      //   默认 --report：人类可读报告；--apply：只打印可追加到 [镜头] 段的 group 行。
      //   --radius <n> 覆盖默认 8 格。浏览器侧同算法（js/converge-detect.mjs）。
      const src = findSrc(rest);
      const opts = { apply: rest.includes('--apply') };
      const rRaw = getOpt(rest, '--radius');
      if (rRaw) { const rv = parseFloat(rRaw); if (Number.isFinite(rv)) opts.radius = rv; }
      // --combo=reverse 或 --combo reverse：组主行后追加 F1–F4 副本行（纯计划见 js/combo-presets.mjs）
      const comboEq = rest.find(a => a.startsWith('--combo='));
      const comboRaw = comboEq ? comboEq.slice('--combo='.length) : getOpt(rest, '--combo');
      if (comboRaw) opts.combo = comboRaw;
      // --cuts=0.25,0.5,0.75：覆盖叠层切分点（相对组时长分数）。缺省 0.25/0.5/0.75；
      //   仅在 --combo=reverse 下有意义，纯模块 normalizeOverlapCuts 负责单调/最小间隔兜底。
      const cutsEq = rest.find(a => a.startsWith('--cuts='));
      const cutsRaw = cutsEq ? cutsEq.slice('--cuts='.length) : getOpt(rest, '--cuts');
      if (cutsRaw) {
        const arr = String(cutsRaw).split(',').map(s => parseFloat(s.trim())).filter(x => Number.isFinite(x));
        if (arr.length) opts.cuts = arr;
      }
      process.exit(emit(convergeScanMacro(readInput(src), opts), getOpt(rest, '-o')));
    }
    case '-h':
    case '--help':
      usage(); process.exit(0);
    case undefined:
      usage(); process.exit(0);
    default:
      process.stderr.write(`[cli] 未知命令：${cmd}\n\n`);
      usage();
      process.exit(2);
  }
}

main();
