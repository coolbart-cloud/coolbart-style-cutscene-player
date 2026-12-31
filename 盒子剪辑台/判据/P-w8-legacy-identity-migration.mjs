#!/usr/bin/env node
/**
 * W8DATA-01：旧工程稳定身份迁移规划判据。
 *
 * 覆盖确定性 legacy id、已有身份不覆盖、重复指纹歧义、sidecar 未匹配诊断、
 * 证据不足的父子引用、内存提升与保存重开幂等，以及 project inspect 只读报告。
 */

import {
  planLegacyIdentityMigration,
  applyLegacyIdentityPromotions,
  legacyConvergeIdForFingerprint,
  LEGACY_IDENTITY_MIGRATION_SCHEMA,
} from '../js/legacy-identity-migration.mjs?v=202612292140';
import {
  cameraFingerprint,
  captionFingerprint,
  serializeProjectDocument,
} from '../js/interchange/project-document.mjs?v=202612292140';
import { CutPlayer } from '../js/cut-player.js?v=202612292140';
import { inspectProjectText } from '../lib/cli-project.mjs?v=202612292140';
import {
  initProjectSessionState,
  handleProjectMessage,
} from '../lib/cli-project-serve.mjs?v=202612292140';

let green = 0;
let red = 0;
const failures = [];

function ok(cond, label, detail = '') {
  if (cond) {
    green += 1;
    console.log(`  ok  ${label}`);
  } else {
    red += 1;
    failures.push(label);
    console.error(`  FAIL ${label}${detail ? ` :: ${detail}` : ''}`);
  }
}

function groupNode(id, overrides = {}) {
  return {
    id,
    type: 'group',
    time: 4,
    duration: 4,
    group: 'A,B',
    subjects: 'A,B',
    ...overrides,
  };
}

function hostWith(nodes = [], subtitles = [], tracks = []) {
  return {
    tracks,
    cameraTrack: { nodes },
    subtitles,
  };
}

console.log('A 组 汇流组确定性迁移规划');
{
  const node = groupNode('runtime-old-1');
  const plan = planLegacyIdentityMigration(hostWith([node]), null);
  const expectedId = legacyConvergeIdForFingerprint(JSON.stringify(cameraFingerprint(node)));

  ok(plan.schema === LEGACY_IDENTITY_MIGRATION_SCHEMA, 'A1 迁移报告带版本化 schema');
  ok(plan.migrationChain?.[0]?.id === 'W8DATA-01-legacy-converge-report', 'A2 登记 W8DATA-01 迁移链');
  ok(plan.counts.convergePromotions === 1, 'A3 唯一无身份组生成一条提升计划', JSON.stringify(plan.counts));
  ok(plan.convergePromotions[0]?.proposedConvergeId === expectedId,
    'A4 proposed id 来自语义指纹而不是易变运行时 id');
  ok(/^legacy-[0-9a-f]{16}$/.test(expectedId), 'A5 legacy id 只使用宏 convergeId 可往返字符集');
  ok(plan.convergePromotions[0]?.runtimeId === 'runtime-old-1', 'A6 运行时 id 仅作为当前内存定位线索保留');

  const changedTime = groupNode('runtime-old-2', { time: 5 });
  const plan2 = planLegacyIdentityMigration(hostWith([changedTime]), null);
  ok(plan2.convergePromotions[0].proposedConvergeId !== expectedId,
    'A7 起始时间变化会改变语义指纹和 legacy id');

  const stable = groupNode('stable-1', { convergeId: 'root-a' });
  const stablePlan = planLegacyIdentityMigration(hostWith([stable]), null);
  ok(stablePlan.counts.convergePromotions === 0
    && stablePlan.counts.stableGroups === 1,
    'A8 已有 convergeId 不覆盖、不重复提升');

  const duplicatePlan = planLegacyIdentityMigration(
    hostWith([groupNode('dup-1'), groupNode('dup-2')]),
    null
  );
  ok(duplicatePlan.counts.convergePromotions === 0
    && duplicatePlan.ambiguous.some((item) => item.code === 'DUPLICATE_GROUP_FINGERPRINT'),
    'A9 重复组指纹标记 ambiguous，不把两个组提升为同一个 id',
    JSON.stringify(duplicatePlan.ambiguous));
}

console.log('B 组 sidecar 匹配、未匹配记录与父子证据');
{
  const group = groupNode('g-runtime');
  const caption = { time: 1, duration: 1.2, speaker: 'A', text: '你好' };
  const sidecar = {
    schema: 'voxel.project-sidecar/v1',
    version: 1,
    nodes: [
      { id: 'action-1', walkIdemKey: 'walk-key-1' },
      { id: 'ghost-action', walkIdemKey: 'ghost' },
    ],
    cameraNodes: [
      {
        id: 'g-runtime',
        fp: cameraFingerprint(group),
        seqStepKey: 'seq-step-1',
      },
      { id: 'ghost-camera', seqStepKey: 'ghost-camera-step' },
    ],
    captions: [
      {
        fingerprint: captionFingerprint(caption),
        sourceCueIds: ['cue-1'],
        dialogueId: 'dlg-1',
      },
      {
        fingerprint: '9|9|X|丢失字幕',
        sourceCueIds: ['cue-ghost'],
      },
    ],
  };
  const host = hostWith(
    [
      group,
      { id: 'cut-1', type: 'cut', time: 5, convergeId: 'old-root' },
    ],
    [caption],
    [{
      id: 'A',
      nodes: [{ id: 'action-1', type: 'walk', time: 0, convergeId: 'old-root' }],
    }]
  );
  const doc = {
    version: 1,
    sidecar,
    state: { speakerMaps: { byConvergence: { 'speaker-scope': { A: 'lead' }, '*': { B: 'support' } } } },
  };
  const plan = planLegacyIdentityMigration(host, doc);

  ok(plan.fingerprintMatches.some((item) => item.channel === 'cameraNodes'
    && item.recordId === 'g-runtime' && item.matchBy === 'id'),
    'B1 相机 sidecar 可按当前重建 id 匹配');
  ok(plan.fingerprintMatches.some((item) => item.channel === 'captions'
    && item.matchBy === 'fingerprint'),
    'B2 字幕 sidecar 按时间/文本指纹匹配');
  ok(plan.unmatchedSidecar.some((item) => item.channel === 'nodes' && item.recordId === 'ghost-action')
    && plan.unmatchedSidecar.some((item) => item.channel === 'cameraNodes' && item.recordId === 'ghost-camera')
    && plan.unmatchedSidecar.some((item) => item.channel === 'captions'),
    'B3 未匹配动作/相机/字幕只进入诊断，不创建幽灵节点');
  ok(plan.parentRelationsUnknown.some((item) => item.convergeId === 'old-root')
    && plan.parentRelationsUnknown.some((item) => item.convergeId === 'speaker-scope'),
    'B4 未命中根组的镜头引用和 speaker 作用域标记为父子关系待证');
  ok(!plan.parentRelationsUnknown.some((item) => item.convergeId === '*'),
    'B5 默认 * 作用域不是缺失根组父子关系');

  const applied = applyLegacyIdentityPromotions(host, plan);
  ok(applied.length === 1 && group.convergeId === plan.convergePromotions[0].proposedConvergeId,
    'B6 apply 只写唯一 ready 组，不处理 ghost/ambiguous 引用');
  ok(host.cameraTrack.nodes[1].convergeId === 'old-root',
    'B7 不批量改写子镜头旧引用；父子映射需额外证据或显式迁移');

  applyLegacyIdentityPromotions(host, plan);
  ok(applied.length === 1, 'B8 重复 apply 不产生第二条提升（节点已有 id 后跳过）');
}

console.log('C 组 重复字幕指纹不按顺序猜配');
{
  const caption = { time: 2, duration: 1, speaker: 'A', text: '重复' };
  const host = hostWith([], [caption, { ...caption, id: 'second' }]);
  const doc = {
    sidecar: {
      captions: [
        { fingerprint: captionFingerprint(caption), dialogueId: 'one' },
        { fingerprint: captionFingerprint(caption), dialogueId: 'two' },
      ],
    },
  };
  const plan = planLegacyIdentityMigration(host, doc);
  ok(plan.ambiguous.some((item) => item.code === 'SIDECAR_FINGERPRINT_CARDINALITY_MISMATCH'),
    'C1 同指纹字幕存在多候选时迁移报告标记歧义；实际字段合并仍由既有 sidecar merge 决定');

  const mismatch = planLegacyIdentityMigration(
    hostWith([], [caption]),
    { sidecar: { captions: [
      { fingerprint: captionFingerprint(caption), dialogueId: 'one' },
      { fingerprint: captionFingerprint(caption), dialogueId: 'two' },
    ] } }
  );
  ok(mismatch.ambiguous.some((item) => item.code === 'SIDECAR_FINGERPRINT_CARDINALITY_MISMATCH')
    && mismatch.unmatchedSidecar.length === 2,
    'C2 1 个宿主对 2 条 sidecar 时不选第一条静默配对');
}

console.log('D 组 真实 CutPlayer 打开→导出→重开幂等');
{
  CutPlayer.prototype._init = function initHeadlessDataOnly() {};
  const macroText = [
    '[场景]',
    'type=plains',
    '',
    '[镜头]',
    '0: group group=A,B subjects=A,B radius=8 dur=4',
    '',
  ].join('\n');

  const firstDoc = serializeProjectDocument({ macroText, name: 'legacy-group' });
  const player1 = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  const imported1 = player1.importProjectDocument(firstDoc);
  const group1 = player1.cameraTrack.nodes.find((node) => node.type === 'group');

  ok(imported1.ok && imported1.identityMigration?.counts?.convergePromotions === 1,
    'D1 工程导入返回 W8DATA-01 迁移报告', JSON.stringify(imported1.identityMigration?.counts));
  ok(/^legacy-[0-9a-f]{16}$/.test(group1?.convergeId || ''),
    'D2 唯一旧组在 sidecar 合并后获得内存 legacy convergeId');

  const exported = player1.exportProjectDocument({ name: 'legacy-group-saved' });
  const savedId = group1.convergeId;
  ok(exported.macroText.includes(`convergeId=${savedId}`),
    'D3 显式导出/保存时 legacy id 进入宏真源；未保存前原文件不被改写');

  const player2 = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  const imported2 = player2.importProjectDocument(JSON.stringify(exported));
  const group2 = player2.cameraTrack.nodes.find((node) => node.type === 'group');

  ok(imported2.identityMigration?.counts?.convergePromotions === 0,
    'D4 保存后重开不再生成新迁移 id');
  ok(group2?.convergeId === savedId,
    'D5 宏重建后 legacy id 幂等恢复', `${group2?.convergeId} !== ${savedId}`);
}

console.log('E 组 CLI inspect 只读输出迁移报告');
{
  const macroText = '[镜头]\n0: group group=A,B dur=2\n';
  const doc = serializeProjectDocument({ macroText, name: 'cli-legacy' });
  const run = inspectProjectText(JSON.stringify(doc), { json: true });
  const json = JSON.parse(run.stdout);

  ok(run.code === 0, 'E1 inspect 退出码为 0', run.stderr);
  ok(json.identityMigration?.schema === LEGACY_IDENTITY_MIGRATION_SCHEMA,
    'E2 JSON 结果包含 identityMigration schema');
  ok(json.identityMigration?.counts?.convergePromotions === 1,
    'E3 只读 CLI 报告可提升组，但不写文件');
  ok(json.warnings.some((item) => item.code === 'LEGACY_GROUP_WITHOUT_CONVERGE_ID'),
    'E4 保留旧缺身份警告并明确检查命令不改写文件');
}

console.log('F 组 project serve 显式保存后重开幂等');
{
  const macroText = '[镜头]\n0: group group=A,B dur=2\n';
  const original = JSON.stringify(serializeProjectDocument({ macroText, name: 'serve-legacy' }));
  const files = new Map([['legacy.voxel.json', original]]);
  const io = {
    readFile: (p) => files.get(p),
    atomicWrite: (p, text) => files.set(p, text),
  };
  const call = async (state, method, params = {}) => {
    const raw = await handleProjectMessage(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      state,
      io
    );
    return { state: raw.state, response: raw.response };
  };

  let state = initProjectSessionState();
  let r = await call(state, 'project.open', { path: 'legacy.voxel.json' });
  state = r.state;
  const firstId = state.host.cameraTrack.nodes.find((n) => n.type === 'group')?.convergeId;

  ok(r.response.ok && r.response.result.dirty === true,
    'F1 打开旧组工程后迁移只形成待保存 dirty 状态，不直接写盘');
  ok(files.get('legacy.voxel.json') === original,
    'F2 project.open 不修改原文件');
  ok(state.documentText.includes(`convergeId=${firstId}`),
    'F3 待保存导出文本包含内存 legacy id');

  r = await call(state, 'project.save', {});
  state = r.state;
  ok(r.response.ok && r.response.result.dirty === false,
    'F4 显式 project.save 成功并清除 dirty');
  ok(files.get('legacy.voxel.json') !== original && files.get('legacy.voxel.json').includes(firstId),
    'F5 保存动作才把 legacy id 写入目标文件');

  r = await call(initProjectSessionState(), 'project.open', { path: 'legacy.voxel.json' });
  const reopenedId = r.state.host.cameraTrack.nodes.find((n) => n.type === 'group')?.convergeId;
  ok(r.response.ok && r.response.result.dirty === false,
    'F6 保存后重开无新迁移且工程不脏');
  ok(reopenedId === firstId
    && r.response.result.identityMigration.counts.convergePromotions === 0,
    'F7 长会话保存/重开 legacy id 幂等');
}

console.log(`\n${red === 0 ? '✅' : '❌'} P-w8-legacy-identity-migration: ${green} green / ${red} red`);
if (red) {
  for (const item of failures) console.error(` - ${item}`);
  process.exit(1);
}
