/**
 * P-dwpose-adapter.cjs — W-11 单图识别接线判据（第 15 轮）
 * ============================================================
 * 守什么：pose-keypoint.js 的 PoseKeypointDetector.detect() 从降级桩升级为
 *   DWPose 后端真实现（runDwposeDetection 同通道）+ flatJointsToAngles 适配器。
 *
 * 判据设计（行为断言，不是符号计数——V-28）：
 *   D1 适配器数值映射：dwpose 关节欧拉角 → rule-mapper 形状（肘负转正/外展=Shoulder.z/
 *      膝弯正/forwardLean=body.x/sideLean=body.z）
 *   D2 复合字段补产：wristHeight（负=手高于肩）、feet（支撑脚 0、抬脚正、>0.1=离地）
 *   D3 detect 全链路集成：stub global.fetch 返回后端同构响应 → detected:true 且
 *      angles 数值正确（证明 detect→runDwposeDetection→适配器 真的通）
 *   D4 后端报错 → detected:false（不伪造关键点——桩纪律保留）
 *   D5 关键点全缺 → detected:false
 *   D6 anglesToText 消费适配产物输出肩/肘行（页面 :1327 的路径 C 依赖）
 *
 * 离线可跑：pose-keypoint.js 只依赖 dwpose-detector.js（fetch 是 Node 18+ 全局），
 * 不拉 THREE / DOM。stub fetch 在模块加载后替换即可（fetch 是运行期解析）。
 */
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const U = (p) => pathToFileURL(path.join(ROOT, p)).href;

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; fails.push(name); console.log('  ✗ ' + name + (extra ? '  ← ' + extra : '')); }
}
const near = (a, b, eps = 1e-9) => typeof a === 'number' && Math.abs(a - b) <= eps;

(async () => {
  const pk = await import(U('js/pose-keypoint.js'));
  const { flatJointsToAngles, PoseKeypointDetector } = pk;

  // ══════════ D1 · 适配器数值映射 ══════════
  console.log('\n[D1] flatJointsToAngles 数值映射（dwpose 语义 → 人体语义）');
  {
    const fj = {
      body: { x: 12.5, y: 0, z: -3.2 },          // 前倾 12.5° / 侧倾 -3.2°
      leftArm: { x: -95, y: 0, z: 0 },            // 大臂相对 pitch
      leftShoulder: { x: 0, y: 0, z: 42 },        // 外展 42°
      leftForearm: { x: -88, y: 0, z: 0 },        // 肘弯（dwpose 负）
      leftLeg: { x: -30, y: 0, z: 8 },
      leftShin: { x: 65, y: 0, z: 0 },            // 膝弯（dwpose 正）
      rightArm: { x: 10, y: 0, z: 0 },
      rightShoulder: { x: 0, y: 0, z: 0 },
      rightForearm: { x: -5, y: 0, z: 0 },
      rightLeg: { x: 0, y: 0, z: 0 },
      rightShin: { x: 0, y: 0, z: 0 },
      head: { x: 7, y: 0, z: 0 },
    };
    const a = flatJointsToAngles(fj, null);
    ok(near(a.leftShoulder.flexion, -95), 'D1a 左肩屈伸 = Arm.x（相对 pitch 直传）', JSON.stringify(a.leftShoulder));
    ok(near(a.leftShoulder.abduction, 42), 'D1b 左肩外展 = Shoulder.z', JSON.stringify(a.leftShoulder));
    ok(near(a.leftElbow, 88), 'D1c 左肘屈曲 = -Forearm.x（dwpose 负 → 人体正）', '实际 ' + a.leftElbow);
    ok(near(a.leftHip.flexion, -30), 'D1d 左髋屈伸 = Leg.x', '实际 ' + a.leftHip.flexion);
    ok(near(a.leftKnee, 65), 'D1e 左膝屈曲 = Shin.x（已是正，直传）', '实际 ' + a.leftKnee);
    ok(near(a.torso.forwardLean, 12.5) && near(a.torso.sideLean, -3.2),
      'D1f 躯干前倾/侧倾 = body.x / body.z', JSON.stringify(a.torso));
    ok(near(a.head.tilt, 7), 'D1g 头部倾斜 = head.x', '实际 ' + a.head.tilt);
    ok(a.rightElbow === 5 && a.rightShoulder.flexion === 10,
      'D1h 右侧同规则（未缺关节时不造默认值）', JSON.stringify({ re: a.rightElbow, rs: a.rightShoulder }));
  }

  // ══════════ D2 · 复合字段补产（旧 Mediapipe 生产端已删，这两字段全仓只有消费者） ══════════
  console.log('\n[D2] feet / wristHeight 补产（rule-mapper:175/:236 的语义）');
  {
    const kps = {
      leftShoulder: { x: 0.4, y: 0.30 },
      rightShoulder: { x: 0.6, y: 0.30 },
      leftForearm: { x: 0.35, y: 0.22 },   // 左腕高于肩（y 更小）→ wristHeight.left < 0
      rightForearm: { x: 0.65, y: 0.45 },  // 右腕低于肩 → > 0
      leftAnkle: { x: 0.42, y: 0.92 },     // 左踝更高（抬起脚）
      rightAnkle: { x: 0.58, y: 0.96 },    // 右踝更低（支撑脚）
    };
    const a = flatJointsToAngles({}, kps);
    ok(a.wristHeight && near(a.wristHeight.left, 0.22 - 0.30) && a.wristHeight.left < 0,
      'D2a wristHeight.left < 0（手腕高于肩）', JSON.stringify(a.wristHeight));
    ok(a.wristHeight && near(a.wristHeight.right, 0.45 - 0.30) && a.wristHeight.right > 0,
      'D2b wristHeight.right > 0（手腕低于肩）', JSON.stringify(a.wristHeight));
    ok(a.feet && near(a.feet.leftFootY, 0.04) && a.feet.leftFootY > 0.03,
      'D2c feet.leftFootY = 抬起量 0.04（支撑脚更低，y 向下取 max 做地面）', JSON.stringify(a.feet));
    ok(a.feet && near(a.feet.rightFootY, 0),
      'D2d feet.rightFootY = 0（支撑脚贴地）', JSON.stringify(a.feet));
    const a2 = flatJointsToAngles({}, { leftShoulder: kps.leftShoulder });
    ok(!a2.feet && !a2.wristHeight || !a2.feet,
      'D2e 关键点不足（缺腕/缺双踝）时不造复合字段，不伪造', JSON.stringify(a2));
  }

  // ══════════ D3 · detect 全链路集成（stub fetch → 后端同构响应） ══════════
  console.log('\n[D3] detect() 全链路（stub fetch，证明接线真通）');
  {
    const backendResp = {
      success: true,
      joints: {
        body: { x: 5, y: 0, z: 0 },
        leftArm: { x: -120, y: 0, z: 0 },
        leftShoulder: { x: 0, y: 0, z: 45 },
        leftForearm: { x: -20, y: 0, z: 0 },
        leftLeg: { x: 0, y: 0, z: 0 },
        leftShin: { x: 0, y: 0, z: 0 },
        rightArm: { x: 0, y: 0, z: 0 },
        rightShoulder: { x: 0, y: 0, z: 0 },
        rightForearm: { x: 0, y: 0, z: 0 },
        rightLeg: { x: 0, y: 0, z: 0 },
        rightShin: { x: 0, y: 0, z: 0 },
      },
      keypoints_normalized: {
        leftShoulder: { x: 0.4, y: 0.30 },
        rightShoulder: { x: 0.6, y: 0.30 },
        leftForearm: { x: 0.35, y: 0.15 },
        rightForearm: { x: 0.65, y: 0.45 },
        leftAnkle: { x: 0.42, y: 0.92 },
        rightAnkle: { x: 0.58, y: 0.96 },
      },
    };
    let fetchCalled = false, fetchBody = null;
    const realFetch = global.fetch;
    global.fetch = async (url, opts) => {
      fetchCalled = true;
      fetchBody = JSON.parse(opts.body);
      return { json: async () => backendResp, ok: true };
    };
    try {
      const det = new PoseKeypointDetector();
      await det.load();
      const r = await det.detect('data:image/png;base64,FAKE');
      ok(fetchCalled && fetchBody.image === 'data:image/png;base64,FAKE',
        'D3a detect 真的调了后端通道并把 imageData 放进请求体',
        fetchCalled ? 'body=' + JSON.stringify(fetchBody).slice(0, 60) : 'fetch 未被调用');
      ok(r.detected === true && r.landmarks && r.angles,
        'D3b detected:true 且产出 landmarks/angles（不再是恒 false 桩）',
        JSON.stringify({ detected: r.detected, hasLm: !!r.landmarks, hasAngles: !!r.angles }));
      ok(r.angles.leftShoulder.abduction === 45 && r.angles.leftElbow === 20,
        'D3c angles 数值来自后端 joints（外展 45 / 肘屈 20）', JSON.stringify(r.angles.leftShoulder) + ' elbow=' + r.angles.leftElbow);
      ok(r.angles.wristHeight && r.angles.wristHeight.left < 0,
        'D3d wristHeight 复合字段在 detect 产物里也补产了', JSON.stringify(r.angles.wristHeight));
    } finally {
      global.fetch = realFetch;
    }
  }

  // ══════════ D4/D5 · 失败路径：不伪造关键点（桩纪律） ══════════
  console.log('\n[D4/D5] 失败路径（不伪造关键点）');
  {
    const realFetch = global.fetch;
    global.fetch = async () => ({ json: async () => ({ success: false, error: 'DWPose 后端异常' }), ok: true });
    let r;
    try {
      const det = new PoseKeypointDetector();
      r = await det.detect('data:image/png;base64,FAKE');
    } finally { global.fetch = realFetch; }
    ok(r.detected === false && r.landmarks === null && r.angles === null,
      'D4 后端报错 → detected:false 且不产出 landmarks/angles', JSON.stringify(r));

    const realFetch2 = global.fetch;
    global.fetch = async () => ({ json: async () => ({ success: true, joints: {}, keypoints_normalized: {} }), ok: true });
    let r2;
    try {
      const det2 = new PoseKeypointDetector();
      r2 = await det2.detect('data:image/png;base64,FAKE');
    } finally { global.fetch = realFetch2; }
    ok(r2.detected === false && r2.landmarks === null,
      'D5 后端成功但关键点全缺 → detected:false（不伪造）', JSON.stringify(r2));
  }

  // ══════════ D6 · anglesToText 消费适配产物（路径 C :1327 依赖） ══════════
  console.log('\n[D6] anglesToText 消费适配产物');
  {
    const fj = {
      body: { x: 0, y: 0, z: 0 },
      leftArm: { x: -95, y: 0, z: 0 },
      leftShoulder: { x: 0, y: 0, z: 42 },
      leftForearm: { x: -88, y: 0, z: 0 },
    };
    const text = PoseKeypointDetector.anglesToText(flatJointsToAngles(fj, null));
    ok(/左肩: 屈-95° 外展42°/.test(text), 'D6a 输出含左肩屈/外展行（数值来自适配器）',
      JSON.stringify(text.slice(0, 60)));
    ok(/左肘: 屈88°/.test(text), 'D6b 输出含左肘屈曲行（-(-88)=88 语义正确）', JSON.stringify(text.slice(0, 80)));
    ok(PoseKeypointDetector.anglesToText(null) === '', 'D6c anglesToText(null) 仍安全返回空串（桩纪律保留）');
  }

  console.log('');
  console.log('通过 ' + pass + ' / 失败 ' + fail);
  if (fail) console.log('红项：' + fails.join(' | '));
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => {
  console.log('EXCEPTION ' + (e && e.stack || e));
  process.exit(2);
});
