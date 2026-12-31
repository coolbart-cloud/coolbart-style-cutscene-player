#!/usr/bin/env node
/**
 * P29-track-lifecycle.mjs — 轨道生命周期 id 防撞 + 删轨孤儿真身清理判据（第29轮·F2/F5）。
 *
 * 病灶（第29轮盘查）：
 *   F2 addTrack（js/cut-player.js）id = 65 + tracks.length 纯长度推导：
 *      A,B,C 删 A → [B,C] 长度 2 → 再加新轨 id='C' 与既有 C 撞。
 *      双轨同 id ⇒ 小地图双套图标 / EDIT_CHARS 同键 / 播放 spawn 替换跳位。
 *   F5 removeTrack 只 splice 轨道数组，不清 characterMgr：
 *      seek/暂停态删轨 → 该 id 真身成孤儿永久留场（「同一人物多模型」入口之一）。
 *
 * 修法：
 *   F2 id 改「首个未占用字母」（正常顺序 A,B,C 行为不变；26 轨以上时间戳兜底）。
 *   F5 removeTrack 尾部补 characterMgr.remove(trackId)（内部含 disposeAttachments +
 *      scene.remove，characters.js:1679-1697 全链清干净）。
 */
import path from 'node:path';
const F_ = (p) => 'file:///' + path.join(path.resolve('.'), p).replace(/\\/g, '/');

let pass = 0, fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (detail ? ' —— ' + detail : '')); }
};

console.log('=== A. addTrack id 防撞（CutPlayer 离线） ===');
const { CutPlayer } = await import(F_('js/cut-player.js'));
CutPlayer.prototype._init = function () {};   // 离线桩：不建 THREE 场景（P-l47fg 同款口径）
{
  const p = new CutPlayer({ clientWidth: 800, clientHeight: 500 });
  const ids1 = [p.addTrack('hero', [0, 0, 0]).id, p.addTrack('hero', [1, 0, 0]).id, p.addTrack('hero', [2, 0, 0]).id];
  ok(ids1.join(',') === 'A,B,C', 'A1 正常顺序 A,B,C（零回归）', '实际 ' + ids1.join(','));
  p.removeTrack('A');
  const id4 = p.addTrack('hero', [3, 0, 0]).id;
  ok(id4 === 'A', 'A2 删 A 后再加 → 复用空位字母 A（原缺陷得 C 撞既有 C）', '实际 ' + id4);
  const all = p.tracks.map(t => t.id);
  ok(new Set(all).size === all.length, 'A3 轨道 id 全程无重复', '实际 ' + all.join(','));
  // 删中间后加，不撞
  p.removeTrack('C');
  const id5 = p.addTrack('hero', [4, 0, 0]).id;
  ok(id5 === 'C', 'A4 删中间 C 后再加 → 复用 C', '实际 ' + id5);
}

console.log('=== B. removeTrack 清真身（F5） ===');
{
  const p = new CutPlayer({ clientWidth: 800, clientHeight: 500 });
  // 离线桩 characterMgr：记录 remove 调用（真实 CharacterManager.remove 含 disposeAttachments+scene.remove）
  const removed = [];
  p.characterMgr = { remove: (id) => removed.push(id) };
  p.addTrack('hero', [0, 0, 0]); p.tracks[0].id = 'A';
  p.addTrack('hero', [1, 0, 0]); p.tracks[1].id = 'B';
  p.removeTrack('A');
  ok(removed.join(',') === 'A', 'B1 删轨同步调 characterMgr.remove(该id)', '实际 ' + removed.join(','));
  ok(p.tracks.length === 1 && p.tracks[0].id === 'B', 'B2 轨道数组行为不变（零回归）');
  p.removeTrack('不存在');
  ok(removed.length === 1, 'B3 删不存在的轨不误清真身', '实际 removed=' + removed.join(','));
}

console.log('=== C. 源码锚（防回归） ===');
{
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(path.resolve('.', 'js/cut-player.js'), 'utf8');
  ok(/【第29轮·F2】id 改用「首个未占用字母」推导/.test(js), 'C1 addTrack 带第29轮标注');
  ok(!/const id = String\.fromCharCode\(65 \+ this\.tracks\.length\)/.test(js),
    'C2 旧长度推导已移除');
  ok(/【第29轮·F5】同步清播放态真身/.test(js), 'C3 removeTrack 带第29轮标注');
  ok(/if \(this\.characterMgr && typeof this\.characterMgr\.remove === 'function'\)/.test(js),
    'C4 removeTrack 有 characterMgr.remove 守卫调用');
}

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`P29-track-lifecycle：${pass} / ${pass + fail}${fail ? '　' + fail + ' 红' : '　全绿'}`);
if (fail) process.exit(1);
process.exit(0);
