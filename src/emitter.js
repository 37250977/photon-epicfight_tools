// Photon Particle Editor - Config classes (ParticleConfig, BeamConfig, TrailConfig, emitter data)

// ====== 发射器配置 ======
class ParticleConfig {
  constructor() {
    this.duration = 100;
    this.looping = true;
    this.prewarm = false;
    this.startDelay = new Constant(0);
    this.startLifetime = new Constant(100);
    this.startSpeed = new Constant(1);
    this.startSize = new NF3(new Constant(0.1), new Constant(0.1), new Constant(0.1));
    this.startRotation = new NF3(new Constant(0), new Constant(0), new Constant(0));
    this.startColor = new Color(-1);
    this.simulationSpace = 'Local';
    this.maxParticles = 2000;
    this.parallelUpdate = false;
    this.parallelRendering = false;
    this.emission = new EmissionSetting();
    this.shape = new ShapeSetting();
    this.material = new MaterialSetting();
    this.renderer = new RendererSettingParticle();
    this.physics = new PhysicsSetting();
    this.drag = new DragSetting();
    this.lights = new LightOverLifetimeSetting();
    this.velocityOverLifetime = new VelocityOverLifetimeSetting();
    this.inheritVelocity = new InheritVelocitySetting();
    this.lifetimeByEmitterSpeed = new LifetimeByEmitterSpeedSetting();
    this.forceOverLifetime = new ForceOverLifetimeSetting();
    this.colorOverLifetime = new ColorOverLifetimeSetting();
    this.colorBySpeed = new ColorBySpeedSetting();
    this.sizeOverLifetime = new SizeOverLifetimeSetting();
    this.sizeBySpeed = new SizeBySpeedSetting();
    this.rotationOverLifetime = new RotationOverLifetimeSetting();
    this.rotationBySpeed = new RotationBySpeedSetting();
    this.noise = new NoiseSetting();
    this.uvAnimation = new UVAnimationSetting();
    this.trails = new TrailsSetting();
    this.subEmitters = new SubEmittersSetting();
  }
  serialize() {
    return {
      duration: tagInt(this.duration),
      looping: tagBool(this.looping),
      prewarm: tagBool(this.prewarm),
      startDelay: tagCompound(NF_serialize(this.startDelay)),
      startLifetime: tagCompound(NF_serialize(this.startLifetime)),
      startSpeed: tagCompound(NF_serialize(this.startSpeed)),
      startSize: tagCompound(this.startSize.toNBT()),
      startRotation: tagCompound(this.startRotation.toNBT()),
      startColor: tagCompound(NF_serialize(this.startColor)),
      simulationSpace: tagString(this.simulationSpace),
      maxParticles: tagInt(this.maxParticles),
      parallelUpdate: tagBool(this.parallelUpdate),
      parallelRendering: tagBool(this.parallelRendering),
      emission: tagCompound(this.emission.serialize()),
      shape: tagCompound(this.shape.serialize()),
      material: tagCompound(this.material.serialize()),
      renderer: tagCompound(this.renderer.serialize()),
      physics: tagCompound(this.physics.serialize()),
      drag: tagCompound(this.drag.serialize()),
      lights: tagCompound(this.lights.serialize()),
      velocityOverLifetime: tagCompound(this.velocityOverLifetime.serialize()),
      inheritVelocity: tagCompound(this.inheritVelocity.serialize()),
      lifetimeByEmitterSpeed: tagCompound(this.lifetimeByEmitterSpeed.serialize()),
      forceOverLifetime: tagCompound(this.forceOverLifetime.serialize()),
      colorOverLifetime: tagCompound(this.colorOverLifetime.serialize()),
      colorBySpeed: tagCompound(this.colorBySpeed.serialize()),
      sizeOverLifetime: tagCompound(this.sizeOverLifetime.serialize()),
      sizeBySpeed: tagCompound(this.sizeBySpeed.serialize()),
      rotationOverLifetime: tagCompound(this.rotationOverLifetime.serialize()),
      rotationBySpeed: tagCompound(this.rotationBySpeed.serialize()),
      noise: tagCompound(this.noise.serialize()),
      uvAnimation: tagCompound(this.uvAnimation.serialize()),
      trails: tagCompound(this.trails.serialize()),
      subEmitters: tagCompound(this.subEmitters.serialize())
    };
  }
  static deserialize(map) {
    const c = new ParticleConfig();
    c.duration = getInt(map.duration, 100);
    c.looping = getBool(map.looping, true);
    c.prewarm = getBool(map.prewarm, false);
    if (map.startDelay) c.startDelay = NF_deserialize(map.startDelay);
    if (map.startLifetime) c.startLifetime = NF_deserialize(map.startLifetime);
    if (map.startSpeed) c.startSpeed = NF_deserialize(map.startSpeed);
    if (map.startSize) {
      const startSizeMap = getCompound(map.startSize);
      // Legacy FX files (no simulationSpace) store startSize as a single NumberFunction.
      if (map.simulationSpace === undefined && (startSizeMap.x === undefined || startSizeMap.y === undefined || startSizeMap.z === undefined)) {
        const number = NF_deserialize(map.startSize);
        c.startSize = new NF3(number, number, number);
      } else {
        c.startSize = NF3.deserialize(map.startSize);
      }
    }
    if (map.startRotation) {
      c.startRotation = NF3.deserialize(map.startRotation);
      // Legacy FX files swapped rotation axes (z, y, x).
      if (map.simulationSpace === undefined) {
        const old = c.startRotation;
        c.startRotation = new NF3(old.z, old.y, old.x);
      }
    }
    if (map.startColor) c.startColor = NF_deserialize(map.startColor);
    c.simulationSpace = map.simulationSpace === undefined ? 'World' : getString(map.simulationSpace, 'Local');
    c.maxParticles = getInt(map.maxParticles, 2000);
    c.parallelUpdate = getBool(map.parallelUpdate, false);
    c.parallelRendering = getBool(map.parallelRendering, false);
    if (map.emission) c.emission = EmissionSetting.deserialize(getCompound(map.emission));
    if (map.shape) c.shape = ShapeSetting.deserialize(getCompound(map.shape));
    if (map.material) c.material = MaterialSetting.deserialize(getCompound(map.material));
    if (map.renderer) c.renderer = RendererSettingParticle.deserialize(getCompound(map.renderer));
    if (map.physics) c.physics = PhysicsSetting.deserialize(getCompound(map.physics));
    if (map.drag) c.drag = DragSetting.deserialize(getCompound(map.drag));
    if (map.lights) c.lights = LightOverLifetimeSetting.deserialize(getCompound(map.lights));
    if (map.velocityOverLifetime) c.velocityOverLifetime = VelocityOverLifetimeSetting.deserialize(getCompound(map.velocityOverLifetime));
    if (map.inheritVelocity) c.inheritVelocity = InheritVelocitySetting.deserialize(getCompound(map.inheritVelocity));
    if (map.lifetimeByEmitterSpeed) c.lifetimeByEmitterSpeed = LifetimeByEmitterSpeedSetting.deserialize(getCompound(map.lifetimeByEmitterSpeed));
    if (map.forceOverLifetime) c.forceOverLifetime = ForceOverLifetimeSetting.deserialize(getCompound(map.forceOverLifetime));
    if (map.colorOverLifetime) c.colorOverLifetime = ColorOverLifetimeSetting.deserialize(getCompound(map.colorOverLifetime));
    if (map.colorBySpeed) c.colorBySpeed = ColorBySpeedSetting.deserialize(getCompound(map.colorBySpeed));
    if (map.sizeOverLifetime) c.sizeOverLifetime = SizeOverLifetimeSetting.deserialize(getCompound(map.sizeOverLifetime));
    if (map.sizeBySpeed) c.sizeBySpeed = SizeBySpeedSetting.deserialize(getCompound(map.sizeBySpeed));
    if (map.rotationOverLifetime) c.rotationOverLifetime = RotationOverLifetimeSetting.deserialize(getCompound(map.rotationOverLifetime));
    if (map.rotationBySpeed) c.rotationBySpeed = RotationBySpeedSetting.deserialize(getCompound(map.rotationBySpeed));
    if (map.noise) c.noise = NoiseSetting.deserialize(getCompound(map.noise));
    if (map.uvAnimation) c.uvAnimation = UVAnimationSetting.deserialize(getCompound(map.uvAnimation));
    if (map.trails) c.trails = TrailsSetting.deserialize(getCompound(map.trails));
    if (map.subEmitters) c.subEmitters = SubEmittersSetting.deserialize(getCompound(map.subEmitters));
    return c;
  }
}

// ====== BeamConfig ======
// Matches Photon BeamConfig.java: duration, looping, startDelay, end, width, emitRate, color,
// material, renderer, uvAnimation, lights
class BeamConfig {
  constructor() {
    this.duration = 100; this.looping = true; this.startDelay = new Constant(0);
    this.end = { x: 3, y: 0, z: 0 };
    this.width = new Constant(0.2);
    this.emitRate = new Constant(0);
    this.color = new Color();
    this.material = new MaterialSetting();
    // Native: new TextureMaterial(new ResourceLocation("photon:textures/particle/laser.png"))
    this.material.material = {
      _type: 'TextureMaterial',
      texture: 'photon:textures/particle/laser.png',
      discardThreshold: 0.01
    };
    this.renderer = new RendererSettingBeam();
    this.uvAnimation = new UVAnimationSetting();
    this.lights = new LightOverLifetimeSetting();
  }
  serialize() {
    return {
      duration: tagInt(this.duration), looping: tagBool(this.looping),
      startDelay: tagCompound(NF_serialize(this.startDelay)),
      end: tagCompound({ x: tagFloat(this.end.x), y: tagFloat(this.end.y), z: tagFloat(this.end.z) }),
      width: tagCompound(NF_serialize(this.width)),
      emitRate: tagCompound(NF_serialize(this.emitRate)),
      color: tagCompound(NF_serialize(this.color)),
      material: tagCompound(this.material.serialize()),
      renderer: tagCompound(this.renderer.serialize()),
      uvAnimation: tagCompound(this.uvAnimation.serialize()),
      lights: tagCompound(this.lights.serialize())
    };
  }
  static deserialize(map) {
    const c = new BeamConfig();
    c.duration = getInt(map.duration, 100);
    c.looping = getBool(map.looping, true);
    if (map.startDelay) c.startDelay = NF_deserialize(map.startDelay);
    if (map.end) { const e = getCompound(map.end); c.end = { x: getFloat(e.x, 3), y: getFloat(e.y, 0), z: getFloat(e.z, 0) }; }
    if (map.width) c.width = NF_deserialize(map.width);
    if (map.emitRate) c.emitRate = NF_deserialize(map.emitRate);
    if (map.color) c.color = NF_deserialize(map.color);
    if (map.material) c.material = MaterialSetting.deserialize(getCompound(map.material));
    if (map.renderer) c.renderer = RendererSettingBeam.deserialize(getCompound(map.renderer));
    if (map.uvAnimation) c.uvAnimation = UVAnimationSetting.deserialize(getCompound(map.uvAnimation));
    if (map.lights) c.lights = LightOverLifetimeSetting.deserialize(getCompound(map.lights));
    return c;
  }
}

// ====== TrailConfig ======
// Matches Photon TrailConfig.java: duration, looping, startDelay, time, minVertexDistance,
// smoothInterpolation, calculateSmoothByShader, parallelRendering, uvMode,
// widthOverTrail, colorOverTrail, material, renderer, lights, uvAnimation
class TrailConfig {
  constructor() {
    this.duration = 100;
    this.looping = true;
    this.startDelay = new Constant(0);
    this.time = 20;
    this.minVertexDistance = 0.05;
    this.smoothInterpolation = true;
    this.calculateSmoothByShader = false;
    this.parallelRendering = false;
    this.uvMode = 'Stretch';
    this.widthOverTrail = new Constant(0.2);
    this.colorOverTrail = new Gradient();
    this.material = new MaterialSetting();
    this.renderer = new RendererSettingBeam();
    this.lights = new LightOverLifetimeSetting();
    this.uvAnimation = new UVAnimationSetting();
  }
  serialize() {
    return {
      duration: tagInt(this.duration),
      looping: tagBool(this.looping),
      startDelay: tagCompound(NF_serialize(this.startDelay)),
      time: tagInt(this.time),
      minVertexDistance: tagFloat(this.minVertexDistance),
      smoothInterpolation: tagBool(this.smoothInterpolation),
      calculateSmoothByShader: tagBool(this.calculateSmoothByShader),
      parallelRendering: tagBool(this.parallelRendering),
      uvMode: tagString(this.uvMode),
      widthOverTrail: tagCompound(NF_serialize(this.widthOverTrail)),
      colorOverTrail: tagCompound(NF_serialize(this.colorOverTrail)),
      material: tagCompound(this.material.serialize()),
      renderer: tagCompound(this.renderer.serialize()),
      lights: tagCompound(this.lights.serialize()),
      uvAnimation: tagCompound(this.uvAnimation.serialize())
    };
  }
  static deserialize(map) {
    const c = new TrailConfig();
    c.duration = getInt(map.duration, 100);
    c.looping = getBool(map.looping, true);
    if (map.startDelay) c.startDelay = NF_deserialize(map.startDelay);
    c.time = getInt(map.time, 20);
    c.minVertexDistance = getFloat(map.minVertexDistance, 0.05);
    c.smoothInterpolation = getBool(map.smoothInterpolation, true);
    c.calculateSmoothByShader = getBool(map.calculateSmoothByShader, false);
    c.parallelRendering = getBool(map.parallelRendering, false);
    c.uvMode = getString(map.uvMode, 'Stretch');
    if (map.widthOverTrail) c.widthOverTrail = NF_deserialize(map.widthOverTrail);
    if (map.colorOverTrail) c.colorOverTrail = NF_deserialize(map.colorOverTrail);
    if (map.material) c.material = MaterialSetting.deserialize(getCompound(map.material));
    if (map.renderer) c.renderer = RendererSettingBeam.deserialize(getCompound(map.renderer));
    if (map.lights) c.lights = LightOverLifetimeSetting.deserialize(getCompound(map.lights));
    if (map.uvAnimation) c.uvAnimation = UVAnimationSetting.deserialize(getCompound(map.uvAnimation));
    // Backward compatibility: old version didn't have smoothInterpolation field
    // and widthOverTrail values were 10x larger
    if (!map.smoothInterpolation) {
      if (c.widthOverTrail instanceof Constant) {
        c.widthOverTrail.number = c.widthOverTrail.number / 10;
      } else if (c.widthOverTrail instanceof Curve) {
        c.widthOverTrail.max = c.widthOverTrail.max / 10;
        c.widthOverTrail.min = c.widthOverTrail.min / 10;
        c.widthOverTrail.defaultValue = c.widthOverTrail.defaultValue / 10;
      }
    }
    return c;
  }
}

// ====== 发射器数据模型 ======
const _EMITTER_VER = 'v20260779'; console.log('[emitter.js] ' + _EMITTER_VER + ' loaded');
function createEmitterData(type) {
  switch (type) {
    case 'particle': return { name: '新粒子发射器', type, version: 2, delay: 0, config: new ParticleConfig(), transform: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1 }, rCol: 1, gCol: 1, bCol: 1, alpha: 1 };
    case 'beam': return { name: '新光束发射器', type, version: 2, delay: 0, config: new BeamConfig(), transform: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1 }, rCol: 1, gCol: 1, bCol: 1, alpha: 1 };
    case 'trail': return { name: '新拖尾发射器', type, version: 2, delay: 0, config: new TrailConfig(), transform: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1 }, rCol: 1, gCol: 1, bCol: 1, alpha: 1 };
    default: return createEmitterData('particle');
  }
}

function serializeEmitterData(em) {
  const map = {};
  map['_type'] = tagString(em.type);
  map['name'] = tagString(em.name);
  map['version'] = tagInt(em.version || 2);
  if (em.delay !== undefined && em.delay !== null) map['delay'] = tagInt(em.delay);
  // Native: config fields go under a "config" sub-compound (@Persisted(subPersisted = true))
  const configMap = em.config.serialize ? em.config.serialize() : {};
  map['config'] = tagCompound(configMap);
  if (em.transform) {
    const rx = em.transform.rx || 0, ry = em.transform.ry || 0, rz = em.transform.rz || 0;
    const q = _eulerToQuat(rx, ry, rz);
    map['transform'] = tagCompound({
      position: { x: tagFloat(em.transform.x || 0), y: tagFloat(em.transform.y || 0), z: tagFloat(em.transform.z || 0) },
      rotation: { x: tagFloat(q.x), y: tagFloat(q.y), z: tagFloat(q.z), w: tagFloat(q.w) },
      scale: { x: tagFloat(em.transform.sx || 1), y: tagFloat(em.transform.sy || 1), z: tagFloat(em.transform.sz || 1) }
    });
  }
  return map;
}

// Euler (degrees, YXZ order) ↔ Quaternion (native Transform format)
const _serEuler = new THREE.Euler();
const _serQuat = new THREE.Quaternion();
function _eulerToQuat(rx, ry, rz) {
  _serEuler.set(rx * Math.PI / 180, ry * Math.PI / 180, rz * Math.PI / 180, 'YXZ');
  _serQuat.setFromEuler(_serEuler);
  return { x: _serQuat.x, y: _serQuat.y, z: _serQuat.z, w: _serQuat.w };
}
function _quatToEuler(qx, qy, qz, qw) {
  _serQuat.set(qx, qy, qz, qw);
  _serEuler.setFromQuaternion(_serQuat, 'YXZ');
  return { rx: _serEuler.x * 180 / Math.PI, ry: _serEuler.y * 180 / Math.PI, rz: _serEuler.z * 180 / Math.PI };
}

function deserializeEmitterData(map) {
  const type = getString(map['_type'], 'particle');
  const em = createEmitterData(type);
  em.name = getString(map.name, '未命名');
  em.version = map['version'] !== undefined ? getInt(map['version'], 2) : getInt(map['_version'], 2);
  em.delay = getInt(map.delay, 0);
  // Accept both nested "config" (native modern) and flat (legacy/web-old) formats
  const cfg = map.config ? getCompound(map.config) : map;
  switch (type) {
    case 'particle': em.config = ParticleConfig.deserialize(cfg); break;
    case 'beam': em.config = BeamConfig.deserialize(cfg); break;
    case 'trail': em.config = TrailConfig.deserialize(cfg); break;
  }
  if (map.transform) {
    const tr = getCompound(map.transform);
    const pos = getCompound(tr.position || tr.localPosition || {});
    const rot = getCompound(tr.rotation || tr.localRotation || {});
    const scl = getCompound(tr.scale || tr.localScale || {});
    // Convert Quaternion (native) back to Euler degrees (web internal)
    const euler = _quatToEuler(getFloat(rot.x, 0), getFloat(rot.y, 0), getFloat(rot.z, 0), getFloat(rot.w, 1));
    em.transform = {
      x: getFloat(pos.x, 0), y: getFloat(pos.y, 0), z: getFloat(pos.z, 0),
      rx: euler.rx, ry: euler.ry, rz: euler.rz,
      sx: getFloat(scl.x, 1), sy: getFloat(scl.y, 1), sz: getFloat(scl.z, 1)
    };
  }
  return em;
}

// ====== 全局状态 ======
// Native TileParticle rawVertexes = {(-1,-1,0), (-1,1,0), (1,1,0), (1,-1,0)} — 2x2 quad.
// renderer.js createParticleGeo matches this, so size value maps 1:1 to native.
const PARTICLE_SIZE_SCALE = 1.0;

const app = {
  emitters: [],
  selectedIdx: -1,
  paused: false,
  age: 0,
  lifetime: 100,
  particles: [],
  scene: null,
  camera: null,
  renderer: null,
  clock: null,
  playTime: 0,
  maxParticles: 10000,
  previewQuality: 1.0,
  get maxParticlesComputed() {
    let max = 2000;
    for (const em of app.emitters) {
      if (em.config && em.config.maxParticles) {
        const qmax = Math.max(1, Math.floor(em.config.maxParticles * app.previewQuality));
        if (qmax > max) max = qmax;
      }
    }
    return max;
  }
};

function getSelectedEmitter() {
  return app.selectedIdx >= 0 && app.selectedIdx < app.emitters.length ? app.emitters[app.selectedIdx] : null;
}
