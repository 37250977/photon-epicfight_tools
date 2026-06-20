// Photon 内置纹理资源 - 从原生 Photon-1.20.1 提取
// 使用 fetch 加载并转换为 dataURL 存储，避免 Image+crossOrigin 的 CORS 问题

var BUILTIN_TEXTURES = {
  // photon:textures/particle/*.png
  'photon:textures/particle/dall.png': null,
  'photon:textures/particle/kila_tail.png': null,
  'photon:textures/particle/laser.png': null,
  'photon:textures/particle/orbit.png': null,
  'photon:textures/particle/ring.png': null,
  'photon:textures/particle/rune_magic_cycle.png': null,
  'photon:textures/particle/smoke.png': null,
  'photon:textures/particle/thaumcraft.png': null,
  // ldlib:textures/*.png (别名)
  'ldlib:textures/dall.png': null,
  'ldlib:textures/fire.png': null,
  'ldlib:textures/kila_tail.png': null,
  'ldlib:textures/orbit.png': null,
  'ldlib:textures/rune_magic_cycle.png': null,
};

// Convert namespace path to local file path
function _resolveTexPath(name) {
  if (name.startsWith('photon:')) {
    return 'assets/photon/' + name.replace('photon:', '');
  } else if (name.startsWith('ldlib:')) {
    return 'ldlib/assets/ldlib/' + name.replace('ldlib:', '');
  }
  return name;
}

// Detect whether the page is opened via file:// protocol
function isFileProtocol() {
  return typeof window !== 'undefined' && window.location && window.location.protocol === 'file:';
}

// Load texture via fetch → blob → dataURL (reliable on all servers, no CORS issues)
// Priority: INLINE_TEXTURES (base64) → fetch from disk
async function _loadBuiltinTexture(name) {
  // Priority 0: inline base64 data (100% reliable, no network)
  if (typeof INLINE_TEXTURES !== 'undefined' && INLINE_TEXTURES[name]) {
    const dataUrl = INLINE_TEXTURES[name];
    const img = new Image();
    img.src = dataUrl;
    return { dataUrl: dataUrl, image: img };
  }
  // file:// 协议下 fetch 会被浏览器 CORS 策略拦截，直接跳过并使用提示
  if (isFileProtocol()) {
    warnOnce('TexInitFileProtocol:' + name, '[TexInit] file:// 协议无法自动加载纹理，请使用“选择资源文件夹”按钮或本地 HTTP 服务器');
    return null;
  }
  const path = _resolveTexPath(name);
  try {
    const resp = await fetch(path);
    if (!resp.ok) { warnOnce('TexInitHTTP:' + path, '[TexInit] HTTP', resp.status, path); return null; }
    const blob = await resp.blob();
    const dataUrl = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    });
    const img = new Image();
    img.src = dataUrl;
    return { dataUrl: dataUrl, image: img };
  } catch(e) {
    warnOnce('TexInitFail:' + name, '[TexInit] Failed:', name, e.message);
    return null;
  }
}

// Procedurally generate the default circle/glow sprite used by circle particles.
// This matches native Photon TextureMaterial default (textures/particle/glow.png).
function createBuiltinCircleTexture() {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const imageData = ctx.createImageData(size, size);
  const cx = size / 2, cy = size / 2, r = size / 2 - 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx, dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy) / r;
      const idx = (y * size + x) * 4;
      if (dist <= 1.0) {
        const alpha = Math.floor(255 * Math.pow(1.0 - dist, 1.5));
        imageData.data[idx] = 255;
        imageData.data[idx + 1] = 255;
        imageData.data[idx + 2] = 255;
        imageData.data[idx + 3] = alpha;
      }
    }
  }
  ctx.putImageData(imageData, 0, 0);
  const img = new Image();
  img.src = c.toDataURL('image/png');
  return { image: img, data: img.src };
}

// Procedurally generate a plain white opaque texture for trail fallbacks.
// Trails need full alpha coverage across UV 0..1; a radial gradient would
// discard the edges and make the trail invisible.
function createBuiltinTrailDefaultTexture() {
  const size = 8;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(255,255,255,1)';
  ctx.fillRect(0, 0, size, size);
  const img = new Image();
  img.src = c.toDataURL('image/png');
  return { image: img, data: img.src };
}

// Pre-load all built-in textures into BUILTIN_TEXTURES cache + appResources list
async function initBuiltinTextures() {
  const names = Object.keys(BUILTIN_TEXTURES);
  let loaded = 0;
  for (const name of names) {
    try {
      const result = await _loadBuiltinTexture(name);
      if (result && result.dataUrl) {
        const shortName = getTextureNameFromPath(name);
        const exists = appResources.textures.find(t => t.name === shortName);
        if (!exists) {
          appResources.textures.push({
            name: shortName,
            path: name,
            image: result.image,
            data: result.dataUrl,
          });
        }
        // Update existing entry's data too
        const existing = appResources.textures.find(t => t.path === name);
        if (existing && !existing.data) {
          existing.image = result.image;
          existing.data = result.dataUrl;
        }
        BUILTIN_TEXTURES[name] = result.image; // store HTMLImageElement for step2 matching
        loaded++;
      }
    } catch(e) {
      warnOnce('TexInitErr:' + name, '[TexInit] Error loading:', name, e);
    }
  }

  // Add the default circle/glow sprite to the resource bar so it can be dragged
  // onto emitters just like any other built-in texture.
  const circlePath = 'photon:textures/particle/circle.png';
  const circleName = getTextureNameFromPath(circlePath);
  if (!appResources.textures.find(t => t.path === circlePath || t.name === circleName)) {
    const circle = createBuiltinCircleTexture();
    appResources.textures.push({
      name: circleName,
      path: circlePath,
      image: circle.image,
      data: circle.data,
    });
  }

  // Add an internal opaque white texture used as the fallback for trails whose
  // material has no texture (e.g. native photon:circle trail shaders). It is kept
  // out of the visible resource bar because it is not a user-facing asset.
  const trailDefaultPath = 'photon:textures/particle/trail_default.png';
  if (!appResources.textures.find(t => t.path === trailDefaultPath)) {
    const trailDef = createBuiltinTrailDefaultTexture();
    appResources.textures.push({
      name: 'trail_default',
      path: trailDefaultPath,
      image: trailDef.image,
      data: trailDef.data,
    });
  }

  // Refresh the resource bar now that all built-in assets are present.
  if (typeof renderResourceGrid === 'function') renderResourceGrid();
}
