/**
 * pngdiff.cjs — PNG 像素级比对（零依赖，Node 内置 zlib）
 *
 * 存在理由：F12 端到端第一/二版用「整图 md5 不同 ⇒ 画面变了」做判据，
 *   实测发现**同一画面**（DOM 状态逐项相同）两次截图的 md5 也可能不同
 *   （PNG deflate 压缩流非确定 ⇒ 字节差 3 字节，len 845858 vs 845861）
 *   ⇒ md5 判据同时有**假绿**（别的无关东西变了它也变）与**假红**（同画面重编码它也变）风险。
 *
 * 本模块做**像素级**比对：解码 + 逆滤波 → 统计
 *   · diffPixels 有差异的像素数
 *   · maxChannelDiff 单通道最大差
 *   · bbox 差异包围盒（能回答"差异集中在哪个区域"）
 * 这样才能把"UI 文字变了"与"3D 画面变了"区分开。
 *
 * 仅支持 8bit、colorType 0/2/3/4/6（Chromium 截图输出即ct2 或 ct6）。
 */
const zlib = require('node:zlib');
const fs = require('node:fs');

function decode(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not png');
  let off = 8, w = 0, h = 0, bd = 0, ct = 0, interlace = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.slice(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      bd = data[8]; ct = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (bd !== 8) throw new Error('only 8bit supported, got ' + bd);
  if (interlace !== 0) throw new Error('interlaced not supported');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct];
  if (!channels) throw new Error('bad colorType ' + ct);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  return { w, h, ct, channels, raw };
}

function unfilter({ w, h, channels: bpp, raw }) {
  const stride = w * bpp;
  const out = Buffer.alloc(h * stride);
  let pos = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[pos++];
    const line = raw.slice(pos, pos + stride); pos += stride;
    const ro = y * stride;
    const po = ro - stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[ro + x - bpp] : 0;
      const b = y > 0 ? out[po + x] : 0;
      const c = (x >= bpp && y > 0) ? out[po + x - bpp] : 0;
      let v = line[x];
      switch (f) {
        case 0: break;
        case 1: v = (v + a) & 255; break;
        case 2: v = (v + b) & 255; break;
        case 3: v = (v + ((a + b) >> 1)) & 255; break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          v = (v + (pa <= pb && pa <= pc ? a : (pb <= pc ? b : c))) & 255;
          break;
        }
        default: throw new Error('bad filter ' + f);
      }
      out[ro + x] = v;
    }
  }
  return out;
}

/** 解码成 {w,h,channels,px(Buffer)} */
function pixels(buf) {
  const d = decode(buf);
  return { w: d.w, h: d.h, channels: d.channels, px: unfilter(d) };
}

/**
 * 像素级比对
 * @param {Buffer} bufA @param {Buffer} bufB
 * @param {number} tol 通道容差（<=tol 视为相同）
 * @returns {object} {equal, diffPixels, totalPixels, diffRatio, maxChannelDiff, bbox}
 */
function diff(bufA, bufB, tol = 0) {
  const A = pixels(bufA), B = pixels(bufB);
  if (A.w !== B.w || A.h !== B.h) {
    return { equal: false, sizeMismatch: true, aSize: [A.w, A.h], bSize: [B.w, B.h] };
  }
  const n = A.w * A.h;
  let diffPixels = 0, maxDiff = 0;
  let minX = 1e9, minY = 1e9, maxX = -1, maxY = -1;
  for (let y = 0; y < A.h; y++) {
    for (let x = 0; x < A.w; x++) {
      const i = (y * A.w + x) * A.channels;
      let bad = false;
      for (let c = 0; c < A.channels; c++) {
        const dv = Math.abs(A.px[i + c] - B.px[i + c]);
        if (dv > maxDiff) maxDiff = dv;
        if (dv > tol) { bad = true; }
      }
      if (bad) {
        diffPixels++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  return {
    equal: diffPixels === 0,
    sizeMismatch: false,
    w: A.w, h: A.h,
    totalPixels: n,
    diffPixels,
    diffRatio: +(diffPixels / n).toExponential(4),
    maxChannelDiff: maxDiff,
    bbox: diffPixels ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null,
  };
}

/** 只比对某个矩形区域（用于把"左侧栏"与"主画面 3D 区"分开判） */
function diffRegion(bufA, bufB, rx, ry, rw, rh, tol = 0) {
  const A = pixels(bufA), B = pixels(bufB);
  const x0 = Math.max(0, rx), y0 = Math.max(0, ry);
  const x1 = Math.min(A.w, rx + rw), y1 = Math.min(A.h, ry + rh);
  let diffPixels = 0, maxDiff = 0;
  const total = Math.max(0, (x1 - x0)) * Math.max(0, (y1 - y0));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * A.w + x) * A.channels;
      let bad = false;
      for (let c = 0; c < A.channels; c++) {
        const dv = Math.abs(A.px[i + c] - B.px[i + c]);
        if (dv > maxDiff) maxDiff = dv;
        if (dv > tol) bad = true;
      }
      if (bad) diffPixels++;
    }
  }
  return { region: [x0, y0, x1 - x0, y1 - y0], totalPixels: total, diffPixels,
           diffRatio: total ? +(diffPixels / total).toExponential(4) : 0,
           maxChannelDiff: maxDiff, equal: diffPixels === 0 };
}

module.exports = { pixels, diff, diffRegion };

if (require.main === module) {
  const [, , fa, fb, tolArg] = process.argv;
  if (!fa || !fb) { console.error('usage: node pngdiff.cjs a.png b.png [tol]'); process.exit(2); }
  const tol = tolArg ? Number(tolArg) : 0;
  console.log(JSON.stringify(diff(fs.readFileSync(fa), fs.readFileSync(fb), tol), null, 1));
}