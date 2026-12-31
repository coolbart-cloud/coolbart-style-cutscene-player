/**
 * shot-store.mjs — 截图三件套的受控落盘
 *
 * 契约：封装相关事项/14-工作项-截图打标与受控存储.md §4
 *   §4.1 受控目录 盒子剪辑台/截图库/ 平铺
 *   §4.2 文件名   <动作名>_<kind>_<序号>.png，序号按「动作名+kind」组合递增
 *   §4.3 sidecar  同名 .json，十字段
 *   §4.5 自由文本槽 同名 .txt，UTF-8 无 BOM，LF 换行，空则 0 字节
 *   §4.6 PNG 文字元数据 iTXt 的 Title=词干、Description=镜像 .txt
 *
 * 落盘物是三件套：.png + .json + .txt，同一词干。
 */
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { injectITXt, extractITXt, assertPng } from './png-text.mjs?v=202612292140';

const HERE = dirname(fileURLToPath(import.meta.url));

/** 受控目录。用 HERE 不用 process.cwd()：截图库归属工具本体，不随启动目录漂。 */
export const SHOT_DIR = join(HERE, '..', '截图库');

/** kind 的封闭取值（§4.2）。顺序即首中尾的语义序。 */
export const KINDS = ['首帧', '中段', '尾帧'];

/** 造一个带状态码的错误，server 据此回非 200。 */
function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

/**
 * 文件名清洗（§4.2）。
 *   Windows 非法字符 \ / : * ? " < > | 替换为 _
 *   首尾空白「区段」各替换为一个 _
 *   动作名为空时取 未命名
 */
export function sanitizeName(raw) {
  if (raw == null) return '未命名';
  let s = String(raw).replace(/[\\/:*?"<>|]/g, '_');
  s = s.replace(/^\s+/, '_').replace(/\s+$/, '_');
  if (!s) return '未命名';
  return s;
}

/** 序号格式：至少三位十进制，超出不截断。 */
export function formatSeq(n) {
  return String(n).padStart(3, '0');
}

/**
 * 查「动作名 + kind」组合的现有最大序号，加一（§4.2）。
 * 只认 <动作名>_<kind>_NNN.png 三段式，不认其它后缀。
 */
export async function allocateSeq(actionName, kind) {
  let entries;
  try {
    entries = await readdir(SHOT_DIR);
  } catch {
    return 1;
  }
  const prefix = `${actionName}_${kind}_`;
  let max = 0;
  for (const f of entries) {
    if (!f.endsWith('.png') || !f.startsWith(prefix)) continue;
    const mid = f.slice(prefix.length, f.length - 4);
    if (/^\d+$/.test(mid)) {
      const n = parseInt(mid, 10);
      if (n > max) max = n;
    }
  }
  return max + 1;
}

/** 取 PNG 编码数据。接受 dataURL 前缀，也接受裸 base64。 */
function decodePngField(png) {
  if (typeof png !== 'string' || !png) throw httpError(400, '缺少 png 字段');
  const b64 = png.replace(/^data:[^;,]*;base64,/i, '');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw httpError(400, 'png base64 解码为空');
  try {
    assertPng(buf);
  } catch (e) {
    throw httpError(400, `PNG 无效：${e.message}`);
  }
  return buf;
}

/** 文本规范化：换行统一 LF（§4.5）。 */
function normalizeText(text) {
  if (text == null) return '';
  return String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * 落一个三件套。
 * @param {{ png: string, metadata?: object, text?: string, resolveText?: Function }} input
 *   png          dataURL 前缀 + base64，或裸 base64
 *   metadata     14 §4.3 的字段来源。必填 actionName 与 kind
 *   text         自由文本槽内容。给了就用，记 autoReverse='manual'
 *   resolveText  可选回调 ({actionName, actionType, characterId, kind, seq, dur, stem}) => {text, status}。
 *                在 seq 分配之后调用。服务端用它生成帧行（17 §4.7 第 3 至 5 步）。
 * @returns {Promise<object>} 落盘结果
 */
export async function saveShot(input) {
  const body = input || {};
  const meta = body.metadata || {};
  const kind = String(meta.kind == null ? '' : meta.kind);
  if (!KINDS.includes(kind)) {
    throw httpError(400, `kind 必须是 ${KINDS.join(' / ')} 之一，收到「${kind || '(空)'}」`);
  }

  const actionName = sanitizeName(meta.actionName);
  const actionType = String(meta.actionType == null ? '' : meta.actionType).trim();
  const characterId = String(meta.characterId == null ? '' : meta.characterId);
  const labelOriginal = String(
    meta.labelOriginal == null
      ? (meta.actionName == null ? '' : meta.actionName)
      : meta.labelOriginal
  );

  // 剧本碎片编号（scriptChunkId）：同一张卡的首/中/尾三张独立图片共用同一个编号。
  // 来源必须是宏语言解析结果，不硬编码。代码现状（见 macro-system.js:751 nid= 序列化、
  // cut-player.js:885 节点 id 生成、frame-line.mjs 精确通道）里，唯一稳定的「一个动作=剧本一行」
  // 主键就是 nodeId（宏文本里的 `nid=`）。宏行首的 `N:` 是秒级时间，不是镜头号；代码中不存在
  // 独立的 shotNo 字段。因此 scriptChunkId 缺省取 nodeId —— 三次独立 POST /api/shot-save
  // （首/中/尾）只要绑同一节点，编号必然一致。调用方可显式传 meta.scriptChunkId 覆盖。
  const scriptChunkId = String(
    meta.scriptChunkId == null
      ? (meta.nodeId == null ? '' : meta.nodeId)
      : meta.scriptChunkId
  ).trim();
  const pngBuf = decodePngField(body.png);

  const seq = await allocateSeq(actionName, kind);
  // 命名规则：优先用客户端传的 customStem（批量导出时按新命名规则生成）
  // 否则用原来的格式：actionName_kind_seq
  const customStem = String(meta.customStem || '').trim();
  const stem = customStem || `${actionName}_${kind}_${formatSeq(seq)}`;

  const duration = Number(meta.duration);
  const dur = Number.isFinite(duration) && duration >= 0 ? duration : 0;

  // §4.3 playbackTime：首帧取 0，尾帧取 duration，中段取 duration / 2
  let playbackTime = Number(meta.playbackTime);
  if (!Number.isFinite(playbackTime)) {
    playbackTime = kind === '首帧' ? 0 : kind === '尾帧' ? dur : dur / 2;
  }

  // 自由文本槽内容的确定顺序（14 §4.5.1）：
  //   1. 调用方显式给 text → 用它，记 manual
  //   2. 调用方注入 resolveText → 由它生成帧行，记 ok 或 14 §4.3 的具体失败值
  //   3. 都没有 → 空文件，记 no-macro
  // resolveText 必须在 seq 分配之后调用：帧行里的序号就是本次落盘的序号。
  // nodeId 随回调下行（第 30 轮 N-32）：它是抽行的第一定位键，缺值时调用方退回名字通道。
  let text = '';
  let autoReverse = 'no-macro';
  const explicitText = normalizeText(body.text);
  if (explicitText) {
    text = explicitText;
    autoReverse = 'manual';
  } else if (typeof body.resolveText === 'function') {
    try {
      const r = await body.resolveText({
        actionName, actionType, characterId, kind, seq, dur, stem,
        nodeId: String(meta.nodeId == null ? '' : meta.nodeId),
      });
      text = normalizeText(r && r.text);
      autoReverse = (r && r.status) || (text ? 'ok' : 'no-line');
    } catch (e) {
      text = '';
      autoReverse = 'error';
      console.error('[shot-save] 帧行生成失败:', e && e.message ? e.message : e);
    }
  }

  // §4.6 iTXt：Title=词干，Description=镜像 .txt；另加 ScriptChunkId=剧本碎片编号（三帧共用）。
  // 不改动 Title/Description 既定语义；ScriptChunkId 为空时不写入该关键字（避免旧截图被注入空值）。
  // 工作项16：时间轴元数据（对齐 ComfyUI 节点参数命名）
  const itxtEntries = { Title: stem, Description: text };
  if (scriptChunkId) itxtEntries.ScriptChunkId = scriptChunkId;
  // 时间轴键：有值才写，避免空值污染
  const shotIndex = Number(meta.shotIndex);
  if (Number.isFinite(shotIndex) && shotIndex > 0) itxtEntries.ShotIndex = String(shotIndex);
  const shotStart = Number(meta.shotStart);
  if (Number.isFinite(shotStart)) itxtEntries.ShotStart = String(shotStart);
  const shotDuration = Number(meta.shotDuration);
  if (Number.isFinite(shotDuration) && shotDuration > 0) itxtEntries.ShotDuration = String(shotDuration);
  if (meta.frameRole) itxtEntries.FrameRole = String(meta.frameRole);
  if (meta.shotKind) itxtEntries.ShotKind = String(meta.shotKind);

  // 工作项16：统一 ComfyUI 字段映射说明（所有图片共用，方便未来信息分流）
  itxtEntries.ComfyUIMapping = [
    'ShotIndex → Kling storyboard_N / Vidu 第N段（镜头顺序）',
    'ShotStart → MiniMax frame_idx ÷ 24 = 开始秒数（时间锚点）',
    'ShotDuration → Kling storyboard_N_duration / Vidu duration{i}（每段时长）',
    'FrameRole=start → Kling start_frame / Vidu start_image（首帧）',
    'FrameRole=end → Kling end_frame / Vidu end_image{i}（尾帧，FFLF模式配对）',
    'Description【动作】行 → Kling storyboard_N_prompt / Vidu prompt{i}（动作提示词）',
    'Description【台词】行 → 语音合成节点 / 字幕轨道（台词）',
  ].join('\n');

  const pngOut = injectITXt(pngBuf, itxtEntries);

  const coverage = meta.coverage || {};
  const sidecar = {
    actionName,
    actionType,
    kind,
    seq,
    nodeId: String(meta.nodeId == null ? '' : meta.nodeId),
    scriptChunkId,
    characterId,
    playbackTime,
    capturedAt: String(meta.capturedAt || new Date().toISOString()),
    duration: dur,
    coverage: {
      camLane: String(coverage.camLane || '自由'),
      charLane: String(coverage.charLane || '人物A'),
    },
    sourcePage: String(meta.sourcePage == null ? '' : meta.sourcePage),
    labelOriginal,
    autoReverse,
    subjectKind: String(meta.subjectKind || 'action'),   // 31 §6.4: 'shot' | 'action' | 'imported'
    copyId: String(meta.copyId || ''),                    // 31 §6.4: shot 时写副本 id
    // ★ Wave1A·B-P0 修复：配方/汇流组归档三键（批量导出多张机位卡后可反查每张图归属哪个配方/汇流组）。
    //   客户端批量导出时从 cam.recipe / cam.convergeId 取值随 meta 传入；无值时空串兜底，
    //   与 copyId 同款（sidecar 读回 { ...obj } 展开，新字段天然向前兼容）。
    //   recipeName 暂存 recipe id 字符串，后续可由 recipeIdToChinese 映射补中文名。
    recipeId: String(meta.recipeId || ''),
    convergeId: String(meta.convergeId || ''),
    recipeName: String(meta.recipeName || ''),
  };

  await mkdir(SHOT_DIR, { recursive: true });
  await writeFile(join(SHOT_DIR, `${stem}.png`), pngOut);
  await writeFile(join(SHOT_DIR, `${stem}.json`), JSON.stringify(sidecar, null, 2), 'utf8');
  // 空文本写 0 字节文件（§4.5：空文件长度为 0 字节）
  await writeFile(join(SHOT_DIR, `${stem}.txt`), text, 'utf8');

  return {
    ok: true,
    stem,
    seq,
    autoReverse,
    file: `${stem}.png`,
    metaFile: `${stem}.json`,
    textFile: `${stem}.txt`,
    bytes: pngOut.length,
    shotDir: SHOT_DIR,
    itxt: extractITXt(pngOut).map((t) => ({ keyword: t.keyword, textLen: Buffer.byteLength(t.text, 'utf8') })),
  };
}

/**
 * 索引：读回全部 sidecar，补 file 与 textFile 两字段（§6 阶段二第 3 步）。
 * 排序：动作名升序 → kind 按 首/中/尾 → 序号升序。
 * 目录不存在或为空时返回空数组。
 */
export async function buildShotIndex() {
  let entries;
  try {
    entries = await readdir(SHOT_DIR);
  } catch {
    return [];
  }
  const jsonNames = entries.filter((f) => f.endsWith('.json'));
  const out = [];
  for (const f of jsonNames) {
    const stem = f.slice(0, -5);
    try {
      const raw = await readFile(join(SHOT_DIR, f), 'utf8');
      const obj = JSON.parse(raw);
      out.push({ ...obj, subjectKind: obj.subjectKind || 'action', copyId: obj.copyId || '', file: `${stem}.png`, textFile: `${stem}.txt` });
    } catch {
      // 坏 sidecar 跳过，不拖垮整个索引
    }
  }
  out.sort((a, b) => {
    const an = String(a.actionName || '');
    const bn = String(b.actionName || '');
    if (an !== bn) return an < bn ? -1 : 1;
    const ak = KINDS.indexOf(a.kind);
    const bk = KINDS.indexOf(b.kind);
    if (ak !== bk) return ak - bk;
    return (Number(a.seq) || 0) - (Number(b.seq) || 0);
  });
  return out;
}
