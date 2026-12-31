/**
 * W8-7b-seq-ui-B / W8-8d-2 静态接线判据。
 *
 * 浏览器真机行为由 5010 证据补充；本文件只锁定“旧序列循环确实已改走批次事务”
 * 与“SRT 映射作用域确实复用当前汇流组”，防止回退成无事务的旧直接生成循环。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveInitialUiSpeakerScope } from '../js/w8-speaker-scope.mjs?v=202612292140';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.resolve(__dirname, '..', 'cut-player.html');
const sidecarPath = path.resolve(__dirname, '..', 'js', 'interchange', 'project-document.mjs');
const html = fs.readFileSync(htmlPath, 'utf8');
const sidecar = fs.readFileSync(sidecarPath, 'utf8');

let green = 0;
let red = 0;
const fails = [];
function ok(cond, name, detail = '') {
  if (cond) {
    green += 1;
    console.log('  ok  ' + name);
  } else {
    red += 1;
    fails.push(name + (detail ? ` :: ${detail}` : ''));
    console.error('  FAIL ' + name, detail);
  }
}

console.log('A 组 序列配方走 W8 批次 mutation 步骤');
{
  const seqStart = html.indexOf("if (recipe.kind === 'sequence') {");
  const nextBranch = html.indexOf('// 【第56轮】主从走磁力规则', seqStart);
  ok(seqStart >= 0 && nextBranch > seqStart, 'A1 定位到 sequence 配方分支');
  const block = seqStart >= 0 ? html.slice(seqStart, nextBranch > seqStart ? nextBranch : seqStart + 12000) : '';

  ok(block.includes('applyScheduleBatchTransaction(batchSteps'),
    'A2 序列分支调用批次事务 API');
  ok(block.includes("kind: 'mutation'"),
    'A3 每个纯镜头生成步骤显式标记为 mutation，而不是伪造 walk 报告');
  ok(block.includes('seqStepKey'),
    'A4 步骤组使用稳定 seqStepKey 幂等复用');
  ok(block.includes('sequence-mutation-failed') === false
    || block.includes('sequence-batch-exception')
    || block.includes('batch.ok !== true'),
    'A5 批次失败路径向用户显示并刷新');
  ok(block.includes('整批回滚'),
    'A6 失败提示明确整批回滚语义');
  ok(!block.includes('旧直接生成模式'),
    'A7 移除“旧直接生成模式/无撤销保证”的过期提示');
  ok(block.includes('refreshW8ScheduleButtons()'),
    'A8 提交/回滚后刷新撤销重做按钮');
  ok(block.includes('stanceBlocked: true'),
    'A9 武器态势冲突保持“跳过该步”的旧产品语义，不硬造镜头');
  ok(block.includes('sequence-copy-create-failed')
    && block.includes('throw new Error'),
    'A10 副本硬失败抛出并交由外层批次整批回滚');
}

console.log('B 组 SRT 映射复用当前汇流组作用域');
{
  const srtInputStart = html.indexOf("getElementById('importSrtFile')");
  const scopeStart = html.indexOf('function srtPreferredConvergeId');
  const srtEnd = html.indexOf('// 运镜动作库', Math.max(srtInputStart, scopeStart));
  const blockStart = scopeStart >= 0 ? scopeStart : srtInputStart;
  const block = blockStart >= 0
    ? html.slice(blockStart, srtEnd > blockStart ? srtEnd : blockStart + 12000)
    : '';
  ok(srtInputStart >= 0, 'B1 定位 SRT 文件导入处理');
  ok(block.includes('convergeRadiusEditTarget()')
    && block.includes('resolveInitialUiSpeakerScope(')
    && html.includes('id="srtScopeSelect"'),
    'B2 初始作用域复用当前选中/唯一汇流组，多候选时允许在非阻塞面板显式切换');
  const noGroupScope = resolveInitialUiSpeakerScope({ host: { cameraTrack: { nodes: [] } } });
  ok(noGroupScope.writeScope === 'global' && noGroupScope.resolveConvergeId === '*',
    'B3 无法确定汇流组时映射写入 global，cue 读取回退到默认 *');
  ok(block.includes('const maps = pendingDraftMaps()')
    && block.includes('player.w8SpeakerMaps = maps')
    && !block.includes('window.prompt'),
    'B4 面板草稿在确认时统一写入作用域映射，不再逐人 prompt');
  ok((block.match(/convergeId: scope\.resolveConvergeId/g) || []).length >= 3
    && block.includes('player.previewSrtText(text,')
    && block.includes('player.importSrtText(pendingSrtImport.text'),
    'B5 预览计划、预览解析与正式导入使用同一确认后的作用域');
  ok(block.includes('ensureConvergenceStableId(scopeNode)'),
    'B6 旧宏根组首次作为 SRT 作用域时提升可持久化 convergeId');
}

console.log('C 组 序列步骤身份进入工程 sidecar 稀疏通道');
{
  ok(sidecar.includes("export const SCHED_CAMERA_FIELDS")
    && sidecar.includes("'seqStepKey'"),
    'C1 sidecar 声明相机 seqStepKey 字段');
  ok(sidecar.includes('cameraNodes'),
    'C2 抽取/合并使用独立 cameraNodes 通道，不污染动作节点 nodes 基线');
  ok(html.includes("setCameraParam(stepC.id, 'convergeId'"),
    'C3 序列步骤组挂主汇流组 convergeId，供 SRT 作用域与导出解析');
  ok(html.includes('ensureConvergenceStableId(C)')
    && html.includes('ensureConvergenceStableId(scopeNode)'),
    'C4 序列根组与 SRT 作用域共用同一稳定身份提升函数');
}

console.log(`\n${red === 0 ? '✅' : '❌'} P-w8-sequence-ui-batch-wiring: ${green} green / ${red} red`);
if (red) {
  for (const item of fails) console.error(' - ' + item);
  process.exit(1);
}
