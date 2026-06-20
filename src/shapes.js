// shapes.js — Shape implementations matching native Photon IShape interface.
// Native: each shape implements nextPosVel(particle, emitter, position, rotation, scale)
// where position/rotation/scale are Vector3f in emitter space.
//
// Key native helper: Vector3fHelper.rotateYXY(vec, rot) = vec.rotateY(rot.y).rotateX(rot.x).rotateY(rot.z)
//
// All positions are: rotateYXY(pos, rotation) + position + particle.localPos
// All velocities are: rotateYXY(vel, rotation)
//
// The scale is applied to pos BEFORE rotation (pos.mul(scale)).
// ---------------------------------------------------------------------------

// NOTE: loaded via <script src>, so nbt.js must be loaded BEFORE shapes.js
// getCompound, getFloat, getString are available as globals from nbt.js
const TWO_PI = Math.PI * 2;

function normalize(v) {
  const len = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  if (len < 1e-12) return { x: 0, y: 0, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

// Native Vector3fHelper.rotateYXY(vec, rotation):
// vec.rotateY(rotation.y).rotateX(rotation.x).rotateY(rotation.z)
// JOML rotateY(angle):  x' = x*cos + z*sin,  z' = -x*sin + z*cos,  y' = y
// JOML rotateX(angle):  y' = y*cos - z*sin,  z' = y*sin + z*cos,  x' = x
function rotateYXY(v, rot) {
  // rotateY(rot.y)
  let x = v.x, y = v.y, z = v.z;
  let c = Math.cos(rot.y), s = Math.sin(rot.y);
  let x1 = x * c + z * s;
  let z1 = -x * s + z * c;
  let y1 = y;
  // rotateX(rot.x)
  c = Math.cos(rot.x); s = Math.sin(rot.x);
  let y2 = y1 * c - z1 * s;
  let z2 = y1 * s + z1 * c;
  let x2 = x1;
  // rotateY(rot.z)
  c = Math.cos(rot.z); s = Math.sin(rot.z);
  let x3 = x2 * c + z2 * s;
  let z3 = -x2 * s + z2 * c;
  let y3 = y2;
  return { x: x3, y: y3, z: z3 };
}

// ---------------------------------------------------------------------------
// Base Shape class
// ---------------------------------------------------------------------------
class Shape {
  constructor() { this.type = 'sphere'; }

  // Main entry point matching native IShape.nextPosVel
  // outPos/outVel are mutated directly (like native particle.setLocalPos/setInternalVelocity)
  nextPosVel(outPos, outVel, position, rotation, scale, rng) {
    // Override in subclasses
  }

  toNBT() {
    const data = this._nbtData ? this._nbtData() : {};
    data._type = tagString(this.type);
    return tagCompound(data);
  }

  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const type = getString(m._type, 'sphere');
    const cls = ShapeTypeMap[type];
    if (cls && cls.fromNBT) {
      return cls.fromNBT(nbt);
    }
    return new ShapeSphere();
  }
}

// ---------------------------------------------------------------------------
// ShapeSphere
// Native:
//   r = cbrt(inner^3 + random * (outer^3 - inner^3))
//   theta = acos(2*random - 1)
//   phi = arc * TWO_PI * random / 360
//   pos = (r*sin(theta)*cos(phi), r*sin(theta)*sin(phi), r*cos(theta)) * scale
//   vel = normalize(pos) * 0.05
// ---------------------------------------------------------------------------
class ShapeSphere extends Shape {
  constructor() {
    super();
    this.type = 'sphere';
    this.radius = 0.5;
    this.radiusThickness = 1;
    this.arc = 360;
  }

  _nbtData() {
    return {
      radius: tagFloat(this.radius),
      radiusThickness: tagFloat(this.radiusThickness),
      arc: tagFloat(this.arc)
    };
  }

  nextPosVel(outPos, outVel, position, rotation, scale, rng) {
    const rand = rng || Math.random;
    const outer = this.radius;
    const inner = (1 - this.radiusThickness) * this.radius;
    const origin = inner * inner * inner;
    const bound = outer * outer * outer;
    const r = (outer === inner) ? outer : Math.cbrt(origin + rand() * (bound - origin));
    const theta = Math.acos(2 * rand() - 1);
    const phi = this.arc * TWO_PI * rand() / 360;

    const pos = {
      x: r * Math.sin(theta) * Math.cos(phi) * (scale.x || 1),
      y: r * Math.sin(theta) * Math.sin(phi) * (scale.y || 1),
      z: r * Math.cos(theta) * (scale.z || 1)
    };

    let n = normalize(pos);
    // If the particle spawns at (or extremely close to) the center of a tiny
    // sphere, the outward normal is undefined / numerically unstable. Pick a
    // random unit vector so the particle moves outward instead of clustering
    // at the origin for its whole lifetime.
    if (n.x === 0 && n.y === 0 && n.z === 0) {
      const theta = Math.random() * TWO_PI;
      const phi = Math.acos(2 * Math.random() - 1);
      n = {
        x: Math.sin(phi) * Math.cos(theta),
        y: Math.sin(phi) * Math.sin(theta),
        z: Math.cos(phi)
      };
    }
    const vel = { x: n.x * 0.05, y: n.y * 0.05, z: n.z * 0.05 };

    const rp = rotateYXY(pos, rotation);
    const rv = rotateYXY(vel, rotation);

    outPos.x = rp.x + (position.x || 0);
    outPos.y = rp.y + (position.y || 0);
    outPos.z = rp.z + (position.z || 0);
    outVel.x = rv.x;
    outVel.y = rv.y;
    outVel.z = rv.z;
  }

  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new ShapeSphere();
    s.radius = getFloat(m.radius, 0.5);
    s.radiusThickness = getFloat(m.radiusThickness, 1);
    s.arc = getFloat(m.arc, 360);
    return s;
  }
}

// ---------------------------------------------------------------------------
// ShapeBox
// Native:
//   scale = abs(scale) * 0.5
//   pos = (random*2*scale.x - scale.x, random*2*scale.y - scale.y, random*2*scale.z - scale.z)
//   Shell: pick face by area weight, set one axis to +/-scale
//   Edge: pick edge by length weight, set two axes to +/-scale
//   vel = (0, 0.05, 0)
// ---------------------------------------------------------------------------
class ShapeBox extends Shape {
  constructor() {
    super();
    this.type = 'box';
    this.emitFrom = 'Volume';
  }

  _nbtData() {
    return { emitFrom: tagString(this.emitFrom) };
  }

  nextPosVel(outPos, outVel, position, rotation, scale, rng) {
    const rand = rng || Math.random;
    const sx = Math.abs(scale.x || 1) * 0.5;
    const sy = Math.abs(scale.y || 1) * 0.5;
    const sz = Math.abs(scale.z || 1) * 0.5;

    let pos = {
      x: rand() * 2 * sx - sx,
      y: rand() * 2 * sy - sy,
      z: rand() * 2 * sz - sz
    };

    if (this.emitFrom === 'Shell') {
      const xy = sx * sy;
      const yz = sy * sz;
      const xz = sx * sz;
      const total = xy + yz + xz;
      const pick = rand() * total;
      if (pick < xy) {
        pos.z = rand() > 0.5 ? sz : -sz;
      } else if (pick < xy + yz) {
        pos.x = rand() > 0.5 ? sx : -sx;
      } else {
        pos.y = rand() > 0.5 ? sy : -sy;
      }
    } else if (this.emitFrom === 'Edge') {
      const total = sx + sy + sz;
      const pick = rand() * total;
      if (pick < sx) {
        pos.z = rand() > 0.5 ? sz : -sz;
        pos.y = rand() > 0.5 ? sy : -sy;
      } else if (pick < sx + sy) {
        pos.z = rand() > 0.5 ? sz : -sz;
        pos.x = rand() > 0.5 ? sx : -sx;
      } else {
        pos.x = rand() > 0.5 ? sx : -sx;
        pos.y = rand() > 0.5 ? sy : -sy;
      }
    }

    const vel = { x: 0, y: 0.05, z: 0 };
    const rp = rotateYXY(pos, rotation);
    const rv = rotateYXY(vel, rotation);

    outPos.x = rp.x + (position.x || 0);
    outPos.y = rp.y + (position.y || 0);
    outPos.z = rp.z + (position.z || 0);
    outVel.x = rv.x;
    outVel.y = rv.y;
    outVel.z = rv.z;
  }

  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new ShapeBox();
    s.emitFrom = getString(m.emitFrom, 'Volume');
    return s;
  }
}

// ---------------------------------------------------------------------------
// ShapeCone
// Native:
//   r = sqrt(inner^2 + random * (outer^2 - inner^2))
//   theta = arc * TWO_PI * random / 360
//   pos = (r*cos(theta), 0, r*sin(theta)) * scale
//   speed = (0,1,0).rotateAxis(tilt, 0,0,-1).rotateAxis(theta, 0,-1,0)
//   vel = normalize(speed) * 0.05
//
// JOML rotateAxis(angle, ax, ay, az):
//   Rotate this vector angle radians about the given axis.
//   Right-hand rule: thumb points along axis direction, fingers curl positive.
//
// rotateAxis(tilt, 0,0,-1): rotate around -Z axis by tilt
//   For (0,1,0): x' = sin(tilt), y' = cos(tilt), z' = 0
//   (Because rotating (0,1) around origin by tilt: x=sin, y=cos)
//
// rotateAxis(theta, 0,-1,0): rotate around -Y axis by theta
//   For (x,y,z): x' = x*cos(-theta) + z*sin(-theta) = x*cos + z*(-sin)
//                z' = -x*sin(-theta) + z*cos(-theta) = x*sin + z*cos
//   Wait, JOML rotateAxis uses right-hand rule. Axis (0,-1,0) means negative Y.
//   Positive rotation around -Y is equivalent to negative rotation around +Y.
//   rotateY(-theta): x' = x*cos + z*sin, z' = -x*sin + z*cos
// ---------------------------------------------------------------------------
class ShapeCone extends Shape {
  constructor() {
    super();
    this.type = 'cone';
    this.angle = 25;
    this.radius = 0.5;
    this.radiusThickness = 1;
    this.arc = 360;
  }

  _nbtData() {
    return {
      angle: tagFloat(this.angle),
      radius: tagFloat(this.radius),
      radiusThickness: tagFloat(this.radiusThickness),
      arc: tagFloat(this.arc)
    };
  }

  nextPosVel(outPos, outVel, position, rotation, scale, rng) {
    const rand = rng || Math.random;
    const outer = this.radius;
    const inner = (1 - this.radiusThickness) * this.radius;
    const origin = inner * inner;
    const bound = outer * outer;
    const r = (outer === inner) ? outer : Math.sqrt(origin + rand() * (bound - origin));
    const theta = this.arc * TWO_PI * rand() / 360;

    const pos = {
      x: r * Math.cos(theta) * (scale.x || 1),
      y: 0,
      z: r * Math.sin(theta) * (scale.z || 1)
    };

    // Native: speed = (0,1,0).rotateAxis(tilt, 0,0,-1).rotateAxis(theta, 0,-1,0)
    const tilt = (r / Math.max(this.radius, 1e-6)) * (this.angle * Math.PI / 180);

    // rotateAxis(tilt, 0, 0, -1): rotate around -Z by tilt
    // For vector (0, 1, 0):
    // Using right-hand rule around -Z (pointing into screen):
    // Positive tilt rotates from +Y towards +X
    // x = sin(tilt), y = cos(tilt), z = 0
    let vx = Math.sin(tilt);
    let vy = Math.cos(tilt);
    let vz = 0;

    // rotateAxis(theta, 0, -1, 0): rotate around -Y by theta
    // This is equivalent to rotateY(-theta) in standard right-handed coords
    // rotateY(-theta): x' = x*cos(-theta) + z*sin(-theta) = x*cos - z*sin
    //                  z' = -x*sin(-theta) + z*cos(-theta) = x*sin + z*cos
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const rx = vx * c - vz * s;
    const rz = vx * s + vz * c;
    const ry = vy;

    const n = normalize({ x: rx, y: ry, z: rz });
    const vel = { x: n.x * 0.05, y: n.y * 0.05, z: n.z * 0.05 };

    const rp = rotateYXY(pos, rotation);
    const rv = rotateYXY(vel, rotation);

    outPos.x = rp.x + (position.x || 0);
    outPos.y = rp.y + (position.y || 0);
    outPos.z = rp.z + (position.z || 0);
    outVel.x = rv.x;
    outVel.y = rv.y;
    outVel.z = rv.z;
  }

  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new ShapeCone();
    s.angle = getFloat(m.angle, 25);
    s.radius = getFloat(m.radius, 0.5);
    s.radiusThickness = getFloat(m.radiusThickness, 1);
    s.arc = getFloat(m.arc, 360);
    return s;
  }
}

// ---------------------------------------------------------------------------
// ShapeCircle
// Native:
//   r = sqrt(inner^2 + random * (outer^2 - inner^2))
//   theta = arc * TWO_PI * random / 360
//   pos = (r*cos(theta), 0, r*sin(theta)) * scale
//   vel = normalize(pos) * 0.05
// ---------------------------------------------------------------------------
class ShapeCircle extends Shape {
  constructor() {
    super();
    this.type = 'circle';
    this.radius = 0.5;
    this.radiusThickness = 1;
    this.arc = 360;
  }

  _nbtData() {
    return {
      radius: tagFloat(this.radius),
      radiusThickness: tagFloat(this.radiusThickness),
      arc: tagFloat(this.arc)
    };
  }

  nextPosVel(outPos, outVel, position, rotation, scale, rng) {
    const rand = rng || Math.random;
    const outer = this.radius;
    const inner = (1 - this.radiusThickness) * this.radius;
    const origin = inner * inner;
    const bound = outer * outer;
    const r = (outer === inner) ? outer : Math.sqrt(origin + rand() * (bound - origin));
    const theta = this.arc * TWO_PI * rand() / 360;

    const pos = {
      x: r * Math.cos(theta) * (scale.x || 1),
      y: 0,
      z: r * Math.sin(theta) * (scale.z || 1)
    };

    const n = normalize(pos);
    const vel = { x: n.x * 0.05, y: n.y * 0.05, z: n.z * 0.05 };

    const rp = rotateYXY(pos, rotation);
    const rv = rotateYXY(vel, rotation);

    outPos.x = rp.x + (position.x || 0);
    outPos.y = rp.y + (position.y || 0);
    outPos.z = rp.z + (position.z || 0);
    outVel.x = rv.x;
    outVel.y = rv.y;
    outVel.z = rv.z;
  }

  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new ShapeCircle();
    s.radius = getFloat(m.radius, 0.5);
    s.radiusThickness = getFloat(m.radiusThickness, 1);
    s.arc = getFloat(m.arc, 360);
    return s;
  }
}

// ---------------------------------------------------------------------------
// ShapeCylinder
// Native:
//   r = sqrt(inner^2 + random * (outer^2 - inner^2))
//   theta = arc * TWO_PI * random / 360
//   pos = (r*cos(theta), random*scale.y - scale.y/2, r*sin(theta)) * scale
//   vel = normalize(pos) * 0.05
//
// IMPORTANT: pos.y is set BEFORE mul(scale), so y gets multiplied by scale.y TWICE:
//   y_final = (random*scale.y - scale.y/2) * scale.y
// ---------------------------------------------------------------------------
class ShapeCylinder extends Shape {
  constructor() {
    super();
    this.type = 'cylinder';
    this.radius = 0.5;
    this.radiusThickness = 1;
    this.arc = 360;
  }

  _nbtData() {
    return {
      radius: tagFloat(this.radius),
      radiusThickness: tagFloat(this.radiusThickness),
      arc: tagFloat(this.arc)
    };
  }

  nextPosVel(outPos, outVel, position, rotation, scale, rng) {
    const rand = rng || Math.random;
    const outer = this.radius;
    const inner = (1 - this.radiusThickness) * this.radius;
    const origin = inner * inner;
    const bound = outer * outer;
    const r = (outer === inner) ? outer : Math.sqrt(origin + rand() * (bound - origin));
    const theta = this.arc * TWO_PI * rand() / 360;

    const sy = scale.y || 1;
    // Native: pos = (r*cos, random*scale.y - scale.y/2, r*sin).mul(scale)
    // So y gets multiplied by scale.y twice
    const pos = {
      x: r * Math.cos(theta) * (scale.x || 1),
      y: (rand() * sy - sy / 2) * sy,
      z: r * Math.sin(theta) * (scale.z || 1)
    };

    const n = normalize(pos);
    const vel = { x: n.x * 0.05, y: n.y * 0.05, z: n.z * 0.05 };

    const rp = rotateYXY(pos, rotation);
    const rv = rotateYXY(vel, rotation);

    outPos.x = rp.x + (position.x || 0);
    outPos.y = rp.y + (position.y || 0);
    outPos.z = rp.z + (position.z || 0);
    outVel.x = rv.x;
    outVel.y = rv.y;
    outVel.z = rv.z;
  }

  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new ShapeCylinder();
    s.radius = getFloat(m.radius, 0.5);
    s.radiusThickness = getFloat(m.radiusThickness, 1);
    s.arc = getFloat(m.arc, 360);
    return s;
  }
}

// ---------------------------------------------------------------------------
// ShapeDot
// Native:
//   pos = position (no scale)
//   vel = (0, 0, 0)
// ---------------------------------------------------------------------------
class ShapeDot extends Shape {
  constructor() {
    super();
    this.type = 'dot';
  }
  _nbtData() { return {}; }
  nextPosVel(outPos, outVel, position, rotation, scale, rng) {
    outPos.x = position.x || 0;
    outPos.y = position.y || 0;
    outPos.z = position.z || 0;
    outVel.x = 0;
    outVel.y = 0;
    outVel.z = 0;
  }
  static fromNBT() { return new ShapeDot(); }
}

// ---------------------------------------------------------------------------
// ShapePoint (legacy alias for dot)
// ---------------------------------------------------------------------------
class ShapePoint extends ShapeDot {
  constructor() { super(); this.type = 'point'; }
  static fromNBT() { return new ShapePoint(); }
}

// ---------------------------------------------------------------------------
// ShapeLine
// Native: particles spawn along a line segment from -scale.x to +scale.x
// (the line direction is +X in emitter space, then rotated by emitter rotation).
// pos = (random*2 - 1) * scale.x along X axis
// vel = normalize(scale.x, 0, 0) * 0.05  (i.e. along +X)
// ---------------------------------------------------------------------------
class ShapeLine extends Shape {
  constructor() {
    super();
    this.type = 'line';
  }
  _nbtData() { return {}; }
  nextPosVel(outPos, outVel, position, rotation, scale, rng) {
    const rand = rng || Math.random;
    const sx = scale.x || 1;
    const pos = { x: (rand() * 2 - 1) * sx, y: 0, z: 0 };
    // Velocity along +X (line direction)
    const vel = { x: 0.05, y: 0, z: 0 };
    const rp = rotateYXY(pos, rotation);
    const rv = rotateYXY(vel, rotation);
    outPos.x = rp.x + (position.x || 0);
    outPos.y = rp.y + (position.y || 0);
    outPos.z = rp.z + (position.z || 0);
    outVel.x = rv.x;
    outVel.y = rv.y;
    outVel.z = rv.z;
  }
  static fromNBT() { return new ShapeLine(); }
}

// ---------------------------------------------------------------------------
// ShapeTorus
// Native: major radius R (along X/Z plane), minor radius r (tube thickness).
//   u = arc * TWO_PI * random / 360      (around Y axis)
//   v = TWO_PI * random                   (around tube center)
//   inner = (1 - radiusThickness) * minorRadius
//   tubeR = sqrt(inner^2 + random * (minor^2 - inner^2))
//   pos.x = (R + tubeR*cos(v)) * cos(u)
//   pos.y = tubeR * sin(v)
//   pos.z = (R + tubeR*cos(v)) * sin(u)
//   pos.mul(scale)
//   vel = normalize(pos) * 0.05
// ---------------------------------------------------------------------------
class ShapeTorus extends Shape {
  constructor() {
    super();
    this.type = 'torus';
    this.majorRadius = 0.5;
    this.minorRadius = 0.1;
    this.radiusThickness = 1;
    this.arc = 360;
  }
  _nbtData() {
    return {
      majorRadius: tagFloat(this.majorRadius),
      minorRadius: tagFloat(this.minorRadius),
      radiusThickness: tagFloat(this.radiusThickness),
      arc: tagFloat(this.arc)
    };
  }
  nextPosVel(outPos, outVel, position, rotation, scale, rng) {
    const rand = rng || Math.random;
    const R = this.majorRadius;
    const outer = this.minorRadius;
    const inner = (1 - this.radiusThickness) * this.minorRadius;
    const origin = inner * inner;
    const bound = outer * outer;
    const tubeR = (outer === inner) ? outer : Math.sqrt(origin + rand() * (bound - origin));
    const u = this.arc * TWO_PI * rand() / 360;
    const v = TWO_PI * rand();
    const cx = R + tubeR * Math.cos(v);
    const pos = {
      x: cx * Math.cos(u) * (scale.x || 1),
      y: tubeR * Math.sin(v) * (scale.y || 1),
      z: cx * Math.sin(u) * (scale.z || 1)
    };
    const n = normalize(pos);
    const vel = { x: n.x * 0.05, y: n.y * 0.05, z: n.z * 0.05 };
    const rp = rotateYXY(pos, rotation);
    const rv = rotateYXY(vel, rotation);
    outPos.x = rp.x + (position.x || 0);
    outPos.y = rp.y + (position.y || 0);
    outPos.z = rp.z + (position.z || 0);
    outVel.x = rv.x;
    outVel.y = rv.y;
    outVel.z = rv.z;
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new ShapeTorus();
    s.majorRadius = getFloat(m.majorRadius, 0.5);
    s.minorRadius = getFloat(m.minorRadius, 0.1);
    s.radiusThickness = getFloat(m.radiusThickness, 1);
    s.arc = getFloat(m.arc, 360);
    return s;
  }
}

// ---------------------------------------------------------------------------
// ShapeHemisphere
// Native: like sphere but only the upper half (y >= 0).
//   r = cbrt(inner^3 + random * (outer^3 - inner^3))
//   theta = acos(random)            // [0, PI/2]  -> upper hemisphere only
//   phi = arc * TWO_PI * random / 360
//   pos = (r*sin(theta)*cos(phi), r*sin(theta)*sin(phi), r*cos(theta)) * scale
//   vel = normalize(pos) * 0.05
// Note: native uses theta = acos(random) where random in [0,1] gives theta in [0, PI/2].
// ---------------------------------------------------------------------------
class ShapeHemisphere extends Shape {
  constructor() {
    super();
    this.type = 'hemisphere';
    this.radius = 0.5;
    this.radiusThickness = 1;
    this.arc = 360;
  }
  _nbtData() {
    return {
      radius: tagFloat(this.radius),
      radiusThickness: tagFloat(this.radiusThickness),
      arc: tagFloat(this.arc)
    };
  }
  nextPosVel(outPos, outVel, position, rotation, scale, rng) {
    const rand = rng || Math.random;
    const outer = this.radius;
    const inner = (1 - this.radiusThickness) * this.radius;
    const origin = inner * inner * inner;
    const bound = outer * outer * outer;
    const r = (outer === inner) ? outer : Math.cbrt(origin + rand() * (bound - origin));
    // theta in [0, PI/2] -> upper hemisphere
    const theta = Math.acos(rand());
    const phi = this.arc * TWO_PI * rand() / 360;
    const pos = {
      x: r * Math.sin(theta) * Math.cos(phi) * (scale.x || 1),
      y: r * Math.sin(theta) * Math.sin(phi) * (scale.y || 1),
      z: r * Math.cos(theta) * (scale.z || 1)
    };
    let n = normalize(pos);
    if (n.x === 0 && n.y === 0 && n.z === 0) {
      // Pick a random upward-pointing unit vector
      const a = Math.random() * TWO_PI;
      n = { x: Math.cos(a) * 0.5, y: Math.sqrt(0.75), z: Math.sin(a) * 0.5 };
    }
    const vel = { x: n.x * 0.05, y: n.y * 0.05, z: n.z * 0.05 };
    const rp = rotateYXY(pos, rotation);
    const rv = rotateYXY(vel, rotation);
    outPos.x = rp.x + (position.x || 0);
    outPos.y = rp.y + (position.y || 0);
    outPos.z = rp.z + (position.z || 0);
    outVel.x = rv.x;
    outVel.y = rv.y;
    outVel.z = rv.z;
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new ShapeHemisphere();
    s.radius = getFloat(m.radius, 0.5);
    s.radiusThickness = getFloat(m.radiusThickness, 1);
    s.arc = getFloat(m.arc, 360);
    return s;
  }
}

// ---------------------------------------------------------------------------
// Shape registry
// ---------------------------------------------------------------------------
const ShapeTypeMap = {
  sphere: ShapeSphere,
  box: ShapeBox,
  cone: ShapeCone,
  circle: ShapeCircle,
  cylinder: ShapeCylinder,
  dot: ShapeDot,
  point: ShapePoint,
  line: ShapeLine,
  torus: ShapeTorus,
  hemisphere: ShapeHemisphere
};

// ---------------------------------------------------------------------------
// createShape - convenience factory used by the preview renderer.
// Given the shape sub-object of a ShapeSetting ({type, radius, ...})
// it instantiates the matching Shape class and copies fields across.
// ---------------------------------------------------------------------------
function createShape(shapeSetting) {
  if (!shapeSetting || !shapeSetting.type) return new ShapeSphere();
  const cls = ShapeTypeMap[shapeSetting.type] || ShapeSphere;
  const shape = new cls();
  for (const key of Object.keys(shapeSetting)) {
    if (key !== 'type' && shape[key] !== undefined) {
      shape[key] = shapeSetting[key];
    }
  }
  return shape;
}

// ---------------------------------------------------------------------------
// Tag helpers (inline to avoid circular dependency issues)
// ---------------------------------------------------------------------------
function tagString(v) { return { type: 8, value: v }; }
function tagFloat(v) { return { type: 5, value: v }; }
function tagInt(v) { return { type: 3, value: v }; }
function tagCompound(o) { return { type: 10, value: o }; }

window.ShapeTypeMap = ShapeTypeMap;
window.createShape = createShape;
window.ShapeSphere = ShapeSphere;
window.ShapeBox = ShapeBox;
window.ShapeCone = ShapeCone;
window.ShapeCircle = ShapeCircle;
window.ShapeCylinder = ShapeCylinder;
window.ShapeDot = ShapeDot;
window.ShapePoint = ShapePoint;
window.ShapeLine = ShapeLine;
window.ShapeTorus = ShapeTorus;
window.ShapeHemisphere = ShapeHemisphere;
