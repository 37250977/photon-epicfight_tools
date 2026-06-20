// Photon Particle Editor - NumberFunction classes matching native Photon (LD Lib) NBT format.
// Native reference: com.lowdragmc.photon.client.gameobject.emitter.data.number.*
//
// Native serialization rules:
//   - NumberFunction.serializeWrapper(tag) adds `_type` = class simple name.
//   - Constant:              { number: int|float }
//   - RandomConstant:        { a: int|float, b: int|float, isDecimals: bool }
//   - Color:                 { number: int (packed ARGB) } — extends Constant.
//   - Curve:                 { min, max, defaultValue (float), lower, upper (float),
//                              curves: TAG_List of bezier points (p0x,p0y,c0x,c0y,c1x,c1y,p1x,p1y),
//                              xAxis, yAxis (String), lockControlPoint (bool) }
//   - RandomCurve:           same fields as Curve, but `curves0` and `curves1` (TAG_List each)
//   - Gradient:              { a: FloatList, r: FloatList, g: FloatList, b: FloatList }
//                            (each channel stores alternating pos, value pairs as floats)
//   - RandomColor:           { a: int, b: int, isDecimals: false } — format mirrors RandomConstant
//   - RandomGradient:        { a: Gradient_compound, b: Gradient_compound }
//
// NumberFunction3 (NF3) has x, y, z fields where each is a NumberFunction.
// It serializes as { x: NumberFunction_compound, y: NumberFunction_compound, z: NumberFunction_compound }
// (no _type on NF3 itself; parent configs store it under their own field name).

// ====== NF base ======
class NF {
  evaluate(x, extra) { return 0; }
  getValue(x, extra) { return this.evaluate(x, extra); }
  toNBT() { throw new Error('abstract'); }
  static fromNBT(nbt) { return new Constant(0); }
}

// ====== Constant ======
// NBT: { number: int|float, _type: "Constant" }
class Constant extends NF {
  constructor(number) {
    super();
    this.number = number === undefined ? 0 : number;
  }
  evaluate(x, extra) { return this.number; }
  getValue(x, extra) { return this.number; }
  toNBT() {
    const tag = {};
    if (typeof this.number === 'number' && Number.isInteger(this.number)) {
      tag.number = tagInt(this.number);
    } else {
      tag.number = tagFloat(this.number);
    }
    tag._type = tagString('Constant');
    return tag;
  }
  static fromNBT(nbt) {
    if (!nbt) return new Constant(0);
    // raw numeric tag
    if (nbt.type === TAG_Int || nbt.type === TAG_Float || nbt.type === TAG_Double || nbt.type === TAG_Long) {
      return new Constant(getNumberField(nbt));
    }
    const m = (nbt.type === TAG_Compound) ? nbt.value : nbt;
    if (!m || typeof m !== 'object') return new Constant(0);
    if (m.number !== undefined) return new Constant(getNumberField(m.number, 0));
    return new Constant(0);
  }
}

// ====== RandomConstant ======
// NBT: { a: int|float, b: int|float, isDecimals: bool, _type: "RandomConstant" }
class RandomConstant extends NF {
  constructor(a, b, isDecimals) {
    super();
    this.a = a !== undefined ? a : 0;
    this.b = b !== undefined ? b : 0;
    this.isDecimals = isDecimals !== undefined ? !!isDecimals : false;
  }
  evaluate(x, extra) {
    const min = Math.min(this.a, this.b);
    const max = Math.max(this.a, this.b);
    if (min === max) return max;
    const r = (extra && typeof extra === 'function') ? extra() : Math.random();
    if (!this.isDecimals) return Math.floor(min + r * (max + 1 - min));
    return min + r * (max - min);
  }
  getValue(x, extra) { return this.evaluate(x, extra); }
  toNBT() {
    const tag = { _type: tagString('RandomConstant'), isDecimals: tagBool(this.isDecimals) };
    if (!this.isDecimals) {
      tag.a = tagInt(Math.round(this.a));
      tag.b = tagInt(Math.round(this.b));
    } else {
      tag.a = tagFloat(this.a);
      tag.b = tagFloat(this.b);
    }
    return tag;
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const isDecimals = getBool(m.isDecimals, false);
    let a = 0, b = 0;
    if (m.a !== undefined && m.a !== null) {
      if (typeof m.a === 'number') a = m.a;
      else if (m.a.type === TAG_Int) a = m.a.value;
      else a = getNumberField(m.a, 0);
    }
    if (m.b !== undefined && m.b !== null) {
      if (typeof m.b === 'number') b = m.b;
      else if (m.b.type === TAG_Int) b = m.b.value;
      else b = getNumberField(m.b, 0);
    }
    // legacy fallback
    if (!m.a && m.min !== undefined) a = getNumberField(m.min, 0);
    if (!m.b && m.max !== undefined) b = getNumberField(m.max, 0);
    return new RandomConstant(a, b, isDecimals);
  }
}

// ====== Color ======
// NBT: { number: int, _type: "Color" }
// `number` is packed ARGB int. If the tag is written as a float (rare legacy path), reinterpret.
class Color extends Constant {
  constructor(val) { super(val === undefined ? 0xFFFFFFFF : val); }
  valueOf() { return this.number; }
  get a() { return ((this.number >>> 24) & 0xFF) / 255; }
  get r() { return ((this.number >> 16) & 0xFF) / 255; }
  get g() { return ((this.number >> 8) & 0xFF) / 255; }
  get b() { return (this.number & 0xFF) / 255; }
  set a(v) { const n = (this.number & 0x00FFFFFF) | ((Math.round(v * 255) & 0xFF) << 24); this.number = n >>> 0; }
  set r(v) { this.number = ((this.number & 0xFF00FFFF) | ((Math.round(v * 255) & 0xFF) << 16)) >>> 0; }
  set g(v) { this.number = ((this.number & 0xFFFF00FF) | ((Math.round(v * 255) & 0xFF) << 8)) >>> 0; }
  set b(v) { this.number = ((this.number & 0xFFFFFF00) | (Math.round(v * 255) & 0xFF)) >>> 0; }
  toNBT() {
    return {
      _type: tagString('Color'),
      number: tagInt(this.number | 0)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const numTag = m.number;
    let n;
    if (numTag && numTag.type === TAG_Float) {
      const buf = new ArrayBuffer(4);
      new DataView(buf).setFloat32(0, numTag.value);
      n = new DataView(buf).getInt32(0);
    } else if (numTag && numTag.type === TAG_Int) {
      n = numTag.value;
    } else {
      n = getNumberField(numTag, 0xFFFFFFFF);
    }
    return new Color(n >>> 0);
  }
}

// ====== Curve helpers ======
// A bezier curve = array of points. Each point: {p0x,p0y,c0x,c0y,c1x,c1y,p1x,p1y}.
// Native curves: stored as a TAG_List of TAG_Float: [p0x,p0y,c0x,c0y,c1x,c1y,p1x,p1y, ...]
function serializeECBCurves(curves) {
  // Native Photon 1.20.1 stores each curve segment as its own FloatList
  // inside a surrounding list: [[p0x,p0y,c0x,c0y,c1x,c1y,p1x,p1y], ...]
  const segments = [];
  if (curves && curves.length) {
    for (const curve of curves) {
      if (!curve) continue;
      const c = curve;
      const list = [
        tagFloat(c.p0x), tagFloat(c.p0y),
        tagFloat(c.c0x), tagFloat(c.c0y),
        tagFloat(c.c1x), tagFloat(c.c1y),
        tagFloat(c.p1x), tagFloat(c.p1y)
      ];
      segments.push(tagList(TAG_Float, list));
    }
  }
  return tagList(TAG_List, segments);
}

function deserializeECBCurves(nbt) {
  if (!nbt) return [{ p0x: 0, p0y: 0, c0x: 0, c0y: 0, c1x: 1, c1y: 1, p1x: 1, p1y: 1 }];
  if (nbt.type !== TAG_List) return [{ p0x: 0, p0y: 0, c0x: 0, c0y: 0, c1x: 1, c1y: 1, p1x: 1, p1y: 1 }];
  const list = nbt.value.list || [];
  const out = [];
  // NBTReader exposes the list's element type in value.elemType.
  const elemType = nbt.value.elemType;
  const first = list[0];
  const firstType = first ? (first.type !== undefined ? first.type : first.elemType) : -1;

  // Native Photon 1.20.1 format: curves is a List of FloatLists (one per segment).
  if (elemType === TAG_List || firstType === TAG_List) {
    for (const innerTag of list) {
      const innerVal = innerTag.value || innerTag;
      const inner = innerVal.list || [];
      for (let i = 0; i + 7 < inner.length; i += 8) {
        out.push({
          p0x: getNumberField(inner[i], 0),   p0y: getNumberField(inner[i+1], 0),
          c0x: getNumberField(inner[i+2], 0), c0y: getNumberField(inner[i+3], 0),
          c1x: getNumberField(inner[i+4], 0), c1y: getNumberField(inner[i+5], 0),
          p1x: getNumberField(inner[i+6], 0), p1y: getNumberField(inner[i+7], 0)
        });
      }
    }
  } else if (elemType === TAG_Float || firstType === TAG_Float) {
    // Legacy flat format: [p0x,p0y,c0x,c0y,...]
    for (let i = 0; i + 7 < list.length; i += 8) {
      out.push({
        p0x: getNumberField(list[i], 0),   p0y: getNumberField(list[i+1], 0),
        c0x: getNumberField(list[i+2], 0), c0y: getNumberField(list[i+3], 0),
        c1x: getNumberField(list[i+4], 0), c1y: getNumberField(list[i+5], 0),
        p1x: getNumberField(list[i+6], 0), p1y: getNumberField(list[i+7], 0)
      });
    }
  }
  if (out.length === 0) return [{ p0x: 0, p0y: 0, c0x: 0, c0y: 0, c1x: 1, c1y: 1, p1x: 1, p1y: 1 }];
  return out;
}

function evaluateECBCurves(curves, x) {
  if (!curves || curves.length === 0) return 0;
  if (x === undefined || x === null) x = 0;
  for (const c of curves) {
    if (x >= c.p0x && x <= c.p1x) {
      // lerp within a single bezier segment
      if (c.p1x <= c.p0x) return c.p0y;
      const t = (x - c.p0x) / (c.p1x - c.p0x);
      // De Casteljau's algorithm on y axis
      const y0 = c.p0y, y1 = c.c0y, y2 = c.c1y, y3 = c.p1y;
      const iy0 = y0 + (y1 - y0) * t;
      const iy1 = y1 + (y2 - y1) * t;
      const iy2 = y2 + (y3 - y2) * t;
      const iiy0 = iy0 + (iy1 - iy0) * t;
      const iiy1 = iy1 + (iy2 - iy1) * t;
      return iiy0 + (iiy1 - iiy0) * t;
    }
  }
  return curves[curves.length - 1].p1y;
}

function createDefaultECBCurves() {
  // 0,0 -> 1,1 with controls at (0.33, 0.33) and (0.66, 0.66)
  return [{ p0x: 0, p0y: 0, c0x: 0.3333, c0y: 0.3333, c1x: 0.6667, c1y: 0.6667, p1x: 1, p1y: 1 }];
}

// ====== Curve ======
class Curve extends NF {
  constructor(curvesOrConfig) {
    super();
    this.min = 0;
    this.max = 1;
    this.defaultValue = 0.5;
    this.lower = 0;
    this.upper = 1;
    this.xAxis = '';
    this.yAxis = '';
    this.lockControlPoint = true;
    if (curvesOrConfig && Array.isArray(curvesOrConfig) && curvesOrConfig.length && Array.isArray(curvesOrConfig[0])) {
      this.curves = curvesOrConfig;
    } else if (curvesOrConfig && (curvesOrConfig.curves || curvesOrConfig.curves0 || curvesOrConfig.lower !== undefined)) {
      Object.assign(this, curvesOrConfig);
    } else {
      this.curves = createDefaultECBCurves();
    }
  }
  evaluate(x, extra) {
    const y = evaluateECBCurves(this.curves, x);
    return this.lower + (this.upper - this.lower) * y;
  }
  getValue(x, extra) { return this.evaluate(x, extra); }
  toNBT() {
    return {
      _type: tagString('Curve'),
      min: tagFloat(this.min),
      max: tagFloat(this.max),
      defaultValue: tagFloat(this.defaultValue),
      lower: tagFloat(this.lower),
      upper: tagFloat(this.upper),
      curves: serializeECBCurves(this.curves),
      xAxis: tagString(this.xAxis || ''),
      yAxis: tagString(this.yAxis || ''),
      lockControlPoint: tagBool(!!this.lockControlPoint)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const c = new Curve();
    c.min = getNumberField(m.min, 0);
    c.max = getNumberField(m.max, 1);
    c.defaultValue = getNumberField(m.defaultValue, 0.5);
    c.lower = getNumberField(m.lower, 0);
    c.upper = getNumberField(m.upper, 1);
    if (m.curves) c.curves = deserializeECBCurves(m.curves);
    c.xAxis = getString(m.xAxis, '');
    c.yAxis = getString(m.yAxis, '');
    c.lockControlPoint = getBool(m.lockControlPoint, true);
    return c;
  }
  static deserialize(nbt) { return Curve.fromNBT(nbt); }
}

// ====== RandomCurve ======
class RandomCurve extends NF {
  constructor(curves0, curves1, lower, upper) {
    super();
    this.min = 0;
    this.max = 1;
    this.defaultValue = 0.5;
    this.lower = lower !== undefined ? lower : 0;
    this.upper = upper !== undefined ? upper : 1;
    this.xAxis = '';
    this.yAxis = '';
    this.lockControlPoint = true;
    this.curves0 = curves0 || createDefaultECBCurves();
    this.curves1 = curves1 || createDefaultECBCurves();
  }
  evaluate(x, extra) {
    const y0 = evaluateECBCurves(this.curves0, x);
    const y1 = evaluateECBCurves(this.curves1, x);
    const r = (extra && typeof extra === 'function') ? extra() : Math.random();
    const y = Math.min(y0, y1) + r * Math.abs(y1 - y0);
    return this.lower + (this.upper - this.lower) * y;
  }
  getValue(x, extra) { return this.evaluate(x, extra); }
  toNBT() {
    return {
      _type: tagString('RandomCurve'),
      min: tagFloat(this.min),
      max: tagFloat(this.max),
      defaultValue: tagFloat(this.defaultValue),
      lower: tagFloat(this.lower),
      upper: tagFloat(this.upper),
      curves0: serializeECBCurves(this.curves0),
      curves1: serializeECBCurves(this.curves1),
      xAxis: tagString(this.xAxis || ''),
      yAxis: tagString(this.yAxis || ''),
      lockControlPoint: tagBool(!!this.lockControlPoint)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const c = new RandomCurve();
    c.min = getNumberField(m.min, 0);
    c.max = getNumberField(m.max, 1);
    c.defaultValue = getNumberField(m.defaultValue, 0.5);
    c.lower = getNumberField(m.lower, 0);
    c.upper = getNumberField(m.upper, 1);
    if (m.curves0) c.curves0 = deserializeECBCurves(m.curves0);
    if (m.curves1) c.curves1 = deserializeECBCurves(m.curves1);
    c.xAxis = getString(m.xAxis, '');
    c.yAxis = getString(m.yAxis, '');
    c.lockControlPoint = getBool(m.lockControlPoint, true);
    return c;
  }
}

// ====== NF3 (NumberFunction3) ======
// NBT: { x: NumberFunction_compound, y: NumberFunction_compound, z: NumberFunction_compound }
class NF3 {
  constructor(x, y, z) {
    this.x = x instanceof NF ? x : new Constant(x !== undefined ? x : 0);
    this.y = y instanceof NF ? y : new Constant(y !== undefined ? y : 0);
    this.z = z instanceof NF ? z : new Constant(z !== undefined ? z : 0);
  }
  evaluate(t, extra) {
    return {
      x: this.x.getValue(t, extra),
      y: this.y.getValue(t, extra),
      z: this.z.getValue(t, extra)
    };
  }
  getValue(t, extra) { return this.evaluate(t, extra); }
  toNBT() {
    return {
      x: this.x.toNBT(),
      y: this.y.toNBT(),
      z: this.z.toNBT()
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    return new NF3(
      nfFromNBT(m.x),
      nfFromNBT(m.y),
      nfFromNBT(m.z)
    );
  }
  static deserialize(nbt) { return NF3.fromNBT(nbt); }
}

// ====== Gradient (color over lifetime) ======
// Native: GradientColor stores per-channel Vec2f lists (pos, value).
// NBT: { a: FloatList, r: FloatList, g: FloatList, b: FloatList, _type: "Gradient" }
class Gradient extends NF {
  constructor(aP, rP, gP, bP) {
    super();
    this.aP = aP || [{ x: 0, y: 1 }, { x: 1, y: 1 }];
    this.rP = rP || [{ x: 0, y: 1 }, { x: 1, y: 1 }];
    this.gP = gP || [{ x: 0, y: 1 }, { x: 1, y: 1 }];
    this.bP = bP || [{ x: 0, y: 1 }, { x: 1, y: 1 }];
  }
  _getChannel(data, t) {
    if (!data || data.length === 0) return 0;
    if (t < data[0].x) return data[0].y;
    for (let i = 0; i < data.length - 1; i++) {
      const s = data[i], e = data[i + 1];
      if (t >= s.x && t <= e.x) {
        const span = e.x - s.x;
        return span > 0 ? s.y * (e.x - t) / span + e.y * (t - s.x) / span : s.y;
      }
    }
    return data[data.length - 1].y;
  }
  evaluate(x, extra) {
    const a = this._getChannel(this.aP, x);
    const r = this._getChannel(this.rP, x);
    const g = this._getChannel(this.gP, x);
    const b = this._getChannel(this.bP, x);
    return new Color(((Math.round(a * 255) & 0xFF) << 24) |
                     ((Math.round(r * 255) & 0xFF) << 16) |
                     ((Math.round(g * 255) & 0xFF) << 8) |
                     (Math.round(b * 255) & 0xFF));
  }
  getValue(x, extra) { return this.evaluate(x, extra); }
  _saveChannel(data) {
    const floats = [];
    if (data) for (const p of data) { floats.push(tagFloat(p.x)); floats.push(tagFloat(p.y)); }
    return tagList(TAG_Float, floats);
  }
  static _loadChannel(nbtList) {
    const list = getList(nbtList);
    const arr = [];
    const items = list.list || [];
    for (let i = 0; i + 1 < items.length; i += 2) {
      arr.push({ x: getNumberField(items[i], 0), y: getNumberField(items[i + 1], 0) });
    }
    arr.sort((a, b) => a.x - b.x);
    return arr;
  }
  toNBT() {
    return {
      _type: tagString('Gradient'),
      a: this._saveChannel(this.aP),
      r: this._saveChannel(this.rP),
      g: this._saveChannel(this.gP),
      b: this._saveChannel(this.bP)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    if (m.a || m.r || m.g || m.b) {
      return new Gradient(
        m.a ? Gradient._loadChannel(m.a) : undefined,
        m.r ? Gradient._loadChannel(m.r) : undefined,
        m.g ? Gradient._loadChannel(m.g) : undefined,
        m.b ? Gradient._loadChannel(m.b) : undefined
      );
    }
    // legacy: stops format { stops: [{ t, color }, ...] }
    if (m.stops) {
      const list = getList(m.stops);
      const items = list.list || list;
      const stopsArr = (Array.isArray(items) ? items : []).map(st => {
        const sm = getCompound(st);
        return { t: getNumberField(sm.t, 0), color: Color.fromNBT(sm.color) };
      });
      const aP = [], rP = [], gP = [], bP = [];
      for (const s of stopsArr) {
        aP.push({ x: s.t, y: s.color.a });
        rP.push({ x: s.t, y: s.color.r });
        gP.push({ x: s.t, y: s.color.g });
        bP.push({ x: s.t, y: s.color.b });
      }
      return new Gradient(aP, rP, gP, bP);
    }
    return new Gradient();
  }
  static deserialize(nbt) { return Gradient.fromNBT(nbt); }
  // compatibility: convert to stops array for UI
  get stops() {
    const xs = new Set();
    for (const ch of [this.aP, this.rP, this.gP, this.bP]) {
      if (ch) for (const p of ch) xs.add(p.x);
    }
    const sorted = [...xs].sort((a, b) => a - b);
    return sorted.map(t => ({ t, color: this.evaluate(t) }));
  }
  set stops(arr) {
    if (!arr || arr.length === 0) return;
    this.aP = []; this.rP = []; this.gP = []; this.bP = [];
    for (const s of arr) {
      this.aP.push({ x: s.t, y: s.color.a });
      this.rP.push({ x: s.t, y: s.color.r });
      this.gP.push({ x: s.t, y: s.color.g });
      this.bP.push({ x: s.t, y: s.color.b });
    }
  }
}

// ====== RandomColor ======
// NBT: { a: int, b: int, isDecimals: bool, _type: "RandomColor" }
class RandomColor extends NF {
  constructor(a, b) {
    super();
    this.a = a !== undefined ? a : 0xFF000000;
    this.b = b !== undefined ? b : 0xFFFFFFFF;
  }
  evaluate(x, extra) {
    const r = (extra && typeof extra === 'function') ? extra() : Math.random();
    const colorA = this.a >>> 0, colorB = this.b >>> 0;
    const aA = (colorA >>> 24) & 0xFF, aB = (colorB >>> 24) & 0xFF;
    const rA = (colorA >> 16) & 0xFF, rB = (colorB >> 16) & 0xFF;
    const gA = (colorA >> 8) & 0xFF, gB = (colorB >> 8) & 0xFF;
    const bA = colorA & 0xFF, bB = colorB & 0xFF;
    const oa = Math.round(aA + (aB - aA) * r);
    const or = Math.round(rA + (rB - rA) * r);
    const og = Math.round(gA + (gB - gA) * r);
    const ob = Math.round(bA + (bB - bA) * r);
    return new Color(((oa & 0xFF) << 24) | ((or & 0xFF) << 16) | ((og & 0xFF) << 8) | (ob & 0xFF));
  }
  getValue(x, extra) { return this.evaluate(x, extra).number; }
  toNBT() {
    return {
      _type: tagString('RandomColor'),
      a: tagInt(this.a | 0),
      b: tagInt(this.b | 0),
      isDecimals: tagBool(false)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    let a = 0xFF000000, b = 0xFFFFFFFF;
    if (m.a) {
      if (m.a.type === TAG_Int) a = m.a.value;
      else if (m.a.type === TAG_Float) {
        const buf = new ArrayBuffer(4);
        new DataView(buf).setFloat32(0, m.a.value);
        a = new DataView(buf).getInt32(0);
      } else a = getNumberField(m.a, 0xFF000000);
    } else if (m.min !== undefined) a = getNumberField(m.min, 0xFF000000);
    if (m.b) {
      if (m.b.type === TAG_Int) b = m.b.value;
      else if (m.b.type === TAG_Float) {
        const buf = new ArrayBuffer(4);
        new DataView(buf).setFloat32(0, m.b.value);
        b = new DataView(buf).getInt32(0);
      } else b = getNumberField(m.b, 0xFFFFFFFF);
    } else if (m.max !== undefined) b = getNumberField(m.max, 0xFFFFFFFF);
    return new RandomColor(a >>> 0, b >>> 0);
  }
}

// ====== RandomGradient ======
// NBT: { a: Gradient_compound, b: Gradient_compound, _type: "RandomGradient" }
class RandomGradient extends NF {
  constructor(gradient0, gradient1) {
    super();
    this.gradient0 = gradient0 || new Gradient();
    this.gradient1 = gradient1 || new Gradient();
  }
  evaluate(x, extra) {
    const r = (extra && typeof extra === 'function') ? extra() : Math.random();
    const c0 = this.gradient0.evaluate(x, extra);
    const c1 = this.gradient1.evaluate(x, extra);
    const a0 = (c0.number >>> 24) & 0xFF, a1 = (c1.number >>> 24) & 0xFF;
    const r0 = (c0.number >> 16) & 0xFF, r1 = (c1.number >> 16) & 0xFF;
    const g0 = (c0.number >> 8) & 0xFF, g1 = (c1.number >> 8) & 0xFF;
    const b0 = c0.number & 0xFF, b1 = c1.number & 0xFF;
    const a = Math.round(a0 + (a1 - a0) * r);
    const rG = Math.round(r0 + (r1 - r0) * r);
    const gG = Math.round(g0 + (g1 - g0) * r);
    const bG = Math.round(b0 + (b1 - b0) * r);
    return new Color(((a & 0xFF) << 24) | ((rG & 0xFF) << 16) | ((gG & 0xFF) << 8) | (bG & 0xFF));
  }
  getValue(x, extra) { return this.evaluate(x, extra).number; }
  toNBT() {
    return {
      _type: tagString('RandomGradient'),
      a: this.gradient0.toNBT(),
      b: this.gradient1.toNBT()
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    return new RandomGradient(
      Gradient.fromNBT(m.a || m.gradient0),
      Gradient.fromNBT(m.b || m.gradient1)
    );
  }
}

// ====== Dispatcher: nfFromNBT / nfToNBT ======
// Reads any NumberFunction compound by `_type` discriminator (class simple name).
function nfFromNBT(nbt) {
  if (!nbt) return new Constant(0);
  if (nbt.type === TAG_Int || nbt.type === TAG_Float || nbt.type === TAG_Double || nbt.type === TAG_Long) {
    return new Constant(getNumberField(nbt, 0));
  }
  const m = (nbt.type === TAG_Compound) ? nbt.value : nbt;
  if (!m || typeof m !== 'object') return new Constant(0);
  let type = null;
  if (m._type && m._type.type === TAG_String) type = m._type.value;
  else if (typeof m._type === 'string') type = m._type;
  if (type === null) {
    // legacy inference
    if (m.curves !== undefined) return Curve.fromNBT(nbt);
    if (m.curves0 !== undefined) return RandomCurve.fromNBT(nbt);
    if (m.a !== undefined && m.r !== undefined && m.g !== undefined && m.b !== undefined) return Gradient.fromNBT(nbt);
    if (m.a !== undefined && m.b !== undefined) {
      // RandomConstant or RandomColor — if both look like floats and values are small, use RandomConstant.
      // If they look like large ints (color packed), use RandomColor.
      const valA = getNumberField(m.a, 0), valB = getNumberField(m.b, 0);
      if ((Math.abs(valA) > 1000 && m.a && m.a.type === TAG_Int) ||
          (Math.abs(valB) > 1000 && m.b && m.b.type === TAG_Int)) {
        return RandomColor.fromNBT(nbt);
      }
      return RandomConstant.fromNBT(nbt);
    }
    if (m.number !== undefined) return Constant.fromNBT(nbt);
    return new Constant(0);
  }
  switch (type) {
    case 'Constant': return Constant.fromNBT(nbt);
    case 'RandomConstant': return RandomConstant.fromNBT(nbt);
    case 'Color': return Color.fromNBT(nbt);
    case 'Curve': return Curve.fromNBT(nbt);
    case 'RandomCurve': return RandomCurve.fromNBT(nbt);
    case 'Gradient': return Gradient.fromNBT(nbt);
    case 'RandomColor': return RandomColor.fromNBT(nbt);
    case 'RandomGradient': return RandomGradient.fromNBT(nbt);
    default: return new Constant(0);
  }
}

function nfToNBT(nf) {
  if (!nf) return { _type: tagString('Constant'), number: tagFloat(0) };
  if (typeof nf.toNBT === 'function') return nf.toNBT();
  return { _type: tagString('Constant'), number: tagFloat(0) };
}

// Back-compat aliases referenced across the codebase.
function NF_deserialize(nbt) { return nfFromNBT(nbt); }
function NF_serialize(nf) { return nfToNBT(nf); }
