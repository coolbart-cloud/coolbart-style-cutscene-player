/**
 * bind-pipeline.js — 通用 Mixamo → 我们 76 关节 绑定管线（7 步）
 *
 * 从 prototype.html 的 bindMixamoToVoxel() 抽离为可 import 的模块函数。
 * 对所有标准 Mixamo 绑定（骨骼名 mixamorig 开头）完全一致，无需为单个模型写定制代码：
 *   1) SkeletonUtils.clone 克隆源模型
 *   2) rest 对齐：T-pose 手臂摆成自然下垂（臂链对来自 rig，缺省 Mixamo）
 *   3) 裁几何：按 skinWeight 主骨名正则剔头/手/脚顶点（InterleavedBufferAttribute 用 data.stride）
 *      —— 仅 armor 模式；body 模式（素体）跳过本步，整模型保留
 *   4) 朝对：按肩骨世界 X 自动判定偏航（原生背向 -Z 转 PI，已朝 +Z 取 0），不再统一硬编码 PI
 *   5) 自动缩放：按 髋↔肩 高度差缩放到体素人肩胯距，自动 yOffset
 *   6) 烘焙顶点到世界坐标
 *   7) 映射表（rig.map）把克隆骨骼重映射到 ourPivot，重建 Skeleton（boneInverses=ourPivot.matrixWorld⁻¹，
 *      bindMode=detached）
 */
import * as THREE from 'three';
import { clone as skelClone } from '../vendor/utils/SkeletonUtils.js';
import { BODY_MAP } from './mixamo-retarget-map.js?v=202612292140';

// 骨名统一清洗：剥 Mixamo 前缀 + 去点。
// 【2026-11-19】GLTFLoader 会用 PropertyBinding.sanitizeNodeName 清洗节点名（'DEF-spine.001'
// → 'DEF-spine001'、'mixamorig:Hips' → 'mixamorigHips'），映射表键与克隆骨名必须走同一清洗，
// 否则 DEF-* 表（键含点）与清洗后的骨名对不上 ⇒ mapped=3、权重全塌到 pivot 0。
// 对无前缀无点的名字（UE5 *_l、清洗后 DEF-*）恒等 ⇒ 既有路径零回归。
const stripPrefix = (n) => (n || '').replace(/^mixamorig:?/, '').replace(/\./g, '');

// 第37轮：模型朝向翻转（原生 -Z → 我方 +Z），与角色世界朝向复合时用。
const _YAW_FLIP_Q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

// 【第38轮】素体蒙皮包围盒（身高/脚底标定用）。
//   不能用 geometry.boundingBox × matrixWorld：Xbot（Mixamo 导出）的 Armature 节点带
//   scale=0.01、骨骼 local 为厘米制、几何 position 为米制 —— bbox×matrixWorld 测出
//   0.018（100× 偏差）⇒ scale=97.276 ⇒ O 链根骨 localPos=101，整具纵向拉爆。
//   改为采样 applyBoneTransform（与第 6 步烘焙同一组合，已实证对 UAL/Xbot 两口径均正确）。
const _tmpV = new THREE.Vector3();
function _boxOfSkinned(root) {
  const box = new THREE.Box3();
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!o.isSkinnedMesh || !o.geometry || !o.geometry.attributes.position) return;
    const pos = o.geometry.attributes.position;
    const step = Math.max(1, Math.floor(pos.count / 1500));
    for (let i = 0; i < pos.count; i += step) {
      _tmpV.set(pos.getX(i), pos.getY(i), pos.getZ(i));
      o.applyBoneTransform(i, _tmpV);
      _tmpV.applyMatrix4(o.matrixWorld);
      box.expandByPoint(_tmpV);
    }
  });
  return box;
}

/**
 * 默认 rig（Mixamo 口径）：第 2/4/5/7 步的骨名与侧别判定集中在此，
 * 换 UE5 素体时由调用方传入 ue5-retarget-map.js 的 UE5_BODY_RIG（同字段结构），
 * 管线主体零改动。默认值逐字保留原硬编码 —— Mixamo 路径零回归。
 */
const RIG_MIXAMO = {
  name: 'mixamo',
  map: BODY_MAP,
  armChains: [
    { upper: 'LeftArm',  forearm: 'LeftForeArm' },
    { upper: 'RightArm', forearm: 'RightForeArm' },
  ],
  yawBones: { left: 'LeftShoulder', right: 'RightShoulder' },
  hipsBone: 'Hips',
  shoulderBones: ['LeftArm', 'LeftShoulder'],
  isLeftSide: (n) => /^Left/i.test(n),
  isRightSide: (n) => /^Right/i.test(n),
};

/**
 * @param {object} opts
 * @param {THREE.Object3D} opts.source  已加载的 gltf.scene（标准 Mixamo 绑定）
 * @param {string} opts.label          模型标签（Soldier / Xbot…）
 * @param {import('./characters.js?v=202612292140').VoxelCharacter} opts.char  体素人偶（含 ourPivot）
 * @param {THREE.Scene} opts.scene     场景
 * @param {'armor'|'body'} [opts.mode] armor=裁头手脚顶点（盔甲口径，缺省）；
 *                                     body=整模型素体，**跳过第 3 步裁剪**，其余 6 步逐字复用。
 * @param {object} [opts.rig]          非 Mixamo 骨架（如 UE5）的绑定配置；缺省 RIG_MIXAMO。
 * @param {number} [opts.bodyHeight]   【第38轮】仅 mode='body'：素体目标身高（世界单位）。
 *                                     给定则走"解剖学标定"：按身高缩放+脚底贴地，不再对齐
 *                                     体素 span；同时 6+7 走 O 链（解剖学骨架）+ 每帧驱动器。
 * @param {object} [opts.ochainDriver] 【第40轮】仅 mode='armor'：目标角色的 O 链驱动器
 *                                     （char.__bodyRetarget）。给定则盔甲改绑 O 链骨（贴合
 *                                     解剖学素体）：缩放基准=O 链髋↔肩 span、臂向对齐 O 链
 *                                     臂段、boneInverses=O 链世界⁻¹（cap 时刻）。缺省走
 *                                     体素 pivot 旧路径（逐字节不动）。
 * @returns {Promise<{wrapper: THREE.Group, stats: object, driver: object|null}>}
 *                                     driver 仅 body 模式返回：{tick,dispose}，调用方负责
 *                                     挂到 char.__bodyRetarget 并在 updateAll 每帧 tick。
 */
export async function bindMixamoToVoxel({ source, label, char, scene, mode = 'armor', rig, bodyHeight, ochainDriver, bodyFitHeight }) {
  const R = rig || RIG_MIXAMO;
  console.log(`=== [绑定管线] 开始绑定 ${label}（mode=${mode}, rig=${R.name}） ===`);
  source.updateMatrixWorld(true);

  const srcBoneCount = (() => { let c = 0; source.traverse(o => { if (o.isBone) c++; }); return c; })();

  // 1) 克隆
  const skinClone = skelClone(source);
  skinClone.position.set(0, 0, 0);
  skinClone.rotation.set(0, 0, 0);
  skinClone.scale.setScalar(1);
  skinClone.visible = false;
  scene.add(skinClone);
  skinClone.updateMatrixWorld(true);

  const cloneBoneByName = {};
  skinClone.traverse(o => { if (o.isBone) cloneBoneByName[stripPrefix(o.name)] = o; });

  // 【第40轮】盔甲原生全高快照（裁剪前，clone 在原点 scale=1 ⇒ world=local；
  //   yaw 只绕 Y 不改 y）。5.9 的"身高等比+脚底贴地"标定用 —— 裁剪后头/脚顶点
  //   已剔，bbox 不再代表全高，必须在裁剪前捕获。
  const armorNativeBB = _boxOfSkinned(skinClone);

  // 【第40轮】O 链盔甲通道：pivot → O 链骨 反查表 + 盔甲克隆骨 → O 链骨（经 pivot 枢纽配对）。
  //   配对链：盔甲骨名 → R.map → 体素 pivot 属性 → char[prop] → ochainDriver.pairs → O 链骨。
  //   男体（DEF 名）/女体（Mixamo 名）自动适配：两张素体映射表与盔甲映射表交汇于同一组
  //   pivot 属性名，无需为每对（服装×素体）手写映射。
  const pivotToOb = new Map();
  if (ochainDriver && Array.isArray(ochainDriver.pairs)) {
    for (const p of ochainDriver.pairs) pivotToOb.set(p.ourP, p.ob);
  }
  const findObForClone = (cb) => {
    let b = cb;
    while (b) {
      const short = stripPrefix(b.name);
      for (const [k, v] of Object.entries(R.map)) {
        if (stripPrefix(k) === short && v) { const p = char[v]; return p ? (pivotToOb.get(p) || null) : null; }
      }
      b = b.parent;
    }
    return null;
  };

  // 2) rest 对齐：T-pose 手臂 → 下垂（臂链对来自 rig，Mixamo 缺省不变）
  //    【bindPose:'target'】跳过本步：不改源骨（2026-11-19 实证：对 UAL 写源骨四元数会触发
  //    three 内部 matrixWorld 状态异常——对齐后读数稳定、getWorldPosition 一读即爆）。
  //    改为第 5.5 步把"我们自己的骨架"临时摆成源 T-pose 臂向，捕获 boneInverses 后还原。
  //    【第40轮】ochainDriver 在场同样跳过：盔甲臂向改为 5.9 步对齐 O 链臂段当前方向
  //    （不是统一转到"下垂"——解剖学素体的 rest 臂向与体素不同）。
  if (R.bindPose !== 'target' && !ochainDriver) {
    const _sh = new THREE.Vector3(), _el = new THREE.Vector3();
    const _armDir = new THREE.Vector3(), _down = new THREE.Vector3(0, -1, 0);
    const _alignQ = new THREE.Quaternion(), _parentQ = new THREE.Quaternion(), _curQ = new THREE.Quaternion();
    R.armChains.forEach(chain => {
      const ub = cloneBoneByName[stripPrefix(chain.upper)];
      const fb = cloneBoneByName[stripPrefix(chain.forearm)];
      if (!ub || !fb) { console.warn(`[${label} rest对齐] 缺骨:`, chain.upper); return; }
      ub.getWorldPosition(_sh);
      fb.getWorldPosition(_el);
      _armDir.copy(_el).sub(_sh).normalize();
      _alignQ.setFromUnitVectors(_armDir, _down);
      ub.getWorldQuaternion(_curQ);
      ub.parent.getWorldQuaternion(_parentQ);
      const newW = _alignQ.clone().multiply(_curQ);
      ub.quaternion.copy(_parentQ.invert()).multiply(newW);
    });
    skinClone.updateMatrixWorld(true);
  }

  // 3) 裁剪几何：剔头/手/脚顶点（仅 armor 模式）。
  //    body 模式（素体）：整模型都要露出来，跳过裁剪 —— trimBefore/trimAfter 相等，
  //    stats 口径不变（B2 判据断言 body 模式 trimBefore === trimAfter）。
  let trimBefore = 0, trimAfter = 0;
  const trimmedSkinnedMeshes = [];
  {
    const SKIP_RE = /(head|jaw|hand|thumb|index|middle|ring|pinky|foot|toe)/i;
    const doTrim = (mode !== 'body');
    const readComp = (attr, i, j) => {
      if (attr.isInterleavedBufferAttribute) return attr.data.array[attr.offset + i * attr.data.stride + j];
      return attr.array[i * attr.itemSize + j];
    };
    skinClone.traverse(obj => {
      if (!obj.isSkinnedMesh) return;
      const geo = obj.geometry;
      const si = geo.getAttribute('skinIndex');
      const sw = geo.getAttribute('skinWeight');
      if (!si || !sw) return;
      const bones = obj.skeleton.bones;
      trimBefore += si.count;
      if (!doTrim) {
        // body 模式：整模型保留，逐 mesh 照常进烘焙队列
        trimAfter += si.count;
        trimmedSkinnedMeshes.push(obj);
        return;
      }
      const keep = new Uint8Array(si.count);
      let kept = 0;
      for (let i = 0; i < si.count; i++) {
        let mx = -1, mb = 0;
        for (let j = 0; j < 4; j++) {
          const w = readComp(sw, i, j);
          if (w > mx) { mx = w; mb = readComp(si, i, j); }
        }
        const bn = (mb < bones.length) ? stripPrefix(bones[mb].name) : '';
        if (!SKIP_RE.test(bn)) { keep[i] = 1; kept++; }
      }
      if (kept === si.count) { trimAfter += kept; trimmedSkinnedMeshes.push(obj); return; }
      const pos = geo.getAttribute('position');
      const nor = geo.getAttribute('normal');
      const uv = geo.getAttribute('uv');
      const nPos = [], nNor = [], nUv = [], nSI = [], nSW = [];
      const o2n = new Int32Array(si.count).fill(-1);
      let vi = 0;
      for (let i = 0; i < si.count; i++) {
        if (!keep[i]) continue;
        o2n[i] = vi++;
        nPos.push(pos.getX(i), pos.getY(i), pos.getZ(i));
        if (nor) nNor.push(nor.getX(i), nor.getY(i), nor.getZ(i));
        if (uv) nUv.push(uv.getX(i), uv.getY(i));
        for (let j = 0; j < 4; j++) {
          nSI.push(readComp(si, i, j));
          nSW.push(readComp(sw, i, j));
        }
      }
      const oIdx = geo.getIndex();
      const nIdx = [];
      if (oIdx) {
        for (let i = 0; i < oIdx.count; i += 3) {
          const a = oIdx.getX(i), b = oIdx.getX(i+1), c = oIdx.getX(i+2);
          if (keep[a] && keep[b] && keep[c]) nIdx.push(o2n[a], o2n[b], o2n[c]);
        }
      }
      const ng = new THREE.BufferGeometry();
      ng.setAttribute('position', new THREE.Float32BufferAttribute(nPos, 3));
      if (nor) ng.setAttribute('normal', new THREE.Float32BufferAttribute(nNor, 3));
      if (uv) ng.setAttribute('uv', new THREE.Float32BufferAttribute(nUv, 2));
      ng.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(nSI), 4));
      ng.setAttribute('skinWeight', new THREE.Float32BufferAttribute(nSW, 4));
      ng.setIndex(nIdx);
      obj.geometry = ng;
      trimAfter += kept;
      trimmedSkinnedMeshes.push(obj);
    });
    console.log(`[${label} 裁剪] ${trimBefore} → ${trimAfter} 顶点（剔除 ${trimBefore - trimAfter}）`);
  }

  // 4+5) 朝对 + 自动缩放对齐
  // 朝向按模型原生偏航自动判定（不再对所有模型硬编码 PI）：
  // 标准 Mixamo 导出里，模型 intrinsic 左肩若落在世界 -X，说明原生背向我们（-Z），
  // 需转 PI 翻到 +Z；若左肩已在 +X，则原生已朝我们，偏航取 0。
  // 旧版统一 PI 会把原生已朝 +Z 的模型镜像成“背面穿胸前 + 左右互换”。
  // 判据骨与缩放基准骨按 rig 取（UE5：clavicle_l / upperarm_l / pelvis）。
  //   查表必须过 stripPrefix：cloneBoneByName 的键是清洗后的骨名（DEF-shoulder.L
  //   → DEF-shoulderL），rig 配置里写的是原名——直接查会 MISS ⇒ 缺骨回退
  //   scale=0.9 + yaw=PI，把朝向正确的模型转反（2026-11-19 男体扇形爆炸根因）。
  const lsYawBone = cloneBoneByName[stripPrefix(R.yawBones.left)] || cloneBoneByName[stripPrefix(R.armChains[0].upper)];
  const rsYawBone = cloneBoneByName[stripPrefix(R.yawBones.right)] || cloneBoneByName[stripPrefix(R.armChains[1].upper)];
  let yawPI = true; // 缺肩骨时回退旧行为（转 PI）
  if (lsYawBone && rsYawBone) {
    const _lx = lsYawBone.getWorldPosition(new THREE.Vector3()).x;
    const _rx = rsYawBone.getWorldPosition(new THREE.Vector3()).x;
    yawPI = _lx < _rx;
  }
  {
    const hipsBone = cloneBoneByName[stripPrefix(R.hipsBone)];
    const shoulderBone = R.shoulderBones.map(n => cloneBoneByName[stripPrefix(n)]).find(Boolean);
    let autoScale = 0.9, autoY = 0.10;
    const charWP = char.group.getWorldPosition(new THREE.Vector3());
    const charWQ = char.group.getWorldQuaternion(new THREE.Quaternion());
    skinClone.quaternion.copy(charWQ);
    if (yawPI) skinClone.quaternion.multiply(_YAW_FLIP_Q);
    if (ochainDriver) {
      // 【第40轮】盔甲×O 链：缩放/落位基准换 O 链骨架（不是体素 span）。
      //   精确标定在 5.9 步与烘焙同帧做（O 链在动画中，测量/对齐/捕获必须同一瞬间）；
      //   此处只先放角色世界位姿（yaw 已复合），scale 暂 1。
      autoScale = 1; autoY = charWP.y;
    } else if (mode === 'body' && bodyHeight > 0) {
      // 【第38轮 解剖学标定】素体高度基准 bodyHeight（男 1.90 / 女 1.76；体素参照 1.91），
      // 脚底贴地（char.group.position.y 即地面），朝向仍按 yawPI + 角色世界朝向（第37轮）。
      //   旧 span 对齐把网格比例压到体素 pivot 布局上（实测：女体总高 2.52=体素 1.91 的 132%、
      //   脚底低于地面 0.58、上臂挂 0.12-0.28 而躯干边缘 0.23 ⇒ 肩关节被埋进躯干；
      //   男体躯干半宽 0.14 而臂挂 0.29-0.44 ⇒ 臂-躯干缝隙 0.15）。解耦后网格比例回归
      //   源模型解剖学，变形骨架走 O 链 + 每帧驱动器（见 6+7 body 分支）。
      skinClone.updateMatrixWorld(true);
      const bb0 = _boxOfSkinned(skinClone);
      const srcH = Math.max(0.001, bb0.max.y - bb0.min.y);
      autoScale = bodyHeight / srcH;
      skinClone.scale.setScalar(autoScale);
      skinClone.updateMatrixWorld(true);
      const bb1 = _boxOfSkinned(skinClone);
      autoY = charWP.y - bb1.min.y;
      console.log(`[${label} 解剖学标定] srcH=${srcH.toFixed(3)}→${bodyHeight}, scale=${autoScale.toFixed(3)}, 脚底→${charWP.y.toFixed(3)}`);
    } else if (hipsBone && shoulderBone) {
      const cloneHipsY = new THREE.Vector3(); hipsBone.getWorldPosition(cloneHipsY);
      const cloneShY = new THREE.Vector3(); shoulderBone.getWorldPosition(cloneShY);
      const ourHipsY = new THREE.Vector3(); char.waistPivot.getWorldPosition(ourHipsY);
      const ourShY = new THREE.Vector3(); char.leftShoulderPivot.getWorldPosition(ourShY);
      const cloneSpan = Math.max(0.001, cloneShY.y - cloneHipsY.y);
      const ourSpan = ourShY.y - ourHipsY.y;
      autoScale = ourSpan / cloneSpan;
      autoY = ourHipsY.y - cloneHipsY.y * autoScale;
    } else {
      console.warn(`[${label}] 缺 Hips/Shoulder 骨，回退 scale=0.9`);
    }
    skinClone.scale.setScalar(autoScale);
    // 【2026-11-19 第37轮】克隆体必须放进角色的世界系，不能固定在世界原点。
    //   第 6 步烘焙顶点用的是克隆体世界坐标，第 7 步 boneInverses 取自角色位置的 pivot；
    //   两套空间原点不一致时（角色不在原点），pivot 旋转会把原点空间的顶点绕远处 pivot
    //   画大弧——实测角色 x=-3 时 wave 最大蒙皮位移 6.85 世界单位，x=0 时仅 0.03。
    //   wrapper 站位同步只能补平移（x/z=gp），数学上补不了旋转中心错位，更补不了
    //   位移动作下的双份根运动（旧方案 M_j 含根位移 + wrapper 再补 gp ⇒ 2 倍速漂移，
    //   即女体"移动时割裂分散"的根因）。必须从根上对齐：克隆体世界位姿 = 角色世界位姿
    //   ∘ 管线自己的 yaw 翻转。autoScale/autoY 经 world 测量已内含角色缩放/高度，不必再乘。
    skinClone.position.set(charWP.x, autoY, charWP.z);
    console.log(`[${label} 自动对齐] scale=${autoScale.toFixed(3)}, yOffset=${autoY.toFixed(3)}, yaw=${yawPI ? 'PI' : '0'}+charYaw, char@(${charWP.x.toFixed(2)}, ${charWP.z.toFixed(2)})`);
    skinClone.updateMatrixWorld(true);
  }

  // 5.5) 【bindPose:'target'】把我方骨架临时摆成源 T-pose 臂向（不动源骨）。
  //   源骨保持 T-pose（手臂水平外展）⇒ 第 6 步烘焙把顶点烤在 T-pose 世界位。
  //   若捕获 boneInverses 时我方臂仍是下垂 rest，rest 渲染会手臂平举。
  //   解法：捕获前把我方臂 pivot 临时转到与源臂同向，捕获后立即还原——
  //   boneMatrix = M_rest × M_tpose⁻¹ 恰好把 T-pose 烘焙臂转回我方下垂 rest，
  //   且动画期 pivot 链一致（腕/指 pivot 是臂 pivot 后代，捕获矩阵随之自洽）。
  const ourPoseRestore = [];
  if (R.bindPose === 'target') {
    const _srcA = new THREE.Vector3(), _srcH = new THREE.Vector3();
    const _ourA = new THREE.Vector3(), _ourH = new THREE.Vector3();
    const _srcDir = new THREE.Vector3(), _ourDir = new THREE.Vector3();
    const _qCorr = new THREE.Quaternion(), _wq = new THREE.Quaternion(), _pw = new THREE.Quaternion();
    char.group.updateMatrixWorld(true);
    R.armChains.forEach(chain => {
      const su = cloneBoneByName[stripPrefix(chain.upper)];
      const sd = cloneBoneByName[stripPrefix(chain.forearm)];
      if (!su || !sd) { console.warn(`[${label} 5.5] 缺源骨:`, chain.upper); return; }
      const ourProp = R.map[chain.upper];
      const ourP = ourProp ? char[ourProp] : null;
      if (!ourP) { console.warn(`[${label} 5.5] 无映射 pivot:`, chain.upper); return; }
      const endProp = ourProp.replace('ArmPivot', 'WristPivot');
      const ourEnd = char[endProp] || char[ourProp.replace('ArmPivot', 'HandPivot')];
      if (!ourEnd) { console.warn(`[${label} 5.5] 缺我方末端 pivot:`, endProp); return; }
      su.getWorldPosition(_srcA); sd.getWorldPosition(_srcH);
      ourP.getWorldPosition(_ourA); ourEnd.getWorldPosition(_ourH);
      _srcDir.copy(_srcH).sub(_srcA);
      _ourDir.copy(_ourH).sub(_ourA);
      if (_srcDir.lengthSq() < 1e-6 || _ourDir.lengthSq() < 1e-6) return;
      _srcDir.normalize(); _ourDir.normalize();
      _qCorr.setFromUnitVectors(_ourDir, _srcDir);
      ourPoseRestore.push({ pivot: ourP, q: ourP.quaternion.clone() });
      ourP.getWorldQuaternion(_wq);
      ourP.parent.getWorldQuaternion(_pw);
      // 世界系旋转 → pivot 局部系：newLocalQ = parentWorldQ⁻¹ × (qCorr × pivotWorldQ)
      ourP.quaternion.copy(_pw.invert().multiply(_qCorr.clone().multiply(_wq)));
    });
    char.group.updateMatrixWorld(true);
    console.log(`[${label} 5.5] 我方臂已临时摆至源 T-pose 臂向（${ourPoseRestore.length} 侧），捕获 boneInverses 后还原`);
  }

  // 5.9) 【第40轮】盔甲×O 链（解剖学素体）贴合标定 —— 与第 6/7 步同一同步段：
  //   O 链在动画中每帧被驱动器改写，测量（缩放基准）、对齐（臂向/落位）、捕获（boneInverses）
  //   必须在同一瞬间完成（本函数为 async，但从这里到 mesh 循环结束无 await，JS 单线程保证
  //   不被 rAF/updateAll 打断），否则 rest 渲染出现"对齐姿态 ≠ 捕获姿态"的静态偏差。
  //   - 缩放基准 = O 链髋↔肩 span（解剖学素体的骨架度量，替代体素 span 旧基准 39 轮定量：
  //     甲高 2.048 vs 身 1.90 / 脚底差 −0.352 的根因就是拿体素骨架标解剖学素体的甲）。
  //   - 臂向对齐 = 盔甲 T-pose 臂转到 O 链臂段当前方向。TailorRig（arXiv 2611.02902）
  //     chain-to-bone 思路的落法：服装顶点跟运动链走（delta 围绕解剖学关节旋转），
  //     链内骨权重沿用源模型 —— 只借结构思路，不搬代码（许可证仅学术）。
  if (ochainDriver) {
    if (typeof ochainDriver.tick === 'function') ochainDriver.tick();
    char.group.updateMatrixWorld(true);
    const _wp = (o) => o.getWorldPosition(new THREE.Vector3());
    // 查表必须走循环比对（stripPrefix 后等值）——BODY_MAP 键是 'mixamorig:Hips' 全名，
    // 直索引 R.map['Hips'] 恒 MISS（2026-11-20 实测 ⇒ 髋/肩标定整步退化）。
    const mapProp = (name) => {
      const s = stripPrefix(name);
      for (const [k, v] of Object.entries(R.map)) { if (stripPrefix(k) === s) return v; }
      return null;
    };
    const hipsProp = mapProp(R.hipsBone);
    const hipsOb = hipsProp ? pivotToOb.get(char[hipsProp]) : null;
    const shOb = R.shoulderBones.map((n) => {
      const p = mapProp(n);
      return p ? pivotToOb.get(char[p]) : null;
    }).find(Boolean);
    // 【第40轮·b】标定基准：首选「身高等比+脚底贴地」——
    //   scale = bodyFitHeight(素体 rest 身高) / 甲原生全高（裁剪前快照）；
    //   落位 = 甲脚底(原生 minY×scale) 对齐地面(charWP.y)。
    //   髋↔肩 span 法只保证躯干对位，甲腿比例≠素体腿比例 ⇒ 沉地 −0.248（实测）；
    //   身高等比把人形服装与素体的比例差均匀分摊到全身，髋/肩由比例自然落位。
    //   bodyFitHeight 缺席时退 span 法（髋对齐，保证可运行）。
    const charWP5 = char.group.getWorldPosition(new THREE.Vector3());
    if (bodyFitHeight > 0 && armorNativeBB) {
      const nativeH = Math.max(0.001, armorNativeBB.max.y - armorNativeBB.min.y);
      const s = bodyFitHeight / nativeH;
      skinClone.scale.setScalar(s);
      skinClone.position.set(charWP5.x, charWP5.y - armorNativeBB.min.y * s, charWP5.z);
      skinClone.updateMatrixWorld(true);
      console.log(`[${label} O链贴合] 身高等比 native=${nativeH.toFixed(3)}→${bodyFitHeight} scale=${s.toFixed(3)} 脚底→${charWP5.y.toFixed(3)}`);
    } else if (hipsOb && shOb) {
      const oHips = _wp(hipsOb), oSh = _wp(shOb);
      const cHipsB = cloneBoneByName[stripPrefix(R.hipsBone)];
      const cShB = R.shoulderBones.map((n) => cloneBoneByName[stripPrefix(n)]).find(Boolean);
      if (cHipsB && cShB) {
        const cHips = _wp(cHipsB), cSh = _wp(cShB);
        const cSpan = Math.max(0.001, cSh.y - cHips.y);
        const oSpan = Math.max(0.001, oSh.y - oHips.y);
        const s = oSpan / cSpan;
        skinClone.scale.setScalar(s);
        skinClone.updateMatrixWorld(true);
        const cHips2 = _wp(cHipsB);
        skinClone.position.y += oHips.y - cHips2.y;
        skinClone.position.x = charWP5.x;
        skinClone.position.z = charWP5.z;
        skinClone.updateMatrixWorld(true);
        console.log(`[${label} O链贴合·span兜底] span ${cSpan.toFixed(3)}→${oSpan.toFixed(3)} scale=${s.toFixed(3)} hipsY→${oHips.y.toFixed(3)}`);
      }
    } else {
      console.warn(`[${label} O链贴合] 无 bodyFitHeight 且缺髋/肩 O 链骨，仅 yaw 对齐`);
    }
    // 臂向对齐：盔甲 T-pose 臂 → O 链臂段方向（world 系复合，同 5.5 数学）
    R.armChains.forEach((chain) => {
      const ub = cloneBoneByName[stripPrefix(chain.upper)];
      const fb = cloneBoneByName[stripPrefix(chain.forearm)];
      if (!ub || !fb) return;
      const obU = findObForClone(ub), obD = findObForClone(fb);
      if (!obU || !obD) { console.warn(`[${label} O链贴合] 臂段 O 链骨缺失:`, chain.upper); return; }
      const aU = _wp(ub), aD = _wp(fb), oU = _wp(obU), oD = _wp(obD);
      const aDir = aD.clone().sub(aU), oDir = oD.clone().sub(oU);
      if (aDir.lengthSq() < 1e-6 || oDir.lengthSq() < 1e-6) return;
      aDir.normalize(); oDir.normalize();
      const qCorr = new THREE.Quaternion().setFromUnitVectors(aDir, oDir);
      const curW = ub.getWorldQuaternion(new THREE.Quaternion());
      const parW = ub.parent.getWorldQuaternion(new THREE.Quaternion());
      ub.quaternion.copy(parW.invert().multiply(qCorr.multiply(curW)));
    });
    skinClone.updateMatrixWorld(true);
  }

  // 6+7) 烘焙 + 换绑到 ourPivot
  const repMesh = trimmedSkinnedMeshes[0];
  if (!repMesh) throw new Error(`[${label}] 无 SkinnedMesh`);
  const cloneBones = repMesh.skeleton.bones;
  const findOurPivot = (cb) => {
    let b = cb;
    while (b) {
      const short = stripPrefix(b.name);
      for (const [k, v] of Object.entries(R.map)) {
        if (stripPrefix(k) === short && v) return char[v];
      }
      b = b.parent;
    }
    return null;
  };
  const newBones = [];
  const ourPivotToIdx = new Map();
  const cloneIdxMap = new Array(cloneBones.length).fill(-1);
  for (let i = 0; i < cloneBones.length; i++) {
    const ourP = findOurPivot(cloneBones[i]);
    if (!ourP) continue;
    if (!ourPivotToIdx.has(ourP)) {
      ourPivotToIdx.set(ourP, newBones.length);
      newBones.push(ourP);
    }
    cloneIdxMap[i] = ourPivotToIdx.get(ourP);
  }
  // 串侧诊断
  //   只对【有显式映射条目】的骨查串侧：无条目的骨（如眼骨）是经祖先链挂靠到上级 pivot
  //   （眼随头，语义正确），其侧别继承自挂靠骨自身，不构成独立映射，不算串侧。
  //   （2026-11-19：Xbot 走 body 绑定，LeftEye/RightEye→headPivot 被误记 crossSide=2，
  //     连带 stats.success=false —— 诊断器过报，修判据非迁就实现。）
  const rigKeySet = new Set(Object.keys(R.map).map(k => stripPrefix(k)));
  const newBonePropName = newBones.map(bone => {
    for (const key in char) { if (char[key] === bone) return key; }
    return '(unknown)';
  });
  let crossSide = 0;
  for (let i = 0; i < cloneBones.length; i++) {
    const newIdx = cloneIdxMap[i];
    if (newIdx < 0) continue;
    const cbShort = stripPrefix(cloneBones[i].name);
    if (!rigKeySet.has(cbShort)) continue; // 祖先继承挂靠，不算串侧
    const propName = newBonePropName[newIdx];
    // 侧别判定按 rig：Mixamo 前缀 Left/Right，UE5 后缀 _l/_r
    const isL = R.isLeftSide(cbShort), isR = R.isRightSide(cbShort);
    const mL = /^left/i.test(propName), mR = /^right/i.test(propName);
    if ((isL && !mL) || (isR && !mR)) { crossSide++; console.warn(`[串侧!] ${cbShort} → ${propName}`); }
  }

  // 【第38轮 body 分支】O 链（解剖学骨架）：全量源骨 1:1 克隆（层级/local 与源一致），
  //   根骨挂 char.group（继承根运动）；映射骨由每帧驱动器跟随对应 pivot 的世界旋转，
  //   K = qP(cap)⁻¹ ∘ qO(cap) 吸收绑定时刻帧差（含 5.5 的 T-pose 捕获）。几何效果：
  //   关节旋转中心 = 解剖学关节位置（O 链自身位置），不再是体素 pivot 位置 ——
  //   男体臂-躯干缝隙、女体肩关节内埋由此根治；素体比例与 pivot 布局解耦（4+5 body 分支）。
  //   驱动器由调用方挂 char.__bodyRetarget 并在 updateAll 每帧 tick（characters.js）。
  let oChain = null;
  if (mode === 'body') {
    const srcBones = [];
    skinClone.updateMatrixWorld(true);
    skinClone.traverse(o => { if (o.isBone) srcBones.push(o); });
    const oOf = new Map();
    for (const sb of srcBones) {
      const ob = new THREE.Bone();
      ob.name = 'oBody_' + sb.name;
      ob.position.copy(sb.position);
      ob.quaternion.copy(sb.quaternion);
      ob.scale.copy(sb.scale);
      ob.userData.__w = new THREE.Quaternion();   // 驱动器世界四元数缓存
      oOf.set(sb, ob);
    }
    const oRoots = [];
    const groupInv = char.group.matrixWorld.clone().invert();
    char.group.updateMatrixWorld(true);
    for (const sb of srcBones) {
      const ob = oOf.get(sb);
      const pb = (sb.parent && sb.parent.isBone) ? oOf.get(sb.parent) : null;
      if (pb) { pb.add(ob); }
      else {
        ob.matrix.copy(groupInv).multiply(sb.matrixWorld);
        ob.matrix.decompose(ob.position, ob.quaternion, ob.scale);
        char.group.add(ob);
        oRoots.push(ob);
      }
    }
    char.group.updateMatrixWorld(true);
    const pairByOb = new Map();
    for (let i = 0; i < cloneBones.length; i++) {
      const ourP = findOurPivot(cloneBones[i]);
      if (!ourP) continue;
      const ob = oOf.get(cloneBones[i]);
      if (!ob || pairByOb.has(ob)) continue;
      // K = qP(cap)⁻¹ ∘ qO(cap)（premultiply：arg × this）
      const qO = ob.getWorldQuaternion(new THREE.Quaternion());
      const K = ourP.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(qO);
      pairByOb.set(ob, { ob, ourP, K, _qp: new THREE.Quaternion() });
    }
    const order = srcBones.map(sb => oOf.get(sb));   // traverse 序 = 父先于子
    const qRoot = new THREE.Quaternion();
    const driver = {
      pairs: [...pairByOb.values()], roots: oRoots,
      tick() {
        char.group.updateMatrixWorld(true);
        char.group.getWorldQuaternion(qRoot);
        for (const ob of order) {
          const pair = pairByOb.get(ob);
          const pw = (ob.parent && ob.parent.isBone) ? ob.parent.userData.__w : qRoot;
          const w = ob.userData.__w;
          if (pair) {
            pair.ourP.getWorldQuaternion(pair._qp);
            w.copy(pair._qp).multiply(pair.K);            // 世界目标 = qP(t) ∘ K
            ob.quaternion.copy(pw).invert().multiply(w);  // local = 父世界⁻¹ ∘ 世界目标
          } else {
            w.copy(pw).multiply(ob.quaternion);           // 非映射骨：local 静态=源 local
          }
        }
      },
      dispose() { for (const r of oRoots) { if (r.parent) r.parent.remove(r); } },
    };
    oChain = { driver, oOf };
  }

  char.group.updateMatrixWorld(true);
  const wrapper = new THREE.Group();
  wrapper.name = (mode === 'body' ? 'bodyWrapper_' : 'armorWrapper_') + label;
  // 【第37轮】顶点已烘进角色世界系：蒙皮 M_j 自带根平移/转向/关节全部运动，
  //   wrapper 必须恒等（站位同步跳过，否则根运动双份）。
  wrapper.userData.bakedCharSpace = true;
  scene.add(wrapper);

  const _v = new THREE.Vector3();
  trimmedSkinnedMeshes.forEach((mesh) => {
    // 【2026-11-19 深层存量 bug 修复】SkeletonUtils.clone 与源共享 geometry，而本循环
    //   原地改写 skinIndex/skinWeight/position ⇒ 同一源模型的【第 2 次及以后】绑定
    //   读到的是被上次 remap 改过的几何，索引级联错位（实测 5 次绑定后
    //   skinIndex 45→44→43→42→41→40：左腿顶点主导塌到右无名指尖）。
    //   Mixamo 盔甲多次绑定同样中招，只是此前单绑定场景未暴露。
    //   解法：入队后先克隆几何脱共享，后续改写只作用于本 wrapper 的副本。
    mesh.geometry = mesh.geometry.clone();
    const geo = mesh.geometry;
    const si = geo.getAttribute('skinIndex');
    const sw = geo.getAttribute('skinWeight');
    const pos = geo.getAttribute('position');
    const baked = new Float32Array(pos.count * 3);
    mesh.updateMatrixWorld(true);
    for (let i = 0; i < pos.count; i++) {
      _v.set(pos.getX(i), pos.getY(i), pos.getZ(i));
      mesh.applyBoneTransform(i, _v);
      _v.applyMatrix4(mesh.matrixWorld);
      baked[i*3] = _v.x; baked[i*3+1] = _v.y; baked[i*3+2] = _v.z;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(baked, 3));
    geo.deleteAttribute('normal');
    geo.computeVertexNormals();

    if (mesh.parent) mesh.parent.remove(mesh);
    wrapper.add(mesh);
    if (mode === 'body') {
      // 【第38轮】O 链换绑：bones 顺序 = 该 mesh 原 skeleton.bones 顺序（skinIndex 原样保留，
      //   不再做 pivot 重映射/权重清零——旧口径把无映射 finger 顶点权重清零 ⇒ 手指塌缩成点），
      //   boneInverses = O 链世界矩阵⁻¹（cap 时刻，O 链 1:1 复现源骨架姿态）。
      const obArr = [], obInv = [];
      for (const cb of mesh.skeleton.bones) {
        const ob = oChain.oOf.get(cb);
        obArr.push(ob);
        obInv.push(ob.matrixWorld.clone().invert());
      }
      mesh.skeleton = new THREE.Skeleton(obArr, obInv);
      mesh.bindMode = 'detached';
      mesh.bindMatrix.identity();
      mesh.bindMatrixInverse.identity();
      mesh.castShadow = true;
    } else if (ochainDriver) {
      // 【第40轮】盔甲绑 O 链（解剖学素体贴合穿戴）：
      //   bones = O 链骨（经 pivot 枢纽配对；无映射骨走祖先链，全无则退根骨），
      //   boneInverses = O 链世界矩阵⁻¹（5.9 步 tick+updateMatrixWorld 后的 cap 姿态，
      //   与烘焙同一同步段）。渲染 delta = O_world(t)∘O_world⁻¹(cap) ⇒ 旋转中心 =
      //   cap 时刻 O 链骨位置 = 解剖学关节 —— 服装随解剖学骨架动而非体素 pivot。
      //   skinIndex 原样保留（每骨预查 O 链目标，不做 pivot 重映射），权重归一同旧分支。
      const fallbackOb = (ochainDriver.roots && ochainDriver.roots[0]) || null;
      const cbToOb = mesh.skeleton.bones.map((cb) => findObForClone(cb) || fallbackOb);
      const obArr = [], obToIdx = new Map();
      for (const ob of cbToOb) {
        if (!ob || obToIdx.has(ob)) continue;
        obToIdx.set(ob, obArr.length); obArr.push(ob);
      }
      const newSI = new Uint16Array(si.count * 4);
      for (let i = 0; i < si.count; i++) {
        let wSum = 0;
        for (let j = 0; j < 4; j++) {
          const oldIdx = si.getComponent(i, j);
          if (oldIdx < cbToOb.length && cbToOb[oldIdx]) wSum += sw.getComponent(i, j);
        }
        const inv = wSum > 0 ? 1 / wSum : 0;
        for (let j = 0; j < 4; j++) {
          const oldIdx = si.getComponent(i, j);
          const ob = (oldIdx < cbToOb.length) ? cbToOb[oldIdx] : null;
          if (ob) {
            newSI[i*4+j] = obToIdx.get(ob);
            sw.setComponent(i, j, sw.getComponent(i, j) * inv);
          } else {
            newSI[i*4+j] = 0;
            sw.setComponent(i, j, 0);
          }
        }
      }
      geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(newSI, 4));
      const obInverses = obArr.map(ob => ob.matrixWorld.clone().invert());
      mesh.skeleton = new THREE.Skeleton(obArr, obInverses);
      mesh.bindMode = 'detached';
      mesh.bindMatrix.identity();
      mesh.bindMatrixInverse.identity();
      mesh.castShadow = true;
      console.log(`[${label} O链换绑] 甲骨→O链骨 ${obArr.length} 根（fallback=${fallbackOb ? fallbackOb.name : '无'}）`);
    } else {
      const newSI = new Uint16Array(si.count * 4);
      for (let i = 0; i < si.count; i++) {
        let wSum = 0;
        for (let j = 0; j < 4; j++) {
          const oldIdx = si.getComponent(i, j);
          if (cloneIdxMap[oldIdx] >= 0) wSum += sw.getComponent(i, j);
        }
        const inv = wSum > 0 ? 1 / wSum : 0;
        for (let j = 0; j < 4; j++) {
          const oldIdx = si.getComponent(i, j);
          const newIdx = cloneIdxMap[oldIdx];
          if (newIdx >= 0) {
            newSI[i*4+j] = newIdx;
            sw.setComponent(i, j, sw.getComponent(i, j) * inv);
          } else {
            newSI[i*4+j] = 0;
            sw.setComponent(i, j, 0);
          }
        }
      }
      geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(newSI, 4));

      const newBoneInverses = newBones.map(b => b.matrixWorld.clone().invert());
      mesh.skeleton = new THREE.Skeleton(newBones, newBoneInverses);
      mesh.bindMode = 'detached';
      mesh.bindMatrix.identity();
      mesh.bindMatrixInverse.identity();
      mesh.castShadow = true;
    }
  });

  // 5.5 还原：boneInverses 已捕获，我方骨架回到 rest。
  //   还原后 rest 渲染 boneMatrix = M_rest × M_tpose⁻¹ ⇒ T-pose 烘焙臂被转回下垂位。
  if (ourPoseRestore.length) {
    ourPoseRestore.forEach(({ pivot, q }) => pivot.quaternion.copy(q));
    char.group.updateMatrixWorld(true);
    console.log(`[${label} 5.5] 我方臂已还原 rest（捕获完成）`);
  }
  // 【第38轮】还原后立刻校一次 O 链：rest 渲染马上正确（后续每帧由 updateAll 驱动）。
  if (oChain) oChain.driver.tick();

  skinClone.visible = false;

  // 第 6 轮：临时的 skinClone 必须离场。
  //   它在第 1 步被 scene.add 进来（为了 updateMatrixWorld 拿到世界矩阵算烘焙），
  //   之后只作为「取 rest 姿态 / 取骨名」的参照物，烘焙完成就没用了。
  //   2026-11-13 实测：连绑 3 次后 scene 多出 3 个 visible=false 的 Group，
  //   且各自持有一整套骨骼对象（含 matrixWorld 缓存），是纯内存泄漏。
  //   不能 dispose：SkeletonUtils.clone 与源共享 geometry/material（池里的 glb 还要复用）。
  if (skinClone.parent) skinClone.parent.remove(skinClone);

  const stats = {
    label, srcBoneCount, mappedBoneCount: newBones.length,
    trimBefore, trimAfter, meshCount: trimmedSkinnedMeshes.length, crossSide,
    yawPI, mode, rig: R.name,
    anatomic: mode === 'body',
    onBody: !!ochainDriver,   // 【第40轮】盔甲绑 O 链（贴合解剖学素体）
    success: crossSide === 0,
  };
  console.log(`=== [绑定管线] ${label} 绑定完成:`, stats, '===');
  return { wrapper, stats, driver: oChain ? oChain.driver : null };
}
