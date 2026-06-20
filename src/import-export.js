// Photon Particle Editor - import-export

// Global resources and presets
var appResources = { textures: [] };
var presetColors = [];
var presetCurves = [];
var presetGradients = [];

// ResourceLocation path resolver (matches native Minecraft ResourceLocation)
// Supports both photon: and ldlib: namespaces (and minecraft:)
// Format: "namespace:path" -> resolves to local relative path
function resolveResourceLocation(path) {
  if (!path || typeof path !== 'string') return null;
  if (path.startsWith('photon:')) {
    return 'assets/photon/' + path.substring(7);
  }
  if (path.startsWith('ldlib:')) {
    // ldlib resources may be in ldlib/assets/ldlib/ or assets/ldlib/
    return 'ldlib/assets/ldlib/' + path.substring(6);
  }
  if (path.startsWith('minecraft:')) {
    return 'assets/minecraft/' + path.substring(10);
  }
  // If no namespace, default to minecraft (Java ResourceLocation behavior)
  return 'assets/minecraft/' + path;
}

// Get texture name from any ResourceLocation path (works for both photon: and ldlib:)
function getTextureNameFromPath(path) {
  if (!path) return '';
  return path.split('/').pop().replace(/\.[^.]+$/, '').toLowerCase();
}

function getResourceFileName(path) {
  const resolved = resolveResourceLocation(path);
  if (!resolved) return null;
  const parts = resolved.split('/');
  return parts[parts.length - 1];
}

// Shader cache for loaded shader configs
const shaderConfigCache = new Map();

// Load shader config from JSON (matches native CustomShaderMaterial loading)
async function loadShaderConfig(shaderPath) {
  if (shaderConfigCache.has(shaderPath)) {
    return shaderConfigCache.get(shaderPath);
  }
  
  const resolvedPath = resolveResourceLocation(shaderPath);
  if (!resolvedPath) return null;
  
  // Try .json extension
  const jsonPath = resolvedPath + '.json';
  
  try {
    const response = await fetch(jsonPath);
    if (!response.ok) {
      warnOnce('loadShaderConfig:' + jsonPath, '[loadShaderConfig] Failed to load:', jsonPath);
      return null;
    }
    const config = await response.json();
    shaderConfigCache.set(shaderPath, config);
    return config;
  } catch (e) {
    warnOnce('loadShaderConfigErr:' + jsonPath, '[loadShaderConfig] Error loading:', jsonPath, e);
    return null;
  }
}

// Load shader source from file
async function loadShaderSource(shaderPath, type) {
  const resolvedPath = resolveResourceLocation(shaderPath);
  if (!resolvedPath) return null;
  
  const ext = type === 'vertex' ? '.vsh' : '.fsh';
  
  try {
    const response = await fetch(resolvedPath + ext);
    if (!response.ok) return null;
    return await response.text();
  } catch (e) {
    warnOnce('loadShaderSource:' + resolvedPath + ext, '[loadShaderSource] Error loading:', resolvedPath + ext);
    return null;
  }
}

// Create Three.js ShaderMaterial from Photon shader config
async function createShaderMaterialFromConfig(shaderPath, customUniforms) {
  const config = await loadShaderConfig(shaderPath);
  if (!config) return null;
  
  // Load vertex and fragment shader sources
  const vertexSrc = await loadShaderSource(config.vertex || shaderPath, 'vertex');
  const fragmentSrc = await loadShaderSource(config.fragment || shaderPath, 'fragment');
  
  if (!vertexSrc || !fragmentSrc) {
    warnOnce('createShaderMaterialFromConfig:' + shaderPath, '[createShaderMaterialFromConfig] Missing shader sources for:', shaderPath);
    return null;
  }
  
  // Convert native GLSL to Three.js compatible GLSL
  const vertexShader = convertNativeShaderToThreeJS(vertexSrc, 'vertex');
  const fragmentShader = convertNativeShaderToThreeJS(fragmentSrc, 'fragment');
  
  // Build uniforms from config
  const uniforms = {};
  if (config.uniforms) {
    for (const u of config.uniforms) {
      const val = u.values || [];
      if (u.type === 'matrix4x4') {
        uniforms[u.name] = { value: new THREE.Matrix4().fromArray(val) };
      } else if (u.count === 4) {
        uniforms[u.name] = { value: new THREE.Vector4(val[0]||0, val[1]||0, val[2]||0, val[3]||0) };
      } else if (u.count === 3) {
        uniforms[u.name] = { value: new THREE.Vector3(val[0]||0, val[1]||0, val[2]||0) };
      } else if (u.count === 2) {
        uniforms[u.name] = { value: new THREE.Vector2(val[0]||0, val[1]||0) };
      } else {
        uniforms[u.name] = { value: val[0] || 0 };
      }
    }
  }
  
  // Add samplers as uniforms
  if (config.samplers) {
    for (const s of config.samplers) {
      uniforms[s.name] = { value: null };
    }
  }
  
  // Merge custom uniforms
  if (customUniforms) {
    Object.assign(uniforms, customUniforms);
  }
  
  // Determine blending from config
  let blending = THREE.AdditiveBlending;
  if (config.blend) {
    const func = config.blend.func || 'add';
    const srcrgb = config.blend.srcrgb || 'srcalpha';
    const dstrgb = config.blend.dstrgb || '1-srcalpha';
    
    if (func === 'add') {
      if (srcrgb === 'srcalpha' && dstrgb === '1-srcalpha') {
        blending = THREE.NormalBlending;
      } else if (srcrgb === 'one' && dstrgb === 'one') {
        blending = THREE.AdditiveBlending;
      }
    }
  }
  
  return new THREE.ShaderMaterial({
    uniforms: uniforms,
    vertexShader: vertexShader,
    fragmentShader: fragmentShader,
    blending: blending,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    side: THREE.DoubleSide
  });
}

// Convert native Photon GLSL shader to Three.js compatible GLSL
function convertNativeShaderToThreeJS(source, type) {
  let result = source;
  
  // Remove version directive
  result = result.replace(/#version\s+\d+\s*/, '');
  
  // Replace moj_import with comments (Three.js doesn't support these)
  result = result.replace(/#moj_import\s+<[^>]+>/g, '');
  
  // Replace native attribute names with Three.js equivalents
  if (type === 'vertex') {
    result = result.replace(/\bin\s+vec3\s+Position\b/g, 'in vec3 position');
    result = result.replace(/\bin\s+vec2\s+UV0\b/g, 'in vec2 uv');
    result = result.replace(/\bin\s+vec4\s+Color\b/g, 'in vec4 color');
    result = result.replace(/\bin\s+ivec2\s+UV2\b/g, 'in ivec2 uv2');
  }
  
  // Replace out variable declarations for fragment shader
  if (type === 'fragment') {
    // Native uses fragData[2] for MRT, Three.js uses gl_FragColor
    result = result.replace(/out\s+vec4\s+fragData\s*\[\s*\d+\s*\]\s*;/g, '');
    result = result.replace(/fragData\s*\[\s*0\s*\]/g, 'gl_FragColor');
    result = result.replace(/fragData\s*\[\s*1\s*\]/g, 'gl_FragColor'); // Bloom target - simplified
  }
  
  // Replace texelFetch for lightmap (simplified)
  result = result.replace(/texelFetch\s*\(\s*Sampler2\s*,\s*UV2\s*\/\s*16\s*,\s*0\s*\)/g, 'vec4(1.0)');
  
  // Remove fog functions (simplified)
  result = result.replace(/linear_fog\s*\([^)]+\)/g, '$1');
  result = result.replace(/fog_distance\s*\([^)]+\)/g, '0.0');
  
  // Replace ModelViewMat with modelViewMatrix (Three.js built-in)
  result = result.replace(/\bModelViewMat\b/g, 'modelViewMatrix');
  result = result.replace(/\bProjMat\b/g, 'projectionMatrix');
  
  return result;
}

// Render resource grid in the UI
function renderResourceGrid() {
  const el = document.getElementById('resourceGrid');
  if (!el) return;
  // Show imported textures
  let html = '';
  if (appResources.textures && appResources.textures.length > 0) {
    appResources.textures.forEach((tex, i) => {
      const dragData = encodeURIComponent(JSON.stringify({path: tex.path || '', data: tex.data || '', name: tex.name || ''}));
      html += `<div class="res-item" draggable="true" ondragstart="onResDragStart(event,'${dragData}')" ondragend="onResDragEnd(event)"><div class="res-thumb">${tex.data ? '<img src="'+tex.data+'">' : '<span style="color:#666;font-size:10px">无图片</span>'}</div><div class="res-name">${tex.name || tex.path || 'tex_'+i}</div></div>`;
    });
  }
  el.innerHTML = html || '<div style="color:#666;padding:10px;font-size:12px">无资源</div>';
}

// Preload all built-in textures and refresh grid when done
function preloadBuiltinTextures() {
  const promises = appResources.textures
    .filter(t => !t.data && t.path && t.path.startsWith('photon:'))
    .map(t => loadBuiltinTexture(t.path));
  if (promises.length > 0) {
    Promise.all(promises).then(() => renderResourceGrid());
  }
}

// Drag start handler for resource items
function onResDragStart(e, dragData) {
  e.dataTransfer.setData('text/plain', dragData);
  e.dataTransfer.effectAllowed = 'copy';
  // Highlight drop targets
  document.querySelectorAll('.tex-drop-target').forEach(el => el.classList.add('drop-hover'));
}

// Drag end handler
function onResDragEnd(e) {
  document.querySelectorAll('.tex-drop-target').forEach(el => el.classList.remove('drop-hover'));
}

// Handle drop on texture preview area
function onTexDrop(e) {
  e.preventDefault();
  e.stopPropagation();
  const sel = getSelectedEmitter();
  if (!sel || !sel.config) return;
  const raw = e.dataTransfer.getData('text/plain');
  if (!raw) return;
  try {
    const texData = JSON.parse(decodeURIComponent(raw));
    // Determine target: trail material if dropped on trail tex area, else particle material
    const isTrail = e.target && e.target.closest && e.target.closest('[data-trail-tex]');
    const matCfg = isTrail ? (sel.config.trails && sel.config.trails.material) : sel.config.material;
    if (!matCfg || !matCfg.material) return;
    const mm = matCfg.material;
    if (texData.path) mm.texture = texData.path;
    if (texData.data && texData.data.length > 10) mm._texData = texData.data;
    updatePropertiesPanel();
    if (isTrail) {
      // trail texture update will be picked up by renderParticleTrails next frame
    } else {
      updateParticleTexture();
    }
  } catch(ex) { /* ignore */ }
}

// Drag over handler for drop targets
function onTexDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
}

// Resource bar tab switching
function switchResTab(tab, btn) {
  document.querySelectorAll('#resourceBar .res-tab').forEach(t => t.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderResourceGrid();
}

// Import textures from image files
async function importTextures(input) {
  const files = Array.from(input.files);
  for (const file of files) {
    const dataUrl = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(file);
    });
    const name = file.name.replace(/\.[^.]+$/, '');
    const ext = file.name.match(/\.[^.]+$/) ? file.name.match(/\.[^.]+$/)[0] : '';
    const path = 'photon:textures/particle/' + name + ext;
    appResources.textures.push({
      name: name,
      data: dataUrl,
      path: path
    });
  }
  renderResourceGrid();
  input.value = '';
}

// Scan built-in resources from both photon: and ldlib: namespaces
function scanBuiltinResources() {
  const builtinTextures = [
    // photon namespace
    'photon:textures/particle/dall.png',
    'photon:textures/particle/kila_tail.png',
    'photon:textures/particle/laser.png',
    'photon:textures/particle/orbit.png',
    'photon:textures/particle/ring.png',
    'photon:textures/particle/rune_magic_cycle.png',
    'photon:textures/particle/smoke.png',
    'photon:textures/particle/thaumcraft.png',
    // ldlib namespace (native editor default)
    'ldlib:textures/particle/glow.png',
    'ldlib:textures/particle/flame.png',
    'ldlib:textures/particle/lava.png',
    'ldlib:textures/particle/bubble.png',
    'ldlib:textures/particle/heart.png',
    'ldlib:textures/particle/damage.png',
    'ldlib:textures/particle/note.png',
    'ldlib:textures/particle/angry.png',
    'ldlib:textures/fire.png',
    'ldlib:textures/kila_tail.png',
    'ldlib:textures/dall.png',
    'ldlib:textures/orbit.png',
    'ldlib:textures/rune_magic_cycle.png'
  ];
  builtinTextures.forEach(path => {
    const name = getTextureNameFromPath(path);
    const existing = appResources.textures.find(t => t.path === path);
    if (!existing) {
      appResources.textures.push({
        name: name,
        path: path,
        data: ''  // Will be loaded on demand via loadBuiltinTexture or importResourceFolder
      });
    }
  });
}

// Import resource folder (for file:// protocol) — user selects assets/photon/ folder
async function importResourceFolder(input) {
  const files = Array.from(input.files);
  if (files.length === 0) return;
  // Find the common root path (e.g. "assets/photon/textures/particle/")
  const textureFiles = files.filter(f => f.name.endsWith('.png') || f.name.endsWith('.jpg') || f.name.endsWith('.jpeg'));
  // Resource folder import started
  let loadedCount = 0;
  for (const file of textureFiles) {
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const name = file.name.replace(/\.[^.]+$/, '');
      const ext = file.name.match(/\.[^.]+$/) ? file.name.match(/\.[^.]+$/)[0] : '';
      // Try to reconstruct ResourceLocation path from webkitRelativePath
      // Supports both assets/photon/ and assets/ldlib/ (and ldlib/assets/ldlib/)
      const relPath = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
      let path = 'photon:textures/particle/' + name + ext;
      if (relPath.includes('assets/photon/')) {
        const idx = relPath.indexOf('assets/photon/');
        path = 'photon:' + relPath.substring(idx + 14);
      } else if (relPath.includes('assets/ldlib/')) {
        const idx = relPath.indexOf('assets/ldlib/');
        path = 'ldlib:' + relPath.substring(idx + 13);
      } else if (relPath.includes('ldlib/assets/ldlib/')) {
        const idx = relPath.indexOf('ldlib/assets/ldlib/');
        path = 'ldlib:' + relPath.substring(idx + 19);
      }
      const existing = appResources.textures.find(t => t.path === path);
      if (existing) {
        existing.data = dataUrl;
        existing.name = name;
      } else {
        appResources.textures.push({ name, data: dataUrl, path });
      }
      loadedCount++;
    } catch (e) {
      warnOnce('importResourceFolder:' + file.name, '[importResourceFolder] failed to load:', file.name, e);
    }
  }
  // Resource folder import completed
  renderResourceGrid();
  // Re-bind textures for all emitters
  for (let i = 0; i < app.emitters.length; i++) {
    app.selectedIdx = i;
    updateParticleTexture();
  }
  app.selectedIdx = 0;
  input.value = '';
}

// Load built-in texture from local file system (supports both photon: and ldlib: namespaces)
async function loadBuiltinTexture(path) {
  // === PRIORITY 0: Inline base64 data (100% reliable, no network needed) ===
  if (typeof INLINE_TEXTURES !== 'undefined' && INLINE_TEXTURES[path]) {
    const dataUrl = INLINE_TEXTURES[path];
    const tex = appResources.textures.find(t => t.path === path);
    if (tex) { tex.data = dataUrl; }
    for (let i = 0; i < app.emitters.length; i++) {
      const em = app.emitters[i];
      if (em.config && em.config.material && em.config.material.material) {
        const mm = em.config.material.material;
        if (mm.texture === path || (mm._texPath && mm._texPath === path)) {
          mm._texData = dataUrl;
        }
      }
    }
    return dataUrl;
  }
  // Also check by short name for cross-namespace matching
  if (typeof INLINE_TEXTURES !== 'undefined') {
    const shortName = getTextureNameFromPath(path);
    for (const [inlinePath, inlineData] of Object.entries(INLINE_TEXTURES)) {
      if (getTextureNameFromPath(inlinePath) === shortName) {
        const tex = appResources.textures.find(t => t.path === path);
        if (tex) { tex.data = inlineData; }
        return inlineData;
      }
    }
  }

  const tex = appResources.textures.find(t => t.path === path);
  if (!tex || tex.data) return tex ? tex.data : null;

  // Priority 1: Check BUILTIN_TEXTURES cache (preloaded from assets/)
  if (typeof BUILTIN_TEXTURES !== 'undefined' && BUILTIN_TEXTURES[path]) {
    const cached = BUILTIN_TEXTURES[path];
    if (cached instanceof HTMLImageElement) {
      tex.image = cached;
      tex.data = cached.src;
      return cached.src;
    }
  }

  // Also check by short name (for cross-namespace matching)
  if (typeof BUILTIN_TEXTURES !== 'undefined') {
    const shortName = getTextureNameFromPath(path);
    for (const [builtinPath, builtinTex] of Object.entries(BUILTIN_TEXTURES)) {
      if (builtinTex && getTextureNameFromPath(builtinPath) === shortName) {
        if (builtinTex instanceof HTMLImageElement) {
          tex.image = builtinTex;
          tex.data = builtinTex.src;
          return builtinTex.src;
        }
      }
    }
  }

  // Try multiple path resolutions for cross-namespace compatibility
  const possiblePaths = [resolveResourceLocation(path)];
  if (path.startsWith('ldlib:')) {
    possiblePaths.push('assets/photon/' + path.substring(6));
    possiblePaths.push('ldlib/assets/photon/' + path.substring(6));
  } else if (path.startsWith('photon:')) {
    possiblePaths.push('assets/ldlib/' + path.substring(7));
    possiblePaths.push('ldlib/assets/ldlib/' + path.substring(7));
  } else if (path.startsWith('minecraft:')) {
    // Minecraft namespace textures often ship inside ldlib/photon asset packs
    possiblePaths.push('assets/ldlib/' + path.substring(10));
    possiblePaths.push('ldlib/assets/ldlib/' + path.substring(10));
    possiblePaths.push('assets/photon/' + path.substring(10));
    possiblePaths.push('ldlib/assets/photon/' + path.substring(10));
  }

  // For local file:// protocol: try XMLHttpRequest
  const isLocalFile = window.location.protocol === 'file:';
  if (isLocalFile) {
    for (const tryPath of possiblePaths) {
      if (!tryPath) continue;
      const result = await new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open('GET', tryPath, true);
        xhr.responseType = 'blob';
        xhr.onload = function() {
          if (xhr.status === 200 || xhr.status === 0) {
            const reader = new FileReader();
            reader.onloadend = () => {
              tex.data = reader.result;
              resolve(reader.result);
            };
            reader.readAsDataURL(xhr.response);
          } else {
            resolve(null);
          }
        };
        xhr.onerror = function() { resolve(null); };
        xhr.send();
      });
      if (result) {
        return result;
      }
    }
    warnOnce('loadBuiltinTextureFileProtocol:' + path, '[loadBuiltinTexture] file:// 协议无法自动加载纹理，请使用“选择资源文件夹”按钮选择 assets/photon 文件夹，或使用本地 HTTP 服务器访问');
    return null;
  }

  // HTTP server: try fetch on all possible paths
  for (const tryPath of possiblePaths) {
    if (!tryPath) continue;
    try {
      const resp = await fetch(tryPath);
      if (resp.ok) {
        const blob = await resp.blob();
        const dataUrl = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result);
          reader.readAsDataURL(blob);
        });
        tex.data = dataUrl;
        return dataUrl;
      }
    } catch (e) { /* skip */ }
  }
  warnOnce('loadBuiltinTexture:' + path, '[loadBuiltinTexture] Failed to load:', path);
  return null;
}

// ====== 导入导出 ======
async function importFX(input) {
  const file = input.files[0];
  if (!file) return;
  // Clear previous noise so import diagnostics are easy to find.
  if (typeof console !== 'undefined' && console.clear) console.clear();
  console.log('[ImportFX] importing', file.name);
  try {
    let buf = await file.arrayBuffer();
    // fx files are gzip-compressed; fxproj files are NOT compressed.
    // Try to decompress; if it fails (not gzip), use raw bytes.
    try {
      buf = await NBTReader.decompress(buf);
    } catch (e) { /* not gzip - fxproj */ }
    const reader = new NBTReader(buf);
    const root = reader.readRoot();
    const map = root.map;
    window._lastImportNBT = map;

    let emitters = [];
    let version = 0;

    // Try .fxproj format first: root -> fx -> mainFX -> fxObjects (+ subFXs)
    if (map.fx && map.fx.type === TAG_Compound) {
      version = getInt(map['_version'], 0);
      const fx = getCompound(map.fx);
      if (fx.mainFX && fx.mainFX.type === TAG_Compound) {
        const mainFX = getCompound(fx.mainFX);
        const fxObjects = getList(mainFX.fxObjects);
        if (fxObjects.list.length > 0) {
          const firstNbt = fxObjects.list[0];
        }
        emitters = fxObjects.list.map((nbt, i) => {
          const em = deserializeEmitterData(nbt);
          em._rawEmitterNBT = nbt;
          return em;
        });
      }
      // Import subFXs as additional emitters (prefixed with subFX name)
      if (fx.subFXs && fx.subFXs.type === TAG_Compound) {
        const subFXs = getCompound(fx.subFXs);
        for (const subName in subFXs) {
          if (subFXs[subName].type === TAG_Compound) {
            const subData = getCompound(subFXs[subName]);
            if (subData.fxObjects && subData.fxObjects.type === TAG_List) {
              const subObjs = getList(subData.fxObjects);
              const subEmitters = subObjs.list.map(nbt => {
                const em = deserializeEmitterData(nbt);
                em._rawEmitterNBT = nbt;
                return em;
              });
              subEmitters.forEach(em => {
                em.name = '[' + subName + '] ' + (em.name || 'emitter');
                emitters.push(em);
              });
            }
          }
        }
      }
    }
    // Try legacy format: root -> fxObjects (direct list)
    else if (map.fxObjects && map.fxObjects.type === TAG_List) {
      const objs = getList(map.fxObjects);
      emitters = objs.list.map(nbt => { const em = deserializeEmitterData(nbt); em._rawEmitterNBT = nbt; return em; });
    }
    // Try legacy format: root -> emitters
    else if (map.emitters && map.emitters.type === TAG_List) {
      const objs = getList(map.emitters);
      emitters = objs.list.map(nbt => { const em = deserializeEmitterData(nbt); em._rawEmitterNBT = nbt; return em; });
    }
    // Try single emitter format: root has config directly
    else if (map.config && map.config.type === TAG_Compound) {
      const em = deserializeEmitterData(map);
      em._rawEmitterNBT = map;
      emitters = [em];
    }

    if (emitters.length > 0) {
      app.emitters = emitters;
      app.selectedIdx = 0;
      app.age = 0; emitterParticles.clear();
      app.tickAccum = 0; app.partialTicks = 0;
      app.paused = false;
      if (typeof lastTime !== 'undefined') lastTime = performance.now();
      if (typeof orphanedTrails !== 'undefined') orphanedTrails.clear();
      // Reset emitter emission tick trackers so particles emit immediately
      app.emitters.forEach(em => { em._lastEmitTick = -1; });
      // clear old per-emitter meshes so textures are re-bound
      emitterMeshes.forEach((m) => scene.remove(m));
      emitterMeshes.clear();
      emitterMats.forEach((m) => m.dispose());
      emitterMats.clear();
      emitterGeos.forEach((g) => g.dispose());
      emitterGeos.clear();
      // clear old trail meshes and data so previous effect does not linger
      if (typeof particleTrailMeshes !== 'undefined') {
        particleTrailMeshes.forEach((m) => scene.remove(m));
        particleTrailMeshes.clear();
      }
      if (typeof trailMeshes !== 'undefined') {
        trailMeshes.forEach((m) => scene.remove(m));
        trailMeshes.clear();
      }
      if (typeof trailData !== 'undefined') trailData.clear();
      if (typeof trailEmitterData !== 'undefined') trailEmitterData.clear();
      // Reset bloomEnabled based on imported emitters
      bloomEnabled = emitters.some(em => em.config && em.config.renderer && em.config.renderer.bloomEffect);

      // Process resources from imported file (merge with existing, do NOT clear)
      if (map.resources && map.resources.type === TAG_Compound) {
        const res = getCompound(map.resources);
        // Merge imported textures into appResources (preserve existing data)
        if (res.material && res.material.type === TAG_Compound) {
          const matRes = getCompound(res.material);
          for (const k in matRes) {
            if (matRes[k].type === TAG_Compound) {
              const tc = getCompound(matRes[k]);
              const matType = getString(tc._type, '');
              // Original Photon format: _type + texture (ResourceLocation string)
              if (matType === 'TextureMaterial' && tc.texture) {
                const texPath = getString(tc.texture, '');
                const name = getTextureNameFromPath(texPath);
                // Also check for texture data (base64 encoded image)
                let texData = '';
                if (tc.data) {
                  if (tc.data.type === TAG_String) texData = tc.data.value || '';
                  else if (typeof tc.data.value === 'string') texData = tc.data.value;
                  else if (tc.data.value !== undefined) texData = String(tc.data.value);
                }
                // Check if already in appResources
                const existing = appResources.textures.find(t => (t.path || '').toLowerCase() === texPath.toLowerCase());
                if (existing) {
                  // Update data if imported data is non-empty
                  if (texData && texData.length > 10) existing.data = texData;
                  if (name) existing.name = name;
                } else if (texData && texData.length > 10) {
                  appResources.textures.push({ name: name, data: texData, path: texPath });
                }
              }
              // Web editor format: name + data (base64 image)
              else if (tc.name || tc.data) {
                const texPath = tc.texture ? getString(tc.texture, '') : '';
                const rawdata = tc.data;
                let data = '';
                if (rawdata) {
                  if (rawdata.type === TAG_String) data = rawdata.value || '';
                  else if (typeof rawdata.value === 'string') data = rawdata.value;
                  else if (rawdata.value !== undefined) data = String(rawdata.value);
                }
                const name = getString(tc.name, k);
                const effectivePath = texPath || (name ? 'photon:textures/particle/' + name + '.png' : '');
                const existing = appResources.textures.find(t => (t.path || '').toLowerCase() === (effectivePath || '').toLowerCase());
                if (existing) {
                  if (data && data.length > 10) existing.data = data;
                  if (name) existing.name = name;
                } else if (data && data.length > 10) {
                  appResources.textures.push({ name: name, data: data, path: effectivePath });
                }
              }
            }
          }
        }
        if (res.color && res.color.type === TAG_Compound) {
          const colorMap = getCompound(res.color);
          for (const k in colorMap) {
            if (colorMap[k].type === TAG_Compound) {
              const cc = getCompound(colorMap[k]);
              presetColors.push({ name: getString(cc.name, k), val: getInt(cc.val, 0xFFFFFFFF) });
            }
          }
        }
        // Native alias: ldlib.gui.editor.group.colors
        else if (res['ldlib.gui.editor.group.colors'] && res['ldlib.gui.editor.group.colors'].type === TAG_Compound) {
          const colorMap = getCompound(res['ldlib.gui.editor.group.colors']);
          for (const k in colorMap) {
            if (colorMap[k].type === TAG_Compound) {
              const cc = getCompound(colorMap[k]);
              presetColors.push({ name: getString(cc.name, k), val: getInt(cc.val, 0xFFFFFFFF) });
            }
          }
        }
        if (res.curve && res.curve.type === TAG_Compound) {
          const curveMap = getCompound(res.curve);
          for (const k in curveMap) {
            if (curveMap[k].type === TAG_Compound) {
              const cv = getCompound(curveMap[k]);
              const c = new Curve();
              c.curves = deserializeECBCurves(cv.curves);
              c.lower = getFloat(cv.lower, 0); c.upper = getFloat(cv.upper, 1);
              c.lockControlPoint = getBool(cv.lockControlPoint, true);
              presetCurves.push({ name: getString(cv.name, k), curve: c });
            }
          }
        }
        // Native alias: curves
        else if (res.curves && res.curves.type === TAG_Compound) {
          const curveMap = getCompound(res.curves);
          for (const k in curveMap) {
            if (curveMap[k].type === TAG_Compound) {
              const cv = getCompound(curveMap[k]);
              const c = new Curve();
              c.curves = deserializeECBCurves(cv.curves);
              c.lower = getFloat(cv.lower, 0); c.upper = getFloat(cv.upper, 1);
              c.lockControlPoint = getBool(cv.lockControlPoint, true);
              presetCurves.push({ name: getString(cv.name, k), curve: c });
            }
          }
        }
        if (res.gradient && res.gradient.type === TAG_Compound) {
          const gradMap = getCompound(res.gradient);
          for (const k in gradMap) {
            if (gradMap[k].type === TAG_Compound) {
              const gv = getCompound(gradMap[k]);
              const g = Gradient.fromNBT(gradMap[k]);
              presetGradients.push({ name: getString(gv.name, k), gradient: g });
            }
          }
        }
        // Native alias: gradients
        else if (res.gradients && res.gradients.type === TAG_Compound) {
          const gradMap = getCompound(res.gradients);
          for (const k in gradMap) {
            if (gradMap[k].type === TAG_Compound) {
              const gv = getCompound(gradMap[k]);
              const g = Gradient.fromNBT(gradMap[k]);
              presetGradients.push({ name: getString(gv.name, k), gradient: g });
            }
          }
        }
      }

      // Auto-match materials by name: compare imported texture name with loaded resources
      // If no matching resource is loaded, try to load from built-in resources
      for (const em of app.emitters) {
        if (em.config && em.config.material && em.config.material.material) {
          const mm = em.config.material.material;
          if (mm._type === 'CustomShaderMaterial') {
            // Circle shader always maps to editor's circle
            mm.shader = 'photon:circle';
            // Preserve imported uniform values from NBT deserialization (don't reset!)
            // MaterialSetting.fromNBT() already populated uniformTag.uniforms with values like Radius, DiscardThreshold etc.
            if (!mm.uniformTag) mm.uniformTag = { uniforms: {}, samplers: {} };
            else { if (!mm.uniformTag.uniforms) mm.uniformTag.uniforms = {}; if (!mm.uniformTag.samplers) mm.uniformTag.samplers = {}; }
          } else if (mm._type === 'TextureMaterial') {
            const importedTex = mm.texture || '';
            const importedName = getTextureNameFromPath(importedTex);
            // Find matching loaded texture by name (case-insensitive, any namespace)
            let matched = appResources.textures.find(t => {
              return getTextureNameFromPath(t.name || t.path) === importedName;
            });
            // Also try matching by full path (for exact namespace match)
            if (!matched) {
              matched = appResources.textures.find(t => (t.path || '').toLowerCase() === importedTex.toLowerCase());
            }
            // Cross-namespace fallback: ldlib: <-> photon:
            if (!matched && importedTex) {
              let altPath = '';
              if (importedTex.startsWith('ldlib:')) altPath = 'photon:' + importedTex.substring(6);
              else if (importedTex.startsWith('photon:')) altPath = 'ldlib:' + importedTex.substring(7);
              if (altPath) {
                matched = appResources.textures.find(t => (t.path || '').toLowerCase() === altPath.toLowerCase());
              }
            }
            if (matched) {
              mm.texture = matched.path;
              mm._texData = matched.data || '';
              // Try INLINE_TEXTURES first (synchronous, no network)
              if (!mm._texData && typeof INLINE_TEXTURES !== 'undefined') {
                if (INLINE_TEXTURES[matched.path]) {
                  mm._texData = INLINE_TEXTURES[matched.path];
                } else {
                  // Cross-namespace inline lookup
                  const shortName = getTextureNameFromPath(matched.path);
                  for (const [k, v] of Object.entries(INLINE_TEXTURES)) {
                    if (getTextureNameFromPath(k) === shortName) { mm._texData = v; break; }
                  }
                }
              }
              // If matched but no data, try to load built-in texture directly
              if (!mm._texData && matched.path) {
                loadBuiltinTexture(matched.path).then(data => {
                  if (data) { mm._texData = data; updateParticleTexture(); }
                });
              }
            } else {
              // No match at all: directly load texture by resolved path (bypasses all cache layers)
              if (importedTex && (importedTex.startsWith('photon:') || importedTex.startsWith('ldlib:'))) {
                loadBuiltinTexture(importedTex).then(data => {
                  if (data) {
                    mm._texData = data;
                    updateParticleTexture();
                  }
                });
              }
            }
            mm.discardThreshold = 0.01;
          }
        }
        // Also match trail material textures
        if (em.config && em.config.trails && em.config.trails.material && em.config.trails.material.material) {
          const trMm = em.config.trails.material.material;
          if (trMm._type === 'TextureMaterial') {
            const importedTex = trMm.texture || '';
            const importedName = getTextureNameFromPath(importedTex);
            let matched = appResources.textures.find(t => {
              return getTextureNameFromPath(t.name || t.path) === importedName;
            });
            if (!matched) {
              matched = appResources.textures.find(t => (t.path || '').toLowerCase() === importedTex.toLowerCase());
            }
            if (!matched && importedTex) {
              let altPath = '';
              if (importedTex.startsWith('ldlib:')) altPath = 'photon:' + importedTex.substring(6);
              else if (importedTex.startsWith('photon:')) altPath = 'ldlib:' + importedTex.substring(7);
              if (altPath) {
                matched = appResources.textures.find(t => (t.path || '').toLowerCase() === altPath.toLowerCase());
              }
            }
            if (matched) {
              trMm.texture = matched.path;
              trMm._texData = matched.data || '';
              if (!trMm._texData && matched.path) {
                loadBuiltinTexture(matched.path).then(data => {
                  if (data) {
                    trMm._texData = data;
                    updateParticleTexture();
                  }
                });
              }
            } else {
              if (importedTex && (importedTex.startsWith('photon:') || importedTex.startsWith('ldlib:'))) {
                loadBuiltinTexture(importedTex).then(data => {
                  if (data) {
                    trMm._texData = data;
                  }
                });
              }
            }
            trMm.discardThreshold = 0.01;
          }
        }
      }

      renderEmitterList(); renderParams(true); renderResourceGrid();
      // Create mesh/material/geometry for all imported emitters
      const texturePromises = [];
      for (let i = 0; i < app.emitters.length; i++) {
        app.selectedIdx = i;
        getOrCreateEmitterParticleObjects(i);
        texturePromises.push(updateParticleTexture());
      }
      app.selectedIdx = 0;
      // Wait for all textures to load before finishing import
      await Promise.all(texturePromises);
      console.log('[ImportFX] done. Emitters:', app.emitters.length,
        'paused:', app.paused, 'age:', app.age,
        'particle groups:', emitterParticles.size);
    } else {
      alert('未找到有效的发射器数据');
    }
  } catch (e) {
    alert('导入失败：' + e.message);
  }
  input.value = '';
}

async function exportFX() {
  if (app.emitters.length === 0) { alert('没有发射器可导出'); return; }
  try {
    const w = new NBTWriter();
    // Separate emitters into mainFX and subFXs based on name prefix [subName]
    const mainEmitters = [];
    const subFXGroups = {};
    app.emitters.forEach(em => {
      const nameMatch = em.name ? em.name.match(/^\[([^\]]+)\]\s*(.*)/) : null;
      if (nameMatch) {
        const subName = nameMatch[1];
        const cleanName = nameMatch[2] || 'emitter';
        const cleanEm = { ...em, name: cleanName };
        if (!subFXGroups[subName]) subFXGroups[subName] = [];
        subFXGroups[subName].push(cleanEm);
      } else {
        mainEmitters.push(em);
      }
    });
    const mainFXObjects = mainEmitters.map(em => tagCompound(serializeEmitterData(em)));
    const mainFX = tagCompound({ fxObjects: tagList(TAG_Compound, mainFXObjects) });
    // Build subFXs
    const subFXEntries = {};
    for (const subName in subFXGroups) {
      const subObjects = subFXGroups[subName].map(em => tagCompound(serializeEmitterData(em)));
      subFXEntries[subName] = tagCompound({ fxObjects: tagList(TAG_Compound, subObjects) });
    }
    const fxMap = { mainFX: mainFX, subFXs: tagCompound(subFXEntries) };
    const rootMap = { fx: tagCompound(fxMap), '_version': tagInt(1) };
    w.writeRoot('', rootMap);
    const compressed = await NBTWriter.compress(w.toBytes());
    downloadBlob(compressed, 'export.fx');
  } catch (e) {
    console.error('导出失败', e);
    alert('导出失败：' + e.message + '\n\n' + (e.stack || '').split('\n').slice(0, 5).join('\n'));
  }
}

function nf3ToTag(v) {
  if (!v) return { x: tagFloat(0), y: tagFloat(0), z: tagFloat(0) };
  if (typeof v.x === 'number') return { x: tagFloat(v.x || 0), y: tagFloat(v.y || 0), z: tagFloat(v.z || 0) };
  if (typeof v.toNBT === 'function') return v.toNBT();
  if (typeof v.evaluate === 'function') {
    return { x: tagCompound(nfToNBT(v.x)), y: tagCompound(nfToNBT(v.y)), z: tagCompound(nfToNBT(v.z)) };
  }
  return { x: tagFloat(0), y: tagFloat(0), z: tagFloat(0) };
}

function nf3ToTag(v) {
  if (!v) return { x: tagFloat(0), y: tagFloat(0), z: tagFloat(0) };
  if (typeof v.x === 'number') return { x: tagFloat(v.x || 0), y: tagFloat(v.y || 0), z: tagFloat(v.z || 0) };
  if (typeof v.toNBT === 'function') return v.toNBT();
  if (typeof v.evaluate === 'function') {
    return { x: tagCompound(nfToNBT(v.x)), y: tagCompound(nfToNBT(v.y)), z: tagCompound(nfToNBT(v.z)) };
  }
  return { x: tagFloat(0), y: tagFloat(0), z: tagFloat(0) };
}

function serializeSub(key, cfg) {
  if (!cfg[key]) return null;
  if (typeof cfg[key].serialize === 'function') {
    const raw = cfg[key].serialize();
    // Ensure enable field is always present
    if (raw && typeof raw === 'object' && raw.enable === undefined) {
      raw.enable = cfg[key].enable !== false;
    }
    return tagCompound(raw);
  }
  return tagCompound({ enable: tagBool(!!cfg[key].enable) });
}

async function exportProject() {
  console.log('[exportProject] v20260782 - raw NBT export');
  if (app.emitters.length === 0) { alert('没有发射器可导出'); return; }
  try {
    const w = new NBTWriter();
    
    const fxObjects = app.emitters.map(em => {
      // If we have raw NBT from import, use it directly for perfect fidelity
      if (em._rawEmitterNBT) {
        return tagCompound(em._rawEmitterNBT);
      }
      const cfg = em.config;
      const c = {};
      
      // Scalar fields
      c.duration = tagInt(cfg.duration || 0);
      c.looping = tagBool(!!cfg.looping);
      c.prewarm = tagBool(!!cfg.prewarm);
      c.maxParticles = tagInt(cfg.maxParticles || 2000);
      c.simulationSpace = tagString(cfg.simulationSpace || 'World');
      c.parallelUpdate = tagBool(!!cfg.parallelUpdate);
      c.parallelRendering = tagBool(!!cfg.parallelRendering);
      
      // NumberFunction fields
      c.startSpeed = tagCompound(nfToNBT(cfg.startSpeed || new Constant(1)));
      c.startLifetime = tagCompound(nfToNBT(cfg.startLifetime || new Constant(60)));
      c.startDelay = tagCompound(cfg.startDelay != null ? nfToNBT(cfg.startDelay) : { _type: tagString('Constant'), number: tagInt(0) });
      c.startColor = tagCompound(nfToNBT(cfg.startColor || new Color(0xFFFFFFFF)));
      
      // NF3 fields
      c.startSize = tagCompound(cfg.startSize ? cfg.startSize.toNBT() : nf3ToTag(new NF3(0.5, 0.5, 0.5)));
      c.startRotation = tagCompound(cfg.startRotation ? cfg.startRotation.toNBT() : nf3ToTag(new NF3(0, 0, 0)));
      
      // All sub-settings via serialize()
      for (const key of ['emission', 'shape', 'material', 'renderer', 'trails', 'subEmitters',
          'noise', 'velocityOverLifetime', 'colorOverLifetime', 'sizeOverLifetime',
          'rotationOverLifetime', 'colorBySpeed', 'sizeBySpeed', 'rotationBySpeed',
          'forceOverLifetime', 'inheritVelocity', 'lifetimeByEmitterSpeed',
          'physics', 'lights', 'uvAnimation', 'drag']) {
        const result = serializeSub(key, cfg);
        if (result) c[key] = result;
      }
      
      const emTag = {
        _type: tagString(em.type || 'particle'),
        name: tagString(em.name || 'unnamed'),
        _version: tagInt(em.version || 2),
        isSubEmitter: tagByte(em.isSubEmitter ? 1 : 0),
        config: tagCompound(c)
      };
      if (em.transform) {
        emTag.transform = tagCompound({
          position: tagCompound({ x: tagFloat(em.transform.x || 0), y: tagFloat(em.transform.y || 0), z: tagFloat(em.transform.z || 0) }),
          rotation: tagCompound({ x: tagFloat(0), y: tagFloat(0), z: tagFloat(0), w: tagFloat(1) }),
          scale: tagCompound({ x: tagFloat(em.transform.sx || 1), y: tagFloat(em.transform.sy || 1), z: tagFloat(em.transform.sz || 1) })
        });
      }
      return tagCompound(emTag);
    });
    
    const mainFX = tagCompound({ fxObjects: tagList(TAG_Compound, fxObjects) });
    const fxMap = { mainFX: mainFX, subFXs: tagCompound({}) };
    
    // Resources — use raw from import if available, otherwise build
     let resources;
     if (window._lastImportNBT && window._lastImportNBT.resources) {
       resources = window._lastImportNBT.resources;
     } else {
       const matEntries = {};
       (appResources.textures || []).forEach((tex, i) => {
         matEntries[tex.name || ('tex_' + i)] = tagCompound({
           _type: tagString('TextureMaterial'),
           texture: tagString(tex.path || ('photon:textures/particle/' + (tex.name || 'tex_' + i) + '.png'))
         });
       });
       const colorEntries = {};
       (presetColors || []).forEach((c, i) => {
         colorEntries['color_' + i] = tagCompound({ name: tagString(c.name), val: tagInt(c.val) });
       });
       const curveEntries = {};
       (presetCurves || []).forEach((c, i) => {
         curveEntries['curve_' + i] = tagCompound({
           name: tagString(c.name),
           curves: serializeECBCurves(c.curve.curves),
           lower: tagFloat(c.curve.lower), upper: tagFloat(c.curve.upper),
           lockControlPoint: tagBool(c.curve.lockControlPoint)
         });
       });
       const gradEntries = {};
       (presetGradients || []).forEach((g, i) => {
         const gradient = g && g.gradient;
         gradEntries['grad_' + i] = tagCompound({
           name: tagString(g ? g.name : 'grad_' + i),
           stops: gradient && typeof gradient.toNBT === 'function' ? gradient.toNBT() : tagCompound({})
         });
       });
       resources = tagCompound({
         color: tagCompound(colorEntries),
         curve: tagCompound(curveEntries),
         gradient: tagCompound(gradEntries),
         material: tagCompound(matEntries),
         mesh: tagCompound({})
       });
     }
    
    const rootMap = { resources: resources, fx: tagCompound(fxMap), '_version': tagInt(1) };
    w.writeRoot('', rootMap);
    downloadBlob(w.toBytes(), 'export.fxproj');
  } catch (e) {
    console.error('[exportProject] FAIL:', e);
    alert('导出失败：' + e.message);
  }
}

function downloadBlob(data, filename) {
  const blob = new Blob([data instanceof ArrayBuffer ? data : data.buffer], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

// ====== 预设 ======
function createPresetEmitter() {
  const em = createEmitterData('particle');
  em.name = '预设粒子';
  em.config.duration = 100;
  em.config.looping = true;
  em.config.startLifetime = new Constant(60);
  em.config.startSpeed = new Constant(1);
  em.config.startSize = new NF3(0.15, 0.15, 0.15);
  em.config.startColor = new Color(0xFFFFFF00);
  em.config.maxParticles = 200;
  em.config.emission.rate = new Constant(2);
  em.config.emission.mode = 'Exacting';
  em.config.emission.bursts = [];
  em.config.shape.shape.type = 'cone';
  em.config.shape.position = new NF3(0, 0, 0);
  em.config.shape.rotation = new NF3(0, 0, 0);
  em.config.shape.scale = new NF3(1, 1, 1);
  em.config.physics.hasCollision = true;
  return em;
}

function resolveFieldPath(fieldPath) {
  const s = getSelectedEmitter();
  if (!s || !s.config) return null;
  const parts = fieldPath.split('.');
  let target = s.config;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    const arrMatch = p.match(/^(.+)\[(\d+)\]$/);
    if (arrMatch) {
      target = target[arrMatch[1]];
      if (target && Array.isArray(target)) target = target[parseInt(arrMatch[2])];
    } else {
      target = target[p];
    }
    if (!target) return null;
  }
  return { target, key: parts[parts.length - 1] };
}

function updateNFType(fieldPath, type) {
  const resolved = resolveFieldPath(fieldPath);
  if (!resolved) return;
  const { target, key } = resolved;
  const oldVal = target[key];
  if (type === 'Constant') {
    const val = oldVal instanceof Constant ? oldVal.number : (oldVal && typeof oldVal.number !== 'undefined' ? oldVal.number : 0);
    target[key] = new Constant(val);
  } else if (type === 'RandomConstant') {
    const val = oldVal instanceof Constant ? oldVal.number : (oldVal && typeof oldVal.number !== 'undefined' ? oldVal.number : 0);
    target[key] = new RandomConstant(val, val + 1, true);
  } else if (type === 'Curve') {
    target[key] = new Curve(createDefaultECBCurves());
  } else if (type === 'RandomCurve') {
    target[key] = new RandomCurve(createDefaultECBCurves(), createDefaultECBCurves(), 0, 1);
  }
  renderParams(true);
}

function updateNFConstant(fieldPath, value) {
  const resolved = resolveFieldPath(fieldPath);
  if (!resolved) return;
  resolved.target[resolved.key] = new Constant(value);
}

function updateNFRandomConstant(fieldPath, field, value) {
  const resolved = resolveFieldPath(fieldPath);
  if (!resolved) return;
  const rc = resolved.target[resolved.key];
  if (rc instanceof RandomConstant) {
    rc[field] = value;
  } else if (rc && typeof rc[field] !== 'undefined') {
    rc[field] = value;
  }
}

let editingCurve = null;
function editCurve(fieldPath) {
  const resolved = resolveFieldPath(fieldPath);
  if (!resolved || !resolved.target[resolved.key]) return;
  const curveObj = resolved.target[resolved.key];
  editingCurve = { fieldPath, curve: curveObj, type: 'Curve' };
  showCurveEditor(curveObj, false);
}
function editRandomCurve(fieldPath) {
  const resolved = resolveFieldPath(fieldPath);
  if (!resolved || !resolved.target[resolved.key]) return;
  const curveObj = resolved.target[resolved.key];
  editingCurve = { fieldPath, curve: curveObj, type: 'RandomCurve' };
  showCurveEditor(curveObj, true);
}
function showCurveEditor(curveObj, isRandom) {
  editingCurve = { fieldPath: '', curve: curveObj, type: isRandom ? 'RandomCurve' : 'Curve' };
  let existing = document.getElementById('curveEditor');
  if (existing) existing.remove();
  const div = document.createElement('div');
  div.id = 'curveEditor';
  div.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:#1a1a2e;border:1px solid #00d9ff;border-radius:8px;padding:20px;z-index:10000;min-width:500px;box-shadow:0 0 30px rgba(0,217,255,0.3)';
  const title = isRandom ? '双曲线编辑器 (RandomCurve)' : '曲线编辑器 (Curve)';
  let html = '<h3 style="margin:0 0 12px 0;color:#00d9ff">' + title + '</h3>';
  html += '<div style="display:flex;gap:8px;margin-bottom:10px">';
  html += '<div class="row" style="flex:1"><label>下界</label><input type="number" step="0.01" id="curveLower" value="' + curveObj.lower + '" style="width:100px"></div>';
  html += '<div class="row" style="flex:1"><label>上界</label><input type="number" step="0.01" id="curveUpper" value="' + curveObj.upper + '" style="width:100px"></div>';
  html += '<div class="row"><label>锁定控制点</label><input type="checkbox" id="curveLockCP" ' + (curveObj.lockControlPoint ? 'checked' : '') + '></div>';
  html += '</div>';
  html += '<canvas id="curveCanvas" width="460" height="220" style="background:#0a0a1e;border:1px solid #333;border-radius:4px;cursor:crosshair"></canvas>';
  html += '<div style="display:flex;gap:8px;margin-top:12px">';
  html += '<button class="btn btn-sm btn-sec" onclick="resetCurveToLinear()">线性</button>';
  html += '<button class="btn btn-sm btn-sec" onclick="resetCurveToEaseIn()">缓入</button>';
  html += '<button class="btn btn-sm btn-sec" onclick="resetCurveToEaseOut()">缓出</button>';
  html += '<button class="btn btn-sm btn-pri" onclick="closeCurveEditor()">完成</button>';
  html += '</div>';
  div.innerHTML = html;
  document.body.appendChild(div);
  initCurveCanvas(isRandom);
  document.getElementById('curveLower').onchange = function() { curveObj.lower = parseFloat(this.value); renderCurveCanvas(); };
  document.getElementById('curveUpper').onchange = function() { curveObj.upper = parseFloat(this.value); renderCurveCanvas(); };
  document.getElementById('curveLockCP').onchange = function() { curveObj.lockControlPoint = this.checked; };
}
let curveCanvasState = { dragging: -1, curves: null, isRandom: false, padLeft: 40, padTop: 15, padRight: 15, padBottom: 25 };
function initCurveCanvas(isRandom) {
  const canvas = document.getElementById('curveCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  curveCanvasState.isRandom = isRandom;
  curveCanvasState.curves = isRandom ? editingCurve.curve : [editingCurve.curve];
  curveCanvasState.dragging = -1;
  canvas.onmousedown = function(e) {
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const st = curveCanvasState;
    const cw = canvas.width - st.padLeft - st.padRight;
    const ch = canvas.height - st.padTop - st.padBottom;
    const hitRadius = 10;
    const curvesList = st.isRandom ? [editingCurve.curve.curves0, editingCurve.curve.curves1] : [editingCurve.curve.curves];
    for (let ci = 0; ci < curvesList.length; ci++) {
      const cvs = curvesList[ci];
      if (!cvs || !cvs.length) continue;
      for (let i = 0; i < cvs.length; i++) {
        const c = cvs[i];
        const pts = [
          { x: st.padLeft + c.p0.x * cw, y: st.padTop + ch - c.p0.y * ch },
          { x: st.padLeft + c.c0.x * cw, y: st.padTop + ch - c.c0.y * ch },
          { x: st.padLeft + c.c1.x * cw, y: st.padTop + ch - c.c1.y * ch },
          { x: st.padLeft + c.p1.x * cw, y: st.padTop + ch - c.p1.y * ch }
        ];
        for (let j = 0; j < pts.length; j++) {
          const dx = mx - pts[j].x, dy = my - pts[j].y;
          if (dx * dx + dy * dy < hitRadius * hitRadius) {
            st.dragging = ci * 100 + i * 10 + j;
            return;
          }
        }
      }
    }
  };
  canvas.onmousemove = function(e) {
    if (curveCanvasState.dragging < 0) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const st = curveCanvasState;
    const cw = canvas.width - st.padLeft - st.padRight;
    const ch = canvas.height - st.padTop - st.padBottom;
    let nx = Math.max(0, Math.min(1, (mx - st.padLeft) / cw));
    let ny = Math.max(0, Math.min(1, 1 - (my - st.padTop) / ch));
    const ci = Math.floor(st.dragging / 100);
    const rest = st.dragging % 100;
    const i = Math.floor(rest / 10);
    const j = rest % 10;
    const curvesList = st.isRandom ? [editingCurve.curve.curves0, editingCurve.curve.curves1] : [editingCurve.curve.curves];
    const cvs = curvesList[ci];
    if (!cvs || !cvs[i]) return;
    const c = cvs[i];
    switch(j) {
      case 0: c.p0.x = nx; c.p0.y = ny; break;
      case 1:
        c.c0.x = nx; c.c0.y = ny;
        if (st.isRandom ? editingCurve.curve.lockControlPoint : editingCurve.curve.lockControlPoint) {
          c.p0.x = nx; c.p0.y = ny;
        }
        break;
      case 2:
        c.c1.x = nx; c.c1.y = ny;
        if (st.isRandom ? editingCurve.curve.lockControlPoint : editingCurve.curve.lockControlPoint) {
          c.p1.x = nx; c.p1.y = ny;
        }
        break;
      case 3: c.p1.x = nx; c.p1.y = ny; break;
    }
    renderCurveCanvas();
  };
  canvas.onmouseup = function() { curveCanvasState.dragging = -1; };
  canvas.onmouseleave = function() { curveCanvasState.dragging = -1; };
  renderCurveCanvas();
}
function renderCurveCanvas() {
  const canvas = document.getElementById('curveCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const st = curveCanvasState;
  const w = canvas.width, h = canvas.height;
  const pl = st.padLeft, pt = st.padTop, pr = st.padRight, pb = st.padBottom;
  const cw = w - pl - pr, ch = h - pt - pb;
  ctx.fillStyle = '#0a0a1e';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#333';
  ctx.lineWidth = 0.5;
  for (let gx = 0; gx <= 10; gx++) {
    const x = pl + (gx / 10) * cw;
    ctx.beginPath(); ctx.moveTo(x, pt); ctx.lineTo(x, h - pb); ctx.stroke();
  }
  for (let gy = 0; gy <= 5; gy++) {
    const y = pt + (gy / 5) * ch;
    ctx.beginPath(); ctx.moveTo(pl, y); ctx.lineTo(w - pr, y); ctx.stroke();
  }
  ctx.strokeStyle = '#666';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(pl, pt); ctx.lineTo(pl, h - pb); ctx.lineTo(w - pr, h - pb); ctx.stroke();
  ctx.fillStyle = '#888';
  ctx.font = '10px sans-serif';
  ctx.textAlign = 'center'; ctx.fillText('0', pl, h - pb + 14); ctx.fillText('1', w - pr, h - pb + 14);
  ctx.textAlign = 'right'; ctx.fillText(editingCurve.curve.upper.toFixed(2), pl - 6, pt + 4);
  ctx.fillText(editingCurve.curve.lower.toFixed(2), pl - 6, h - pb + 4);
  const colors = ['#00d9ff', '#ff6b6b'];
  const curvesList = st.isRandom ? [editingCurve.curve.curves0, editingCurve.curve.curves1] : [editingCurve.curve.curves];
  for (let ci = 0; ci < curvesList.length; ci++) {
    const cvs = curvesList[ci];
    if (!cvs) continue;
    const col = colors[ci] || '#00d9ff';
    for (let i = 0; i < cvs.length; i++) {
      const c = cvs[i];
      const pts = [
        { x: pl + c.p0.x * cw, y: pt + ch - c.p0.y * ch },
        { x: pl + c.c0.x * cw, y: pt + ch - c.c0.y * ch },
        { x: pl + c.c1.x * cw, y: pt + ch - c.c1.y * ch },
        { x: pl + c.p1.x * cw, y: pt + ch - c.p1.y * ch }
      ];
      ctx.strokeStyle = '#444'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(pts[1].x, pts[1].y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(pts[3].x, pts[3].y); ctx.lineTo(pts[2].x, pts[2].y); ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      ctx.bezierCurveTo(pts[1].x, pts[1].y, pts[2].x, pts[2].y, pts[3].x, pts[3].y);
      ctx.stroke();
      for (let j = 0; j < pts.length; j++) {
        ctx.fillStyle = (j === 0 || j === 3) ? col : '#aaa';
        ctx.beginPath(); ctx.arc(pts[j].x, pts[j].y, j === 0 || j === 3 ? 5 : 4, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  if (st.isRandom) {
    ctx.fillStyle = '#00d9ff'; ctx.font = '11px sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('● 最小值曲线', pl + 10, pt + 14);
    ctx.fillStyle = '#ff6b6b';
    ctx.fillText('● 最大值曲线', pl + 110, pt + 14);
  }
}
function resetCurveToLinear() {
  const c = editingCurve.curve;
  if (editingCurve.type === 'Curve') {
    c.curves = [{ p0:{x:0,y:0}, c0:{x:0.33,y:0}, c1:{x:0.67,y:1}, p1:{x:1,y:1} }];
  } else {
    c.curves0 = [{ p0:{x:0,y:0}, c0:{x:0.33,y:0}, c1:{x:0.67,y:1}, p1:{x:1,y:1} }];
    c.curves1 = [{ p0:{x:0,y:0}, c0:{x:0.33,y:0}, c1:{x:0.67,y:1}, p1:{x:1,y:1} }];
  }
  renderCurveCanvas();
}
function resetCurveToEaseIn() {
  const c = editingCurve.curve;
  if (editingCurve.type === 'Curve') {
    c.curves = [{ p0:{x:0,y:0}, c0:{x:0.5,y:0}, c1:{x:0.75,y:0.5}, p1:{x:1,y:1} }];
  } else {
    c.curves0 = [{ p0:{x:0,y:0}, c0:{x:0.5,y:0}, c1:{x:0.75,y:0.5}, p1:{x:1,y:1} }];
    c.curves1 = [{ p0:{x:0,y:0}, c0:{x:0.5,y:0}, c1:{x:0.75,y:0.5}, p1:{x:1,y:1} }];
  }
  renderCurveCanvas();
}
function resetCurveToEaseOut() {
  const c = editingCurve.curve;
  if (editingCurve.type === 'Curve') {
    c.curves = [{ p0:{x:0,y:0}, c0:{x:0.25,y:0.5}, c1:{x:0.5,y:1}, p1:{x:1,y:1} }];
  } else {
    c.curves0 = [{ p0:{x:0,y:0}, c0:{x:0.25,y:0.5}, c1:{x:0.5,y:1}, p1:{x:1,y:1} }];
    c.curves1 = [{ p0:{x:0,y:0}, c0:{x:0.25,y:0.5}, c1:{x:0.5,y:1}, p1:{x:1,y:1} }];
  }
  renderCurveCanvas();
}
function closeCurveEditor() {
  const el = document.getElementById('curveEditor');
  if (el) el.remove();
  editingCurve = null;
  renderParams(true);
}

// Initialization is done in index.html inline script
