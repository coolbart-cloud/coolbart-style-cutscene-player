/**
 * P-89 — 第88轮真机验收补正判据：lookHeight 回喂端到端（跨 realm 桥 + 相对脚底口径）。
 *
 * 背景（真机验收发现）：第88轮 F 组只在 Node 单 realm 用 MID(=0.97) 喂 record 自证，
 *   真机上有三处断点：
 *   ① 口径错：执行层记 posed.lookAt[1]（世界 Y，如 17.3）⇒ 与规则 BODY_MID_HEIGHT=0.97
 *      （脚底以上本地位）永不相等 ⇒ 即使回填也永不触发 ALL_BODY_HEIGHT。
 *   ② 跨 realm 断链：index 的 2→3 把 _lastShotCritique 写在 index realm；播放发生在
 *      cut-player iframe/cut-player.html 的另一个 realm，record 写进另一个 shot-critic 实例。
 *   ③ 无入口：refreshShotCritiqueFromExecution 无任何 window/消息调用方。
 * 本轮补正：
 *   A. cinematic.js camera_cut 记「相对脚底」（posed.lookAt[1] - sp.y）；
 *      shot-critic.js 导出只读快照 getExecutedLookHeights（副本）。
 *   B. cut-player.js 两处 timeline.onEvent（play/seek）：嵌入时 camera_cut 后把最新记录
 *      按事件时刻 postMessage {type:'cut-player:look-height', time, h} 给父页。
 *   C. game.js：import record/reset + refresh；消息分支 record→refresh；投递新宏前 reset。
 *   D. 行为端到端（Node 单 realm 模拟）：旧世界坐标 17.3 回填不触发（反向锚）、
 *      相对 0.97 回填触发（正向）、不回喂静默（零回归锚）。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(DIR, '..');
let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  x ' + name + (detail ? '   ' + detail : '')); }
};
const stripC = (s) => s.split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');

console.log('P-89 lookHeight 回喂端到端（跨 realm 桥 + 相对脚底口径）');

// —— A 组：口径（相对脚底）+ 快照导出 ——
{
  console.log('A 组 高度口径（相对脚底）与快照导出');
  const cinCode = stripC(readFileSync(join(ROOT, 'js', 'cinematic.js'), 'utf-8'));
  ok(/recordExecutedLookHeight\([\s\S]{0,240}?posed\.lookAt\[1\]\s*-\s*sp\.y/.test(cinCode),
     'A1 camera_cut 回喂高度=相对脚底（posed.lookAt[1] - sp.y，与 BODY_MID_HEIGHT 同基准）');
  ok(!/Array\.isArray\(posed\.lookAt\)\s*\?\s*posed\.lookAt\[1\]\s*:\s*null/.test(cinCode),
     'A2 负向：旧的世界 Y 直记写法已清除');

  const sc = await import(`../js/shot-critic.js?v=202612292140`);
  ok(typeof sc.getExecutedLookHeights === 'function', 'A3 shot-critic 导出只读快照 getExecutedLookHeights');
  sc.resetExecutedLookHeights();
  sc.recordExecutedLookHeight(1.5, 0.97);
  const snap = sc.getExecutedLookHeights();
  ok(snap.length === 1 && snap[0].time === 1.5 && snap[0].h === 0.97, 'A4 快照内容 {time,h}');
  snap[0].h = 999;
  ok(sc.getExecutedLookHeights()[0].h === 0.97, 'A5 快照是副本（调用方改动不回写内部记录）');
  sc.resetExecutedLookHeights();
}

// —— B 组：cut-player.js 跨 realm 桥（结构锚） ——
{
  console.log('B 组 cut-player.js 跨 realm 桥（结构锚）');
  const cpCode = stripC(readFileSync(join(ROOT, 'js', 'cut-player.js'), 'utf-8'));
  ok(/import\s*\{[^}]*getExecutedLookHeights[^}]*\}\s*from\s*'\.\/shot-critic\.js\?v=\d+'/.test(cpCode),
     'B1 cut-player.js import getExecutedLookHeights（同戳模块实例）');
  ok((cpCode.match(/cut-player:look-height/g) || []).length === 2,
     `B2 两处 onEvent（play/seek）均挂桥（实测 ${(cpCode.match(/cut-player:look-height/g) || []).length} 处）`);
  ok(/postMessage\(\s*\{\s*type:\s*'cut-player:look-height',\s*time:\s*event\.time,\s*h:\s*last\.h\s*\}/.test(cpCode),
     'B3 桥消息载荷 {type, time: event.time, h: last.h}（事件时刻对齐 shot 时刻）');
  ok(/event\?\.action\?\.type === 'camera_cut'/.test(cpCode), 'B4 桥仅在 camera_cut 时转发');
}

// —— C 组：game.js 消费端（父页 realm） ——
{
  console.log('C 组 game.js 消费端（跨 realm 桥父页）');
  const gCode = stripC(readFileSync(join(ROOT, 'js', 'game.js'), 'utf-8'));
  ok(/import\s*\{[^}]*getLastShotCritique[^}]*refreshShotCritiqueFromExecution[^}]*\}\s*from\s*'\.\/translation-agent\.js\?v=\d+'/.test(gCode),
     'C1 game.js 引入 refreshShotCritiqueFromExecution');
  ok(/import\s*\{[^}]*recordExecutedLookHeight[^}]*resetExecutedLookHeights[^}]*\}\s*from\s*'\.\/shot-critic\.js\?v=\d+'/.test(gCode),
     'C2 game.js 引入 record/reset（父页 realm 的 shot-critic 实例）');
  ok(/d\.type === 'cut-player:look-height'[\s\S]{0,420}?recordExecutedLookHeight\(d\.time,\s*d\.h\);[\s\S]{0,120}?refreshShotCritiqueFromExecution\(\);/.test(gCode),
     'C3 消息分支：recordExecutedLookHeight(d.time, d.h) → refreshShotCritiqueFromExecution()');
  ok(/resetExecutedLookHeights\(\);\s*this\._cutPlayerPending\s*=\s*text;/.test(gCode),
     'C4 投递新宏前 reset 回喂数组（防上一局残留串入）');
}

// —— D 组：行为端到端（Node 单 realm 模拟 2→3 → 回喂 → 重算） ——
{
  console.log('D 组 行为端到端（2→3 → 回喂 → 重算 → ALL_BODY_HEIGHT）');
  const ta = await import(`../js/translation-agent.js?v=202612292140`);
  const sc = await import(`../js/shot-critic.js?v=202612292140`);
  const MID = sc.BODY_MID_HEIGHT;
  const CODE = sc.CRITIC_CODES.ALL_BODY_HEIGHT;
  const SB = '镜头1 (0-4s)：全景·平视 | 30° | 距离12 | 大厅里英雄与守卫对视 → 固定机位\n镜头2 (4-8s)：全景·平视 | 30° | 距离12 | 大厅里英雄与守卫对视 → 固定机位';

  ta.storyboardToMacro(SB);
  const c0 = ta.getLastShotCritique();
  ok(c0 && c0.shots.length === 2 && c0.shots.every(s => s.lookHeight === null),
     'D1 2→3 生成期 shots lookHeight 全 null（回喂起点）');

  // 反向锚：旧世界坐标 17.3 回填 ⇒ fed 了但规则不触发（口径错的实锤）
  sc.resetExecutedLookHeights();
  sc.recordExecutedLookHeight(0, 17.3);
  sc.recordExecutedLookHeight(4, 17.3);
  const rBad = ta.refreshShotCritiqueFromExecution();
  ok(rBad.fed === 2 && !rBad.problems.some(p => p.code === CODE),
     'D2 反向锚：世界 Y 口径（17.3）回填 ⇒ 不触发 ALL_BODY_HEIGHT（证明相对脚底口径必要）');

  // 正向：相对脚底 0.97 回填 ⇒ 触发
  ta.storyboardToMacro(SB);
  sc.resetExecutedLookHeights();
  sc.recordExecutedLookHeight(0, MID);
  sc.recordExecutedLookHeight(4, MID);
  const rOk = ta.refreshShotCritiqueFromExecution();
  ok(rOk.fed === 2 && rOk.problems.some(p => p.code === CODE),
     'D3 正向：相对脚底 0.97 回填（fed=2）⇒ ALL_BODY_HEIGHT 触发');

  // 零回归锚：不回喂 ⇒ 静默
  ta.storyboardToMacro(SB);
  sc.resetExecutedLookHeights();
  const c4 = ta.getLastShotCritique();
  ok(c4.shots.every(s => s.lookHeight === null) && !c4.problems.some(p => p.code === CODE),
     'D4 零回归锚：不回喂 ⇒ lookHeight 仍 null 且规则静默');
  sc.resetExecutedLookHeights();
}

console.log(`\nP-89 合计：绿 ${pass} / 红 ${fail}`);
process.exit(fail > 0 ? 1 : 0);
