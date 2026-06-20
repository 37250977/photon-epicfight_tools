// Parse fire.fxproj and print startSize / sizeOverLifetime of each particle emitter.
const fs = require('fs');
const path = require('path');

// Load nbt.js by evaluating it in a sandbox with minimal globals.
const nbtSource = fs.readFileSync(path.join(__dirname, 'nbt.js'), 'utf8');
const nfSource = fs.readFileSync(path.join(__dirname, 'numberfunction.js'), 'utf8');

const sandbox = {
  console,
  ArrayBuffer,
  Uint8Array,
  DataView,
  TextDecoder,
  TextEncoder,
  Promise,
  Response: global.Response,
  ReadableStream: global.ReadableStream,
  DecompressionStream: global.DecompressionStream,
};

function runInSandbox(code, extra, expose) {
  const vm = require('vm');
  const ctx = vm.createContext({ ...sandbox, ...extra });
  // Prefix with var declarations so classes/functions attach to ctx
  const wrapped = code + '\n' + expose.map(k => `if (typeof ${k} !== "undefined") ctx_${k} = ${k};`).join('\n');
  ctx.ctx_ = ctx;
  vm.runInContext(wrapped, ctx);
  const out = {};
  for (const k of expose) out[k] = ctx[`ctx_${k}`];
  return out;
}

const nbtExports = runInSandbox(nbtSource, {}, [
  'TAG_End', 'TAG_Byte', 'TAG_Short', 'TAG_Int', 'TAG_Long', 'TAG_Float', 'TAG_Double',
  'TAG_Byte_Array', 'TAG_String', 'TAG_List', 'TAG_Compound', 'TAG_Int_Array', 'TAG_Long_Array',
  'NBTReader', 'getCompound', 'getList', 'getString', 'getInt', 'getFloat', 'getBool', 'getNumberField'
]);

const nfExports = runInSandbox(nfSource, nbtExports, [
  'nfFromNBT', 'NF3', 'Constant', 'RandomConstant', 'Curve', 'RandomCurve', 'Gradient', 'Color', 'RandomColor', 'RandomGradient'
]);

const TAG_Compound = nbtExports.TAG_Compound;
const TAG_List = nbtExports.TAG_List;
const NBTReader = nbtExports.NBTReader;
const getCompound = nbtExports.getCompound;
const getList = nbtExports.getList;
const getString = nbtExports.getString;
const getInt = nbtExports.getInt;
const getFloat = nbtExports.getFloat;
const getBool = nbtExports.getBool;
const nfFromNBT = nfExports.nfFromNBT;
const NF3 = nfExports.NF3;

function getNumberField(tag, fallback) {
  if (tag === undefined || tag === null) return fallback !== undefined ? fallback : 0;
  if (tag.value !== undefined) return tag.value;
  if (typeof tag === 'number') return tag;
  return fallback !== undefined ? fallback : 0;
}

function parseEmitterConfig(cfg, legacy) {
  const m = getCompound(cfg);
  const out = {};
  if (m.startSize) {
    const startSizeMap = getCompound(m.startSize);
    if (legacy && (startSizeMap.x === undefined || startSizeMap.y === undefined || startSizeMap.z === undefined)) {
      const num = nfFromNBT(m.startSize);
      out.startSize = new NF3(num, num, num);
    } else {
      out.startSize = NF3.fromNBT(m.startSize);
    }
  }
  if (m.sizeOverLifetime) {
    const sol = getCompound(m.sizeOverLifetime);
    out.sizeOverLifetime = {
      enable: getBool(sol.enable, false),
      size: sol.size ? NF3.fromNBT(sol.size) : null,
      scale: sol.scale ? nfFromNBT(sol.scale) : null,
    };
  }
  if (m.material) {
    const mat = getCompound(m.material);
    const mm = mat.material ? getCompound(mat.material) : {};
    const blend = mat.blendMode ? getCompound(mat.blendMode) : {};
    out.material = {
      type: getString(mm._type, 'TextureMaterial'),
      texture: getString(mm.texture, ''),
      shader: getString(mm.shader, ''),
      uniform: mm.uniform ? getCompound(mm.uniform) : null,
      discardThreshold: getFloat(mm.discardThreshold, 0.01),
      blendFunc: getString(blend.blendFunc, 'ADD'),
      srcColorFactor: getString(blend.srcColorFactor, 'SRC_ALPHA'),
      dstColorFactor: getString(blend.dstColorFactor, 'ONE_MINUS_SRC_ALPHA')
    };
  }
  return out;
}

function walk(obj, depth = 0) {
  if (depth > 10) return;
  if (obj && typeof obj === 'object') {
    for (const k in obj) {
      const v = obj[k];
      if (k === 'startSize' || k === 'sizeOverLifetime') {
        console.log('Found', k, 'at depth', depth);
        console.log(JSON.stringify(v, null, 2));
      }
      if (v && typeof v === 'object') walk(v, depth + 1);
    }
  }
}

async function main() {
  const fileName = process.argv[2] || 'fire.fxproj';
  const baseDir = process.argv[3] || path.join(__dirname, '..', 'ldlib');
  const buf = fs.readFileSync(path.join(baseDir, fileName));
  const decompressed = await NBTReader.decompress(buf);
  const ab = decompressed instanceof ArrayBuffer ? decompressed : decompressed.buffer.slice(decompressed.byteOffset, decompressed.byteOffset + decompressed.byteLength);
  const reader = new NBTReader(ab);
  const root = reader.readRoot();
  const map = root.map;

  let fxObjects = null;
  if (map.fx && map.fx.type === TAG_Compound) {
    const fx = getCompound(map.fx);
    const mainFX = getCompound(fx.mainFX);
    fxObjects = getList(mainFX.fxObjects);
  } else if (map.fxObjects && map.fxObjects.type === TAG_List) {
    fxObjects = getList(map.fxObjects);
  } else if (map.emitters && map.emitters.type === TAG_List) {
    fxObjects = getList(map.emitters);
  }

  if (!fxObjects) {
    console.log('No fxObjects found');
    return;
  }

  for (let i = 0; i < fxObjects.list.length; i++) {
    const em = fxObjects.list[i];
    const emMap = getCompound(em);
    const type = getString(emMap._type, 'particle');
    const name = getString(emMap.name, 'unnamed');
    if (type !== 'particle') continue;
    const cfg = emMap.config ? getCompound(emMap.config) : {};
    const legacy = emMap.config ? getCompound(emMap.config).simulationSpace === undefined : false;
    const parsed = parseEmitterConfig(cfg, legacy);
    const tr = emMap.transform ? getCompound(emMap.transform) : {};
    const pos = getCompound(tr.localPosition || tr.position || tr);
    const rot = getCompound(tr.localRotation || tr.rotation || {});
    const scl = getCompound(tr.localScale || tr.scale || {});
    const rendererCfg = cfg.renderer ? getCompound(cfg.renderer) : {};
    console.log(`Emitter #${i} "${name}":`);
    console.log('  transform scale:', { x: getFloat(scl.x, 1), y: getFloat(scl.y, 1), z: getFloat(scl.z, 1) });
    console.log('  bloomEffect:', getBool(rendererCfg.bloomEffect, false));
    console.log('  material:', JSON.stringify(parsed.material, null, 2));
    console.log('  startSize:', JSON.stringify(parsed.startSize, (k, v) => {
      if (v && v.constructor && v.constructor.name === 'Constant') return { _type: 'Constant', number: v.number };
      if (v && v.constructor && v.constructor.name === 'RandomConstant') return { _type: 'RandomConstant', a: v.a, b: v.b, isDecimals: v.isDecimals };
      return v;
    }, 2));
    if (parsed.sizeOverLifetime) {
      console.log('  sizeOverLifetime:', JSON.stringify(parsed.sizeOverLifetime, (k, v) => {
        if (v && v.constructor && v.constructor.name === 'Constant') return { _type: 'Constant', number: v.number };
        if (v && v.constructor && v.constructor.name === 'RandomConstant') return { _type: 'RandomConstant', a: v.a, b: v.b, isDecimals: v.isDecimals };
        if (v && v.constructor && v.constructor.name === 'Curve') return { _type: 'Curve', lower: v.lower, upper: v.upper, curves: v.curves };
        if (v && v.constructor && v.constructor.name === 'NF3') return { _type: 'NF3', x: v.x, y: v.y, z: v.z };
        return v;
      }, 2));
    }
  }
}

main().catch(e => console.error(e));
