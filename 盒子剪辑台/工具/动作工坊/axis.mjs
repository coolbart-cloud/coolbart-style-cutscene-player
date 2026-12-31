/**
 * axis.mjs — 关节轴语义表（唯一真源的运行时版本）
 *
 * 背景（第99轮实测）：18 个关节在静止位的局部轴语义**完全一致**，且左右两侧
 * 没有任何镜像 —— `js/characters.js` 的 `_buildArm` / `_buildLeg` 只把 dir 用在
 * X 方向位移上，不加镜像旋转。于是：
 *
 *   +x  ⇒ 肢体末端向【后】（-Z）        所以「向前抬」= 负 x
 *   +z  ⇒ 肢体末端向【右】（+X）        所以「向两侧张开」= 左负右正
 *   +y  ⇒ 绕自身长轴扭转，末端几乎不动
 *
 * 这不是「某个人写错了」，而是「没有任何地方写过这条约定」。本模块把约定
 * 变成可执行的表：谁想知道「抬手该写多少」，问它，不要重新推。
 *
 * 重要边界：本表是**静止位**语义。父关节一转，子关节的局部轴也跟着转，
 * 复合姿态里「该用哪根轴」会变。所以验收一律用世界坐标（见 signature.mjs），
 * 不要用本表去反推复合姿态的角度。
 */
import * as THREE from 'three';
import { createRig, resetPose, measure, restPose, JOINTS } from './rig.mjs?v=202612292140';

const AXES = ['x', 'y', 'z'];
const STEP = 0.4;

/** 世界方向 → 中文（只取最大分量，次大分量过半才算「斜」） */
export function dirWord(d) {
  const pairs = [
    ['上', d.y], ['下', -d.y], ['前', d.z], ['后', -d.z], ['左', -d.x], ['右', d.x],
  ].sort((a, b) => b[1] - a[1]);
  const top = pairs[0], next = pairs[1];
  return next[1] > 0.25 * top[1] ? `${top[0]}${next[0]}` : top[0];
}

function buildTable() {
  const { ch } = createRig();

  // 每个关节挂一根探针在自身下方 0.5（肢体都朝 -Y 伸展）。
  // 不能量关节自身原点 —— 它是旋转中心，转多少都不动，量出来恒为零。
  const tip = new Map();
  for (const [name, pivot] of JOINTS) {
    const j = ch[pivot];
    if (!j) continue;
    const m = new THREE.Object3D();
    m.position.set(0, -0.5, 0);
    j.add(m);
    tip.set(name, m);
  }

  const pos = (obj) => { ch.group.updateMatrixWorld(true); return obj.getWorldPosition(new THREE.Vector3()); };
  resetPose(ch);
  const restTip = new Map();
  for (const [name, m] of tip) restTip.set(name, pos(m));

  const table = {};
  for (const [name, pivot] of JOINTS) {
    const joint = ch[pivot];
    if (!joint) continue;
    table[name] = {};
    for (const ax of AXES) {
      resetPose(ch);
      joint.rotation[ax] = STEP;
      const d = pos(tip.get(name)).sub(restTip.get(name));
      table[name][ax] = {
        // 探针落在旋转轴上时位移为零（绕 Y 扭转），不猜方向
        dir: d.length() < 0.01 ? '扭转' : dirWord(d),
        delta: [+d.x.toFixed(3), +d.y.toFixed(3), +d.z.toFixed(3)],
        mag: +d.length().toFixed(3),
      };
    }
  }
  resetPose(ch);
  for (const [, m] of tip) m.parent && m.parent.remove(m);
  return table;
}

export const AXIS_TABLE = buildTable();

/**
 * 结论化的规则表。动作文件里要「往前抬」就查这里，不要凭感觉写正负。
 * value 为符号方向：+1 表示该轴顺时针（数值为正），-1 表示要负值。
 */
export const RULE = {
  forward: { axis: 'x', sign: -1, note: '肢体向前摆（抬臂/抬腿向前/前踢）' },
  backward: { axis: 'x', sign: +1, note: '肢体向后摆（后撤步/挥臂向后）' },
  spreadOut: { axis: 'z', sign: { left: -1, right: +1 }, note: '向身体两侧张开（T字/举手/马步）' },
  spreadIn: { axis: 'z', sign: { left: +1, right: -1 }, note: '向身体中线收拢' },
  twist: { axis: 'y', sign: null, note: '绕自身长轴扭转，末端不动，只改朝向' },
};

/** 把「语义意图」翻译成一组具体关节角度，供改造工具与人工参考 */
export function synthJoint(name, intent, amount) {
  const side = /^left/.test(name) ? 'left' : /^right/.test(name) ? 'right' : 'center';
  if (intent === 'forward') return { [name]: { [RULE.forward.axis]: RULE.forward.sign * amount } };
  if (intent === 'backward') return { [name]: { [RULE.backward.axis]: RULE.backward.sign * amount } };
  if (intent === 'spreadOut') {
    const s = side === 'left' ? -1 : 1;
    return { [name]: { [RULE.spreadOut.axis]: s * amount } };
  }
  if (intent === 'spreadIn') {
    const s = side === 'left' ? 1 : -1;
    return { [name]: { [RULE.spreadIn.axis]: s * amount } };
  }
  if (intent === 'twist') return { [name]: { [RULE.twist.axis]: amount } };
  return { [name]: {} };
}

/** 一致性自检：表里的语义是否真的十八关节同构（有镜像就会在这里暴露） */
export function checkHomogeneous() {
  const rows = [];
  for (const [name, axes] of Object.entries(AXIS_TABLE)) {
    rows.push({ name, x: axes.x.dir, z: axes.z.dir, y: axes.y.dir, xm: axes.x.mag });
  }
  const distinctX = [...new Set(rows.map((r) => r.x))];
  const distinctZ = [...new Set(rows.map((r) => r.z))];
  return { rows, distinctX, distinctZ, homogeneous: distinctX.length === 1 && distinctZ.length === 1 };
}

if (process.argv[1] && process.argv[1].endsWith('axis.mjs')) {
  const { rows, distinctX, distinctZ, homogeneous } = checkHomogeneous();
  console.log('关节'.padEnd(15) + '+x'.padEnd(8) + '+z'.padEnd(8) + '+y');
  for (const r of rows) console.log(r.name.padEnd(15) + r.x.padEnd(8) + r.z.padEnd(8) + r.y);
  console.log(`\n+x 语义集合: ${distinctX.join(' / ')}`);
  console.log(`+z 语义集合: ${distinctZ.join(' / ')}`);
  console.log(homogeneous ? '⇒ 十八关节同构，左右无镜像。' : '⇒ 存在镜像差异，需逐关节查表。');
}
