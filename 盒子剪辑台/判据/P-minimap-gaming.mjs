/**
 * P-minimap-gaming — 小地图游戏化（第101~104轮）关键不变量的常驻守卫
 *
 * 背景：第101~104轮对小地图做了四批改造（时间轴段条带/播放头/单位式编辑/镜头图形化）
 *   与五批遗留部署（D1 显式 position 接线、D3 口径统一、D4 lensFovOf、D2 失效形态化、D5 清理）。
 *   行为级验证固化在仓库外探针（07-探针/第104轮-遗留部署/verify-104.mjs 9/9、verify-d2.mjs 2/2，
 *   需 server+CDP，不能常驻离线跑）；本判据守的是这些改造的【代码级结构不变量】——
 *   行为探针证明「现在对」，本判据证明「结构没被改回去」。
 *
 * 守什么（每条注明防什么回退）：
 *   J1 D1 显式 position 接线（js addNode）：显式优先分支在、且先于 resolveNodePosition 派生。
 *      防：第102轮锁定的「显式输入被静默覆盖」复发（js:1366-1377 回退成无条件派生）。
 *      另守 isMovementType 门控：移动类传 position 仍被忽略（path 语义优先）。
 *   J2 D3一期 占用口径单源：js occupyingNodeAt 定义一次、_trackPosAt 只委托不自算
 *      （体内无 for 循环）；html currentActionNodeAt 是薄壳（体内无 actionSegments 调用）。
 *      防：「三套当前动作口径」分叉复发（第102轮实测 t=3.0 时间轴说 walk、它说 null）。
 *   J3 D3二三期 occNode/occS 旁证与消费方分野：resolvePlayheadForTrack 三种返回形状都带
 *      occNode/occS；两处可视化消费方（右侧轨迹标记、机位轨迹青点）用 occNode；
 *      写回类契约注释「勿改用 occNode」在位。
 *      防：①可视化消费方被改回 node（空隙期青点整段消失复发）②写回类被「顺手统一」到
 *      占用口径（空隙期改动静默写到上一动作——契约明令禁止）。
 *   J4 D4 lensFovOf 唯一数学：定义一次、两处调用都走它（无内联 vFov→hFov 复制）。
 *      防：「注释级同源」假统一复发（第102轮 :12155 手写复制公式被本文件 :12190 批评过的形态）。
 *   J5 D2 失效态形态化：空心+45°斜杠图元在（c.x - 4.2）；offsetText 不再画进画布；
 *      drawCopyCamMarkers 体内有 ⚠ 短标签与（失效）提示文案。
 *      防：失效状态退化回「纯颜色承载」（草地/夜图/色觉障碍下不可辨，第102轮裁决依据）。
 *   J6 D5 清理：.minimap-tl-mark 死 CSS 规则为 0（仅注释可提）；图例按 editMode 分组、
 *      「瞬移衔接」条目在（对应 D6 琥珀虚线）。
 *      防：死规则回填、图例回退成单列表（播放态遮挡 200px 底板复发）。
 *
 * 不守什么（明示，防「判据全绿 = 全达标」误读）：
 *   - 运行时行为（吸附手感、播放头逐帧、D2 hover 提示实际显示）——那是探针的事，
 *     本判据只守结构；结构在而行为错的情况由 verify-104.mjs 手动跑兜住。
 *   - 第101轮已删文字标签的「注释残留」（注释里出现不算回退，无法离线区分语义）。
 *   - D6 琥珀虚线的阈值 0.05（数值调参不该动判据，见 41 三格可信度）。
 *
 * 离线可跑：只读两个源文件，不拉 server、不开浏览器（sideEffect: none）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const js = fs.readFileSync(path.join(__dirname, '..', 'js', 'cut-player.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'cut-player.html'), 'utf8');

let pass = 0, fail = 0;
const results = [];
const check = (id, desc, ok, detail) => {
  if (ok) pass++; else fail++;
  results.push({ id, desc, ok, detail });
};

// 提取「函数体窗口」：从 marker 起到下一个顶层边界（用于体内检查，防全局误命中）
const bodyOf = (src, startMarker, maxLen) => {
  const i = src.indexOf(startMarker);
  return i < 0 ? null : src.slice(i, i + (maxLen || 1200));
};

// ---------- J1 D1 显式 position 接线 ----------
{
  const body = bodyOf(js, '第104轮 D1 接线修正', 700);
  const gate = js.includes('if (!isMovementType(node.type)) {');
  const explicitFirst = body
    && body.includes('Array.isArray(actionDef.position)')
    && body.includes('node.position = [...explicit]')
    && body.indexOf('actionDef.position') < body.indexOf('this.resolveNodePosition(node.id, track)');
  check('J1a', 'addNode 显式 position 分支在且先于派生', Boolean(explicitFirst),
    explicitFirst ? '' : '显式分支缺失或顺序颠倒（回退成无条件派生）');
  check('J1b', 'isMovementType 门控在（移动类 path 优先）', gate, gate ? '' : '门控被移除');
}

// ---------- J2 D3一期 占用口径单源 ----------
{
  const defCount = (js.match(/occupyingNodeAt\(tr, atTime\) \{/g) || []).length;
  check('J2a', 'js occupyingNodeAt 定义一次', defCount === 1, `定义 ${defCount} 次`);
  const trackPos = bodyOf(js, '_trackPosAt(tr, atTime) {', 320);
  const delegated = trackPos && trackPos.includes('this.occupyingNodeAt(tr, atTime)');
  const noLoop = trackPos && !trackPos.includes('for (');
  check('J2b', '_trackPosAt 委托 occupyingNodeAt 且体内无自算循环', Boolean(delegated && noLoop),
    `delegated=${delegated} noLoop=${noLoop}`);
  const cur = bodyOf(html, 'function currentActionNodeAt(track) {', 500);
  const shell = cur && cur.includes('p.occupyingNodeAt(track, tlCurrentTime())')
    && !cur.includes('actionSegments(');
  check('J2c', 'html currentActionNodeAt 是薄壳（直调执行层）', Boolean(shell),
    shell ? '' : '薄壳被展开或仍走 actionSegments 自算');
}

// ---------- J3 D3二三期 occNode/occS ----------
{
  // 形状无关断言：函数体内每个 return {…} 都必须带 occNode（旁证不许断供）。
  // 体内实测三处 return：早退 {node:null,…occNode:null}、空隙 {…occNode:occ}、
  // 在演 {node:cur,…occNode:occ}（occ 统一现算，勿按「cur 分支写 cur」臆测锚——第102轮 R31）。
  const ph = bodyOf(html, 'function resolvePlayheadForTrack', 1700);
  const rets = ph ? (ph.match(/return \{[^}]*\}/g) || []) : [];
  const allOcc = rets.length >= 3 && rets.every(r => r.includes('occNode'));
  check('J3a', `resolvePlayheadForTrack 全部 ${rets.length} 处 return 都带 occNode`, Boolean(allOcc),
    allOcc ? '' : '存在缺 occNode 的返回形状（旁证断供）: ' + JSON.stringify(rets));
  const right = html.includes('const node = _ph.occNode;') && html.includes('const s = _ph.occS;');
  check('J3b', '右侧轨迹标记/实体摆位用 occNode（可视化=占用口径）', right,
    right ? '' : '可视化消费方被改回 node（空隙期消失复发）');
  const dot = html.includes('const { occNode: curNode, occS: s } = resolvePlayheadForTrack(');
  check('J3c', '机位轨迹青点用 occNode', dot, dot ? '' : '青点被改回 node');
  const contract = html.includes('勿改用 occNode');
  check('J3d', '写回类契约注释在位（:2737 勿改用 occNode）', contract,
    contract ? '' : '契约注释丢失——写回类可能被「顺手统一」到占用口径');
}

// ---------- J4 D4 lensFovOf 唯一数学 ----------
{
  const defCount = (html.match(/function lensFovOf\(/g) || []).length;
  const calls = (html.match(/const \{ vFov, hFov \} = lensFovOf\(/g) || []).length;
  check('J4a', 'lensFovOf 定义一次', defCount === 1, `定义 ${defCount} 次`);
  check('J4b', '两处调用都走 lensFovOf（无内联复制）', calls === 2, `调用 ${calls} 处`);
}

// ---------- J5 D2 失效态形态化 ----------
{
  const camBody = bodyOf(html, 'function drawCopyCamMarkers', 4200);
  const slash = camBody && camBody.includes('c.x - 4.2') && camBody.includes('⚠');
  check('J5a', '失效机位=空心+45°斜杠+⚠ 短标签（图元在）', Boolean(slash),
    slash ? '' : '失效图元/短标签缺失（退化回纯颜色承载）');
  check('J5b', 'offsetText 不再画进画布', html.indexOf('mk.offsetText') === -1,
    'mk.offsetText 仍在（偏移时间回灌画布）');
  check('J5c', '（失效）提示文案在（hover→hint 通道）', html.includes('（失效）'),
    '失效提示文案缺失');
}

// ---------- J6 D5 清理 ----------
{
  // 逐行判定：容许缩进、排除注释行（当前文件 1513 的删除说明注释会提到该类名）、
  // 前缀负向断言防 .minimap-tl-marks 容器误命中（第104轮负向控制揪出：^\s 锚漏掉缩进=守卫空转）。
  const deadCss = html.split(/\r?\n/).filter(l => {
    const s = l.trim();
    return !s.startsWith('/*') && !s.startsWith('*') && /(?<![\w.\-])\.minimap-tl-mark(?=[\s.{:])/.test(l);
  }).length;
  check('J6a', '.minimap-tl-mark 死 CSS 规则为 0', deadCss === 0, `死规则 ${deadCss} 条`);
  const grouped = (html.match(/const items = editMode \? \[/g) || []).length === 1
    && (html.match(/\{ label: '瞬移衔接', color: '#f59e0b', shape: 'dash' \}/g) || []).length === 1;
  check('J6b', '图例按 editMode 分组且「瞬移衔接」条目在', grouped,
    grouped ? '' : '图例回退成单列表或 D6 条目丢失');
}

// ---------- 输出 ----------
for (const r of results) {
  console.log(`${r.ok ? '✓' : '✗'} ${r.id} ${r.desc}${r.detail ? '  ← ' + r.detail : ''}`);
}
console.log(`\n结果：${pass}/${pass + fail} 通过，失败 ${fail}`);
process.exit(fail > 0 ? 1 : 0);
