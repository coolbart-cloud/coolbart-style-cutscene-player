import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';

function parseNBT(buf) {
  let p = 0;
  const readStr = () => { const n = buf.readUInt16BE(p); p += 2; const s = buf.toString('utf8', p, p + n); p += n; return s; };
  const readPayload = (type) => {
    switch (type) {
      case 1: return buf.readInt8(p++);
      case 2: { const v = buf.readInt16BE(p); p += 2; return v; }
      case 3: { const v = buf.readInt32BE(p); p += 4; return v; }
      case 4: { const v = buf.readBigInt64BE(p); p += 8; return v; }
      case 5: { const v = buf.readFloatBE(p); p += 4; return v; }
      case 6: { const v = buf.readDoubleBE(p); p += 8; return v; }
      case 7: { const n = buf.readInt32BE(p); p += 4; const v = buf.subarray(p, p + n); p += n; return v; }
      case 8: return readStr();
      case 9: {
        const et = buf.readUInt8(p++); const n = buf.readInt32BE(p); p += 4;
        const arr = []; for (let i = 0; i < n; i++) arr.push(readPayload(et)); return arr;
      }
      case 10: {
        const o = {};
        while (true) { const t = buf.readUInt8(p++); if (t === 0) break; const name = readStr(); o[name] = readPayload(t); }
        return o;
      }
      case 11: { const n = buf.readInt32BE(p); p += 4; const a = []; for (let i = 0; i < n; i++) { a.push(buf.readInt32BE(p)); p += 4; } return a; }
      case 12: { const n = buf.readInt32BE(p); p += 4; const a = []; for (let i = 0; i < n; i++) { a.push(buf.readBigInt64BE(p)); p += 8; } return a; }
      default: throw new Error('unknown tag ' + type + ' at ' + p);
    }
  };
  const rootType = buf.readUInt8(p++);
  const rootName = readStr();
  const root = readPayload(rootType);
  return { rootType, rootName, root };
}

function inspect(file) {
  const raw = fs.readFileSync(file);
  let buf = raw;
  if (raw[0] === 0x1f && raw[1] === 0x8b) buf = zlib.gunzipSync(raw);
  const { rootName, root } = parseNBT(buf);
  const res = { file: path.basename(file), fileBytes: raw.length, rootName };
  let d = root;
  if (root.Schematic) d = root.Schematic;
  if (root.Regions) d = root;
  if (d.Width != null && d.Height != null && d.Length != null) {
    res.format = d.BlockData ? 'sponge-schem' : 'legacy-schematic';
    res.size = { width: d.Width, height: d.Height, length: d.Length };
    res.volume = d.Width * d.Height * d.Length;
    if (d.BlockData) {
      res.paletteSize = d.Palette ? Object.keys(d.Palette).length : null;
      // varint decode
      const bd = d.BlockData; let idx = 0, count = 0, nonAir = 0; const freq = new Map();
      while (idx < bd.length) {
        let num = 0, shift = 0, byte;
        do { byte = bd[idx++]; num |= (byte & 0x7f) << shift; shift += 7; } while (byte & 0x80);
        count++; freq.set(num, (freq.get(num) || 0) + 1);
        const name = d.Palette ? Object.keys(d.Palette).find(k => d.Palette[k] === num) : '';
        if (name && !/^(air|cave_air|void_air)$/.test(name)) nonAir++;
      }
      res.storedCells = count; res.nonAirBlocks = nonAir; res.paletteTop = [...freq.entries()].slice(0, 0);
      res.occupancy = +(nonAir / res.volume).toFixed(3);
    } else if (d.Blocks) {
      res.storedCells = d.Blocks.length; let nonAir = 0; for (const b of d.Blocks) if (b !== 0) nonAir++;
      res.nonAirBlocks = nonAir; res.occupancy = +(nonAir / res.volume).toFixed(3);
    }
  } else if (d.Regions) {
    res.format = 'litematic';
    const regions = Object.entries(d.Regions).map(([name, r]) => {
      const sz = r.Size ? { x: Math.abs(r.Size.x), y: Math.abs(r.Size.y), z: Math.abs(r.Size.z) } : null;
      const vol = sz ? sz.x * sz.y * sz.z : 0;
      let nonAir = 0, paletteSize = 0;
      if (Array.isArray(r.BlockStatePalette)) {
        paletteSize = r.BlockStatePalette.length;
        const bits = Math.max(1, (paletteSize - 1).toString(2).length);
        const longs = r.BlockStates || [];
        const mask = (1n << BigInt(bits)) - 1n;
        for (let i = 0; i < vol; i++) {
          const bit = i * bits; const li = Math.floor(bit / 64); const off = bit % 64;
          let val = BigInt(longs[li] || 0n) >> BigInt(off);
          if (off + bits > 64 && li + 1 < longs.length) val |= BigInt(longs[li + 1]) << BigInt(64 - off);
          const pi = Number(val & mask);
          const entry = r.BlockStatePalette[pi];
          const nm = entry && entry.Name;
          if (nm && !/^(minecraft:)?(air|cave_air|void_air)$/.test(nm)) nonAir++;
        }
      }
      return { name, size: sz, volume: vol, paletteSize, nonAirBlocks: nonAir, occupancy: vol ? +(nonAir / vol).toFixed(3) : 0 };
    });
    res.regions = regions;
    res.volume = regions.reduce((s, r) => s + r.volume, 0);
    res.nonAirBlocks = regions.reduce((s, r) => s + r.nonAirBlocks, 0);
  }
  return res;
}

const dir = process.argv[2];
for (const f of fs.readdirSync(dir)) {
  if (!/\.(schematic|schem|litematic)$/i.test(f)) continue;
  try { console.log(JSON.stringify(inspect(path.join(dir, f)))); }
  catch (e) { console.log('ERROR', f, e.message); }
}