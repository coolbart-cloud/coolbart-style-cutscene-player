/**
 * P284-mutate · D-25 与「引用解析封闭性」的变异自检
 *
 * 目的：证明 P284 的断言是**判据**而不是描述。
 *   逐条把实现改坏一处 → 跑 P284 → 要求 fail > 0 → 逐字节还原 + cmp 校验。
 *
 * M1  attachTo 值域退回 `[\w]+`（D-25 原状）           → 期望 A1/A3a/A3b/A3c 红
 * M2  删掉 `reserved.add(cam.attachTo)`                → 期望 B1a/B1b/B1c 红
 *     （这条是**遗留 2 的本体**：没有它，claimId 的去重后缀会与引用同名 ⇒ 静默误绑）
 * M3  删掉 `reserved.add(cam.copyOf)`（只删这一条）    → 期望**全绿**
 *     负控制：copyOf 另有 E1-5 防线，单点失效不致命 ⇒ 证明 M2 的红不是「把 reserved 整体拆掉」的连带效果
 * M4  同时删 `reserved.add(cam.copyOf)` 与 E1-5 改名块 → 期望 B2b 红
 *
 * 纪律：只改实现，不改断言；跑完 cmp 逐字节还原；任一 NO_MATCH 视为台架故障（不是「杀不死」）。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const ROOT = path.resolve(__dirname, '..');
const FILES = {
  js: path.join(ROOT, 'js', 'cut-player.js'),
  mac: path.join(ROOT, 'js', 'macro-system.js'),
};
const NODE = process.execPath;
const PROBE = path.join(__dirname, 'P284-attachto-domain.cjs');

const original = {};
for (const k of Object.keys(FILES)) original[k] = fs.readFileSync(FILES[k], 'utf8');
const BAK = path.join(os.tmpdir(), 'voxel-.mutate-p284-bak');
fs.mkdirSync(BAK, { recursive: true });
for (const k of Object.keys(FILES)) fs.writeFileSync(path.join(BAK, path.basename(FILES[k])), original[k]);

const MUTATIONS = [
  {
    id: 'M1', file: 'mac', expectSurvive: false,
    desc: 'attachTo 值域退回 [\\w]+（D-25 原状）',
    edits: [{ from: `const attachMatch = params.match(/attachTo\\s*=\\s*([\\w-]+)/);`,
              to:   `const attachMatch = params.match(/attachTo\\s*=\\s*([\\w]+)/);` }],
    expect: 'A1 / A3a / A3b / A3c 红',
  },
  {
    id: 'M2', file: 'js', expectSurvive: false,
    desc: '删掉 reserved.add(cam.attachTo)（引用空间不再占位）',
    edits: [{ from: `      if (cam.attachTo) reserved.add(cam.attachTo);\n`, to: `` }],
    expect: 'B1a / B1b / B1c 红',
  },
  {
    id: 'M3', file: 'js', expectSurvive: true,
    desc: '只删 reserved.add(cam.copyOf)（负控制：copyOf 另有 E1-5 防线）',
    edits: [{ from: `      if (cam.copyOf) reserved.add(cam.copyOf);\n`, to: `` }],
    expect: '全绿（预期存活）',
  },
  {
    id: 'M4', file: 'js', expectSurvive: false,
    desc: '同时删 reserved.add(cam.copyOf) 与 E1-5 改名块（两道防线全拆）',
    edits: [
      { from: `      if (cam.copyOf) reserved.add(cam.copyOf);\n`, to: `` },
      { from: `        if (!copyDeclared) {
          const imposter = this.findNode(mappedCopyOf);
          if (imposter) {
            const base = imposter.id;
            const renamed = claimId(base);   // usedIds 已含 base ⇒ 必得 base+'-d'+n
            imposter.id = renamed;
            console.warn(\`[CutPlayer] 导入告警：镜头副本 copyOf=\${cam.copyOf} 保留旧 id 撞上新生节点 \${base}，冒名节点已改名 \${renamed}，副本已按孤儿处理\`);
          }
        }
`, to: `` },
    ],
    expect: 'B2b 红',
  },
];

// 行尾换算：macro-system.js 为 CRLF，cut-player.js 为 LF（台架自身踩过 hit=0 的坑）
const nlOf = k => (original[k].includes('\r\n') ? '\r\n' : '\n');
const conv = (s, k) => s.replace(/\r?\n/g, nlOf(k));

const results = [];
for (const m of MUTATIONS) {
  let src = original[m.file];
  let noMatch = null;
  for (const [i, e] of m.edits.entries()) {
    const from = conv(e.from, m.file);
    const to = conv(e.to, m.file);
    const hit = src.split(from).length - 1;
    if (hit !== 1) { noMatch = { edit: i, hit }; break; }
    src = src.replace(from, to);
  }
  if (noMatch) { results.push({ id: m.id, desc: m.desc, status: 'NO_MATCH', ...noMatch }); continue; }

  fs.writeFileSync(FILES[m.file], src);
  const r = spawnSync(NODE, [PROBE], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  const out = (r.stdout || '');
  const mm = out.match(/通过\s*(\d+)\s*\/\s*失败\s*(\d+)/);
  const failN = mm ? Number(mm[2]) : null;
  const firstLine = (out.match(/^FAIL\s+.*$/m) || [''])[0].slice(0, 130);
  const killed = failN !== null && failN > 0;
  results.push({
    id: m.id, desc: m.desc, expect: m.expect,
    status: killed ? 'KILLED' : (failN === null ? 'NO_RESULT' : 'SURVIVED'),
    fail: failN, firstFailure: firstLine || null,
  });
  fs.writeFileSync(FILES[m.file], original[m.file]);
}

for (const k of Object.keys(FILES)) fs.writeFileSync(FILES[k], original[k]);
let restored = true;
for (const k of Object.keys(FILES)) {
  const same = fs.readFileSync(FILES[k], 'utf8') === fs.readFileSync(path.join(BAK, path.basename(FILES[k])), 'utf8');
  if (!same) restored = false;
}
fs.rmSync(BAK, { recursive: true, force: true });

// 判定：期望杀的必须 KILLED；期望存活的必须 SURVIVED
let bad = 0;
for (let i = 0; i < results.length; i++) {
  const r = results[i], wantSurvive = MUTATIONS[i].expectSurvive;
  const passOne = wantSurvive ? (r.status === 'SURVIVED') : (r.status === 'KILLED');
  r.verdict = passOne ? 'OK' : 'BAD';
  if (!passOne) bad++;
}
const killed = results.filter(r => r.status === 'KILLED').length;
console.log(JSON.stringify({ total: results.length, killed, bad, restored, results }, null, 2));
process.exit(bad === 0 && restored ? 0 : 1);
