/**
 * P-magnetize-tail-align · 磁力尾帧时间对齐判据（第50轮 · 根因增强）
 *
 * 背景：magnetizePair 原本只 setNodePosition 拉被动方位置，注释明写「不改时间」。
 *   第50轮需求：磁力被动方（pullNode）不仅位置被拉，结束时刻也要对齐释放方
 *   （releaseNode）的结束时刻，时长不变：
 *       pull.time = release.time + release.duration - pull.duration
 *
 * 守什么：
 *   A. 正面：真实磁力后 |释放尾 − 被动尾| < 1e-6，duration 不变，位置仍被拉。
 *   B. dryRun 预检必须基于对齐后的 time：返回 fromTime/toTime 且不落盘；
 *      对齐会越界/重叠时 dryRun 也要拒（不能预检放行、真写才拒）。
 *   C. 边界不硬塞：time<0 / 同轨时间重叠 ⇒ 拒且给 reason，节点位置时间逐位未动；
 *      moving_action / no_action 老拒绝分支保留（回归）。
 *   D. 无释放动作（释放轨 at 前无节点、位置回落出生点）⇒ toTime=null，时间不碰。
 *
 * 纯 Node 离线：CutPlayer.prototype._init 置空后直接 new，无需 5010 / 浏览器。
 * 用法：node 判据/P-magnetize-tail-align.mjs
 */
import path from 'node:path';
const F = (p) => 'file:///' + path.join(path.resolve('.'), p).replace(/\\/g, '/');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; failures.push(name + '  →  ' + (extra === undefined ? '' : extra)); console.log('FAIL  ' + name + '  →  ' + extra); }
}

(async () => {
  const { CutPlayer } = await import(F('js/cut-player.js'));
  CutPlayer.prototype._init = function () {};
  const mk = () => new CutPlayer({ clientWidth: 800, clientHeight: 500 });

  // 场景骨架：A 轨出生点 [-3,15,0]，B 轨出生点 [30,15,0]（相距 33 > 目标 8.8 ⇒ 真拉）
  function scene(opt = {}) {
    const p = mk();
    const tA = p.addTrack('hero', [-3, 15, 0]); tA.id = 'A';
    const tB = p.addTrack('hero', [30, 15, 0]); tB.id = 'B';
    const a = p.addNode('A', { type: 'idle', duration: opt.aDur ?? 2 }, opt.aTime ?? 1.0);
    a.position = [-3, 15, 0];
    const b = p.addNode('B', { type: 'idle', duration: opt.bDur ?? 1 }, opt.bTime ?? 1.5);
    b.position = opt.bPos || [30, 15, 0];
    let bPrev = null;
    if (opt.bPrev) {
      bPrev = p.addNode('B', { type: 'idle', duration: opt.bPrev.dur }, opt.bPrev.t);
      bPrev.position = [30, 15, 0];
    }
    const C = p.addCameraNode({ type: 'group', group: 'A,B', radius: 8, duration: 10 }, 2.0);
    return { p, a, b, bPrev, C };
  }
  const distXZ = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 + (a[2] - b[2]) ** 2);
  const nearEq = (x, y) => Math.abs(x - y) < 1e-6;

  // ═══════════ A 组 · 正面：尾帧对齐 + 时长不变 + 位置仍拉 ═══════════
  {
    const { p, a, b, C } = scene();
    const trk0 = p.tracks.length, cam0 = p.cameraTrack.nodes.length;
    const r = p.magnetizePair(C, 'A', 'B', 2.0);
    ok(r.ok === true && r.reason === null, 'A1 真实磁力 ok（reason=null）', JSON.stringify(r && r.reason));
    ok(r.fromTime !== null && nearEq(r.toTime, 2), 'A2 返回 fromTime/toTime（对齐后起点=2）', JSON.stringify(r && [r.fromTime, r.toTime]));
    ok(nearEq(a.time + a.duration, b.time + b.duration),
      'A3 尾帧钉死：|释放尾 − 被动尾| < 1e-6（a尾=3，b尾=3）', [a.time + a.duration, b.time + b.duration]);
    ok(nearEq(b.duration, 1), 'A4 被动方 duration 不变（仍=1）', b.duration);
    ok(nearEq(b.time, 2), 'A5 被动方起点按公式落在 2（1+2−1）', b.time);
    ok(Math.abs(distXZ(b.position, [-3, 15, 0]) - 8.8) < 0.01,
      'A6 位置仍被拉到目标间距 8.8（尾帧对齐不替代位置拉拽）', distXZ(b.position, [-3, 15, 0]));
    ok(p.tracks.length === trk0 && p.cameraTrack.nodes.length === cam0,
      'A7 不改轨数 / 相机节点数（不偷偷建节点）', [trk0, cam0, p.tracks.length, p.cameraTrack.nodes.length]);
  }

  // ═══════════ B 组 · dryRun 预检基于对齐后的 time ═══════════
  {
    const { p, a, b, C } = scene();
    const r = p.magnetizePair(C, 'A', 'B', 2.0, undefined, true);
    ok(r.ok === true && nearEq(r.fromTime, 1.5) && nearEq(r.toTime, 2),
      'B1 dryRun 返回 fromTime=1.5 / toTime=2（预检反映新时间）', JSON.stringify(r && [r.fromTime, r.toTime]));
    ok(nearEq(b.time, 1.5), 'B2 dryRun 不落盘（b.time 仍=1.5）', b.time);

    // 对齐会越界：a@0 dur1（尾1）拉 b@0.5 dur3 ⇒ 提议起点 -2
    {
      const s = scene({ aTime: 0, aDur: 1, bTime: 0.5, bDur: 3 });
      const rd = s.p.magnetizePair(s.C, 'A', 'B', 2.0, undefined, true);
      ok(rd.ok === false && rd.reason === 'time_negative' && nearEq(rd.toTime, -2),
        'B3 dryRun 对越界对齐拒绝（reason=time_negative，不预检放行）', JSON.stringify(rd && rd.reason));
    }
    // 对齐会重叠：B 轨已有 bPrev[0→1]，a@0 dur1（尾1）拉 b@2 dur1 ⇒ 提议起点 0 撞 bPrev
    {
      const s = scene({ aTime: 0, aDur: 1, bTime: 2, bDur: 1, bPrev: { t: 0, dur: 1 } });
      const rd = s.p.magnetizePair(s.C, 'A', 'B', 2.0, undefined, true);
      ok(rd.ok === false && rd.reason === 'time_overlap',
        'B4 dryRun 对同轨重叠对齐拒绝（reason=time_overlap）', JSON.stringify(rd && rd.reason));
    }
  }

  // ═══════════ C 组 · 边界不硬塞 + 老拒绝分支回归 ═══════════
  {
    // time_negative：真调用拒绝且节点逐位未动
    {
      const s = scene({ aTime: 0, aDur: 1, bTime: 0.5, bDur: 3 });
      const t0 = s.b.time, p0 = [...s.b.position];
      const r = s.p.magnetizePair(s.C, 'A', 'B', 2.0);
      ok(r.ok === false && r.reason === 'time_negative',
        'C1 time<0 ⇒ 拒且 reason=time_negative', JSON.stringify(r && r.reason));
      ok(nearEq(s.b.time, t0) && JSON.stringify(s.b.position) === JSON.stringify(p0),
        'C2 被拒后 b.time / b.position 逐位未动（不硬塞）', [s.b.time, t0]);
    }
    // time_overlap：真调用拒绝且节点未动
    {
      const s = scene({ aTime: 0, aDur: 1, bTime: 2, bDur: 1, bPrev: { t: 0, dur: 1 } });
      const t0 = s.b.time;
      const r = s.p.magnetizePair(s.C, 'A', 'B', 2.0);
      ok(r.ok === false && r.reason === 'time_overlap' && nearEq(s.b.time, t0),
        'C3 同轨重叠 ⇒ 拒且 reason=time_overlap，b.time 未动', JSON.stringify(r && r.reason));
    }
    // moving_action 老分支
    {
      const s = scene();
      s.b.type = 'walk';
      const r = s.p.magnetizePair(s.C, 'A', 'B', 2.0);
      ok(r.ok === false && r.reason === 'moving_action',
        'C4 最近节点是移动动作 ⇒ moving_action（回归保留）', JSON.stringify(r && r.reason));
    }
    // no_action 老分支（B 轨动作在 at 之后）
    {
      const s = scene({ bTime: 6.0 });
      const r = s.p.magnetizePair(s.C, 'A', 'B', 2.0);
      ok(r.ok === false && r.reason === 'no_action',
        'C5 被拉轨 at 前无动作 ⇒ no_action（回归保留）', JSON.stringify(r && r.reason));
    }
    // 等时长场景（P294 B6 回归）：a@2 dur1 / b@2 dur1 ⇒ 提议 2 = 不动
    {
      const s = scene({ aTime: 2, aDur: 1, bTime: 2, bDur: 1 });
      const r = s.p.magnetizePair(s.C, 'A', 'B', 2.0);
      ok(r.ok === true && nearEq(r.toTime, 2) && nearEq(s.b.time, 2),
        'C6 等时长同尾 ⇒ toTime=2 与旧时刻相同（P294 场景零变化）', JSON.stringify(r && r.toTime));
    }
    // already 幂等：尾不同但位置已达标 ⇒ 不动时间
    {
      const s = scene({ bPos: [-2, 15, 0] });
      const t0 = s.b.time;
      const r = s.p.magnetizePair(s.C, 'A', 'B', 2.0);
      ok(r.reason === 'already' && nearEq(s.b.time, t0),
        'C7 已在半径内 ⇒ already 幂等，时间不动（尾差异不补拉）', JSON.stringify(r && r.reason));
    }
  }

  // ═══════════ D 组 · 无释放动作：时间不碰 ═══════════
  {
    const p = mk();
    const tA = p.addTrack('hero', [-3, 15, 0]); tA.id = 'A';
    const tB = p.addTrack('hero', [30, 15, 0]); tB.id = 'B';
    const b = p.addNode('B', { type: 'idle', duration: 1 }, 1.5); b.position = [30, 15, 0];
    const C = p.addCameraNode({ type: 'group', group: 'A,B', radius: 8, duration: 10 }, 2.0);
    const t0 = b.time;
    const r = p.magnetizePair(C, 'A', 'B', 2.0);
    ok(r.ok === true && r.toTime === null && nearEq(b.time, t0),
      'D1 释放轨 at 前无动作 ⇒ toTime=null，时间不碰（只拉位置）', JSON.stringify(r && r.toTime));
    ok(Math.abs(distXZ(b.position, [-3, 15, 0]) - 8.8) < 0.01,
      'D2 同上场景位置仍正常拉近（无尾可对齐 ≠ 不拉位置）', distXZ(b.position, [-3, 15, 0]));
  }

  console.log('__P-MAGNETIZE-TAIL-ALIGN-RESULT__');
  console.log(JSON.stringify({ pass, fail, failures }, null, 1));
  console.log('通过 ' + pass + ' / 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('EXCEPTION', e); process.exit(2); });
