// ====== NBT 二进制解析与序列化 ======
console.log('[nbt.js] v20260782 loaded');
const TAG_End = 0, TAG_Byte = 1, TAG_Short = 2, TAG_Int = 3, TAG_Long = 4, TAG_Float = 5, TAG_Double = 6, TAG_Byte_Array = 7, TAG_String = 8, TAG_List = 9, TAG_Compound = 10, TAG_Int_Array = 11, TAG_Long_Array = 12;

class NBTReader {
  constructor(buf) {
    let ab = buf;
    if (buf instanceof Uint8Array) ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    else if (Object.prototype.toString.call(buf) === '[object ArrayBuffer]') ab = buf;
    else if (buf instanceof DataView) ab = buf.buffer;
    else ab = new Uint8Array(buf).buffer;
    this.dv = new DataView(ab);
    this.pos = 0;
  }
  readByte() { return this.dv.getInt8(this.pos++); }
  readUByte() { return this.dv.getUint8(this.pos++); }
  readShort() { const v = this.dv.getInt16(this.pos); this.pos += 2; return v; }
  readUShort() { const v = this.dv.getUint16(this.pos); this.pos += 2; return v; }
  readInt() { const v = this.dv.getInt32(this.pos); this.pos += 4; return v; }
  readLong() { const v = Number(this.dv.getBigInt64(this.pos)); this.pos += 8; return v; }
  readFloat() { const v = this.dv.getFloat32(this.pos); this.pos += 4; return v; }
  readDouble() { const v = this.dv.getFloat64(this.pos); this.pos += 8; return v; }
  readString() {
    const len = this.readUShort();
    const bytes = new Uint8Array(this.dv.buffer, this.pos, len);
    this.pos += len;
    return new TextDecoder().decode(bytes);
  }
  readByteArray() { const len = this.readInt(); const arr = new Int8Array(this.dv.buffer, this.pos, len); this.pos += len; return Array.from(arr); }
  readIntArray() { const len = this.readInt(); const arr = []; for (let i = 0; i < len; i++) arr.push(this.readInt()); return arr; }
  readLongArray() { const len = this.readInt(); const arr = []; for (let i = 0; i < len; i++) arr.push(this.readLong()); return arr; }

  readTag() {
    const type = this.readUByte();
    if (type === TAG_End) return null;
    const name = this.readString();
    return { type, name, value: this.readPayload(type) };
  }

  readPayload(type) {
    switch (type) {
      case TAG_Byte: return this.readByte();
      case TAG_Short: return this.readShort();
      case TAG_Int: return this.readInt();
      case TAG_Long: return this.readLong();
      case TAG_Float: return this.readFloat();
      case TAG_Double: return this.readDouble();
      case TAG_Byte_Array: return this.readByteArray();
      case TAG_String: return this.readString();
      case TAG_Int_Array: return this.readIntArray();
      case TAG_Long_Array: return this.readLongArray();
      case TAG_List: {
        const elemType = this.readUByte();
        const len = this.readInt();
        const list = [];
        for (let i = 0; i < len; i++) list.push(this.readPayload(elemType));
        return { elemType, list };
      }
      case TAG_Compound: {
        const map = {};
        while (true) {
          const tag = this.readTag();
          if (tag === null) break;
          map[tag.name] = tag;
        }
        return map;
      }
      default: return null;
    }
  }

  readRoot() {
    const type = this.readUByte();
    if (type !== TAG_Compound) throw new Error('NBT root must be TAG_Compound');
    const name = this.readString();
    const map = {};
    while (true) {
      const tag = this.readTag();
      if (tag === null) break;
      map[tag.name] = tag;
    }
    return { name, map };
  }

  static decompress(buf) {
    try {
      const arr = new Uint8Array(buf);
      if (arr[0] === 0x1f && arr[1] === 0x8b) {
        const ds = new DecompressionStream('gzip');
        const stream = new Response(new ReadableStream({
          start(ctrl) { ctrl.enqueue(arr); ctrl.close(); }
        })).body.pipeThrough(ds);
        return new Response(stream).arrayBuffer();
      }
    } catch (e) {}
    return Promise.resolve(buf);
  }
}

class NBTWriter {
  constructor() { this.data = []; this.textEncoder = new TextEncoder(); }
  writeByte(v) { this.data.push(v & 0xFF); }
  writeShort(v) { this.data.push((v >> 8) & 0xFF, v & 0xFF); }
  writeInt(v) { this.data.push((v >> 24) & 0xFF, (v >> 16) & 0xFF, (v >> 8) & 0xFF, v & 0xFF); }
  writeLong(v) {
    const b = BigInt(v);
    for (let i = 7; i >= 0; i--) this.data.push(Number((b >> BigInt(i * 8)) & 0xFFn));
  }
  writeFloat(v) { const b = new ArrayBuffer(4); new DataView(b).setFloat32(0, v); new Uint8Array(b).forEach(x => this.data.push(x)); }
  writeDouble(v) { const b = new ArrayBuffer(8); new DataView(b).setFloat64(0, v); new Uint8Array(b).forEach(x => this.data.push(x)); }
  writeString(s) { const bytes = this.textEncoder.encode(s); this.writeShort(bytes.length); bytes.forEach(b => this.data.push(b)); }
  writeByteArray(arr) { this.writeInt(arr.length); arr.forEach(b => this.writeByte(b)); }
  writeIntArray(arr) { this.writeInt(arr.length); arr.forEach(b => this.writeInt(b)); }
  writeLongArray(arr) { this.writeInt(arr.length); arr.forEach(b => this.writeLong(b)); }

  writeTag(type, name, payload) {
    this.data.push(type);
    this.writeString(name);
    this.writePayload(type, payload);
  }

  writePayload(type, value) {
    switch (type) {
      case TAG_Byte: this.writeByte(value); break;
      case TAG_Short: this.writeShort(value); break;
      case TAG_Int: this.writeInt(value); break;
      case TAG_Long: this.writeLong(value); break;
      case TAG_Float: this.writeFloat(value); break;
      case TAG_Double: this.writeDouble(value); break;
      case TAG_Byte_Array: this.writeByteArray(value); break;
      case TAG_String: this.writeString(value); break;
      case TAG_Int_Array: this.writeIntArray(value); break;
      case TAG_Long_Array: this.writeLongArray(value); break;
      case TAG_List:
        if (!value || !value.list) { break; }
        this.data.push(value.elemType); this.writeInt(value.list.length); value.list.forEach(v => {
          const payload = v && typeof v.type === 'number' ? v.value : v;
          this.writePayload(value.elemType, payload);
        }); break;
      case TAG_Compound:
        for (const [name, tag] of Object.entries(value)) {
          if (tag && typeof tag.type === 'number') {
            this.writeTag(tag.type, name, tag.value);
          } else if (typeof tag === 'string') {
            this.writeTag(TAG_String, name, tag);
          } else if (typeof tag === 'number') {
            if (Number.isInteger(tag)) this.writeTag(TAG_Int, name, tag);
            else this.writeTag(TAG_Float, name, tag);
          } else if (typeof tag === 'boolean') {
            this.writeTag(TAG_Byte, name, tag ? 1 : 0);
          } else if (tag && typeof tag === 'object') {
            this.writeTag(TAG_Compound, name, tag);
          }
        }
        this.data.push(TAG_End);
        break;
    }
  }

  writeRoot(name, map) {
    this.data.push(TAG_Compound);
    this.writeString(name);
    for (const [k, tag] of Object.entries(map))
      this.writeTag(tag.type, k, tag.value);
    this.data.push(TAG_End);
  }

  toBytes() {
    const arr = new Uint8Array(this.data);
    return arr.buffer.slice(arr.byteOffset, arr.byteOffset + arr.byteLength);
  }

  static async compress(bytes) {
    const ds = new CompressionStream('gzip');
    const stream = new Response(new ReadableStream({
      start(ctrl) { ctrl.enqueue(bytes); ctrl.close(); }
    })).body.pipeThrough(ds);
    return new Response(stream).arrayBuffer();
  }
}

// ====== NBT 辅助函数 ======
function tagByte(v) { return { type: TAG_Byte, value: v }; }
function tagShort(v) { return { type: TAG_Short, value: v }; }
function tagInt(v) { return { type: TAG_Int, value: v }; }
function tagLong(v) { return { type: TAG_Long, value: v }; }
function tagFloat(v) { return { type: TAG_Float, value: v }; }
function tagDouble(v) { return { type: TAG_Double, value: v }; }
function tagString(v) { return { type: TAG_String, value: v }; }
function tagBool(v) { return { type: TAG_Byte, value: v ? 1 : 0 }; }
function tagList(elemType, list) { return { type: TAG_List, value: { elemType, list } }; }
function tagCompound(v) { return { type: TAG_Compound, value: v }; }
function tagByteArray(v) { return { type: TAG_Byte_Array, value: v }; }
function tagIntArray(v) { return { type: TAG_Int_Array, value: v }; }
function tagLongArray(v) { return { type: TAG_Long_Array, value: v }; }

// Helper: check if a tag is a "raw" value (from inside a list compound, no type wrapper)
function isRaw(tag) { return tag !== null && tag !== undefined && typeof tag !== 'object' || (typeof tag === 'object' && tag !== null && tag.type === undefined); }

function getInt(tag, def) {
  if (!tag) return def || 0;
  if (tag.type === TAG_Int) return tag.value;
  if (typeof tag === 'number') return tag;
  return def || 0;
}
function getFloat(tag, def) {
  if (!tag) return def || 0;
  if (tag.type === TAG_Float) return tag.value;
  if (tag.type === TAG_Int) return tag.value;
  if (typeof tag === 'number') return tag;
  return def || 0;
}
function getDouble(tag, def) {
  if (!tag) return def || 0;
  if (tag.type === TAG_Double) return tag.value;
  if (tag.type === TAG_Float) return tag.value;
  if (typeof tag === 'number') return tag;
  return def || 0;
}
function getNumberField(tag, def) {
  if (!tag) return def;
  if (tag.type === TAG_Double) return tag.value;
  if (tag.type === TAG_Float) return tag.value;
  if (tag.type === TAG_Int) return tag.value;
  if (tag.type === TAG_Long) return Number(tag.value);
  if (typeof tag === 'number') return tag;
  return def !== undefined ? def : 0;
}
function getBool(tag, def) {
  if (!tag) return def || false;
  if (tag.type === TAG_Byte) return tag.value !== 0;
  if (typeof tag === 'boolean') return tag;
  if (typeof tag === 'number') return tag !== 0;
  return def || false;
}
function getString(tag, def) {
  if (!tag) return def || '';
  if (tag.type === TAG_String) return tag.value;
  if (typeof tag === 'string') return tag;
  return def || '';
}
function getCompound(tag) {
  if (!tag) return {};
  // Tagged compound from a parent compound: { type: TAG_Compound, value: {...} }
  if (tag.type === TAG_Compound) return tag.value;
  // Raw compound from a list element: plain object without type field
  if (typeof tag === 'object' && !Array.isArray(tag) && tag.type === undefined && Object.keys(tag).length > 0) return tag;
  return {};
}
function getList(tag) {
  if (tag && tag.type === TAG_List) return tag.value;
  if (Array.isArray(tag)) return { elemType: 0, list: tag };
  return { elemType: 0, list: [] };
}
