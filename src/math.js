// Photon Particle Editor - math utilities (Perlin noise, bezier, ECBCurves)

// ====== 数学工具 ======
// Perlin Noise Implementation (matches native LDLib PerlinNoise)
class PerlinNoise {
  constructor(seed) {
    this.seed = seed !== undefined ? seed : Math.random() * 255;
    this.default_size = 35;
    this.p = null;
    this.init();
  }
  init() {
    // Fixed permutation array (matches native)
    const permutation = [151,160,137,91,90,15,131,13,201,95,96,53,194,233,7,225,140,36,103,30,69,142,8,99,
      37,240,21,10,23,190,6,148,247,120,234,75,0,26,197,62,94,252,219,203,117,35,11,32,57,177,33,88,
      237,149,56,87,174,20,125,136,171,168,68,175,74,165,71,134,139,48,27,166,77,146,158,231,83,111,
      229,122,60,211,133,230,220,105,92,41,55,46,245,40,244,102,143,54,65,25,63,161,1,216,80,73,209,76,
      132,187,208,89,18,169,200,196,135,130,116,188,159,86,164,100,109,198,173,186,3,64,52,217,226,250,
      124,123,5,202,38,147,118,126,255,82,85,212,207,206,59,227,47,16,58,17,182,189,28,42,223,183,170,
      213,119,248,152,2,44,154,163,70,221,153,101,155,167,43,172,9,129,22,39,253,19,98,108,110,79,113,
      224,232,178,185,112,104,218,246,97,228,251,34,242,193,238,210,144,12,191,179,162,241,81,51,145,235,
      249,14,239,107,49,192,214,31,181,199,106,157,184,84,204,176,115,121,50,45,127,4,150,254,138,236,
      205,93,222,114,67,29,24,72,243,141,128,195,78,66,215,61,156,180];
    this.p = new Array(512);
    for (let i = 0; i < 256; i++) {
      this.p[256 + i] = this.p[i] = permutation[i];
    }
  }
  setSeed(seed) {
    this.seed = seed;
  }
  getSeed() { return this.seed; }
  noise(x, y, z) {
    let value = 0.0;
    let size = this.default_size;
    let initialSize = size;
    while (size >= 1) {
      value += this.smoothNoise(x / size, y / size, z / size) * size;
      size /= 2.0;
    }
    return value / initialSize;
  }
  noise2D(x, y) { return this.noise(x, y, 0); }
  noise1D(x) { return this.noise(x, 0, 0); }
  smoothNoise(x, y, z) {
    // Offset each coordinate by the seed value (matches native: x+=seed; y+=seed; x+=seed)
    x += this.seed; y += this.seed; x += this.seed;
    const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
    x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
    const u = this.fade(x), v = this.fade(y), w = this.fade(z);
    const A = this.p[X] + Y, AA = this.p[A] + Z, AB = this.p[A + 1] + Z;
    const B = this.p[X + 1] + Y, BA = this.p[B] + Z, BB = this.p[B + 1] + Z;
    return this.lerp(w, this.lerp(v, this.lerp(u, this.grad(this.p[AA], x, y, z), this.grad(this.p[BA], x - 1, y, z)),
                                       this.lerp(u, this.grad(this.p[AB], x, y - 1, z), this.grad(this.p[BB], x - 1, y - 1, z))),
                           this.lerp(v, this.lerp(u, this.grad(this.p[AA + 1], x, y, z - 1), this.grad(this.p[BA + 1], x - 1, y, z - 1)),
                                       this.lerp(u, this.grad(this.p[AB + 1], x, y - 1, z - 1), this.grad(this.p[BB + 1], x - 1, y - 1, z - 1))));
  }
  fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
  lerp(t, a, b) { return a + t * (b - a); }
  grad(hash, x, y, z) {
    const h = hash & 15;
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
  }
  // Multi-octave noise (fbm)
  fbm(x, y, z, octaves, persistence) {
    let total = 0, frequency = 1, amplitude = 1, maxVal = 0;
    for (let i = 0; i < octaves; i++) {
      total += this.noise(x * frequency, y * frequency, z * frequency) * amplitude;
      maxVal += amplitude;
      amplitude *= persistence;
      frequency *= 2;
    }
    return total / maxVal;
  }
}

// Bezier cubic interpolation
function bezier(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  return mt*mt*mt*p0 + 3*mt*mt*t*p1 + 3*mt*t*t*p2 + t*t*t*p3;
}
function bezier2(p0, c0, c1, p1, t) {
  return {
    x: bezier(p0.x, c0.x, c1.x, p1.x, t),
    y: bezier(p0.y, c0.y, c1.y, p1.y, t)
  };
}
function bezier2Vec(p0, c0, c1, p1, t, out) {
  out.x = bezier(p0.x, c0.x, c1.x, p1.x, t);
  out.y = bezier(p0.y, c0.y, c1.y, p1.y, t);
  return out;
}

// CBCurve segment: p0->p1 with c0 (out tangent of p0) and c1 (in tangent of p1)
function evaluateCBCurve(seg, t) {
  return bezier2(seg.p0, seg.c0, seg.c1, seg.p1, t);
}

// ECBCurves: array of CBCurve segments, x ranges [0,1]
function evaluateECBCurves(segs, x) {
  x = Math.max(0, Math.min(1, x));
  if (!segs || segs.length === 0) return x;
  // Find segment containing x
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (x >= s.p0.x && x <= s.p1.x) {
      const t = (x - s.p0.x) / (s.p1.x - s.p0.x + 0.00001);
      return evaluateCBCurve(s, t).y;
    }
  }
  // Fallback: find nearest segment
  let best = segs[0];
  let bestDist = Infinity;
  for (const s of segs) {
    const mid = (s.p0.x + s.p1.x) / 2;
    const d = Math.abs(x - mid);
    if (d < bestDist) { bestDist = d; best = s; }
  }
  const t = Math.max(0, Math.min(1, (x - best.p0.x) / (best.p1.x - best.p0.x + 0.00001)));
  return evaluateCBCurve(best, t).y;
}

function createDefaultECBCurves() {
  return [{ p0:{x:0,y:0}, c0:{x:0.33,y:0}, c1:{x:0.67,y:1}, p1:{x:1,y:1} }];
}

// NBT serialization/deserialization for ECBCurves
// Native format: ListTag of ListTag<Float>
// Each curve segment = [p0.x, p0.y, c0.x, c0.y, c1.x, c1.y, p1.x, p1.y] as 8 FloatTags
function serializeECBCurves(segs) {
  if (!segs || segs.length === 0) return tagList(TAG_List, []);
  const items = segs.map(s => tagList(TAG_Float, [
    tagFloat(s.p0.x), tagFloat(s.p0.y),
    tagFloat(s.c0.x), tagFloat(s.c0.y),
    tagFloat(s.c1.x), tagFloat(s.c1.y),
    tagFloat(s.p1.x), tagFloat(s.p1.y),
  ]));
  return tagList(TAG_List, items);
}
function deserializeECBCurves(tag) {
  const list = getList(tag);
  if (!list.list || list.list.length === 0) return createDefaultECBCurves();
  return list.list.map(v => {
    // Native format: each v is a ListTag of 8 FloatTags
    if (v.type === TAG_List || (v.list && v.list.length >= 8)) {
      const fl = v.list || v;
      return {
        p0: { x: getFloat(fl[0], 0), y: getFloat(fl[1], 0) },
        c0: { x: getFloat(fl[2], 0), y: getFloat(fl[3], 0) },
        c1: { x: getFloat(fl[4], 0), y: getFloat(fl[5], 0) },
        p1: { x: getFloat(fl[6], 0), y: getFloat(fl[7], 0) },
      };
    }
    // Legacy web format: each v is a CompoundTag with named fields
    const m = v;
    const gt = (k) => getFloat(m[k], 0);
    return {
      p0: { x: gt('p0x'), y: gt('p0y') },
      c0: { x: gt('c0x'), y: gt('c0y') },
      c1: { x: gt('c1x'), y: gt('c1y') },
      p1: { x: gt('p1x'), y: gt('p1y') },
    };
  });
}
