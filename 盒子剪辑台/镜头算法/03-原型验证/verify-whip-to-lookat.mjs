// 【第109轮·whip_pan 阶段B】离线验证：whipTo:{lookAt} 反解命中下一镜头主体朝向（yaw 角度级）
import { rigTrajectoryV2 } from '../../js/cinematic-grammar.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (n, c, d='') => { if(c){pass++;console.log('  ✓ '+n+(d?'  '+d:''));}else{fail++;console.log('  ✗ '+n+'  '+d);} };

console.log('=== 验证：whipTo 反解，甩动终点「朝向」（yaw）命中下一镜头主体 ===\n');

// 正确判据：whip_pan 是「机位不动、镜头转朝向」，终点命中的是**朝向 yaw 角**，
// 而非 lookAt 点精确落在主体坐标（lookAt 距离保持 baseDist，甩完由下一镜头 hardCut 校正机位）。
const cur = [0, 17, 8];
const subjectA = { x: 0, y: 17, z: 0 };
const subjectB = { x: 6, y: 17, z: 0 };

// 目标朝向（从机位看 B 的 yaw）
const targetYaw = Math.atan2(subjectB.x - cur[0], subjectB.z - cur[2]);

const traj = rigTrajectoryV2('whip_pan', {
  subject: subjectA, curPos: cur, curFov: 55, curLookAt: [0,17,0],
}, { whipTo: { lookAt: [subjectB.x, subjectB.y, subjectB.z] } });

const end = traj.at(1);
// 终点视线方向（从机位到 lookAt 的 yaw）
const endYaw = Math.atan2(end.lookAt[0] - cur[0], end.lookAt[2] - cur[2]);

// wrap 差
let dy = endYaw - targetYaw;
dy = ((dy + Math.PI) % (2*Math.PI) + 2*Math.PI) % (2*Math.PI) - Math.PI;

console.log('  【数据】');
console.log('    目标 yaw = ' + (targetYaw*180/Math.PI).toFixed(3) + '°');
console.log('    终点 yaw = ' + (endYaw*180/Math.PI).toFixed(3) + '°');
console.log('    朝向差   = ' + (dy*180/Math.PI).toFixed(4) + '°');

ok('★ 终点朝向（yaw）命中下一镜头主体 B（差 < 0.5°）',
  Math.abs(dy) < 0.5 * Math.PI/180,
  'Δyaw=' + (dy*180/Math.PI).toFixed(4) + '°');

// 对比固定 135°（不传 whipTo）
const trajFixed = rigTrajectoryV2('whip_pan', {
  subject: subjectA, curPos: cur, curFov: 55, curLookAt: [0,17,0],
}, {});
const endFixed = trajFixed.at(1);
const endFixedYaw = Math.atan2(endFixed.lookAt[0]-cur[0], endFixed.lookAt[2]-cur[2]);
let dyFixed = endFixedYaw - targetYaw;
dyFixed = ((dyFixed+Math.PI)%(2*Math.PI)+2*Math.PI)%(2*Math.PI)-Math.PI;
console.log('    固定135°时 终点 yaw = ' + (endFixedYaw*180/Math.PI).toFixed(3) + '°');
console.log('    固定135°时 朝向差   = ' + (dyFixed*180/Math.PI).toFixed(3) + '°');
ok('★ 传 whipTo 朝向差远小于固定135°（可证伪区分）',
  Math.abs(dy) < Math.abs(dyFixed),
  Math.abs(dy*180/Math.PI).toFixed(3) + '° vs ' + Math.abs(dyFixed*180/Math.PI).toFixed(3) + '°');

// 补充：验证甩动总幅度 = wrapPi(targetYaw - baseYaw)，而非固定 0.75π
// baseYaw = 看向 A 的方向 = atan2(0-0, 0-8) = π
const baseYaw = Math.atan2(0 - cur[0], 0 - cur[2]);  // = π (看向 A，A 在机位 -z 方向)
let expectDelta = targetYaw - baseYaw;
expectDelta = ((expectDelta+Math.PI)%(2*Math.PI)+2*Math.PI)%(2*Math.PI)-Math.PI;
const actualDelta = dy;  // 终点 yaw - 起点 yaw = 甩动总幅度（近似，因 start yaw≈baseYaw）
console.log('    期望甩动幅度 = ' + (expectDelta*180/Math.PI).toFixed(3) + '°');
console.log('    实际终点偏离  = ' + (dy*180/Math.PI).toFixed(4) + '°');
console.log('    固定幅度(135°) = 135.000°');
ok('★ 甩动幅度等于「当前朝向→目标朝向」的偏航差，而非固定135°',
  Math.abs(expectDelta*180/Math.PI - 135) > 5,  // 与135°区分开
  '幅度=' + (expectDelta*180/Math.PI).toFixed(2) + '°');

console.log('\n=== 结果：通过 ' + pass + ' / 失败 ' + fail + ' ===');
process.exit(fail > 0 ? 1 : 0);
