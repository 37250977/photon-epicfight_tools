// Photon Particle Editor - Setting classes matching native Photon (LD Lib) NBT format.
// Native reference: com.lowdragmc.photon.client.gameobject.emitter.data.*
//
// Serialization uses field names matching the Java @Persisted fields exactly so that
// FX/FXPROJ files saved from the native editor can be opened here and re-exported
// without changing their semantic meaning.
//
// All `toNBT()` methods produce a CompoundTag that round-trips through `fromNBT()`.
// Unknown or legacy tags are tolerated on read to support older FX files.

// PerlinNoise is defined in math.js and used here for NoiseSetting.

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

// Read a NumberFunction from a CompoundTag. Recognizes all native NumberFunction
// subtypes by their `_type` discriminator. Also handles legacy formats where the
// type was omitted but the shape of the tag is recognizable (e.g. `number`,
// `curves`, `curves0` + `curves1`).
function nfFromNBT(nbt) {
  if (!nbt) return new Constant(0);
  if (typeof nbt === 'number') return new Constant(nbt);
  if (nbt.type === TAG_Int || nbt.type === TAG_Float || nbt.type === TAG_Double || nbt.type === TAG_Long) {
    return new Constant(getNumberField(nbt, 0));
  }
  const m = (nbt.type === TAG_Compound) ? nbt.value : nbt;
  if (!m || typeof m !== 'object') return new Constant(0);
  let type = null;
  if (m._type) {
    type = (typeof m._type === 'string') ? m._type :
           (m._type && m._type.value !== undefined) ? m._type.value : null;
  }
  if (type === null) {
    if (m.number !== undefined) type = 'Constant';
    else if (m.curves0 !== undefined) type = 'RandomCurve';
    else if (m.curves !== undefined) type = 'Curve';
    // Gradient format: has a/r/g/b float lists
    else if (m.a !== undefined && m.r !== undefined && m.g !== undefined && m.b !== undefined) type = 'Gradient';
    // RandomGradient: has a and b sub-compounds that look like GradientColor
    else if (m.a !== undefined && m.b !== undefined && getCompound(m.a).a !== undefined) type = 'RandomGradient';
    // RandomConstant/RandomColor: has a and b numeric fields
    else if (m.a !== undefined && m.b !== undefined) {
      const valA = getNumberField(m.a, 0), valB = getNumberField(m.b, 0);
      if ((Math.abs(valA) > 1000 && m.a && m.a.type === TAG_Int) ||
          (Math.abs(valB) > 1000 && m.b && m.b.type === TAG_Int)) {
        type = 'RandomColor';
      } else {
        type = 'RandomConstant';
      }
    }
    else type = 'Constant';
  }
  switch (type) {
    case 'Constant':
      return Constant.fromNBT(nbt);
    case 'RandomConstant':
      return RandomConstant.fromNBT(nbt);
    case 'Color':
      return Color.fromNBT(nbt);
    case 'Curve':
      return Curve.fromNBT(nbt);
    case 'RandomCurve':
      return RandomCurve.fromNBT(nbt);
    case 'Gradient':
      return Gradient.fromNBT(nbt);
    case 'RandomColor':
      return RandomColor.fromNBT(nbt);
    case 'RandomGradient':
      return RandomGradient.fromNBT(nbt);
    default:
      return new Constant(0);
  }
}

function nfToNBT(nf) {
  if (!nf) return { _type: tagString('Constant'), number: tagFloat(0) };
  if (typeof nf.toNBT === 'function') return nf.toNBT();
  return { _type: tagString('Constant'), number: tagFloat(0) };
}

function colorFromGradientNBT(nbt) { return Gradient.fromNBT(nbt); }

// -----------------------------------------------------------------------------
// ToggleGroup - base class for settings that can be enabled/disabled.
// -----------------------------------------------------------------------------
class ToggleGroup {
  constructor() { this.enable = true; }
  toNBT() { return { enable: tagBool(this.enable) }; }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const t = new ToggleGroup();
    t.enable = getBool(m.enable, true);
    return t;
  }
}

// -----------------------------------------------------------------------------
// EmissionSetting - emission rate, mode and bursts.
// Native: emissionRate (NumberFunction), emissionMode (Mode: Exacting / Random),
//         bursts (list of Burst: time (int), count (NF), cycles (int),
//                 interval (int), probability (float)).
// -----------------------------------------------------------------------------
class EmissionSetting {
  constructor() {
    this.emissionRate = new Constant(0.5);
    this.emissionMode = 'Exacting'; // 'Exacting' | 'Random'
    this.bursts = []; // array of {time, count, cycles, interval, probability}
  }

  toNBT() {
    const list = tagList(TAG_Compound, this.bursts.map(b => tagCompound({
      time: tagInt(b.time !== undefined ? b.time : 0),
      count: nfToNBT(b.count || new Constant(50)),
      cycles: tagInt(b.cycles !== undefined ? b.cycles : 1),
      interval: tagInt(b.interval !== undefined ? b.interval : 1),
      probability: tagFloat(b.probability !== undefined ? b.probability : 1)
    })));
    return {
      emissionRate: nfToNBT(this.emissionRate),
      emissionMode: tagString(this.emissionMode),
      bursts: list
    };
  }

  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new EmissionSetting();
    if (m.emissionRate) s.emissionRate = nfFromNBT(m.emissionRate);
    else if (m.rate) s.emissionRate = nfFromNBT(m.rate); // legacy fallback
    if (m.emissionMode) s.emissionMode = getString(m.emissionMode, 'Exacting');
    else if (m.mode) s.emissionMode = getString(m.mode, 'Exacting');
    const bl = m.bursts && m.bursts.type === TAG_List ? m.bursts.value.list :
               (Array.isArray(m.bursts) ? m.bursts : []);
    s.bursts = bl.map(b => {
      const bm = getCompound(b);
      return {
        time: getInt(bm.time, 0),
        count: (bm.count !== undefined) ? nfFromNBT(bm.count) : new Constant(50),
        cycles: getInt(bm.cycles, 1),
        interval: getInt(bm.interval, 1),
        probability: getFloat(bm.probability, 1)
      };
    });
    return s;
  }

  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return EmissionSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// ShapeSetting - IShape and particle spawn transform (NF3 position/rotation/scale).
// Native: shape (IShape - serialized under its own name), position/rotation/scale
//         are NumberFunction3.
// -----------------------------------------------------------------------------
class ShapeSetting {
  constructor() {
    // Shape - native Photon uses a registered IShape. The `type` here is the
    // lowercase LDLib registry name (sphere/box/cone/circle/cylinder/dot/point).
    // Fields match the Java @Configurable fields on each shape exactly.
    this.shape = {
      type: 'sphere',
      radius: 0.5,
      radiusThickness: 1.0,
      arc: 360,
      angle: 25,
      emitFrom: 'Volume'
    };
    this.position = new NF3(0, 0, 0);
    this.rotation = new NF3(0, 0, 0);
    this.scale = new NF3(1, 1, 1);
  }

  toNBT() {
    // Native: IShape serializes to a compound with shape-specific fields
    // plus a hidden `_type` discriminator. We emit *only* the fields that
    // the current shape type owns, matching Java's @Configurable fields.
    const knownFields = {
      sphere:   ['radius', 'radiusThickness', 'arc'],
      circle:   ['radius', 'radiusThickness', 'arc'],
      cylinder: ['radius', 'radiusThickness', 'arc'],
      cone:     ['angle', 'radius', 'radiusThickness', 'arc'],
      box:      ['emitFrom'],
      dot:      [],
      point:    []
    };
    const fields = knownFields[this.shape.type] || ['radius', 'radiusThickness', 'arc'];
    const shapeTag = {};
    for (const k of fields) {
      const v = this.shape[k];
      if (v === undefined) continue;
      if (typeof v === 'number') shapeTag[k] = Number.isInteger(v) ? tagInt(v) : tagFloat(v);
      else if (typeof v === 'string') shapeTag[k] = tagString(v);
    }
    shapeTag._type = tagString(this.shape.type || 'sphere');
    return {
      shape: tagCompound(shapeTag),
      position: nfToNBT(this.position),
      rotation: nfToNBT(this.rotation),
      scale: nfToNBT(this.scale)
    };
  }

  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new ShapeSetting();
    // Native types are all lowercase (sphere/box/cone/circle/cylinder/dot/point).
    // Accept legacy title-case too for robustness.
    const canonicalTypes = new Set(['sphere', 'box', 'cone', 'circle', 'cylinder', 'dot', 'point']);
    const normalizeType = (t) => {
      if (!t) return 'sphere';
      const lc = t.toLowerCase();
      if (canonicalTypes.has(lc)) return lc;
      if (lc === 'none') return 'dot';
      return 'sphere';
    };
    if (m.shape) {
      const sm = getCompound(m.shape);
      s.shape = {
        type: normalizeType(getString(sm._type, 'sphere')),
        radius: getFloat(sm.radius, 0.5),
        // accept `thickness` as a legacy alias for `radiusThickness`
        radiusThickness: sm.radiusThickness !== undefined ? getFloat(sm.radiusThickness, 1.0) : getFloat(sm.thickness, 1.0),
        arc: getFloat(sm.arc, 360),
        angle: getFloat(sm.angle, 25),
        emitFrom: getString(sm.emitFrom, 'Volume')
      };
    }
    if (m.position) s.position = NF3.fromNBT(m.position);
    if (m.rotation) s.rotation = NF3.fromNBT(m.rotation);
    if (m.scale) s.scale = NF3.fromNBT(m.scale);
    // legacy fallback
    if (!m.shape && m.type) {
      s.shape.type = normalizeType(getString(m.type, 'sphere'));
      if (m.radius !== undefined) s.shape.radius = getFloat(m.radius, 0.5);
    }
    return s;
  }

  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return ShapeSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// CullSetting - inside RendererSetting: culls particles outside a box.
// Native: Cull extends ToggleGroup with `from` (Vector3f) and `to` (Vector3f).
// -----------------------------------------------------------------------------
class CullSetting {
  constructor() {
    this.enable = false;
    this.from = {x: -0.5, y: -0.5, z: -0.5};
    this.to = {x: 0.5, y: 0.5, z: 0.5};
  }
  toNBT() {
    return {
      enable: tagBool(this.enable),
      from: tagCompound({x: tagFloat(this.from.x), y: tagFloat(this.from.y), z: tagFloat(this.from.z)}),
      to: tagCompound({x: tagFloat(this.to.x), y: tagFloat(this.to.y), z: tagFloat(this.to.z)})
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new CullSetting();
    s.enable = getBool(m.enable, false);
    if (m.from) {
      const f = getCompound(m.from);
      s.from = {x: getFloat(f.x, -0.5), y: getFloat(f.y, -0.5), z: getFloat(f.z, -0.5)};
    }
    if (m.to) {
      const t = getCompound(m.to);
      s.to = {x: getFloat(t.x, 0.5), y: getFloat(t.y, 0.5), z: getFloat(t.z, 0.5)};
    }
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return CullSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// MaterialSetting - blend mode, back-face culling, depth test/mask and an
// IMaterial (TextureMaterial or CustomShaderMaterial).
// Native Java fields: blendMode (BlendMode, itself serialized with @Persisted),
// cull (boolean), depthTest (boolean), depthMask (boolean),
// material (IMaterial serialized with its own serializeNBT).
// -----------------------------------------------------------------------------
class MaterialSetting {
  constructor() {
    this.enable = true;
    this.blendMode = {
      enableBlend: true,
      src: 'SRC_ALPHA',
      dst: 'ONE_MINUS_SRC_ALPHA',
      op: 'ADD',
      srcAlpha: 'ONE',
      dstAlpha: 'ZERO',
      opAlpha: 'ADD',
      blendFunc: 'ADD'
    };
    this.cull = true;
    this.depthTest = true;
    this.depthMask = false;
    this.material = {
      _type: 'TextureMaterial',
      // Java default is a ResourceLocation("textures/particle/glow.png") which defaults to minecraft: namespace
      texture: 'textures/particle/glow.png',
      discardThreshold: 0.01
    };
  }

  toNBT() {
    const blend = this.blendMode || {};
    // Normalize legacy names to Photon 1.20.1 native names when serializing.
    const normFactor = (v) => {
      const map = {
        'SourceAlpha': 'SRC_ALPHA', 'SrcAlpha': 'SRC_ALPHA',
        'OneMinusSourceAlpha': 'ONE_MINUS_SRC_ALPHA', 'OneMinusSrcAlpha': 'ONE_MINUS_SRC_ALPHA',
        'SourceColor': 'SRC_COLOR', 'SrcColor': 'SRC_COLOR',
        'OneMinusSourceColor': 'ONE_MINUS_SRC_COLOR', 'OneMinusSrcColor': 'ONE_MINUS_SRC_COLOR',
        'DestinationAlpha': 'DST_ALPHA', 'DstAlpha': 'DST_ALPHA',
        'OneMinusDestinationAlpha': 'ONE_MINUS_DST_ALPHA', 'OneMinusDstAlpha': 'ONE_MINUS_DST_ALPHA',
        'DestinationColor': 'DST_COLOR', 'DstColor': 'DST_COLOR',
        'OneMinusDestinationColor': 'ONE_MINUS_DST_COLOR', 'OneMinusDstColor': 'ONE_MINUS_DST_COLOR',
        'Zero': 'ZERO', 'One': 'ONE'
      };
      return map[v] || v;
    };
    // Native BlendFuc enum: ADD, sub, REVERSE_sub, MIN, MAX (case-sensitive)
    const normBlendFunc = (v) => {
      const map = {
        'Add': 'ADD', 'ADD': 'ADD',
        'Subtract': 'sub', 'sub': 'sub', 'SUBTRACT': 'sub',
        'ReverseSubtract': 'REVERSE_sub', 'REVERSE_sub': 'REVERSE_sub', 'REVERSE_SUBTRACT': 'REVERSE_sub',
        'Min': 'MIN', 'MIN': 'MIN',
        'Max': 'MAX', 'MAX': 'MAX'
      };
      return map[v] || v;
    };
    const materialTag = {};
    for (const k in this.material) materialTag[k] = (typeof this.material[k] === 'string' ? tagString(this.material[k]) : (Number.isInteger(this.material[k]) ? tagInt(this.material[k]) : tagFloat(this.material[k])));
    if (this.material._type === 'CustomShaderMaterial') {
      // Native stores shader + uniform compound
      materialTag.shader = tagString(this.material.shader || 'photon:circle');
      // uniformTag: { uniforms: { name: [floats], ... }, samplers: {index: path} }
      if (this.material.uniformTag) {
        const uniforms = this.material.uniformTag.uniforms || {};
        const samplers = this.material.uniformTag.samplers || {};
        const uTag = {};
        for (const k in uniforms) {
          const arr = Array.isArray(uniforms[k]) ? uniforms[k] : [uniforms[k]];
          uTag[k] = tagList(TAG_Float, arr.map(v => tagFloat(v)));
        }
        const sTag = {};
        for (const k in samplers) sTag[k] = tagString(samplers[k]);
        materialTag.uniform = tagCompound({
          uniforms: tagCompound(uTag),
          samplers: tagCompound(sTag)
        });
      }
    } else {
      materialTag.texture = tagString(this.material.texture || 'textures/particle/glow.png');
      materialTag.discardThreshold = tagFloat(this.material.discardThreshold !== undefined ? this.material.discardThreshold : 0.01);
    }
    materialTag._type = tagString(this.material._type || 'TextureMaterial');

    return {
      enable: tagBool(this.enable !== false),
      blendMode: tagCompound({
        enableBlend: tagBool(blend.enableBlend !== false),
        srcColorFactor: tagString(normFactor(blend.src || 'SourceAlpha')),
        dstColorFactor: tagString(normFactor(blend.dst || 'OneMinusSourceAlpha')),
        srcAlphaFactor: tagString(normFactor(blend.srcAlpha || 'One')),
        dstAlphaFactor: tagString(normFactor(blend.dstAlpha || 'OneMinusSourceAlpha')),
        blendFunc: tagString(normBlendFunc(blend.blendFunc || 'Add')),
        src: tagString(blend.src || 'SourceAlpha'),
        dst: tagString(blend.dst || 'OneMinusSourceAlpha'),
        op: tagString(blend.op || 'Add'),
        srcAlpha: tagString(blend.srcAlpha || 'One'),
        dstAlpha: tagString(blend.dstAlpha || 'OneMinusSourceAlpha'),
        opAlpha: tagString(blend.opAlpha || 'Add')
      }),
      cull: tagBool(!!this.cull),
      depthTest: tagBool(!!this.depthTest),
      depthMask: tagBool(!!this.depthMask),
      material: tagCompound(materialTag)
    };
  }

  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new MaterialSetting();
    // Defaults match Java MaterialSetting: enable=true, cull=false, depthTest=true, depthMask=false.
    // When the tag is present, its value is authoritative.
    if (m.enable !== undefined) s.enable = getBool(m.enable, true);
    if (m.blendMode) {
      const bm = getCompound(m.blendMode);
      // Prefer native names (srcColorFactor, dstColorFactor, srcAlphaFactor, dstAlphaFactor, blendFunc).
      // Fall back to legacy web aliases (src, dst, srcAlpha, dstAlpha, op) for files we wrote earlier.
      const rawSrc = getString(bm.srcColorFactor, bm.src !== undefined ? getString(bm.src, 'SourceAlpha') : 'SourceAlpha');
      const rawDst = getString(bm.dstColorFactor, bm.dst !== undefined ? getString(bm.dst, 'OneMinusSourceAlpha') : 'OneMinusSourceAlpha');
      const rawSrcAlpha = getString(bm.srcAlphaFactor, bm.srcAlpha !== undefined ? getString(bm.srcAlpha, 'One') : 'One');
      const rawDstAlpha = getString(bm.dstAlphaFactor, bm.dstAlpha !== undefined ? getString(bm.dstAlpha, 'OneMinusSourceAlpha') : 'OneMinusSourceAlpha');
      const rawFunc = getString(bm.blendFunc, bm.op !== undefined ? getString(bm.op, 'Add') : 'Add');
      // Map native BlendFuc enum names back to web-internal display names
      const denormFunc = (v) => {
        const map = {
          'ADD': 'Add', 'Add': 'Add',
          'sub': 'Subtract', 'Subtract': 'Subtract', 'SUBTRACT': 'Subtract',
          'REVERSE_sub': 'ReverseSubtract', 'ReverseSubtract': 'ReverseSubtract', 'REVERSE_SUBTRACT': 'ReverseSubtract',
          'MIN': 'Min', 'Min': 'Min',
          'MAX': 'Max', 'Max': 'Max'
        };
        return map[v] || v;
      };
      // Keep the web-internal aliases ("SourceAlpha" style) for display/editing.
      const denorm = (v) => {
        const map = {
          'SRC_ALPHA': 'SourceAlpha', 'ONE_MINUS_SRC_ALPHA': 'OneMinusSourceAlpha',
          'SRC_COLOR': 'SourceColor', 'ONE_MINUS_SRC_COLOR': 'OneMinusSourceColor',
          'DST_ALPHA': 'DestinationAlpha', 'ONE_MINUS_DST_ALPHA': 'OneMinusDestinationAlpha',
          'DST_COLOR': 'DestinationColor', 'ONE_MINUS_DST_COLOR': 'OneMinusDestinationColor',
          'ZERO': 'Zero', 'ONE': 'One'
        };
        return map[v] || v;
      };
      s.blendMode = {
        enableBlend: getBool(bm.enableBlend, true),
        src: denorm(rawSrc),
        dst: denorm(rawDst),
        op: denormFunc(rawFunc),
        srcAlpha: denorm(rawSrcAlpha),
        dstAlpha: denorm(rawDstAlpha),
        opAlpha: denormFunc(getString(bm.opAlpha, rawFunc)),
        blendFunc: denormFunc(rawFunc)
      };
    }
    if (m.cull !== undefined) s.cull = getBool(m.cull, false);
    if (m.depthTest !== undefined) s.depthTest = getBool(m.depthTest, true);
    if (m.depthMask !== undefined) s.depthMask = getBool(m.depthMask, false);
    if (m.material) {
      const mat = getCompound(m.material);
      const type = getString(mat._type, 'TextureMaterial');
      const out = {_type: type};
      if (type === 'CustomShaderMaterial') {
        out.shader = getString(mat.shader, 'photon:circle');
        if (mat.uniform) {
          const uc = getCompound(mat.uniform);
          const uniforms = {};
          if (uc.uniforms) {
            const un = getCompound(uc.uniforms);
            for (const k in un) {
              const list = un[k];
              if (list && list.type === TAG_List) {
                uniforms[k] = list.value.list.map(v => v.value);
              }
            }
          }
          const samplers = {};
          if (uc.samplers) {
            const sn = getCompound(uc.samplers);
            for (const k in sn) samplers[k] = getString(sn[k], '');
          }
          out.uniformTag = {uniforms, samplers};
        }
      } else {
        out.texture = getString(mat.texture, 'textures/particle/glow.png');
        out.discardThreshold = getFloat(mat.discardThreshold, 0.01);
      }
      s.material = out;
    }
    return s;
  }

  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return MaterialSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// RendererSetting.Particle - layer, bloom, renderMode, culling, model flags.
// Native: layer (Opaque/Translucent), bloomEffect (bool),
// bloomColor (Color/Gradient/... NumberFunction),
// cull (Cull inside RendererSetting, NOT the one in MaterialSetting),
// plus renderMode (Billboard|Horizontal|Vertical|VerticalBillboard|Model),
// shade, useBlockUV, model.
// -----------------------------------------------------------------------------
class RendererSettingParticle {
  constructor() {
    this.layer = 'Translucent';
    this.bloomEffect = false;
    this.bloomColor = new Color(0xFFFFFFFF); // Color/Gradient/NumberFunction
    this.renderMode = 'Billboard';
    this.model = ''; // ResourceLocation for Model mode (e.g., 'photon:models/particle/my_model')
    this.shade = true;
    this.useBlockUV = true;
    this.cull = new CullSetting();
  }

  toNBT() {
    return {
      layer: tagString(this.layer),
      bloomEffect: tagBool(!!this.bloomEffect),
      bloomColor: nfToNBT(this.bloomColor),
      renderMode: tagString(this.renderMode),
      model: tagString(this.model || ''),
      shade: tagBool(!!this.shade),
      useBlockUV: tagBool(!!this.useBlockUV),
      cull: this.cull.toNBT()
    };
  }

  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new RendererSettingParticle();
    s.layer = getString(m.layer, 'Translucent');
    s.bloomEffect = getBool(m.bloomEffect, false);
    if (m.bloomColor) s.bloomColor = nfFromNBT(m.bloomColor);
    s.renderMode = getString(m.renderMode, 'Billboard');
    s.model = getString(m.model, '');
    s.shade = getBool(m.shade, true);
    s.useBlockUV = getBool(m.useBlockUV, true);
    if (m.cull) s.cull = CullSetting.fromNBT(m.cull);
    return s;
  }

  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return RendererSettingParticle.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// RendererSetting (beam/trail shared): layer, bloom, blend, depth.
// Native: same base fields, but beam/trail configs keep their own renderer.
// -----------------------------------------------------------------------------
class RendererSetting {
  constructor() {
    this.enable = true;
    this.layer = 'Translucent';
    this.bloomEffect = false;
    this.bloomColor = new Color(0xFFFFFFFF);
    this.cull = new CullSetting();
  }
  toNBT() {
    return {
      enable: tagBool(this.enable !== false),
      layer: tagString(this.layer),
      bloomEffect: tagBool(!!this.bloomEffect),
      bloomColor: nfToNBT(this.bloomColor),
      cull: this.cull.toNBT()
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new RendererSetting();
    if (m.enable !== undefined) s.enable = getBool(m.enable, true);
    s.layer = getString(m.layer, 'Translucent');
    s.bloomEffect = getBool(m.bloomEffect, false);
    if (m.bloomColor) s.bloomColor = nfFromNBT(m.bloomColor);
    if (m.cull) s.cull = CullSetting.fromNBT(m.cull);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return RendererSetting.fromNBT(nbt); }
}

class RendererSettingBeam {
  constructor() {
    this.layer = 'Translucent';
    this.bloomEffect = false;
    this.depthTest = true;
    this.depthMask = false;
    this.useTextureSheet = false;
    this.width = new Constant(0.1);
    this.colorOverTrail = new Gradient();
  }
  toNBT() {
    return {
      layer: tagString(this.layer),
      bloomEffect: tagBool(!!this.bloomEffect),
      depthTest: tagBool(!!this.depthTest),
      depthMask: tagBool(!!this.depthMask),
      useTextureSheet: tagBool(!!this.useTextureSheet),
      width: nfToNBT(this.width),
      colorOverTrail: nfToNBT(this.colorOverTrail)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new RendererSettingBeam();
    s.layer = getString(m.layer, 'Translucent');
    s.bloomEffect = getBool(m.bloomEffect, false);
    s.depthTest = getBool(m.depthTest, true);
    s.depthMask = getBool(m.depthMask, false);
    s.useTextureSheet = getBool(m.useTextureSheet, false);
    if (m.width) s.width = nfFromNBT(m.width);
    if (m.colorOverTrail) s.colorOverTrail = nfFromNBT(m.colorOverTrail);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return RendererSettingBeam.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// PhysicsSetting - particle physics and collision behavior.
// Native fields: hasCollision, removedWhenCollided, friction, gravity,
// bounceChance, bounceRate, bounceSpreadRate. All float NF except the two bools.
// -----------------------------------------------------------------------------
class PhysicsSetting {
  constructor() {
    this.enable = true; // ToggleGroup.enable field
    this.hasCollision = true;
    this.removedWhenCollided = false;
    this.friction = new Constant(1);
    this.gravity = new Constant(0);
    this.bounceChance = new Constant(1);
    this.bounceRate = new Constant(1);
    this.bounceSpreadRate = new Constant(0);
  }
  getFriction(particle) {
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['friction'] === undefined) rnd['friction'] = Math.random();
    return this.friction.getValue(particle.t, rnd['friction']);
  }
  getGravity(particle) {
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['gravity'] === undefined) rnd['gravity'] = Math.random();
    return this.gravity.getValue(particle.t, rnd['gravity']);
  }
  getBounceChance(particle) {
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['bounceChance'] === undefined) rnd['bounceChance'] = Math.random();
    return this.bounceChance.getValue(particle.t, rnd['bounceChance']);
  }
  getBounceRate(particle) {
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['bounceRate'] === undefined) rnd['bounceRate'] = Math.random();
    return this.bounceRate.getValue(particle.t, rnd['bounceRate']);
  }
  getBounceSpreadRate(particle) {
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['bounceSpreadRate'] === undefined) rnd['bounceSpreadRate'] = Math.random();
    return this.bounceSpreadRate.getValue(particle.t, rnd['bounceSpreadRate']);
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      hasCollision: tagBool(!!this.hasCollision),
      removedWhenCollided: tagBool(!!this.removedWhenCollided),
      friction: nfToNBT(this.friction),
      gravity: nfToNBT(this.gravity),
      bounceChance: nfToNBT(this.bounceChance),
      bounceRate: nfToNBT(this.bounceRate),
      bounceSpreadRate: nfToNBT(this.bounceSpreadRate)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new PhysicsSetting();
    s.enable = getBool(m.enable, true);
    s.hasCollision = getBool(m.hasCollision, true);
    s.removedWhenCollided = getBool(m.removedWhenCollided, false);
    if (m.friction) s.friction = nfFromNBT(m.friction);
    if (m.gravity) s.gravity = nfFromNBT(m.gravity);
    if (m.bounceChance) s.bounceChance = nfFromNBT(m.bounceChance);
    if (m.bounceRate) s.bounceRate = nfFromNBT(m.bounceRate);
    if (m.bounceSpreadRate) s.bounceSpreadRate = nfFromNBT(m.bounceSpreadRate);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return PhysicsSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// DragSetting - air resistance that slows particles over lifetime.
// Native: drag (NF, 0-1 multiplier per tick), enable toggle.
// Applied as: velocity *= (1 - drag * dt) each tick.
// -----------------------------------------------------------------------------
class DragSetting {
  constructor() {
    this.enable = false;
    this.drag = new Constant(0);
  }
  getDrag(particle) {
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['drag'] === undefined) rnd['drag'] = Math.random();
    return this.drag.getValue(particle.t !== undefined ? particle.t : 0, rnd['drag']);
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      drag: nfToNBT(this.drag)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new DragSetting();
    s.enable = getBool(m.enable, false);
    if (m.drag) s.drag = nfFromNBT(m.drag);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return DragSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// LightOverLifetimeSetting - fixed light (skyLight + blockLight) for particles.
// Native: skyLight (NumberFunction, 0-15), blockLight (NumberFunction, 0-15),
//         enable=true by default. getLight() returns sky<<20 | block<<4.
// -----------------------------------------------------------------------------
class LightOverLifetimeSetting {
  constructor() {
    this.enable = true;
    this.skyLight = new Constant(15);
    this.blockLight = new Constant(15);
  }
  getLight(particle) {
    const t = particle.t !== undefined ? particle.t : 0;
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['sky-light'] === undefined) rnd['sky-light'] = Math.random();
    if (rnd['block-light'] === undefined) rnd['block-light'] = Math.random();
    const sky = Math.max(0, Math.min(15, Math.floor(this.skyLight.getValue(t, rnd['sky-light']))));
    const block = Math.max(0, Math.min(15, Math.floor(this.blockLight.getValue(t, rnd['block-light']))));
    return (sky << 20) | (block << 4);
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      skyLight: nfToNBT(this.skyLight),
      blockLight: nfToNBT(this.blockLight)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new LightOverLifetimeSetting();
    s.enable = getBool(m.enable, true);
    if (m.skyLight) s.skyLight = nfFromNBT(m.skyLight);
    if (m.blockLight) s.blockLight = nfFromNBT(m.blockLight);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return LightOverLifetimeSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// VelocityOverLifetimeSetting - linear + orbital velocity modifiers.
// Native: linear (NF3, *0.05), orbitalMode, orbital (NF3), offset (NF3),
//         speedModifier (NF). getVelocityAddition() returns local addition.
// -----------------------------------------------------------------------------
class VelocityOverLifetimeSetting {
  constructor() {
    this.enable = false;
    this.linear = new NF3(0, 0, 0);
    this.orbital = new NF3(0, 0, 0);
    this.offset = new NF3(0, 0, 0);
    this.orbitalMode = 'AngularVelocity'; // AngularVelocity / LinearVelocity / FixedVelocity
    this.speedModifier = new Constant(1);
  }
  getVelocityAddition(particle) {
    const t = particle.t !== undefined ? particle.t : 0;
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['vol0'] === undefined) rnd['vol0'] = Math.random();
    if (rnd['vol1'] === undefined) rnd['vol1'] = Math.random();
    if (rnd['vol2'] === undefined) rnd['vol2'] = Math.random();
    const linearVal = this.linear.getValue(t, rnd['vol0']);
    const addition = { x: linearVal.x * 0.05, y: linearVal.y * 0.05, z: linearVal.z * 0.05 };
    const orbitalVal = this.orbital.getValue(t, rnd['vol1']);
    const center = this.offset.getValue(t, rnd['vol2']);
    if (orbitalVal.x !== 0 || orbitalVal.y !== 0 || orbitalVal.z !== 0) {
      const toPoint = { x: particle.localPos.x - center.x, y: particle.localPos.y - center.y, z: particle.localPos.z - center.z };
      const mode = this.orbitalMode || 'AngularVelocity';
      const _project = (v, axis) => {
        const dot = v.x * axis.x + v.y * axis.y + v.z * axis.z;
        return { x: axis.x * dot, y: axis.y * dot, z: axis.z * dot };
      };
      const _sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
      const _len = (v) => Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
      const _norm = (v) => { const l = _len(v); return l > 0.001 ? { x: v.x / l, y: v.y / l, z: v.z / l } : { x: 0, y: 0, z: 0 }; };
      const _cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
      const _rotateX = (v, ang) => ({ x: v.x, y: v.y * Math.cos(ang) - v.z * Math.sin(ang), z: v.y * Math.sin(ang) + v.z * Math.cos(ang) });
      const _rotateY = (v, ang) => ({ x: v.x * Math.cos(ang) + v.z * Math.sin(ang), y: v.y, z: -v.x * Math.sin(ang) + v.z * Math.cos(ang) });
      const _rotateZ = (v, ang) => ({ x: v.x * Math.cos(ang) - v.y * Math.sin(ang), y: v.x * Math.sin(ang) + v.y * Math.cos(ang), z: v.z });
      if (mode === 'AngularVelocity') {
        if (orbitalVal.x !== 0) {
          const radiusVec = _sub(toPoint, _project(toPoint, { x: 1, y: 0, z: 0 }));
          const rot = _rotateX(radiusVec, orbitalVal.x * 0.05);
          addition.x += rot.x - radiusVec.x; addition.y += rot.y - radiusVec.y; addition.z += rot.z - radiusVec.z;
        }
        if (orbitalVal.y !== 0) {
          const radiusVec = _sub(toPoint, _project(toPoint, { x: 0, y: 1, z: 0 }));
          const rot = _rotateY(radiusVec, orbitalVal.y * 0.05);
          addition.x += rot.x - radiusVec.x; addition.y += rot.y - radiusVec.y; addition.z += rot.z - radiusVec.z;
        }
        if (orbitalVal.z !== 0) {
          const radiusVec = _sub(toPoint, _project(toPoint, { x: 0, y: 0, z: 1 }));
          const rot = _rotateZ(radiusVec, orbitalVal.z * 0.05);
          addition.x += rot.x - radiusVec.x; addition.y += rot.y - radiusVec.y; addition.z += rot.z - radiusVec.z;
        }
      } else if (mode === 'LinearVelocity') {
        if (orbitalVal.x !== 0) {
          const radiusVec = _sub(toPoint, _project(toPoint, { x: 1, y: 0, z: 0 }));
          const r = _len(radiusVec);
          if (r > 0.001) { const rot = _rotateX(radiusVec, orbitalVal.x * 0.05 / r); addition.x += rot.x - radiusVec.x; addition.y += rot.y - radiusVec.y; addition.z += rot.z - radiusVec.z; }
        }
        if (orbitalVal.y !== 0) {
          const radiusVec = _sub(toPoint, _project(toPoint, { x: 0, y: 1, z: 0 }));
          const r = _len(radiusVec);
          if (r > 0.001) { const rot = _rotateY(radiusVec, orbitalVal.y * 0.05 / r); addition.x += rot.x - radiusVec.x; addition.y += rot.y - radiusVec.y; addition.z += rot.z - radiusVec.z; }
        }
        if (orbitalVal.z !== 0) {
          const radiusVec = _sub(toPoint, _project(toPoint, { x: 0, y: 0, z: 1 }));
          const r = _len(radiusVec);
          if (r > 0.001) { const rot = _rotateZ(radiusVec, orbitalVal.z * 0.05 / r); addition.x += rot.x - radiusVec.x; addition.y += rot.y - radiusVec.y; addition.z += rot.z - radiusVec.z; }
        }
      } else if (mode === 'FixedVelocity') {
        const toCenter = { x: center.x - particle.localPos.x, y: center.y - particle.localPos.y, z: center.z - particle.localPos.z };
        if (orbitalVal.x !== 0) {
          const dir = _norm(_cross(toCenter, { x: 1, y: 0, z: 0 }));
          addition.x += dir.x * orbitalVal.x * 0.05; addition.y += dir.y * orbitalVal.x * 0.05; addition.z += dir.z * orbitalVal.x * 0.05;
        }
        if (orbitalVal.y !== 0) {
          const dir = _norm(_cross(toCenter, { x: 0, y: 1, z: 0 }));
          addition.x += dir.x * orbitalVal.y * 0.05; addition.y += dir.y * orbitalVal.y * 0.05; addition.z += dir.z * orbitalVal.y * 0.05;
        }
        if (orbitalVal.z !== 0) {
          const dir = _norm(_cross(toCenter, { x: 0, y: 0, z: 1 }));
          addition.x += dir.x * orbitalVal.z * 0.05; addition.y += dir.y * orbitalVal.z * 0.05; addition.z += dir.z * orbitalVal.z * 0.05;
        }
      }
    }
    return addition;
  }
  getVelocityMultiplier(particle) {
    const t = particle.t !== undefined ? particle.t : 0;
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['vol-sm'] === undefined) rnd['vol-sm'] = Math.random();
    return this.speedModifier.getValue(t, rnd['vol-sm']);
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      linear: nfToNBT(this.linear),
      orbital: nfToNBT(this.orbital),
      offset: nfToNBT(this.offset),
      orbitalMode: tagString(this.orbitalMode),
      speedModifier: nfToNBT(this.speedModifier)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new VelocityOverLifetimeSetting();
    s.enable = getBool(m.enable, false);
    if (m.linear) s.linear = NF3.fromNBT(m.linear);
    if (m.orbital) s.orbital = NF3.fromNBT(m.orbital);
    if (m.offset) s.offset = NF3.fromNBT(m.offset);
    s.orbitalMode = getString(m.orbitalMode, 'AngularVelocity');
    if (m.speedModifier) s.speedModifier = nfFromNBT(m.speedModifier);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return VelocityOverLifetimeSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// InheritVelocitySetting - inherit emitter velocity at spawn or per-frame.
// -----------------------------------------------------------------------------
class InheritVelocitySetting {
  constructor() {
    this.enable = false;
    this.mode = 'Initial'; // 'Initial' | 'Current'
    this.multiply = new Constant(1);
  }
  getVelocity(emitter) {
    const t = emitter.t !== undefined ? emitter.t : 0;
    const rnd = emitter._memRandom || (emitter._memRandom = {});
    if (rnd['inheritVel'] === undefined) rnd['inheritVel'] = Math.random();
    const mult = this.multiply.getValue(t, rnd['inheritVel']);
    const ev = emitter.getVelocity ? emitter.getVelocity() : { x: 0, y: 0, z: 0 };
    return { x: ev.x * mult, y: ev.y * mult, z: ev.z * mult };
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      mode: tagString(this.mode),
      multiply: nfToNBT(this.multiply)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new InheritVelocitySetting();
    s.enable = getBool(m.enable, false);
    s.mode = getString(m.mode, 'Initial');
    if (m.multiply) s.multiply = nfFromNBT(m.multiply);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return InheritVelocitySetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// LifetimeByEmitterSpeedSetting - scale particle life by emitter speed.
// -----------------------------------------------------------------------------
class LifetimeByEmitterSpeedSetting {
  constructor() {
    this.enable = false;
    this.speedRange = {a: 0, b: 1}; // min/max speed for remap
    this.multiplier = new Curve(); // or Constant(1)
  }
  getLifetime(particle, emitter, initialLifetime) {
    const ev = emitter.getVelocity ? emitter.getVelocity() : { x: 0, y: 0, z: 0 };
    const value = Math.sqrt(ev.x * ev.x + ev.y * ev.y + ev.z * ev.z) * 20;
    const sr = this.speedRange || { a: 0, b: 1 };
    let t = 0;
    if (value < sr.a) { t = 0; }
    else if (value > sr.b) { t = 1; }
    else if (sr.b > sr.a) { t = (value - sr.a) / (sr.b - sr.a); }
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['lbes'] === undefined) rnd['lbes'] = Math.random();
    const mult = this.multiplier.getValue(t, rnd['lbes']);
    return Math.max(0.05, initialLifetime * mult);
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      speedRange: tagCompound({
        a: tagFloat(this.speedRange.a),
        b: tagFloat(this.speedRange.b)
      }),
      multiplier: nfToNBT(this.multiplier)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new LifetimeByEmitterSpeedSetting();
    s.enable = getBool(m.enable, false);
    if (m.speedRange) {
      const sr = getCompound(m.speedRange);
      s.speedRange = {a: getFloat(sr.a, 0), b: getFloat(sr.b, 1)};
    } else if (m.emitterSpeed) {
      const es = getCompound(m.emitterSpeed);
      s.speedRange = {a: getFloat(es.a, 0), b: getFloat(es.b, 1)};
    }
    if (m.multiplier) s.multiplier = nfFromNBT(m.multiplier);
    else if (m.curve) s.multiplier = nfFromNBT(m.curve);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return LifetimeByEmitterSpeedSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// ForceOverLifetimeSetting - per-axis force; world or local space.
// -----------------------------------------------------------------------------
class ForceOverLifetimeSetting {
  constructor() {
    this.enable = false;
    this.simulationSpace = 'Local'; // 'Local' | 'World'
    this.force = new NF3(0, 0, 0);
  }
  getForce(particle) {
    const t = particle.t !== undefined ? particle.t : 0;
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['fol'] === undefined) rnd['fol'] = Math.random();
    const f = this.force.getValue(t, rnd['fol']);
    return { x: f.x * 0.05, y: f.y * 0.05, z: f.z * 0.05 };
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      simulationSpace: tagString(this.simulationSpace),
      force: nfToNBT(this.force)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new ForceOverLifetimeSetting();
    s.enable = getBool(m.enable, false);
    s.simulationSpace = getString(m.simulationSpace, 'Local');
    if (m.force) s.force = NF3.fromNBT(m.force);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return ForceOverLifetimeSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// ColorOverLifetimeSetting / ColorBySpeedSetting - color multiplier curves.
// Native uses a NumberFunction which is usually a Gradient but can be a plain
// Color, RandomColor, RandomGradient. color = baseColor * colorOverLifetime.
// -----------------------------------------------------------------------------
class ColorOverLifetimeSetting {
  constructor() {
    this.enable = false;
    this.color = new Gradient(); // NumberFunction (usually Gradient / Color)
  }
  getColor(particle) {
    const t = particle.t !== undefined ? particle.t : 0;
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['col'] === undefined) rnd['col'] = Math.random();
    return this.color.getValue(t, rnd['col']) >>> 0;
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      color: nfToNBT(this.color)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new ColorOverLifetimeSetting();
    s.enable = getBool(m.enable, false);
    if (m.color) s.color = nfFromNBT(m.color);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return ColorOverLifetimeSetting.fromNBT(nbt); }
}

class ColorBySpeedSetting {
  constructor() {
    this.enable = false;
    this.color = new Gradient();
    this.speedRange = {a: 0, b: 1};
  }
  getColor(particle, realSpeed) {
    const sr = this.speedRange || { a: 0, b: 1 };
    let t = 0;
    if (realSpeed < sr.a) { t = 0; }
    else if (realSpeed > sr.b) { t = 1; }
    else if (sr.b > sr.a) { t = (realSpeed - sr.a) / (sr.b - sr.a); }
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['cbs'] === undefined) rnd['cbs'] = Math.random();
    return this.color.getValue(t, rnd['cbs']) >>> 0;
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      color: nfToNBT(this.color),
      speedRange: tagCompound({a: tagFloat(this.speedRange.a), b: tagFloat(this.speedRange.b)})
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new ColorBySpeedSetting();
    s.enable = getBool(m.enable, false);
    if (m.color) s.color = nfFromNBT(m.color);
    if (m.speedRange) {
      const sr = getCompound(m.speedRange);
      s.speedRange = {a: getFloat(sr.a, 0), b: getFloat(sr.b, 1)};
    }
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return ColorBySpeedSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// SizeOverLifetimeSetting / SizeBySpeedSetting - size multiplier curves.
// Native: size is NumberFunction3 with common config. getSize uses single memRandom.
// -----------------------------------------------------------------------------
class SizeOverLifetimeSetting {
  constructor() {
    this.enable = false;
    this.size = new NF3(1, 1, 1);
  }
  getSize(particle, partialTicks) {
    const t = particle.t !== undefined ? particle.t : 0;
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['sol0'] === undefined) rnd['sol0'] = Math.random();
    const v = this.size.getValue(t, rnd['sol0']);
    return { x: v.x, y: v.y, z: v.z };
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      size: nfToNBT(this.size)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new SizeOverLifetimeSetting();
    s.enable = getBool(m.enable, false);
    if (m.size) s.size = NF3.fromNBT(m.size);
    // legacy: scale field (single NumberFunction)
    if (m.scale) {
      const num = nfFromNBT(m.scale);
      s.size = new NF3(num, num, num);
    }
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return SizeOverLifetimeSetting.fromNBT(nbt); }
}

class SizeBySpeedSetting {
  constructor() {
    this.enable = false;
    this.size = new NF3(1, 1, 1);
    this.speedRange = {a: 0, b: 1};
  }
  getSize(particle, realSpeed) {
    const sr = this.speedRange || { a: 0, b: 1 };
    let t = 0;
    if (realSpeed < sr.a) { t = 0; }
    else if (realSpeed > sr.b) { t = 1; }
    else if (sr.b > sr.a) { t = (realSpeed - sr.a) / (sr.b - sr.a); }
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['sbs0'] === undefined) rnd['sbs0'] = Math.random();
    const v = this.size.getValue(t, rnd['sbs0']);
    return { x: v.x, y: v.y, z: v.z };
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      size: nfToNBT(this.size),
      speedRange: tagCompound({a: tagFloat(this.speedRange.a), b: tagFloat(this.speedRange.b)})
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new SizeBySpeedSetting();
    s.enable = getBool(m.enable, false);
    if (m.size) s.size = NF3.fromNBT(m.size);
    if (m.speedRange) {
      const sr = getCompound(m.speedRange);
      s.speedRange = {a: getFloat(sr.a, 0), b: getFloat(sr.b, 1)};
    }
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return SizeBySpeedSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// RotationOverLifetimeSetting / RotationBySpeedSetting.
// Native: roll/pitch/yaw are independent NumberFunctions (degrees, 0-360).
// getRotation returns Vector3f(yaw, pitch, roll) * TWO_PI / 360.
// -----------------------------------------------------------------------------
class RotationOverLifetimeSetting {
  constructor() {
    this.enable = false;
    this.roll = new Constant(0);
    this.pitch = new Constant(0);
    this.yaw = new Constant(0);
  }
  getRotation(particle, partialTicks) {
    const t = particle.t !== undefined ? particle.t : 0;
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['rol0'] === undefined) rnd['rol0'] = Math.random();
    if (rnd['rol1'] === undefined) rnd['rol1'] = Math.random();
    if (rnd['rol2'] === undefined) rnd['rol2'] = Math.random();
    const y = this.yaw.getValue(t, rnd['rol2']);
    const p = this.pitch.getValue(t, rnd['rol1']);
    const r = this.roll.getValue(t, rnd['rol0']);
    const toRad = Math.PI * 2 / 360;
    return { x: y * toRad, y: p * toRad, z: r * toRad };
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      roll: nfToNBT(this.roll),
      pitch: nfToNBT(this.pitch),
      yaw: nfToNBT(this.yaw)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new RotationOverLifetimeSetting();
    s.enable = getBool(m.enable, false);
    if (m.roll) s.roll = nfFromNBT(m.roll);
    if (m.pitch) s.pitch = nfFromNBT(m.pitch);
    if (m.yaw) s.yaw = nfFromNBT(m.yaw);
    // legacy: rotation as NF3
    if (m.rotation) {
      const nf3 = NF3.fromNBT(m.rotation);
      s.roll = nf3.x; s.pitch = nf3.y; s.yaw = nf3.z;
    }
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return RotationOverLifetimeSetting.fromNBT(nbt); }
}

class RotationBySpeedSetting {
  constructor() {
    this.enable = false;
    this.roll = new Constant(0);
    this.pitch = new Constant(0);
    this.yaw = new Constant(0);
    this.speedRange = {a: 0, b: 1};
  }
  getRotation(particle, realSpeed) {
    const sr = this.speedRange || { a: 0, b: 1 };
    let t = 0;
    if (realSpeed < sr.a) { t = 0; }
    else if (realSpeed > sr.b) { t = 1; }
    else if (sr.b > sr.a) { t = (realSpeed - sr.a) / (sr.b - sr.a); }
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['rbs0'] === undefined) rnd['rbs0'] = Math.random();
    if (rnd['rbs1'] === undefined) rnd['rbs1'] = Math.random();
    if (rnd['rbs2'] === undefined) rnd['rbs2'] = Math.random();
    const r = this.roll.getValue(t, rnd['rbs0']);
    const p = this.pitch.getValue(t, rnd['rbs1']);
    const y = this.yaw.getValue(t, rnd['rbs2']);
    const toRad = Math.PI * 2 / 360;
    return { x: y * toRad, y: p * toRad, z: r * toRad };
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      roll: nfToNBT(this.roll),
      pitch: nfToNBT(this.pitch),
      yaw: nfToNBT(this.yaw),
      speedRange: tagCompound({a: tagFloat(this.speedRange.a), b: tagFloat(this.speedRange.b)})
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new RotationBySpeedSetting();
    s.enable = getBool(m.enable, false);
    if (m.roll) s.roll = nfFromNBT(m.roll);
    if (m.pitch) s.pitch = nfFromNBT(m.pitch);
    if (m.yaw) s.yaw = nfFromNBT(m.yaw);
    if (m.speedRange) {
      const sr = getCompound(m.speedRange);
      s.speedRange = {a: getFloat(sr.a, 0), b: getFloat(sr.b, 1)};
    }
    // legacy: rotation as NF3
    if (m.rotation) {
      const nf3 = NF3.fromNBT(m.rotation);
      s.roll = nf3.x; s.pitch = nf3.y; s.yaw = nf3.z;
    }
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return RotationBySpeedSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// NoiseSetting - additive position/size/rotation noise.
// Native: frequency, quality, remap {isEnable, remapCurve}, position (NF3),
// rotation (NF), size (NF). Uses PerlinNoise with per-particle seed.
// -----------------------------------------------------------------------------
class NoiseSetting {
  constructor() {
    this.enable = false;
    this.frequency = 1;
    this.quality = 'Noise2D'; // Noise1D, Noise2D, Noise3D
    this.remap = { enable: false, remapCurve: new Curve() };
    this.position = new NF3(0.1, 0.1, 0.1);
    this.rotation = new Constant(0);
    this.size = new Constant(0);
    this._noise = new PerlinNoise();
  }
  setupSeed(particle) {
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['noise-seed'] === undefined) rnd['noise-seed'] = Math.random();
    this._noise.setSeed(rnd['noise-seed'] * 255);
  }
  getNoise(t) {
    const input = t * (this.frequency || 1);
    let value;
    switch (this.quality) {
      case 'Noise3D': value = this._noise.noise(input, input, input); break;
      case 'Noise1D': value = this._noise.noise1D(input); break;
      default: value = this._noise.noise2D(input, input); break;
    }
    if (this.remap && this.remap.enable && this.remap.remapCurve) {
      const rt = (value + 1) / 2;
      const remapped = this.remap.remapCurve.getValue(rt, null);
      value = (typeof remapped === 'number' ? remapped : 1) * 2 - 1;
    }
    return value;
  }
  getPosition(particle, partialTicks) {
    this.setupSeed(particle);
    const t = particle.t !== undefined ? particle.t : 0;
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['noise-position'] === undefined) rnd['noise-position'] = Math.random();
    const offset = this.position.getValue(t, rnd['noise-position']);
    if (offset.x === 0 && offset.y === 0 && offset.z === 0) return { x: 0, y: 0, z: 0 };
    if (rnd['noise-position-x'] === undefined) rnd['noise-position-x'] = Math.random();
    if (rnd['noise-position-y'] === undefined) rnd['noise-position-y'] = Math.random();
    if (rnd['noise-position-z'] === undefined) rnd['noise-position-z'] = Math.random();
    offset.x *= this.getNoise((t + 10 * rnd['noise-position-x']) * 100);
    offset.y *= this.getNoise((t + 10 * rnd['noise-position-y']) * 100);
    offset.z *= this.getNoise((t + 10 * rnd['noise-position-z']) * 100);
    return offset;
  }
  getRotation(particle, partialTicks) {
    this.setupSeed(particle);
    const t = particle.t !== undefined ? particle.t : 0;
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['noise-rotation'] === undefined) rnd['noise-rotation'] = Math.random();
    const degree = this.rotation.getValue(t, rnd['noise-rotation']);
    if (degree === 0) return { x: 0, y: 0, z: 0 };
    if (rnd['noise-rotation-degree'] === undefined) rnd['noise-rotation-degree'] = Math.random();
    const factor = this.getNoise((t + 10 * rnd['noise-rotation-degree']) * 100) * Math.PI * 2 / 360;
    return { x: degree * factor, y: 0, z: 0 };
  }
  getSize(particle, partialTicks) {
    this.setupSeed(particle);
    const t = particle.t !== undefined ? particle.t : 0;
    const rnd = particle._memRandom || (particle._memRandom = {});
    if (rnd['noise-size'] === undefined) rnd['noise-size'] = Math.random();
    const scale = this.size.getValue(t, rnd['noise-size']);
    if (scale === 0) return { x: 0, y: 0, z: 0 };
    if (rnd['noise-size-scale'] === undefined) rnd['noise-size-scale'] = Math.random();
    const factor = this.getNoise((t + 10 * rnd['noise-size-scale']) * 100);
    return { x: scale * factor, y: scale * factor, z: scale * factor };
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      frequency: tagFloat(this.frequency),
      quality: tagString(this.quality),
      remap: tagCompound({
        enable: tagBool(!!(this.remap && this.remap.enable)),
        remapCurve: nfToNBT(this.remap && this.remap.remapCurve ? this.remap.remapCurve : new Curve())
      }),
      position: nfToNBT(this.position),
      rotation: nfToNBT(this.rotation),
      size: nfToNBT(this.size)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new NoiseSetting();
    s.enable = getBool(m.enable, getBool(m.noiseEnabled, false));
    s.frequency = getFloat(m.frequency, 1);
    s.quality = getString(m.quality, 'Noise2D');
    if (m.position) s.position = NF3.fromNBT(m.position);
    if (m.rotation) s.rotation = nfFromNBT(m.rotation);
    if (m.size) s.size = NF3.fromNBT(m.size);
    if (m.remap) {
      const rm = getCompound(m.remap);
      s.remap = {
        enable: getBool(rm.enable, false),
        remapCurve: (rm.remapCurve !== undefined) ? nfFromNBT(rm.remapCurve) : ((rm.curve !== undefined) ? nfFromNBT(rm.curve) : new Curve())
      };
    }
    // legacy
    if (m.separateAxes !== undefined) { /* ignore */ }
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return NoiseSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// UVAnimationSetting - frame animation, whole sheet or single row.
// -----------------------------------------------------------------------------
class UVAnimationSetting {
  constructor() {
    this.enable = false;
    this.tiles = {a: 1, b: 1}; // x/y tile counts (matches native `tiles` field)
    this.animation = 'WholeSheet'; // 'WholeSheet' | 'SingleRow'
    this.frameOverTime = new Constant(0);
    this.startFrame = new Constant(0);
    this.cycle = 1;
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      tiles: tagCompound({a: tagInt(this.tiles.a), b: tagInt(this.tiles.b)}),
      animation: tagString(this.animation),
      frameOverTime: nfToNBT(this.frameOverTime),
      startFrame: nfToNBT(this.startFrame),
      cycle: tagFloat(this.cycle)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new UVAnimationSetting();
    s.enable = getBool(m.enable, false);
    if (m.tiles) {
      const t = getCompound(m.tiles);
      s.tiles = {a: getInt(t.a, 1), b: getInt(t.b, 1)};
    }
    s.animation = getString(m.animation, 'WholeSheet');
    if (m.frameOverTime) s.frameOverTime = nfFromNBT(m.frameOverTime);
    if (m.startFrame) s.startFrame = nfFromNBT(m.startFrame);
    s.cycle = getFloat(m.cycle, 1);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return UVAnimationSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// TrailsSetting - per-particle trailing ribbons.
// Native: ratio, lifetime (NF), dieWithParticles, sizeAffectsWidth/Lifetime,
// inheritParticleColor, colorOverLifetime (NF), inner nested TrailConfig
// (widthOverTrail, colorOverTrail, uvMode, minVertexDistance, smoothInterp...).
// -----------------------------------------------------------------------------
class TrailsSetting {
  constructor() {
    this.enable = false;
    this.ratio = 1;
    this.lifetime = new Constant(1);
    this.dieWithParticles = false;
    this.sizeAffectsWidth = true;
    this.sizeAffectsLifetime = false;
    this.inheritParticleColor = true;
    this.colorOverLifetime = new Gradient();
    // Trail-specific material/renderer/lights/uvAnimation (independent of particle)
    this.material = new MaterialSetting();
    this.renderer = new RendererSetting();
    this.lights = new LightOverLifetimeSetting();
    this.uvAnimation = new UVAnimationSetting();
    this.config = {
      duration: 100,
      looping: true,
      startDelay: 0,
      time: 20,
      widthOverTrail: new Constant(0.5),
      colorOverTrail: new Gradient(),
      minVertexDistance: 0.05,
      smoothInterpolation: true,
      calculateSmoothByShader: false,
      parallelRendering: true,
      uvMode: 'Stretch'
    };
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      ratio: tagFloat(this.ratio),
      lifetime: nfToNBT(this.lifetime),
      dieWithParticles: tagBool(!!this.dieWithParticles),
      sizeAffectsWidth: tagBool(!!this.sizeAffectsWidth),
      sizeAffectsLifetime: tagBool(!!this.sizeAffectsLifetime),
      inheritParticleColor: tagBool(!!this.inheritParticleColor),
      colorOverLifetime: nfToNBT(this.colorOverLifetime),
      material: this.material.toNBT(),
      renderer: this.renderer.toNBT(),
      lights: this.lights.toNBT(),
      uvAnimation: this.uvAnimation.toNBT(),
      config: {
        duration: tagInt(this.config.duration),
        looping: tagBool(!!this.config.looping),
        startDelay: tagInt(this.config.startDelay),
        time: tagInt(this.config.time),
        widthOverTrail: nfToNBT(this.config.widthOverTrail),
        colorOverTrail: nfToNBT(this.config.colorOverTrail),
        minVertexDistance: tagFloat(this.config.minVertexDistance),
        smoothInterpolation: tagBool(!!this.config.smoothInterpolation),
        calculateSmoothByShader: tagBool(!!this.config.calculateSmoothByShader),
        parallelRendering: tagBool(!!this.config.parallelRendering),
        uvMode: tagString(this.config.uvMode)
      }
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new TrailsSetting();
    s.enable = getBool(m.enable, false);
    s.ratio = getFloat(m.ratio, 1);
    if (m.lifetime) s.lifetime = nfFromNBT(m.lifetime);
    s.dieWithParticles = getBool(m.dieWithParticles, false);
    s.sizeAffectsWidth = getBool(m.sizeAffectsWidth, true);
    s.sizeAffectsLifetime = getBool(m.sizeAffectsLifetime, false);
    s.inheritParticleColor = getBool(m.inheritParticleColor, true);
    if (m.colorOverLifetime) s.colorOverLifetime = nfFromNBT(m.colorOverLifetime);
    if (m.material) s.material = MaterialSetting.fromNBT(m.material);
    if (m.renderer) s.renderer = RendererSetting.fromNBT(m.renderer);
    if (m.lights) s.lights = LightOverLifetimeSetting.fromNBT(m.lights);
    if (m.uvAnimation) s.uvAnimation = UVAnimationSetting.fromNBT(m.uvAnimation);
    if (m.config) {
      const c = getCompound(m.config);
      s.config = {
        duration: getInt(c.duration, 100),
        looping: getBool(c.looping, true),
        startDelay: getInt(c.startDelay, 0),
        time: getInt(c.time, 20),
        widthOverTrail: c.widthOverTrail ? nfFromNBT(c.widthOverTrail) : new Constant(0.5),
        colorOverTrail: c.colorOverTrail ? nfFromNBT(c.colorOverTrail) : new Gradient(),
        minVertexDistance: getFloat(c.minVertexDistance, 0.05),
        smoothInterpolation: getBool(c.smoothInterpolation, true),
        calculateSmoothByShader: getBool(c.calculateSmoothByShader, false),
        parallelRendering: getBool(c.parallelRendering, true),
        uvMode: getString(c.uvMode, 'Stretch')
      };
      // legacy: nested material/renderer/lights/uvAnimation inside config
      if (c.material) s.material = MaterialSetting.fromNBT(c.material);
      if (c.renderer) s.renderer = RendererSetting.fromNBT(c.renderer);
      if (c.lights) s.lights = LightOverLifetimeSetting.fromNBT(c.lights);
      if (c.uvAnimation) s.uvAnimation = UVAnimationSetting.fromNBT(c.uvAnimation);
    }
    // legacy: top-level fields
    if (m.widthOverTrail) s.config.widthOverTrail = nfFromNBT(m.widthOverTrail);
    if (m.colorOverTrail) s.config.colorOverTrail = nfFromNBT(m.colorOverTrail);
    if (m.minVertexDistance) s.config.minVertexDistance = getFloat(m.minVertexDistance, 0.05);
    if (m.uvMode) s.config.uvMode = getString(m.uvMode, 'Stretch');
    if (m.smoothInterpolation) s.config.smoothInterpolation = getBool(m.smoothInterpolation, true);
    if (m.parallelRendering) s.config.parallelRendering = getBool(m.parallelRendering, true);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return TrailsSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// SubEmittersSetting - emit other FX at particle lifecycle events.
// Native: list of Emitter { emitter (sub-fx name), event, emitProbability (NF),
// tickInterval, inheritColor/Size/Rotation/Lifetime/Duration }.
// -----------------------------------------------------------------------------
class SubEmittersSetting {
  constructor() {
    this.enable = false;
    this.emitters = []; // { emitter, event, emitProbability, tickInterval, inheritColor, inheritSize, inheritRotation, inheritLifetime, inheritDuration }
  }
  toNBT() {
    const list = tagList(TAG_Compound, this.emitters.map(e => ({
      emitter: tagString(e.emitter || ''),
      event: tagString(e.event || 'Birth'),
      emitProbability: nfToNBT(e.emitProbability || new Constant(0)),
      tickInterval: tagInt(e.tickInterval !== undefined ? e.tickInterval : 1),
      inheritColor: tagBool(!!e.inheritColor),
      inheritSize: tagBool(!!e.inheritSize),
      inheritRotation: tagBool(!!e.inheritRotation),
      inheritLifetime: tagBool(!!e.inheritLifetime),
      inheritDuration: tagBool(!!e.inheritDuration)
    })));
    return {
      enable: tagBool(!!this.enable),
      emitters: list
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new SubEmittersSetting();
    s.enable = getBool(m.enable, false);
    const bl = m.emitters && m.emitters.type === TAG_List ? m.emitters.value.list :
               (Array.isArray(m.emitters) ? m.emitters : []);
    s.emitters = bl.map(e => {
      const em = getCompound(e);
      return {
        emitter: getString(em.emitter, ''),
        event: getString(em.event, 'Birth'),
        emitProbability: em.emitProbability ? nfFromNBT(em.emitProbability) : new Constant(0),
        tickInterval: getInt(em.tickInterval, 1),
        inheritColor: getBool(em.inheritColor, false),
        inheritSize: getBool(em.inheritSize, false),
        inheritRotation: getBool(em.inheritRotation, false),
        inheritLifetime: getBool(em.inheritLifetime, false),
        inheritDuration: getBool(em.inheritDuration, false)
      };
    });
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return SubEmittersSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// BeamEmissionSetting - kept for backwards compat and UI integration.
// -----------------------------------------------------------------------------
class BeamEmissionSetting {
  constructor() {
    this.enable = true;
    this.emitRate = new Constant(1);
    this.color = new Color(0xFFFFFFFF);
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      emitRate: nfToNBT(this.emitRate),
      color: nfToNBT(this.color)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new BeamEmissionSetting();
    s.enable = getBool(m.enable, true);
    if (m.emitRate) s.emitRate = nfFromNBT(m.emitRate);
    if (m.color) s.color = nfFromNBT(m.color);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return BeamEmissionSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// TrailEmitterSetting - kept for backwards compat and UI integration.
// -----------------------------------------------------------------------------
class TrailEmitterSetting {
  constructor() {
    this.enable = true;
    this.emitRate = new Constant(1);
  }
  toNBT() {
    return {
      enable: tagBool(!!this.enable),
      emitRate: nfToNBT(this.emitRate)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new TrailEmitterSetting();
    s.enable = getBool(m.enable, true);
    if (m.emitRate) s.emitRate = nfFromNBT(m.emitRate);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return TrailEmitterSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// DurationSetting - emitter-level duration/looping/startDelay.
// -----------------------------------------------------------------------------
class DurationSetting {
  constructor() {
    this.duration = 100;
    this.looping = false;
    this.startDelay = new Constant(0);
  }
  toNBT() {
    return {
      duration: tagInt(this.duration),
      looping: tagBool(!!this.looping),
      startDelay: nfToNBT(this.startDelay)
    };
  }
  static fromNBT(nbt) {
    const m = getCompound(nbt);
    const s = new DurationSetting();
    s.duration = getInt(m.duration, 100);
    s.looping = getBool(m.looping, false);
    if (m.startDelay) s.startDelay = nfFromNBT(m.startDelay);
    return s;
  }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return DurationSetting.fromNBT(nbt); }
}

// -----------------------------------------------------------------------------
// Legacy wrapper kept so callers expecting `Emission`/`OverLifetimeSetting`
// (old names) still resolve. Also exposes classes onto `window` for use in
// browser devtools.
// -----------------------------------------------------------------------------
class OverLifetimeSetting {
  constructor() {
    this.enable = false;
    this.sizeOverLifetime = new SizeOverLifetimeSetting();
    this.colorOverLifetime = new ColorOverLifetimeSetting();
    this.rotationSpeedOverLifetime = new Constant(0);
  }
  toNBT() { return { enable: tagBool(!!this.enable) }; }
  static fromNBT(nbt) { return new OverLifetimeSetting(); }
  serialize() { return this.toNBT(); }
  static deserialize(nbt) { return OverLifetimeSetting.fromNBT(nbt); }
}

// Global aliases (UI / editor code relies on these being available as bare names).
window.EmissionSetting = EmissionSetting;
window.ShapeSetting = ShapeSetting;
window.CullSetting = CullSetting;
window.MaterialSetting = MaterialSetting;
window.RendererSettingParticle = RendererSettingParticle;
window.RendererSettingBeam = RendererSettingBeam;
window.PhysicsSetting = PhysicsSetting;
window.DragSetting = DragSetting;
window.LightOverLifetimeSetting = LightOverLifetimeSetting;
window.VelocityOverLifetimeSetting = VelocityOverLifetimeSetting;
window.InheritVelocitySetting = InheritVelocitySetting;
window.LifetimeByEmitterSpeedSetting = LifetimeByEmitterSpeedSetting;
window.ForceOverLifetimeSetting = ForceOverLifetimeSetting;
window.ColorOverLifetimeSetting = ColorOverLifetimeSetting;
window.ColorBySpeedSetting = ColorBySpeedSetting;
window.SizeOverLifetimeSetting = SizeOverLifetimeSetting;
window.SizeBySpeedSetting = SizeBySpeedSetting;
window.RotationOverLifetimeSetting = RotationOverLifetimeSetting;
window.RotationBySpeedSetting = RotationBySpeedSetting;
window.NoiseSetting = NoiseSetting;
window.UVAnimationSetting = UVAnimationSetting;
window.TrailsSetting = TrailsSetting;
window.SubEmittersSetting = SubEmittersSetting;
window.BeamEmissionSetting = BeamEmissionSetting;
window.TrailEmitterSetting = TrailEmitterSetting;
window.DurationSetting = DurationSetting;
window.OverLifetimeSetting = OverLifetimeSetting;
window.ToggleGroup = ToggleGroup;
window.nfFromNBT = nfFromNBT;
window.nfToNBT = nfToNBT;
window.NF3 = NF3;
window.Curve = Curve;
window.RandomCurve = RandomCurve;
window.Constant = Constant;
