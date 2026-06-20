// Photon Particle Editor - Three.js rendering
// Scene/camera/renderer are created in index.html; this file uses those globals.
console.log('[renderer.js] loaded');

// ====== Parallel work scheduler (matches native ForkJoinPool batching) ======
// parallelUpdate: microtask-batched particle tick
// parallelRendering: microtask-batched geometry buffer building
const _parallelWork = { pending: false, batches: [], cb: null, chunkSize: 64 };

function _parallelBatch(cfg) {
  if (!cfg || !cfg.length) { _parallelWork.pending = false; if (_parallelWork.cb) _parallelWork.cb(); return; }
  _parallelWork.pending = true;
  _parallelWork.batches = cfg;
  _scheduleNextBatch();
}

function _scheduleNextBatch() {
  const chunk = _parallelWork.batches.splice(0, Math.min(_parallelWork.batches.length, 192));
  if (!chunk.length) {
    _parallelWork.pending = false;
    if (_parallelWork.cb) _parallelWork.cb();
    return;
  }
  for (const fn of chunk) { try { fn(); } catch(e) { warnOnce('parallelWorkErr', e); } }
  if (_parallelWork.batches.length > 0) {
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(() => _scheduleNextBatch(), { timeout: 8 });
    } else {
      setTimeout(_scheduleNextBatch, 0);
    }
  } else {
    _parallelWork.pending = false;
    if (_parallelWork.cb) _parallelWork.cb();
  }
}

// Global log helpers: de-duplicate repetitive warnings and allow verbose toggling.
window.__verbose = window.__verbose || false;
const __loggedOnce = new Set();
function logOnce(key, ...args) { if (!__loggedOnce.has(key)) { __loggedOnce.add(key); console.log(...args); } }
function warnOnce(key, ...args) { if (!__loggedOnce.has(key)) { __loggedOnce.add(key); console.warn(...args); } }
window.logOnce = logOnce;
window.warnOnce = warnOnce;

// Capture the first uncaught TypeError with full stack to locate minified errors.
window.__firstTypeError = null;
window.addEventListener('error', function(e) {
  if (!window.__firstTypeError && e.error && e.error.message && e.error.message.includes("'elements'")) {
    window.__firstTypeError = { message: e.error.message, stack: e.error.stack };
    console.error('[Global error capture] first elements TypeError:', e.error.message, e.error.stack);
  }
});

// Multi-pass bloom — matches native Photon BloomEffect (3-level separable Gaussian blur)
let bloomEnabled = true;
// Adaptive bloom level: 0=off, 1=fast(1-level), 2=medium(2-level), 3=full(3-level)
// Auto-adjusted based on frame time to prevent stutter.
let _bloomLevel = 3;
let _bloomLevelTarget = 3;
let _frameTimeEMA = 16; // exponential moving average of frame time (ms)
let _bloomRT, _bloomRTs, _blurMaterials, _bloomComposite, _bloomScene, _bloomCam, _blurScenes;
let _sceneGrid, _sceneAxes = [];  // stored for bloom pass (hidden during particle-only render)

// Choose texture filter based on alpha + luminance gradients:
// - Soft/cloudy textures (water/dall.png) use LinearFilter so edges stay smooth.
// - Hard-edged/pixel-art textures (fire etc.) use NearestFilter to match native Photon.
function setParticleTextureFilter(tex) {
  const setLinear = () => {
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
  };
  const setNearest = () => {
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
  };

  const analyze = () => {
    const img = tex.image;
    const w = img ? (img.videoWidth || img.naturalWidth || img.width || 0) : 0;
    const h = img ? (img.videoHeight || img.naturalHeight || img.height || 0) : 0;
    if (!w || !h || typeof document === 'undefined') return setLinear();
    try {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;
      let opaque = 0, transparent = 0, interAlpha = 0, interLuma = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i+1], b = data[i+2], a = data[i+3];
        if (a === 0) { transparent++; continue; }
        if (a === 255) opaque++;
        if (a > 4 && a < 250) interAlpha++;
        const luma = Math.max(r, g, b);
        if (luma > 4 && luma < 250) interLuma++;
      }
      const totalOpaque = opaque + interAlpha;
      const ratioL = totalOpaque > 0 ? interLuma / totalOpaque : 0;

      // Decision rules:
      // 1. No alpha variation -> luminance mask; always linear.
      // 2. Alpha variation present AND smooth luminance gradients (cloudy texture)
      //    -> linear, otherwise nearest for hard-edged pixel art.
      const hasAlphaMask = transparent > 0 || interAlpha > 0;
      const isSoftCloud = ratioL > 0.25;
      const choice = (hasAlphaMask && !isSoftCloud) ? 'nearest' : 'linear';
      const src = tex.image ? (tex.image.src || '').split('/').pop().split('?')[0] : '?';
      if (window.__verbose) {
        console.log('[TextureFilter] src=' + src + ' size=' + w + 'x' + h +
                    ' transparent=' + transparent + ' interAlpha=' + interAlpha +
                    ' interLuma=' + interLuma + ' ratioL=' + ratioL.toFixed(3) +
                    ' -> ' + choice);
      }
      if (hasAlphaMask && !isSoftCloud) {
        setNearest();
      } else {
        setLinear();
      }
    } catch (e) {
      warnOnce('TextureFilter-fail', '[TextureFilter] analysis failed, falling back to linear', e);
      setLinear();
    }
  };

  setLinear();
  if (tex.image && typeof tex.image.complete === 'boolean' && !tex.image.complete) {
    const oldOnload = tex.image.onload;
    tex.image.onload = () => {
      if (oldOnload) oldOnload.call(tex.image);
      analyze();
    };
  } else {
    analyze();
  }
}

// Reusable temp objects to avoid per-particle allocations
const _tv3A = new THREE.Vector3();
const _tv3B = new THREE.Vector3();
const _tv3C = new THREE.Vector3();
const _tv3D = new THREE.Vector3();
const _tv3E = new THREE.Vector3();
const _tv3F = new THREE.Vector3();
const _tv3G = new THREE.Vector3();
const _tv3H = new THREE.Vector3();
const _spaceM3 = new THREE.Matrix3();
const _spaceInvM3 = new THREE.Matrix3();

// Frustum culling for particle emitters
const _frustum = new THREE.Frustum();
const _projScreenMatrix = new THREE.Matrix4();
const _cullSphere = new THREE.Sphere();

// Pre-allocated objects for render loop (avoid per-particle GC pressure)
const _dummyObj = new THREE.Object3D();
const _identityQuat = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');

// Pre-allocated objects for getEmitterTransformMatrix (avoid per-call allocations)
const _emitterMat = new THREE.Matrix4();
const _emitterPos = new THREE.Vector3();
const _emitterQuat = new THREE.Quaternion();
const _emitterEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _emitterScale = new THREE.Vector3();

function resolveTrailTexturePath(mm) {
  if (!mm) return '';
  if (mm.texture) return mm.texture;
  // Custom shaders such as photon:circle are handled by the particle material
  // system; per-particle trails without an explicit texture render as white
  // ribbons so they remain visible.
  return '';
}

function initBloom() {
  const canvas = document.getElementById('threeCanvas');
  const sceneW = canvas.parentElement.clientWidth, sceneH = canvas.parentElement.clientHeight;

  // === Multi-pass Bloom (matches native Photon BloomEffect) ===
  // 3-level separable Gaussian blur: 1/2x(R=3), 1/4x(R=5), 1/8x(R=7)
  // Cap bloom blur resolution to keep fill-rate reasonable on high-DPI / large screens.
  // Main scene RT still renders at full resolution; only the bloom blur passes are downsampled.
  const maxBloomDim = 1280;
  const bloomScale = Math.min(1.0, maxBloomDim / Math.max(sceneW, sceneH));
  const bw = bloomScale < 1.0 ? Math.floor(sceneW * bloomScale) : sceneW;
  const bh = bloomScale < 1.0 ? Math.floor(sceneH * bloomScale) : sceneH;
  _bloomRT = new THREE.WebGLRenderTarget(sceneW, sceneH, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat });
  const halfW = Math.floor(bw / 2), halfH = Math.floor(bh / 2);
  const quartW = Math.floor(bw / 4), quartH = Math.floor(bh / 4);
  const eigthW = Math.floor(bw / 8), eigthH = Math.floor(bh / 8);
  _bloomRTs = {
    h0: new THREE.WebGLRenderTarget(halfW, halfH, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat }),
    v0: new THREE.WebGLRenderTarget(halfW, halfH, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat }),
    h1: new THREE.WebGLRenderTarget(quartW, quartH, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat }),
    v1: new THREE.WebGLRenderTarget(quartW, quartH, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat }),
    h2: new THREE.WebGLRenderTarget(eigthW, eigthH, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat }),
    v2: new THREE.WebGLRenderTarget(eigthW, eigthH, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat }),
  };
  // Separable blur shader (horizontal or vertical) — matches native Photon 9-tap Gaussian blur
  function makeBlurMat(dirX, dirY) {
    return new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uOffset: { value: new THREE.Vector2(dirX, dirY) } },
      vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: `
        varying vec2 vUv;uniform sampler2D tDiffuse;uniform vec2 uOffset;
        void main(){
          // 9-tap Gaussian blur (weights sum to 1.0 — normalized)
          vec4 sum = vec4(0.0);
          sum += texture2D(tDiffuse, vUv - uOffset * 4.0) * 0.016216;
          sum += texture2D(tDiffuse, vUv - uOffset * 3.0) * 0.054055;
          sum += texture2D(tDiffuse, vUv - uOffset * 2.0) * 0.121622;
          sum += texture2D(tDiffuse, vUv - uOffset * 1.0) * 0.194595;
          sum += texture2D(tDiffuse, vUv                 ) * 0.227027;
          sum += texture2D(tDiffuse, vUv + uOffset * 1.0) * 0.194595;
          sum += texture2D(tDiffuse, vUv + uOffset * 2.0) * 0.121622;
          sum += texture2D(tDiffuse, vUv + uOffset * 3.0) * 0.054055;
          sum += texture2D(tDiffuse, vUv + uOffset * 4.0) * 0.016216;
          gl_FragColor = sum;
        }`,
      depthWrite: false
    });
  }
  _blurMaterials = {
    h0: makeBlurMat(1, 0), v0: makeBlurMat(0, 1),
    h1: makeBlurMat(1, 0), v1: makeBlurMat(0, 1),
    h2: makeBlurMat(1, 0), v2: makeBlurMat(0, 1),
  };
  // Composite: matches native Photon unreal_composite.fsh
  // Combines 3 blurred bloom layers with BloomRadius/BloomIntensive and
  // applies Jodie-Reinhard tone mapping before adding to the background.
  _bloomComposite = new THREE.ShaderMaterial({
    uniforms: {
      tOriginal: { value: null },
      tBloom0: { value: null }, tBloom1: { value: null }, tBloom2: { value: null },
      // Native Photon defaults from unreal_composite.json
      uBloomRadius: { value: 1.0 },
      uBloomIntensive: { value: 1.7 }
    },
    vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D tOriginal;
      uniform sampler2D tBloom0, tBloom1, tBloom2;
      uniform float uBloomRadius;
      uniform float uBloomIntensive;

      float lerpBloomFactor(const in float factor) {
        float mirrorFactor = 1.2 - factor;
        return mix(factor, mirrorFactor, uBloomRadius);
      }

      vec3 jodieReinhardTonemap(vec3 c) {
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        vec3 tc = c / (c + 1.0);
        return mix(c / (l + 1.0), tc, tc);
      }

      void main(){
        vec4 background = texture2D(tOriginal, vUv);
        vec4 bloom = uBloomIntensive * (
          lerpBloomFactor(1.0) * texture2D(tBloom0, vUv) +
          lerpBloomFactor(0.8) * texture2D(tBloom1, vUv) +
          lerpBloomFactor(0.6) * texture2D(tBloom2, vUv)
        );
        gl_FragColor = vec4(background.rgb + jodieReinhardTonemap(bloom.rgb), 1.0);
      }`,
    depthWrite: false,
    depthTest: false
  });
  _bloomScene = new THREE.Scene();
  _bloomCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  _bloomScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), _bloomComposite));
  // Shared fullscreen quad for blur passes
  const _blurQuadGeo = new THREE.PlaneGeometry(2, 2);
  _blurScenes = {};
  for (const k of ['h0','v0','h1','v1','h2','v2']) {
    _blurScenes[k] = new THREE.Scene();
    _blurScenes[k].add(new THREE.Mesh(_blurQuadGeo, _blurMaterials[k]));
  }
}

// ====== 粒子渲染 ======
// Match native TileParticle: Quad (4 vertices) with instanced rendering
const emitterGeos = new Map();   // idx → THREE.BufferGeometry
const emitterMats = new Map();   // idx → THREE.ShaderMaterial
const emitterMeshes = new Map(); // idx → THREE.InstancedMesh
const particleLights = new Map(); // idx → THREE.PointLight[]

// Shared quad geometry: match native rawVertexes {(-1,-1,0), (-1,1,0), (1,1,0), (1,-1,0)}
// Native quad is 2x2 in XY plane centered at origin — we use the same scale
function createParticleGeo() {
  const geo = new THREE.BufferGeometry();
  // 2x2 quad in XY-plane centered at origin.
  // Native TileParticle rawVertexes are {(-1,-1,0), (-1,1,0), (1,1,0), (1,-1,0)};
  // vertex is first mul(size), then mul(spaceScale), so size=1 gives a 2x2 quad.
  geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array([
    -1.0, -1.0, 0.0,
    -1.0,  1.0, 0.0,
     1.0,  1.0, 0.0,
     1.0, -1.0, 0.0
  ]), 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array([
    0, 0,   0, 1,   1, 1,   1, 0
  ]), 2));
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));
  return geo;
}

// Model geometry cache: path -> THREE.BufferGeometry
const modelGeoCache = new Map();

function createModelGeo(modelPath) {
  // If a model path is provided, try to load it (async cache)
  if (modelPath) {
    const cached = modelGeoCache.get(modelPath);
    if (cached) return cached.clone();
    // Async load and cache for next frame
    loadModelGeoAsync(modelPath);
  }
  // Fallback: simple cube
  const geo = new THREE.BoxGeometry(1, 1, 1);
  if (!geo.attributes.uv) {
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array([
      0,0, 1,0, 1,1, 0,1,
      0,0, 1,0, 1,1, 0,1,
      0,0, 1,0, 1,1, 0,1,
      0,0, 1,0, 1,1, 0,1,
      0,0, 1,0, 1,1, 0,1,
      0,0, 1,0, 1,1, 0,1
    ]), 2));
  }
  return geo;
}

async function loadModelGeoAsync(modelPath) {
  if (modelGeoCache.has(modelPath)) return;
  const resolved = resolveResourceLocation(modelPath);
  if (!resolved) return;
  // Try OBJ first, then GLTF/GLB
  const ext = resolved.split('.').pop().toLowerCase();
  try {
    if (ext === 'obj') {
      const { OBJLoader } = await import('https://unpkg.com/three@0.158.0/examples/jsm/loaders/OBJLoader.js');
      const loader = new OBJLoader();
      const obj = await loader.loadAsync(resolved);
      let geo = null;
      obj.traverse(child => { if (child.isMesh && !geo) geo = child.geometry; });
      if (geo) {
        if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
        modelGeoCache.set(modelPath, geo);
      }
    } else if (ext === 'gltf' || ext === 'glb') {
      const { GLTFLoader } = await import('https://unpkg.com/three@0.158.0/examples/jsm/loaders/GLTFLoader.js');
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(resolved);
      let geo = null;
      gltf.scene.traverse(child => { if (child.isMesh && !geo) geo = child.geometry; });
      if (geo) {
        if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
        modelGeoCache.set(modelPath, geo);
      }
    }
  } catch (e) {
    warnOnce('loadModelGeoAsync:' + modelPath, '[loadModelGeoAsync] failed to load', modelPath, e);
  }
}

let mat; // retained for legacy createCircleShaderMaterial references

// Shared radial-gradient texture for circle particles (replaces procedural circle.fsh)
function createCircleTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size/2, size/2, 0, size/2, size/2, size/2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const _circleTextureCache = (function() {
  let tex = null;
  return function() { return tex || (tex = createCircleTexture()); };
})();

// Native Photon-style particle material using MeshBasicMaterial + onBeforeCompile.
// This avoids texture-uniform binding issues with raw ShaderMaterial in Three.js r158.
function createParticleMaterial(opts) {
  opts = opts || {};
  const isCircle = !!opts.isCircle;
  const discardThreshold = opts.discardThreshold !== undefined ? opts.discardThreshold : (isCircle ? 0.0 : 0.005);
  const renderMode = opts.renderMode !== undefined ? opts.renderMode : 0;
  const map = isCircle ? _circleTextureCache() : (opts.texture || null);

  const baseColor = new THREE.Color(0xffffff);
  const mat = new THREE.MeshBasicMaterial({
    map: map,
    color: baseColor,
    vertexColors: true,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    alphaTest: 0.0,
  });

  mat.userData.isParticleMaterial = true;
  mat._currentTexSrc = opts.texSrc || '';
  mat._isDefaultTex = isCircle || !opts.texture;
  mat._texLoadAttempted = true;

  mat.onBeforeCompile = function(shader) {
    shader.uniforms.uDiscardThreshold = { value: discardThreshold };
    shader.uniforms.uRenderMode = { value: renderMode };
    shader.uniforms.uBloomColor = { value: new THREE.Vector4(1, 1, 1, 1) };
    // Expose custom uniforms immediately so bloom pass can update them before first draw.
    mat.uniforms = shader.uniforms;

    // Common declarations
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
      #include <common>
      attribute float aAlpha;
      attribute vec3 aInstColor;
      attribute vec3 aRotXYZ;
      attribute vec4 aUvOffset;
      uniform float uRenderMode;
      varying float vAlpha;

      const float DEG2RAD = 3.141592653589793 / 180.0;

      vec3 applyParticleRot(vec3 p, vec3 rotRad) {
        float cx = cos(rotRad.x), sx = sin(rotRad.x);
        float cy = cos(rotRad.y), sy = sin(rotRad.y);
        float cz = cos(rotRad.z), sz = sin(rotRad.z);
        p = vec3(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);
        p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
        p = vec3(p.x * cz - p.y * sz, p.x * sz + p.y * cz, p.z);
        return p;
      }
    `);

    // Override vertex color source
    shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', `
      vColor = aInstColor;
      vAlpha = aAlpha;
    `);

    // Custom UV tiling/offset + native vertical flip
    // Note: we skip uvTransform because MeshBasicMaterial may not expose it in the vertex shader;
    // particle textures normally rely on wrap/clamp parameters rather than material UV transform.
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
      #ifdef USE_MAP
        vec2 rotatedUv = vec2(uv.y, 1.0 - uv.x);
        vMapUv = (rotatedUv + aUvOffset.xy) / aUvOffset.zw;
      #endif
    `);

    // begin_vertex: just declare transformed (we compute world pos in project_vertex)
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
      vec3 transformed = vec3(position);
    `);

    // project_vertex: native Photon render-mode alignment
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
      vec3 scale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      vec3 local = position * scale;
      vec3 rotatedLocal = applyParticleRot(local, aRotXYZ);
      vec3 worldPos;

      if (uRenderMode < 0.5) {
        // Billboard: align to camera plane (no viewMatrix transpose / quad multiplication)
        vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        worldPos = instanceMatrix[3].xyz + camU * rotatedLocal.x + camR * rotatedLocal.y;
      } else if (uRenderMode < 1.5) {
        // Horizontal: lies on XZ plane
        worldPos = instanceMatrix[3].xyz + vec3(rotatedLocal.x, 0.0, rotatedLocal.y);
      } else if (uRenderMode < 2.5) {
        // Vertical: lies on XY plane, faces +Z
        worldPos = instanceMatrix[3].xyz + rotatedLocal;
      } else if (uRenderMode < 3.5) {
        // VerticalBillboard: upright, faces camera horizontally
        vec3 camF = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        float yaw = atan(camF.x, camF.z);
        camF = vec3(sin(yaw), 0.0, cos(yaw));
        vec3 vbRight = normalize(cross(vec3(0.0, 1.0, 0.0), camF));
        vec3 vbUp = cross(camF, vbRight);
        worldPos = instanceMatrix[3].xyz + vbRight * rotatedLocal.x + vbUp * rotatedLocal.y;
      } else {
        // Model: full rotation/scale from instanceMatrix
        mat3 rotScale = mat3(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz);
        worldPos = instanceMatrix[3].xyz + rotScale * position;
      }

      vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);
      gl_Position = projectionMatrix * mvPosition;
    `);

    // Fragment: apply custom color/alpha, discard threshold, and bloom multiplier
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
      #include <common>
      varying float vAlpha;
      uniform float uDiscardThreshold;
      uniform vec4 uBloomColor;
    `);

    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
      diffuseColor.rgb *= vColor;
      diffuseColor.a *= vAlpha;
      if (diffuseColor.a < uDiscardThreshold) discard;
      diffuseColor *= uBloomColor;
    `);

    mat.userData.shader = shader;
  };

  return mat;
}

function createCircleShaderMaterial(radius) {
  mat = new THREE.ShaderMaterial({
    uniforms: {
      uRadius: { value: radius || 0.3 },
      uDiscardThreshold: { value: 0.01 },
      uRenderMode: { value: 0 },
      uBloomColor: { value: new THREE.Vector4(1.0, 1.0, 1.0, 1.0) }
    },
    vertexShader: `
      uniform float uRenderMode;
      attribute float aAlpha;
      attribute vec3 aInstColor;
      attribute vec3 aRotXYZ; // particle rotation in degrees (XYZ Euler)
      attribute vec4 aUvOffset; // (offsetX, offsetY, tileX, tileY)
      varying vec3 vColor;
      varying vec2 vUv;
      varying float vAlpha;

      // Quaternionf.rotateXYZ order: apply X then Y then Z
      vec3 applyParticleRot(vec3 p, vec3 rotRad) {
        float cx = cos(rotRad.x), sx = sin(rotRad.x);
        float cy = cos(rotRad.y), sy = sin(rotRad.y);
        float cz = cos(rotRad.z), sz = sin(rotRad.z);
        // rotateX
        p = vec3(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);
        // rotateY
        p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
        // rotateZ
        p = vec3(p.x * cz - p.y * sz, p.x * sz + p.y * cz, p.z);
        return p;
      }

      void main() {
        vColor = aInstColor;
        vAlpha = aAlpha;
        // UV animation: tile and offset (native: getRealUVs)
        vUv = vec2((uv.x + aUvOffset.x) / aUvOffset.z, (uv.y + aUvOffset.y) / aUvOffset.w);

        // Scale from instanceMatrix diagonal (native size value)
        vec3 s = vec3(
          length(vec3(instanceMatrix[0].xyz)),
          length(vec3(instanceMatrix[1].xyz)),
          length(vec3(instanceMatrix[2].xyz))
        );
        vec3 pos = instanceMatrix[3].xyz;

        // Match native render order: vertex.mul(size) → quaternion.transform(vertex)
        // 1) Apply size FIRST (native: vertex.mul(size.x, size.y, size.z))
        vec3 scaledLocal = position * s;
        // 2) Apply particle-local XYZ rotation AFTER size (native: quaternion.rotateXYZ + renderMode.quaternion)
        vec3 rotatedLocal = applyParticleRot(scaledLocal, aRotXYZ);

        vec3 worldPos;

        // 3) Apply render-mode alignment (matches native TileParticle Mode.quaternion)
        if (uRenderMode < 0.5) {
          // Billboard: camera.rotation() — align quad to camera plane
          // viewMatrix row 0/1 = camera.matrixWorld column 0/1 (right/up) due to inverse=transpose for rotation
          // Local X maps to camera-up, local Y to camera-right so cross(camU, camR) points toward the camera.
          vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          worldPos = pos + camU * rotatedLocal.x + camR * rotatedLocal.y;
        } else if (uRenderMode < 1.5) {
          // Horizontal: rotateX(+90) — (x,y,0) → (x, 0, y). Lies on XZ plane, normal points +Y.
          worldPos = pos + vec3(rotatedLocal.x, 0.0, rotatedLocal.y);
        } else if (uRenderMode < 2.5) {
          // Vertical: identity — quad on XY plane (facing +Z)
          worldPos = pos + rotatedLocal;
        } else if (uRenderMode < 3.5) {
          // VerticalBillboard: rotateY(-cameraYaw). Upright, faces camera horizontally.
          vec3 camF = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
          float yaw = atan(camF.x, camF.z);
          camF = vec3(sin(yaw), 0.0, cos(yaw));
          vec3 vbRight = normalize(cross(vec3(0.0, 1.0, 0.0), camF));
          vec3 vbUp    = cross(camF, vbRight);
          worldPos = pos + vbRight * rotatedLocal.x + vbUp * rotatedLocal.y;
        } else {
          // Model: full rotation from instanceMatrix (handled CPU-side)
          mat3 rotScale = mat3(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz);
          worldPos = pos + rotScale * position;
        }

        vec4 viewPosition = viewMatrix * vec4(worldPos, 1.0);
        gl_Position = projectionMatrix * viewPosition;
      }
    `,
    fragmentShader: `
      uniform float uRadius;
      uniform float uDiscardThreshold;
      uniform vec4 uBloomColor;
      varying vec3 vColor;
      varying vec2 vUv;
      varying float vAlpha;

      void main() {
        // Match native circle.fsh: soft circle with smoothstep falloff
        float dist = distance(vUv, vec2(0.5));
        float alpha = smoothstep(0.0, 1.0, 1.0 - dist / max(uRadius, 0.001)) * vAlpha;
        if (alpha < uDiscardThreshold) discard;
        gl_FragColor = vec4(vColor, alpha) * uBloomColor;
      }
    `,
    blending: THREE.NormalBlending,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    side: THREE.DoubleSide,
  });
  mat.userData.isCircleMaterial = true;
  mat.userData.circleShaderVersion = CIRCLE_SHADER_VERSION;
  return mat;
}

// Texture particle ShaderMaterial — uses default InstancedMesh vertex pipeline (reliable),
// handles texture/color/alpha in fragment shader. Rotation baked into instanceMatrix by CPU.
function createTextureShaderMaterial(texture, discardThreshold) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: texture || null },
      uHasTexture: { value: !!texture },
      uDiscardThreshold: { value: discardThreshold !== undefined ? discardThreshold : 0.005 },
      uDepthMap: { value: null },
      uCameraNear: { value: 0.1 },
      uCameraFar: { value: 1000.0 },
      uResolution: { value: new THREE.Vector2(1.0, 1.0) },
      uSoftFadeDistance: { value: 0.6 },
      uBloomColor: { value: new THREE.Vector4(1.0, 1.0, 1.0, 1.0) }
    },
    vertexShader: `
      attribute float aAlpha;
      attribute vec3 aInstColor;
      attribute vec4 aUvOffset; // (offsetX, offsetY, tileX, tileY)
      varying float vAlpha;
      varying vec2 vUv;
      varying vec3 vColor;
      varying vec4 vViewPos;

      void main() {
        vAlpha = aAlpha;
        vColor = aInstColor;
        // UV animation: tile and offset (native: getRealUVs)
        // Rotate UV 90° counter-clockwise to match native vertical texture orientation
        vec2 rotatedUv = vec2(uv.y, 1.0 - uv.x);
        vUv = vec2((rotatedUv.x + aUvOffset.x) / aUvOffset.z, (rotatedUv.y + aUvOffset.y) / aUvOffset.w);
        // Use default InstancedMesh pipeline (same as MeshBasicMaterial)
        vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vViewPos = viewMatrix * worldPos;
        gl_Position = projectionMatrix * vViewPos;
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform sampler2D uDepthMap;
      uniform bool uHasTexture;
      uniform float uDiscardThreshold;
      uniform float uCameraNear;
      uniform float uCameraFar;
      uniform vec2 uResolution;
      uniform float uSoftFadeDistance;
      uniform vec4 uBloomColor;
      varying vec2 vUv;
      varying float vAlpha;
      varying vec3 vColor;
      varying vec4 vViewPos;

      float linearizeDepth(float depth) {
        float z = depth * 2.0 - 1.0;
        return (2.0 * uCameraNear * uCameraFar) / (uCameraFar + uCameraNear - z * (uCameraFar - uCameraNear));
      }

      void main() {
        // Native Photon particle.fsh logic:
        //   color = texture * vertexColor * ColorModulator
        //   discard if alpha < DiscardThreshold
        //   main target = color
        //   bloom target = color * BloomColor
        // We render in two passes; uBloomColor is (1,1,1,1) for the main pass and
        // the emitter's BloomColor for the bloom pass.
        vec4 texColor;
        if (uHasTexture) {
          texColor = texture2D(uMap, vUv);
        } else {
          texColor = vec4(1.0, 1.0, 1.0, 1.0);
        }
        texColor.rgb *= vColor;
        texColor.a *= vAlpha;

        if (texColor.a < uDiscardThreshold) discard;

        // Soft particle depth fade: fade out when a particle is close to or behind opaque geometry
        if (uSoftFadeDistance > 0.0) {
          vec2 screenUv = gl_FragCoord.xy / uResolution;
          float sceneDepth = texture2D(uDepthMap, screenUv).r;
          float sceneLinear = linearizeDepth(sceneDepth);
          float fragLinear = -vViewPos.z;
          float depthDiff = sceneLinear - fragLinear;
          float fade = smoothstep(0.0, uSoftFadeDistance, depthDiff);
          texColor.a *= fade;
        }

        gl_FragColor = texColor * uBloomColor;
      }
    `,
    blending: THREE.NormalBlending,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    side: THREE.DoubleSide,
  });
  mat.userData.isTextureParticleMaterial = true;
  return mat;
}

// Trail ShaderMaterial — shared by renderParticleTrails and renderTrailMesh.
// Uses vertex color attribute for per-vertex trail color/alpha and optional texture.
function createTrailShaderMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTexture: { value: null },
      uHasTexture: { value: 0 },
    },
    vertexShader: `
      attribute vec4 color;
      varying vec2 vUv;
      varying vec4 vColor;
      void main() {
        vUv = uv;
        vColor = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uTexture;
      uniform float uHasTexture;
      varying vec2 vUv;
      varying vec4 vColor;
      void main() {
        vec4 texColor = vec4(1.0);
        if (uHasTexture > 0.5) {
          texColor = texture2D(uTexture, vUv);
          if (texColor.a < 0.01) discard;
        }
        gl_FragColor = texColor * vColor;
      }
    `,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
  });
}

// Circle shader version — increment to force recreation on all circle emitters
var CIRCLE_SHADER_VERSION = 12;

// ========== CustomShaderMaterial System ==========
// Matches native CustomShaderMaterial: loads .json config → .vsh/.fsh sources → compiles ShaderMaterial
// Native shader pipeline: circle.json → particle.vsh (vertex) + circle.fsh (fragment)

var _shaderConfigCache = {};   // { "photon:circle": {...config...} }
var _shaderSourceCache = {};    // { "photon:circle.fsh": "glsl source..." }

// Resolve shader resource path (namespace:path → local file path)
// Native shader paths like "photon:circle" resolve to assets/photon/shaders/core/circle
// Native texture paths like "photon:textures/particle/x" resolve to assets/photon/textures/particle/x
function _resolveShaderPath(resourcePath) {
  if (!resourcePath) return '';
  if (resourcePath.startsWith('photon:')) {
    const local = resourcePath.replace('photon:', '');
    // Shader resources (short names like "circle", "particle") live under shaders/core/
    // Full paths like "textures/..." are kept as-is
    if (!local.includes('/') || local === 'particle' || local === 'circle') {
      return 'assets/photon/shaders/core/' + local;
    }
    return 'assets/photon/' + local;
  } else if (resourcePath.startsWith('ldlib:')) {
    const local = resourcePath.replace('ldlib:', '');
    if (!local.includes('/')) {
      return 'assets/ldlib/shaders/core/' + local;
    }
    return 'assets/ldlib/' + local;
  }
  return resourcePath;
}

// Load native shader config JSON (e.g., circle.json)
async function loadNativeShaderConfig(shaderPath) {
  if (_shaderConfigCache[shaderPath]) return _shaderConfigCache[shaderPath];
  try {
    const configPath = _resolveShaderPath(shaderPath) + '.json';
    const resp = await fetch(configPath);
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const config = await resp.json();
    _shaderConfigCache[shaderPath] = config;
    return config;
  } catch (e) {
    warnOnce('customShaderConfig:' + shaderPath, '[CustomShader] Failed to load config:', shaderPath, e);
    // Fallback to built-in circle config
    const fallback = {
      vertex: 'photon:particle', fragment: 'photon:circle',
      uniforms: [{ name: 'Radius', type: 'float', count: 1, values: [0.3] },
                { name: 'DiscardThreshold', type: 'float', count: 1, values: [0.01] },
                { name: 'ColorModulator', type: 'float', count: 4, values: [1,1,1,1] },
                { name: 'BloomColor', type: 'float', count: 4, values: [1,1,1,1] }],
      samplers: []
    };
    _shaderConfigCache[shaderPath] = fallback;
    return fallback;
  }
}

// Load native shader GLSL source (.vsh or .fsh)
// Native config uses short names like "photon:circle" which maps to circle.fsh / particle.vsh
async function loadNativeShaderSource(shaderPath) {
  if (_shaderSourceCache[shaderPath]) return _shaderSourceCache[shaderPath];
  try {
    let srcPath = _resolveShaderPath(shaderPath);
    // If path has no extension, try .fsh first (fragment) then .vsh (vertex)
    const knownExts = ['fsh', 'frag', 'vsh', 'vert', 'glsl'];
    const pathExt = srcPath.split('.').pop();
    if (!knownExts.includes(pathExt) && !srcPath.includes('?')) {
      // Try .fsh first (most custom shaders only override fragment)
      for (const ext of ['fsh', 'vsh']) {
        const tryPath = srcPath + '.' + ext;
        let resp;
        try { resp = await fetch(tryPath); } catch(e2) { continue; }
        if (resp.ok) {
          srcPath = tryPath;
          break;
        }
      }
    }
    const ext = srcPath.split('.').pop();
    const resp = await fetch(srcPath);
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    let src = await resp.text();
    // Post-process for WebGL compatibility
    src = postProcessGLSL(src, ext === 'fsh' || ext === 'frag');
    _shaderSourceCache[shaderPath] = src;
    return src;
  } catch (e) {
    warnOnce('customShaderSource:' + shaderPath, '[CustomShader] Failed to load source:', shaderPath, e);
    return null;
  }
}

// Post-process native Minecraft GLSL for WebGL2 compatibility
function postProcessGLSL(src, isFragment) {
  // Remove #moj_import directives (Minecraft-specific)
  src = src.replace(/#moj_import\s+<[^>]+>\s*\n?/g, '');
  // Replace #version 150 with WebGL2 version
  src = src.replace(/#version\s+150\s*\n?/, '#version 300 es\n');
  if (isFragment) {
    // Replace MRT output (fragData[0]/fragData[1]) with single gl_FragColor
    src = src.replace(/out vec4 fragData\[2\];\s*\n?/g, '');
    // Replace fragData[0] assignments with gl_FragColor
    src = src.replace(/fragData\[0\]\s*=\s*/g, 'gl_FragColor = ');
    // Remove fragData[1] (bloom target) — handled by our separate bloom pass
    src = src.replace(/fragData\[1\][^;]*;\s*\n?/g, '');
    // Remove fog functions if referenced but not defined (we handle fog differently)
    src = src.replace(/color\s*=\s*linear_fog\([^)]+\);\s*\n?/g, '// fog removed\n');
  }
  // Replace sampler2D declarations that use Sampler0/Sampler2 naming
  // Our bridge shader uses uTexture instead
  src = src.replace(/uniform sampler2D Sampler0;/g, 'uniform sampler2D uTexture;');
  return src;
}

// Bridge vertex shader: connects our InstancedMesh pipeline to native fragment shader interface
// Native fragment shaders expect: texCoord0 (vec2), vertexColor (vec4), vertexDistance (float)
// We provide these via custom vertex shader using our instanced attributes
function createBridgeVertexShader(renderModeSupport) {
  return `
#version 300 es
precision highp float;

uniform float uRenderMode;
attribute float aAlpha;
attribute vec3 aInstColor;
attribute vec3 aRotXYZ;
attribute vec4 aUvOffset; // (offsetX, offsetY, tileX, tileY)

varying vec2 texCoord0;
varying vec4 vertexColor;
varying float vertexDistance;

// Quaternionf.rotateXYZ order: apply X then Y then Z
vec3 applyParticleRot(vec3 p, vec3 rotRad) {
  float cx = cos(rotRad.x), sx = sin(rotRad.x);
  float cy = cos(rotRad.y), sy = sin(rotRad.y);
  float cz = cos(rotRad.z), sz = sin(rotRad.z);
  p = vec3(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);
  p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
  p = vec3(p.x * cz - p.y * sz, p.x * sz + p.y * cz, p.z);
  return p;
}

void main() {
  vertexColor = vec4(aInstColor, 1.0);
  vertexColor.a *= aAlpha;
  // UV animation: tile and offset (native: getRealUVs)
  texCoord0 = vec2((uv.x + aUvOffset.x) / aUvOffset.z, (uv.y + aUvOffset.y) / aUvOffset.w);

  vec3 s = vec3(
    length(vec3(instanceMatrix[0].xyz)),
    length(vec3(instanceMatrix[1].xyz)),
    length(vec3(instanceMatrix[2].xyz))
  );
  vec3 pos = instanceMatrix[3].xyz;

  vec3 scaledLocal = position * s;
  vec3 rotatedLocal = applyParticleRot(scaledLocal, aRotXYZ);

  vec3 worldPos;
  if (uRenderMode < 0.5) {
    vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    worldPos = pos + camU * rotatedLocal.x + camR * rotatedLocal.y;
  } else if (uRenderMode < 1.5) {
    worldPos = pos + vec3(rotatedLocal.x, 0.0, rotatedLocal.y);
  } else if (uRenderMode < 2.5) {
    worldPos = pos + rotatedLocal;
  } else if (uRenderMode < 3.5) {
    vec3 camF = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
    float yaw = atan(camF.x, camF.z);
    camF = vec3(sin(yaw), 0.0, cos(yaw));
    vec3 vbRight = normalize(cross(vec3(0.0, 1.0, 0.0), camF));
    vec3 vbUp = cross(camF, vbRight);
    worldPos = pos + vbRight * rotatedLocal.x + vbUp * rotatedLocal.y;
  } else {
    mat3 rotScale = mat3(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz);
    worldPos = pos + rotScale * position;
  }

  vec4 viewPosition = viewMatrix * vec4(worldPos, 1.0);
  gl_Position = projectionMatrix * viewPosition;
  vertexDistance = -viewPosition.z;
}
`;
}

// Build default uniforms object from shader config declaration
function buildDefaultUniformsFromConfig(config) {
  const uniforms = {
    uTexture: { value: createRoundSprite() },
    uAlphaTest: { value: 0.0 },
    uvTile: { value: new THREE.Vector2(1, 1) },
    uRenderMode: { value: 0 },
    uTexAspect: { value: 1.0 }
  };
  if (!config || !config.uniforms) return uniforms;
  for (const u of config.uniforms) {
    if (u.name === 'ModelViewMat' || u.name === 'ProjMat' || u.name === 'FogShape') continue;
    const vals = u.values || [];
    switch (u.type) {
      case 'matrix4x4':
        uniforms[u.name] = { value: new THREE.Matrix4().fromArray(vals) };
        break;
      case 'int':
        uniforms[u.name] = { value: vals[0] || 0 };
        break;
      case 'float':
        if (u.count === 1) uniforms[u.name] = { value: vals[0] || 0 };
        else if (u.count === 2) uniforms[u.name] = { value: new THREE.Vector2(vals[0]||0, vals[1]||0) };
        else if (u.count === 3) uniforms[u.name] = { value: new THREE.Vector3(vals[0]||0, vals[1]||0, vals[2]||0) };
        else if (u.count === 4) uniforms[u.name] = { value: new THREE.Vector4(vals[0]||0, vals[1]||0, vals[2]||0, vals[3]||0) };
        break;
    }
  }
  return uniforms;
}

// Compile a full custom shader material from native shader config
async function compileCustomMaterial(matCfg) {
  const shaderPath = matCfg.shader || 'photon:circle';
  const config = await loadNativeShaderConfig(shaderPath);

  // Load fragment shader (the key part — defines visual appearance)
  const fragSrc = await loadNativeShaderSource(config.fragment);

  // Use bridge vertex shader (handles InstancedMesh → native fragment interface)
  const vertSrc = createBridgeVertexShader(true);

  // Build uniforms from config defaults
  const uniforms = buildDefaultUniformsFromConfig(config);

  // Apply NBT uniform overrides from material's uniformTag
  if (matCfg.uniformTag && matCfg.uniformTag.uniforms) {
    applyNBTUniforms(uniforms, matCfg.uniformTag.uniforms);
  }

  const mat = new THREE.ShaderMaterial({
    uniforms: uniforms,
    vertexShader: vertSrc,
    fragmentShader: fragSrc || `
#version 300 es
precision highp float;
varying vec4 vertexColor;
varying vec2 texCoord0;
uniform sampler2D uTexture;
void main() { gl_FragColor = texture(uTexture, texCoord0) * vertexColor; }
`,
    blending: THREE.NormalBlending,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    side: THREE.DoubleSide,
  });

  mat.userData.isCustomShaderMaterial = true;
  mat.userData.customShaderPath = shaderPath;
  mat.userData.customShaderConfig = config;
  mat._currentTexSrc = '';
  mat._isDefaultTex = true;
  return mat;
}

// Apply NBT uniform data (from uniformTag.uniforms) to Three.js uniforms object.
// Optional nameMap remaps NBT uniform names to Three.js uniform names.
function applyNBTUniforms(threeUniforms, nbtUniforms, nameMap) {
  if (!threeUniforms || !nbtUniforms) return;
  nameMap = nameMap || {};
  for (const [name, listTag] of Object.entries(nbtUniforms)) {
    const targetName = nameMap[name] || name;
    if (!threeUniforms[targetName]) continue;
    const arr = Array.isArray(listTag) ? listTag : ((listTag && listTag.list) ? listTag.list : []);
    const vals = arr.map(v => (v && v.value !== undefined) ? v.value : (typeof v === 'number' ? v : 0));
    const u = threeUniforms[targetName];
    if (!u || !u.value) continue;
    if (u.value.isVector4 && vals.length >= 4) {
      u.value.set(vals[0], vals[1], vals[2], vals[3]);
    } else if (u.value.isVector3 && vals.length >= 3) {
      u.value.set(vals[0], vals[1], vals[2]);
    } else if (u.value.isVector2 && vals.length >= 2) {
      u.value.set(vals[0], vals[1]);
    } else if (typeof u.value === 'number' && vals.length >= 1) {
      u.value = vals[0];
      threeUniforms[targetName] = { value: vals[0] }; // replace ref
    } else if (u.value instanceof THREE.Matrix4 && vals.length >= 16) {
      u.value.fromArray(vals);
    }
  }
}

// Force recreate all particle objects on next render cycle (shader updated)
var _forceRecreateAll = true;

// --- CPU-side particle orientation matrices ---
// Replicates the vertex shader billboard/horizontal/vertical math exactly,
// but computes orientation on CPU so MeshBasicMaterial can use native map texture sampling.
// Mode: 0=Billboard, 1=Horizontal, 2=Vertical, 3=VerticalBillboard, 4=Stretch/Model
function _setParticleMatrix(dummy, cam, mode, sx, sy, sz, rx, ry, rz) {
  // Guard against missing camera matrix state (can happen during init or after context loss).
  if (!cam || !cam.matrixWorldInverse) {
    dummy.matrix.set(sx,0,0,dummy.position.x, 0,sy,0,dummy.position.y, 0,0,sz,dummy.position.z, 0,0,0,1);
    return;
  }
  switch (mode) {
    case 0: { // Billboard — face camera (match shader: camU*local.x + camR*local.y)
      const e = cam.matrixWorldInverse.elements;
      // viewMatrix col0=camera right, col1=camera up (world space)
      const camRX = e[0], camRY = e[4], camRZ = e[8];
      const camUX = e[1], camUY = e[5], camUZ = e[9];

      // Apply particle-local rotation (rx,ry,rz) to the billboard basis
      // Native: vertex.mul(size) → quaternion.rotateXYZ(vertex) → renderMode.quaternion.transform(vertex)
      // Build local rotation matrix from Euler XYZ (inputs are in radians)
      const cx = Math.cos(rx), sx_ = Math.sin(rx);
      const cy = Math.cos(ry), sy_ = Math.sin(ry);
      const cz = Math.cos(rz), sz_ = Math.sin(rz);
      // rotateX
      let r00 = 1, r01 = 0,    r02 = 0;
      let r10 = 0, r11 = cx,   r12 = -sx_;
      let r20 = 0, r21 = sx_,  r22 = cx;
      // rotateY
      let t00 = r00*cy + r02*sy_, t01 = r01, t02 = -r00*sy_ + r02*cy;
      let t10 = r10*cy + r12*sy_, t11 = r11, t12 = -r10*sy_ + r12*cy;
      let t20 = r20*cy + r22*sy_, t21 = r21, t22 = -r20*sy_ + r22*cy;
      // rotateZ
      let f00 = t00*cz - t01*sz_, f01 = t00*sz_ + t01*cz, f02 = t02;
      let f10 = t10*cz - t11*sz_, f11 = t10*sz_ + t11*cz, f12 = t12;
      let f20 = t20*cz - t21*sz_, f21 = t20*sz_ + t21*cz, f22 = t22;

      // Billboard basis: local X→camU, local Y→camR (matches legacy _setParticleMatrix)
      // Apply particle-local rotation to these basis vectors.
      // col2 must point TOWARD the camera so the quad's front face is visible.
      // camF = cross(camR, camU) is the camera-back vector (viewMatrix col2), so use -camF.
      const camFX = -(camRY*camUZ - camRZ*camUY);
      const camFY = -(camRZ*camUX - camRX*camUZ);
      const camFZ = -(camRX*camUY - camRY*camUX);
      // rotatedLocalX = f00*lx + f01*ly, rotatedLocalY = f10*lx + f11*ly
      // world = camU*rotatedLocalX + camR*rotatedLocalY
      dummy.matrix.set(
        (camUX*f00 + camRX*f10)*sx, (camUX*f01 + camRX*f11)*sy, camFX*sz, dummy.position.x,
        (camUY*f00 + camRY*f10)*sx, (camUY*f01 + camRY*f11)*sy, camFY*sz, dummy.position.y,
        (camUZ*f00 + camRZ*f10)*sx, (camUZ*f01 + camRZ*f11)*sy, camFZ*sz, dummy.position.z,
        0, 0, 0, 1
      );
      return; // matrix set directly, no updateMatrix needed
    }
    case 1: { // Horizontal — XZ plane (local Y → world Z)
      dummy.rotation.set(Math.PI / 2, 0, 0);
      dummy.scale.set(sx, sy, sz);
      break;
    }
    case 2: { // Vertical — direct identity mapping
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(sx, sy, sz);
      break;
    }
    case 3: { // VerticalBillboard — yaw-only alignment (match shader atan+cross)
      const e = cam.matrixWorldInverse.elements;
      const yaw = Math.atan2(e[2], e[10]);
      const cy = Math.cos(yaw), sy_ = Math.sin(yaw);
      dummy.matrix.set(
        cy*sx,   0,    sy_*sz, dummy.position.x,
        0,       sy,   0,     dummy.position.y,
        -sy_*sx, 0,    cy*sz, dummy.position.z,
        0,       0,    0,     1
      );
      return;
    }
    default: { // Stretch(4) / Model — full 3D Euler rotation
      dummy.rotation.set(rx, ry, rz);
      dummy.scale.set(sx, sy, sz);
      break;
    }
  }
  dummy.updateMatrix();
}

function getOrCreateEmitterParticleObjects(idx) {
  // Force recreate all materials once after shader update
  if (_forceRecreateAll) {
    _forceRecreateAll = false;
    for (let i = emitterMats.size - 1; i >= 0; i--) {
      if (emitterMats.has(i)) removeEmitterParticleObjects(i);
    }
  }

  const em = app.emitters[idx];
  const matCfg = (em && em.config && em.config.material && em.config.material.material) ? em.config.material.material : null;
  const isCustomShader = (matCfg && matCfg._type === 'CustomShaderMaterial');
  // Determine if this emitter should use texture or circle material
  const texData = matCfg ? (matCfg._texData || '') : '';
  const texPath = matCfg ? (matCfg.texture || '') : '';
  const isTextureMaterial = !!(matCfg && matCfg._type === 'TextureMaterial');
  const hasInlineTex = texPath && (texPath.startsWith('photon:') || texPath.startsWith('ldlib:')) &&
                         typeof INLINE_TEXTURES !== 'undefined' && !!INLINE_TEXTURES[texPath];
  // TextureMaterial should always take the texture path (not fall back to circle)
  const wantsTexture = isTextureMaterial ? !!texPath : (!!texData || hasInlineTex);
  const missingTexture = isTextureMaterial && !!texPath && !texData && !hasInlineTex;
  const currentMat = emitterMats.get(idx);
  const ud = currentMat && currentMat.userData;
  const isCustomShaderMat = !!(ud && ud.isCustomShaderMaterial);
  const isParticleMat = !!(ud && ud.isParticleMaterial);
  const isCustomShaderPlaceholder = !!(ud && ud.isCustomShaderPlaceholder);
  const needsRecreate = !currentMat || (
    (isCustomShader && !isCustomShaderMat && !isCustomShaderPlaceholder) ||
    (!isCustomShader && isCustomShaderMat) ||
    (!isCustomShader && !isParticleMat && !isCustomShaderPlaceholder)
  );
  if (needsRecreate) removeEmitterParticleObjects(idx);

  if (!emitterGeos.has(idx)) {
    const renderMode = (em && em.config && em.config.renderer && em.config.renderer.renderMode) || 'Billboard';
    const modelPath = (em && em.config && em.config.renderer && em.config.renderer.model) || '';
    const geo = renderMode === 'Model' ? createModelGeo(modelPath) : createParticleGeo();
    emitterGeos.set(idx, geo);

    let mat;
    if (isCustomShader) {
      // CustomShaderMaterial always maps to the built-in photon:circle shader.
      // Use MeshBasicMaterial + onBeforeCompile (stable color/texture binding in Three.js r158).
      const discardThreshold = matCfg.discardThreshold !== undefined ? matCfg.discardThreshold : 0.01;
      mat = createParticleMaterial({ isCircle: true, discardThreshold });
      mat.userData.isCustomShaderMaterial = true;
      // NBT uniform overrides are applied each frame in renderParticles after
      // onBeforeCompile has created mat.uniforms; applying here fails because
      // MeshBasicMaterial.uniforms does not exist until compilation.
    } else {
      // Determine if this emitter uses a texture (texture particle) or circle shader
      // Use wantsTexture from outer scope (checks INLINE_TEXTURES availability)
      if (wantsTexture) {
        // Texture particle: load texture, create custom ShaderMaterial
        let mapTexture;
        let texSrc = '';
        if (texData) {
          mapTexture = new THREE.TextureLoader().load(texData);
          setParticleTextureFilter(mapTexture);
          texSrc = texData;
        } else if (texPath && (texPath.startsWith('photon:') || texPath.startsWith('ldlib:'))) {
          if (typeof INLINE_TEXTURES !== 'undefined' && INLINE_TEXTURES[texPath]) {
            const data = INLINE_TEXTURES[texPath];
            mapTexture = new THREE.TextureLoader().load(data);
            setParticleTextureFilter(mapTexture);
            texSrc = data;
            matCfg._texData = data;
          }
        }
        // Fallback: force linear filter for known soft/cloud textures
        if (mapTexture && /dall|smoke|cloud|fog/i.test(texPath || '')) {
          mapTexture.minFilter = THREE.LinearFilter;
          mapTexture.magFilter = THREE.LinearFilter;
          mapTexture.needsUpdate = true;
        }
        mat = createParticleMaterial({
          texture: mapTexture || null,
          texSrc: texSrc,
          discardThreshold: matCfg.discardThreshold,
          isCircle: false
        });
        if (missingTexture) {
          mat._missingTexture = true;
        }
      } else {
        // Circle particle (no texture configured)
        mat = createParticleMaterial({ isCircle: true, discardThreshold: matCfg.discardThreshold });
      }
    }
    emitterMats.set(idx, mat);

    const mesh = new THREE.InstancedMesh(geo, mat, app.maxParticlesComputed);
    mesh.name = 'particles_' + idx;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const idMat = new THREE.Matrix4();
    for (let i = 0; i < app.maxParticlesComputed; i++) {
      mesh.setMatrixAt(i, idMat);
    }
    mesh.instanceMatrix.needsUpdate = true;

    // Per-instance alpha attribute
    const alphaArray = new Float32Array(app.maxParticlesComputed);
    alphaArray.fill(1.0);
    const alphaAttr = new THREE.InstancedBufferAttribute(alphaArray, 1);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);
    alphaAttr.isInstancedBufferAttribute = true;
    geo.setAttribute('aAlpha', alphaAttr);

    // Per-instance color attribute (replaces instanceColor for stability)
    const colorArray = new Float32Array(app.maxParticlesComputed * 3);
    colorArray.fill(1.0); // default white
    const colorAttr = new THREE.InstancedBufferAttribute(colorArray, 3);
    colorAttr.setUsage(THREE.DynamicDrawUsage);
    colorAttr.isInstancedBufferAttribute = true;
    geo.setAttribute('aInstColor', colorAttr);

    // Neutralize Three.js built-in instanceColor (set to white once)
    const white = new THREE.Color(1, 1, 1);
    for (let i = 0; i < app.maxParticlesComputed; i++) {
      mesh.setColorAt(i, white);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    // Per-instance rotation attribute (3-axis Euler)
    const rotAngleArray = new Float32Array(app.maxParticlesComputed * 3);
    const rotAngleAttr = new THREE.InstancedBufferAttribute(rotAngleArray, 3);
    rotAngleAttr.setUsage(THREE.DynamicDrawUsage);
    rotAngleAttr.isInstancedBufferAttribute = true;
    geo.setAttribute('aRotXYZ', rotAngleAttr);

    // Per-instance UV offset attribute (4 floats: offsetX, offsetY, tileX, tileY)
    const uvOffsetArray = new Float32Array(app.maxParticlesComputed * 4);
    uvOffsetArray.fill(0); uvOffsetArray[2] = 1; uvOffsetArray[3] = 1; // default tile=1,1
    const uvOffsetAttr = new THREE.InstancedBufferAttribute(uvOffsetArray, 4);
    uvOffsetAttr.setUsage(THREE.DynamicDrawUsage);
    uvOffsetAttr.isInstancedBufferAttribute = true;
    geo.setAttribute('aUvOffset', uvOffsetAttr);

    scene.add(mesh);
    if (missingTexture) {
      mesh.visible = false;
    }
    emitterMeshes.set(idx, mesh);
  }
  return { geo: emitterGeos.get(idx), mat: emitterMats.get(idx) };
}

function removeEmitterParticleObjects(idx) {
  if (emitterMeshes.has(idx)) { scene.remove(emitterMeshes.get(idx)); emitterMeshes.delete(idx); }
  if (emitterMats.has(idx)) { emitterMats.get(idx).dispose(); emitterMats.delete(idx); }
  if (emitterGeos.has(idx)) { emitterGeos.get(idx).dispose(); emitterGeos.delete(idx); }
}

function createRoundSprite() {
  // Soft glow circle — matches native TextureMaterial default (textures/particle/glow.png)
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  const cx = 32, cy = 32, r = 30;
  const imageData = ctx.createImageData(64, 64);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const dx = x - cx, dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy) / r;
      const idx = (y * 64 + x) * 4;
      if (dist <= 1.0) {
        // Soft radial gradient: solid center fading to transparent at edge
        const alpha = Math.floor(255 * Math.pow(1.0 - dist, 1.5));
        imageData.data[idx] = 255;
        imageData.data[idx + 1] = 255;
        imageData.data[idx + 2] = 255;
        imageData.data[idx + 3] = alpha;
      }
    }
  }
  ctx.putImageData(imageData, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  setParticleTextureFilter(tex);
  return tex;
}

async function updateParticleTexture() {
  const sel = getSelectedEmitter();
  if (!sel || !sel.config || !sel.config.material || !sel.config.material.material) return;
  const idx = app.selectedIdx;
  const matCfg = sel.config.material.material;
  const texPath = matCfg.texture || '';
  let texData = matCfg._texData || '';

  if (!texData && (texPath.startsWith('photon:') || texPath.startsWith('ldlib:'))) {
    texData = await loadBuiltinTexture(texPath);
    if (texData) matCfg._texData = texData;
  }

  // Force material recreation — getOrCreateEmitterParticleObjects will pick up _texData
  // and create the material with the correct texture from the start (USE_MAP will be defined)
  removeEmitterParticleObjects(idx);
}

function applyParticleMaterialSettings(sel, idx) {
  if (!sel || !sel.config || !sel.config.material) return;
  const targetIdx = (idx !== undefined && idx !== null) ? idx : app.selectedIdx;
  const mat = emitterMats.get(targetIdx);
  if (!mat) return;
  const matCfg = sel.config.material;
  const bm = matCfg.blendMode || {};
  // Match native BlendMode.apply() logic
  let newBlending, newTransparent, newBlendSrc, newBlendDst, newBlendEquation, newBlendSrcAlpha, newBlendDstAlpha;
  if (bm.enableBlend === false) {
    newBlending = THREE.NoBlending;
    newTransparent = false;
  } else {
    newTransparent = true;
    newBlending = THREE.CustomBlending;
    // Map native blend factors to THREE.js. Native Photon 1.20.1 uses
    // SRC_ALPHA / ONE_MINUS_SRC_ALPHA / ONE / ZERO / SRC_COLOR / DST_COLOR etc.
    const factorMap = {
      'ZERO': THREE.ZeroFactor, 'Zero': THREE.ZeroFactor,
      'ONE': THREE.OneFactor, 'One': THREE.OneFactor,
      'SRC_COLOR': THREE.SrcColorFactor, 'SourceColor': THREE.SrcColorFactor,
      'ONE_MINUS_SRC_COLOR': THREE.OneMinusSrcColorFactor, 'OneMinusSourceColor': THREE.OneMinusSrcColorFactor,
      'SRC_ALPHA': THREE.SrcAlphaFactor, 'SourceAlpha': THREE.SrcAlphaFactor,
      'ONE_MINUS_SRC_ALPHA': THREE.OneMinusSrcAlphaFactor, 'OneMinusSourceAlpha': THREE.OneMinusSrcAlphaFactor,
      'DST_COLOR': THREE.DstColorFactor, 'DestinationColor': THREE.DstColorFactor,
      'ONE_MINUS_DST_COLOR': THREE.OneMinusDstColorFactor, 'OneMinusDestinationColor': THREE.OneMinusDstColorFactor,
      'DST_ALPHA': THREE.DstAlphaFactor, 'DestinationAlpha': THREE.DstAlphaFactor,
      'ONE_MINUS_DST_ALPHA': THREE.OneMinusDstAlphaFactor, 'OneMinusDestinationAlpha': THREE.OneMinusDstAlphaFactor
    };
    // MaterialSetting.fromNBT() outputs web-internal aliases (src/dst/srcAlpha/dstAlpha/op/blendFunc),
    // NOT native names (srcColorFactor/...). Match those aliases here, same as trail path does.
    newBlendSrc = factorMap[bm.src] || THREE.SrcAlphaFactor;
    newBlendDst = factorMap[bm.dst] || THREE.OneMinusSrcAlphaFactor;
    const eqMap = {
      'ADD': THREE.AddEquation, 'Add': THREE.AddEquation,
      'SUBTRACT': THREE.SubtractEquation, 'Subtract': THREE.SubtractEquation,
      'REVERSE_SUBTRACT': THREE.ReverseSubtractEquation, 'ReverseSubtract': THREE.ReverseSubtractEquation,
      'MIN': THREE.MinEquation, 'Min': THREE.MinEquation,
      'MAX': THREE.MaxEquation, 'Max': THREE.MaxEquation
    };
    newBlendEquation = eqMap[bm.op] || eqMap[bm.blendFunc] || THREE.AddEquation;
    newBlendSrcAlpha = factorMap[bm.srcAlpha] || null;
    newBlendDstAlpha = factorMap[bm.dstAlpha] || null;
  }
  const newDepthWrite = matCfg.depthMask === true;
  const newDepthTest = matCfg.depthTest !== false;
  const newSide = matCfg.cull !== false ? THREE.FrontSide : THREE.DoubleSide;
  // Only mark needsUpdate when something actually changed
  const blendChanged = mat.blending !== newBlending || mat.transparent !== newTransparent ||
      mat.depthWrite !== newDepthWrite || mat.depthTest !== newDepthTest || mat.side !== newSide;
  const customBlendChanged = newBlending === THREE.CustomBlending && (
      mat.blendSrc !== newBlendSrc || mat.blendDst !== newBlendDst || mat.blendEquation !== newBlendEquation ||
      mat.blendSrcAlpha !== newBlendSrcAlpha || mat.blendDstAlpha !== newBlendDstAlpha);
  if (blendChanged || customBlendChanged) {
    mat.blending = newBlending;
    mat.transparent = newTransparent;
    mat.depthWrite = newDepthWrite;
    mat.depthTest = newDepthTest;
    mat.side = newSide;
    if (newBlending === THREE.CustomBlending) {
      mat.blendSrc = newBlendSrc;
      mat.blendDst = newBlendDst;
      mat.blendEquation = newBlendEquation;
      mat.blendSrcAlpha = newBlendSrcAlpha;
      mat.blendDstAlpha = newBlendDstAlpha;
    }
    mat.needsUpdate = true;
  }
}

function getEmitterParticles(emitterIdx) {
  if (!emitterParticles.has(emitterIdx)) {
    emitterParticles.set(emitterIdx, []);
  }
  return emitterParticles.get(emitterIdx);
}

function emitParticle(emitter, emitterIdx, dt, wholeTicks) {
  const particles = getEmitterParticles(emitterIdx);
  const cfg = emitter.config;
  // emitter T: normalized emitter age for curve evaluation (match native emitter.getT())
  const dur = cfg.duration || 100;
  const emAge = app.age;  // global age in ticks
  const currentTick = Math.floor(emAge);
  const localAge = cfg.looping ? emAge % dur : Math.min(emAge, dur);
  const emitterT = dur > 0 ? localAge / dur : 0;

  // emitter-level delay (matches native Emitter.delay: integer ticks)
  // During delay, emitter does not emit and does not count as aged
  const emDelay = emitter.delay !== undefined ? emitter.delay : 0;
  if (emDelay > 0) return;

  // Track last emitted tick (match native: emit once per tick)
  if (emitter._lastEmitTick === undefined) emitter._lastEmitTick = -1;
  const ticksSinceLast = currentTick - emitter._lastEmitTick;
  if (ticksSinceLast <= 0) return;
  // Cap at 10 ticks to prevent burst on resume
  const ticksToEmit = Math.min(ticksSinceLast, 10);
  emitter._lastEmitTick = currentTick;

  // Emission by distance: if emissionRate is negative in native Photon, it
  // means "emit N particles per block of emitter movement". We approximate
  // this by tracking emitter transform displacement between ticks.
  let distanceEmissionCount = 0;
  if (cfg.emission && cfg.emission.emissionRate) {
    const tr = emitter.transform || {};
    const curPos = new THREE.Vector3(tr.x || 0, tr.y || 0, tr.z || 0);
    if (emitter._lastEmitPos) {
      const dist = curPos.distanceTo(emitter._lastEmitPos);
      if (dist > 0.001) {
        try {
          const rateVal = cfg.emission.emissionRate.getValue(emitterT, null);
          // Native convention: negative rate = distance-based emission
          if (rateVal < 0) {
            distanceEmissionCount = Math.floor(Math.abs(rateVal) * dist);
          }
        } catch (e) {}
      }
    }
    emitter._lastEmitPos = curPos;
  }

  // getEmissionCount per tick (match native EmissionSetting.getEmissionCount)
  const getEmissionCount = (tick) => {
    // Non-looping emitters stop emitting once their duration has elapsed
    if (!cfg.looping && tick >= dur) return 0;
    const hasEmission = !!(cfg.emission && cfg.emission.emissionRate);
    const localT = cfg.looping ? (tick % dur) : Math.min(tick, dur);
    const emitT = dur > 0 ? localT / dur : 0;
    let rateRaw = 0;
    try {
      rateRaw = hasEmission ? cfg.emission.emissionRate.getValue(emitT, null) : 0;
    } catch (e) { rateRaw = 0; }
    let count = Math.max(0, Math.floor(rateRaw));
    const frac = rateRaw - Math.floor(rateRaw);
    if (frac > 0) {
      const mode = cfg.emission && cfg.emission.emissionMode ? cfg.emission.emissionMode : 'Exacting';
      if (mode === 'Exacting') {
        // Native: if (decimals > 0 && emitterAge % ((int)(1 / decimals)) == 0) number += 1
        const period = Math.floor(1 / frac);
        if (period > 0 && tick % period === 0) count++;
      } else {
        // Native: if (randomSource.nextFloat() < decimals) number += 1
        if (Math.random() < frac) count++;
      }
    }
    // Burst emission (match native)
    if (cfg.emission && cfg.emission.bursts && cfg.emission.bursts.length > 0) {
      for (const b of cfg.emission.bursts) {
        // Skip disabled bursts (web UI feature, not in native)
        if (b._enabled === false) continue;
        const realAge = tick - (b.time || 0);
        if (realAge >= 0 && realAge % Math.max(1, b.interval || 1) === 0) {
          const cycles = b.cycles !== undefined ? b.cycles : 1;
          if (cycles === 0 || realAge / Math.max(1, b.interval || 1) < cycles) {
            if (Math.random() < (b.probability !== undefined ? b.probability : 1)) {
              const bc = typeof b.count === 'object' && b.count.getValue ? b.count.getValue(emitT, null) : (b.count || 1);
              count += Math.floor(bc);
            }
          }
        }
      }
    }
    return count;
  };

  let totalCount = 0;
  for (let t = 0; t < ticksToEmit; t++) {
    const emitTick = currentTick - ticksToEmit + t + 1;
    totalCount += getEmissionCount(emitTick);
  }
  // Add distance-based emission (native: negative emissionRate = particles per block)
  totalCount += distanceEmissionCount;

  // Apply global preview quality multiplier
  const q = (typeof app !== 'undefined' && app.previewQuality !== undefined) ? app.previewQuality : 1.0;
  totalCount = Math.floor(totalCount * q);

  // Native: per-emitter maxParticles cap (config.maxParticles - getParticleAmount())
  const rawMaxParticles = (cfg && cfg.maxParticles) ? cfg.maxParticles : 2000;
  const emMaxParticles = Math.max(1, Math.floor(rawMaxParticles * q));
  let existingParticles = particles.length;
  let emitted = 0;
  for (let i = 0; i < totalCount && existingParticles < emMaxParticles; i++) {
    try {
      // Use per-tick emitterT (match native: emitter.getT())
      const emitT = dur > 0 ? (cfg.looping ? (currentTick % dur) / dur : Math.min(currentTick, dur) / dur) : 0;
      // pass emitterT for curve-based startLifetime/startSpeed/startColor (match native setup())
      const lifetime = Math.max(0.05, cfg.startLifetime.getValue(emitT, null) / 20);
      // startSpeed: native is units-per-tick, keep as-is (no conversion)
      const speed = cfg.startSpeed.getValue(emitT, null);
      const sizeVal = cfg.startSize.getValue(emitT);
      const colorVal = cfg.startColor.getValue(emitT, null) >>> 0;
      // startDelay: native unit is ticks → convert to seconds for simulation
      const delaySec = cfg.startDelay ? (cfg.startDelay.getValue(emitT, null) / 20) : 0;

      const tr = emitter.transform;
      const pos = { x: tr.x || 0, y: tr.y || 0, z: tr.z || 0 };
      // Native: shape position/rotation/scale evaluated at emitter.getT() (emitT), NOT 0
      const sc = cfg.shape && cfg.shape.scale ? cfg.shape.scale.getValue(emitT) : { x: 1, y: 1, z: 1 };
      const shPos = cfg.shape && cfg.shape.position ? cfg.shape.position.getValue(emitT) : { x: 0, y: 0, z: 0 };
      const shRot = cfg.shape && cfg.shape.rotation ? cfg.shape.rotation.getValue(emitT) : { x: 0, y: 0, z: 0 };

      const initialTransform = getEmitterTransformMatrix(emitter);
      const initialScale = new THREE.Vector3(
        emitter.transform?.sx !== undefined ? emitter.transform.sx : 1,
        emitter.transform?.sy !== undefined ? emitter.transform.sy : 1,
        emitter.transform?.sz !== undefined ? emitter.transform.sz : 1
      );
      const initialM3 = new THREE.Matrix3().setFromMatrix4(initialTransform);
      const initialInvM3 = initialM3.clone().invert();
      const p = {
        _simSpace: cfg.simulationSpace || 'Local',
        _emitterBirthPos: { x: pos.x, y: pos.y, z: pos.z },
        _initialTransform: initialTransform,
        _initialTransformM3: initialM3,
        _initialTransformInvM3: initialInvM3,
        _initialScale: initialScale,
        localPos: { x: 0, y: 0, z: 0 },  // will be set by shape below
        vel: { x: 0, y: 0, z: 0 },       // internal velocity (local space)
        color: colorVal,
        initColor: colorVal,
        size: { x: sizeVal.x !== undefined ? sizeVal.x : 0.1, y: sizeVal.y !== undefined ? sizeVal.y : 0.1, z: sizeVal.z !== undefined ? sizeVal.z : 0.1 },
        initSize: { x: sizeVal.x !== undefined ? sizeVal.x : 0.1, y: sizeVal.y !== undefined ? sizeVal.y : 0.1, z: sizeVal.z !== undefined ? sizeVal.z : 0.1 },
        lifetime: lifetime,  // base lifetime, may be modified by lifetimeByEmitterSpeed below
        age: 0,
        initSpeed: speed,
        _noiseSeed: Math.random() * 255,
        _delay: delaySec,
        _collided: false,
        _collidedBefore: false,
        rotation: { x: 0, y: 0, z: 0 },
        initRotation: { x: 0, y: 0, z: 0 },
        _uvOffset: { x: 0, y: 0 },
        _uvTile: { x: 1, y: 1 },
        _uvRandomRow: Math.random(),
        _memRandom: {}
      };
      // initRotation from startRotation (match native: initialRotation = startRotation * TWO_PI / 360)
      // Native: startRotation.get() returns NF3 {x,y,z} → initialRotation = NF3.mul(TWO_PI/360)
      // rotationX = startRotation.x, rotationY = startRotation.y, rotationZ = startRotation.z
      if (cfg.startRotation) {
        const sr = cfg.startRotation.getValue(emitT);
        p.initRotation.x = (sr.x || 0) * Math.PI / 180;
        p.initRotation.y = (sr.y || 0) * Math.PI / 180;
        p.initRotation.z = (sr.z || 0) * Math.PI / 180;
        p.rotation.x = p.initRotation.x;
        p.rotation.y = p.initRotation.y;
        p.rotation.z = p.initRotation.z;
      }

      // Shape gives local position and local velocity (match native shape.setupParticle)
      // cfg.shape is a ShapeSetting instance; cfg.shape.shape is the actual shape config object
      const shapeCfg = cfg.shape && cfg.shape.shape ? cfg.shape.shape : cfg.shape;
      if (shapeCfg && shapeCfg.type) {
        const shape = createShape(shapeCfg);
        const dummyPos = { x: 0, y: 0, z: 0 };
        const dummyVel = { x: 0, y: 0, z: 0 };
        // Pass shape position/rotation/scale (match native ShapeSetting.setupParticle)
        shape.nextPosVel(dummyPos, dummyVel,
          { x: (shPos.x || 0), y: (shPos.y || 0), z: (shPos.z || 0) },
          { x: (shRot.x || 0) * Math.PI / 180, y: (shRot.y || 0) * Math.PI / 180, z: (shRot.z || 0) * Math.PI / 180 },
          { x: sc.x || 1, y: sc.y || 1, z: sc.z || 1 });
        p.localPos.x = dummyPos.x;
        p.localPos.y = dummyPos.y;
        p.localPos.z = dummyPos.z;
        // Native: shape returns velocity vector (e.g., Cone returns normalize(dir) * 0.05),
        // then mulInternalVelocity(startSpeed) scales it.
        // Web must match: just multiply by speed, do NOT normalize (shape already scaled correctly)
        p.vel.x = dummyVel.x * speed;
        p.vel.y = dummyVel.y * speed;
        p.vel.z = dummyVel.z * speed;
      } else {
        // Default upward direction (unit vector, match native default)
        p.vel.x = 0; p.vel.y = speed; p.vel.z = 0;
      }
      // inheritVelocity Initial mode: add emitter velocity in local space
      if (cfg.inheritVelocity && cfg.inheritVelocity.enable && (cfg.inheritVelocity.mode || 'Initial') === 'Initial') {
        const emVel = cfg.inheritVelocity.getVelocity(emitter);
        const invM3 = p._simSpace === 'Local' ? initialInvM3 : p._initialTransformInvM3;
        const localVel = _tv3A.set(emVel.x, emVel.y, emVel.z).applyMatrix3(invM3);
        p.vel.x += localVel.x; p.vel.y += localVel.y; p.vel.z += localVel.z;
      }

      // lifetimeByEmitterSpeed: modify particle lifetime based on speed (requires p to be created first)
      if (cfg.lifetimeByEmitterSpeed && cfg.lifetimeByEmitterSpeed.enable) {
        p.lifetime = cfg.lifetimeByEmitterSpeed.getLifetime(p, emitter, p.lifetime);
      }

      particles.push(p);
      existingParticles++;
      emitted++;

      // Match native TileParticle.setup(): call update() then updateOrigin() after creation
      // Native does this so the particle has correct initial position/color/size for the first render
      p._ageTicks = 0;
      p._t = 0;
      // Run one update tick to initialize position, size, rotation, color
      updateSingleParticle(p, 1/20, cfg, emitterIdx, initialTransform, initialM3, initialInvM3);
      // Save origin values for interpolation (match native: save FINAL values including noise)
      p.localXo = p.localPos.x; p.localYo = p.localPos.y; p.localZo = p.localPos.z;
      p.sizeXo = p.size.x; p.sizeYo = p.size.y; p.sizeZo = p.size.z;
      p.rotationXo = p.rotation.x; p.rotationYo = p.rotation.y; p.rotationZo = p.rotation.z;
      p.ao = p.color !== undefined ? ((p.color >>> 24) & 0xff) / 255 : 1;
      p.colorRo = p.color !== undefined ? ((p.color >> 16) & 0xff) / 255 : 1;
      p.colorGo = p.color !== undefined ? ((p.color >> 8) & 0xff) / 255 : 1;
      p.colorBo = p.color !== undefined ? (p.color & 0xff) / 255 : 1;
      // Reset age after initialization update (match native: setup() calls update() at age=0)
      p._ageTicks = 0;
      p.age = 0;
      p._t = 0;

      // Trails setup (match native TrailsSetting.setup)
      if (cfg.trails && cfg.trails.enable !== false) {
        const trCfg = cfg.trails;
        if (Math.random() < (trCfg.ratio !== undefined ? trCfg.ratio : 1)) {
          p._trailSegments = [];
          p._trailLastPos = null;
          // Lifetime is re-evaluated per tick in updateParticles (native: lifetimeSupplier)
        }
      }
      // Birth event fires in tick() at age==0 (native), NOT in setup() — avoid double-trigger
    } catch (err) {
      // Capture first spawn error per emitter for debugging; log once globally.
      emitter._lastSpawnError = err;
      warnOnce('spawnErr:' + err.message, '[emitParticle] spawn error:', err);
    }
  }
}

function getMemRandom(particle, key) {
  const map = particle._memRandom;
  if (map[key] === undefined) { map[key] = Math.random(); }
  return map[key];
}

// ====== Space Transform Helpers (match native TileParticle) ======
function getEmitterTransformMatrix(emitter) {
  const tr = emitter.transform || {};
  _emitterPos.set(tr.x || 0, tr.y || 0, tr.z || 0);
  _emitterEuler.set(
    (tr.rx || 0) * Math.PI / 180,
    (tr.ry || 0) * Math.PI / 180,
    (tr.rz || 0) * Math.PI / 180,
    'YXZ'
  );
  _emitterQuat.setFromEuler(_emitterEuler);
  _emitterScale.set(tr.sx !== undefined ? tr.sx : 1, tr.sy !== undefined ? tr.sy : 1, tr.sz !== undefined ? tr.sz : 1);
  _emitterMat.compose(_emitterPos, _emitterQuat, _emitterScale);
  return _emitterMat;
}

function getSpaceTransform(p, emitter) {
  if (p._simSpace === 'Local') {
    return getEmitterTransformMatrix(emitter);
  }
  return p._initialTransform || new THREE.Matrix4();
}

function getSpaceTransformInverse(p, emitter) {
  const m = getSpaceTransform(p, emitter);
  return m.clone().invert();
}

function transformDirection(m, v) {
  const m3 = new THREE.Matrix3().setFromMatrix4(m);
  return v.clone().applyMatrix3(m3);
}

function transformDirectionInverse(m, v) {
  const m3 = new THREE.Matrix3().setFromMatrix4(m);
  m3.invert();
  return v.clone().applyMatrix3(m3);
}

// Core particle update logic (extracted for reuse in setup and tick)
function updateSingleParticle(p, dt, cfg, emitterIdx, spaceTransform, spaceM3, spaceInvM3) {
  const ticksThisFrame = dt * 20;
  const tPrev = p._t !== undefined ? p._t : 0;
  const lifetimeTicks = Math.round(p.lifetime * 20);

  // Set p.t so settings classes can access it (match native: particle.getT() returns current t)
  // Native: getT() returns t (which is the PREVIOUS frame's t during update())
  p.t = tPrev;

  // ===== Phase 1: getInternalVelocity + getRealVelocity (match native TileParticle) =====
  const emitter = app.emitters[emitterIdx];
  if (!spaceTransform) {
    spaceTransform = getSpaceTransform(p, emitter);
    spaceM3 = _spaceM3.setFromMatrix4(spaceTransform);
    spaceInvM3 = _spaceInvM3.copy(spaceM3).invert();
  }
  // Defensive: some legacy/sub-emitter particles may lack precomputed M3 matrices.
  if (!spaceM3 || !spaceInvM3) {
    warnOnce('updateSingleParticle:missingSpaceM3:' + emitterIdx,
      '[updateSingleParticle] missing spaceM3/spaceInvM3 for emitter', emitterIdx,
      'simSpace=', p._simSpace, 'skip update');
    return;
  }

  // 1a. getInternalVelocity: p.vel + VOL + forceLocal
  // Base velocity (from startSpeed, shape, inheritVelocity Initial) — SEPARATE from VOL addition.
  let ivx = p.vel.x, ivy = p.vel.y, ivz = p.vel.z;
  // VOL addition (linear + orbital) — speedModifier scales ONLY this part.
  let volAddX = 0, volAddY = 0, volAddZ = 0;
  if (cfg.velocityOverLifetime && cfg.velocityOverLifetime.enable) {
    const vol = cfg.velocityOverLifetime;
    const addition = vol.getVelocityAddition ? vol.getVelocityAddition(p) : { x: 0, y: 0, z: 0 };
    volAddX = addition.x; volAddY = addition.y; volAddZ = addition.z;
  }
  // VOL speed modifier: native applies it ONLY to the VOL addition, not the base velocity.
  let speedMod = 1;
  if (cfg.velocityOverLifetime && cfg.velocityOverLifetime.enable) {
    speedMod = cfg.velocityOverLifetime.speedModifier.getValue(tPrev, null);
  }
  ivx += volAddX * speedMod;
  ivy += volAddY * speedMod;
  ivz += volAddZ * speedMod;

  if (cfg.forceOverLifetime && cfg.forceOverLifetime.enable) {
    const force = cfg.forceOverLifetime.getForce(p);
    const simSpace = cfg.forceOverLifetime.simulationSpace || 'Local';
    if (simSpace === 'Local') {
      ivx += force.x; ivy += force.y; ivz += force.z;
    }
  }

  // 1b. Transform internal velocity to world (getRealVelocity base)
  const realVel = _tv3A.set(ivx, ivy, ivz).applyMatrix3(spaceM3);

  // 1c. Force World (added after transform)
  if (cfg.forceOverLifetime && cfg.forceOverLifetime.enable) {
    const force = cfg.forceOverLifetime.getForce(p);
    const simSpace = cfg.forceOverLifetime.simulationSpace || 'Local';
    if (simSpace === 'World') {
      realVel.x += force.x; realVel.y += force.y; realVel.z += force.z;
    }
  }
  // 1d. Inherit Velocity Current (match native: added AFTER transform in world space)
  if (cfg.inheritVelocity && cfg.inheritVelocity.enable && (cfg.inheritVelocity.mode || 'Initial') === 'Current') {
    const emVel = cfg.inheritVelocity.getVelocity(emitter);
    realVel.x += emVel.x; realVel.y += emVel.y; realVel.z += emVel.z;
  }

  const realSpeed = realVel.length();

  // Phase 2: Movement (match native updatePositionAndInternalVelocity)
  const moveLocal = _tv3B.copy(realVel).multiplyScalar(ticksThisFrame).applyMatrix3(spaceInvM3);
  p.localPos.x += moveLocal.x;
  p.localPos.y += moveLocal.y;
  p.localPos.z += moveLocal.z;

  // Phase 3: Collision + Bounce (native: Entity.collideBoundingBox + updateCollisionBounce)
  // Editor approximates world collision with a single plane (no Minecraft world available).
  let collisionTriggered = false;
  if (cfg.physics && cfg.physics.enable && cfg.physics.hasCollision) {
    const worldPos = _tv3C.set(p.localPos.x, p.localPos.y, p.localPos.z).applyMatrix4(spaceTransform);
    const planeNormal = cfg.physics.collisionPlane || { x: 0, y: 1, z: 0 };
    const planeD = cfg.physics.collisionPlaneD !== undefined ? cfg.physics.collisionPlaneD : 0;
    const dist = worldPos.x * planeNormal.x + worldPos.y * planeNormal.y + worldPos.z * planeNormal.z - planeD;
    const velDot = realVel.x * planeNormal.x + realVel.y * planeNormal.y + realVel.z * planeNormal.z;
    if (dist <= 0 && velDot < 0) {
      collisionTriggered = true;
      const bChance = cfg.physics.getBounceChance ? cfg.physics.getBounceChance(p) : 1;
      const bRate = cfg.physics.getBounceRate ? cfg.physics.getBounceRate(p) : 1;
      const bSpread = cfg.physics.getBounceSpreadRate ? cfg.physics.getBounceSpreadRate(p) : 0;
      if (bChance < 1 && bChance < Math.random()) {
        // Native: bounce failed → just set collided=true, velocity unchanged (friction damps)
        p._collided = true;
      } else {
        // Native: bounce succeeded → reflect ONLY normal component, keep tangential + spread
        // Native per-axis: axis==normal ? -vel*bounceRate : vel+spread
        const normalComp = velDot; // scalar projection on normal
        // Tangential component (unchanged by bounce)
        const tangential = _tv3D.set(
          realVel.x - planeNormal.x * normalComp,
          realVel.y - planeNormal.y * normalComp,
          realVel.z - planeNormal.z * normalComp
        );
        if (bSpread > 0) {
          // Native: add gaussian spread to non-collided axes
          tangential.x += bSpread * (Math.random() - 0.5) * 2;
          tangential.y += bSpread * (Math.random() - 0.5) * 2;
          tangential.z += bSpread * (Math.random() - 0.5) * 2;
        }
        // Reflected normal component (scaled by bounceRate)
        const worldResult = _tv3E.set(
          tangential.x - planeNormal.x * normalComp * bRate,
          tangential.y - planeNormal.y * normalComp * bRate,
          tangential.z - planeNormal.z * normalComp * bRate
        );
        const localResult = _tv3F.copy(worldResult).applyMatrix3(spaceInvM3);
        p.vel.x = localResult.x; p.vel.y = localResult.y; p.vel.z = localResult.z;
        // Push particle out of collision (prevent sticking)
        const pushLocal = _tv3G.set(planeNormal.x, planeNormal.y, planeNormal.z).multiplyScalar(0.001).applyMatrix3(spaceInvM3);
        p.localPos.x += pushLocal.x; p.localPos.y += pushLocal.y; p.localPos.z += pushLocal.z;
      }
      // Native: trigger collision sub-emitter events
      if (cfg.subEmitters && cfg.subEmitters.enable) {
        triggerSubEmitters(cfg.subEmitters, 'Collision', p, emitterIdx);
        if (!p._firstCollisionTriggered) {
          p._firstCollisionTriggered = true;
          triggerSubEmitters(cfg.subEmitters, 'FirstCollision', p, emitterIdx);
        }
      }
      // Native: removedWhenCollided → remove particle on collision
      if (cfg.physics.removedWhenCollided) {
        p._removeOnCollision = true;
      }
    }
  }

  // Phase 4: Physics on INTERNAL velocity (gravity + friction)
  if (cfg.physics && cfg.physics.enable) {
    const g = cfg.physics.getGravity ? cfg.physics.getGravity(p) : 0;
    if (g !== 0) {
      const gLocal = _tv3H.set(0, -g * 0.04, 0).multiplyScalar(ticksThisFrame).applyMatrix3(spaceInvM3);
      p.vel.x += gLocal.x; p.vel.y += gLocal.y; p.vel.z += gLocal.z;
    }
  }
  if (cfg.physics && cfg.physics.enable && cfg.physics.friction) {
    const f = cfg.physics.getFriction ? cfg.physics.getFriction(p) : 1;
    const effectiveF = Math.pow(f, ticksThisFrame);
    p.vel.x *= effectiveF; p.vel.y *= effectiveF; p.vel.z *= effectiveF;
    if (p._collided && f !== 1) {
      const slideF = Math.pow(0.7, ticksThisFrame);
      p.vel.x *= slideF; p.vel.y *= slideF; p.vel.z *= slideF;
    }
  }

  // Drag: velocity *= (1 - drag) per tick (native: DragSetting applied after physics)
  if (cfg.drag && cfg.drag.enable) {
    const d = cfg.drag.getDrag ? cfg.drag.getDrag(p) : 0;
    if (d > 0) {
      const dragFactor = Math.max(0, 1 - d * ticksThisFrame);
      p.vel.x *= dragFactor; p.vel.y *= dragFactor; p.vel.z *= dragFactor;
    }
  }

  // Noise: store offsets for rendering (match native: noise only affects getLocalPos/getSize/getRotation during render)
  // Native: noise.getPosition/getRotation/getSize all return Vector3f (3 independent axes)
  if (cfg.noise && cfg.noise.enable) {
    const nPos = cfg.noise.getPosition(p);
    p._noisePosOffset = { x: nPos.x, y: nPos.y, z: nPos.z };
    const nRot = cfg.noise.getRotation(p);
    p._noiseRotOffset = { x: nRot.x, y: nRot.y, z: nRot.z };
    const nSize = cfg.noise.getSize(p);
    p._noiseSizeOffset = { x: nSize.x, y: nSize.y, z: nSize.z };
  } else {
    p._noisePosOffset = { x: 0, y: 0, z: 0 };
    p._noiseRotOffset = { x: 0, y: 0, z: 0 };
    p._noiseSizeOffset = { x: 0, y: 0, z: 0 };
  }

  // Rotation: native = initialRotation + ROL + RBS + noise (additive, recalculated each frame)
  let rotX = p.initRotation.x, rotY = p.initRotation.y, rotZ = p.initRotation.z;
  if (cfg.rotationOverLifetime && cfg.rotationOverLifetime.enable) {
    const roll = cfg.rotationOverLifetime.roll.getValue(tPrev, () => getMemRandom(p, 'rol0'));
    const pitch = cfg.rotationOverLifetime.pitch.getValue(tPrev, () => getMemRandom(p, 'rol1'));
    const yaw = cfg.rotationOverLifetime.yaw.getValue(tPrev, () => getMemRandom(p, 'rol2'));
    rotX += yaw * Math.PI / 180;
    rotY += pitch * Math.PI / 180;
    rotZ += roll * Math.PI / 180;
  }
  if (cfg.rotationBySpeed && cfg.rotationBySpeed.enable) {
    const speed = realSpeed;
    const rmin = cfg.rotationBySpeed.speedRange.a, rmax = cfg.rotationBySpeed.speedRange.b;
    const factor = rmax === rmin ? 1 : Math.max(0, Math.min(1, (speed - rmin) / (rmax - rmin)));
    const roll = cfg.rotationBySpeed.roll ? cfg.rotationBySpeed.roll.getValue(factor, () => getMemRandom(p, 'rbs0')) : 0;
    const pitch = cfg.rotationBySpeed.pitch ? cfg.rotationBySpeed.pitch.getValue(factor, () => getMemRandom(p, 'rbs1')) : 0;
    const yaw = cfg.rotationBySpeed.yaw ? cfg.rotationBySpeed.yaw.getValue(factor, () => getMemRandom(p, 'rbs2')) : 0;
    rotX += yaw * Math.PI / 180;
    rotY += pitch * Math.PI / 180;
    rotZ += roll * Math.PI / 180;
  }
  // Noise rotation: apply each axis independently (native: Vector3f)
  const nro = p._noiseRotOffset || { x: 0, y: 0, z: 0 };
  rotX += nro.x || 0;
  rotY += nro.y || 0;
  rotZ += nro.z || 0;
  p.rotation = { x: rotX, y: rotY, z: rotZ };

  // Size: native = (initSize + noiseOffset) * sizeBySpeed * sizeOverLifetime
  // Noise size: apply each axis independently (native: Vector3f)
  const nso = p._noiseSizeOffset || { x: 0, y: 0, z: 0 };
  let baseSizeX = (p.initSize.x || 0.1), baseSizeY = (p.initSize.y || 0.1), baseSizeZ = (p.initSize.z || 0.1);
  let mulX = 1, mulY = 1, mulZ = 1;
  if (cfg.sizeOverLifetime && cfg.sizeOverLifetime.enable) {
    const sz = cfg.sizeOverLifetime.getSize(p);
    mulX *= (sz.x !== undefined ? sz.x : 1);
    mulY *= (sz.y !== undefined ? sz.y : 1);
    mulZ *= (sz.z !== undefined ? sz.z : 1);
  }
  if (cfg.sizeBySpeed && cfg.sizeBySpeed.enable) {
    const sz = cfg.sizeBySpeed.getSize(p, realSpeed);
    mulX *= (sz.x !== undefined ? sz.x : 1);
    mulY *= (sz.y !== undefined ? sz.y : 1);
    mulZ *= (sz.z !== undefined ? sz.z : 1);
  }
  p.size.x = (baseSizeX + (nso.x || 0)) * mulX;
  p.size.y = (baseSizeY + (nso.y || 0)) * mulY;
  p.size.z = (baseSizeZ + (nso.z || 0)) * mulZ;

  // UV Animation
  if (cfg.uvAnimation && cfg.uvAnimation.enable) {
    const uva = cfg.uvAnimation;
    const tx = uva.tiles.a || 1, ty = uva.tiles.b || 1;
    const animMode = uva.animation || 'WholeSheet';
    const cycle = uva.cycle || 1;
    const frameOverTime = uva.frameOverTime ? uva.frameOverTime.getValue(tPrev, () => Math.random()) : 0;
    const startFrame = uva.startFrame ? uva.startFrame.getValue(tPrev, () => Math.random()) : 0;
    let currentFrame = startFrame + cycle * frameOverTime;
    let col, row;
    if (animMode === 'SingleRow') {
      col = Math.floor(currentFrame) % tx;
      row = Math.floor(p._uvRandomRow * ty);
    } else {
      col = Math.floor(currentFrame) % tx;
      row = Math.floor(currentFrame / tx);
      col = Math.min(col, tx - 1); row = Math.min(row, ty - 1);
    }
    col = Math.max(0, col); row = Math.max(0, row);
    p._uvOffset = { x: col, y: row };
    p._uvTile = { x: tx, y: ty };
  } else {
    p._uvOffset = { x: 0, y: 0 };
    p._uvTile = { x: 1, y: 1 };
  }

  // Color over Lifetime - multiply mode matching native TileParticle.updateColor()
  let color = p.initColor;
  if (cfg.colorOverLifetime && cfg.colorOverLifetime.enable) {
    const col = cfg.colorOverLifetime.getColor(p);
    color = mulColorARGB(color, col);
  }
  if (cfg.colorBySpeed && cfg.colorBySpeed.enable) {
    const cbs = cfg.colorBySpeed.getColor(p, realSpeed);
    color = mulColorARGB(color, cbs);
  }

  // Lights
  const isBloom = cfg.renderer && cfg.renderer.bloomEffect;
  if (!isBloom && cfg.lights && cfg.lights.enable) {
    const lightPacked = cfg.lights.getLight ? cfg.lights.getLight(p) : ((15 << 20) | (15 << 4));
    const sl = (lightPacked >>> 20) & 0xF;
    const bl = (lightPacked >>> 4) & 0xF;
    const bright = Math.max(0, Math.min(1, Math.max(sl, bl) / 15));
    if (bright < 0.99) {
      const cr = ((color >> 16) & 0xff), cg = ((color >> 8) & 0xff), cb = (color & 0xff);
      const ca = ((color >>> 24) & 0xff);
      color = (ca << 24) | (Math.round(cr * bright) << 16) | (Math.round(cg * bright) << 8) | Math.round(cb * bright);
    }
  }

  p.color = color >>> 0;

  // Update t (match native: t = 1.0f * age / lifetime at end of tick)
  if (lifetimeTicks > 0) {
    p._t = p._ageTicks / lifetimeTicks;
  }
}

function updateParticleTrail(p, cfg, emitterIdx) {
  if (!p._trailSegments) return;
  const trCfg = cfg.trails;
  const trConfig = trCfg.config || {};
  const emitter = app.emitters[emitterIdx];
  // Use same emitter-level transform as renderParticles, not per-particle _initialTransform.
  // Sub-emitter particles already have parentPos baked into localPos; per-particle
  // _initialTransform would double-offset the world position.
  const trailSimSpace = emitter.config && emitter.config.simulationSpace ? emitter.config.simulationSpace : 'Local';
  const spaceTransform = getSpaceTransform({ _simSpace: trailSimSpace }, emitter);
  const worldPos = new THREE.Vector3(p.localPos.x, p.localPos.y, p.localPos.z).applyMatrix4(spaceTransform);
  // Native: re-evaluate lifetime each tick: lifetime.get(particle.getT(), ...) * particle.lifetime
  let trailLifetimeScale = 1;
  if (trCfg.lifetime && typeof trCfg.lifetime.getValue === 'function') {
    trailLifetimeScale = trCfg.lifetime.getValue(p._t || 0, () => getMemRandom(p, 'trails-lifetime'));
  }
  if (trCfg.sizeAffectsLifetime) {
    trailLifetimeScale *= Math.max(p.size.x, p.size.y, p.size.z);
  }
  const trailTimeSec = trailLifetimeScale * (p.lifetime || 100);
  // Record a trail vertex every tick as long as the head has moved at all.
  // The native minimumVertexDistance still controls render-time culling, but
  // capturing the per-tick path gives Catmull-Rom interpolation enough samples
  // to produce a smooth ribbon instead of a poly-line.
  const recordThreshold = 0.0001;

  // Age existing segments FIRST (native: aging happens before new segment is added,
  // so a freshly created segment starts at age=0 and is not aged this tick).
  // Remove expired segments so the array does not grow unbounded and orphaned
  // trails clean up promptly after the parent particle dies.
  for (let ti = p._trailSegments.length - 1; ti >= 0; ti--) {
    p._trailSegments[ti].age += 1 / 20;
    if (p._trailSegments[ti].age >= p._trailSegments[ti].maxAge) {
      p._trailSegments.splice(ti, 1);
    }
  }

  if (p._trailLastPos) {
    const dist = worldPos.distanceTo(p._trailLastPos);
    if (dist >= recordThreshold) {
      const maxAge = Math.max(0.001, trailTimeSec);
      // Native: base color = white if !inheritParticleColor, else particle color
      let segColor = trCfg.inheritParticleColor !== false ? p.color : 0xFFFFFFFF;
      // Base width: sizeAffectsWidth multiplier only; widthOverTrail curve
      // is applied per-segment during rendering.
      let segWidth = 1;
      if (trCfg.sizeAffectsWidth) {
        const particleBaseSize = p.size ? (Math.max(p.size.x || 0.1, p.size.y || 0.1, p.size.z || 0.1)) : 0.1;
        segWidth *= particleBaseSize;
      }
      p._trailSegments.push({ pos: worldPos.clone(), age: 0, maxAge: maxAge, color: segColor, width: segWidth });
      p._trailLastPos = worldPos;
    }
  } else {
    p._trailLastPos = worldPos;
  }
}

// Single-particle tick for parallel update batching (native: parallelStream forEach tick)
function _tickParticle(p, emitterIdx, cfg, wholeTicks, tickDur, localSpaceTransform, localSpaceM3, localSpaceInvM3) {
  if (p._delay > 0) {
    p._delay -= wholeTicks * tickDur;
    return;
  }
  if (p._ageTicks === undefined) p._ageTicks = 0;
  const lifetimeTicks = Math.round(p.lifetime * 20);
  if (p._ageTicks === 0 && !p._birthTriggered) {
    p._birthTriggered = true;
    triggerSubEmitters(cfg.subEmitters, 'Birth', p, emitterIdx);
  }
  for (let step = 0; step < wholeTicks; step++) {
    p.localXo = p.localPos.x;
    p.localYo = p.localPos.y;
    p.localZo = p.localPos.z;
    p.sizeXo = p.size ? p.size.x : 0.1;
    p.sizeYo = p.size ? p.size.y : 0.1;
    p.sizeZo = p.size ? p.size.z : 0.1;
    p.rotationXo = p.rotation ? p.rotation.x : 0;
    p.rotationYo = p.rotation ? p.rotation.y : 0;
    p.rotationZo = p.rotation ? p.rotation.z : 0;
    p.ao = p.color !== undefined ? ((p.color >>> 24) & 0xff) / 255 : 1;
    p.colorRo = p.color !== undefined ? ((p.color >> 16) & 0xff) / 255 : 1;
    p.colorGo = p.color !== undefined ? ((p.color >> 8) & 0xff) / 255 : 1;
    p.colorBo = p.color !== undefined ? (p.color & 0xff) / 255 : 1;
    p._ageTicks += 1;
    p.age += 1 / 20;
    if (p._ageTicks >= lifetimeTicks) {
      triggerSubEmitters(cfg.subEmitters, 'Death', p, emitterIdx);
      if (p._trailSegments && p._trailSegments.length > 0 && cfg.trails && !cfg.trails.dieWithParticles) {
        if (!orphanedTrails.has(emitterIdx)) orphanedTrails.set(emitterIdx, []);
        orphanedTrails.get(emitterIdx).push({ segs: p._trailSegments, lastT: p._t || 1, color: p.color });
      }
      p._dead = true;
      return;
    }
    if (p._simSpace !== 'Local') {
      if (!p._initialTransform) p._initialTransform = new THREE.Matrix4();
      if (!p._initialTransformM3) p._initialTransformM3 = new THREE.Matrix3().setFromMatrix4(p._initialTransform);
      if (!p._initialTransformInvM3) p._initialTransformInvM3 = p._initialTransformM3.clone().invert();
    }
    const spTransform = p._simSpace === 'Local' ? localSpaceTransform : p._initialTransform;
    const spM3 = p._simSpace === 'Local' ? localSpaceM3 : p._initialTransformM3;
    const spInvM3 = p._simSpace === 'Local' ? localSpaceInvM3 : p._initialTransformInvM3;
    updateSingleParticle(p, 1 / 20, cfg, emitterIdx, spTransform, spM3, spInvM3);
    if (p._removeOnCollision) {
      triggerSubEmitters(cfg.subEmitters, 'Death', p, emitterIdx);
      if (p._trailSegments && p._trailSegments.length > 0 && cfg.trails && !cfg.trails.dieWithParticles) {
        if (!orphanedTrails.has(emitterIdx)) orphanedTrails.set(emitterIdx, []);
        orphanedTrails.get(emitterIdx).push({ segs: p._trailSegments, lastT: p._t || 1, color: p.color });
      }
      p._dead = true;
      return;
    }
    if (cfg.subEmitters && cfg.subEmitters.enable) {
      if (p._subTick === undefined) p._subTick = 0;
      p._subTick += 1;
      for (const se of cfg.subEmitters.emitters) {
        if (se.event !== 'Tick') continue;
        const interval = se.tickInterval || 1;
        if ((p._subTick % interval) === 0) {
          triggerSubEmitters(cfg.subEmitters, 'Tick', p, emitterIdx);
          break;
        }
      }
    }
    updateParticleTrail(p, cfg, emitterIdx);
  }
  if (cfg.renderer && cfg.renderer.cull && cfg.renderer.cull.enable) {
    const c = cfg.renderer.cull;
    let fb = null, tb = null;
    try { fb = c.from ? c.from.getValue(0) : null; tb = c.to ? c.to.getValue(0) : null; } catch(e) {}
    if (fb && tb && !(fb.x===tb.x && fb.y===tb.y && fb.z===tb.z)) {
      const ep = app.emitters[emitterIdx].transform || { x:0,y:0,z:0 };
      if (p.localPos.x < ep.x+Math.min(fb.x,tb.x) || p.localPos.x > ep.x+Math.max(fb.x,tb.x) ||
          p.localPos.y < ep.y+Math.min(fb.y,tb.y) || p.localPos.y > ep.y+Math.max(fb.y,tb.y) ||
          p.localPos.z < ep.z+Math.min(fb.z,tb.z) || p.localPos.z > ep.z+Math.max(fb.z,tb.z)) {
        p.localPos.x = 1e9; p.localPos.y = 1e9; p.localPos.z = 1e9;
      }
    }
  }
}

function updateParticles(dt, cfg, emitterIdx, wholeTicks) {
  const particles = getEmitterParticles(emitterIdx);
  let died = 0;
  if (wholeTicks < 1) return; // not enough time elapsed for a tick
  const tickDur = 1 / 20;

  // Precompute emitter space transform once per frame for Local-space particles
  const emitter = app.emitters[emitterIdx];
  const localSpaceTransform = getEmitterTransformMatrix(emitter);
  const localSpaceM3 = _spaceM3.setFromMatrix4(localSpaceTransform);
  const localSpaceInvM3 = _spaceInvM3.copy(localSpaceM3).invert();

  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    if (p._delay > 0) {
      p._delay -= wholeTicks * tickDur;
      continue;
    }

    // Step 1: age++ and check death (native: per-tick loop)
    if (p._ageTicks === undefined) p._ageTicks = 0;
    const lifetimeTicks = Math.round(p.lifetime * 20);
    // Match native: Birth event at age==0
    if (p._ageTicks === 0 && !p._birthTriggered) {
      p._birthTriggered = true;
      triggerSubEmitters(cfg.subEmitters, 'Birth', p, emitterIdx);
    }
    let stepDied = false;
    let tickJustAdvanced = false;
    for (let step = 0; step < wholeTicks; step++) {
      // Save origin BEFORE updating so render interpolation is smooth across the whole tick.
      p.localXo = p.localPos.x;
      p.localYo = p.localPos.y;
      p.localZo = p.localPos.z;
      p.sizeXo = p.size ? p.size.x : 0.1;
      p.sizeYo = p.size ? p.size.y : 0.1;
      p.sizeZo = p.size ? p.size.z : 0.1;
      p.rotationXo = p.rotation ? p.rotation.x : 0;
      p.rotationYo = p.rotation ? p.rotation.y : 0;
      p.rotationZo = p.rotation ? p.rotation.z : 0;
      p.ao = p.color !== undefined ? ((p.color >>> 24) & 0xff) / 255 : 1;
      p.colorRo = p.color !== undefined ? ((p.color >> 16) & 0xff) / 255 : 1;
      p.colorGo = p.color !== undefined ? ((p.color >> 8) & 0xff) / 255 : 1;
      p.colorBo = p.color !== undefined ? (p.color & 0xff) / 255 : 1;
      tickJustAdvanced = true;

      p._ageTicks += 1;
      p.age += 1 / 20;
      if (p._ageTicks >= lifetimeTicks) {
        died++;
        triggerSubEmitters(cfg.subEmitters, 'Death', p, emitterIdx);
        // Handle trail dieWithParticles (native: dieWhenAllTailsRemoved = !dieWithParticles)
        // Use !dieWithParticles instead of === false because NBT may store 0/1 instead of false/true.
        if (p._trailSegments && p._trailSegments.length > 0 && cfg.trails && !cfg.trails.dieWithParticles) {
          if (!orphanedTrails.has(emitterIdx)) orphanedTrails.set(emitterIdx, []);
          orphanedTrails.get(emitterIdx).push({
            segs: p._trailSegments,
            lastT: p._t || 1,
            color: p.color
          });
        }
        particles.splice(i, 1);
        stepDied = true;
        break;
      }

      // Step 3: update() — match native: one update() per tick.
      // Back-fill missing M3 matrices for World-space particles created by older code/sub-emitters.
      if (p._simSpace !== 'Local') {
        if (!p._initialTransform) p._initialTransform = new THREE.Matrix4();
        if (!p._initialTransformM3) p._initialTransformM3 = new THREE.Matrix3().setFromMatrix4(p._initialTransform);
        if (!p._initialTransformInvM3) p._initialTransformInvM3 = p._initialTransformM3.clone().invert();
      }
      const spaceTransform = p._simSpace === 'Local' ? localSpaceTransform : p._initialTransform;
      const spaceM3 = p._simSpace === 'Local' ? localSpaceM3 : p._initialTransformM3;
      const spaceInvM3 = p._simSpace === 'Local' ? localSpaceInvM3 : p._initialTransformInvM3;
      updateSingleParticle(p, 1 / 20, cfg, emitterIdx, spaceTransform, spaceM3, spaceInvM3);

      // Native: removedWhenCollided → remove particle + trigger Death event after collision
      if (p._removeOnCollision) {
        triggerSubEmitters(cfg.subEmitters, 'Death', p, emitterIdx);
        if (p._trailSegments && p._trailSegments.length > 0 && cfg.trails && !cfg.trails.dieWithParticles) {
          if (!orphanedTrails.has(emitterIdx)) orphanedTrails.set(emitterIdx, []);
          orphanedTrails.get(emitterIdx).push({ segs: p._trailSegments, lastT: p._t || 1, color: p.color });
        }
        particles.splice(i, 1);
        stepDied = true;
        break;
      }

      // Step 4: SubEmitter Tick events (native: Tick fires AFTER update())
      if (cfg.subEmitters && cfg.subEmitters.enable) {
        if (p._subTick === undefined) p._subTick = 0;
        p._subTick += 1;
        for (const se of cfg.subEmitters.emitters) {
          if (se.event !== 'Tick') continue;
          const interval = se.tickInterval || 1;
          if ((p._subTick % interval) === 0) {
            triggerSubEmitters(cfg.subEmitters, 'Tick', p, emitterIdx);
            break;
          }
        }
      }

      // Step 5: trail update per tick
      updateParticleTrail(p, cfg, emitterIdx);
    }
    if (stepDied) continue;

    // Cull AABB
    if (cfg.renderer && cfg.renderer.cull && cfg.renderer.cull.enable) {
      const c = cfg.renderer.cull;
      let fb = null, tb = null;
      try {
        fb = c.from ? c.from.getValue(0) : null;
        tb = c.to ? c.to.getValue(0) : null;
      } catch(e) {}
      if (fb && tb && !(fb.x===tb.x && fb.y===tb.y && fb.z===tb.z)) {
        const ep = app.emitters[emitterIdx].transform || { x: 0, y: 0, z: 0 };
        const fx = Math.min(fb.x, tb.x), fy = Math.min(fb.y, tb.y), fz = Math.min(fb.z, tb.z);
        const tx = Math.max(fb.x, tb.x), ty = Math.max(fb.y, tb.y), tz = Math.max(fb.z, tb.z);
        const inBox = p.localPos.x >= ep.x + fx && p.localPos.x <= ep.x + tx &&
                      p.localPos.y >= ep.y + fy && p.localPos.y <= ep.y + ty &&
                      p.localPos.z >= ep.z + fz && p.localPos.z <= ep.z + tz;
        if (!inBox) { p.localPos.x = 1e9; p.localPos.y = 1e9; p.localPos.z = 1e9; }
      }
    }
  }

  // Update orphaned trails (dieWithParticles=false)
  const orphans = orphanedTrails.get(emitterIdx);
  if (orphans) {
    for (let oi = orphans.length - 1; oi >= 0; oi--) {
      const segs = orphans[oi].segs;
      // Age and remove expired segments individually so the orphan is
      // cleaned up as soon as no live segments remain.
      for (let ti = segs.length - 1; ti >= 0; ti--) {
        segs[ti].age += wholeTicks * tickDur;
        if (segs[ti].age >= segs[ti].maxAge) {
          segs.splice(ti, 1);
        }
      }
      if (segs.length === 0) orphans.splice(oi, 1);
    }
  }
}

function mulColorARGB(base, mul) {
  // Match native Vector4f.mul(): both colors are (r,g,b,a) in 0-1 range, component-wise multiply
  const ba = ((base >>> 24) & 0xff) / 255, br = ((base >> 16) & 0xff) / 255, bg = ((base >> 8) & 0xff) / 255, bb = (base & 0xff) / 255;
  const ma = ((mul >>> 24) & 0xff) / 255, mr = ((mul >> 16) & 0xff) / 255, mg = ((mul >> 8) & 0xff) / 255, mb = (mul & 0xff) / 255;
  const na = Math.min(1, ba * ma), nr = Math.min(1, br * mr), ng = Math.min(1, bg * mg), nb = Math.min(1, bb * mb);
  return (Math.round(na * 255) << 24) | (Math.round(nr * 255) << 16) | (Math.round(ng * 255) << 8) | Math.round(nb * 255);
}

// Native Photon exporters sometimes write an all-zero gradient for "unset" fields.
// Treat that as the identity multiplier so trails/particles don't vanish.
function identityIfZero(c) { return c === 0 ? 0xFFFFFFFF : c; }

function triggerSubEmitters(subEmittersCfg, eventName, parentParticle, parentEmitterIdx) {
  if (!subEmittersCfg || !subEmittersCfg.enable || !subEmittersCfg.emitters || subEmittersCfg.emitters.length === 0) return;
  const pp = parentParticle;
  for (const se of subEmittersCfg.emitters) {
    // Check if this sub-emitter is enabled
    if (se._enabled === false) continue;
    if (se.event !== eventName) continue;
    const tickInterval = se.tickInterval || 1;
    if ((pp._ageTicks || 0) % tickInterval !== 0) continue;
    const prob = se.emitProbability ? se.emitProbability.getValue(pp.age / pp.lifetime, null) : 0;
    if (prob <= 0 || Math.random() > prob) continue;
    const targetName = se.emitter || '';
    const targetIdx = app.emitters.findIndex(e => e.name === targetName && e.type === 'particle');
    if (targetIdx < 0) continue;
    const targetEm = app.emitters[targetIdx];
    const tcfg = targetEm.config;
    if (!tcfg) continue;
    const spaceTransform = getSpaceTransform(pp, app.emitters[parentEmitterIdx]);
      const worldPos = new THREE.Vector3(pp.localPos.x, pp.localPos.y, pp.localPos.z).applyMatrix4(spaceTransform);
      const pos = { x: worldPos.x, y: worldPos.y, z: worldPos.z };
    const emitterT = 0;
    let lifetime = Math.max(0.05, (se.inheritLifetime ? pp.lifetime * 20 : tcfg.startLifetime.getValue(emitterT, null)) / 20);
    if (se.inheritDuration) {
      const parentCfg = app.emitters[parentEmitterIdx] && app.emitters[parentEmitterIdx].config;
      if (parentCfg && parentCfg.duration) lifetime = parentCfg.duration / 20;
    }
    const speedVal = tcfg.startSpeed.getValue(emitterT, null);
    const sizeRaw = tcfg.startSize.getValue(emitterT);
    let sx = sizeRaw.x !== undefined ? sizeRaw.x : 0.1;
    let sy = sizeRaw.y !== undefined ? sizeRaw.y : 0.1;
    let sz = sizeRaw.z !== undefined ? sizeRaw.z : 0.1;
    if (se.inheritSize && pp.initSize) { sx = pp.initSize.x || sx; sy = pp.initSize.y || sy; sz = pp.initSize.z || sz; }
    let colorVal = tcfg.startColor.getValue(emitterT, null) >>> 0;
    if (se.inheritColor && pp.initColor !== undefined) colorVal = pp.initColor >>> 0;
    // Native: sub-emitter runtime positioned at parent's world pos → initialTransform = translate(parentWorldPos)
    const spInitialTransform = new THREE.Matrix4().makeTranslation(pos.x, pos.y, pos.z);
    const spInitialM3 = new THREE.Matrix3().setFromMatrix4(spInitialTransform);
    const spInitialInvM3 = spInitialM3.clone().invert();
    const sp = {
      _simSpace: tcfg.simulationSpace || 'Local',
      _emitterBirthPos: { x: pos.x, y: pos.y, z: pos.z },
      _initialTransform: spInitialTransform,
      _initialTransformM3: spInitialM3,
      _initialTransformInvM3: spInitialInvM3,
      _initialScale: new THREE.Vector3(1,1,1),
      localPos: { x: 0, y: 0, z: 0 },
      vel: { x: 0, y: 0, z: 0 },
      color: colorVal, initColor: colorVal,
      size: { x: sx, y: sy, z: sz }, initSize: { x: sx, y: sy, z: sz },
      lifetime, age: 0, initSpeed: speedVal,
      _noiseSeed: Math.random() * 255, _delay: 0,
      rotation: { x: 0, y: 0, z: 0 }, initRotation: { x: 0, y: 0, z: 0 },
      _memRandom: {}
    };
    if (se.inheritRotation && pp.initRotation) { sp.initRotation = { ...pp.initRotation }; sp.rotation = { ...pp.rotation }; }
    // Native: shape.setupParticle(this, emitter) → shape.nextPosVel(particle, emitter, ShapeSetting.position, ShapeSetting.rotation, ShapeSetting.scale)
    // Particle localPos is relative to sub-emitter transform (positioned at parent's world pos via _initialTransform).
    // For World-space rendering (emitter-level identity transform), worldPos = localPos, so bake parent pos into localPos.
    const shapeCfg = tcfg.shape && tcfg.shape.shape ? tcfg.shape.shape : tcfg.shape;
    if (shapeCfg && shapeCfg.type) {
      const shape = createShape(shapeCfg);
      const dummyPos = { x: 0, y: 0, z: 0 };
      const dummyVel = { x: 0, y: 0, z: 0 };
      const sPos = tcfg.shape.position ? tcfg.shape.position.getValue(0) : { x: 0, y: 0, z: 0 };
      const sRot = tcfg.shape.rotation ? tcfg.shape.rotation.getValue(0) : { x: 0, y: 0, z: 0 };
      const sScl = tcfg.shape.scale ? tcfg.shape.scale.getValue(0) : { x: 1, y: 1, z: 1 };
      shape.nextPosVel(dummyPos, dummyVel,
        { x: pos.x + sPos.x, y: pos.y + sPos.y, z: pos.z + sPos.z },
        { x: sRot.x * Math.PI / 180, y: sRot.y * Math.PI / 180, z: sRot.z * Math.PI / 180 },
        { x: sScl.x, y: sScl.y, z: sScl.z });
      sp.localPos.x = dummyPos.x; sp.localPos.y = dummyPos.y; sp.localPos.z = dummyPos.z;
      sp.vel.x = dummyVel.x * speedVal; sp.vel.y = dummyVel.y * speedVal; sp.vel.z = dummyVel.z * speedVal;
    } else { sp.vel.y = speedVal; }
    const tgtParticles = getEmitterParticles(targetIdx);
    // Native: per-emitter maxParticles cap
    const tgtCfg = app.emitters[targetIdx] && app.emitters[targetIdx].config;
    const tgtMax = (tgtCfg && tgtCfg.maxParticles) ? tgtCfg.maxParticles : 2000;
    if (tgtParticles.length < tgtMax) tgtParticles.push(sp);
  }
}

// Native: Mth.lerp(partialTicks, oldValue, newValue) for smooth interpolation
function lerp(t, a, b) {
  return a + t * (b - a);
}

function setPreviewQuality(q) {
  q = Math.max(0.1, Math.min(1.0, q));
  app.previewQuality = q;
  const el = document.getElementById('qualityValue');
  if (el) el.textContent = Math.round(q * 100);
}

// Conservative bounding radius for emitter-level frustum culling.
// Must cover the shape's offset + shape radius + any velocity/drag displacement.
function getEmitterBoundingRadius(em) {
  const cfg = em && em.config;
  if (!cfg) return 1;
  let maxLife = 1, maxSpeed = 0, maxSize = 0.1;
  try {
    if (cfg.startLifetime && cfg.startLifetime.getValue) maxLife = cfg.startLifetime.getValue(0, null) / 20;
  } catch (e) {}
  try {
    if (cfg.startSpeed && cfg.startSpeed.getValue) maxSpeed = cfg.startSpeed.getValue(0, null);
  } catch (e) {}
  try {
    const sz = cfg.startSize && cfg.startSize.getValue ? cfg.startSize.getValue(0) : null;
    if (sz) {
      maxSize = Math.max(sz.x !== undefined ? sz.x : 0.1, sz.y !== undefined ? sz.y : 0.1, sz.z !== undefined ? sz.z : 0.1);
    }
  } catch (e) {}
  const sc = em.transform ? Math.max(
    em.transform.sx !== undefined ? Math.abs(em.transform.sx) : 1,
    em.transform.sy !== undefined ? Math.abs(em.transform.sy) : 1,
    em.transform.sz !== undefined ? Math.abs(em.transform.sz) : 1
  ) : 1;

  // Shape offset + shape radius. For dot/point there is no radius, but the shape position still matters.
  let shapeOffset = 0;
  let shapeRadius = 0;
  try {
    if (cfg.shape) {
      const shPos = cfg.shape.position ? cfg.shape.position.getValue(0) : { x: 0, y: 0, z: 0 };
      shapeOffset = Math.sqrt((shPos.x || 0) ** 2 + (shPos.y || 0) ** 2 + (shPos.z || 0) ** 2);
      const shScale = cfg.shape.scale ? cfg.shape.scale.getValue(0) : { x: 1, y: 1, z: 1 };
      const sh = cfg.shape.shape || cfg.shape;
      const shapeType = sh ? sh.type : 'sphere';
      let rawRadius = 0;
      if (shapeType === 'circle' || shapeType === 'sphere' || shapeType === 'cylinder' || shapeType === 'cone') {
        rawRadius = (sh.radius !== undefined ? sh.radius : 0.5);
      } else if (shapeType === 'box') {
        rawRadius = 0.5;
      }
      const maxScale = Math.max(Math.abs(shScale.x || 1), Math.abs(shScale.y || 1), Math.abs(shScale.z || 1));
      shapeRadius = rawRadius * maxScale;
    }
  } catch (e) {}

  // Orbital/angular velocity can keep particles far from the emitter origin.
  // Approximate the furthest orbit radius as shapeOffset + shapeRadius.
  const motionRadius = shapeOffset + shapeRadius;

  // Lifetime*speed = max straight-line drift; add shape size, orbit radius, size margin and padding.
  return (maxLife * Math.abs(maxSpeed) + motionRadius + maxSize) * sc + 0.5;
}

// Load texture file as data URL; works over HTTP (fetch) and file:// (XMLHttpRequest)
function loadTextureDataUrl(filePath) {
  if (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:') {
    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', filePath, true);
      xhr.responseType = 'blob';
      xhr.onload = function() {
        if (xhr.status === 200 || xhr.status === 0) {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result);
          reader.readAsDataURL(xhr.response);
        } else {
          warnOnce('loadTextureDataUrlFile:' + filePath, '[loadTextureDataUrl] file:// 协议无法加载纹理，请使用“选择资源文件夹”按钮或本地 HTTP 服务器：', filePath);
          resolve(null);
        }
      };
      xhr.onerror = () => {
        warnOnce('loadTextureDataUrlFileErr:' + filePath, '[loadTextureDataUrl] file:// 协议无法加载纹理，请使用“选择资源文件夹”按钮或本地 HTTP 服务器：', filePath);
        resolve(null);
      };
      xhr.send();
    });
  }
  return fetch(filePath).then(resp => {
    if (!resp.ok) return null;
    return resp.blob();
  }).then(blob => {
    if (!blob) return null;
    return new Promise(resolve => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    });
  }).catch(() => null);
}

// Recreate particle material with loaded texture data and replace emitter mesh material
function recreateMaterialWithTexture(idx, em, dataUrl) {
  const mm = em.config && em.config.material && em.config.material.material ? em.config.material.material : null;
  if (mm) mm._texData = dataUrl;
  const loader = new THREE.TextureLoader();
  loader.load(dataUrl, (loadedTex) => {
    setParticleTextureFilter(loadedTex);
    const oldMat = emitterMats.get(idx);
    if (!oldMat || !(oldMat.userData && oldMat.userData.isParticleMaterial)) return;
    const freshMat = createParticleMaterial({
      texture: loadedTex,
      texSrc: dataUrl,
      discardThreshold: mm ? mm.discardThreshold : 0.01,
      isCircle: false
    });
    const mesh = emitterMeshes.get(idx);
    if (mesh) {
      mesh.material = freshMat;
      mesh.visible = true;
    }
    oldMat.dispose();
    emitterMats.set(idx, freshMat);
    applyParticleMaterialSettings(em, idx);
  });
}

function renderParticles() {
  try {
  let totalParticles = 0;
  // partialTicks: fractional tick progress within current tick (native: passed from game loop).
  // app.age accumulates in tick units (dt * 20); fractional part = progress toward next tick.
  // Used for lerp interpolation (position/size/rotation/color) and curve evaluations.
  const partialTicks = app.partialTicks !== undefined ? app.partialTicks : 1.0;

  app.emitters.forEach((em, idx) => {
    if (em.type !== 'particle') return;
    const particles = getEmitterParticles(idx);
    getOrCreateEmitterParticleObjects(idx);
    const count = Math.min(particles.length, app.maxParticlesComputed);
    if (count === 0) {
      const m = emitterMeshes.get(idx); if (m) m.count = 0;
      // Still update trails so orphaned trail meshes get hidden when no
      // live particles remain. Without this the last rendered trail frame
      // stays visible forever.
      if (em.config && em.config.trails && em.config.trails.enable !== false) {
        renderParticleTrails(particles, idx);
      }
      return;
    }

    const mesh = emitterMeshes.get(idx);
    const geo = emitterGeos.get(idx);
    if (!mesh || !geo) return;

    const ren = em.config && em.config.renderer ? em.config.renderer : null;
    const rm = (ren && ren.renderMode) ? ren.renderMode : 'Billboard';
    const modeMap = {'Billboard': 0, 'Horizontal': 1, 'Vertical': 2, 'VerticalBillboard': 3, 'Model': 4, 'circle': 0};
    const modeVal = modeMap[rm] !== undefined ? modeMap[rm] : 0;

    const emSc = em.transform ? {
      x: em.transform.sx !== undefined ? em.transform.sx : 1,
      y: em.transform.sy !== undefined ? em.transform.sy : 1,
      z: em.transform.sz !== undefined ? em.transform.sz : 1
    } : { x: 1, y: 1, z: 1 };

    const alphaArr = geo.attributes.aAlpha ? geo.attributes.aAlpha.array : null;
    const colorAttr = geo.getAttribute('aInstColor');
    const rotAttr = geo.getAttribute('aRotXYZ');
    const uvAttr = geo.getAttribute('aUvOffset');
    const dummy = _dummyObj;
    const identityQuat = _identityQuat;
    const tmpPos = _tv3H;
    // All particles from the same emitter share the same space transform; compute once per emitter.
    const simSpace = em.config && em.config.simulationSpace ? em.config.simulationSpace : 'Local';
    const spaceTransform = getSpaceTransform({ _simSpace: simSpace }, em);

    // Emitter-level frustum culling: skip off-screen emitters entirely
    // Temporarily disabled for debugging the "stationary rings" issue in bloodfirering.fxproj.
    // Re-enable after confirming whether culling is the cause.
    const tr = em.transform || {};
    _cullSphere.center.set(tr.x || 0, tr.y || 0, tr.z || 0);
    _cullSphere.radius = getEmitterBoundingRadius(em);
    if (window.__enableFrustumCull === true && !_frustum.intersectsSphere(_cullSphere)) {
      mesh.count = 0;
      const tm = particleTrailMeshes.get('ptrail_' + idx);
      if (tm) { tm.visible = false; console.log('[renderParticles] hide trail emitter=' + idx, 'frustum cull'); }
      return;
    }

    for (let i = 0; i < count; i++) {
      const p = particles[i];
      let wx, wy, wz;

      // Native startDelay: particle does not exist visually until its delay elapses.
      // Emitting it early lets the simulation reserve a slot, but we must hide it
      // so it doesn't look frozen on the first frame.
      if (p._delay > 0) {
        dummy.position.set(1e9, 1e9, 1e9);
        dummy.scale.set(0.001, 0.001, 0.001);
        dummy.updateMatrix();
        mesh.instanceMatrix.array.set(dummy.matrix.elements, i * 16);
        if (alphaArr) alphaArr[i] = 0;
        if (colorAttr) {
          colorAttr.array[i * 3]     = 1;
          colorAttr.array[i * 3 + 1] = 1;
          colorAttr.array[i * 3 + 2] = 1;
        }
        if (rotAttr) {
          rotAttr.array[i * 3]     = 0;
          rotAttr.array[i * 3 + 1] = 0;
          rotAttr.array[i * 3 + 2] = 0;
        }
        if (uvAttr) {
          uvAttr.array[i * 4]     = 0;
          uvAttr.array[i * 4 + 1] = 0;
          uvAttr.array[i * 4 + 2] = 1;
          uvAttr.array[i * 4 + 3] = 1;
        }
        continue;
      }

      // Compute world position from localPos using spaceTransform (match native getWorldPos)

      // Native: Mth.lerp(partialTicks, oldValue, newValue) for smooth interpolation
      // Interpolate position (match native TileParticle.getLocalPos)
      const lx = lerp(partialTicks, p.localXo !== undefined ? p.localXo : p.localPos.x, p.localPos.x);
      const ly = lerp(partialTicks, p.localYo !== undefined ? p.localYo : p.localPos.y, p.localPos.y);
      const lz = lerp(partialTicks, p.localZo !== undefined ? p.localZo : p.localPos.z, p.localPos.z);

      // Native: getLocalPos() adds noise offset for rendering only (not physics)
      const npx = p._noisePosOffset ? p._noisePosOffset.x : 0;
      const npy = p._noisePosOffset ? p._noisePosOffset.y : 0;
      const npz = p._noisePosOffset ? p._noisePosOffset.z : 0;
      tmpPos.set(lx + npx, ly + npy, lz + npz);
      const worldPos = tmpPos.applyMatrix4(spaceTransform);
      wx = worldPos.x; wy = worldPos.y; wz = worldPos.z;
      const cullCfg = em.config && em.config.renderer ? em.config.renderer.cull : null;
      if (cullCfg && cullCfg.enable) {
        let fb2 = null, tb2 = null;
        try { fb2 = cullCfg.from ? cullCfg.from.getValue(0) : null; } catch(e) {}
        try { tb2 = cullCfg.to ? cullCfg.to.getValue(0) : null; } catch(e) {}
        if (fb2 && tb2 && !(fb2.x===tb2.x && fb2.y===tb2.y && fb2.z===tb2.z)) {
          if (wx < Math.min(fb2.x, tb2.x) || wx > Math.max(fb2.x, tb2.x) ||
              wy < Math.min(fb2.y, tb2.y) || wy > Math.max(fb2.y, tb2.y) ||
              wz < Math.min(fb2.z, tb2.z) || wz > Math.max(fb2.z, tb2.z)) {
            wx = 1e9; wy = 1e9; wz = 1e9;
          }
        }
      }

      // Interpolate size (match native TileParticle.getSize)
      const sizeX = lerp(partialTicks, p.sizeXo !== undefined ? p.sizeXo : p.size.x, p.size.x);
      const sizeY = lerp(partialTicks, p.sizeYo !== undefined ? p.sizeYo : p.size.y, p.size.y);
      const sizeZ = lerp(partialTicks, p.sizeZo !== undefined ? p.sizeZo : p.size.z, p.size.z);
      // Native: vertex.mul(size) then mul(getSpaceScale()) per-axis.
      const sx = sizeX * emSc.x * PARTICLE_SIZE_SCALE;
      const sy = sizeY * emSc.y * PARTICLE_SIZE_SCALE;
      const sz = sizeZ * emSc.z * PARTICLE_SIZE_SCALE;

      // Interpolate rotation (match native TileParticle.getRotation)
      const rotX = lerp(partialTicks, p.rotationXo !== undefined ? p.rotationXo : (p.rotation ? p.rotation.x : 0), p.rotation ? p.rotation.x : 0);
      const rotY = lerp(partialTicks, p.rotationYo !== undefined ? p.rotationYo : (p.rotation ? p.rotation.y : 0), p.rotation ? p.rotation.y : 0);
      const rotZ = lerp(partialTicks, p.rotationZo !== undefined ? p.rotationZo : (p.rotation ? p.rotation.z : 0), p.rotation ? p.rotation.z : 0);

      // Instance matrix: translation + scale. Render-mode alignment is done in the
      // vertex shader (native Photon approach), so CPU-side rotation is only needed
      // for Model mode. This avoids per-particle camera access on the CPU.
      dummy.position.set(wx, wy, wz);
      dummy.scale.set(sx, sy, sz);
      if (modeVal === 4) {
        // rotX/rotY/rotZ are already in radians (converted in updateSingleParticle)
        _tmpEuler.set(rotX, rotY, rotZ, 'XYZ');
        dummy.quaternion.setFromEuler(_tmpEuler);
      } else {
        dummy.quaternion.copy(identityQuat);
      }
      dummy.updateMatrix();
      mesh.instanceMatrix.array.set(dummy.matrix.elements, i * 16);

      // Interpolate color (match native TileParticle.getColor)
      let c = p.color !== undefined ? (p.color >>> 0) : 0xFFFFFFFF;
      // Don't override zero color — it's valid (e.g. colorOverLifetime alpha=0 at birth)
      // Only use white fallback when color is genuinely undefined
      const rNew = ((c >> 16) & 0xff) / 255;
      const gNew = ((c >> 8) & 0xff) / 255;
      const bNew = (c & 0xff) / 255;
      const aNew = ((c >>> 24) & 0xff) / 255;

      const rOld = p.colorRo !== undefined ? p.colorRo : rNew;
      const gOld = p.colorGo !== undefined ? p.colorGo : gNew;
      const bOld = p.colorBo !== undefined ? p.colorBo : bNew;
      const aOld = p.ao !== undefined ? p.ao : aNew;

      const r = lerp(partialTicks, rOld, rNew);
      const g = lerp(partialTicks, gOld, gNew);
      const b = lerp(partialTicks, bOld, bNew);
      const a = lerp(partialTicks, aOld, aNew);

      // Multiply by emitter color (match native: emitterColor.mul(r,g,b,a))
      const er = em.rCol !== undefined ? em.rCol : 1;
      const eg = em.gCol !== undefined ? em.gCol : 1;
      const eb = em.bCol !== undefined ? em.bCol : 1;
      const ea = em.alpha !== undefined ? em.alpha : 1;
      // Use custom aInstColor attribute (more stable than Three.js instanceColor)
      const finalR = Math.max(0, Math.min(1, r * er));
      const finalG = Math.max(0, Math.min(1, g * eg));
      const finalB = Math.max(0, Math.min(1, b * eb));
      if (colorAttr) {
        colorAttr.array[i * 3]     = finalR;
        colorAttr.array[i * 3 + 1] = finalG;
        colorAttr.array[i * 3 + 2] = finalB;
      }
      // Update alpha via custom aAlpha attribute
      if (alphaArr) alphaArr[i] = Math.max(0, Math.min(1, a * ea));
      // Pass 3-axis rotation to shader (matching native rotateXYZ order)
      if (rotAttr) {
        rotAttr.array[i * 3]     = rotX;
        rotAttr.array[i * 3 + 1] = rotY;
        rotAttr.array[i * 3 + 2] = rotZ;
      }
      // UV animation offset (native: getRealUVs)
      if (uvAttr) {
        const uvo = p._uvOffset || { x: 0, y: 0 };
        const uvt = p._uvTile || { x: 1, y: 1 };
        uvAttr.array[i * 4]     = uvo.x;
        uvAttr.array[i * 4 + 1] = uvo.y;
        uvAttr.array[i * 4 + 2] = uvt.x;
        uvAttr.array[i * 4 + 3] = uvt.y;
      }
    }

    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    if (alphaArr) geo.attributes.aAlpha.needsUpdate = true;
    if (geo.attributes.aInstColor) geo.attributes.aInstColor.needsUpdate = true;
    if (geo.attributes.aRotXYZ) geo.attributes.aRotXYZ.needsUpdate = true;
    if (geo.attributes.aUvOffset) geo.attributes.aUvOffset.needsUpdate = true;

    const mat = emitterMats.get(idx);
    if (mat) {
      applyParticleMaterialSettings(em, idx);
      // Update uRenderMode for MeshBasicMaterial (CustomShaderMaterial handles its own)
      if (!(mat.userData && mat.userData.isCustomShaderMaterial) && mat.uniforms && mat.uniforms.uRenderMode) {
        mat.uniforms.uRenderMode.value = modeVal;
      }
      // CustomShaderMaterial: update uniforms from NBT uniformTag each frame
      // (matches native CustomShaderMaterial.setupUniform() per-frame behavior)
      if (mat.userData && mat.userData.isCustomShaderMaterial && mat.uniforms) {
        const mm = em.config && em.config.material && em.config.material.material ? em.config.material.material : null;
        if (mm && mm.uniformTag && mm.uniformTag.uniforms) {
          applyNBTUniforms(mat.uniforms, mm.uniformTag.uniforms, { Radius: 'uRadius', DiscardThreshold: 'uDiscardThreshold' });
        }
      }
      const mm = em.config && em.config.material && em.config.material.material ? em.config.material.material : null;
      // Texture update for MeshBasicMaterial (only if texture wasn't available at creation time)
      if (mat.map && !mat._texLoadAttempted) {
        const texPath = (mm && mm.texture) || '';
        mat._texLoadAttempted = true;
        if (texPath && (texPath.startsWith('photon:') || texPath.startsWith('ldlib:'))) {
          // Try INLINE_TEXTURES first
          if (typeof INLINE_TEXTURES !== 'undefined' && INLINE_TEXTURES[texPath]) {
            recreateMaterialWithTexture(idx, em, INLINE_TEXTURES[texPath]);
          } else {
            // Try load texture data from server or local file://
            let filePath;
            if (texPath.startsWith('ldlib:')) {
              filePath = 'ldlib/assets/ldlib/' + texPath.substring(6);
            } else {
              filePath = 'assets/photon/' + texPath.substring(7);
            }
            loadTextureDataUrl(filePath).then(dataUrl => {
              if (dataUrl) recreateMaterialWithTexture(idx, em, dataUrl);
            });
          }
        }
      }
      if (em.config.renderer && em.config.renderer.layer) {
        const layer = em.config.renderer.layer;
        mesh.renderOrder = layer === 'Translucent' ? 1 : 0;
      }
    }
    // Render per-particle trails
    if (em.config && em.config.trails && em.config.trails.enable !== false) {
      renderParticleTrails(particles, idx);
    }

    // Lights (native LightOverLifetimeSetting) - brightness modulation only, no Three.js lights
    // Brightness is applied per-particle in the color update loop above.

    totalParticles += count;
  });
  } catch (e) {
    warnOnce('renderParticlesError:' + e.message, '[renderParticles] error:', e.message, e.stack);
  }
}

// Render trails attached to individual particles
const particleTrailMeshes = new Map();
// Orphaned trails: trails whose parent particle died but dieWithParticles=false
// Map: emitterIdx -> [{ segs, lastT, color }]
const orphanedTrails = new Map();
function renderParticleTrails(particles, emitterIdx) {
  const em = app.emitters[emitterIdx];
  const cfg = em && em.config ? em.config : {};
  const trCfg = cfg.trails || {};

  const meshKey = 'ptrail_' + emitterIdx;
  let mesh = particleTrailMeshes.get(meshKey);

  // Collect per-particle trail segment arrays with particle reference
  // Each entry: { segs, particleT, particleColor }
  const particleSegs = [];
  for (const p of particles) {
    if (p._trailSegments && p._trailSegments.length >= 2) {
      particleSegs.push({ segs: p._trailSegments, particleT: p._t || 0, particle: p });
    }
  }
  // Include orphaned trails (dieWithParticles=false)
  const orphans = orphanedTrails.get(emitterIdx);
  if (orphans) {
    for (const orphan of orphans) {
      if (orphan.segs.length >= 2) {
        particleSegs.push({ segs: orphan.segs, particleT: orphan.lastT || 1, particle: null });
      }
    }
  }

  if (particleSegs.length === 0) {
    if (mesh) mesh.visible = false;
    return;
  }

  if (!mesh) {
    const geo = new THREE.BufferGeometry();
    const mat = createTrailShaderMaterial();
    mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    scene.add(mesh);
    particleTrailMeshes.set(meshKey, mesh);
  }
  mesh.visible = true;

  // Apply trail-specific material settings each frame
  const mat = mesh.material;
  const trMat = trCfg.material || {};
  const trMm = trMat.material || {};
  const bm = trMat.blendMode || {};

  // Texture (fallback to circle sprite for native photon:circle trail shader)
  const texPath = resolveTrailTexturePath(trMm);
  let texData = trMm._texData || '';
  if (!texData && appResources && appResources.textures) {
    const match = appResources.textures.find(t => t.path === texPath);
    if (match && match.data) texData = match.data;
  }
  if (texData) {
    const expectedSrc = texData;
    const currentSrc = mat._currentTexSrc || '';
    if (expectedSrc !== currentSrc) {
      const newTex = new THREE.TextureLoader().load(texData);
      setParticleTextureFilter(newTex);
      if (mat.uniforms && mat.uniforms.uTexture) {
        if (mat.uniforms.uTexture.value) mat.uniforms.uTexture.value.dispose();
        mat.uniforms.uTexture.value = newTex;
      }
      if (mat.uniforms && mat.uniforms.uHasTexture) {
        mat.uniforms.uHasTexture.value = 1.0;
      }
      mat._currentTexSrc = expectedSrc;
    }
  }

  // Blend mode
  let newBlending, newTransparent, newBlendSrc, newBlendDst, newBlendEquation;
  if (bm.enableBlend === false) {
    newBlending = THREE.NoBlending;
    newTransparent = false;
  } else {
    newTransparent = true;
    newBlending = THREE.CustomBlending;
    const factorMap = {
      'ZERO': THREE.ZeroFactor, 'Zero': THREE.ZeroFactor,
      'ONE': THREE.OneFactor, 'One': THREE.OneFactor,
      'SRC_COLOR': THREE.SrcColorFactor, 'SourceColor': THREE.SrcColorFactor,
      'ONE_MINUS_SRC_COLOR': THREE.OneMinusSrcColorFactor, 'OneMinusSourceColor': THREE.OneMinusSrcColorFactor,
      'SRC_ALPHA': THREE.SrcAlphaFactor, 'SourceAlpha': THREE.SrcAlphaFactor,
      'ONE_MINUS_SRC_ALPHA': THREE.OneMinusSrcAlphaFactor, 'OneMinusSourceAlpha': THREE.OneMinusSrcAlphaFactor,
      'DST_COLOR': THREE.DstColorFactor, 'DestinationColor': THREE.DstColorFactor,
      'ONE_MINUS_DST_COLOR': THREE.OneMinusDstColorFactor, 'OneMinusDestinationColor': THREE.OneMinusDstColorFactor,
      'DST_ALPHA': THREE.DstAlphaFactor, 'DestinationAlpha': THREE.DstAlphaFactor,
      'ONE_MINUS_DST_ALPHA': THREE.OneMinusDstAlphaFactor, 'OneMinusDestinationAlpha': THREE.OneMinusDstAlphaFactor
    };
    newBlendSrc = factorMap[bm.src] || THREE.SrcAlphaFactor;
    newBlendDst = factorMap[bm.dst] || THREE.OneMinusSrcAlphaFactor;
    const eqMap = { 'ADD': THREE.AddEquation, 'Add': THREE.AddEquation, 'SUBTRACT': THREE.SubtractEquation, 'Subtract': THREE.SubtractEquation, 'REVERSE_SUBTRACT': THREE.ReverseSubtractEquation, 'ReverseSubtract': THREE.ReverseSubtractEquation, 'MIN': THREE.MinEquation, 'Min': THREE.MinEquation, 'MAX': THREE.MaxEquation, 'Max': THREE.MaxEquation };
    newBlendEquation = eqMap[bm.op] || eqMap[bm.blendFunc] || THREE.AddEquation;
  }
  const newDepthWrite = trMat.depthMask === true;
  const newDepthTest = trMat.depthTest !== false;
  const newSide = trMat.cull === true ? THREE.FrontSide : THREE.DoubleSide;

  mat.blending = newBlending;
  mat.transparent = newTransparent;
  mat.depthWrite = newDepthWrite;
  mat.depthTest = newDepthTest;
  mat.side = newSide;
  if (newBlending === THREE.CustomBlending) {
    mat.blendSrc = newBlendSrc;
    mat.blendDst = newBlendDst;
    mat.blendEquation = newBlendEquation;
  }
  mat.needsUpdate = true;

  // Renderer settings (renderOrder from layer)
  const trRen = trCfg.renderer || {};
  if (trRen.layer) {
    mesh.renderOrder = trRen.layer === 'Translucent' ? 1 : 0;
  }

  const vertices = [];
  const colors = [];
  const uvs = [];
  const indices = [];
  const cameraPos = camera.position;

  let vi = 0;
  const trConfig = trCfg.config || {};
  const widthOverTrail = trConfig.widthOverTrail;
  const colorOverTrail = trConfig.colorOverTrail;
  const colorOverLifetime = trCfg.colorOverLifetime;
  const uvMode = trConfig.uvMode || 'Stretch';
  // Always smooth particle trails to match native Photon rendering.
  // The config flag is kept for backward compatibility but defaults to on.
  const smoothInterp = trConfig.smoothInterpolation !== false;
  const smoothDist = Math.max(trConfig.minVertexDistance || 0.05, 0.05);

  for (const entry of particleSegs) {
    const segs = entry.segs;
    const particleT = entry.particleT;
    const particle = entry.particle;
    if (segs.length < 2) continue;

    // Fix 1: Evaluate colorOverLifetime at particle.t (native: colorOverLifetime.get(particle.getT(t), ...))
    // Native getT(partialTicks) = min(1, t + partialTicks/lifetime) — advance t by fractional tick progress
    let colLifetimeMul = 0xFFFFFFFF;
    if (colorOverLifetime) {
      const pt = app.partialTicks !== undefined ? app.partialTicks : 1.0;
      const lifetime = particle ? (particle.lifetime || 100) : 100;
      const renderT = Math.min(1, particleT + pt / lifetime);
      if (typeof colorOverLifetime.getValue === 'function') {
        // Legacy or direct NumberFunction
        colLifetimeMul = identityIfZero(colorOverLifetime.getValue(renderT, null) >>> 0);
      } else if (typeof colorOverLifetime.getColor === 'function') {
        // ColorOverLifetimeSetting wrapper
        colLifetimeMul = identityIfZero(colorOverLifetime.getColor({ t: renderT }) >>> 0);
      } else if (colorOverLifetime.color && typeof colorOverLifetime.color.getValue === 'function') {
        // ColorOverLifetimeSetting with .color NumberFunction
        colLifetimeMul = identityIfZero(colorOverLifetime.color.getValue(renderT, null) >>> 0);
      }
    }

    // Fix 4: Push head position (particle's current world pos) as temporary last vertex
    let renderSegs = segs;
    let headPushed = false;
    if (particle) {
      const emitter = app.emitters[emitterIdx];
      const spaceTransform = getSpaceTransform(particle, emitter);
      const headPos = new THREE.Vector3(particle.localPos.x, particle.localPos.y, particle.localPos.z).applyMatrix4(spaceTransform);
      const lastSeg = segs[segs.length - 1];
      if (!lastSeg || headPos.distanceTo(lastSeg.pos) > 0.001) {
        // Native: Tail headTail = new Tail(headPos, 100) — high lifetime so it doesn't get culled
        renderSegs = segs.concat([{ pos: headPos, age: 0, maxAge: 999, color: lastSeg ? lastSeg.color : 0xFFFFFFFF, width: lastSeg ? lastSeg.width : 0.1 }]);
        headPushed = true;
      }
    }

    // Fix 5: Catmull-Rom smooth interpolation
    if (smoothInterp && renderSegs.length > 2) {
      renderSegs = generateSmoothPath(renderSegs, smoothDist);
    }

    const segCount = renderSegs.length;
    if (segCount < 2) continue;

    // Fix 3: Normal averaging — track lastNormal across segments
    let lastNormal = null;

    for (let i = 0; i < segCount - 1; i++) {
      const curr = renderSegs[i];
      const next = renderSegs[i + 1];

      // Fix 2: Hard alpha cutoff — skip dead segments (native: lifeTime[i] - partialTicks <= 0)
      // Editor stores age/maxAge in seconds; partialTicks is tick fraction → convert to seconds.
      const ptSec = (app.partialTicks !== undefined ? app.partialTicks : 1.0) / 20;
      if (curr.age + ptSec >= curr.maxAge || next.age + ptSec >= next.maxAge) continue;

      const vec = new THREE.Vector3().subVectors(next.pos, curr.pos);
      const toCamera = new THREE.Vector3().subVectors(curr.pos, cameraPos);
      let normal = new THREE.Vector3().crossVectors(vec, toCamera).normalize();
      if (normal.lengthSq() < 0.001) normal = new THREE.Vector3(0, 1, 0);

      if (lastNormal === null) lastNormal = normal.clone();
      // Native: avgNormal = (lastNormal + normal) / 2
      const avgNormal = new THREE.Vector3().addVectors(lastNormal, normal).multiplyScalar(0.5).normalize();

      // Width: apply widthOverTrail curve (native: widthOverTrail.get(t, ...))
      const trailT = i / Math.max(segCount - 1, 1);
      const widthScale = widthOverTrail && typeof widthOverTrail.getValue === 'function'
        ? widthOverTrail.getValue(trailT, null) : 1;
      // Fix 2: No lifeRatio fade — native uses direct width, no age-based shrink
      const halfWidth = (curr.width || 0.1) * 0.5 * widthScale;
      const up = new THREE.Vector3().copy(avgNormal).multiplyScalar(halfWidth);
      const down = new THREE.Vector3().copy(avgNormal).multiplyScalar(-halfWidth);

      // Color: base * colorOverLifetime * colorOverTrail (native pipeline)
      const cotMul = colorOverTrail && typeof colorOverTrail.getValue === 'function'
        ? identityIfZero(colorOverTrail.getValue(trailT, null) >>> 0) : 0xFFFFFFFF;
      const c = mulColorARGB(mulColorARGB(curr.color, colLifetimeMul), cotMul);
      const cr = ((c >> 16) & 0xff) / 255;
      const cg = ((c >> 8) & 0xff) / 255;
      const cb = (c & 0xff) / 255;
      const ca = ((c >>> 24) & 0xff) / 255;

      // Next segment's values
      const nextTrailT = (i + 1) / Math.max(segCount - 1, 1);
      const ncotMul = colorOverTrail && typeof colorOverTrail.getValue === 'function'
        ? identityIfZero(colorOverTrail.getValue(nextTrailT, null) >>> 0) : 0xFFFFFFFF;
      const nc = mulColorARGB(mulColorARGB(next.color, colLifetimeMul), ncotMul);
      const ncr = ((nc >> 16) & 0xff) / 255;
      const ncg = ((nc >> 8) & 0xff) / 255;
      const ncb = (nc & 0xff) / 255;
      const nca = ((nc >>> 24) & 0xff) / 255;

      const v0 = new THREE.Vector3().copy(curr.pos).add(up);
      const v1 = new THREE.Vector3().copy(curr.pos).add(down);
      const v2 = new THREE.Vector3().copy(next.pos).add(up);
      const v3 = new THREE.Vector3().copy(next.pos).add(down);

      vertices.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z, v3.x, v3.y, v3.z);
      colors.push(cr, cg, cb, ca, cr, cg, cb, ca, ncr, ncg, ncb, nca, ncr, ncg, ncb, nca);

      // Fix 8: UV mode — Stretch vs Tile
      if (uvMode === 'Tile') {
        // Native Tile: each segment gets full 0-1 UV
        uvs.push(0, 1, 0, 0, 1, 1, 1, 0);
      } else {
        // Stretch: U stretches along trail length
        const uCurr = i / (segCount - 1);
        const uNext = (i + 1) / (segCount - 1);
        uvs.push(uCurr, 1, uCurr, 0, uNext, 1, uNext, 0);
      }
      indices.push(vi, vi + 1, vi + 2, vi + 1, vi + 3, vi + 2);
      vi += 4;

      lastNormal = normal.clone();
    }
    // Head push cleanup: native removes the temporary head tail after render
    // (no-op here since renderSegs is a local array)
  }

  const geo = mesh.geometry;
  geo.deleteAttribute('aInstColor');
  geo.deleteAttribute('aAlpha');
  geo.deleteAttribute('aUv');
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.attributes.position.needsUpdate = true;
  geo.attributes.color.needsUpdate = true;
  geo.attributes.uv.needsUpdate = true;
  // Re-show the mesh in case it was hidden by a previous empty-segment frame
  mesh.visible = true;
}

// Debug helper: inspect a trail mesh's geometry/material state
window.debugTrailMesh = function(emitterIdx) {
  const meshKey = 'ptrail_' + emitterIdx;
  const mesh = particleTrailMeshes.get(meshKey);
  const em = app.emitters[emitterIdx];
  if (!mesh) { console.log('debugTrailMesh: no mesh for emitter', emitterIdx, 'em.visible=', em ? em.visible : 'no emitter'); return; }
  const geo = mesh.geometry;
  const mat = mesh.material;
  const pos = geo.attributes.position;
  const col = geo.attributes.color;
  console.log('debugTrailMesh emitter=' + emitterIdx, 'em.visible=' + (em ? em.visible : '?'), 'mesh.visible=' + mesh.visible, 'inScene=' + (mesh.parent === scene), 'renderOrder=' + mesh.renderOrder);
  console.log('  material: uHasTexture=' + (mat.uniforms.uHasTexture ? mat.uniforms.uHasTexture.value : '?'), 'uTexture=' + (mat.uniforms.uTexture ? (mat.uniforms.uTexture.value ? 'set' : 'null') : '?'));
  console.log('  material: blending=' + mat.blending, 'transparent=' + mat.transparent, 'depthWrite=' + mat.depthWrite, 'depthTest=' + mat.depthTest, 'side=' + mat.side);
  if (pos && pos.count > 0) {
    const box = new THREE.Box3();
    for (let i = 0; i < pos.count; i++) {
      box.expandByPoint(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)));
    }
    console.log('  bounds:', box.min.toArray().map(v => v.toFixed(2)), box.max.toArray().map(v => v.toFixed(2)));
    console.log('  first vertex pos:', pos.getX(0).toFixed(3), pos.getY(0).toFixed(3), pos.getZ(0).toFixed(3));
    if (col) console.log('  first vertex color rgba:', col.getX(0).toFixed(3), col.getY(0).toFixed(3), col.getZ(0).toFixed(3), col.getW(0).toFixed(3));
    console.log('  vertex count:', pos.count);
  } else {
    console.log('  no position attribute');
  }
};

// Fix 5: Catmull-Rom smooth interpolation (native: TrailParticle.generateSmoothPath)
function catmullRomInterpolate(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return new THREE.Vector3(
    0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    0.5 * (2 * p1.z + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3)
  );
}

function generateSmoothPath(vertices, distance) {
  if (vertices.length <= 2) return vertices;
  const smoothPath = [];
  // Target segment length after subdivision. Smaller than minVertexDistance so
  // the ribbon approximates the spline smoothly without generating too many verts.
  const targetStep = Math.max(distance * 0.25, 0.008);

  for (let i = 0; i < vertices.length - 1; i++) {
    const curr = vertices[i];
    const next = vertices[i + 1];
    const segLen = curr.pos.distanceTo(next.pos);
    smoothPath.push(curr);

    if (segLen < 0.0001) continue;

    const steps = Math.max(1, Math.min(16, Math.floor(segLen / targetStep)));
    const p0 = vertices[Math.max(i - 1, 0)].pos;
    const p1 = curr.pos;
    const p2 = next.pos;
    const p3 = vertices[Math.min(i + 2, vertices.length - 1)].pos;
    for (let j = 1; j < steps; j++) {
      const t = j / steps;
      const interpPos = catmullRomInterpolate(p0, p1, p2, p3, t);
      // Interpolate age / width linearly; color is kept from the starting point
      // (the render loop already applies colorOverTrail/widthOverTrail per t).
      smoothPath.push({
        pos: interpPos,
        age: curr.age + (next.age - curr.age) * t,
        maxAge: curr.maxAge,
        color: curr.color,
        width: curr.width + (next.width - curr.width) * t
      });
    }
  }
  smoothPath.push(vertices[vertices.length - 1]);
  return smoothPath;
}

function renderBeam(emitter) {
  const oldMesh = scene.getObjectByName('beamMesh');
  if (oldMesh) { scene.remove(oldMesh); }

  const tr = emitter.transform;
  const cfg = emitter.config;
  const from = new THREE.Vector3(tr.x, tr.y, tr.z);
  const end = cfg.end || { x: 3, y: 0, z: 0 };
  // Match native BeamParticle: end = from + localToWorldMatrix().transformDirection(config.getEnd())
  const to = new THREE.Vector3(tr.x + end.x, tr.y + end.y, tr.z + end.z);

  // Calculate beam direction and camera-relative normal (match native)
  const cameraPos = camera.position;
  const direction = new THREE.Vector3().subVectors(to, from);
  const toO = new THREE.Vector3().subVectors(from, cameraPos);
  const n = new THREE.Vector3().crossVectors(toO, direction).normalize();

  // Get real width and color (match native getRealWidth/getRealColor)
  const emitterT = (cfg.duration || 100) > 0 ? (Math.min(app.age, cfg.duration || 100) / (cfg.duration || 100)) : 0;
  const beamHeight = cfg.width ? cfg.width.getValue(emitterT, null) : 0.2;
  const emitOffset = cfg.emitRate ? cfg.emitRate.getValue(emitterT, null) : 0;
  n.multiplyScalar(beamHeight);

  // Get UVs
  let u0 = -emitOffset, u1 = 1 - emitOffset, v0 = 0, v1 = 1;
  if (cfg.uvAnimation && cfg.uvAnimation.enable) {
    const uva = cfg.uvAnimation;
    const tx = uva.tiles.a || 1, ty = uva.tiles.b || 1;
    const animMode = uva.animation || 'WholeSheet';
    const cycle = uva.cycle || 1;
    const frameOverTime = uva.frameOverTime ? uva.frameOverTime.getValue(emitterT, () => Math.random()) : 0;
    const startFrame = uva.startFrame ? uva.startFrame.getValue(emitterT, () => Math.random()) : 0;
    let currentFrame = startFrame + cycle * frameOverTime;
    let col, row;
    if (animMode === 'SingleRow') {
      col = Math.floor(currentFrame) % tx;
      row = Math.floor(Math.random() * ty);
    } else {
      col = Math.floor(currentFrame) % tx;
      row = Math.floor(currentFrame / tx);
      col = Math.min(col, tx - 1); row = Math.min(row, ty - 1);
    }
    col = Math.max(0, col); row = Math.max(0, row);
    const cellU = col / tx, cellV = row / ty;
    const cellW = 1 / tx, cellH = 1 / ty;
    u0 = cellU + cellW * u0;
    u1 = cellU + cellW * u1;
    v0 = cellV + cellH * v0;
    v1 = cellV + cellH * v1;
  }

  // Get color
  let colorVal = cfg.color ? cfg.color.getValue(emitterT, null) : 0xFFFFFFFF;
  const r = ((colorVal >> 16) & 0xff) / 255;
  const g = ((colorVal >> 8) & 0xff) / 255;
  const b = (colorVal & 0xff) / 255;
  const a = ((colorVal >>> 24) & 0xff) / 255;

  // Build quad vertices (match native BeamParticle.render)
  const p0 = new THREE.Vector3().copy(from).add(n);
  const p1 = new THREE.Vector3().copy(from).add(n.clone().negate());
  const p3 = new THREE.Vector3().copy(to).add(n);
  const p4 = new THREE.Vector3().copy(to).add(n.clone().negate());

  const positions = new Float32Array([
    p1.x, p1.y, p1.z,  // bottom-left
    p0.x, p0.y, p0.z,  // top-left
    p4.x, p4.y, p4.z,  // bottom-right
    p3.x, p3.y, p3.z,  // top-right
  ]);
  const uvArray = new Float32Array([
    u0, v0,
    u0, v1,
    u1, v0,
    u1, v1,
  ]);
  const colors = new Float32Array([
    r, g, b, a,
    r, g, b, a,
    r, g, b, a,
    r, g, b, a,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvArray, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  geo.setIndex(new Uint16Array([0, 1, 2, 1, 3, 2]));

  // Material from config
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  if (cfg.material) {
    const m = cfg.material;
    if (m.cull) mat.side = THREE.FrontSide;
    if (m.depthTest !== undefined) mat.depthTest = m.depthTest;
    if (m.depthMask !== undefined) mat.depthWrite = !m.depthMask;
    const bm = m.blendMode;
    if (bm && !bm.enableBlend) {
      mat.blending = THREE.NoBlending;
      mat.transparent = false;
    }
  }

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'beamMesh';
  scene.add(mesh);
}

// Trail rendering — supports both particle.trails (sub-trail) and trail emitter type
const trailData = new Map();
function getTrailData(emitterIdx) {
  if (!trailData.has(emitterIdx)) {
    trailData.set(emitterIdx, { segments: [], lastPos: null });
  }
  return trailData.get(emitterIdx);
}

// Generate smooth path for trail emitter type (segments use lifeTime + rgba color)
function generateSmoothPathEmitter(rawSegments, minVertexDistance) {
  if (rawSegments.length <= 2) return rawSegments.map(s => ({ ...s }));
  const smooth = [];
  const targetStep = Math.max(minVertexDistance * 0.25, 0.008);

  for (let i = 0; i < rawSegments.length - 1; i++) {
    const curr = rawSegments[i];
    const next = rawSegments[i + 1];
    const segLen = curr.pos.distanceTo(next.pos);
    smooth.push({ ...curr });

    if (segLen < 0.0001) continue;

    const steps = Math.max(1, Math.min(16, Math.floor(segLen / targetStep)));
    const p0 = rawSegments[Math.max(i - 1, 0)].pos;
    const p1 = curr.pos;
    const p2 = next.pos;
    const p3 = rawSegments[Math.min(i + 2, rawSegments.length - 1)].pos;
    for (let j = 1; j < steps; j++) {
      const t = j / steps;
      const interpPos = catmullRomInterpolate(p0, p1, p2, p3, t);
      smooth.push({
        pos: interpPos,
        lifeTime: curr.lifeTime,
        color: curr.color,
        width: curr.width + (next.width - curr.width) * t
      });
    }
  }
  smooth.push({ ...rawSegments[rawSegments.length - 1] });
  return smooth;
}

// Update trail for particle emitter (sub-trails attached to particles)
function updateTrail(emitter, dt, emitterIdx) {
  const idx = emitterIdx !== undefined ? emitterIdx : app.selectedIdx;
  const data = getTrailData(idx);
  const cfg = emitter.config;
  const trCfg = cfg.trails;
  if (!trCfg || !trCfg.enable) { data.segments.length = 0; return; }
  if (trCfg.dieWithParticles) {
    const particles = getEmitterParticles(idx);
    if (particles.length === 0) { data.segments.length = 0; data.lastPos = null; }
  }
  const tr = emitter.transform;
  const currentPos = new THREE.Vector3(tr.x, tr.y, tr.z);
  if (data.lastPos) {
    const dist = currentPos.distanceTo(data.lastPos);
    const minDist = trCfg.config ? (trCfg.config.minVertexDistance || 0.05) : 0.05;
    if (dist >= minDist) {
      const ratio = trCfg.ratio !== undefined ? trCfg.ratio : 1;
      if (Math.random() < ratio) {
        let lifeSec = trCfg.lifetime ? (typeof trCfg.lifetime.getValue === 'function' ? trCfg.lifetime.getValue(0, null) : trCfg.lifetime) : 1;
        if (trCfg.sizeAffectsLifetime) {
          const particles = getEmitterParticles(idx);
          if (particles.length > 0) {
            const avgSz = particles.reduce((s, p) => s + Math.max(p.size.x || 0.1, p.size.y || 0.1, p.size.z || 0.1), 0) / particles.length;
            lifeSec *= avgSz;
          }
        }
        lifeSec = Math.max(0.05, lifeSec);
        let segColor = 0xFFFFFFFF;
        let segWidth = trCfg.config && trCfg.config.widthOverTrail ? getConstVal(trCfg.config.widthOverTrail) : 0.2;
        if (trCfg.inheritParticleColor !== false) {
          const particles = getEmitterParticles(idx);
          if (particles.length > 0) segColor = particles[particles.length - 1].color || 0xFFFFFFFF;
        }
        if (trCfg.sizeAffectsWidth) {
          const particles = getEmitterParticles(idx);
          if (particles.length > 0) {
            const avgSz = particles.reduce((s, p) => s + ((p.size.x + p.size.y + p.size.z) / 3), 0) / particles.length;
            segWidth *= Math.max(0.1, avgSz);
          }
        }
        data.segments.push({ pos: currentPos.clone(), age: 0, maxAge: lifeSec, color: segColor, width: segWidth });
      }
      data.lastPos = currentPos;
    }
  } else {
    data.lastPos = currentPos;
  }
  for (let i = data.segments.length - 1; i >= 0; i--) {
    data.segments[i].age += dt;
    if (data.segments[i].age >= data.segments[i].maxAge) data.segments.splice(i, 1);
  }
  renderTrailMesh(emitter, idx);
}

// Render trail mesh for particle emitter (simplified version using BufferGeometry)
const trailMeshes = new Map();
function renderTrailMesh(emitter, emitterIdx) {
  const data = getTrailData(emitterIdx);
  const segments = data.segments;
  if (segments.length < 2) {
    const oldMesh = trailMeshes.get(emitterIdx);
    if (oldMesh) { oldMesh.visible = false; }
    return;
  }

  const cfg = emitter.config;
  const trCfg = cfg.trails || {};

  let mesh = trailMeshes.get(emitterIdx);
  if (!mesh) {
    const geo = new THREE.BufferGeometry();
    const mat = createTrailShaderMaterial();
    mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    scene.add(mesh);
    trailMeshes.set(emitterIdx, mesh);
  }
  mesh.visible = true;

  // Apply trail-specific material settings each frame
  const mat = mesh.material;
  const trMat = trCfg.material || {};
  const trMm = trMat.material || {};
  const bm = trMat.blendMode || {};

  // Texture (fallback to circle sprite for native photon:circle trail shader)
  const texPath = resolveTrailTexturePath(trMm);
  let texData = trMm._texData || '';
  if (!texData && texPath && appResources && appResources.textures) {
    const match = appResources.textures.find(t => t.path === texPath);
    if (match && match.data) texData = match.data;
  }
  if (texData) {
    const expectedSrc = texData;
    const currentSrc = mat._currentTexSrc || '';
    if (expectedSrc !== currentSrc) {
      const newTex = new THREE.TextureLoader().load(texData);
      setParticleTextureFilter(newTex);
      if (mat.uniforms.uTexture.value) mat.uniforms.uTexture.value.dispose();
      mat.uniforms.uTexture.value = newTex;
      mat.uniforms.uHasTexture.value = 1.0;
      mat._currentTexSrc = expectedSrc;
    }
  }

  // Blend mode
  let newBlending, newTransparent, newBlendSrc, newBlendDst, newBlendEquation;
  if (bm.enableBlend === false) {
    newBlending = THREE.NoBlending;
    newTransparent = false;
  } else {
    newTransparent = true;
    newBlending = THREE.CustomBlending;
    const factorMap = {
      'ZERO': THREE.ZeroFactor, 'Zero': THREE.ZeroFactor,
      'ONE': THREE.OneFactor, 'One': THREE.OneFactor,
      'SRC_COLOR': THREE.SrcColorFactor, 'SourceColor': THREE.SrcColorFactor,
      'ONE_MINUS_SRC_COLOR': THREE.OneMinusSrcColorFactor, 'OneMinusSourceColor': THREE.OneMinusSrcColorFactor,
      'SRC_ALPHA': THREE.SrcAlphaFactor, 'SourceAlpha': THREE.SrcAlphaFactor,
      'ONE_MINUS_SRC_ALPHA': THREE.OneMinusSrcAlphaFactor, 'OneMinusSourceAlpha': THREE.OneMinusSrcAlphaFactor,
      'DST_COLOR': THREE.DstColorFactor, 'DestinationColor': THREE.DstColorFactor,
      'ONE_MINUS_DST_COLOR': THREE.OneMinusDstColorFactor, 'OneMinusDestinationColor': THREE.OneMinusDstColorFactor,
      'DST_ALPHA': THREE.DstAlphaFactor, 'DestinationAlpha': THREE.DstAlphaFactor,
      'ONE_MINUS_DST_ALPHA': THREE.OneMinusDstAlphaFactor, 'OneMinusDestinationAlpha': THREE.OneMinusDstAlphaFactor
    };
    newBlendSrc = factorMap[bm.src] || THREE.SrcAlphaFactor;
    newBlendDst = factorMap[bm.dst] || THREE.OneMinusSrcAlphaFactor;
    const eqMap = { 'ADD': THREE.AddEquation, 'Add': THREE.AddEquation, 'SUBTRACT': THREE.SubtractEquation, 'Subtract': THREE.SubtractEquation, 'REVERSE_SUBTRACT': THREE.ReverseSubtractEquation, 'ReverseSubtract': THREE.ReverseSubtractEquation, 'MIN': THREE.MinEquation, 'Min': THREE.MinEquation, 'MAX': THREE.MaxEquation, 'Max': THREE.MaxEquation };
    newBlendEquation = eqMap[bm.op] || eqMap[bm.blendFunc] || THREE.AddEquation;
  }
  const newDepthWrite = trMat.depthMask === true;
  const newDepthTest = trMat.depthTest !== false;
  const newSide = trMat.cull === true ? THREE.FrontSide : THREE.DoubleSide;

  mat.blending = newBlending;
  mat.transparent = newTransparent;
  mat.depthWrite = newDepthWrite;
  mat.depthTest = newDepthTest;
  mat.side = newSide;
  if (newBlending === THREE.CustomBlending) {
    mat.blendSrc = newBlendSrc;
    mat.blendDst = newBlendDst;
    mat.blendEquation = newBlendEquation;
  }
  mat.needsUpdate = true;

  // Renderer settings (renderOrder from layer)
  const trRen = trCfg.renderer || {};
  if (trRen.layer) {
    mesh.renderOrder = trRen.layer === 'Translucent' ? 1 : 0;
  }

  // Build vertices for trail strips
  const vertices = [];
  const colors = [];
  const uvs = [];
  const indices = [];
  const cameraPos = camera.position;

  for (let i = 0; i < segments.length - 1; i++) {
    const curr = segments[i];
    const next = segments[i + 1];
    const currPos = curr.pos;
    const nextPos = next.pos;
    const vec = new THREE.Vector3().subVectors(nextPos, currPos);
    const toCamera = new THREE.Vector3().subVectors(currPos, cameraPos);
    let normal = new THREE.Vector3().crossVectors(vec, toCamera).normalize();
    if (normal.lengthSq() < 0.001) normal = new THREE.Vector3(0, 1, 0);

    const halfWidth = curr.width * 0.5;
    const up = new THREE.Vector3().copy(normal).multiplyScalar(halfWidth);
    const down = new THREE.Vector3().copy(normal).multiplyScalar(-halfWidth);

    let c = curr.color >>> 0;
    // Apply trails.colorOverLifetime (by segment age) and trails.colorOverTrail (by position)
    const trailColorOverLifetime = trCfg.colorOverLifetime;
    if (trailColorOverLifetime) {
      const lifeT = Math.min(1, curr.age / Math.max(0.001, curr.maxAge));
      let colMul = 0xFFFFFFFF;
      if (typeof trailColorOverLifetime.getValue === 'function') {
        colMul = identityIfZero(trailColorOverLifetime.getValue(lifeT, null) >>> 0);
      } else if (typeof trailColorOverLifetime.getColor === 'function') {
        colMul = identityIfZero(trailColorOverLifetime.getColor({ t: lifeT }) >>> 0);
      } else if (trailColorOverLifetime.color && typeof trailColorOverLifetime.color.getValue === 'function') {
        colMul = identityIfZero(trailColorOverLifetime.color.getValue(lifeT, null) >>> 0);
      }
      c = mulColorARGB(c, colMul);
    }
    const trailT = i / Math.max(segments.length - 1, 1);
    const trailColorOverTrail = trCfg.config && trCfg.config.colorOverTrail;
    if (trailColorOverTrail && typeof trailColorOverTrail.getValue === 'function') {
      const cotMul = identityIfZero(trailColorOverTrail.getValue(trailT, null) >>> 0);
      c = mulColorARGB(c, cotMul);
    }
    const ca = ((c >>> 24) & 0xff) / 255;
    const cr = ((c >> 16) & 0xff) / 255;
    const cg = ((c >> 8) & 0xff) / 255;
    const cb = (c & 0xff) / 255;

    // Fade out near end of life
    const lifeRatio = Math.max(0, 1 - curr.age / curr.maxAge);
    const alpha = ca * lifeRatio;

    const v0 = new THREE.Vector3().copy(currPos).add(up);
    const v1 = new THREE.Vector3().copy(currPos).add(down);
    const v2 = new THREE.Vector3().copy(nextPos).add(up);
    const v3 = new THREE.Vector3().copy(nextPos).add(down);

    const baseIdx = vertices.length / 3;
    vertices.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z, v3.x, v3.y, v3.z);
    colors.push(cr, cg, cb, alpha, cr, cg, cb, alpha, cr, cg, cb, alpha, cr, cg, cb, alpha);
    // UV: U stretches along trail length, V across width
    const uCurr = i / (segments.length - 1);
    const uNext = (i + 1) / (segments.length - 1);
    uvs.push(uCurr, 1, uCurr, 0, uNext, 1, uNext, 0);
    indices.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx + 1, baseIdx + 3, baseIdx + 2);
  }

  mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  mesh.geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  mesh.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  mesh.geometry.setIndex(indices);
  mesh.geometry.attributes.position.needsUpdate = true;
  mesh.geometry.attributes.color.needsUpdate = true;
  mesh.geometry.attributes.uv.needsUpdate = true;
}

// Update trail emitter type (independent trail, match native TrailEmitter)
const trailEmitterData = new Map();
function getTrailEmitterData(emitterIdx) {
  if (!trailEmitterData.has(emitterIdx)) {
    trailEmitterData.set(emitterIdx, { rawSegments: [], smoothSegments: [], lastPos: null, delay: 0, isRemoved: false });
  }
  return trailEmitterData.get(emitterIdx);
}

function updateTrailEmitter(emitter, dt, emitterIdx) {
  const idx = emitterIdx !== undefined ? emitterIdx : app.selectedIdx;
  const data = getTrailEmitterData(idx);
  const cfg = emitter.config;
  const dur = cfg.duration || 100;
  const localAge = cfg.looping ? app.age % dur : Math.min(app.age, dur);
  const emitterT = localAge / dur;

  // startDelay
  const delayVal = cfg.startDelay ? (typeof cfg.startDelay.getValue === 'function' ? cfg.startDelay.getValue(0, null) : cfg.startDelay) : 0;
  if (data.delay < delayVal) { data.delay += dt * 20; return; }

  // lifetime check
  if (!cfg.looping && localAge >= dur) data.isRemoved = true;
  if (data.isRemoved && data.rawSegments.length === 0) return;

  const tr = emitter.transform;
  const headPos = new THREE.Vector3(tr.x, tr.y, tr.z);

  // age and expire raw segments
  for (let i = data.rawSegments.length - 1; i >= 0; i--) {
    data.rawSegments[i].lifeTime -= dt * 20;
    if (data.rawSegments[i].lifeTime <= 0) data.rawSegments.splice(i, 1);
  }

  // add new head segment
  if (!data.isRemoved) {
    const minDist = cfg.minVertexDistance || 0.05;
    let shouldAdd = true;
    if (data.rawSegments.length > 0) {
      const last = data.rawSegments[data.rawSegments.length - 1].pos;
      const distSq = (headPos.x - last.x) ** 2 + (headPos.y - last.y) ** 2 + (headPos.z - last.z) ** 2;
      if (distSq < minDist * minDist) shouldAdd = false;
    }
    if (shouldAdd) {
      const timeVal = cfg.time || 20;
      data.rawSegments.push({ pos: headPos.clone(), lifeTime: timeVal, color: { r: 1, g: 1, b: 1, a: 1 }, width: 0.2 });
      // Debug: log first segment addition
      if (data.rawSegments.length === 1 || !window.__trailEmitLogged) {
        window.__trailEmitLogged = true;
        console.log('[updateTrailEmitter] emitter=' + emitterIdx, 'added segment at', headPos, 'rawSegments=', data.rawSegments.length, 'minDist=', minDist);
      }
    }
  }

  // update properties per segment
  if (data.rawSegments.length > 0) {
    const size = data.rawSegments.length;
    for (let i = 0; i < size; i++) {
      const t = i / Math.max(1, size - 1);
      // colorOverTrail
      if (cfg.colorOverTrail && typeof cfg.colorOverTrail.getValue === 'function') {
        const c = cfg.colorOverTrail.getValue(t, () => Math.random()) >>> 0;
        data.rawSegments[i].color = {
          r: ((c >> 16) & 0xff) / 255,
          g: ((c >> 8) & 0xff) / 255,
          b: (c & 0xff) / 255,
          a: ((c >>> 24) & 0xff) / 255
        };
      }
      // widthOverTrail
      if (cfg.widthOverTrail && typeof cfg.widthOverTrail.getValue === 'function') {
        data.rawSegments[i].width = cfg.widthOverTrail.getValue(t, () => Math.random());
      }
    }
  }

  // smooth interpolation (default on to match native Photon trail rendering)
  if (cfg.smoothInterpolation !== false) {
    data.smoothSegments = generateSmoothPathEmitter(data.rawSegments, cfg.minVertexDistance);
  } else {
    data.smoothSegments = data.rawSegments.map(s => ({ ...s }));
  }

  renderTrailEmitterMesh(emitter, idx);
}

function renderTrailEmitterMesh(emitter, emitterIdx) {
  const idx = emitterIdx !== undefined ? emitterIdx : app.selectedIdx;
  const meshName = 'trailEmitterMesh_' + idx;
  const oldMesh = scene.getObjectByName(meshName);
  if (oldMesh) scene.remove(oldMesh);

  const data = getTrailEmitterData(idx);
  const segs = data.smoothSegments;
  if (segs.length < 2) return;

  const cfg = emitter.config;
  const positions = [];
  const colors = [];
  const uvs = [];

  // camera position for billboard normal
  const camPos = camera.position;

  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const curr = seg.pos;
    const next = segs[i + 1] ? segs[i + 1].pos : curr;
    const vec = { x: next.x - curr.x, y: next.y - curr.y, z: next.z - curr.z };
    const toCam = { x: curr.x - camPos.x, y: curr.y - camPos.y, z: curr.z - camPos.z };
    // normal = vec x toCam
    const nx = vec.y * toCam.z - vec.z * toCam.y;
    const ny = vec.z * toCam.x - vec.x * toCam.z;
    const nz = vec.x * toCam.y - vec.y * toCam.x;
    const nLen = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    const normal = { x: nx / nLen, y: ny / nLen, z: nz / nLen };

    const w = seg.width || 0.2;
    const c = seg.color || { r: 1, g: 1, b: 1, a: 1 };

    // UV calculation (Stretch or Tile) - use trail-specific uvAnimation if available
    let u0, u1, v0, v1;
    const uvMode = cfg.uvMode || 'Stretch';
    const trUva = cfg.trails && cfg.trails.uvAnimation ? cfg.trails.uvAnimation : (cfg.uvAnimation || null);
    if (uvMode === 'Stretch') {
      u0 = i / (segs.length - 1);
      u1 = (i + 1) / (segs.length - 1);
      v0 = 0; v1 = 1;
      // apply UV animation (trail emitter uses emitterT like native)
      const emitterT = (cfg.duration || 100) > 0 ? (Math.min(app.age, cfg.duration || 100) / (cfg.duration || 100)) : 0;
      if (trUva && trUva.enable) {
        const uva = trUva;
        const tx = uva.tiles.a || 1, ty = uva.tiles.b || 1;
        const animMode = uva.animation || 'WholeSheet';
        const cycle = uva.cycle || 1;
        const frameOverTime = uva.frameOverTime ? uva.frameOverTime.getValue(emitterT, () => Math.random()) : 0;
        const startFrame = uva.startFrame ? uva.startFrame.getValue(emitterT, () => Math.random()) : 0;
        let currentFrame = startFrame + cycle * frameOverTime;
        let col, row;
        if (animMode === 'SingleRow') {
          col = Math.floor(currentFrame) % tx;
          row = Math.floor(Math.random() * ty);
        } else {
          col = Math.floor(currentFrame) % tx;
          row = Math.floor(currentFrame / tx);
          col = Math.min(col, tx - 1); row = Math.min(row, ty - 1);
        }
        col = Math.max(0, col); row = Math.max(0, row);
        const cellU = col / tx, cellV = row / ty;
        const cellW = 1 / tx, cellH = 1 / ty;
        u0 = cellU + cellW * u0;
        u1 = cellU + cellW * u1;
        v0 = cellV + cellH * v0;
        v1 = cellV + cellH * v1;
      }
    } else {
      // Tile mode
      const emitterT = (cfg.duration || 100) > 0 ? (Math.min(app.age, cfg.duration || 100) / (cfg.duration || 100)) : 0;
      if (trUva && trUva.enable) {
        const uva = trUva;
        const tx = uva.tiles.a || 1, ty = uva.tiles.b || 1;
        const animMode = uva.animation || 'WholeSheet';
        const cycle = uva.cycle || 1;
        const frameOverTime = uva.frameOverTime ? uva.frameOverTime.getValue(emitterT, () => Math.random()) : 0;
        const startFrame = uva.startFrame ? uva.startFrame.getValue(emitterT, () => Math.random()) : 0;
        let currentFrame = startFrame + cycle * frameOverTime;
        let col, row;
        if (animMode === 'SingleRow') {
          col = Math.floor(currentFrame) % tx;
          row = Math.floor(Math.random() * ty);
        } else {
          col = Math.floor(currentFrame) % tx;
          row = Math.floor(currentFrame / tx);
          col = Math.min(col, tx - 1); row = Math.min(row, ty - 1);
        }
        col = Math.max(0, col); row = Math.max(0, row);
        u0 = col / tx; v0 = row / ty;
        u1 = (col + 1) / tx; v1 = (row + 1) / ty;
      } else {
        u0 = 0; v0 = 0; u1 = 1; v1 = 1;
      }
    }

    // Match native TrailParticle.TailArray.renderInternal: use averaged normal between segments
    let avgNormal = normal;
    if (i > 0) {
      const prevSeg = segs[i - 1];
      const prevCurr = prevSeg.pos;
      const prevNext = segs[i] ? segs[i].pos : prevCurr;
      const prevVec = { x: prevNext.x - prevCurr.x, y: prevNext.y - prevCurr.y, z: prevNext.z - prevCurr.z };
      const prevToCam = { x: prevCurr.x - camPos.x, y: prevCurr.y - camPos.y, z: prevCurr.z - camPos.z };
      const pnx = prevVec.y * prevToCam.z - prevVec.z * prevToCam.y;
      const pny = prevVec.z * prevToCam.x - prevVec.x * prevToCam.z;
      const pnz = prevVec.x * prevToCam.y - prevVec.y * prevToCam.x;
      const pnLen = Math.sqrt(pnx * pnx + pny * pny + pnz * pnz) || 1;
      const prevNormal = { x: pnx / pnLen, y: pny / pnLen, z: pnz / pnLen };
      avgNormal = {
        x: (prevNormal.x + normal.x) * 0.5,
        y: (prevNormal.y + normal.y) * 0.5,
        z: (prevNormal.z + normal.z) * 0.5
      };
      const avgLen = Math.sqrt(avgNormal.x * avgNormal.x + avgNormal.y * avgNormal.y + avgNormal.z * avgNormal.z) || 1;
      avgNormal.x /= avgLen; avgNormal.y /= avgLen; avgNormal.z /= avgLen;
    }

    const up = { x: curr.x + avgNormal.x * w, y: curr.y + avgNormal.y * w, z: curr.z + avgNormal.z * w };
    const down = { x: curr.x - avgNormal.x * w, y: curr.y - avgNormal.y * w, z: curr.z - avgNormal.z * w };

    // Push vertices for triangle strip (match native pushVertex order)
    // First segment: push up twice (degenerate start)
    if (i === 0) {
      positions.push(up.x, up.y, up.z, up.x, up.y, up.z);
      colors.push(c.r, c.g, c.b, c.a, c.r, c.g, c.b, c.a);
      uvs.push(u0, v0, u0, v0);
    }
    // Push up and down for this segment
    positions.push(up.x, up.y, up.z, down.x, down.y, down.z);
    colors.push(c.r, c.g, c.b, c.a, c.r, c.g, c.b, c.a);
    uvs.push(u0, v0, u0, v1);
  }

  // Debug log
  const now = performance.now();
  if (segs.length >= 2 && (!window.__lastTrailEmitMeshLog || now - window.__lastTrailEmitMeshLog > 1000)) {
    window.__lastTrailEmitMeshLog = now;
    console.log('[renderTrailEmitterMesh] emitter=' + emitterIdx, 'segs=' + segs.length, 'positions=' + (positions.length / 3), 'side=' + (side === THREE.DoubleSide ? 'DoubleSide' : 'FrontSide'));
  }

  // Add degenerate triangles at the end (match native)
  if (segs.length > 0) {
    const lastSeg = segs[segs.length - 1];
    const lastUp = positions[positions.length - 6];
    const lastUpY = positions[positions.length - 5];
    const lastUpZ = positions[positions.length - 4];
    positions.push(lastUp, lastUpY, lastUpZ, lastUp, lastUpY, lastUpZ);
    colors.push(0, 0, 0, 0, 0, 0, 0, 0);
    uvs.push(0, 0, 0, 0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));

  // material from trail-specific config (cfg.trails.material)
  // Use ShaderMaterial so texture can be sampled in fragment shader
  const trMat = cfg.trails && cfg.trails.material ? cfg.trails.material : (cfg.material || null);
  const mm = trMat && trMat.material ? trMat.material : {};
  const bm = trMat && trMat.blendMode ? trMat.blendMode : {};

  // Resolve texture (fallback to circle sprite for native photon:circle trail shader)
  const trailTexPath = resolveTrailTexturePath(mm);
  let tex = null;
  if (trailTexPath) {
    if (mm._texData) {
      tex = new THREE.TextureLoader().load(mm._texData);
      setParticleTextureFilter(tex);
    } else if (appResources && appResources.textures) {
      const match = appResources.textures.find(t => t.path === trailTexPath);
      if (match && match.data) {
        tex = new THREE.TextureLoader().load(match.data);
        setParticleTextureFilter(tex);
      }
    }
  }

  // Build blending / depth / cull settings
  const factorMap = {
    'ZERO': THREE.ZeroFactor, 'Zero': THREE.ZeroFactor,
    'ONE': THREE.OneFactor, 'One': THREE.OneFactor,
    'SRC_COLOR': THREE.SrcColorFactor, 'SourceColor': THREE.SrcColorFactor,
    'ONE_MINUS_SRC_COLOR': THREE.OneMinusSrcColorFactor, 'OneMinusSourceColor': THREE.OneMinusSrcColorFactor,
    'SRC_ALPHA': THREE.SrcAlphaFactor, 'SourceAlpha': THREE.SrcAlphaFactor,
    'ONE_MINUS_SRC_ALPHA': THREE.OneMinusSrcAlphaFactor, 'OneMinusSourceAlpha': THREE.OneMinusSrcAlphaFactor,
    'DST_COLOR': THREE.DstColorFactor, 'DestinationColor': THREE.DstColorFactor,
    'ONE_MINUS_DST_COLOR': THREE.OneMinusDstColorFactor, 'OneMinusDestinationColor': THREE.OneMinusDstColorFactor,
    'DST_ALPHA': THREE.DstAlphaFactor, 'DestinationAlpha': THREE.DstAlphaFactor,
    'ONE_MINUS_DST_ALPHA': THREE.OneMinusDstAlphaFactor, 'OneMinusDestinationAlpha': THREE.OneMinusDstAlphaFactor
  };
  const eqMap = { 'ADD': THREE.AddEquation, 'Add': THREE.AddEquation, 'SUBTRACT': THREE.SubtractEquation, 'Subtract': THREE.SubtractEquation, 'REVERSE_SUBTRACT': THREE.ReverseSubtractEquation, 'ReverseSubtract': THREE.ReverseSubtractEquation, 'MIN': THREE.MinEquation, 'Min': THREE.MinEquation, 'MAX': THREE.MaxEquation, 'Max': THREE.MaxEquation };
  let blending = THREE.AdditiveBlending;
  let transparent = true;
  let blendSrc = THREE.SrcAlphaFactor;
  let blendDst = THREE.OneFactor;
  let blendEquation = THREE.AddEquation;
  if (bm.enableBlend === false) {
    blending = THREE.NoBlending;
    transparent = false;
  } else if (bm.srcColorFactor || bm.dstColorFactor) {
    blending = THREE.CustomBlending;
    blendSrc = factorMap[bm.srcColorFactor] || factorMap[bm.src] || THREE.SrcAlphaFactor;
    blendDst = factorMap[bm.dstColorFactor] || factorMap[bm.dst] || THREE.OneFactor;
    blendEquation = eqMap[bm.blendFunc] || eqMap[bm.op] || THREE.AddEquation;
  }
  const depthWrite = trMat && trMat.depthMask === true;
  const depthTest = !(trMat && trMat.depthTest === false);
  const side = (trMat && trMat.cull === true) ? THREE.FrontSide : THREE.DoubleSide;

  const hasTexture = tex !== null;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTexture: { value: tex },
      uHasTexture: { value: hasTexture ? 1.0 : 0.0 },
    },
    vertexShader: `
      attribute vec4 color;
      varying vec2 vUv;
      varying vec4 vColor;
      void main() {
        vUv = uv;
        vColor = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uTexture;
      uniform float uHasTexture;
      varying vec2 vUv;
      varying vec4 vColor;
      void main() {
        vec4 texColor = vec4(1.0);
        if (uHasTexture > 0.5) {
          texColor = texture2D(uTexture, vUv);
          if (texColor.a < 0.01) discard;
        }
        gl_FragColor = texColor * vColor;
      }
    `,
    blending: blending,
    transparent: transparent,
    depthWrite: depthWrite,
    depthTest: depthTest,
    side: side,
  });

  if (blending === THREE.CustomBlending) {
    mat.blendSrc = blendSrc;
    mat.blendDst = blendDst;
    mat.blendEquation = blendEquation;
  }

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = meshName;
  scene.add(mesh);
}

function updateFPS() {
  let frames = 0, last = performance.now();
  function loop() {
    frames++;
    const now = performance.now();
    if (now - last >= 1000) {
      const el = document.getElementById('fpsCount');
      if (el) el.textContent = frames;
      frames = 0; last = now;
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

// ====== 动画循环 ======
let lastTime = performance.now();
// Store particles per emitter to support multi-emitter preview
const emitterParticles = new Map();

// Simple per-frame perf timing
let perfFrames = 0;
const perfAcc = { sim: 0, prep: 0, draw: 0, total: 0 };

function resetPerf() {
  perfFrames = 0;
  perfAcc.sim = 0;
  perfAcc.prep = 0;
  perfAcc.draw = 0;
  perfAcc.total = 0;
}

function updatePerfStats() {
  const el = document.getElementById('perfStats');
  if (!el) return;
  const n = perfFrames || 1;
  const dc = renderer.info.render.calls;
  const tri = renderer.info.render.triangles;
  el.textContent = `sim:${(perfAcc.sim / n).toFixed(1)} prep:${(perfAcc.prep / n).toFixed(1)} draw:${(perfAcc.draw / n).toFixed(1)} tot:${(perfAcc.total / n).toFixed(1)}ms | dc:${dc} tri:${(tri / 1000).toFixed(0)}k`;
  resetPerf();
}

function updateParticleDepthUniforms() {
  if (!_depthTexture) return;
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  emitterMeshes.forEach(mesh => {
    const mat = mesh.material;
    if (mat && mat.uniforms) {
      if (mat.uniforms.uDepthMap) mat.uniforms.uDepthMap.value = _depthTexture;
      if (mat.uniforms.uCameraNear) mat.uniforms.uCameraNear.value = camera.near;
      if (mat.uniforms.uCameraFar) mat.uniforms.uCameraFar.value = camera.far;
      if (mat.uniforms.uResolution) mat.uniforms.uResolution.value.set(size.width, size.height);
    }
  });
}

function renderSceneDepth() {
  if (!_depthRT) return;
  // Hide transparent particle meshes so only opaque scene geometry writes depth
  const savedVis = [];
  emitterMeshes.forEach(mesh => { savedVis.push(mesh.visible); mesh.visible = false; });
  renderer.setRenderTarget(_depthRT);
  renderer.setClearColor(0x000000, 1);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  emitterMeshes.forEach((mesh, i) => { mesh.visible = savedVis[i]; });
}

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - lastTime) / 1000, 0.1);
  lastTime = now;

  const frameStart = performance.now();
  renderer.info.reset();
  const updateStart = performance.now();
  let simStart = 0, simEnd = 0, prepStart = 0, prepEnd = 0;

  // Update camera frustum for emitter-level culling
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  _projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  _frustum.setFromProjectionMatrix(_projScreenMatrix);

  if (!app.paused) {
    simStart = performance.now();
    if (app.tickAccum === undefined) app.tickAccum = 0;
    const tickDur = 1 / 20;
    app.tickAccum += dt;
    let wholeTicks = Math.floor(app.tickAccum / tickDur);
    app.tickAccum -= wholeTicks * tickDur;
    app.partialTicks = app.tickAccum / tickDur;
    if (wholeTicks > 5) wholeTicks = 5;

    app.age += wholeTicks;
    let totalParticles = 0;

    // Collect parallel batches if any emitter uses parallelUpdate
    const updateBatches = [];

    app.emitters.forEach((em, idx) => {
      if (em.visible === false) {
        const m = emitterMeshes.get(idx); if (m) m.visible = false;
        const tm = particleTrailMeshes.get('ptrail_' + idx); if (tm) tm.visible = false;
        return;
      }
      const dur = em.config.duration || 100;
      const localAge = em.config.looping ? app.age % dur : Math.min(app.age, dur);
      if (em.type === 'particle') {
        const cfg = em.config;
        emitParticle(em, idx, dt, wholeTicks);
        const parallel = cfg.parallelUpdate && (!cfg.physics || !cfg.physics.enable || !cfg.physics.hasCollision);
        const particles = getEmitterParticles(idx);
        if (parallel && particles.length > 128) {
          const emitter = app.emitters[idx];
          const localSpaceTransform = getEmitterTransformMatrix(emitter);
          const localSpaceM3 = new THREE.Matrix3().setFromMatrix4(localSpaceTransform);
          const localSpaceInvM3 = localSpaceM3.clone().invert();
          const chunk = 64;
          for (let s = 0; s < particles.length; s += chunk) {
            const e = Math.min(s + chunk, particles.length);
            const capturedIdx = idx;
            const capturedCfg = cfg;
            const capturedWT = wholeTicks;
            updateBatches.push(() => {
              for (let i = e - 1; i >= s; i--) {
                const p = particles[i];
                _tickParticle(p, capturedIdx, capturedCfg, capturedWT, tickDur, localSpaceTransform, localSpaceM3, localSpaceInvM3);
              }
            });
          }
          totalParticles += particles.length;
        } else {
          const before = particles.length;
          updateParticles(dt, cfg, idx, wholeTicks);
          totalParticles += getEmitterParticles(idx).length;
        }
      }
      if (em.type === 'beam') renderBeam(em);
      if (em.type === 'trail') updateTrailEmitter(em, dt, idx);
    });

    app.emitters.forEach((em) => {
      if (em.type === 'particle' && em.transform) {
        const prev = em._prevPos || { x: em.transform.x || 0, y: em.transform.y || 0, z: em.transform.z || 0 };
        em.getVelocity = () => ({
          x: ((em.transform.x || 0) - prev.x) * 20,
          y: ((em.transform.y || 0) - prev.y) * 20,
          z: ((em.transform.z || 0) - prev.z) * 20
        });
        em._prevPos = { x: em.transform.x || 0, y: em.transform.y || 0, z: em.transform.z || 0 };
      }
    });

    const finalizeSim = () => {
      // Cleanup dead particles marked by parallel batches
      app.emitters.forEach((em, idx) => {
        if (em.type === 'particle' && em.config.parallelUpdate) {
          const ps = getEmitterParticles(idx);
          for (let i = ps.length - 1; i >= 0; i--) {
            if (ps[i]._dead) ps.splice(i, 1);
          }
        }
      });
      simEnd = performance.now();
      prepStart = performance.now();
      renderParticles();
      updateParticleDepthUniforms();
      renderSceneDepth();
      prepEnd = performance.now();
      document.getElementById('particleCount').textContent = totalParticles;
      document.getElementById('frameCount').textContent = Math.floor(app.age);
    };

    if (updateBatches.length > 0) {
      _parallelWork.cb = finalizeSim;
      _parallelBatch(updateBatches);
    } else {
      finalizeSim();
    }
  }
  const updateEnd = performance.now();
  // Render pipeline
  const drawStart = performance.now();
  if (bloomEnabled && _bloomRTs) {
    // 1. Render scene to _bloomRT (this is the "original" for composite)
    renderer.setRenderTarget(_bloomRT);
    renderer.setClearColor(scene.background || 0x111111, 1);
    renderer.clear();
    renderer.render(scene, camera);

    // 2. Render bloom-enabled emitters to bloom accumulation RT
    const gridWasVisible = _sceneGrid ? _sceneGrid.visible : false;
    const axesWereVisible = _sceneAxes.map(a => a ? a.visible : false);
    if (_sceneGrid) _sceneGrid.visible = false;
    _sceneAxes.forEach(a => { if (a) a.visible = false; });

    // Native Photon: every particle writes fragData[1] = color * BloomColor.
    // We emulate this with a second pass where uBloomColor is the emitter's bloomColor.
    const savedBloomColors = [];
    const savedVisibility = [];
    app.emitters.forEach((em, i) => {
      if (!emitterMeshes.has(i)) return;
      const mesh = emitterMeshes.get(i);
      savedVisibility.push({ idx: i, old: mesh.visible });
      const ren = em.config && em.config.renderer;
      const hasBloom = ren && ren.bloomEffect;
      if (hasBloom) {
        // Material may not be compiled yet (MeshBasicMaterial+onBeforeCompile).
        // Skip bloom setup for uncompiled materials; they will participate in the main pass instead.
        if (!mesh.material.uniforms) {
          mesh.visible = false;
          return;
        }
        const bc = ren.bloomColor;
        let r = 1, g = 1, b = 1, a = 1;
        if (bc) {
          const c = (typeof bc.evaluate === 'function') ? bc.evaluate(0) : bc;
          r = c.r !== undefined ? c.r : 1;
          g = c.g !== undefined ? c.g : 1;
          b = c.b !== undefined ? c.b : 1;
          a = c.a !== undefined ? c.a : 1;
        }
        savedBloomColors.push({ idx: i, old: mesh.material.uniforms.uBloomColor.value.clone() });
        mesh.material.uniforms.uBloomColor.value.set(r, g, b, a);
        mesh.visible = true;
      } else {
        mesh.visible = false;
      }
    });

    const accumRT = _bloomRTs.h0;
    renderer.setRenderTarget(accumRT);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    renderer.render(scene, camera);

    // Restore visibility and uBloomColor for the normal main pass
    savedVisibility.forEach(({ idx, old }) => {
      const mesh = emitterMeshes.get(idx);
      if (mesh) mesh.visible = old;
    });
    savedBloomColors.forEach(({ idx, old }) => {
      const mesh = emitterMeshes.get(idx);
      if (mesh && mesh.material.uniforms) mesh.material.uniforms.uBloomColor.value.copy(old);
    });
    if (_sceneGrid) _sceneGrid.visible = gridWasVisible;
    _sceneAxes.forEach((a, i) => { if (a) a.visible = axesWereVisible[i]; });

    // 3. Multi-level separable Gaussian blur (no feedback loops — src ≠ dest)
    // Adaptive: skip higher levels when _bloomLevel is reduced to maintain framerate.
    // Level 0: 1/2x, R=3 (uOffset=3px) — always rendered (base bloom)
    _blurMaterials.h0.uniforms.tDiffuse.value = accumRT.texture;
    _blurMaterials.h0.uniforms.uOffset.value.set(3.0 / _bloomRTs.h0.width, 0);
    renderer.setRenderTarget(_bloomRTs.v0); renderer.render(_blurScenes.h0, _bloomCam);
    _blurMaterials.v0.uniforms.tDiffuse.value = _bloomRTs.v0.texture;
    _blurMaterials.v0.uniforms.uOffset.value.set(0, 3.0 / _bloomRTs.v0.height);
    renderer.setRenderTarget(_bloomRTs.h0); renderer.render(_blurScenes.v0, _bloomCam);
    // Level 1: 1/4x, R=5 (uOffset=5px) — downsample from level0
    if (_bloomLevel >= 2) {
      _blurMaterials.h1.uniforms.tDiffuse.value = _bloomRTs.h0.texture;
      _blurMaterials.h1.uniforms.uOffset.value.set(5.0 / _bloomRTs.h1.width, 0);
      renderer.setRenderTarget(_bloomRTs.v1); renderer.render(_blurScenes.h1, _bloomCam);
      _blurMaterials.v1.uniforms.tDiffuse.value = _bloomRTs.v1.texture;
      _blurMaterials.v1.uniforms.uOffset.value.set(0, 5.0 / _bloomRTs.v1.height);
      renderer.setRenderTarget(_bloomRTs.h1); renderer.render(_blurScenes.v1, _bloomCam);
    }
    // Level 2: 1/8x, R=7 (uOffset=7px) — downsample from level1
    if (_bloomLevel >= 3) {
      _blurMaterials.h2.uniforms.tDiffuse.value = _bloomRTs.h1.texture;
      _blurMaterials.h2.uniforms.uOffset.value.set(7.0 / _bloomRTs.h2.width, 0);
      renderer.setRenderTarget(_bloomRTs.v2); renderer.render(_blurScenes.h2, _bloomCam);
      _blurMaterials.v2.uniforms.tDiffuse.value = _bloomRTs.v2.texture;
      _blurMaterials.v2.uniforms.uOffset.value.set(0, 7.0 / _bloomRTs.v2.height);
      renderer.setRenderTarget(_bloomRTs.h2); renderer.render(_blurScenes.v2, _bloomCam);
    }

    // 4. Re-composite with bloom
    _bloomComposite.uniforms.tOriginal.value = _bloomRT.texture;
    _bloomComposite.uniforms.tBloom0.value = _bloomRTs.h0.texture;
    _bloomComposite.uniforms.tBloom1.value = _bloomRTs.h1.texture;
    _bloomComposite.uniforms.tBloom2.value = _bloomRTs.h2.texture;
    renderer.setRenderTarget(null);
    renderer.render(_bloomScene, _bloomCam);
  } else {
    // No bloom: render directly to screen
    renderer.setRenderTarget(null);
    renderer.setClearColor(scene.background || 0x111111, 1);
    renderer.clear();
    renderer.render(scene, camera);
  }
  const drawEnd = performance.now();
  perfAcc.sim += simEnd - simStart;
  perfAcc.prep += prepEnd - prepStart;
  perfAcc.draw += drawEnd - drawStart;
  perfAcc.total += drawEnd - frameStart;
  perfFrames++;
  if (perfFrames >= 30) updatePerfStats();

  // Adaptive bloom: adjust level based on EMA frame time to prevent stutter.
  // Hysteresis: raise threshold is stricter than lower threshold to avoid oscillation.
  const frameMs = drawEnd - frameStart;
  _frameTimeEMA = _frameTimeEMA * 0.9 + frameMs * 0.1;
  if (_frameTimeEMA > 33) {
    _bloomLevelTarget = 1; // <30fps → fast bloom
  } else if (_frameTimeEMA > 22) {
    _bloomLevelTarget = 2; // ~45fps → medium bloom
  } else if (_frameTimeEMA < 16) {
    _bloomLevelTarget = 3; // >=60fps → full bloom
  }
  // Smooth transition: only change by 1 level per frame to avoid visual popping
  if (_bloomLevel < _bloomLevelTarget) _bloomLevel++;
  else if (_bloomLevel > _bloomLevelTarget) _bloomLevel--;
}
// Animation loop is started in index.html after renderer is defined

// Debug helper: print world positions of first N particles for a given emitter.
// Call from browser console: window.debugEmitterParticles(0, 3)
window.debugEmitterParticles = function(emitterIdx, count) {
  const em = app.emitters[emitterIdx];
  if (!em) { console.log('No emitter at', emitterIdx); return; }
  const particles = getEmitterParticles(emitterIdx);
  const cfg = em.config || {};
  console.log(`--- Emitter #${emitterIdx} debug ---`);
  console.log('app.age=', app.age, 'paused=', app.paused, 'type=', em.type, 'visible=', em.visible);
  console.log('duration=', cfg.duration, 'looping=', cfg.looping, 'delay=', em.delay, '_lastEmitTick=', em._lastEmitTick);
  console.log('emissionRate=', cfg.emission?.emissionRate?.getValue ? cfg.emission.emissionRate.getValue(0, null) : 'none');
  console.log('bursts=', cfg.emission?.bursts?.map(b => ({ time: b.time, count: typeof b.count === 'object' && b.count.getValue ? b.count.getValue(0, null) : b.count, interval: b.interval, cycles: b.cycles, probability: b.probability })));
  console.log('startDelay=', cfg.startDelay?.getValue ? cfg.startDelay.getValue(0, null) : 'none');
  console.log('maxParticles=', cfg.maxParticles, 'shape=', cfg.shape?.shape?.type || cfg.shape?.shape?._type || cfg.shape?.type);
  if (cfg.shape && cfg.shape.shape) {
    const sh = cfg.shape.shape;
    console.log('shape cfg=', { type: sh.type, radius: sh.radius, angle: sh.angle, radiusThickness: sh.radiusThickness, arc: sh.arc });
  }
  console.log(`Has ${particles.length} particles`);
  if (em._lastSpawnError) console.log('Last spawn error:', em._lastSpawnError);
  const simSpace = cfg.simulationSpace ? cfg.simulationSpace : 'Local';
  const spaceTransform = getSpaceTransform({ _simSpace: simSpace }, em);
  const v = new THREE.Vector3();
  if (cfg.velocityOverLifetime) {
    console.log('VOL enable=', cfg.velocityOverLifetime.enable, 'mode=', cfg.velocityOverLifetime.orbitalMode, 'class=', cfg.velocityOverLifetime.constructor.name);
    if (particles.length > 0) {
      const p0 = particles[0];
      const add = cfg.velocityOverLifetime.getVelocityAddition ? cfg.velocityOverLifetime.getVelocityAddition(p0) : null;
      console.log('  p0.t=', p0.t, 'p0._t=', p0._t, 'addition=', add);
    }
  }
  for (let i = 0; i < Math.min(count || 3, particles.length); i++) {
    const p = particles[i];
    v.set(p.localPos.x, p.localPos.y, p.localPos.z).applyMatrix4(spaceTransform);
    const vel = p.vel || { x: 0, y: 0, z: 0 };
    console.log(`  p${i} age=${p.age.toFixed(2)} t=${p._t?.toFixed(3)} local=(${p.localPos.x.toFixed(2)},${p.localPos.y.toFixed(2)},${p.localPos.z.toFixed(2)}) world=(${v.x.toFixed(2)},${v.y.toFixed(2)},${v.z.toFixed(2)}) vel=(${vel.x.toFixed(4)},${vel.y.toFixed(4)},${vel.z.toFixed(4)})`);
  }
};

// Simple diagnostic: after 1 second, print which emitters' first 3 particles moved.
// Call from console: window.findStationaryEmitters()

// Restart the effect, advance N ticks, then pause for inspection.
// Usage: window.restartAndPause(5)
window.restartAndPause = function(ticks) {
  ticks = Math.max(1, ticks || 1);
  if (typeof restartEmitter === 'function') restartEmitter();
  else {
    app.age = 0;
    emitterParticles.clear();
    if (typeof orphanedTrails !== 'undefined') orphanedTrails.clear();
    if (typeof trailData !== 'undefined') trailData.clear();
    if (typeof trailEmitterData !== 'undefined') trailEmitterData.clear();
    app.emitters.forEach(em => { em._lastEmitTick = -1; });
  }
  // Advance N ticks so bursts emit and trails have time to record segments.
  app.tickAccum = 0;
  app.partialTicks = 0;
  for (let i = 0; i < ticks; i++) {
    app.age += 1;
    app.emitters.forEach((em, idx) => {
      if (em.visible === false) return;
      if (em.type === 'particle') {
        emitParticle(em, idx, 1 / 20, 1);
        updateParticles(1 / 20, em.config, idx, 1);
      }
      if (em.type === 'beam') renderBeam(em);
      if (em.type === 'trail') updateTrailEmitter(em, 1 / 20, idx);
    });
  }
  app.paused = true;
  renderParticles();
  console.log('Restarted and paused at age=' + app.age);
};

window.findStationaryEmitters = function() {
  const snap1 = {};
  const v = new THREE.Vector3();
  app.emitters.forEach((em, idx) => {
    if (em.type !== 'particle') return;
    const particles = getEmitterParticles(idx);
    if (!particles.length) return;
    const cfg = em.config || {};
    const simSpace = cfg.simulationSpace ? cfg.simulationSpace : 'Local';
    const spaceTransform = getSpaceTransform({ _simSpace: simSpace }, em);
    if (!spaceTransform || !spaceTransform.elements) {
      console.warn(`#${idx}: invalid space transform`);
      return;
    }
    snap1[idx] = particles.slice(0, 3).map(p => v.set(p.localPos.x, p.localPos.y, p.localPos.z).clone().applyMatrix4(spaceTransform).toArray());
  });
  console.log('Recording positions, wait 1 second...');
  setTimeout(() => {
    console.log('=== Stationary emitter check ===');
    Object.keys(snap1).forEach(idx => {
      const em = app.emitters[idx];
      const particles = getEmitterParticles(idx);
      if (!particles.length) { console.log(`#${idx}: no particles`); return; }
      const cfg = em.config || {};
      const simSpace = cfg.simulationSpace ? cfg.simulationSpace : 'Local';
      const spaceTransform = getSpaceTransform({ _simSpace: simSpace }, em);
      if (!spaceTransform || !spaceTransform.elements) { console.log(`#${idx}: invalid space transform`); return; }
      const snap2 = particles.slice(0, 3).map(p => v.set(p.localPos.x, p.localPos.y, p.localPos.z).clone().applyMatrix4(spaceTransform).toArray());
      const moved = snap1[idx].some((p1, i) => {
        const p2 = snap2[i];
        return Math.abs(p1[0] - p2[0]) > 0.001 || Math.abs(p1[1] - p2[1]) > 0.001 || Math.abs(p1[2] - p2[2]) > 0.001;
      });
      console.log(`#${idx}: ${moved ? 'MOVING' : 'STATIONARY'} (${particles.length} particles)`);
    });
  }, 1000);
};

// Call from browser console: window.debugTrails(15)
window.debugTrails = function(emitterIdx) {
  const em = app.emitters[emitterIdx];
  if (!em) { console.log('No emitter at', emitterIdx); return; }
  const cfg = em.config || {};
  console.log(`--- Trail debug for emitter #${emitterIdx} type=${em.type} ---`);
  const trScale = em.transform ? { sx: em.transform.sx, sy: em.transform.sy, sz: em.transform.sz } : 'N/A';
  console.log('emitter.visible=', em.visible, 'transform=', em.transform, 'scale=', trScale, 'simSpace=', cfg.simulationSpace);
  console.log('duration=', cfg.duration, 'looping=', cfg.looping, 'startDelay=', cfg.startDelay?.getValue ? cfg.startDelay.getValue(0, null) : cfg.startDelay);
  console.log('emission.rate=', cfg.emission?.emissionRate?.getValue ? cfg.emission.emissionRate.getValue(0, null) : cfg.emission?.emissionRate);
  if (cfg.emission?.bursts) {
    cfg.emission.bursts.forEach((b, i) => {
      const countVal = b.count?.getValue ? b.count.getValue(0, null) : b.count;
      console.log(`burst[${i}] time=${b.time} count=${countVal} countType=${b.count?.constructor?.name} interval=${b.interval} cycles=${b.cycles} probability=${b.probability}`);
    });
  }

  if (em.type === 'trail') {
    const data = getTrailEmitterData(emitterIdx);
    console.log('trail emitter data:', {
      rawSegments: data.rawSegments.length,
      smoothSegments: data.smoothSegments.length,
      delay: data.delay,
      isRemoved: data.isRemoved
    });
    if (data.rawSegments.length > 0) {
      const first = data.rawSegments[0];
      const last = data.rawSegments[data.rawSegments.length - 1];
      console.log('first seg pos=', first.pos, 'lifeTime=', first.lifeTime);
      console.log('last seg pos=', last.pos, 'lifeTime=', last.lifeTime);
    }
    const meshName = 'trailEmitterMesh_' + emitterIdx;
    const mesh = scene.getObjectByName(meshName);
    console.log('trailEmitterMesh exists=', !!mesh, 'visible=', mesh ? mesh.visible : 'N/A');
    return;
  }

  const particles = getEmitterParticles(emitterIdx);
  const trCfg = cfg.trails || {};
  console.log('particle count=', particles.length);
  console.log('trails.enable=', trCfg.enable, 'ratio=', trCfg.ratio, 'sizeAffectsWidth=', trCfg.sizeAffectsWidth);
  console.log('trails.material=', trCfg.material);
  console.log('trails.config=', trCfg.config);
  if (cfg.startSpeed) {
    try { console.log('startSpeed=', cfg.startSpeed.getValue ? cfg.startSpeed.getValue(0, null) : cfg.startSpeed); } catch(e){}
  }
  let segCount = 0;
  for (const p of particles) {
    if (p._trailSegments) segCount += p._trailSegments.length;
  }
  console.log('total trail segments=', segCount);
  for (let i = 0; i < Math.min(3, particles.length); i++) {
    const p = particles[i];
    const segs = p._trailSegments || [];
    console.log(`  p${i} age=${p.age?.toFixed(2)} t=${p._t?.toFixed(3)} color=0x${(p.color >>> 0).toString(16)} segs=${segs.length}`);
    if (segs.length > 0) {
      const first = segs[0];
      const last = segs[segs.length - 1];
      console.log(`    first pos=(${first.pos.x.toFixed(2)},${first.pos.y.toFixed(2)},${first.pos.z.toFixed(2)}) age=${first.age.toFixed(2)} maxAge=${first.maxAge.toFixed(2)}`);
      console.log(`    last pos=(${last.pos.x.toFixed(2)},${last.pos.y.toFixed(2)},${last.pos.z.toFixed(2)}) age=${last.age.toFixed(2)} maxAge=${last.maxAge.toFixed(2)}`);
    }
  }
  const meshKey = 'ptrail_' + emitterIdx;
  const mesh = particleTrailMeshes.get(meshKey);
  console.log('particleTrailMesh exists=', !!mesh, 'visible=', mesh ? mesh.visible : 'N/A');
  if (mesh && mesh.geometry) {
    const pos = mesh.geometry.attributes.position;
    console.log('particleTrailMesh vertices=', pos ? pos.count : 0);
  }
};
