#!/usr/bin/env node
/**
 * P-w15-c-macro-document-session.mjs — WP15-C 宏文档会话、revision 与写入面收口。
 *
 * 验证：
 * 1. 用户输入 dirty、blur 提交 baseline、程序写入、外部影棚写入共用同一会话；
 * 2. 用户未提交手编时拒绝程序覆盖；聚焦时拒绝；显式授权才可覆盖；
 * 3. 剪辑台回写带 baseRevision/baseFingerprint：匹配基线才接受，旧版本/旧指纹拒绝；
 * 4. sessionStorage 只是 persist 适配器，持久化内容与内存 snapshot 一致；
 * 5. game.js 剩余直接写入点已收口：pose/影棚走 _syncMacroInputText、转换不重复 storeMacroText；
 * 6. 投递消息携带 revision/fingerprint，剪辑台回写带回 baseRevision/baseFingerprint。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createMacroDocumentSession,
  macroTextFingerprint,
  MACRO_DOCUMENT_SOURCES,
  MACRO_DOCUMENT_REJECT,
} from '../js/macro-document-session.mjs?v=202612292140';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const game = fs.readFileSync(path.join(ROOT, 'js', 'game.js'), 'utf8');
const cut = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

const persisted = [];
let clock = 1000;
const session = createMacroDocumentSession('v1 宏', {
  nowFn: () => (clock += 10),
  persist: (state) => persisted.push(JSON.parse(JSON.stringify(state))),
});

console.log('A. 用户输入与 blur 提交');
{
  const s1 = session.userInput('v1 用户手改');
  ok('A1 输入后 dirty=true、revision 递增、source=user-edit',
    s1.dirty === true && s1.revision === 2 && s1.source === MACRO_DOCUMENT_SOURCES.USER_EDIT
    && s1.baselineRevision === 1 && s1.text === 'v1 用户手改',
    JSON.stringify(s1));
  const rejected = session.incoming('v1 程序转换', MACRO_DOCUMENT_SOURCES.CONVERSION, {});
  ok('A2 未提交手编时程序写入被拒 uncommitted-user-edit',
    rejected.accept === false && rejected.reason === MACRO_DOCUMENT_REJECT.UNCOMMITTED_USER_EDIT
    && session.text === 'v1 用户手改',
    JSON.stringify(rejected));
  const s2 = session.commitUser('v1 用户手改');
  ok('A3 blur 提交后 baselineRevision 追上、dirty=false',
    s2.dirty === false && s2.baselineRevision === 2 && s2.baselineText === 'v1 用户手改',
    JSON.stringify(s2));
}

console.log('B. 剪辑台 revision/fingerprint 回写过检');
{
  const old = session.incoming('v1 旧版剪辑台', MACRO_DOCUMENT_SOURCES.PLAYER_WRITEBACK, { baseRevision: 1 });
  ok('B1 旧 revision 回写被拒 stale-revision',
    old.accept === false && old.reason === MACRO_DOCUMENT_REJECT.STALE_REVISION
    && session.revision === 2 && session.text === 'v1 用户手改',
    JSON.stringify(old));
  const goodFp = macroTextFingerprint('v1 用户手改');
  const staleFp = session.incoming('v1 指纹错', MACRO_DOCUMENT_SOURCES.PLAYER_WRITEBACK, { baseFingerprint: macroTextFingerprint('别的文本') });
  ok('B2 旧指纹回写被拒 stale-fingerprint',
    staleFp.accept === false && staleFp.reason === MACRO_DOCUMENT_REJECT.STALE_FINGERPRINT,
    JSON.stringify(staleFp));
  const good = session.incoming('v1 剪辑台回写', MACRO_DOCUMENT_SOURCES.PLAYER_WRITEBACK, { baseRevision: 2, baseFingerprint: goodFp });
  ok('B3 匹配基线 revision 的回写被接受并更新 baseline',
    good.accept === true && good.state.revision === 3 && good.state.baselineRevision === 3
    && good.state.dirty === false && good.state.source === MACRO_DOCUMENT_SOURCES.PLAYER_WRITEBACK
    && good.state.text === 'v1 剪辑台回写',
    JSON.stringify(good));
  const same = session.incoming('v1 剪辑台回写', MACRO_DOCUMENT_SOURCES.PLAYER_WRITEBACK, { baseRevision: 1 });
  ok('B4 文本未变时不虚增 revision，旧 base 也不误伤幂等回写',
    same.accept === true && same.reason === 'unchanged' && same.state.revision === 3,
    JSON.stringify(same));
  const ackBase = good.state;
  const second = session.incoming('v1 剪辑台回写-2', MACRO_DOCUMENT_SOURCES.PLAYER_WRITEBACK, {
    baseRevision: ackBase.baselineRevision,
    baseFingerprint: ackBase.baselineFingerprint,
  });
  ok('B5 用父页回执的新基线继续回写可连续接受，不再被误判 stale-revision',
    second.accept === true && second.state.revision === 4
    && second.state.text === 'v1 剪辑台回写-2',
    JSON.stringify(second));
}

console.log('C. 聚焦、显式覆盖、外部影棚与持久化适配器');
{
  const focused = session.incoming('v1 聚焦写入', MACRO_DOCUMENT_SOURCES.CONVERSION, { focused: true });
  ok('C1 输入框聚焦时拒绝覆盖 focused', focused.accept === false && focused.reason === MACRO_DOCUMENT_REJECT.FOCUSED, JSON.stringify(focused));
  session.userInput('v1 又手改');
  const forced = session.incoming('v1 显式覆盖', MACRO_DOCUMENT_SOURCES.CONVERSION, { allowOverwriteUserEdit: true });
  ok('C2 显式 allowOverwriteUserEdit 才可覆盖手编', forced.accept === true && session.text === 'v1 显式覆盖', JSON.stringify(forced));
  session.commitUser();
  const studio = session.incoming('v1 影棚回填', MACRO_DOCUMENT_SOURCES.EXTERNAL_STUDIO, {});
  ok('C3 外部影棚走同一入口并记录 source=external-studio',
    studio.accept === true && studio.state.source === MACRO_DOCUMENT_SOURCES.EXTERNAL_STUDIO
    && studio.state.text === 'v1 影棚回填', JSON.stringify(studio));
  const last = persisted[persisted.length - 1];
  const snap = session.getState();
  ok('C4 持久化适配器收到与内存 snapshot 一致的 text/revision/baseline/dirty',
    last && last.text === snap.text && last.revision === snap.revision
    && last.baselineRevision === snap.baselineRevision && last.dirty === snap.dirty,
    JSON.stringify({ last, snap }));
  ok('C5 旧版 createMacroWritebackState 兼容面仍可用',
    typeof session.resolveIncoming === 'function' && typeof session.markExternalSync === 'function'
    && typeof session.markUserInput === 'function' && typeof session.markUserCommit === 'function'
    && typeof session.userDirty === 'boolean');
}

console.log('D. 主页与剪辑台写入面收口');
{
  ok('D1 game.js 使用宏文档会话作为唯一裁决', /createMacroDocumentSession/.test(game) && !/createMacroWritebackState/.test(game));
  ok('D2 影棚回填不再直接写 macroInput.value', !/macroInput\.value\s*=\s*studioText/.test(game)
    && /_syncMacroInputText\(studioText,\s*\{\s*source:\s*'external-studio'/.test(game));
  ok('D3 转换产物只经统一入口，不再重复 storeMacroText(to===3)',
    /_syncMacroInputText\(output,\s*\{\s*source:\s*'conversion'/.test(game)
    && !/if \(to === 3\) storeMacroText\(output\)/.test(game));
  ok('D4 投递消息携带 macroRevision/macroFingerprint',
    /macroRevision:\s*macroDocState\.revision/.test(game) && /macroFingerprint:\s*macroDocState\.fingerprint/.test(game));
  ok('D5 剪辑台回写携带 baseRevision/baseFingerprint',
    /baseRevision:\s*macroSessionBase\.revision/.test(cut) && /baseFingerprint:\s*macroSessionBase\.fingerprint/.test(cut)
    && /d\.macroRevision/.test(cut));
  ok('D6 主页接受/拒绝回写后向播放器回执最新 baseline revision/fingerprint',
    /type:\s*'cut-player:macro-changed:ack'/.test(game)
    && /baselineRevision\s*\?\?\s*ackState\.revision/.test(game)
    && /baselineFingerprint\s*\?\?\s*ackState\.fingerprint/.test(game));
  ok('D7 播放器消费回执并更新 macroSessionBase（只接受 ok:true）',
    /d\.type === 'cut-player:macro-changed:ack'/.test(cut)
    && /macroSessionBase\s*=\s*\{\s*revision:\s*d\.revision\s*\?\?\s*null/.test(cut));
}

console.log(JSON.stringify({ judgment: 'P-w15-c-macro-document-session', passed, failed: 0 }));