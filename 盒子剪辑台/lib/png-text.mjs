/**
 * png-text.mjs — PNG iTXt 文字块的注入与提取
 *
 * 契约：封装相关事项/14-工作项-截图打标与受控存储.md §4.6
 *   · 块类型 iTXt（不用 tEXt：tEXt 是 Latin-1，中文乱码）
 *   · 关键字 Title（文件名词干）与 Description（镜像同名 .txt 内容）
 *   · 注入位置：IHDR 之后、IDAT 之前
 *   · 零 npm 依赖：CRC 用 Node 内置 zlib.crc32（Node 22.2 起）
 *
 * PNG 分块布局（PNG 规范 §5）：
 *   签名 8 字节 | 块 = 长度(4BE) + 类型(4) + 数据(N) + CRC(4BE)
 *   CRC 覆盖「类型 + 数据」，不含长度。
 *
 * iTXt 块数据布局（PNG 规范 §11.3.4.2）：
 *   关键字(1-79 字节 Latin-1) 0x00
 *   压缩标志(1 字节) 压缩方法(1 字节)
 *   语言标(0+ 字节) 0x00
 *   译名关键字(0+ 字节 UTF-8) 0x00
 *   文本(0+ 字节 UTF-8)
 *   本实现写入时压缩标志取 0（不压缩），语言标与译名关键字取空。
 *   读取时兼容压缩标志 1（zlib 反解）。
 */
import zlib from 'node:zlib';

/** PNG 签名：89 50 4E 47 0D 0A 1A 0A */
export const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** 签名与 IHDR 校验。不是 PNG 时抛错。 */
export function assertPng(buf) {
  if (!Buffer.isBuffer(buf)) throw new Error('PNG 入参不是 Buffer');
  if (buf.length < 8 + 25) throw new Error('PNG 过短');
  if (!buf.slice(0, 8).equals(PNG_SIG)) throw new Error('PNG 签名无效');
  const chunks = parseChunks(buf);
  if (!chunks.length || chunks[0].type !== 'IHDR') throw new Error('PNG 首块不是 IHDR');
  return chunks;
}

/**
 * 解析 PNG 全部块。
 * 返回 [{ type, data, crc, start, end }]。end 是块结束的下一字节偏移。
 */
export function parseChunks(buf) {
  if (buf.length < 8 || !buf.slice(0, 8).equals(PNG_SIG)) {
    throw new Error('不是 PNG：签名无效');
  }
  const chunks = [];
  let off = 8;
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.slice(off + 4, off + 8).toString('latin1');
    const dataStart = off + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) {
      throw new Error(`PNG 块 ${type} 声明长度越界（文件被截断？）`);
    }
    chunks.push({
      type,
      data: buf.slice(dataStart, dataEnd),
      crc: buf.readUInt32BE(dataEnd),
      start: off,
      end: dataEnd + 4,
    });
    off = dataEnd + 4;
    if (type === 'IEND') break;
  }
  return chunks;
}

/** 逐块复算 CRC。返回 { ok, bad: [类型...] }。 */
export function verifyChunkCrcs(buf) {
  const bad = [];
  for (const c of parseChunks(buf)) {
    const calc = zlib.crc32(Buffer.concat([Buffer.from(c.type, 'latin1'), c.data])) >>> 0;
    if (calc !== c.crc) bad.push(c.type);
  }
  return { ok: bad.length === 0, bad };
}

/** 构造一个完整块（长度 + 类型 + 数据 + CRC）。 */
function buildChunk(type, data) {
  const typeBuf = Buffer.from(type, 'latin1');
  const crc = zlib.crc32(Buffer.concat([typeBuf, data])) >>> 0;
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  typeBuf.copy(out, 4);
  data.copy(out, 8);
  out.writeUInt32BE(crc, 8 + data.length);
  return out;
}

/** 构造 iTXt 块数据。keyword 走 Latin-1，text 走 UTF-8。 */
function buildITXtData(keyword, text) {
  const kw = Buffer.from(String(keyword), 'latin1');
  if (kw.length < 1 || kw.length > 79) {
    throw new Error(`iTXt 关键字长度必须 1-79 字节，收到 ${kw.length}`);
  }
  if (kw.includes(0)) throw new Error('iTXt 关键字不得含空字节');
  const txt = Buffer.from(String(text == null ? '' : text), 'utf8');
  // 关键字 NUL 标志 方法 语言标NUL 译名NUL 文本
  return Buffer.concat([kw, Buffer.from([0, 0, 0, 0, 0]), txt]);
}

/** 解析 iTXt 块数据。兼容压缩标志 1。 */
function parseITXtData(data) {
  const kwEnd = data.indexOf(0);
  if (kwEnd < 0) throw new Error('iTXt 缺关键字终止符');
  const keyword = data.slice(0, kwEnd).toString('latin1');
  let p = kwEnd + 1;
  if (p + 2 > data.length) throw new Error('iTXt 数据过短');
  const flag = data[p];
  const method = data[p + 1];
  p += 2;
  const langEnd = data.indexOf(0, p);
  if (langEnd < 0) throw new Error('iTXt 缺语言标终止符');
  const lang = data.slice(p, langEnd).toString('latin1');
  p = langEnd + 1;
  const tkEnd = data.indexOf(0, p);
  if (tkEnd < 0) throw new Error('iTXt 缺译名终止符');
  const transkey = data.slice(p, tkEnd).toString('utf8');
  p = tkEnd + 1;
  let text;
  if (flag === 1) {
    if (method !== 0) throw new Error(`iTXt 压缩方法 ${method} 未定义`);
    text = zlib.inflateSync(data.slice(p)).toString('utf8');
  } else {
    text = data.slice(p).toString('utf8');
  }
  return { keyword, flag, method, lang, transkey, text };
}

/**
 * 注入 iTXt 块。
 * @param {Buffer} pngBuf 原始 PNG
 * @param {object|Array<{keyword,text}>} entries 关键字到文本的映射，或数组
 * @returns {Buffer} 新 PNG。IHDR 之后、IDAT 之前插入。同关键字的旧 iTXt 被替换。
 */
export function injectITXt(pngBuf, entries) {
  const list = Array.isArray(entries)
    ? entries.map((e) => ({ keyword: e.keyword, text: e.text }))
    : Object.entries(entries).map(([keyword, text]) => ({ keyword, text }));
  if (!list.length) throw new Error('injectITXt 未给出任何关键字');

  const chunks = assertPng(pngBuf);
  const newKeywords = new Set(list.map((e) => e.keyword));

  // 同关键字的旧 iTXt 移除（先解析一遍取关键字，坏块直接抛错，不静默吞）
  const kept = chunks.filter((c) => {
    if (c.type !== 'iTXt') return true;
    return !newKeywords.has(parseITXtData(c.data).keyword);
  });

  const parts = [PNG_SIG];
  let inserted = false;
  for (const c of kept) {
    parts.push(buildChunk(c.type, c.data));
    if (c.type === 'IHDR' && !inserted) {
      for (const e of list) parts.push(buildChunk('iTXt', buildITXtData(e.keyword, e.text)));
      inserted = true;
    }
  }
  if (!inserted) throw new Error('PNG 缺 IHDR 块，无法定位注入位置');
  return Buffer.concat(parts);
}

/**
 * 提取全部 iTXt 块。
 * @returns {Array<{keyword, text, flag, lang, transkey}>}
 */
export function extractITXt(pngBuf) {
  const out = [];
  for (const c of parseChunks(pngBuf)) {
    if (c.type === 'iTXt') out.push(parseITXtData(c.data));
  }
  return out;
}

/**
 * 剥掉全部 iTXt 块。用于往返验证：
 * stripITXt(injectITXt(png, e)) 必须与原 png 逐字节相同。
 */
export function stripITXt(pngBuf) {
  const chunks = parseChunks(pngBuf);
  return Buffer.concat([
    PNG_SIG,
    ...chunks.filter((c) => c.type !== 'iTXt').map((c) => buildChunk(c.type, c.data)),
  ]);
}

/** 把 PNG 还原成完整结构报告（测试与故障定位用）。 */
export function describePng(pngBuf) {
  const chunks = parseChunks(pngBuf);
  return {
    bytes: pngBuf.length,
    chunks: chunks.map((c) => `${c.type}(${c.data.length})`),
    crc: verifyChunkCrcs(pngBuf),
    itxt: extractITXt(pngBuf).map((t) => ({ keyword: t.keyword, textLen: Buffer.byteLength(t.text, 'utf8') })),
  };
}
