#!/usr/bin/env node
/**
 * P-w11-macro-playback-reapply.mjs — W11 WP08-C2
 *
 * 宏抽屉“应用文本”是当前工程的宏投影重建，而不是打开外部宏：
 * node.playback 不进入宏文本，必须在重建后按稳定 id/指纹合并回同名节点。
 * 顶部外部宏导入仍保持纯宏替换语义，避免把旧工程策略带给陌生宏。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const { CutPlayer } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href));
const pairService = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-pair-service.mjs')).href));
const projectDoc = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/interchange/project-document.mjs')).href));
const { createHeadlessCutPlayer } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/headless-cut-player.mjs')).href));
const projectServe = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-project-serve.mjs')).href));

CutPlayer.prototype._init = function initWp08c2MacroMerge() {};

let passed = 0;
let failed = 0;
function ok(condition, label, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const POLICY = Object.freeze({
  mode: 'hold-tail',
  rate: 1,
  hitstopSeconds: 0.1,
  tail: 'hold-last',
});

function findNode(player, id) {
  for (const track of player.tracks || []) {
    const node = (track.nodes || []).find((item) => item.id === id);
    if (node) return node;
  }
  return null;
}

function nodesByType(player, type) {
  const result = [];
  for (const track of player.tracks || []) {
    for (const node of track.nodes || []) {
      if (node.type === type) result.push(node);
    }
  }
  return result;
}

function createPlayerWithPlayback() {
  const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  player.tailDuration = 30;
  player.addTrack('hero', [-3, 0, 0]);
  player.addTrack('hero', [0, 0, 0]);
  const pair = pairService.applyCombatPair(player, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType: 'thrust_step',
    defenseType: 'parry_kick',
    contactAt: 3.2,
    distance: 1.6,
    attackDuration: 5,
    defenseDuration: 2,
  });
  if (!pair.ok) throw new Error(`fixture failed: ${JSON.stringify(pair.errors || pair.code)}`);
  const attackId = pair.attack.id;
  player.setPlaybackPolicy(attackId, POLICY);
  return { player, attackId, edgeId: pair.edges[0].id };
}

// C2-MACRO-01：抽取器只产生 playback 稀疏记录，不把 W9/W10 等其他 sidecar 混入本路径。
{
  const { player, attackId } = createPlayerWithPlayback();
  const sidecar = projectDoc.extractPlaybackSidecar(player);
  ok(sidecar.schema === projectDoc.PROJECT_SIDECAR_SCHEMA && Array.isArray(sidecar.nodes),
    'WP08C2-MACRO-01a extractPlaybackSidecar 返回 sidecar 结构');
  const record = sidecar.nodes.find((item) => item.id === attackId);
  ok(record && record.playback?.mode === 'hold-tail' && typeof record.fp === 'object',
    'WP08C2-MACRO-01b 记录包含 id、指纹与规范 playback',
    JSON.stringify(sidecar.nodes));
  ok(!('w10Combat' in sidecar) && !('w9Timing' in sidecar) && !('captions' in sidecar),
    'WP08C2-MACRO-01c 宏重应用只合并 playback，不暗带 W9/W10/字幕 sidecar');
}

// C2-MACRO-02：宏文本本身不携带策略，普通外部宏导入仍是 legacy 替换语义。
{
  const { player, attackId } = createPlayerWithPlayback();
  const macro = player.exportMacroLanguage();
  ok(!/hold-tail|hitstopSeconds|playback/.test(macro),
    'WP08C2-MACRO-02a 宏文本不泄漏 node.playback');

  player.importMacroLanguage(macro);
  const rebuilt = findNode(player, attackId);
  ok(rebuilt && rebuilt.playback === undefined,
    'WP08C2-MACRO-02b 直接 importMacroLanguage 不恢复策略（外部宏导入语义不变）');
}

// C2-MACRO-03：当前工程宏重应用按 nid 保留策略，并返回可展示的合并计数。
{
  const { player, attackId } = createPlayerWithPlayback();
  const macro = player.exportMacroLanguage();
  const result = player.applyMacroTextPreservingScheduling(macro);
  const rebuilt = findNode(player, attackId);

  ok(result?.ok === true && result.playbackMerge?.matchedNodes >= 1,
    'WP08C2-MACRO-03a 新方法返回 playback 合并报告',
    JSON.stringify(result?.playbackMerge || result));
  ok(rebuilt?.playback?.mode === 'hold-tail'
    && rebuilt.playback.hitstopSeconds === 0.1
    && rebuilt.playback.tail === 'hold-last',
    'WP08C2-MACRO-03b 同 nid 重建后 hold-tail 策略保留',
    JSON.stringify(rebuilt?.playback));
  ok(result.playbackMerge.matchedNodesById >= 1,
    'WP08C2-MACRO-03c 首选稳定 id 匹配');
  ok(pairService.getCombatState(player).edges?.length === 1,
    'WP08C2-MACRO-03d 同一重应用事务复用完整 sidecar 合并，W10 edge 不被宏重建静默丢弃');
}

// C2-MACRO-04：宏行丢失 nid 时，语义指纹仍可匹配；不要求用户必须保留内部 id。
{
  const { player, attackId } = createPlayerWithPlayback();
  const macroWithoutNid = player.exportMacroLanguage().replace(/\s+nid=[^\s]+/g, '');
  ok(!macroWithoutNid.includes('nid='), 'WP08C2-MACRO-04a 测试夹具已移除全部 nid');

  const result = player.applyMacroTextPreservingScheduling(macroWithoutNid);
  const attacks = nodesByType(player, 'thrust_step');
  const preserved = attacks.some((node) => node.playback?.mode === 'hold-tail');
  ok(preserved, 'WP08C2-MACRO-04b 无 nid 时按动作指纹恢复 playback',
    JSON.stringify({ count: attacks.length, playback: attacks.map((n) => n.playback || null) }));
  ok(result.playbackMerge.matchedNodesByFingerprint >= 1,
    'WP08C2-MACRO-04c 合并报告记录指纹匹配',
    JSON.stringify(result.playbackMerge));
}

// C2-MACRO-05：宏删除/替换原动作后，旧策略不创建幽灵节点，只进入未匹配报告。
{
  const { player, attackId } = createPlayerWithPlayback();
  const replacementMacro = [
    '[场景]',
    'type=plains',
    '',
    '[人物A]',
    'skin=hero pos=-3,0,0',
    '0: wave dur=2',
    '',
  ].join('\n');

  const result = player.applyMacroTextPreservingScheduling(replacementMacro);
  ok(result.ok === true, 'WP08C2-MACRO-05a 不匹配时宏应用本身仍成功');
  ok(Array.isArray(result.playbackMerge.missingNodeIds)
    && result.playbackMerge.missingNodeIds.includes(attackId),
    'WP08C2-MACRO-05b 被删除节点进入 missingNodeIds',
    JSON.stringify(result.playbackMerge?.missingNodeIds));
  ok(nodesByType(player, 'thrust_step').length === 0,
    'WP08C2-MACRO-05c 未匹配 sidecar 不重建已删除动作');
}

// C2-MACRO-06：宏抽屉按钮必须走保留入口并把保留/未匹配数量写入状态行。
{
  const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  const start = html.indexOf("getElementById('macroApplyBtn')");
  const block = start >= 0 ? html.slice(start, start + 3600) : '';
  ok(block.includes('applyMacroTextPreservingScheduling(text)'),
    'WP08C2-MACRO-06a #macroApplyBtn 调用保留 playback 的当前工程重应用方法');
  ok(/保留|播放策略/.test(block),
    'WP08C2-MACRO-06b 状态行向用户说明 playback 保留结果，不静默合并');
  ok(!/importMacroLanguage\(text\)/.test(block),
    'WP08C2-MACRO-06c 宏应用处理器不再直接走纯导入覆盖');
}

// C2-MACRO-07：真实 CLI 子进程与 project serve 长会话共用同一 host 命令面。
{
  const { player, attackId } = createPlayerWithPlayback();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp08c2-cli-'));
  const inputPath = path.join(dir, 'in.voxel.json');
  const macroPath = path.join(dir, 'edited.macro');
  const outPath = path.join(dir, 'out.voxel.json');
  const embeddedOutPath = path.join(dir, 'embedded.voxel.json');

  try {
    fs.writeFileSync(inputPath, JSON.stringify(player.exportProjectDocument(), null, 2));
    fs.writeFileSync(macroPath, player.exportMacroLanguage());

    const run = spawnSync(
      process.execPath,
      ['cli.mjs', 'project', 'reapply-macro', inputPath, macroPath, '-o', outPath, '--json'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    ok(run.status === 0,
      'WP08C2-CLI-07a 真实 CLI project reapply-macro 退出码为 0',
      run.stderr || run.stdout);

    let envelope = null;
    try { envelope = JSON.parse(run.stdout); } catch { /* 下面断言报错 */ }
    ok(envelope?.ok === true
      && envelope.playback?.matchedNodes >= 1
      && envelope.sidecar?.w10EdgesMatched === 1,
      'WP08C2-CLI-07b CLI 报告 playback 与 W10 edge 均经同一合并内核保留',
      run.stdout);

    const outputText = fs.readFileSync(outPath, 'utf8');
    const verify = createHeadlessCutPlayer(outputText);
    const outputNode = verify.player.tracks
      .flatMap((track) => track.nodes || [])
      .find((node) => node.id === attackId);
    ok(verify.imported?.ok && outputNode?.playback?.mode === 'hold-tail',
      'WP08C2-CLI-07c -o 产物可重导入且 playback 落盘');
    ok(pairService.getCombatState(verify.player).edges?.length === 1,
      'WP08C2-CLI-07d -o 产物保留 W10 edge');

    const embeddedRun = spawnSync(
      process.execPath,
      ['cli.mjs', 'project', 'reapply-macro', inputPath, '-o', embeddedOutPath, '--json'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    ok(embeddedRun.status === 0 && fs.existsSync(embeddedOutPath),
      'WP08C2-CLI-07e 省略宏文件时使用工程内 macroText 完成归一化重导入',
      embeddedRun.stderr || embeddedRun.stdout);

    let serveState = projectServe.initProjectSessionState();
    const openMessage = await projectServe.handleProjectMessage(
      JSON.stringify({ id: 1, method: 'project.open', params: { path: inputPath } }),
      serveState,
      { readFile: (target) => fs.readFileSync(target, 'utf8') },
    );
    serveState = openMessage.state;
    ok(openMessage.response?.ok === true && serveState.open,
      'WP08C2-SERVE-07f project.open 成功');

    const serveMessage = await projectServe.handleProjectMessage(
      JSON.stringify({
        id: 2,
        method: 'macro.reapply',
        params: { macroText: fs.readFileSync(macroPath, 'utf8') },
      }),
      serveState,
    );
    ok(serveMessage.response?.ok === true
      && serveMessage.response.result?.playback?.matchedNodes >= 1
      && serveMessage.response.result?.sidecar?.w10EdgesMatched === 1,
      'WP08C2-SERVE-07g macro.reapply 长会话方法返回合并计数',
      JSON.stringify(serveMessage.response?.error || null));

    const serveVerify = createHeadlessCutPlayer(serveMessage.state.documentText);
    const serveNode = serveVerify.player.tracks
      .flatMap((track) => track.nodes || [])
      .find((node) => node.id === attackId);
    ok(serveNode?.playback?.mode === 'hold-tail'
      && pairService.getCombatState(serveVerify.player).edges?.length === 1,
      'WP08C2-SERVE-07h serve 导出的新 documentText 可重导入且策略/edge 保留');

    ok(projectServe.PROJECT_SERVE_METHODS.includes('macro.reapply')
      && projectServe.MUTATING_COMMANDS.has('macro.reapply'),
      'WP08C2-SERVE-07i macro.reapply 已登记为变更型 serve 方法');

    const cliSource = fs.readFileSync(path.join(ROOT, 'cli.mjs'), 'utf8');
    ok(cliSource.includes("'reapply-macro'")
      && cliSource.includes('reapplyMacroCommand'),
      'WP08C2-CLI-07j cli.mjs 接入 project reapply-macro 子命令');

    await new Promise((resolve) => {
      const serveProc = spawn(process.execPath, ['cli.mjs', 'project', 'serve'], { cwd: ROOT });
      let stdoutBuffer = '';
      let settled = false;
      const pending = new Map();

      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        try { serveProc.kill(); } catch { /* ignore */ }
        if (error) rejectServe(error);
        else resolve();
      };
      let rejectServe = () => {};
      const serveDone = new Promise((_, reject) => { rejectServe = reject; });
      const timeout = setTimeout(() => finish(new Error('project serve JSON-lines E2E 超时')), 20000);

      const request = (id, method, params) => new Promise((resolveRequest, rejectRequest) => {
        pending.set(id, { resolveRequest, rejectRequest });
        serveProc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });

      serveProc.stdout.on('data', (chunk) => {
        stdoutBuffer += chunk.toString('utf8');
        let newlineIndex = stdoutBuffer.indexOf('\n');
        while (newlineIndex >= 0) {
          const line = stdoutBuffer.slice(0, newlineIndex).trim();
          stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
          newlineIndex = stdoutBuffer.indexOf('\n');
          if (!line) continue;
          try {
            const message = JSON.parse(line);
            const waiter = pending.get(message.id);
            if (!waiter) continue;
            pending.delete(message.id);
            if (message.ok === false || message.error) {
              waiter.rejectRequest(new Error(message.error?.message || 'serve request failed'));
            } else {
              waiter.resolveRequest(message.result);
            }
          } catch {
            // 非完整 JSON 行等待后续 chunk；完整但非法行由超时暴露。
          }
        }
      });
      serveProc.on('error', (error) => finish(error));
      serveProc.on('exit', () => {
        for (const waiter of pending.values()) waiter.rejectRequest(new Error('project serve 提前退出'));
      });

      (async () => {
        try {
          const opened = await request(1, 'project.open', { path: inputPath });
          const reapplied = await request(2, 'macro.reapply', { macroText: fs.readFileSync(macroPath, 'utf8') });
          ok(opened?.open === true
            && reapplied?.playback?.matchedNodes >= 1
            && reapplied?.sidecar?.w10EdgesMatched === 1,
            'WP08C2-SERVE-07k 真实 project serve 子进程 JSON-lines 完成 open→macro.reapply');
          finish();
        } catch (error) {
          ok(false, 'WP08C2-SERVE-07k 真实 project serve 子进程 JSON-lines 完成 open→macro.reapply', error.message);
          finish();
        }
      })();

      serveDone.catch(() => {});
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
