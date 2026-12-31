import { resolveOrbitalEndpoints, rigTrajectoryV2, computeCameraPose } from '../../js/cinematic-grammar.js?v=202612292140';
const subj = { x: 0, y: 17, z: 0 };
const basePose = computeCameraPose('wide', { x: 0, z: 0 }, null, 0, 0);
let pass = 0, fail = 0;
const ok = (n, c, d = '') => { if (c) { pass++; console.log('  \u2713 ' + n + (d ? '  ' + d : '')); } else { fail++; console.log('  \u2717 ' + n + '  ' + d); } };

console.log('=== 迁移后：resolveOrbitalEndpoints 端点 == rigTrajectoryV2 端点（同源验证）===\n');
for (const rig of ['arc', 'truck_right', 'dolly_in', 'pan_left', 'spiral_up']) {
  // 迁移后的 resolveOrbitalEndpoints（用 V2 取端点）
  const eps = resolveOrbitalEndpoints({ rig }, subj,
    { curPos: basePose.pos, curFov: null, curLookAt: [0, 17, 0] }, 'WIDE');
  // 直接用 V2 取 s=0/s=1 端点（定点+rig 权威路径）
  const v2 = rigTrajectoryV2(rig, { subject: subj, center: [0, 17, 0], curPos: basePose.pos, curFov: null, curLookAt: [0, 17, 0] });
  const v2_0 = v2.at(0), v2_1 = v2.at(1);
  // 反解球坐标，与 eps.start/eps.end 对比
  const head = { dx: v2_0.pos[0] - subj.x, dz: v2_0.pos[2] - subj.z };
  const tail = { dx: v2_1.pos[0] - subj.x, dz: v2_1.pos[2] - subj.z };
  const headDist = Math.hypot(head.dx, head.dz), tailDist = Math.hypot(tail.dx, tail.dz);
  const headAz = Math.atan2(-head.dx, head.dz), tailAz = Math.atan2(-tail.dx, tail.dz);
  const dStart = Math.abs((eps.start?.distance ?? 0) - headDist) + Math.abs((eps.start?.azimuth ?? 0) - headAz);
  const dEnd = Math.abs((eps.end?.distance ?? 0) - tailDist) + Math.abs((eps.end?.azimuth ?? 0) - tailAz);
  ok(rig + ' 端点与 V2 一致（Δstart=' + dStart.toFixed(3) + ' Δend=' + dEnd.toFixed(3) + '）',
    dStart < 0.01 && dEnd < 0.01);
}

console.log('\n=== 结果：通过 ' + pass + ' / 失败 ' + fail + ' ===');
process.exit(fail > 0 ? 1 : 0);
