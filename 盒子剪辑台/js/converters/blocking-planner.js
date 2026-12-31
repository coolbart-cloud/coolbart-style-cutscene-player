/**
 * blocking-planner.js — 人物站位与位移伴生层（第72轮）
 * ============================================================
 * 存在理由（本工单取证）：
 *   宏语言 IR 早已支持 characters[].position 与 actions[].path（macro-ir.js schema，
 *   validate 还要求 position 必填），但 2→3 上游没有任何一层负责「谁站哪、谁向谁移动」：
 *     · translation-agent.js composeMacroText 写死 pos=-4,15,0 / pos=4,15,0；
 *     · planEntranceBeats 的 walk path 是关键词触发的预设常量；
 *     · API 2→3 的 LLM 只会发明坐标（实测把 5.3s 的片写成 8s 且动作越界）。
 *   外部共识（PACE typed spec / LAMP 相对轨迹 / Story-to-Motion (text,position,duration) /
 *   Mind-of-Director blocking 独立层）：站位必须是独立一层，坐标由确定性代码落笔，
 *   LLM 不发明坐标。本模块就是那一层。
 *
 * 设计三条纪律（谨慎原则）：
 *   1. 纯函数、零 LLM、零 IO——输入分镜文本，输出事件与位置，可单测。
 *   2. 宁可少动，不猜：只认分镜 desc 明写的位移动词；没有动词就不动（保持现行默认站位）。
 *   3. 一词一义：位移通道只归移动类动作；本模块不产朝向（startFacing 口径未核对，宁缺勿错）。
 *
 * 初值口径：BLOCKING_INITIAL 与 translation-agent.js composeMacroText 现行默认
 * （hero=-4,15,0 / guard=4,15,0）逐字一致——无位移动词时产物与改前同形，零回归。
 */

import { parseShotLine } from '../translation-agent.js?v=202612292140';

/** 出生站位初值（与 composeMacroText 现行默认一致；无位移事件时产物零漂移） */
export const BLOCKING_INITIAL = Object.freeze({
  A: Object.freeze([-4, 15, 0]),
  B: Object.freeze([4, 15, 0]),
});

/** 逼近后面对面间距（格） */
const TALK_SPACING = 2;
/** 每次退避的步长（格） */
const AWAY_STEP = 2;
/** 无目标入场位移（格，朝场景中心方向） */
const ENTER_STEP = 3;
/** 默认移动速度（与 translation-agent planEntranceBeats 现行 speed=3 一致） */
const DEFAULT_SPEED = 3;

/**
 * 位移动词表（一词一义，唯一登记处）。
 * ① 朝向某角色：动词 + 角色代号（分镜 desc 里人物写法是 A/B）。
 * ①b 朝向无宾语：desc 常把「A逼近B」压缩成「A一步步逼近」（1→2 实测）——
 *    宾语=动词后最近的角色代号；动词后无角色则取主语的对方（二人剧场的合法默认）。
 * ② 远离类：不需要目标，方向=从对方指向自己。「后撤步」是 1→2 实测高频写法。
 * ③ 入场类：无目标，朝场景中心走 ENTER_STEP 格（1→2 desc 从故事「走进去」生成，属明写位移）。
 */
const MOVE_TOWARD_RE = /(?:走向|走近|逼近|靠近|凑近|上前|逼向|扑向|走向前)\s*([AB])?/;
const MOVE_AWAY_RE = /(?:后退一步|退后一步|退了一步|后撤步|后撤|撤步|后退|退后|退开|退避|拉开距离|远离|撤离|转身离开|转身离去)/;
const MOVE_ENTER_RE = /(?:推门而入|走进来|走进去|走入|走进|入场|进屋|进门)/;

/**
 * 动词主语判定：取动词前**最近**的角色代号（最后一个命中，不是第一个）。
 * 「A走向B，B后退一步」里远离动词的主语是 B——取第一个会错拿 A（C3 实测红过）。
 */
function nearestCharBefore(text, verbIdx) {
  const m = text.slice(0, verbIdx).match(/([AB])(?:[^A-D]*)$/);
  return m ? m[1] : null;
}

/**
 * 从分镜文本规划站位与位移。
 * @param {string} storyboardText 分镜文本（行式或五区块；只解析「镜头N (a-bs)：…」行）
 * @returns {{
 *   initial: {A:number[], B:number[]},
 *   events: Array<{char:string, time:number, type:'walk', path:number[][], speed:number,
 *                  duration:number, source:string, verb:string, basis:string, shot:number}>,
 *   shots: Array<{shotNo:number,startT:number,endT:number,shotDur:number}>,
 *   notes: string[],
 * }}
 *   events 按时间升序；path 均为世界坐标 [x,y,z]；source ∈ desc-verb | planner-default。
 */
export function planBlocking(storyboardText) {
  const notes = [];
  const lines = String(storyboardText ?? '').split('\n');
  const shots = [];
  for (const line of lines) {
    const cam = parseShotLine(line);
    if (cam && Number.isFinite(cam.startT) && Number.isFinite(cam.endT)) {
      shots.push({ shotNo: cam.shotNo, startT: cam.startT, endT: cam.endT, shotDur: cam.endT - cam.startT, desc: cam.desc || '' });
    }
  }
  const initial = { A: BLOCKING_INITIAL.A.slice(), B: BLOCKING_INITIAL.B.slice() };
  const events = [];
  if (shots.length === 0) {
    notes.push('blocking 跳过：分镜文本无可解析镜头行（时间轴坐标无真值来源）');
    return { initial, events, shots, notes };
  }

  // 逐人物当前 x（位置继承：每镜从上一镜末位置出发，PACE「值在所属层级写一次，向下继承」）
  const curX = { A: initial.A[0], B: initial.B[0] };

  for (const s of shots) {
    if (s.shotDur <= 0) continue;
    // 每镜的事件都从「本镜起始状态」推（不做镜内交错推演，避免顺序歧义）
    const startX = { A: curX.A, B: curX.B };
    const desc = s.desc || '';
    if (!desc) continue;

    const queue = [];
    // ① 朝向某角色（主语=动词前最近角色；宾语=动词后角色，无则主语的对方）
    const toward = desc.match(MOVE_TOWARD_RE);
    if (toward) {
      const verbIdx = desc.indexOf(toward[0]);
      const selfChar = nearestCharBefore(desc, verbIdx);
      let otherChar = toward[1] || null;
      if (!otherChar && selfChar) {
        // 动词后最近的角色代号；再没有才取对方（二人剧场默认）
        const after = desc.slice(verbIdx + toward[0].length).match(/^\s*，?\s*([AB])/);
        otherChar = after ? after[1] : (selfChar === 'A' ? 'B' : 'A');
      }
      if (selfChar && otherChar && selfChar !== otherChar) {
        queue.push({ selfChar, otherChar, verb: toward[0], cls: 'toward' });
      }
    }
    // ② 远离类（主语判定同上）
    const away = desc.match(MOVE_AWAY_RE);
    if (away) {
      const selfChar = nearestCharBefore(desc, desc.indexOf(away[0]));
      if (selfChar) {
        const otherChar = selfChar === 'A' ? 'B' : 'A';
        queue.push({ selfChar, otherChar, verb: away[0], cls: 'away' });
      }
    }
    // ③ 入场类（无目标，朝场景中心）
    const enter = desc.match(MOVE_ENTER_RE);
    if (enter) {
      const selfChar = nearestCharBefore(desc, desc.indexOf(enter[0]));
      if (selfChar) {
        queue.push({ selfChar, otherChar: null, verb: enter[0], cls: 'enter' });
      }
    }

    for (const q of queue) {
      const fromX = startX[q.selfChar];
      let toX;
      let source = 'desc-verb';
      if (q.cls === 'toward') {
        const otherX = startX[q.otherChar];
        const dir = Math.sign(otherX - fromX) || 1;
        toX = otherX - dir * TALK_SPACING;
      } else if (q.cls === 'away') {
        const otherX = startX[q.otherChar];
        const dir = Math.sign(fromX - otherX) || 1;
        toX = fromX + dir * AWAY_STEP;
      } else {
        // enter：朝场景中心走 ENTER_STEP 格
        const dir = fromX > 0 ? -1 : 1;
        toX = fromX + dir * ENTER_STEP;
        source = 'planner-default';
      }
      if (Math.abs(toX - fromX) < 0.01) continue;
      const dist = Math.abs(toX - fromX);
      let speed = DEFAULT_SPEED;
      let duration = +(dist / speed).toFixed(2);
      if (duration > s.shotDur) {
        // 镜长不够就提速，在镜内走完（与「超限拉时长不提速」的机位纪律相反：
        // 人物必须在本镜落位，否则下一镜站位继承就错）
        duration = +s.shotDur.toFixed(2);
        speed = +(dist / duration).toFixed(2);
      }
      events.push({
        char: q.selfChar,
        time: +s.startT.toFixed(2),
        type: 'walk',
        path: [[fromX, 15, 0], [toX, 15, 0]],
        speed,
        duration,
        source,
        verb: q.verb,
        basis: desc.slice(0, 40),
        shot: s.shotNo,
      });
      curX[q.selfChar] = toX; // 位置继承：下一镜从终点出发
    }
  }

  events.sort((a, b) => a.time - b.time);
  return { initial, events, shots, notes };
}

/**
 * 把 blocking 事件注入 IR（原地修改 ir.characters / ir.camera 不动）。
 * 冲突守卫：同一角色的**移动类动作**独占位移通道（一词一义）；
 * 与非移动动作（idle/look/talk…）并行是引擎既有形态（1→3 本地链 walk 与 look_at 并发），放行。
 * @param {object} ir 已过 conformance 的 IR（会被原地修改）
 * @param {object} blocking planBlocking 的返回
 * @param {string[]} notes 归一化备注数组（原地追加）
 */
export function applyBlockingToIr(ir, blocking, notes) {
  if (!ir || !Array.isArray(ir.characters)) return;
  const { initial, events } = blocking;
  // 位置字段确定性覆盖：LLM 不得发明出生坐标
  ir.characters.forEach((ch, i) => {
    const key = i === 0 ? 'A' : i === 1 ? 'B' : null;
    if (key && Array.isArray(initial[key])) {
      ch.position = initial[key].slice();
    }
  });
  if (events.length === 0) return;
  const MOVEMENT = new Set(['walk', 'run', 'fly', 'leap_fwd', 'leap_back', 'slide']);
  for (const ev of events) {
    const idx = ev.char === 'A' ? 0 : ev.char === 'B' ? 1 : -1;
    if (idx < 0 || idx >= ir.characters.length) {
      notes.push(`blocking 事件跳过：角色 ${ev.char} 不在 IR（characters ${ir.characters.length} 人）`);
      continue;
    }
    const acts = Array.isArray(ir.characters[idx].actions) ? ir.characters[idx].actions : (ir.characters[idx].actions = []);
    const clash = acts.find(a => a && MOVEMENT.has(a.type)
      && a.time < ev.time + ev.duration && ev.time < a.time + (a.duration || 0));
    if (clash) {
      notes.push(`blocking 事件跳过：${ev.char}@${ev.time}s walk 与既有移动动作 ${clash.type}@${clash.time}s 时窗冲突（位移通道一词一义）`);
      continue;
    }
    acts.push({
      time: ev.time, type: 'walk', path: ev.path.map(p => p.slice()),
      speed: ev.speed, duration: ev.duration,
    });
    acts.sort((a, b) => (a.time || 0) - (b.time || 0));
    notes.push(`blocking 注入：${ev.char}@${ev.time}s walk ${ev.path[0][0]}→${ev.path[1][0]}（${ev.source}，依据「${ev.verb}」@镜${ev.shot}）`);
  }
}
