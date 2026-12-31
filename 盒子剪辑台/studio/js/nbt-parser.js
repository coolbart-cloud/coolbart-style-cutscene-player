/**
 * 轻量 NBT 解析器（Named Binary Tag）
 * 专为 Minecraft .schematic 格式设计，无外部依赖
 *
 * 支持标签类型：
 * 0=End, 1=Byte, 2=Short, 3=Int, 4=Long, 5=Float, 6=Double,
 * 7=ByteArray, 8=String, 9=List, 10=Compound, 11=IntArray, 12=LongArray
 *
 * 支持 gzip 压缩输入（使用浏览器原生 DecompressionStream）
 */

/* ============================================
   gzip 解压
   ============================================ */

/**
 * 检测数据是否为 gzip 压缩（魔数 0x1F 0x8B）
 */
export function isGzip(data) {
  return data.length >= 2 && data[0] === 0x1f && data[1] === 0x8b;
}

/**
 * gzip 解压（浏览器原生 DecompressionStream）
 * @param {Uint8Array} data
 * @returns {Promise<Uint8Array>}
 */
export async function gunzip(data) {
  if (!isGzip(data)) return data;
  const stream = new DecompressionStream('gzip');
  const writer = stream.writable.getWriter();
  writer.write(data);
  writer.close();
  const reader = stream.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

/* ============================================
   NBT 读取器
   ============================================ */

class NBTReader {
  constructor(data) {
    this.data = data;
    this.offset = 0;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this._path = []; // 用于错误定位
  }

  _check(bytes, label) {
    if (this.offset + bytes > this.data.length) {
      throw new Error('NBT解析越界: 在读取 ' + label + ' 时需要 ' + bytes + ' 字节，但当前 offset=' + this.offset + '，文件总长=' + this.data.length + '。可能是文件损坏或格式不正确。路径: ' + (this._path.join('.') || 'root'));
    }
  }

  _pushPath(name) { this._path.push(name); }
  _popPath() { this._path.pop(); }

  readByte() {
    this._check(1, 'Byte');
    return this.view.getInt8(this.offset++);
  }

  readUnsignedByte() {
    this._check(1, 'UnsignedByte');
    return this.view.getUint8(this.offset++);
  }

  readShort() {
    this._check(2, 'Short');
    const v = this.view.getInt16(this.offset, false);
    this.offset += 2;
    return v;
  }

  readInt() {
    this._check(4, 'Int');
    const v = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return v;
  }

  readLong() {
    this._check(8, 'Long');
    const high = this.view.getInt32(this.offset, false);
    const low = this.view.getUint32(this.offset + 4, false);
    this.offset += 8;
    return high * 0x100000000 + low;
  }

  /** 64 位原样读取（BigInt）：LongArray 位解包不能经过 Number，超过 2^53 会丢精度 */
  readLongBigInt() {
    this._check(8, 'Long');
    const high = this.view.getInt32(this.offset, false);
    const low = this.view.getUint32(this.offset + 4, false);
    this.offset += 8;
    return (BigInt(high) << 32n) | BigInt(low);
  }

  readFloat() {
    this._check(4, 'Float');
    const v = this.view.getFloat32(this.offset, false);
    this.offset += 4;
    return v;
  }

  readDouble() {
    this._check(8, 'Double');
    const v = this.view.getFloat64(this.offset, false);
    this.offset += 8;
    return v;
  }

  readByteArray() {
    const length = this.readInt();
    if (length < 0) throw new Error('NBT解析错误: ByteArray长度为负数(' + length + ')');
    this._check(length, 'ByteArray');
    const arr = new Int8Array(this.data.buffer, this.data.byteOffset + this.offset, length);
    this.offset += length;
    return arr;
  }

  readString() {
    const length = this.readShort();
    if (length < 0) throw new Error('NBT解析错误: String长度为负数(' + length + ')');
    this._check(length, 'String');
    const bytes = this.data.slice(this.offset, this.offset + length);
    this.offset += length;
    return new TextDecoder('utf-8').decode(bytes);
  }

  readList() {
    const tagType = this.readUnsignedByte();
    const length = this.readInt();
    if (length < 0) throw new Error('NBT解析错误: List长度为负数(' + length + ')');
    if (length > 1000000) throw new Error('NBT解析错误: List长度过大(' + length + ')，可能是文件损坏');
    const list = [];
    for (let i = 0; i < length; i++) {
      this._pushPath('[' + i + ']');
      list.push(this.readTagPayload(tagType));
      this._popPath();
    }
    return { tagType, value: list };
  }

  readCompound() {
    const obj = {};
    let count = 0;
    while (true) {
      if (this.offset >= this.data.length) {
        throw new Error('NBT解析错误: Compound在遇到TAG_End前到达文件末尾，已读取' + count + '个字段。路径: ' + (this._path.join('.') || 'root'));
      }
      const tagType = this.readUnsignedByte();
      if (tagType === 0) break;
      const name = this.readString();
      this._pushPath(name);
      obj[name] = this.readTagPayload(tagType);
      this._popPath();
      count++;
      if (count > 10000) throw new Error('NBT解析错误: Compound字段数超过10000，可能是无限循环');
    }
    return obj;
  }

  readIntArray() {
    const length = this.readInt();
    if (length < 0) throw new Error('NBT解析错误: IntArray长度为负数(' + length + ')');
    this._check(length * 4, 'IntArray');
    const arr = new Int32Array(length);
    for (let i = 0; i < length; i++) {
      arr[i] = this.readInt();
    }
    return arr;
  }

  readLongArray() {
    const length = this.readInt();
    if (length < 0) throw new Error('NBT解析错误: LongArray长度为负数(' + length + ')');
    this._check(length * 8, 'LongArray');
    const arr = [];
    for (let i = 0; i < length; i++) {
      // BlockStates 等位压缩数据必须保留全部 64 位（Number 超过 2^53 丢精度）
      arr.push(this.readLongBigInt());
    }
    return arr;
  }

  readTagPayload(tagType) {
    switch (tagType) {
      case 1: return this.readByte();
      case 2: return this.readShort();
      case 3: return this.readInt();
      case 4: return this.readLong();
      case 5: return this.readFloat();
      case 6: return this.readDouble();
      case 7: return this.readByteArray();
      case 8: return this.readString();
      case 9: return this.readList();
      case 10: return this.readCompound();
      case 11: return this.readIntArray();
      case 12: return this.readLongArray();
      default: throw new Error(`未知 NBT 标签类型: ${tagType} at offset ${this.offset}`);
    }
  }

  readRoot() {
    const tagType = this.readUnsignedByte();
    if (tagType !== 10) {
      throw new Error(`NBT 根标签必须是 Compound(10)，实际为 ${tagType}`);
    }
    const name = this.readString(); // 根标签名（通常为空或"Schematic"）
    const value = this.readCompound();
    return { name, value };
  }
}

/* ============================================
   公开 API
   ============================================ */

/**
 * 解析 NBT 数据（自动检测 gzip）
 * @param {Uint8Array|ArrayBuffer} data
 * @returns {Promise<{name: string, value: object}>}
 */
export async function parseNBT(data) {
  let uint8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  uint8 = await gunzip(uint8);
  const reader = new NBTReader(uint8);
  return reader.readRoot();
}

/**
 * 同步解析未压缩的 NBT 数据
 * @param {Uint8Array} data
 * @returns {{name: string, value: object}}
 */
export function parseNBTSync(data) {
  const reader = new NBTReader(data);
  return reader.readRoot();
}
