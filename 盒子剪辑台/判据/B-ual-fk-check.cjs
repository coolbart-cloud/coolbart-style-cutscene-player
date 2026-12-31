/**
 * Node 侧 FK 对账：UAL1 GLB 骨骼层级、绑定矩阵、rest 对齐数学复算。
 * 不依赖浏览器/three 渲染 —— 手工实现矩阵级联，逐骨输出。
 */
const fs = require('fs');
const path = require('path');

// —— 极简 Mat4/Quat ——
const qMul = (a, b) => [
  a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1],
  a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0],
  a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3],
  a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2],
];
const qConj = (a) => [-a[0], -a[1], -a[2], a[3]];
const qRot = (q, v) => {
  const t = qMul(qMul(q, [v[0], v[1], v[2], 1]), qConj(q));
  return [t[0], t[1], t[2]];
};
function compose(pos, q, s = [1, 1, 1]) {
  // 返回 4x4 列主元数组（同 three Matrix4.elements）
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
    (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
    (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
    pos[0], pos[1], pos[2], 1,
  ];
}
const mul = (a, b) => {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[0 * 4 + r] * b[c * 4 + 0] + a[1 * 4 + r] * b[c * 4 + 1] + a[2 * 4 + r] * b[c * 4 + 2] + a[3 * 4 + r] * b[c * 4 + 3];
  }
  return o;
};
const posOf = (m) => [m[12], m[13], m[14]];
// 四元数 setFromUnitVectors（three 实现复刻）
function setFromUnitVectors(vFrom, vTo) {
  let r = 1e-6 + 1e-15;
  const eps = 0.000001;
  let [x, y, z] = vFrom;
  let w = 1;
  const len = Math.hypot(...vFrom);
  vFrom = vFrom.map(a => a / len);
  let dot = vFrom[0] * vTo[0] + vFrom[1] * vTo[1] + vFrom[2] * vTo[2];
  if (dot < 0) {
    dot = -dot;
    [x, y, z] = vFrom.map(a => -a);
  }
  if (dot < 0.9995) {
    const s = Math.sqrt(1 - dot * dot);
    const ang = Math.atan2(s, dot);
    const axis = [vFrom[1] * vTo[2] - vFrom[2] * vTo[1], vFrom[2] * vTo[0] - vFrom[0] * vTo[2], vFrom[0] * vTo[1] - vFrom[1] * vTo[0]];
    return [axis[0] * Math.sin(ang), axis[1] * Math.sin(ang), axis[2] * Math.sin(ang), Math.cos(ang)];
  }
  // 接近同向/反向的退化分支（three 的实现）
  return [0, 0, 0, 1];
}

// —— 读 GLB ——
const p = path.resolve(__dirname, '../models/UAL1_Standard.glb');
const b = fs.readFileSync(p);
const chunkLen = b.readUInt32LE(12);
const j = JSON.parse(b.slice(20, 20 + chunkLen).toString());
const nodes = j.nodes;
const skin = j.skins[0];
const joints = skin.joints; // 骨序
// IB 矩阵在 BIN chunk
const binOff = 20 + chunkLen + 8;
const accessor = j.accessors[skin.inverseBindMatrices];
const bv = j.bufferViews[accessor.bufferView];
const ibBase = binOff + (bv.byteOffset || 0) + (accessor.byteOffset || 0);
const IBs = [];
for (let i = 0; i < joints.length; i++) {
  const m = [];
  for (let k = 0; k < 16; k++) m.push(b.readFloatLE(ibBase + (i * 16 + k) * 4));
  IBs.push(m);
}

// 骨名
const nameOf = (i) => nodes[i].name || ('#' + i);
const nodeIdxByName = {};
joints.forEach((ni) => { nodeIdxByName[nameOf(ni)] = ni; });

// 世界变换（node 默认姿态，沿场景图）—— bones 在 scenes[0].nodes[0]=Armature 之下
const worldOf = new Map();
function localMatrixOf(ni) {
  const n = nodes[ni];
  if (n.matrix) return n.matrix.slice();
  const t = n.translation || [0, 0, 0];
  const r = n.rotation || [0, 0, 0, 1];
  const s = n.scale || [1, 1, 1];
  return compose(t, r, s);
}
function computeWorld(ni, parentM) {
  const m = mul(parentM, localMatrixOf(ni));
  worldOf.set(ni, m);
  (nodes[ni].children || []).forEach(c => computeWorld(c, m));
}
computeWorld(j.scenes[0].nodes[0], [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);

const W = (name) => worldOf.get(nodeIdxByName[name]);
const fmt = (v) => v.map(x => x.toFixed(2)).join(',');
console.log('== 原始（GLB node 默认姿态）==');
for (const n of ['pelvis', 'spine_03', 'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l', 'clavicle_r', 'upperarm_r', 'thigh_l', 'foot_l']) {
  console.log(' ', n.padEnd(12), 'world pos =', fmt(posOf(W(n))));
}

// —— 复刻 rest 对齐数学（与 bind-pipeline 步骤 2 逐字同构）——
const armDirOf = (ubName, fbName) => {
  const a = posOf(W(ubName)), e = posOf(W(fbName));
  const d = [e[0] - a[0], e[1] - a[1], e[2] - a[2]];
  const len = Math.hypot(...d);
  return d.map(x => x / len);
};
const down = [0, -1, 0];
// worldQ：从 world matrix 提取（rotation 部分去 scale）
function quatOfWorld(m) {
  // 列主元
  const m0 = m[0], m1 = m[1], m2 = m[2];
  const m4 = m[4], m5 = m[5], m6 = m[6];
  const m8 = m[8], m9 = m[9], m10 = m[10];
  const tr = m0 + m5 + m10;
  let q;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    q = [(m6 - m9) * s, (m8 - m2) * s, (m1 - m4) * s, 0.25 / s];
  } else if (m0 > m5 && m0 > m10) {
    const s = 2 * Math.sqrt(1 + m0 - m5 - m10);
    q = [0.25 * s, (m4 + m1) / s, (m8 + m2) / s, (m9 - m6) / s];
  } else if (m5 > m10) {
    const s = 2 * Math.sqrt(1 + m5 - m0 - m10);
    q = [(m4 + m1) / s, 0.25 * s, (m9 + m6) / s, (m8 - m2) / s];
  } else {
    const s = 2 * Math.sqrt(1 + m10 - m0 - m5);
    q = [(m8 + m2) / s, (m9 + m6) / s, 0.25 * s, (m4 - m1) / s];
  }
  return q;
}
// world matrix 去掉缩放（仅旋转）
function rotOfWorld(m) {
  const c = [...m];
  for (let col = 0; col < 3; col++) {
    const len = Math.hypot(m[col * 4], m[col * 4 + 1], m[col * 4 + 2]);
    c[col * 4] /= len; c[col * 4 + 1] /= len; c[col * 4 + 2] /= len;
  }
  return c;
}
const quatOfRot = (m) => quatOfWorld([...m]);

console.log('\n== rest 对齐复算 ==');
for (const [ub, fb] of [['upperarm_l', 'lowerarm_l'], ['upperarm_r', 'lowerarm_r']]) {
  const dir = armDirOf(ub, fb);
  const alignQ = setFromUnitVectors(dir, down);
  const curQ = quatOfRot(rotOfWorld(W(ub)));
  // 直接找谁的 children 包含它
  let parentName = null;
  for (const n of nodes) (n.children || []).forEach(c => { if (c === nodeIdxByName[ub]) parentName = n.name; });
  const parentW = rotOfWorld(W(parentName));
  const parentQ2 = quatOfRot(parentW);
  const newW = qMul(alignQ, curQ);
  const localNew = qMul(qConj(parentQ2), newW);
  // 应用后手臂末端世界位置验证：hand_l 应垂到骨盆附近
  console.log(` ${ub}: armDir=(${dir.map(x=>x.toFixed(2))}) parent=${parentName} alignQ w=${alignQ[3].toFixed(3)} newLocalQ=(${localNew.map(x=>x.toFixed(3)).slice(0,3)},${localNew[3].toFixed(3)})`);
}

// —— 绑定矩阵 vs node rest 对账：boneW × IB 是否 ≈ I ——
console.log('\n== bind 一致性（boneW × IB ≈ I?）==');
let worst = 0, worstName = '';
joints.forEach((ni, i) => {
  const n = nodes[ni];
  const bw = worldOf.get(ni);
  const ib = IBs[i];
  // K = bw × ib
  const K = mul(bw, ib);
  // 与 I 的差（位置分量）
  const d = Math.hypot(K[12], K[13], K[14]);
  if (d > worst) { worst = d; worstName = nameOf(ni); }
});
console.log(` 最大 |K 位移| = ${worst.toFixed(4)} @ ${worstName}`);
if (worst > 0.01) {
  console.log(' ⇒ 绑定矩阵与 node 默认姿态不一致！GPU 在 rest 时就会变形。');
  // 打印最差骨骼的 bind world（IB⁻¹）与 node world
  const i = joints.findIndex(ni => nameOf(ni) === worstName);
  const ib = IBs[i];
  // inv(ib)（正交+统一缩放近似）：transpose 旋转 + 负位移
  // 直接用数值求逆（4x4 高斯）
  function inv(m) {
    const a = m.map(row => row.slice()); // 行主元化处理：转成行主序
    const r = [[a[0],a[4],a[8],a[12]],[a[1],a[5],a[9],a[13]],[a[2],a[6],a[10],a[14]],[a[3],a[7],a[11],a[15]]];
    const I = [[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]];
    for (let c = 0; c < 4; c++) {
      let piv = c;
      for (let rr = c + 1; rr < 4; rr++) if (Math.abs(r[rr][c]) > Math.abs(r[piv][c])) piv = rr;
      [r[c], r[piv]] = [r[piv], r[c]];
      [I[c], I[piv]] = [I[piv], I[c]];
      const d = r[c][c];
      for (let k = 0; k < 4; k++) { r[c][k] /= d; I[c][k] /= d; }
      for (let rr = 0; rr < 4; rr++) if (rr !== c) {
        const f = r[rr][c];
        for (let k = 0; k < 4; k++) { r[rr][k] -= f * r[c][k]; I[rr][k] -= f * I[c][k]; }
      }
    }
    // 转回列主元
    return [I[0][0],I[1][0],I[2][0],I[3][0], I[0][1],I[1][1],I[2][1],I[3][1], I[0][2],I[1][2],I[2][2],I[3][2], I[0][3],I[1][3],I[2][3],I[3][3]];
  }
  const bindW = inv(ib);
  const nodeW = worldOf.get(nodeIdxByName[worstName]);
  console.log(`  ${worstName}: bindW pos=(${posOf(bindW).map(x=>x.toFixed(2))}) nodeW pos=(${posOf(nodeW).map(x=>x.toFixed(2))})`);
}
