/**
 * P284 · 镜头归属引用（attachTo / copyOf）的值域对称性 + 引用解析只命中显式声明
 *
 * 为什么建这份判据：手册 §11.5 ⑤ 遗留项 2「`nodeIdMap` 撞车」（第247轮 §10.9 遗留 2，
 *   第248轮复盘查实「B10 关闭时并未做」）。追查该遗留时先做的不是补断言，而是
 *   **把「什么情况下会绑错」枚举一遍**，枚举过程中查出解析层的真缺陷（见 A 段）。
 *
 * A 段 · 值域对称性（新登记 D-25）
 *   生产侧 `nid=` / `seq=` 的值域是 `[\w-]+`（宏文本可声明含连字符的节点 id），
 *   消费侧 `attachTo=` 的值域是 `[\w]+`（**更窄**）⇒ 合法 id 无法被引用，且解析
 *   **静默截断成前缀**而不是解析失败：
 *     `attachTo=n-123-ab` → `attachTo='n'` ⇒ 若同文本里另有 id 为 `n` 的动作，
 *     镜头字段被铺到那个无关动作上，**零告警**（比「解析不到」更坏：后者至少会 warn）。
 *   这条同时是 `claimId()` 去重后缀 id（`Z-d1`）无法被 attachTo 引用的原因。
 *
 * B 段 · 引用解析只命中「宏内显式声明的 id」（= 遗留 2 的本体）
 *   `_deserializeTracks` 的 `reserved`（js/cut-player.js:2629-2633）把所有
 *   attachTo/copyOf 字面值预先占位，使 `genId` 与 `claimId(-dN)` 不可能产出
 *   与引用同名的 id ⇒ 「兜底保留的旧 id 命中一个冒名节点」这条静默误绑路径不存在。
 *   本段不读源码，直接构造「重复 nid + 引用去重后缀」的文本，看引用是否仍能命中。
 *
 * 断言纪律：
 *   · 全部走真实文本链路（`parseMacroLanguage` / `importMacroLanguage`），不直调内部函数
 *   · 每条正向结论都配负控制（A2 / A4 / B3），否则「没绑上」可能只是探针没测到
 *   · 结果落 判据/P284-attachto-domain.out
 */
const path = require('path');
const F = (p) => 'file:///' + path.join(path.resolve('.'), p).replace(/\\/g, '/');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; failures.push(name + '  →  ' + (extra === undefined ? '' : extra)); console.log('FAIL  ' + name + '  →  ' + extra); }
}

(async () => {
  const { CutPlayer } = await import(F('js/cut-player.js'));
  const { macroToLanguage, parseMacroLanguage } = await import(F('js/macro-system.js'));
  CutPlayer.prototype._init = function () {};
  const mk = () => new CutPlayer({ clientWidth: 800, clientHeight: 500 });

  // console.warn 采集：判据要能区分「点名降级」（诚实）与「静默误绑」（缺陷）
  let warns = [];
  const realWarn = console.warn;
  console.warn = (...a) => { warns.push(a.map(String).join(' ')); };

  const T = (camLine, actions) => `[场景]\ntype=plains\n\n[镜头]\n${camLine}\n\n[人物A]\nskin=A pos=0,15,0\n${actions}`;
  // 复用的两个动作：先声明者 n，后声明者 n-123-ab（合法连字符 id）
  const TWO_ACTS = '0: walk nid=n path=0,15,0;2,15,0 dur=2\n1: wave nid=n-123-ab\n';


  const importWith = (camLine, actions) => {
    warns = [];
    const p = mk();
    p.importMacroLanguage(T(camLine, actions));
    console.warn = (...a) => { warns.push(a.map(String).join(' ')); };
    return { p, warns: warns.slice() };
  };
  const camFields = ['shotType', 'azimuth', 'distance', 'elevation', 'anchor', 'lens'];
  const hasCam = (n) => camFields.some(k => n[k] !== undefined && n[k] !== null);

  // ════════════════ A 段 · 值域对称性（D-25）════════════════
  console.log('--- A 段 · attachTo 值域 ---');

  // A1 解析层：连字符 id 必须原样读回
  const parsedA = parseMacroLanguage(T('0: cut shot=WIDE subject=A attachTo=n-123-ab', TWO_ACTS)).camera[0];
  ok(parsedA && parsedA.attachTo === 'n-123-ab',
    'A1 attachTo= 值域含连字符：解析结果 === 原文（D-25 本体）',
    'attachTo=' + JSON.stringify(parsedA && parsedA.attachTo));

  // A2 负控制：同族另两个键已支持连字符（证明 A1 的差异是本键特有，不是解析器普遍行为）
  const pCopy = parseMacroLanguage(T('0: cut shot=WIDE subject=A copyOf=n-123-ab', TWO_ACTS)).camera[0];
  const pNid = parseMacroLanguage(T('0: cut shot=WIDE subject=A', '0: wave nid=n-123-ab\n')).characters[0].actions[0];
  ok(pCopy && pCopy.copyOf === 'n-123-ab', 'A2a 负控制：copyOf= 值域含连字符（既有）', 'copyOf=' + JSON.stringify(pCopy && pCopy.copyOf));
  ok(pNid && pNid.nodeId === 'n-123-ab', 'A2b 负控制：nid= 值域含连字符（既有）', 'nid=' + JSON.stringify(pNid && pNid.nodeId));

  // A3 导入层 · 静默误绑：attachTo 指向连字符 id，且同文本另有 id 为前缀的动作
  {
    const r = importWith('0: cut shot=WIDE subject=A attachTo=n-123-ab', TWO_ACTS);
    const acts = r.p.tracks[0].nodes;
    const host = acts.find(n => n.id === 'n');
    const target = acts.find(n => n.id === 'n-123-ab');
    ok(!!host && !!target, 'A3 前置：两个动作 id 分别为 n / n-123-ab（探针构造成立）',
      JSON.stringify(acts.map(a => a.id)));
    // 正确行为：WIDE 应落在 n-123-ab（被引用的那个）本体上；n 上不该有任何镜头字段
    ok(target && hasCam(target), 'A3a 被引用节点 n-123-ab 获得镜头字段', 'target=' + JSON.stringify(target && target.shotType));
    ok(host && !hasCam(host), 'A3b 前缀节点 n **未**被误铺镜头字段（静默误绑）', 'n.shotType=' + JSON.stringify(host && host.shotType));
    // 修复后：目标解析成功 ⇒ 不该走降级路径（这条在变异回 `[\w]+` 时变红，见 P284-mutate）
    const downgraded = r.warns.some(w => w.includes('降级为自由镜头'));
    ok(!downgraded, 'A3c 目标解析成功时不得出现「降级为自由镜头」告警', 'warns=' + JSON.stringify(r.warns));
  }

  // A4 往返：含连字符 id 的挂载镜头存盘→重导入后仍是挂载（不是孤儿自由镜头）
  {
    const r0 = importWith('0: cut shot=WIDE subject=A attachTo=n-123-ab', '0: wave nid=n-123-ab\n');
    const text = macroToLanguage(r0.p.buildMacro());
    const p2 = mk();
    warns = [];
    p2.importMacroLanguage(text);
    console.warn = (...a) => { warns.push(a.map(String).join(' ')); };
    const act = p2.tracks[0].nodes[0];
    ok(p2.cameraTrack.nodes.length === 0,
      'A4a 往返后无自由镜头长出（= 挂载语义保住，没被降级）',
      'cameraTrack=' + JSON.stringify(p2.cameraTrack.nodes.map(n => n.type)));
    ok(act && hasCam(act) && act.shotType === 'WIDE',
      'A4b 往返后镜头字段仍在原动作节点上',
      'act=' + JSON.stringify(act && { id: act.id, shot: act.shotType }));
  }

  // ════════════════ B 段 · 引用解析只命中显式声明 ════════════════
  console.log('--- B 段 · 引用解析封闭性（遗留 2 本体）---');

  // 重复 nid=Z ⇒ 去重后缀 Z-d1；引用 Z-d1 不得命中那个被改名的节点
  const DUP = '0: walk nid=Z path=0,15,0;2,15,0 dur=2\n1: wave nid=Z\n';

  {
    const r = importWith('0: cut shot=WIDE subject=A attachTo=Z-d1', DUP);
    const ids = r.p.tracks[0].nodes.map(n => n.id);
    ok(ids.length === 2 && ids[0] === 'Z', 'B1 前置：先声明者得名 Z', JSON.stringify(ids));
    ok(!ids.includes('Z-d1'),
      'B1a 分配空间与引用空间不相交：去重后缀 **不**落在被引用的 Z-d1 上（reserved 生效）',
      JSON.stringify(ids));
    ok(r.p.tracks[0].nodes.every(n => !hasCam(n)),
      'B1b 无任何动作获得镜头字段（未静默误绑）',
      JSON.stringify(r.p.tracks[0].nodes.map(n => n.shotType)));
    ok(r.warns.some(w => w.includes('attachTo=Z-d1') && w.includes('降级为自由镜头')),
      'B1c 降级路径点名告警（保数据 + 可诊断）',
      JSON.stringify(r.warns));
  }

  {
    const r = importWith('0: cut shot=MEDIUM subject=A copyOf=Z-d1 lane=1', DUP);
    const cams = r.p.cameraTrack.nodes;
    const cp = cams.find(n => n.copyOf);
    ok(!!cp && cp.copyOf === 'Z-d1', 'B2a 副本保留原引用字面值（不洗成 null）', JSON.stringify(cp && cp.copyOf));
    ok(cp && r.p.findNode(cp.copyOf) === null,
      'B2b 该引用解析不到任何节点 ⇒ X-2 孤儿（标黄 + 停播），不是误绑',
      'findNode=' + JSON.stringify(cp && r.p.findNode(cp.copyOf)));
    ok(r.warns.some(w => w.includes('指向不存在的动作') && w.includes('孤儿')),
      'B2c 孤儿点名告警', JSON.stringify(r.warns.filter(w => w.includes('孤儿'))));
  }

  // B3 正向对照：引用命中「显式声明的那个」时确实铺平（证明 B1b 不是「探针测不到」）
  {
    const r = importWith('0: cut shot=WIDE subject=A attachTo=Z', DUP);
    const first = r.p.tracks[0].nodes.find(n => n.id === 'Z');
    ok(first && first.shotType === 'WIDE',
      'B3 正向对照：attachTo=Z 命中先声明者并铺平镜头字段',
      JSON.stringify(first && { id: first.id, shot: first.shotType }));
    const second = r.p.tracks[0].nodes.find(n => n.id !== 'Z');
    ok(second && !hasCam(second), 'B3b 正向对照：后声明者未被铺平', JSON.stringify(second && second.shotType));
  }

  // B4 原型键（E1-6 防线回归）：不得把 Object.prototype 成员写进节点
  {
    const r = importWith('0: cut shot=WIDE subject=A attachTo=constructor copyOf=__proto__ lane=1', DUP);
    ok(r.p.tracks[0].nodes.every(n => !hasCam(n)),
      'B4a attachTo=constructor 不污染任何动作节点',
      JSON.stringify(r.p.tracks[0].nodes.map(n => n.shotType)));
    const cp = r.p.cameraTrack.nodes.find(n => n.copyOf !== undefined);
    ok(cp && cp.copyOf === '__proto__' && typeof cp.copyOf === 'string',
      'B4b copyOf=__proto__ 落为字符串字面值（不是 Object.prototype）',
      JSON.stringify(cp && cp.copyOf) + ' typeof=' + (cp && typeof cp.copyOf));
  }

  // ════════════════ 汇总 ════════════════
  console.warn = realWarn;
  console.log('__P284_RESULT__');
  console.log(JSON.stringify({ pass, fail, failures }, null, 2));
  console.log('通过 ' + pass + ' / 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('EXCEPTION', e); process.exit(2); });
