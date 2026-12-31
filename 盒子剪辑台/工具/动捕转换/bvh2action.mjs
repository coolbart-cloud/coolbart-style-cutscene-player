#!/usr/bin/env node
/**
 * bvh2action.mjs — BVH 动捕 → 18 关节向量数据动作 转换 Skill
 *
 * 管线（复用 2026-11-09 BVH实验 probe2 已验证链路）：
 *   解析 BVH → 逐帧 FK → CMU 31 关节 → 本项目 18 关节名映射
 *   → 骨骼方向 Δ 对齐（恒定姿态差）+ 绕骨轴扭转寻优（欧拉质量）
 *   → 局部欧拉 {x,y,z}（向量口径，2026-11-09 实证全链路透传）
 *   → root 仅保留 hips 垂直起伏（相对段均值），x/z 位移清零（固定动作原地）
 *   → 输出 js/actions/data/<id>.data.js（data-action 工厂消费）
 *
 * 用法：
 *   node 工具/动捕转换/bvh2action.mjs inspect <bvh文件> [--step 10]   # 粗看每帧信号，选帧段
 *   node 工具/动捕转换/bvh2action.mjs convert --cfg <配置.json>        # 按配置转换
 *
 * 配置（--cfg JSON）：
 * {
 *   "bvh": "……/111_02.bvh",
 *   "id": "bowing",              // 目标动作 id（=输出文件名 <id>.data.js）
 *   "f0": 100, "f1": 260,        // BVH 帧段（闭区间）
 *   "samples": 24,               // 均匀采样帧数
 *   "duration": 1.5,             // 数据动作标称时长（秒）
 *   "yaw": "auto"                // 行进偏航：auto=按 hips z 漂移；或数字（度）
 * }
 *
 * 口径红线：
 *   - 输出关节一律向量 {x,y,z} 数组（快照向量口径，applyPose/_jointsForApply 已实证透传）
 *   - 不改判据迁就结果：转换后必须跑 check-expect / P-joint-semantics 验收
 */
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const DIR = path.dirname(fileURLToPath(import.meta.url));            // 盒子剪辑台/工具/动捕转换
const ROOT = path.resolve(DIR, '..', '..');                          // 盒子剪辑台
const THREE = await import(pathToFileURL(path.join(ROOT, 'node_modules', 'three', 'three.module.js')));
const { createRig } = await import(pathToFileURL(path.join(ROOT, '工具', '动作工坊', 'rig.mjs')));

const D2R = Math.PI / 180;

/**
 * setFromUnitVectors 的确定性版本（手册 §6.2 / I2）。
 *
 * three.js 在「两向量几乎反平行」时按分量大小选旋转轴（|from.x| > |from.z| ? A : B）。
 * 两个后果：左右两侧的 from 互为镜像，可能落进不同分支 ⇒ 处理不对称；
 * 参数轻微漂移就换分支 ⇒ 同一动作不同帧结果跳变，即「一会对一会错」。
 *
 * 改为固定轴 = up × from（from 与 up 平行时退到 +X × from）。
 * 轴只由 from 决定，左右 from 互为镜像时轴也互为镜像，结果确定且对称。
 */
const _UP = new THREE.Vector3(0, 1, 0);
const _PX = new THREE.Vector3(1, 0, 0);
export function setFromUnitVectorsStable(from, to) {
  const q = new THREE.Quaternion();
  if (from.dot(to) + 1 < 1e-8) {
    const axis = new THREE.Vector3().crossVectors(_UP, from);
    if (axis.lengthSq() < 1e-12) axis.crossVectors(_PX, from);
    axis.normalize();
    return q.setFromAxisAngle(axis, Math.PI);
  }
  return q.setFromUnitVectors(from, to);
}

/* ── 1. 解析 BVH（probe2 已验证） ── */
export function parseBVH(text) {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l.length);
  const joints = [];
  let stack = [], inMotion = false;
  const frames = [];
  for (const line of lines) {
    if (line === 'MOTION') { inMotion = true; continue; }
    if (!inMotion) {
      if (line.startsWith('ROOT') || line.startsWith('JOINT')) {
        const j = { name: line.split(/\s+/)[1], offset: null, channels: null, parent: stack.length ? stack[stack.length - 1] : null };
        joints.push(j); stack.push(j);
      } else if (line.startsWith('End Site')) { stack.push({ name: '(end)' }); }
      else if (line.startsWith('OFFSET')) { const t = stack[stack.length - 1]; if (t && t.name !== '(end)' && !t.offset) t.offset = line.split(/\s+/).slice(1).map(Number); }
      else if (line.startsWith('CHANNELS')) { const t = stack[stack.length - 1]; if (t && t.name !== '(end)') t.channels = line.split(/\s+/).slice(2); }
      else if (line === '}') { stack.pop(); }
      else if (line.startsWith('Frames:')) joints._fc = +line.split(/\s+/)[1];
      else if (line.startsWith('Frame Time:')) joints._ft = +line.split(/\s+/)[2];
    } else {
      if (/^\d/.test(line) || /^-/.test(line)) frames.push(line.split(/\s+/).map(Number));
      else if (line.startsWith('Frames:')) joints._fc = +line.split(/\s+/)[1];
      else if (line.startsWith('Frame Time:')) joints._ft = +line.split(/\s+/)[2];
    }
  }
  assignChannelOffsets(joints);
  return { joints, frames, frameTime: joints._ft };
}

/* 通道偏移量（2026-11-09 致命修正）：帧数据按 joints 声明顺序铺开，
 * 每关节的欧拉角在帧数组里的起点必须记录。此前 bvhFK 对所有非根关节
 * 用 vals[0..2]（根位移）当欧拉角读——probe2 第99轮起的 FK 全部带此 bug，
 * 之前所有「验证通过」都是坏 FK 对坏 FK 的循环对照，无效。 */
function assignChannelOffsets(joints) {
  let ci = 3; // 根：前 3 位位移，旋转从 3 起
  for (const j of joints) {
    j.ci = ci;
    ci += j.channels.length;
  }
}

/* ── 2. BVH FK ── */
const _e = new THREE.Euler();
function qFromChannels(channels, vals, ci, nameIdx) {
  const ni = nameIdx !== undefined ? nameIdx : ci; // 非根关节通道名在数组 0 位；根关节在 3 位
  const order = channels.slice(ni, ni + 3).map(s => s.replace('rotation', ''));
  _e.set(vals[ci] * D2R, vals[ci + 1] * D2R, vals[ci + 2] * D2R, order.join(''));
  return new THREE.Quaternion().setFromEuler(_e);
}
export function bvhFK(bvh, frameIdx) {
  const vals = bvh.frames[frameIdx];
  const world = {};
  for (const j of bvh.joints) {
    let q, p;
    if (!j.parent) {
      p = new THREE.Vector3(vals[0], vals[1], vals[2]);
      q = qFromChannels(j.channels, vals, 3);
    } else {
      const pj = world[j.parent.name];
      p = new THREE.Vector3(...j.offset).applyQuaternion(pj.q).add(pj.p);
      q = pj.q.clone().multiply(qFromChannels(j.channels, vals, j.ci, 0));
    }
    world[j.name] = { q, p };
  }
  return world;
}

/* ── 3. 映射与静止骨骼方向（probe2 已验证） ── */
export const MAP = {
  Hips: 'waist', LowerBack: 'body', Neck: 'neck', Head: 'head',
  LeftShoulder: 'leftShoulder', LeftArm: 'leftArm', LeftForeArm: 'leftForearm', LeftHand: 'leftWrist',
  RightShoulder: 'rightShoulder', RightArm: 'rightArm', RightForeArm: 'rightForearm', RightHand: 'rightWrist',
  LeftUpLeg: 'leftLeg', LeftLeg: 'leftShin', LeftFoot: 'leftAnkle',
  RightUpLeg: 'rightLeg', RightLeg: 'rightShin', RightFoot: 'rightAnkle',
};
export const ORDER = ['waist', 'body', 'neck', 'head',
  'leftShoulder', 'leftArm', 'leftForearm', 'leftWrist', 'rightShoulder', 'rightArm', 'rightForearm', 'rightWrist',
  'leftLeg', 'leftShin', 'leftAnkle', 'rightLeg', 'rightShin', 'rightAnkle'];
const PARENT_OF = { waist: null, body: 'waist', neck: 'body', head: 'neck',
  leftShoulder: 'body', leftArm: 'leftShoulder', leftForearm: 'leftArm', leftWrist: 'leftForearm',
  rightShoulder: 'body', rightArm: 'rightShoulder', rightForearm: 'rightArm', rightWrist: 'rightForearm',
  leftLeg: 'waist', leftShin: 'leftLeg', leftAnkle: 'leftShin',
  rightLeg: 'waist', rightShin: 'rightLeg', rightAnkle: 'rightShin' };
const DIRPAIR = {
  waist: ['body', 'neck'], body: ['body', 'neck'], neck: ['neck', 'head'], head: ['neck', 'head'],
  leftShoulder: ['leftShoulder', 'leftArm'], leftArm: ['leftArm', 'leftForearm'],
  leftForearm: ['leftForearm', 'leftWrist'], leftWrist: ['leftForearm', 'leftWrist'],
  rightShoulder: ['rightShoulder', 'rightArm'], rightArm: ['rightArm', 'rightForearm'],
  rightForearm: ['rightForearm', 'rightWrist'], rightWrist: ['rightForearm', 'rightWrist'],
  leftLeg: ['leftLeg', 'leftShin'], leftShin: ['leftShin', 'leftAnkle'], leftAnkle: ['leftShin', 'leftAnkle'],
  rightLeg: ['rightLeg', 'rightShin'], rightShin: ['rightShin', 'rightAnkle'], rightAnkle: ['rightShin', 'rightAnkle'],
};
function bvhNameOf(k) { return Object.keys(MAP).find(kk => MAP[kk] === k); }
function bvhRestDir(bvh, name) {
  if (name === 'Hips') {
    // 髋骨向取脊柱向上（LowerBack offset），不是第一条腿斜链
    return new THREE.Vector3(...bvh.joints.find(x => x.name === 'LowerBack').offset).normalize();
  }
  // 骨骼方向 = 本关节 → 子关节 的 offset（2026-11-09 修正：此前误用关节自身 offset，
  // 对腿得到的是髋距骨方向（横向），导致 Δ 对齐整体偏差、腿部转换失真）
  let j = bvh.joints.find(x => x.name === name);
  for (let hop = 0; hop < 5 && j; hop++) {
    const child = bvh.joints.find(x => x.parent === j && x.offset);
    if (child && Math.hypot(...child.offset) > 1e-6) return new THREE.Vector3(...child.offset).normalize();
    j = bvh.joints.find(x => x.parent === j);
  }
  return new THREE.Vector3(0, 1, 0);
}

/* ── 4. 对齐量（Δ + 偏航 + 比例尺），对整段 BVH 算一次 ── */
export function buildAlignment(bvh, opts = {}) {
  // 偏航：auto=按 hips 首尾 z 漂移；数字=强制角度
  let yawDeg;
  if (typeof opts.yaw === 'number') yawDeg = opts.yaw;
  else {
    const f0 = bvhFK(bvh, 0), fN = bvhFK(bvh, bvh.frames.length - 1);
    yawDeg = (fN.Hips.p.z - f0.Hips.p.z) > 0 ? 0 : 180;
  }
  const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawDeg * D2R);
  // 我们的静止骨架：用 rig 无头台座实测静止骨向（真身量取，不硬编码）
  const rig = createRig().ch;
  const _wp = new THREE.Vector3();
  const restPos = k => { rig.group.updateMatrixWorld(true); return rig[k + 'Pivot'].getWorldPosition(_wp).clone(); };
  const DBVH = {}, DOUR = {}, DELTA0 = {};
  for (const ourKey of ORDER) {
    const db = bvhRestDir(bvh, bvhNameOf(ourKey)).applyQuaternion(qYaw);
    const [a, b] = DIRPAIR[ourKey];
    // 踝关节特例：BVH 侧骨向 = 脚掌（ToeBase 方向，rest 下向前），我们侧骨向 = 靴子前向 +z
    // （bootMesh 相对 anklePivot 偏移 z=+s*0.12，characters.js:716）。用 DIRPAIR 的胫骨向下方向
    // 会烧进 ~70° 侧滚（2026-11-09 实测腿幅 1.32rad 的根因）。
    const dour = ourKey.endsWith('Ankle') ? new THREE.Vector3(0, 0, 1) : restPos(b).sub(restPos(a)).normalize();
    DBVH[ourKey] = db; DOUR[ourKey] = dour;
    DELTA0[ourKey] = setFromUnitVectorsStable(db, dour);
  }
  // 扭转寻优（probe2 同式）：把局部欧拉 y/z 幅度压到最小，保证欧拉连续性
  const OPT_FRAMES = opts.optFrames || bvh.frames.map((_, i) => i).filter(i => i % Math.max(1, Math.floor(bvh.frames.length / 9)) === 0).slice(0, 9);
  const chainWorlds = (frameIdx, deltas) => {
    const w = bvhFK(bvh, frameIdx);
    const qWorldO = {};
    for (const ourKey of ORDER) {
      const d = deltas[ourKey] || DELTA0[ourKey];
      const qW = qYaw.clone().multiply(w[bvhNameOf(ourKey)].q).multiply(qYaw.clone().invert())
        .multiply(d.clone().invert());
      qWorldO[ourKey] = qW;
    }
    return { w, qWorldO };
  };
  const localFor = (frameIdx, ourKey, cache) => {
    const { qWorldO } = cache[frameIdx];
    const qParent = PARENT_OF[ourKey] ? qWorldO[PARENT_OF[ourKey]].clone() : new THREE.Quaternion();
    return qParent.invert().multiply(qWorldO[ourKey]);
  };
  const DELTA = {}; const twistReport = {};
  for (const ourKey of ORDER) {
    let best = null;
    for (let deg = 0; deg < 360; deg += 5) {
      const dTry = { ...DELTA, [ourKey]: new THREE.Quaternion().setFromAxisAngle(DOUR[ourKey], deg * D2R).multiply(DELTA0[ourKey]) };
      const c2 = {};
      for (const fi of OPT_FRAMES) c2[fi] = chainWorlds(fi, dTry);
      let cost = 0;
      for (const fi of OPT_FRAMES) {
        _e.setFromQuaternion(localFor(fi, ourKey, c2), 'XYZ');
        cost += Math.abs(_e.y) + Math.abs(_e.z);
      }
      if (!best || cost < best.cost) best = { deg, cost, delta: dTry[ourKey] };
    }
    DELTA[ourKey] = best.delta;
    twistReport[ourKey] = best.deg;
  }
  // 比例尺：BVH 腿长 ↔ 我们腿长（rig 实测）
  const bvhLegLen = 1.80282 + 7.13576 + 6.84770;
  const ourLegLen = Math.abs(restPos('leftAnkle').y - restPos('leftLeg').y);
  const S = ourLegLen / bvhLegLen;
  return { qYaw, DELTA, chainWorlds, localFor, S, twistReport, yawDeg };
}

/* ── 4v2. 对齐量：aux pose 递推 + bind-delta 公式（2026-11-09 重写） ──
 *
 * v1 错在哪：每个关节用 setFromUnitVectors 做 swing 对齐（只有 2 个自由度），
 * 第三个自由度（绕骨轴扭转）用「360°/5° 暴力搜索使局部欧拉 |y|+|z| 最小」去猜。
 * 猜扭转 ⇒ 每帧独立选解 ⇒ 欧拉分支逐帧跳变（实测 rightForearm 帧间跳 0.9~1.4 rad）。
 * 且 swing 只有长度无关的方向对齐，手臂链 bind 骨向差 90°（源 T-pose 平举 vs 我们 A-pose
 * 垂直）时，逐关节 swing 会把手甩到身侧 4 倍远（实测 handR.x 1.3 vs 源 0.35）。
 *
 * v2 做法（业界标准 bind-delta retarget，参考 upf-gti/retargeting-threejs，Apache-2.0）：
 *   trgLocal = inv(bindTrgWorld_parent) · bindSrcWorld_parent · srcLocal · inv(bindSrcWorld) · bindTrgWorld
 * bindSrcWorld / bindTrgWorld 是两骨架在**辅助姿态（bind pose）**下的世界旋转，含完整扭转
 * ⇒ 扭转由 bind 决定，不需要搜索，逐帧无分支、天然连续。
 *
 * 我们的 bind：
 *   - 源 BVH 的 HIERARCHY 只有 offset 无旋转 ⇒ 源 bind 世界旋转恒为 I
 *   - 我们骨架 pivot 初始 rotation 全 = 0 ⇒ 目标 bind 世界旋转用 aux 递推构造：
 *       bindTrgW[k] = bindTrgW[parent] · L[k]
 *       L[k] = setFromUnitVectors(ourRestDir[k], inv(bindTrgW[parent]) · srcRestDir[k])
 *     保证 bindTrgW[k] · ourRestDir[k] === srcRestDir[k]（辅助姿态下两骨架骨向逐一重合）
 *   ⇒ 公式退化为 trgLocal = inv(bindTrgW[parent]) · srcLocal · bindTrgW[k]
 *
 * 正确性（可证）：令 G_k = trgWorld_k · inv(bindTrgW_k)、S_k = srcWorld_k · inv(bindSrcW_k)，
 * 对链归纳得 G_k = S_k ⇒ trgWorld_k · ourRestDir_k = srcWorld_k · srcRestDir_k，
 * 即**每一帧两骨架骨向逐一相同**——这正是 retarget 的定义（v1 的 swing 逐关节对齐不满足它）。
 */
export function buildAlignmentV2(bvh, opts = {}) {
  // 我们骨架 bind 骨向（rig 无头台座实测，不硬编码）
  const rig = createRig().ch;
  const _wp = new THREE.Vector3();
  const restPos = k => { rig.group.updateMatrixWorld(true); return rig[k + 'Pivot'].getWorldPosition(_wp).clone(); };
  const DOUR = {};
  for (const ourKey of ORDER) {
    const [a, b] = DIRPAIR[ourKey];
    // 踝关节特例：我们靴子的朝向向量是局部 +z（bootMesh 相对 anklePivot 偏移 z=+s*0.12，
    // characters.js:716），不是「胫骨→踝」的向下方向。用向下方向会烧进 ~70° 侧滚。
    DOUR[ourKey] = ourKey.endsWith('Ankle')
      ? new THREE.Vector3(0, 0, 1)
      : restPos(b).sub(restPos(a)).normalize();
  }

  // ── yaw：几何判定（不看 hips 位移漂移——那对原地动作是噪声，v1 靠它判 180° 纯属运气）
  // 源 bind（零旋转累积 offset）下 LeftArm.x − RightArm.x 的符号 = 源左手在哪一侧；
  // 我们骨架同式。同侧 ⇒ 不需要偏航；异侧 ⇒ 180°。
  const srcBind = {};
  for (const j of bvh.joints) {
    srcBind[j.name] = (j.parent ? srcBind[j.parent.name].clone() : new THREE.Vector3())
      .add(new THREE.Vector3(...(j.offset || [0, 0, 0])));
  }
  const srcLateral = srcBind.LeftArm.x - srcBind.RightArm.x;
  const ourLateral = restPos('leftArm').x - restPos('rightArm').x;
  const yawDeg = typeof opts.yaw === 'number'
    ? opts.yaw
    : (Math.sign(srcLateral) === Math.sign(ourLateral) ? 0 : 180);
  let qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawDeg * D2R);
  // ── 段首朝向对齐（v3，2026-11-09 重写）
  // v2 用「Hips 局部 +Z」当人物前向，**该轴实测指向背后**：几何前向（up × 左髋向量）
  // 与它恒定差 154~170°（14_26 帧 1160/1300/1450/2000/4230 五点实测）。于是 v2 把
  // 背面转到 +Z、正面朝 −Z，净 yaw 从 180° 被折成 −24°，左右翻转被吃掉 156°
  // —— 播放时就是「双臂在身前交叉」（左臂必须横穿身体去够右侧）。
  // v3 改用**纯几何前向**，不碰任何局部轴：forward = up × (LeftUpLeg − RightUpLeg)。
  // 一次性转到位：既消朝向偏移，也自动决定左右侧别（几何前向本身就含手性），
  // 所以不再叠加上面的「左右判定」，避免两次 180° 相互抵消。
  let yawOffsetDeg = 0;
  let yawSource = 'lateral';
  if (typeof opts.f0 === 'number' && typeof opts.yaw !== 'number') {   // 显式 yaw 优先（便于口径对照）
    const w0 = bvhFK(bvh, opts.f0);
    const leftDir = w0.LeftUpLeg.p.clone().sub(w0.RightUpLeg.p);
    leftDir.y = 0;
    leftDir.normalize();
    // 前向 = left × up（不是 up × left——叉乘顺序反了会得到后方，实测让角色整体背对镜头）
    // 验算：源左方向实测 (0.98, 0, −0.17) ⇒ left×up = (0.17, 0, 0.98) = +Z ✓
    const fwd0 = leftDir.clone().cross(new THREE.Vector3(0, 1, 0)).normalize();
    const fwdAng = Math.atan2(fwd0.x, fwd0.z);
    const total = -fwdAng;                      // 让几何前向落到 +Z
    yawOffsetDeg = +(((total - yawDeg * D2R) / D2R + 540) % 360 - 180).toFixed(1);
    qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), total);
    yawSource = 'geom-forward';
  }

  // ── aux 递推：构造目标 bind 世界旋转链（含完整扭转）
  // 注意 yaw 的位置：目标关系是 trgWorld_k = qYaw · srcWorld_k · B_k，即 **yaw 左乘在世界层**。
  // 所以 B_k 必须用**未偏航**的源骨向来构造（B_k·v_trg = v_src_raw）。若把 yaw 塞进 B，
  // 会得到 srcWorld·qYaw·v_src（右乘侧），与目标差一个共轭——实测骨向差 46.5° 就是这么来的。
  // yaw 在 srcLocal = srcWorld_parent⁻¹·srcWorld_child 里自动抵消，不需要另行处理。
  const bindTrgW = {};
  const DBVH = {};
  for (const ourKey of ORDER) {
    const p = PARENT_OF[ourKey];
    const Wp = p ? bindTrgW[p].clone() : new THREE.Quaternion();
    const vSrc = bvhRestDir(bvh, bvhNameOf(ourKey));
    DBVH[ourKey] = vSrc.clone();
    const target = vSrc.clone().applyQuaternion(Wp.clone().invert());
    const L = setFromUnitVectorsStable(DOUR[ourKey], target);
    bindTrgW[ourKey] = Wp.multiply(L);
  }

  // 比例尺：BVH 腿长 ↔ 我们腿长（rig 实测）
  const bvhLegLen = 1.80282 + 7.13576 + 6.84770;
  const ourLegLen = Math.abs(restPos('leftAnkle').y - restPos('leftLeg').y);
  const S = ourLegLen / bvhLegLen;
  return { engine: 'v2', qYaw, bindTrgW, DOUR, DBVH, S, yawDeg, yawOffsetDeg, yawSource, srcLateral, ourLateral };
}

/* 欧拉连续性：四元数 → XYZ 欧拉，选「离上一帧最近」的等价解（翻转支 + 每分量 ±2π） */
const _e2 = new THREE.Euler();
export function eulerContinuous(q, prev) {
  _e2.setFromQuaternion(q, 'XYZ');
  const base = [_e2.x, _e2.y, _e2.z];
  // XYZ 欧拉的双解族：(x, y, z) 与 (x+π, π−y, z+π) 表示同一旋转
  const cands = [base, [base[0] + Math.PI, Math.PI - base[1], base[2] + Math.PI]];
  let best = null;
  for (const c of cands) {
    const adj = c.slice();
    if (prev) {
      // 有上一帧：每分量加 2π 的整数倍使其最接近 prev
      for (let i = 0; i < 3; i++) adj[i] += Math.round((prev[i] - adj[i]) / (2 * Math.PI)) * 2 * Math.PI;
    } else {
      // 首帧：必须先把各分量归约到 (−π, π]，否则同一旋转的不同写法会差出 π
      // （waist 曾输出 [-3.134,-0.413,3.104]，而它的等价解 [0.008,-0.728,-0.037]
      //   小得多——不归约就会把 0 附近的首帧写成 ±π，padRest 过渡时猛翻）
      for (let i = 0; i < 3; i++) adj[i] -= Math.round(adj[i] / (2 * Math.PI)) * 2 * Math.PI;
    }
    const cost = prev
      ? Math.abs(adj[0] - prev[0]) + Math.abs(adj[1] - prev[1]) + Math.abs(adj[2] - prev[2])
      : adj[0] * adj[0] + adj[1] * adj[1] + adj[2] * adj[2];   // 无 prev：取离零最近的表示
    if (!best || cost < best.cost) best = { cost, e: adj };
  }
  return { x: best.e[0], y: best.e[1], z: best.e[2] };
}

/* 整段重定向（v2）：unwrap 需要跨帧状态，所以一次跑完整段，不能逐帧独立调用 */
export function retargetV2Track(bvh, align, fis) {
  const out = [];
  let prev = null;
  const jumpReport = {};
  // 偏航已由 buildAlignmentV2(f0) 一并算好（含段首朝向对齐），这里直接用
  const qYawTotal = align.qYaw;
  for (const fi of fis) {
    const w = bvhFK(bvh, fi);
    const eul = {};
    const nextPrev = {};
    for (const ourKey of ORDER) {
      const p = PARENT_OF[ourKey];
      // yaw 左乘在**世界旋转**上（不是塞进 bind）：非根关节的父链除法会自动抵消，
      // 只有根保留 qYaw——这正好等价于「把整段素材转到我们的世界朝向」。
      const WkSrc = qYawTotal.clone().multiply(w[bvhNameOf(ourKey)].q);
      const srcLocal = p
        ? qYawTotal.clone().multiply(w[bvhNameOf(p)].q).invert().multiply(WkSrc)
        : WkSrc;
      const Bp = (p ? align.bindTrgW[p] : new THREE.Quaternion()).clone();
      const qLocal = Bp.invert().multiply(srcLocal).multiply(align.bindTrgW[ourKey]);
      const e = eulerContinuous(qLocal, prev ? prev[ourKey] : null);
      // 记录帧间跳变（欧拉 unwrap 后仍大 ⇒ 真实快速运动或奇异，不是表示问题）
      if (prev) {
        const d = Math.max(Math.abs(e.x - prev[ourKey][0]), Math.abs(e.y - prev[ourKey][1]), Math.abs(e.z - prev[ourKey][2]));
        jumpReport[ourKey] = Math.max(jumpReport[ourKey] || 0, d);
      }
      eul[ourKey] = e;
      nextPrev[ourKey] = [e.x, e.y, e.z];
    }
    prev = nextPrev;
    out.push({ eul, hipsY: w.Hips.p.y });
  }
  return { track: out, maxFrameJump: jumpReport };
}

/* ── 5. 重定向一帧 → 向量姿态（v1 引擎，保留作对照） ── */
export function retarget(bvh, align, frameIdx, meanHipsY) {
  const { w, qWorldO } = align.chainWorlds(frameIdx, align.DELTA);
  const eul = {};
  for (const ourKey of ORDER) {
    const qLocal = align.localFor(frameIdx, ourKey, { [frameIdx]: { qWorldO } });
    _e.setFromQuaternion(qLocal, 'XYZ');
    eul[ourKey] = { x: _e.x, y: _e.y, z: _e.z };
  }
  return { eul, hipsY: w.Hips.p.y };
}

/* ── 6. inspect 模式：粗看信号选帧段 ── */
export function inspect(bvhPath, step = 10) {
  const bvh = parseBVH(readFile(bvhPath));
  const rows = ['帧  hipsY   躯干前倾x  左腕z  右腕z  左踝y  右踝y  双腕x均'];
  for (let i = 0; i < bvh.frames.length; i += step) {
    const w = bvhFK(bvh, i);
    const pitch = (() => {
      // 躯干前倾：LowerBack→Neck 骨向世界方向与竖直夹角
      const lb = w.LowerBack.p, nk = w.Neck.p;
      const dir = nk.clone().sub(lb).normalize();
      return Math.acos(Math.min(1, Math.abs(dir.y))) / D2R;
    })();
    const wz = n => w[n].p.z;
    rows.push(`${i}  ${w.Hips.p.y.toFixed(1)}  ${pitch.toFixed(1)}°  ${wz('LeftHand').toFixed(1)}  ${wz('RightHand').toFixed(1)}  ${w.LeftFoot.p.y.toFixed(1)}  ${w.RightFoot.p.y.toFixed(1)}`);
  }
  return { frames: bvh.frames.length, frameTime: bvh.frameTime, rows: rows.join('\n') };
}

function readFile(p) {
  return readFileSync(p, 'utf8');
}

/* ── 6v2. 段甄别守卫：转换之前先判定「这一段到底是人在站着做动作吗」 ──
 * 由来：141_16 被标注 "Wave Hello"，实测整段左手前伸静止、右手在身后低位小幅移动，
 * 右手最高只到肩下 38% 腿长——靠单看腕高曲线选段会漏掉「另一只手在干什么」。
 * 本守卫给的是**可判定的形态指标**，不是语义猜测。 */
export function segmentGuard(bvh, f0, f1, step = 5) {
  const legLen = 1.80282 + 7.13576 + 6.84770;
  const rows = [];
  for (let i = f0; i <= f1; i += step) {
    const w = bvhFK(bvh, i);
    const feetX = Math.abs(w.LeftFoot.p.x - w.RightFoot.p.x) / legLen;
    const feetZ = Math.abs(w.LeftFoot.p.z - w.RightFoot.p.z) / legLen;
    const feetY = Math.abs(w.LeftFoot.p.y - w.RightFoot.p.y) / legLen;
    const spine = w.Neck.p.clone().sub(w.LowerBack.p).normalize();
    const tilt = Math.acos(Math.min(1, Math.abs(spine.y))) * 180 / Math.PI;
    const hipDirX = w.RightUpLeg.p.clone().sub(w.LeftUpLeg.p).normalize().x;
    // 骨盆朝向用髋宽向量（RightUpLeg − LeftUpLeg），不是左右臂横向差：
    // 手臂交叉摆动会让「臂差」符号乱翻，产生大量「转身」误报（13_27 实测 32 次假翻转）。

    // 手相对同侧肩的「举高量」（>0 = 手在肩以上）与「横向展开量」
    const rR = w.RightHand.p.clone().sub(w.RightShoulder.p).divideScalar(legLen);
    const rL = w.LeftHand.p.clone().sub(w.LeftShoulder.p).divideScalar(legLen);
    rows.push({ i, feetX, feetZ, feetY, tilt, hipDirX, rR, rL });
  }
  const latFlips = rows.filter((r, k) => k > 0 && Math.sign(r.hipDirX) !== Math.sign(rows[k - 1].hipDirX)).length;
  const handUpR = rows.filter(r => r.rR.y > 0.15).length;   // 右手高过肩 15% 腿长 的帧数
  const handUpL = rows.filter(r => r.rL.y > 0.15).length;
  const fails = [];
  if (latFlips > 0) fails.push(`朝向不稳定：骨盆朝向（髋宽向量）符号翻转 ${latFlips} 次（段内有转身）`);
  if (Math.max(...rows.map(r => r.feetX)) > 0.6) fails.push(`腿张过开：脚间横向最大 ${Math.max(...rows.map(r => r.feetX)).toFixed(2)} 腿长（>0.6 不是站姿）`);
  if (Math.max(...rows.map(r => r.feetY)) > 0.25) fails.push(`两脚高度差最大 ${Math.max(...rows.map(r => r.feetY)).toFixed(2)} 腿长（>0.25 有抬脚/跳跃）`);
  if (Math.max(...rows.map(r => r.tilt)) > 45) fails.push(`躯干最大前倾 ${Math.max(...rows.map(r => r.tilt)).toFixed(0)}°（>45 不是站立动作）`);
  if (handUpR > 0 && handUpL > 0) fails.push(`双手交替活跃：右手高于肩 ${handUpR} 帧 / 左手 ${handUpL} 帧（段内换手，应切分）`);
  return {
    samples: rows.length,
    maxFeetSpread: +Math.max(...rows.map(r => r.feetX)).toFixed(3),
    maxFeetHeightDiff: +Math.max(...rows.map(r => r.feetY)).toFixed(3),
    maxTiltDeg: +Math.max(...rows.map(r => r.tilt)).toFixed(1),
    lateralFlips: latFlips,
    handAboveShoulderFrames: { right: handUpR, left: handUpL },
    maxHandUp: { right: +Math.max(...rows.map(r => r.rR.y)).toFixed(2), left: +Math.max(...rows.map(r => r.rL.y)).toFixed(2) },
    fails,
  };
}

/* ── 7. convert 模式 ── */
export function convert(cfg) {
  const bvh = parseBVH(readFile(cfg.bvh));
  const { f0 = 0, f1 = bvh.frames.length - 1, samples = 24, duration = 2, yaw = 'auto',
    padRest = true, restBlend = 0.06, mirror = false, engine = 'v2', guard = false,
    upperBodyOnly = false, activeArm = null } = cfg;
  const align = engine === 'v1' ? buildAlignment(bvh, { yaw }) : buildAlignmentV2(bvh, { yaw, f0 });
  const N = Math.max(2, samples);
  const frames = [];
  const fis = [];
  for (let i = 0; i < N; i++) fis.push(Math.round(f0 + (f1 - f0) * (i / (N - 1))));
  const meanHipsY = fis.reduce((a, fi) => a + bvhFK(bvh, fi).Hips.p.y, 0) / N;
  // v2：一次跑完整段（欧拉 unwrap 需要跨帧状态）；v1：逐帧独立（保留作对照）
  const v2 = engine !== 'v1' ? retargetV2Track(bvh, align, fis) : null;
  for (let i = 0; i < N; i++) {
    const fi = fis[i];
    let eul, hipsY;
    if (v2) { eul = v2.track[i].eul; hipsY = v2.track[i].hipsY; }
    else { const r = retarget(bvh, align, fi, meanHipsY); eul = r.eul; hipsY = r.hipsY; }
    const j = {};
    for (const k of ORDER) j[k] = [+eul[k].x.toFixed(4), +eul[k].y.toFixed(4), +eul[k].z.toFixed(4)];
    // root 仅保留 hips 垂直起伏（相对段均值 × 比例尺）；x/z 清零（固定动作原地）
    const rootY = +(((hipsY - meanHipsY) * align.S)).toFixed(4);
    frames.push({ t: +(i / (N - 1)).toFixed(4), j, root: [0, rootY, 0] });
  }
  // upperBodyOnly：只取上半身。腿锁站姿、root 不动。
  // 由来：CMU 里的挥手素材全是「交警站路口」的宽站位（两脚横向 1.15 腿长），
  // 硬搬会做出大劈叉。挥手是一次性社交动作，腿本就该站着（原手写 waving
  // 也在签名审计的 LEG_STATIC 腿静默名单里），锁腿是合理工程口径，不是掩盖数据。
  if (upperBodyOnly) {
    for (const f of frames) {
      for (const k of ['leftLeg', 'leftShin', 'leftAnkle', 'rightLeg', 'rightShin', 'rightAnkle']) f.j[k] = [0, 0, 0];
      f.root = [0, 0, 0];
    }
  }
  // activeArm：只保留一侧手臂链，另一侧锁回站姿（局部旋转全零 = rest）。
  // 由来（2026-11-09）：CMU 里形态最好的挥手素材都是「交警指挥交通」，双臂都在动
  // —— 右手高举挥动，左手在身前低位横摆且越过身体中线（14_26 实测左手横向幅度
  // 1.37 腿长、x 从 +0.83 到 −0.54 腿长）。这种素材直转出来就是「双臂交叉」，
  // 而挥手是一次性社交动作，另一侧手臂本就该垂着。锁掉比硬搬合理。
  if (cfg.activeArm === 'left' || cfg.activeArm === 'right') {
    const drop = cfg.activeArm === 'left' ? 'right' : 'left';
    for (const f of frames) {
      for (const seg of ['Shoulder', 'Arm', 'Forearm', 'Wrist']) f.j[drop + seg] = [0, 0, 0];
    }
  }
  // mirror：左右镜像（挥手 141_16 用左手，我们契约是右手）。
  // 标准镜像：左右关节互换 + 局部欧拉 y/z 取反（x 保持），矢状面反射。
  if (mirror) {
    const LR = ['Shoulder', 'Arm', 'Forearm', 'Wrist', 'Leg', 'Shin', 'Ankle'];
    const negYZ = (e) => [e[0], -e[1], -e[2]];
    for (const f of frames) {
      const src = f.j;
      const out = {};
      for (const k of ORDER) {
        if (k.startsWith('left') && LR.some(s => k.endsWith(s))) out[k] = negYZ(src['right' + k.slice(4)]);
        else if (k.startsWith('right') && LR.some(s => k.endsWith(s))) out[k] = negYZ(src['left' + k.slice(5)]);
        else out[k] = src[k];
      }
      f.j = out;
    }
  }
  // padRest 前的真实进入/退出姿态（report 用；padRest 会把首尾换成全零帧）
  const rawFirst = frames[0], rawLast = frames[frames.length - 1];
  // padRest：一次性动作首尾贴静止（全零姿态）。
  // 动捕主体帧重映射到 t∈[restBlend, 1-restBlend]，首尾各补全零帧，
  // 进出场由线性插值自然完成（pose in/out 混合，防 _resetPose 收尾跳变）。
  if (padRest) {
    const zeroFrame = (t) => {
      const j = {};
      for (const k of ORDER) j[k] = [0, 0, 0];
      return { t, j, root: [0, 0, 0] };
    };
    const inner = frames.map(f => ({ ...f, t: +(restBlend + f.t * (1 - 2 * restBlend)).toFixed(4) }));
    frames.length = 0;
    frames.push(zeroFrame(0), ...inner, zeroFrame(1));
  }
  // 首尾贴零：一次性动作以静止开始/结束（否则 _resetPose 收尾会跳变）
  // 检查首末帧是否接近静止（全部 |euler|<0.1rad），不接近则报告，由调用者决定帧段
  const restness = (fr) => ORDER.reduce((a, k) => Math.max(a, Math.abs(fr.j[k][0]), Math.abs(fr.j[k][1]), Math.abs(fr.j[k][2])), 0);
  const report = {
    id: cfg.id, framesTotal: bvh.frames.length, frameTime: bvh.frameTime, engine,
    yaw: align.yawDeg,
    // v2 的 yaw 是几何判定，附两侧判据原值便于复核；v1 附扭转搜索结果
    yawBasis: align.srcLateral !== undefined
      ? { srcLeftArmMinusRightArm: +align.srcLateral.toFixed(2), ourLeftArmMinusRightArm: +align.ourLateral.toFixed(2) }
      : undefined,
    twist: align.twistReport,
    // 动捕首帧（padRest 前的真实进入姿态）：离零越远，进场过渡越快，>1.0 rad 需加大 restBlend
    entryMaxEuler: +restness(rawFirst).toFixed(3),
    exitMaxEuler: +restness(rawLast).toFixed(3),
    rootYRange: [Math.min(...frames.map(f => f.root[1])), Math.max(...frames.map(f => f.root[1]))],
    frameCount: frames.length,
    // v2：帧间欧拉最大跳变（已 unwrap）。>0.5 rad/帧 需回看素材是否本身快速或奇异
    maxFrameJump: v2 ? Object.fromEntries(Object.entries(v2.maxFrameJump).map(([k, v]) => [k, +v.toFixed(3)])) : undefined,
    guard: guard ? segmentGuard(bvh, f0, f1) : undefined,
  };
  return { frames, report };
}

/* ── 6v3. 段扫描：从混合串里自动找「单手活跃 + 站定 + 无转身」的连续区间 ──
 * 由来：单看腕高曲线会选到「另一只手在身前伸着」的段（141_16 就是这么错的）。
 * 这里用四个可判定指标合围，输出候选段供 convert 的 f0/f1 使用。 */
export function scanSegments(bvh, opts = {}) {
  const legLen = 1.80282 + 7.13576 + 6.84770;
  const win = opts.win || 60, step = opts.step || 15;
  const N = bvh.frames.length;
  const per = [];
  for (let i = 0; i < N; i++) {
    const w = bvhFK(bvh, i);
    // 骨盆朝向：髋宽向量（RightUpLeg − LeftUpLeg）。比「左右臂横向差」稳定得多——
    // 手臂交叉摆动会让后者符号乱翻，产生「转身」误报。

    per.push({
      i,
      rUp: (w.RightHand.p.y - w.RightShoulder.p.y) / legLen,
      lUp: (w.LeftHand.p.y - w.LeftShoulder.p.y) / legLen,
      feetX: Math.abs(w.LeftFoot.p.x - w.RightFoot.p.x) / legLen,
      feetY: Math.abs(w.LeftFoot.p.y - w.RightFoot.p.y) / legLen,
      hipDirX: w.RightUpLeg.p.clone().sub(w.LeftUpLeg.p).normalize().x,
      hipY: w.Hips.p.y,
    });
  }
  const out = [];
  for (let s = 0; s + win <= N; s += step) {
    const seg = per.slice(s, s + win);
    const hipFlips = seg.filter((p, k) => k > 0 && Math.sign(p.hipDirX) !== Math.sign(seg[k - 1].hipDirX)).length;
    const rActive = seg.filter(p => p.rUp > 0.15).length;
    const lActive = seg.filter(p => p.lUp > 0.15).length;
    const maxFeetX = Math.max(...seg.map(p => p.feetX));
    const maxFeetY = Math.max(...seg.map(p => p.feetY));
    const hipYRange = Math.max(...seg.map(p => p.hipY)) - Math.min(...seg.map(p => p.hipY));
    // 判定：单手活跃（另一手低于肩）、腿站定、无转身
    const singleHand = (rActive > win * 0.35 && lActive < win * 0.1) ? 'R'
      : (lActive > win * 0.35 && rActive < win * 0.1) ? 'L' : null;
    const ok = singleHand && hipFlips === 0 && maxFeetX < 0.45 && maxFeetY < 0.15 && hipYRange / legLen < 0.08;
    out.push({
      f0: s, f1: s + win - 1, activeHand: singleHand,
      rActive, lActive,
      maxFeetX: +maxFeetX.toFixed(2), maxFeetY: +maxFeetY.toFixed(2),
      hipFlips, hipYRange: +(hipYRange / legLen).toFixed(3), ok,
    });
  }
  return out;
}

/* ── 8. 生成动作数据模块（js/actions/data/<id>.data.js） ── */
export function emitDataModule(cfg, converted) {
  const engine = cfg.engine || 'v2';
  const chain = engine === 'v1'
    ? '解析→FK→Δ对齐→扭转寻优→向量局部欧拉'
    : '解析→FK→aux pose 递推→bind-delta 重定向→欧拉连续化';
  const head = `/**
 * ${cfg.id} — 数据动作（BVH 动捕转换，勿手工调角度）
 * 来源：${cfg.source || cfg.bvh}
 * 转换：工具/动捕转换/bvh2action.mjs（${chain}，引擎 ${engine}）
 * 口径：18 关节向量 [x,y,z]（弧度）+ root 垂直起伏；帧间线性插值。
 * 红线：改数值必须回到 BVH 源重转，不手工微调单帧（破坏动捕一致性）。
 */
export const DATA = ${JSON.stringify({ duration: cfg.duration, frames: converted.frames }, null, 0)};
`;
  return head;
}

/* ── CLI ── */
const argv = process.argv.slice(2);
const cmd = argv[0];
if (cmd === 'inspect') {
  const file = argv[1];
  const stepIdx = argv.indexOf('--step');
  const step = stepIdx >= 0 ? +argv[stepIdx + 1] : 10;
  const r = inspect(file, step);
  console.log(`帧数=${r.frames}  帧时=${r.frameTime}s`);
  console.log(r.rows);
} else if (cmd === 'guard') {
  // 段甄别：转换前先判「这段是不是人站着做动作」
  const file = argv[1];
  const gi = (n, d) => { const k = argv.indexOf(n); return k >= 0 ? +argv[k + 1] : d; };
  const bvh = parseBVH(readFile(file));
  const f0 = gi('--f0', 0), f1 = gi('--f1', bvh.frames.length - 1);
  const g = segmentGuard(bvh, f0, f1);
  console.log(JSON.stringify(g, null, 1));
  console.log(g.fails.length ? '\n判定：' + g.fails.length + ' 项不合格\n  ' + g.fails.join('\n  ') : '\n判定：形态合格 ✓');
} else if (cmd === 'scan') {
  // 段扫描：从混合串里找可用的单手动作段
  const file = argv[1];
  const gi = (n, d) => { const k = argv.indexOf(n); return k >= 0 ? +argv[k + 1] : d; };
  const bvh = parseBVH(readFile(file));
  const win = gi('--win', 60), step = gi('--step', 15);
  const rows = scanSegments(bvh, { win, step });
  const ok = rows.filter(r => r.ok);
  console.log(`帧数 ${bvh.frames.length} 窗口 ${win} 步进 ${step} 合格窗口 ${ok.length}/${rows.length}`);
  if (!ok.length) {
    console.log('无合格段。最近似的 8 个窗口（按附加扣分排序）：');
    const scored = rows.map(r => ({ ...r, s: (r.activeHand ? 0 : 3) + r.hipFlips * 2 + Math.max(0, r.maxFeetX - 0.45) * 10 + r.maxFeetY * 5 }))
      .sort((a, b) => a.s - b.s).slice(0, 8);
    for (const r of scored) console.log(`  ${String(r.f0).padStart(4)}~${String(r.f1).padStart(4)} 手=${r.activeHand || '双手/无'} R${r.rActive}/L${r.lActive} 脚横${r.maxFeetX} 脚高差${r.maxFeetY} 转身${r.hipFlips} 髋起伏${r.hipYRange}`);
  } else {
    // 合并连续合格窗口
    const merged = [];
    for (const r of ok) {
      const last = merged[merged.length - 1];
      if (last && r.f0 <= last.f1 + step && last.activeHand === r.activeHand) last.f1 = Math.max(last.f1, r.f1);
      else merged.push({ f0: r.f0, f1: r.f1, activeHand: r.activeHand });
    }
    for (const m of merged) console.log(`  ✓ 段 ${m.f0}~${m.f1}（${m.f1 - m.f0 + 1} 帧）活跃手=${m.activeHand}`);
  }
} else if (cmd === 'convert') {
  const ci = argv.indexOf('--cfg');
  if (ci < 0) { console.error('需要 --cfg 配置.json'); process.exit(1); }
  const cfg = JSON.parse(readFileSync(argv[ci + 1], 'utf8'));
  const { frames, report } = convert(cfg);
  console.log(JSON.stringify(report, null, 1));
  if (cfg.out) {
    writeFileSync(cfg.out, emitDataModule(cfg, { frames }), 'utf8');
    console.log(`已写 ${cfg.out}（${statSync(cfg.out).size} 字节）`);
  }
} else {
  console.log('用法：inspect <bvh> [--step N] | guard <bvh> [--f0 F] [--f1 F] | convert --cfg <配置.json>');
  console.log('  convert 配置项：bvh, f0, f1, samples, duration, yaw(auto|0|180), padRest, restBlend,');
  console.log('                  mirror, engine(v2|v1，默认 v2), guard(true 输出段甄别), out, source');
}
