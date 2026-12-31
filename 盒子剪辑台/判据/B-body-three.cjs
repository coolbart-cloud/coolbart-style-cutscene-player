/**
 * B 判据 · 第36轮素体三型部署 —— Node 侧验证
 *
 * B1 宏往返：
 *   B1a  body=male/female 宏 → parse → char.body → macroToLanguage → 逐字节还原
 *   B1b  旧宏（无 body=）→ parse → macroToLanguage → 与改前口径逐字节一致（body 缺省 auto 不输出）
 *   B1c  非法 body=（如 body=mc / body=xyz）静默丢弃（白名单收口）
 * B2 UE5 映射表：52 骨全命中（含 30 指骨 + ball_l/r）+ null 仅 13 项（root/10 leaf/2 ball_leaf）
 *    且与 UAL1_Standard.glb 实测 65 关节逐一对账（无幻影骨名）。
 * B3（体素隐藏，浏览器侧行为）→ 出图验收，本脚本不含。
 * 运行：node 判据/B-body-three.cjs   （无 three 依赖，纯 Node）
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

let pass = 0, fail = 0;
const ok = (c, name, detail = '') => {
  if (c) { pass++; console.log('  ✓', name, detail); }
  else { fail++; console.log('  ✗', name, detail); }
};

// —— Node 侧动态 import 产品模块（带戳，与判据层同口径）——
function imp(rel) {
  const spec = path.resolve(__dirname, '..', rel).replace(/\\/g, '/');
  const out = execFileSync(process.execPath, ['--input-type=module', '-e',
    `import('${spec}').then(m=>console.log(JSON.stringify({__ok:1, keys:Object.keys(m)})))` +
    `.catch(e=>console.log(JSON.stringify({__ok:0, err:e.message})))`], { encoding: 'utf8' });
  const line = out.trim().split('\n').find(l => l.startsWith('{'));
  const r = JSON.parse(line);
  if (!r.__ok) throw new Error('import 失败: ' + r.err);
  return r.keys;
}

(async () => {
  console.log('== B1 宏往返（body= 键） ==');
  const { parseMacroLanguage, macroToLanguage } = await import(
    'file:///' + path.resolve(__dirname, '..', 'js/macro-system.js').replace(/\\/g, '/')
    + '?v=' + JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'asset-version.json'), 'utf8')).v
  );

  // B1a 正向+逆向
  const src1 = [
    '[场景]',
    'type=test duration=10',
    '',
    '[人物A]',
    'skin=hero pos=0,0,0 body=male garment=none outfit=2',
    '0: idle',
  ].join('\n');
  const m1 = parseMacroLanguage(src1);
  const a = (m1.characters || [])[0] || {};
  ok(a.body === 'male', 'B1a 解析 body=male → char.body', '实际=' + a.body);
  const back1 = macroToLanguage(m1);
  ok(back1.includes('body=male'), 'B1a 回写含 body=male');
  const m1b = parseMacroLanguage(back1);
  ok((m1b.characters || [])[0].body === 'male', 'B1a 二次导入 body 保留');

  const src2 = src1.replace('body=male ', 'body=female ');
  const back2 = macroToLanguage(parseMacroLanguage(src2));
  ok(back2.includes('body=female'), 'B1a 解析/回写 body=female');

  // B1b 旧宏零回归：无 body= 的宏往返后不出现 body=
  const src3 = [
    '[场景]',
    'type=test duration=10',
    '',
    '[人物A]',
    'skin=hero pos=0,0,0 garment=none outfit=2',
    '0: idle',
  ].join('\n');
  const m3 = parseMacroLanguage(src3);
  ok((m3.characters || [])[0].body === 'auto', 'B1b 缺省 body=auto');
  const back3 = macroToLanguage(m3);
  ok(!/\bbody=/.test(back3), 'B1b 回写不输出 body=（缺省不写）');
  // 旧宏全量往返：缺省 garment=none / outfit=2 / body=auto 全部稀疏不输出（既有口径）
  ok(back3.includes('skin=hero pos=0,0,0\n'), 'B1b 属性行逐字保留（缺省全不输出）');

  // B1c 白名单收口
  const m4 = parseMacroLanguage(src3.replace('garment=none', 'garment=none body=mc'));
  ok((m4.characters || [])[0].body !== 'mc', 'B1c 非法 body=mc 静默丢弃', '实际=' + (m4.characters || [])[0].body);
  const m5 = parseMacroLanguage(src3.replace('garment=none', 'garment=none body=AUTO'));
  ok((m5.characters || [])[0].body === 'auto', 'B1c 大小写归一 body=AUTO', '实际=' + (m5.characters || [])[0].body);

  console.log('== B2 UE5 映射表 ==');
  const { UE5_BODY_MAP, UE5_BODY_RIG, computeUE5Coverage } = await import(
    'file:///' + path.resolve(__dirname, '..', 'js/ue5-retarget-map.js').replace(/\\/g, '/')
    + '?v=' + JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'asset-version.json'), 'utf8')).v
  );
  const cov = computeUE5Coverage();
  ok(cov.hits >= 52, 'B2 mapped ≥52（含 30 指骨+跖球）', 'hits=' + cov.hits);
  ok(cov.hits === 52, 'B2 精确 52（11 项如实 null）', 'missing=' + cov.missing.length);
  const nulls = Object.entries(UE5_BODY_MAP).filter(([, v]) => !v).map(([k]) => k);
  ok(nulls.length === 13, 'B2 null 恰 13（root + 10 *_04_leaf + 2 ball_leaf）', nulls.join(','));
  ok(nulls.every(n => n === 'root' || /_04_leaf_|^ball_leaf_/.test(n)), 'B2 null 全部是 leaf/root 类');
  // 手性红线：_l → left*，_r → right*
  let chiralityOK = true;
  for (const [k, v] of Object.entries(UE5_BODY_MAP)) {
    if (!v) continue;
    if (/_l$/.test(k) && !v.startsWith('left')) chiralityOK = false;
    if (/_r$/.test(k) && !v.startsWith('right')) chiralityOK = false;
  }
  ok(chiralityOK, 'B2 手性红线：_l→left* / _r→right* 零违例');
  // 与 GLB 实测关节对账：表内每个骨名都必须存在于 GLB（防幻影骨名）
  const glb = fs.readFileSync(path.resolve(__dirname, '..', 'models/UAL1_Standard.glb'));
  const chunkLen = glb.readUInt32LE(12);
  const gj = JSON.parse(glb.slice(20, 20 + chunkLen).toString());
  const skin = gj.skins && gj.skins[0];
  const glbBones = new Set(skin.joints.map(i => (gj.nodes[i] || {}).name));
  const phantom = [...glbBones].filter(b => !(b in UE5_BODY_MAP));
  const notInGlb = [...Object.keys(UE5_BODY_MAP)].filter(b => !glbBones.has(b));
  ok(notInGlb.length === 0, 'B2 表内骨名全部存在于 GLB（无幻影）', notInGlb.join(',') || 'OK');
  ok(phantom.every(b => b === 'root' || /leaf/.test(b)), 'B2 GLB 中未映射骨全部是 root/leaf 类', phantom.join(','));
  ok(UE5_BODY_RIG.map === UE5_BODY_MAP
    && UE5_BODY_RIG.armChains.length === 2
    && UE5_BODY_RIG.hipsBone === 'pelvis'
    && UE5_BODY_RIG.isLeftSide('hand_l') && !UE5_BODY_RIG.isLeftSide('hand_r'),
    'B2 rig 配置字段完整（armChains/hips/侧别判定）');

  console.log(`\n合计：绿 ${pass} / 红 ${fail}`);
  process.exit(fail ? 1 : 0);
})();
