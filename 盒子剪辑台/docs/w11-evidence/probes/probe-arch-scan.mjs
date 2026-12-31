/**
 * 临时只读探针 2（不进项目判据目录）：架构/时长接缝的只读扫描。
 * 输出：
 *  A. 数据动作 root.x/z 位移 vs 实时 update 只写 y（播放/取帧不一致候选）
 *  B. node-registry 的 hitAt/blockAt/duration 与模块 clip duration 对照
 *  C. hitstop 归一常量 _hsNorm=0.10/clipDur 与 phase 组合的边界（hitAt+hsNorm 是否越界）
 *  D. W10 解码：contactAt=phase*dur 与播放实际接触墙钟、冻结窗 vs warpOut 包络衰减
 */
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const ROOT = 'D:/workbuddy/方块世界tailorrig/盒子剪辑台';
const imp = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const reg = await imp('js/actions/action-registry.js');
const nodeReg = await imp('js/node-registry.js');
const dataAction = await imp('js/actions/data-action.js');
const combat = await imp('js/combat-interaction.mjs');

const ids = reg.ids();
const rows = [];
for (const id of ids) {
  const mod = reg.getAction(id);
  const meta = nodeReg.getActionMeta(id) || null;
  if (!mod || typeof mod.getPoseSnapshot !== 'function') continue;
  // 采样 root 位移（注意：getPoseSnapshot 会过 hitRemap；用均匀 60 点抓最大绝对值）
  let rx = 0, ry = 0, rz = 0, endRoot = null;
  for (let i = 0; i <= 60; i++) {
    const p = i / 60;
    const s = mod.getPoseSnapshot(Math.min(0.999, p));
    if (!s || !s.root) continue;
    rx = Math.max(rx, Math.abs(s.root.x || 0));
    ry = Math.max(ry, Math.abs(s.root.y || 0));
    rz = Math.max(rz, Math.abs(s.root.z || 0));
    if (i === 60) endRoot = s.root;
  }
  rows.push({
    id,
    data: !!mod.isDataAction,
    clipDur: Number(mod.duration),
    clipDurRaw: mod.duration,
    regDur: meta && meta.duration != null ? Number(meta.duration) : null,
    hitAt: meta && meta.hitAt != null ? Number(meta.hitAt) : null,
    blockAt: meta && meta.blockAt != null ? Number(meta.blockAt) : null,
    stance: meta ? meta.stance : null,
    rx: +rx.toFixed(4), ry: +ry.toFixed(4), rz: +rz.toFixed(4),
  });
}

console.log('== A. 数据动作 root 位移（max|x|,|y|,|z| 米） ==');
const dataRows = rows.filter((r) => r.data);
console.log('数据动作数:', dataRows.length);
for (const r of dataRows) {
  if (r.rx > 0.02 || r.rz > 0.02 || r.ry > 0.02) {
    console.log(`${r.id.padEnd(20)} rx=${r.rx} ry=${r.ry} rz=${r.rz} clipDur=${r.clipDur}`);
  }
}

console.log('\n== B. 模块 clipDur vs node-registry 默认 duration 不一致 ==');
let mism = 0;
for (const r of rows) {
  if (r.regDur == null || !Number.isFinite(r.clipDur)) continue;
  if (Math.abs(r.regDur - r.clipDur) > 1e-3) {
    mism++;
    console.log(`${r.id.padEnd(20)} clip=${r.clipDur} regDur=${r.regDur} ratio=${(r.clipDur / r.regDur).toFixed(2)} hitAt=${r.hitAt} blockAt=${r.blockAt}`);
  }
}
console.log('不一致条数:', mism);

console.log('\n== C. hitstop 边界：_hsNorm=0.10/clipDur, hitAt+hsNorm > 1 ? ==');
for (const r of rows) {
  if (r.hitAt == null || !(r.clipDur > 0)) continue;
  const hsNorm = 0.10 / r.clipDur;
  const over = r.hitAt + hsNorm;
  const wcFreezeAtClip = hsNorm * r.clipDur; // = 0.10
  const wcFreezeAt5 = hsNorm * 5;            // 窗口=5s 时冻结墙钟
  if (over > 0.98 || (r.blockAt != null && Math.abs(r.blockAt - r.hitAt) > 1e-6)) {
    console.log(`${r.id.padEnd(22)} clip=${r.clipDur} hitAt=${r.hitAt} hsNorm=${hsNorm.toFixed(4)} hitAt+hs=${over.toFixed(4)} blockAt=${r.blockAt}`);
  }
}
const weapons = rows.filter((r) => r.hitAt != null);
console.log('带 hitAt 的动作数:', weapons.length,
  '| hitAt min/max:', Math.min(...weapons.map(r => r.hitAt)), Math.max(...weapons.map(r => r.hitAt)),
  '| clipDur min/max:', Math.min(...weapons.map(r => r.clipDur)), Math.max(...weapons.map(r => r.clipDur)));

console.log('\n== D. W10 接触时间 & 冻结窗 vs 包络（thrust_step, D=1.4/2/5） ==');
const meta = nodeReg.getActionMeta('thrust_step');
for (const D of [1.400033, 2, 5]) {
  const node = { id: 'n1', type: 'thrust_step', time: 0, duration: D, position: [0, 0, 0] };
  const ct = combat.contactTime(node, meta);
  const hsNorm = 0.10 / meta.clipDur; // clipDur from module if available
  const clip = rows.find(r => r.id === 'thrust_step')?.clipDur || 1.400033;
  const hs = 0.10 / clip;
  const freezeWall = hs * D;
  const envAtContact = combat.contactTime ? null : null;
  // 包络（combat-playback 不在纯内核；手算与 combatEnvelopeAtTime 相同：smoothstep）
  const smoothstep = (x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
  const warpOut = Math.min(0.45, Math.max(0, D - ct));
  const envAfterFreeze = ct + freezeWall <= D ? 1 - smoothstep((freezeWall) / warpOut) : 0;
  console.log(`D=${D}: contactTime=${ct.toFixed(4)} 理论=hitAt*D=${(meta.hitAt * D).toFixed(4)} | 冻结墙钟≈${freezeWall.toFixed(4)}s 冻结结束=t=${(ct + freezeWall).toFixed(4)} | warpOut=${warpOut.toFixed(3)} 冻结结束时偏移包络=${envAfterFreeze.toFixed(3)}（1=完全对齐,0=完全松开）`);
}

console.log('\n== E. buildAlignmentWarp 对 D=5 的键 ==');
{
  const node = { id: 'n1', type: 'thrust_step', time: 0, duration: 5, position: [0, 0, 0] };
  const ct = combat.contactTime(node, meta);
  const warp = combat.buildAlignmentWarp({ node, contactAt: ct, delta: { x: 1, z: 0 }, warpIn: 0.35, warpOut: 0.45 });
  console.log('contactAt', ct, 'keys:', warp.ok ? warp.keys.map(k => `${k.time}:${k.positionOffset.x}`).join(' | ') : warp.code);
}
console.log('\n== F. 计数 ==');
console.log('data rows:', dataRows.length, '| data rows with |x| or |z| > 0.02:', dataRows.filter(r => r.rx > 0.02 || r.rz > 0.02).length);
const nonDataHit = rows.filter(r => !r.data && r.hitAt != null);
console.log('non-data actions with hitAt:', nonDataHit.map(r => r.id).join(', '));
const big = dataRows.filter(r => r.rx > 0.02 || r.rz > 0.02).sort((a,b)=>Math.max(b.rx,b.rz)-Math.max(a.rx,a.rz)).slice(0,8);
console.log('top data root xz:', big.map(r=>`${r.id}(x${r.rx},z${r.rz})`).join(' '));
