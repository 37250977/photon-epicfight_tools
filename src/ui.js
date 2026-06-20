// Photon Particle Editor - UI logic

// ====== UI 逻辑 ======
function showCurveDialog(nf, label, onApply) {
  const overlay = document.getElementById('curveOverlay');
  if (!overlay) { alert('曲线编辑器不可用'); return; }
  const canvas = document.getElementById('curveCanvas');
  if (!canvas) { alert('曲线画布不可用'); return; }
  overlay.style.display = 'flex';
  // Fix canvas pixel size once to avoid layout thrashing during drag
  const canvasRect = canvas.getBoundingClientRect();
  canvas.width = Math.round(canvasRect.width);
  canvas.height = Math.round(canvasRect.height);
  // Support both Curve (curves) and RandomCurve (curves0 / curves1)
  let isRandom = nf instanceof RandomCurve;
  let segs;
  if (isRandom) {
    segs = nf.curves0 ? JSON.parse(JSON.stringify(nf.curves0)) : createDefaultECBCurves();
  } else {
    segs = nf.curves ? JSON.parse(JSON.stringify(nf.curves)) : createDefaultECBCurves();
  }
  let editingIdx = 0, editingControl = 'c1';
  let lower = nf.lower !== undefined ? nf.lower : 0;
  let upper = nf.upper !== undefined ? nf.upper : 1;
  let lockCP = nf.lockControlPoint !== undefined ? nf.lockControlPoint : false;
  let dragType = null, dragStartX = 0, dragStartY = 0;

  function toCanvas(v) {
    const w = canvas.width, h = canvas.height;
    return { x: v.x * (w - 40) + 20, y: h - 20 - v.y * (h - 40) };
  }
  function fromCanvas(cx, cy) {
    const w = canvas.width, h = canvas.height;
    return { x: (cx - 20) / (w - 40), y: (h - 20 - cy) / (h - 40) };
  }
  function draw() {
    const ctx = canvas.getContext('2d');
    // Use fixed canvas pixel dimensions set at dialog open time
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    // Grid
    ctx.strokeStyle = '#333'; ctx.lineWidth = 0.5;
    for (let i = 0; i <= 10; i++) {
      const x = 20 + i * (w - 40) / 10;
      const y = 20 + i * (h - 40) / 10;
      ctx.beginPath(); ctx.moveTo(x, 20); ctx.lineTo(x, h - 20); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(20, y); ctx.lineTo(w - 20, y); ctx.stroke();
    }
    // Curves
    for (let si = 0; si < segs.length; si++) {
      const s = segs[si];
      ctx.strokeStyle = si === editingIdx ? '#4af' : '#888';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let t = 0; t <= 1; t += 0.02) {
        const p = evaluateCBCurve(s, t);
        const cp = toCanvas(p);
        if (t === 0) ctx.moveTo(cp.x, cp.y); else ctx.lineTo(cp.x, cp.y);
      }
      ctx.stroke();
      // Draw control lines
      if (si === editingIdx) {
        ctx.strokeStyle = '#f80'; ctx.lineWidth = 1;
        ctx.beginPath();
        const cp0 = toCanvas(s.p0), cc0 = toCanvas(s.c0), cc1 = toCanvas(s.c1), cp1 = toCanvas(s.p1);
        ctx.moveTo(cp0.x, cp0.y); ctx.lineTo(cc0.x, cc0.y); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cp1.x, cp1.y); ctx.lineTo(cc1.x, cc1.y); ctx.stroke();
      }
    }
    // Points
    for (let si = 0; si < segs.length; si++) {
      const s = segs[si];
      const active = si === editingIdx;
      const drawDot = (v, color, r) => {
        const p = toCanvas(v);
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(p.x, p.y, r || 5, 0, Math.PI * 2); ctx.fill();
      };
      drawDot(s.p0, active ? '#fff' : '#aaa', 5);
      drawDot(s.p1, active ? '#fff' : '#aaa', 5);
      if (active) {
        drawDot(s.c0, '#f80', 4);
        drawDot(s.c1, '#f80', 4);
      }
    }
    // Value range bar
    const barY = 5;
    ctx.fillStyle = '#222'; ctx.fillRect(20, barY, w - 40, 10);
    const rangeH = (upper - lower);
    ctx.fillStyle = 'rgba(0,150,255,0.3)';
    ctx.fillRect(20, barY + (1 - upper) * 10, (w - 40) * (upper - lower), 10 * (upper - lower));
  }
  function findNearest(mx, my) {
    let best = null, bestDist = 15;
    for (let si = 0; si < segs.length; si++) {
      const s = segs[si];
      const pts = [{ p: s.p0, type: 'p0' }, { p: s.c0, type: 'c0' }, { p: s.c1, type: 'c1' }, { p: s.p1, type: 'p1' }];
      for (const pt of pts) {
        const cp = toCanvas(pt.p);
        const d = Math.sqrt((mx - cp.x) ** 2 + (my - cp.y) ** 2);
        if (d < bestDist) { bestDist = d; best = { segIdx: si, type: pt.type }; }
      }
    }
    return best;
  }
  function clampPoint(p) {
    p.x = Math.max(0, Math.min(1, p.x));
    p.y = Math.max(lower, Math.min(upper, p.y));
  }
  function onMouseDown(e) {
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    e.preventDefault();
    const hit = findNearest(mx, my);
    if (hit) {
      editingIdx = hit.segIdx;
      if (hit.type === 'c0' || hit.type === 'c1') {
        dragType = hit.type;
      } else {
        dragType = hit.type;
      }
    } else {
      const clickPt = fromCanvas(mx, my);
      for (let si = 0; si < segs.length; si++) {
        const s = segs[si];
        if (clickPt.x >= s.p0.x && clickPt.x <= s.p1.x) {
          const t = (clickPt.x - s.p0.x) / (s.p1.x - s.p0.x + 0.0001);
          const mid = evaluateCBCurve(s, t);
          const newSeg1 = {
            p0: { ...s.p0 }, c0: { ...s.c0 },
            c1: { x: s.p0.x + (s.c1.x - s.p0.x) * t * 0.5, y: mid.y },
            p1: { x: mid.x, y: mid.y }
          };
          const newSeg2 = {
            p0: { x: mid.x, y: mid.y },
            c0: { x: mid.x + (s.p1.x - mid.x) * 0.5, y: mid.y },
            c1: { ...s.c1 }, p1: { ...s.p1 }
          };
          segs.splice(si, 1, newSeg1, newSeg2);
          editingIdx = clickPt.x - s.p0.x < s.p1.x - clickPt.x ? si : si + 1;
          dragType = 'p1';
          break;
        }
      }
    }
    dragStartX = mx; dragStartY = my;
    draw();
  }
  function onMouseMove(e) {
    if (!dragType) return;
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const newPt = fromCanvas(mx, my);
    const s = segs[editingIdx];
    if (dragType === 'p0') {
      const dx = newPt.x - s.p0.x;
      const dy = newPt.y - s.p0.y;
      s.p0.x = Math.max(segs.length > 1 && editingIdx > 0 ? segs[editingIdx - 1].p1.x : 0, Math.min(1, newPt.x));
      s.p0.y = Math.max(lower, Math.min(upper, newPt.y));
      s.c0.x += dx; s.c0.y += dy;
      if (lockCP) {
        s.c1.x -= dx; s.c1.y -= dy;
      }
      clampPoint(s.c0); clampPoint(s.c1);
      if (editingIdx < segs.length - 1) {
        segs[editingIdx + 1].p0.x = s.p1.x;
        segs[editingIdx + 1].p0.y = s.p1.y;
      }
    } else if (dragType === 'p1') {
      const dx = newPt.x - s.p1.x;
      const dy = newPt.y - s.p1.y;
      s.p1.x = Math.min(segs.length > 1 && editingIdx < segs.length - 1 ? segs[editingIdx + 1].p0.x : 1, Math.max(0, newPt.x));
      s.p1.y = Math.max(lower, Math.min(upper, newPt.y));
      s.c1.x += dx; s.c1.y += dy;
      if (lockCP) {
        s.c0.x -= dx; s.c0.y -= dy;
      }
      clampPoint(s.c0); clampPoint(s.c1);
      if (editingIdx < segs.length - 1) {
        segs[editingIdx + 1].p0.x = s.p1.x;
        segs[editingIdx + 1].p0.y = s.p1.y;
      }
    } else if (dragType === 'c0') {
      s.c0.x = newPt.x;
      s.c0.y = Math.max(lower, Math.min(upper, newPt.y));
      if (lockCP) {
        const dx = s.p0.x - s.c0.x;
        const dy = s.p0.y - s.c0.y;
        s.c1.x = s.p1.x + dx;
        s.c1.y = s.p1.y + dy;
      }
    } else if (dragType === 'c1') {
      s.c1.x = newPt.x;
      s.c1.y = Math.max(lower, Math.min(upper, newPt.y));
      if (lockCP) {
        const dx = s.p1.x - s.c1.x;
        const dy = s.p1.y - s.c1.y;
        s.c0.x = s.p0.x + dx;
        s.c0.y = s.p0.y + dy;
      }
    }
    draw();
  }
  function onMouseUp() { dragType = null; }
  function onMouseLeave() { dragType = null; }
  function cleanup() {
    canvas.removeEventListener('mousedown', onMouseDown);
    canvas.removeEventListener('mousemove', onMouseMove);
    canvas.removeEventListener('mouseup', onMouseUp);
    canvas.removeEventListener('mouseleave', onMouseLeave);
  }
  canvas.addEventListener('mousedown', onMouseDown);
  canvas.addEventListener('mousemove', onMouseMove);
  canvas.addEventListener('mouseup', onMouseUp);
  canvas.addEventListener('mouseleave', onMouseLeave);

  document.getElementById('curveCloseBtn').onclick = () => { if (overlay) { overlay.style.display = 'none'; cleanup(); } };
  document.getElementById('curveResetBtn').onclick = () => {
    segs = [{ p0:{x:0,y:0}, c0:{x:0.3,y:0}, c1:{x:0.7,y:1}, p1:{x:1,y:1} }];
    editingIdx = 0; lower = 0; upper = 1;
    draw();
  };
  // Lower/Upper inputs
  const lowerInput = document.getElementById('curveLower');
  const upperInput = document.getElementById('curveUpper');
  const lockInput = document.getElementById('curveLockCP');
  if (lowerInput) lowerInput.value = lower;
  if (upperInput) upperInput.value = upper;
  if (lockInput) lockInput.checked = lockCP;
  if (lowerInput) lowerInput.oninput = () => { lower = parseFloat(lowerInput.value) || 0; segs.forEach(s => { s.p0.y = Math.max(lower, s.p0.y); s.p1.y = Math.max(lower, s.p1.y); }); draw(); };
  if (upperInput) upperInput.oninput = () => { upper = parseFloat(upperInput.value) || 1; segs.forEach(s => { s.p0.y = Math.min(upper, s.p0.y); s.p1.y = Math.min(upper, s.p1.y); }); draw(); };
  if (lockInput) lockInput.onchange = () => { lockCP = lockInput.checked; };

  document.getElementById('curveApplyBtn').onclick = () => {
    // Validate: segs must not have overlapping or reversed x ranges
    let valid = true;
    for (let i = 0; i < segs.length; i++) {
      if (segs[i].p0.x >= segs[i].p1.x) { valid = false; break; }
      if (i > 0 && segs[i].p0.x !== segs[i - 1].p1.x) { valid = false; break; }
    }
    if (!valid) { alert('曲线段重叠或顺序错误'); return; }
    if (isRandom) {
      nf.curves0 = segs;
      nf.curves1 = segs;
    } else {
      nf.curves = segs;
    }
    nf.lower = lower;
    nf.upper = upper;
    nf.lockControlPoint = lockCP;
    overlay.style.display = 'none';
    cleanup();
    if (onApply) onApply();
  };
  draw();
}

function showColorDialog(color, onApply) {
  const overlay = document.getElementById('colorOverlay');
  if (!overlay) return;
  const picker = document.getElementById('colorPicker');
  if (!picker) return;
  overlay.style.display = 'flex';
  // Convert ARGB to hex for native picker
  const r = Math.round(color.r * 255).toString(16).padStart(2, '0');
  const g = Math.round(color.g * 255).toString(16).padStart(2, '0');
  const b = Math.round(color.b * 255).toString(16).padStart(2, '0');
  picker.value = `#${r}${g}${b}`;
  picker.oninput = () => {
    const hex = picker.value;
    const rr = parseInt(hex.slice(1, 3), 16) / 255;
    const gg = parseInt(hex.slice(3, 5), 16) / 255;
    const bb = parseInt(hex.slice(5, 7), 16) / 255;
    color.r = rr; color.g = gg; color.b = bb;
    updateColorPreview();
  };
  // Alpha slider
  const alphaSlider = document.getElementById('colorAlphaSlider');
  if (alphaSlider) {
    alphaSlider.value = Math.round(color.a * 100);
    alphaSlider.oninput = () => {
      color.a = parseInt(alphaSlider.value) / 100;
      const valEl = document.getElementById('colorAlphaVal');
      if (valEl) valEl.textContent = alphaSlider.value + '%';
      updateColorPreview();
    };
  }
  document.getElementById('colorCloseBtn').onclick = () => { if (overlay) overlay.style.display = 'none'; };
  document.getElementById('colorApplyBtn').onclick = () => {
    if (overlay) overlay.style.display = 'none';
    if (onApply) onApply();
  };
}

function updateColorPreview() {
  const sel = getSelectedEmitter();
  if (!sel) return;
  const sc = sel.config.startColor;
  if (sc && sc.r !== undefined) {
    const r = Math.round(sc.r * 255), g = Math.round(sc.g * 255), b = Math.round(sc.b * 255), a = Math.round(sc.a * 255);
    const preview = document.getElementById('startColorPreview');
    if (preview) {
      preview.style.backgroundColor = `rgba(${r},${g},${b},${sc.a})`;
      const num = sc.number !== undefined ? sc.number : (sc.val !== undefined ? sc.val : 0xFFFFFFFF);
      preview.title = `ARGB: #${(num >>> 0).toString(16).padStart(8,'0').toUpperCase()}`;
    }
  }
}

// ====== 属性面板渲染 ======
function updatePropertiesPanel() {
  const sel = getSelectedEmitter();
  const panel = document.getElementById('paramContent');
  if (!sel) { panel.innerHTML = '<p class="text-gray-500 p-4">请选择一个发射器</p>'; return; }
  const cfg = sel.config;
  if (!cfg) { panel.innerHTML = '<p class="text-gray-500 p-4">配置不存在</p>'; return; }

  // Save current section open states before rebuild
  const openStates = {};
  panel.querySelectorAll('.sec').forEach(sec => {
    const titleEl = sec.querySelector('.sec-title');
    if (titleEl) {
      openStates[titleEl.textContent.trim()] = sec.classList.contains('open');
    }
  });

  // Build HTML based on emitter type
  let html = '';
  if (sel.type === 'particle') {
    html += buildParticleProperties(cfg, sel);
  } else if (sel.type === 'beam') {
    html += buildBeamProperties(cfg);
  } else if (sel.type === 'trail') {
    html += buildTrailProperties(cfg);
  }
  panel.innerHTML = html;

  // Restore section open states after rebuild
  panel.querySelectorAll('.sec').forEach(sec => {
    const titleEl = sec.querySelector('.sec-title');
    if (titleEl) {
      const title = titleEl.textContent.trim();
      if (openStates.hasOwnProperty(title)) {
        if (openStates[title]) {
          sec.classList.add('open');
          const arrow = sec.querySelector('.sec-arrow');
          if (arrow) arrow.classList.add('down');
        } else {
          sec.classList.remove('open');
          const arrow = sec.querySelector('.sec-arrow');
          if (arrow) arrow.classList.remove('down');
        }
      }
    }
  });

  bindPropertyEvents(cfg, sel);
}

function buildParticleProperties(cfg, sel) {
  let html = '';
  const sec = (title, body, open, isOpt, enabled) => {
    let cls = 'sec' + (open ? ' open' : '') + (isOpt ? ' opt' : '') + (isOpt && enabled ? ' enabled' : '');
    let tog = isOpt ? `<div class="sec-toggle" data-toggle="${title}">✓</div>` : '';
    let arrowCls = open ? 'sec-arrow down' : 'sec-arrow';
    return `<div class="${cls}"><div class="sec-h">${tog}<div class="${arrowCls}"></div><span class="sec-title">${title}</span></div><div class="sec-body">${body}</div></div>`;
  };
  const fld = (label, content) => `<div class="fld">${label ? `<div class="fld-l">${label}</div>` : ''}<div class="fld-r">${content}</div></div>`;

  // === Basic Settings ===
  let basicHtml = '';
  basicHtml += fld('持续时间 (ticks)', `<input type="number" id="propDuration" value="${cfg.duration}" min="1">`);
  basicHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="propLooping" ${cfg.looping?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">循环播放</label></div></div>`;
  basicHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="propPrewarm" ${cfg.prewarm?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">预热 (Prewarm)</label></div></div>`;
  basicHtml += fld('初始延迟 (秒)', `<input type="number" id="propDelay" value="${sel?.delay ?? 0}" min="0" step="0.1">`);
  html += sec('基本设置', basicHtml, true);

  // === Emission ===
  const em = cfg.emission;
  let emisHtml = '';
  emisHtml += fld('发射率', buildNFInput(em.emissionRate, 'emissionRate', true));
  emisHtml += `<div class="fld-hint">提示: 发射率为负值时启用按距离发射 (|rate| 个/方块)</div>`;
  emisHtml += fld('发射模式', `<select id="emissionMode"><option value="Random" ${em.emissionMode==='Random'?'selected':''}>Random</option><option value="Exacting" ${em.emissionMode==='Exacting'?'selected':''}>Exacting</option></select>`);
  // Bursts section
  let burstsHtml = '';
  if (em.bursts && em.bursts.length > 0) {
    em.bursts.forEach((b, i) => {
      const burstOpen = b._open ? ' open' : '';
      const burstChecked = b._enabled !== false ? 'checked' : '';
      const bt = b.time instanceof NF ? (b.time.number || 0) : (b.time || 0);
      const bc = b.count instanceof NF ? (b.count.number || 1) : (b.count || 1);
      const bcy = b.cycles !== undefined ? b.cycles : 1;
      const bin = b.interval !== undefined ? b.interval : 1;
      const bpr = b.probability !== undefined ? b.probability : 1;
      burstsHtml += `<div class="sec${burstOpen}" style="margin-left:8px;border-left:2px solid #2a3a5a;padding-left:6px;margin-bottom:2px">`;
      burstsHtml += `<div class="sec-h" data-burst="${i}"><input type="checkbox" class="burst-enabled" data-idx="${i}" ${burstChecked} style="margin-right:4px"><span class="sec-title" style="font-size:11px">burst</span><div class="sec-arrow${burstOpen ? ' down' : ''}"></div></div>`;
      burstsHtml += `<div class="sec-body">`;
      burstsHtml += fld('时间', `<input type="number" id="burst_time_${i}" value="${bt}" min="0" step="1" style="width:100%;padding:2px 6px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px">`);
      burstsHtml += fld('数量', buildNFInput(b.count, `burst_count_${i}`, true));
      burstsHtml += fld('循环次数', `<input type="number" id="burst_cycles_${i}" value="${bcy}" min="0" step="1" style="width:100%;padding:2px 6px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px">`);
      burstsHtml += fld('间隔', `<input type="number" id="burst_interval_${i}" value="${bin}" min="0" step="1" style="width:100%;padding:2px 6px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px">`);
      burstsHtml += fld('概率', `<input type="number" id="burst_probability_${i}" value="${bpr}" min="0" max="1" step="0.01" style="width:100%;padding:2px 6px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px">`);
      burstsHtml += `<div class="fld"><div class="fld-r"><button class="btn btn-sec remove-burst-btn" data-idx="${i}" style="padding:2px 8px;font-size:10px">删除 burst</button></div></div>`;
      burstsHtml += `</div></div>`;
    });
  }
  emisHtml += `<div class="sec" id="burstsSec"><div class="sec-h" data-section="bursts"><span class="sec-title">bursts</span><div class="sec-arrow"></div><div class="fld-act" style="margin-left:auto;margin-right:6px"><button class="btn btn-sec" id="addBurstBtn" style="padding:2px 8px;font-size:11px">+</button></div></div><div class="sec-body">${burstsHtml}</div></div>`;
  html += sec('发射设置', emisHtml, true);

  // === Shape ===
  // cfg.shape is ShapeSetting instance; cfg.shape.shape is the actual shape config
  const shapeSetting = cfg.shape;
  const sh = shapeSetting.shape || shapeSetting;  // shape config object with type, radius, etc.
  let shapeHtml = '';
  shapeHtml += fld('形状类型', `<select id="shapeType"><optgroup label="3D 形状">${['sphere','box','cone','cylinder','hemisphere','torus'].map(t => `<option value="${t}" ${sh.type===t?'selected':''}>${t}</option>`).join('')}</optgroup><optgroup label="2D 形状">${['circle'].map(t => `<option value="${t}" ${sh.type===t?'selected':''}>${t}</option>`).join('')}</optgroup><optgroup label="点/线">${['dot','point','line'].map(t => `<option value="${t}" ${sh.type===t?'selected':''}>${t}</option>`).join('')}</optgroup></select>`);
  shapeHtml += `<div style="margin-left:8px;border-left:2px solid #2a3a5a;padding-left:6px;margin-bottom:2px">`;
  shapeHtml += buildShapeFields(sh, fld);
  shapeHtml += `</div>`;
  // position / rotation / scale (NF3, separate axes)
  const shapeNF3 = (label, prefix, nf3) => {
    let h = `<div class="fld"><div class="fld-l">${label}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">X</span>${buildNFInput(nf3.x, prefix + '_x', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">Y</span>${buildNFInput(nf3.y, prefix + '_y', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px"><span style="font-size:10px;color:#667;width:14px;flex:none">Z</span>${buildNFInput(nf3.z, prefix + '_z', true)}</div></div>`;
    return h;
  };
  shapeHtml += shapeNF3('发射位置', 'shapePos', shapeSetting.position || {x:new Constant(0),y:new Constant(0),z:new Constant(0)});
  shapeHtml += shapeNF3('发射旋转', 'shapeRot', shapeSetting.rotation || {x:new Constant(0),y:new Constant(0),z:new Constant(0)});
  shapeHtml += shapeNF3('发射缩放', 'shapeScale', shapeSetting.scale || {x:new Constant(1),y:new Constant(1),z:new Constant(1)});
  html += sec('发射形状', shapeHtml, true);

  // === Start Values ===
  let startHtml = '';
  startHtml += fld('初始生命周期 (ticks)', buildNFInput(cfg.startLifetime, 'startLifetime', true));
  startHtml += fld('初始速度', buildNFInput(cfg.startSpeed, 'startSpeed', true));
  // startSize: NumberFunction3 with All in one / Separate mode (matches native NumberFunction3Config)
  const ss = cfg.startSize;
  const ssAio = ss._allInOne !== false;
  startHtml += `<div class="fld"><div class="fld-l">初始大小</div><div class="fld-r"><select id="startSize_mode" style="width:100%"><option value="all" ${ssAio?'selected':''}>All in one</option><option value="sep" ${!ssAio?'selected':''}>Separate</option></select></div></div>`;
  startHtml += `<div id="startSize_all" style="display:${ssAio?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px">${buildNFInput(ss.x, 'startSize_all', true)}</div></div>`;
  startHtml += `<div id="startSize_sep" style="display:${!ssAio?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">X</span>${buildNFInput(ss.x, 'startSize_x', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">Y</span>${buildNFInput(ss.y, 'startSize_y', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px"><span style="font-size:10px;color:#667;width:14px;flex:none">Z</span>${buildNFInput(ss.z, 'startSize_z', true)}</div></div>`;
  // startRotation: NumberFunction3 with All in one / Separate mode (matches native NumberFunction3Config)
  const sr = cfg.startRotation;
  const srAio = sr._allInOne !== false;
  startHtml += `<div class="fld"><div class="fld-l">初始旋转</div><div class="fld-r"><select id="startRot_mode" style="width:100%"><option value="all" ${srAio?'selected':''}>All in one</option><option value="sep" ${!srAio?'selected':''}>Separate</option></select></div></div>`;
  startHtml += `<div id="startRot_all" style="display:${srAio?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px">${buildNFInput(sr.x, 'startRot_all', true)}</div></div>`;
  startHtml += `<div id="startRot_sep" style="display:${!srAio?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">X</span>${buildNFInput(sr.x, 'startRot_x', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">Y</span>${buildNFInput(sr.y, 'startRot_y', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px"><span style="font-size:10px;color:#667;width:14px;flex:none">Z</span>${buildNFInput(sr.z, 'startRot_z', true)}</div></div>`;
  // startColor with type selector (Color/RandomColor/Gradient/RandomGradient)
  const sc = cfg.startColor;
  const scType = sc.constructor.name;
  startHtml += `<div class="fld"><div class="fld-l">初始颜色</div><div class="fld-r"><select id="startColorType" style="width:100px;padding:2px 4px;font-size:11px;background:#0f3460;color:#eee;border:1px solid #2a3a5a;border-radius:4px;appearance:auto;-webkit-appearance:auto"><option value="Color" ${scType==='Color'?'selected':''}>Color</option><option value="RandomColor" ${scType==='RandomColor'?'selected':''}>RandomColor</option><option value="Gradient" ${scType==='Gradient'?'selected':''}>Gradient</option><option value="RandomGradient" ${scType==='RandomGradient'?'selected':''}>RandomGradient</option></select></div></div>`;
  startHtml += `<div id="startColorArea" style="margin-top:4px">`;
  if (scType === 'Color') {
    startHtml += `<div class="fld-r" style="display:flex;align-items:center;gap:4px"><button class="btn btn-sec" id="editStartColorBtn">编辑颜色</button><div id="startColorPreview" style="width:28px;height:28px;border:1px solid #555;border-radius:4px;display:inline-block;background-color:rgba(${Math.round(sc.r*255)},${Math.round(sc.g*255)},${Math.round(sc.b*255)},${sc.a})"></div></div>`;
  } else if (scType === 'RandomColor') {
    const minC = new Color(sc.a !== undefined ? sc.a : 0xFF808080);
    const maxC = new Color(sc.b !== undefined ? sc.b : 0xFFFFFFFF);
    startHtml += `<div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:30px;flex:none">Min</span><button class="btn btn-sec" id="editStartColorMinBtn">编辑</button><div id="startColorMinPreview" style="width:20px;height:20px;border:1px solid #555;border-radius:4px;display:inline-block;background-color:rgba(${Math.round(minC.r*255)},${Math.round(minC.g*255)},${Math.round(minC.b*255)},${minC.a})"></div></div>`;
    startHtml += `<div class="fld-r" style="display:flex;align-items:center;gap:4px"><span style="font-size:10px;color:#667;width:30px;flex:none">Max</span><button class="btn btn-sec" id="editStartColorMaxBtn">编辑</button><div id="startColorMaxPreview" style="width:20px;height:20px;border:1px solid #555;border-radius:4px;display:inline-block;background-color:rgba(${Math.round(maxC.r*255)},${Math.round(maxC.g*255)},${Math.round(maxC.b*255)},${maxC.a})"></div></div>`;
  } else if (scType === 'Gradient' || scType === 'RandomGradient') {
    startHtml += `<div class="fld-r"><button class="btn btn-sec" id="editStartColorBtn">编辑渐变</button></div>`;
  }
  startHtml += `</div>`;
  startHtml += fld('模拟空间', `<select id="simSpace"><option value="Local" ${cfg.simulationSpace==='Local'?'selected':''}>Local</option><option value="World" ${cfg.simulationSpace==='World'?'selected':''}>World</option></select>`);
  startHtml += fld('最大粒子数', `<input type="number" id="maxParticles" value="${cfg.maxParticles}" min="1">`);
  startHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="parallelUpdate" ${cfg.parallelUpdate?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">并行更新</label></div></div>`;
  startHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="parallelRendering" ${cfg.parallelRendering?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">并行渲染</label></div></div>`;
  html += sec('初始值', startHtml, true);

  // === Velocity over Lifetime (optional) ===
  const vol = cfg.velocityOverLifetime;
  let volHtml = '';
  {
    const volAio = vol._allInOne !== false;
    volHtml += `<div class="fld"><div class="fld-l">线性速度</div><div class="fld-r"><select id="vol_mode" style="width:100%"><option value="all" ${volAio?'selected':''}>All in one</option><option value="sep" ${!volAio?'selected':''}>Separate</option></select></div></div>`;
    volHtml += `<div id="vol_all" style="display:${volAio?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px">${buildNFInput(vol.linear.x, 'vol_linear_all', true)}</div></div>`;
    volHtml += `<div id="vol_sep" style="display:${!volAio?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">X</span>${buildNFInput(vol.linear.x, 'vol_linear_x', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">Y</span>${buildNFInput(vol.linear.y, 'vol_linear_y', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px"><span style="font-size:10px;color:#667;width:14px;flex:none">Z</span>${buildNFInput(vol.linear.z, 'vol_linear_z', true)}</div></div>`;
    volHtml += fld('轨道模式', `<select id="volOrbitalMode"><option value="LinearVelocity" ${vol.orbitalMode==='LinearVelocity'?'selected':''}>LinearVelocity</option><option value="AngularVelocity" ${vol.orbitalMode==='AngularVelocity'?'selected':''}>AngularVelocity</option><option value="FixedVelocity" ${vol.orbitalMode==='FixedVelocity'?'selected':''}>FixedVelocity</option></select>`);
    volHtml += `<div class="fld"><div class="fld-l">轨道速度</div><div class="fld-r"><select id="volOrbital_mode" style="width:100%"><option value="all" ${vol._orbitalAllInOne!==false?'selected':''}>All in one</option><option value="sep" ${vol._orbitalAllInOne===false?'selected':''}>Separate</option></select></div></div>`;
    volHtml += `<div id="volOrbital_all" style="display:${vol._orbitalAllInOne!==false?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px">${buildNFInput(vol.orbital.x, 'vol_orbital_all', true)}</div></div>`;
    volHtml += `<div id="volOrbital_sep" style="display:${vol._orbitalAllInOne===false?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">X</span>${buildNFInput(vol.orbital.x, 'vol_orbital_x', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">Y</span>${buildNFInput(vol.orbital.y, 'vol_orbital_y', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px"><span style="font-size:10px;color:#667;width:14px;flex:none">Z</span>${buildNFInput(vol.orbital.z, 'vol_orbital_z', true)}</div></div>`;
    volHtml += `<div class="fld"><div class="fld-l">偏移</div><div class="fld-r"><select id="volOffset_mode" style="width:100%"><option value="all" ${vol._offsetAllInOne!==false?'selected':''}>All in one</option><option value="sep" ${vol._offsetAllInOne===false?'selected':''}>Separate</option></select></div></div>`;
    volHtml += `<div id="volOffset_all" style="display:${vol._offsetAllInOne!==false?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px">${buildNFInput(vol.offset.x, 'vol_offset_all', true)}</div></div>`;
    volHtml += `<div id="volOffset_sep" style="display:${vol._offsetAllInOne===false?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">X</span>${buildNFInput(vol.offset.x, 'vol_offset_x', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">Y</span>${buildNFInput(vol.offset.y, 'vol_offset_y', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px"><span style="font-size:10px;color:#667;width:14px;flex:none">Z</span>${buildNFInput(vol.offset.z, 'vol_offset_z', true)}</div></div>`;
    volHtml += fld('速度修正', buildNFInput(vol.speedModifier, 'vol_speedModifier', true));
  }
  html += sec('生命周期内速度', volHtml, false, true, vol.enable);

  // === Inherit Velocity (optional) ===
  const iv = cfg.inheritVelocity;
  let ivHtml = '';
  {
    ivHtml += fld('模式', `<select id="ivMode"><option value="Initial" ${iv.mode==='Initial'?'selected':''}>Initial</option><option value="Current" ${iv.mode==='Current'?'selected':''}>Current</option></select>`);
    ivHtml += fld('倍率', buildNFInput(iv.multiply, 'iv_multiply', true));
  }
  html += sec('继承速度', ivHtml, false, true, iv.enable);

  // === Lifetime by Emitter Speed (optional) ===
  const les = cfg.lifetimeByEmitterSpeed;
  let lesHtml = '';
  {
    lesHtml += fld('倍率', buildNFInput(les.multiplier, 'les_multiplier', true));
    lesHtml += fld('速度范围', `<div class="fld-sp"><input type="number" id="lesSpeedMin" value="${les.speedRange.a}" step="0.1" style="flex:1"><span style="font-size:10px;color:#667">~</span><input type="number" id="lesSpeedMax" value="${les.speedRange.b}" step="0.1" style="flex:1"></div>`);
  }
  html += sec('发射器速度控制生命周期', lesHtml, false, true, les.enable);

  // === Force over Lifetime (optional) ===
  const fol = cfg.forceOverLifetime;
  let folHtml = '';
  {
    const folAio = fol._allInOne !== false;
    folHtml += `<div class="fld"><div class="fld-l">力</div><div class="fld-r"><select id="fol_mode" style="width:100%"><option value="all" ${folAio?'selected':''}>All in one</option><option value="sep" ${!folAio?'selected':''}>Separate</option></select></div></div>`;
    folHtml += `<div id="fol_all" style="display:${folAio?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px">${buildNFInput(fol.force.x, 'fol_force_all', true)}</div></div>`;
    folHtml += `<div id="fol_sep" style="display:${!folAio?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">X</span>${buildNFInput(fol.force.x, 'fol_force_x', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">Y</span>${buildNFInput(fol.force.y, 'fol_force_y', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px"><span style="font-size:10px;color:#667;width:14px;flex:none">Z</span>${buildNFInput(fol.force.z, 'fol_force_z', true)}</div></div>`;
    folHtml += fld('模拟空间', `<select id="folSimSpace"><option value="Local" ${fol.simulationSpace==='Local'?'selected':''}>Local</option><option value="World" ${fol.simulationSpace==='World'?'selected':''}>World</option></select>`);
  }
  html += sec('生命周期内力', folHtml, false, true, fol.enable);

  // === Color over Lifetime (optional) ===
  const col = cfg.colorOverLifetime;
  let colHtml = '';
  {
    const colType = col.color ? col.color.constructor.name : 'Gradient';
    colHtml += fld('颜色', `<select id="colType" style="width:100px;padding:2px 4px;font-size:11px;background:#0f3460;color:#eee;border:1px solid #2a3a5a;border-radius:4px;appearance:auto;-webkit-appearance:auto"><option value="Gradient" ${colType==='Gradient'?'selected':''}>Gradient</option><option value="RandomGradient" ${colType==='RandomGradient'?'selected':''}>RandomGradient</option></select><button class="btn btn-sec edit-color-btn" data-nf="colorOverLifetime">编辑</button>`);
  }
  html += sec('生命周期内颜色', colHtml, false, true, col.enable);

  // === Color by Speed (optional) ===
  const cbs = cfg.colorBySpeed;
  let cbsHtml = '';
  {
    const cbsType = cbs.color ? cbs.color.constructor.name : 'Gradient';
    cbsHtml += fld('颜色', `<select id="cbsType" style="width:100px;padding:2px 4px;font-size:11px;background:#0f3460;color:#eee;border:1px solid #2a3a5a;border-radius:4px;appearance:auto;-webkit-appearance:auto"><option value="Gradient" ${cbsType==='Gradient'?'selected':''}>Gradient</option><option value="RandomGradient" ${cbsType==='RandomGradient'?'selected':''}>RandomGradient</option></select><button class="btn btn-sec edit-color-btn" data-nf="colorBySpeed">编辑</button>`);
    cbsHtml += fld('速度范围', `<div class="fld-sp"><input type="number" id="cbsSpeedMin" value="${cbs.speedRange.a}" step="0.1" style="flex:1"><span style="font-size:10px;color:#667">~</span><input type="number" id="cbsSpeedMax" value="${cbs.speedRange.b}" step="0.1" style="flex:1"></div>`);
  }
  html += sec('速度控制颜色', cbsHtml, false, true, cbs.enable);

  // === Size over Lifetime (optional) ===
  const sol = cfg.sizeOverLifetime;
  let solHtml = '';
  {
    const solAio = sol._allInOne !== false;
    solHtml += `<div class="fld"><div class="fld-l">大小</div><div class="fld-r"><select id="sol_mode" style="width:100%"><option value="all" ${solAio?'selected':''}>All in one</option><option value="sep" ${!solAio?'selected':''}>Separate</option></select></div></div>`;
    solHtml += `<div id="sol_all" style="display:${solAio?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px">${buildNFInput(sol.size.x, 'sol_size_all', true)}</div></div>`;
    solHtml += `<div id="sol_sep" style="display:${!solAio?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">X</span>${buildNFInput(sol.size.x, 'sol_size_x', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">Y</span>${buildNFInput(sol.size.y, 'sol_size_y', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px"><span style="font-size:10px;color:#667;width:14px;flex:none">Z</span>${buildNFInput(sol.size.z, 'sol_size_z', true)}</div></div>`;
  }
  html += sec('生命周期内大小', solHtml, false, true, sol.enable);

  // === Size by Speed (optional) ===
  const sbs = cfg.sizeBySpeed;
  let sbsHtml = '';
  {
    const sbsAio = sbs._allInOne !== false;
    sbsHtml += `<div class="fld"><div class="fld-l">大小</div><div class="fld-r"><select id="sbs_mode" style="width:100%"><option value="all" ${sbsAio?'selected':''}>All in one</option><option value="sep" ${!sbsAio?'selected':''}>Separate</option></select></div></div>`;
    sbsHtml += `<div id="sbs_all" style="display:${sbsAio?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px">${buildNFInput(sbs.size.x, 'sbs_size_all', true)}</div></div>`;
    sbsHtml += `<div id="sbs_sep" style="display:${!sbsAio?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">X</span>${buildNFInput(sbs.size.x, 'sbs_size_x', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">Y</span>${buildNFInput(sbs.size.y, 'sbs_size_y', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px"><span style="font-size:10px;color:#667;width:14px;flex:none">Z</span>${buildNFInput(sbs.size.z, 'sbs_size_z', true)}</div></div>`;
    sbsHtml += fld('速度范围', `<div class="fld-sp"><input type="number" id="sbsSpeedMin" value="${sbs.speedRange.a}" step="0.1" style="flex:1"><span style="font-size:10px;color:#667">~</span><input type="number" id="sbsSpeedMax" value="${sbs.speedRange.b}" step="0.1" style="flex:1"></div>`);
  }
  html += sec('速度控制大小', sbsHtml, false, true, sbs.enable);

  // === Rotation Over Lifetime (optional) ===
  let rolHtml = '';
  const rol = cfg.rotationOverLifetime;
  {
    rolHtml += `<div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:30px;flex:none">Roll</span>${buildNFInput(rol.roll, 'rol_roll', true)}</div>`;
    rolHtml += `<div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:30px;flex:none">Pitch</span>${buildNFInput(rol.pitch, 'rol_pitch', true)}</div>`;
    rolHtml += `<div class="fld-r" style="display:flex;align-items:center;gap:4px"><span style="font-size:10px;color:#667;width:30px;flex:none">Yaw</span>${buildNFInput(rol.yaw, 'rol_yaw', true)}</div>`;
  }
  html += sec('生命周期内旋转', rolHtml, false, true, rol.enable);

  // === Rotation by Speed (optional) ===
  let rbsHtml = '';
  const rbs = cfg.rotationBySpeed;
  {
    rbsHtml += `<div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:30px;flex:none">Roll</span>${buildNFInput(rbs.roll, 'rbs_roll', true)}</div>`;
    rbsHtml += `<div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:30px;flex:none">Pitch</span>${buildNFInput(rbs.pitch, 'rbs_pitch', true)}</div>`;
    rbsHtml += `<div class="fld-r" style="display:flex;align-items:center;gap:4px"><span style="font-size:10px;color:#667;width:30px;flex:none">Yaw</span>${buildNFInput(rbs.yaw, 'rbs_yaw', true)}</div>`;
    rbsHtml += fld('速度范围', `<div class="fld-sp"><input type="number" id="rbsSpeedMin" value="${rbs.speedRange.a}" step="0.1" style="flex:1"><span style="font-size:10px;color:#667">~</span><input type="number" id="rbsSpeedMax" value="${rbs.speedRange.b}" step="0.1" style="flex:1"></div>`);
  }
  html += sec('速度控制旋转', rbsHtml, false, true, rbs.enable);

  // === Noise (optional) ===
  const noise = cfg.noise;
  let noiseHtml = '';
  {
    // Noise preview canvas
    noiseHtml += `<div class="fld"><div class="fld-l" style="font-size:11px;color:#8899aa">噪声预览</div><div class="fld-r"><canvas id="noisePreviewCanvas" width="100" height="100" style="border:1px solid #333;border-radius:4px;background:#0a0a1e"></canvas></div></div>`;
    noiseHtml += fld('频率', `<input type="number" id="noiseFrequency" value="${noise.frequency}" step="0.1" style="flex:1">`);
    noiseHtml += fld('质量', `<select id="noiseQuality" style="width:100%"><option value="Noise1D" ${noise.quality==='Noise1D'?'selected':''}>Noise1D</option><option value="Noise2D" ${noise.quality==='Noise2D'?'selected':''}>Noise2D</option><option value="Noise3D" ${noise.quality==='Noise3D'?'selected':''}>Noise3D</option></select>`);
    const noiseAio = noise._allInOne !== false;
    noiseHtml += `<div class="fld"><div class="fld-l">位置噪声</div><div class="fld-r"><select id="noisePos_mode" style="width:100%"><option value="all" ${noiseAio?'selected':''}>All in one</option><option value="sep" ${!noiseAio?'selected':''}>Separate</option></select></div></div>`;
    noiseHtml += `<div id="noisePos_all" style="display:${noiseAio?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px">${buildNFInput(noise.position.x, 'noisePos_all', true)}</div></div>`;
    noiseHtml += `<div id="noisePos_sep" style="display:${!noiseAio?'block':'none'}"><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">X</span>${buildNFInput(noise.position.x, 'noisePos_x', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px;margin-bottom:2px"><span style="font-size:10px;color:#667;width:14px;flex:none">Y</span>${buildNFInput(noise.position.y, 'noisePos_y', true)}</div><div class="fld-r" style="display:flex;align-items:center;gap:4px"><span style="font-size:10px;color:#667;width:14px;flex:none">Z</span>${buildNFInput(noise.position.z, 'noisePos_z', true)}</div></div>`;
    noiseHtml += fld('大小噪声', buildNFInput(noise.size, 'noiseSize', true));
    noiseHtml += fld('旋转噪声', buildNFInput(noise.rotation, 'noiseRotation', true));
    noiseHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="noiseRemapEnable" ${noise.remap.enable?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">重映射</label></div></div>`;
    if (noise.remap.enable) {
      noiseHtml += `<div class="fld"><div class="fld-r" style="display:flex;align-items:center;gap:4px"><button class="edit-curve-btn" data-nf="noiseRemap" style="flex:none;padding:2px 8px;font-size:11px">编辑曲线</button></div></div>`;
    }
  }
  html += sec('噪声', noiseHtml, false, true, noise.enable);

  // === UV Animation (optional) ===
  const uva = cfg.uvAnimation;
  let uvaHtml = '';
  {
    uvaHtml += fld('平铺 X', `<input type="number" id="uvaTileX" value="${uva.tiles.a}" min="1" step="1">`);
    uvaHtml += fld('平铺 Y', `<input type="number" id="uvaTileY" value="${uva.tiles.b}" min="1" step="1">`);
    uvaHtml += fld('动画模式', `<select id="uvaAnim"><option value="WholeSheet" ${uva.animation==='WholeSheet'?'selected':''}>WholeSheet</option><option value="SingleRow" ${uva.animation==='SingleRow'?'selected':''}>SingleRow</option></select>`);
    uvaHtml += fld('帧随时间', buildNFInput(uva.frameOverTime, 'uvaFrameOverTime', true));
    uvaHtml += fld('起始帧', buildNFInput(uva.startFrame, 'uvaStartFrame', true));
    uvaHtml += fld('循环次数', `<input type="number" id="uvaCycle" value="${uva.cycle}" min="0" step="0.1">`);
  }
  html += sec('UV 动画', uvaHtml, false, true, uva.enable);

  // === Trails (optional) ===
  const tr = cfg.trails;
  let trHtml = '';
  {
    trHtml += fld('比例', `<input type="number" id="trRatio" value="${tr.ratio}" min="0" max="1" step="0.01">`);
    trHtml += fld('生命周期', buildNFInput(tr.lifetime, 'trLifetime', true));
    trHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="trDieWithParticles" ${tr.dieWithParticles?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">粒子死亡时销毁</label></div></div>`;
    trHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="trSizeAffectsWidth" ${tr.sizeAffectsWidth?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">大小影响宽度</label></div></div>`;
    trHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="trSizeAffectsLifetime" ${tr.sizeAffectsLifetime?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">大小影响生命周期</label></div></div>`;
    trHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="trInheritColor" ${tr.inheritParticleColor?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">继承粒子颜色</label></div></div>`;
    trHtml += fld('颜色随生命周期', buildColorNFInput(tr.colorOverLifetime, 'trailsColorOverLifetime', true));
    // Trail sub-emitter config (duration, looping, startDelay)
    trHtml += fld('持续时间', `<input type="number" id="trDuration" value="${cfg.duration}" min="1">`);
    trHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="trLooping" ${cfg.looping?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">循环</label></div></div>`;
    trHtml += fld('起始延迟', buildNFInput(cfg.startDelay, 'trStartDelay', true));
    const trConfig = tr.config || {};
    trHtml += fld('最小顶点距离', `<input type="number" id="trMinDist" value="${trConfig.minVertexDistance !== undefined ? trConfig.minVertexDistance : 0.05}" min="0.001" step="0.01">`);
    trHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="trSmooth" ${trConfig.smoothInterpolation?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">平滑插值</label></div></div>`;
    trHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="trCalcSmoothByShader" ${trConfig.calculateSmoothByShader?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">着色器平滑计算</label></div></div>`;
    trHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="trParallel" ${trConfig.parallelRendering !== false ? 'checked' : ''}><label style="font-size:11px;color:#8899aa;margin-left:4px">并行渲染</label></div></div>`;
    trHtml += fld('UV 模式', `<select id="trUVMode"><option value="Stretch" ${trConfig.uvMode === 'Stretch' || !trConfig.uvMode ? 'selected' : ''}>Stretch</option><option value="Tile" ${trConfig.uvMode === 'Tile' ? 'selected' : ''}>Tile</option></select>`);
    trHtml += fld('宽度随拖尾', buildNFInput(tr.config && tr.config.widthOverTrail ? tr.config.widthOverTrail : (tr.widthOverTrail || new Constant(0.5)), 'trWidth', true));
    trHtml += fld('颜色随拖尾', buildColorNFInput(tr.config && tr.config.colorOverTrail ? tr.config.colorOverTrail : (tr.colorOverTrail || new Gradient()), 'trailsColorOverTrail', true));
    // Sub-panels: Material, Renderer, Fixed Light, UV Animation (trail-specific)
    // --- Trail Material (same layout as particle material) ---
    const trMat = tr.material || { enable: true };
    if (trMat.enable === undefined) trMat.enable = true;
    const trMm = trMat.material || {};
    const trBm = trMat.blendMode || {};
    let trTexDataSrc = trMm._texData && trMm._texData.length > 10 ? trMm._texData : '';
    if (!trTexDataSrc && trMm.texture && appResources && appResources.textures) {
      const match = appResources.textures.find(t => t.path === trMm.texture);
      if (match && match.data && match.data.length > 10) trTexDataSrc = match.data;
    }
    let trMatHtml = '';
    if (trTexDataSrc) {
      trMatHtml += `<div class="fld"><div class="fld-l">纹理预览</div><div class="fld-r tex-drop-target" data-trail-tex="1" style="justify-content:center" ondragover="onTexDragOver(event)" ondrop="onTexDrop(event)"><img src="${trTexDataSrc}" style="width:64px;height:64px;object-fit:contain;border:1px solid #555;border-radius:4px;background:#0a1020;pointer-events:none"></div></div>`;
    } else {
      trMatHtml += `<div class="fld"><div class="fld-l">纹理预览</div><div class="fld-r tex-drop-target" data-trail-tex="1" style="justify-content:center" ondragover="onTexDragOver(event)" ondrop="onTexDrop(event)"><div style="width:64px;height:64px;border:2px dashed #3a4a6a;border-radius:4px;display:flex;align-items:center;justify-content:center"><span style="font-size:10px;color:#556">无纹理</span></div></div></div>`;
    }
    const _trBlendFactors = ['Zero','One','SourceColor','OneMinusSourceColor','SourceAlpha','OneMinusSourceAlpha','DestinationColor','OneMinusDestinationColor','DestinationAlpha','OneMinusDestinationAlpha','ConstantColor','OneMinusConstantColor','ConstantAlpha','OneMinusConstantAlpha'];
    const _trBlendOps = ['Add','Subtract','ReverseSubtract','Min','Max'];
    const _trSelOpt = (opts, val) => opts.map(o => `<option value="${o}" ${val===o?'selected':''}>${o}</option>`).join('');
    let trBlendHtml = '';
    trBlendHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="trMatEnableBlend" ${trBm.enableBlend!==false?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">启用混合</label></div></div>`;
    trBlendHtml += fld('源颜色因子', `<select id="trMatSrcColor">${_trSelOpt(_trBlendFactors, trBm.src||'SourceAlpha')}</select>`);
    trBlendHtml += fld('目标颜色因子', `<select id="trMatDstColor">${_trSelOpt(_trBlendFactors, trBm.dst||'OneMinusSourceAlpha')}</select>`);
    trBlendHtml += fld('源透明因子', `<select id="trMatSrcAlpha">${_trSelOpt(_trBlendFactors, trBm.srcAlpha||'One')}</select>`);
    trBlendHtml += fld('目标透明因子', `<select id="trMatDstAlpha">${_trSelOpt(_trBlendFactors, trBm.dstAlpha||'OneMinusSourceAlpha')}</select>`);
    trBlendHtml += fld('混合函数', `<select id="trMatBlendFunc">${_trSelOpt(_trBlendOps, trBm.op||trBm.blendFunc||'Add')}</select>`);
    trMatHtml += sec('混合模式', trBlendHtml, false);
    trMatHtml += `<div class="fld"><div class="fld-l">背面剔除</div><div class="fld-r" style="gap:8px"><label style="font-size:11px;color:#8899aa"><input type="radio" name="trMatCull" id="trMatCullOn" value="true" ${trMat.cull!==false?'checked':''}> 开</label><label style="font-size:11px;color:#8899aa"><input type="radio" name="trMatCull" id="trMatCullOff" value="false" ${trMat.cull===false?'checked':''}> 关</label></div></div>`;
    trMatHtml += `<div class="fld"><div class="fld-l">深度测试</div><div class="fld-r" style="gap:8px"><label style="font-size:11px;color:#8899aa"><input type="radio" name="trMatDepthTest" id="trMatDepthTestOn" value="true" ${trMat.depthTest!==false?'checked':''}> 开</label><label style="font-size:11px;color:#8899aa"><input type="radio" name="trMatDepthTest" id="trMatDepthTestOff" value="false" ${trMat.depthTest===false?'checked':''}> 关</label></div></div>`;
    trMatHtml += `<div class="fld"><div class="fld-l">深度写入</div><div class="fld-r" style="gap:8px"><label style="font-size:11px;color:#8899aa"><input type="radio" name="trMatDepthMask" id="trMatDepthMaskOn" value="true" ${trMat.depthMask===true?'checked':''}> 开</label><label style="font-size:11px;color:#8899aa"><input type="radio" name="trMatDepthMask" id="trMatDepthMaskOff" value="false" ${trMat.depthMask!==true?'checked':''}> 关</label></div></div>`;
    let trSettingHtml = '';
    trSettingHtml += `<div class="fld"><div class="fld-l">预览</div><div class="fld-r" style="justify-content:center"><div style="width:64px;height:64px;border:1px solid #555;border-radius:4px;background:#0a1020;display:flex;align-items:center;justify-content:center"><span style="font-size:10px;color:#556">着色器</span></div></div></div>`;
    trSettingHtml += `<div class="fld"><div class="fld-r"><button class="btn btn-sec" id="trMatRecompileBtn" style="width:100%">重新编译</button></div></div>`;
    trSettingHtml += fld('着色器路径', `<input type="text" id="trMatShader" value="${trMm.shader||''}" placeholder="photon:shaders/...">`);
    const trUniforms = trMm.uniformTag && trMm.uniformTag.uniforms ? trMm.uniformTag.uniforms : {};
    let trUniHtml = '<div id="trMatUniformList" style="display:flex;flex-direction:column;gap:4px">';
    let trUniIdx = 0;
    for (const uName in trUniforms) {
      const uVal = Array.isArray(trUniforms[uName]) ? trUniforms[uName].join(', ') : String(trUniforms[uName]);
      trUniHtml += `<div class="mat-uni-row" data-idx="${trUniIdx}" data-uname="${uName}" style="display:flex;gap:4px;align-items:center"><input type="text" class="mat-uni-name" value="${uName}" placeholder="名称" style="flex:1;min-width:0"><input type="text" class="mat-uni-val" value="${uVal}" placeholder="值" style="flex:2;min-width:0"><button class="btn btn-sec mat-uni-del" style="flex-shrink:0;padding:2px 6px">-</button></div>`;
      trUniIdx++;
    }
    trUniHtml += '</div>';
    trUniHtml += `<div class="fld"><div class="fld-r"><button class="btn btn-sec" id="trMatAddUniform" style="width:100%;margin-top:4px">+ 添加 Uniform</button></div></div>`;
    trSettingHtml += fld('Uniform 设置', trUniHtml);
    trMatHtml += sec('着色器设置', trSettingHtml, false);
    const trMatEnabled = trMat.enable !== undefined ? trMat.enable : !!(trMm.texture || trMm.shader || trMm._type || trMat.cull===false || trMat.depthTest===false || trMat.depthMask);
    trHtml += sec('材质', trMatHtml, false, true, trMatEnabled);

    // --- Trail Renderer (same layout as particle renderer) ---
    const trRen = tr.renderer || {};
    let trRenHtml = '';
    trRenHtml += fld('渲染模式', `<select id="trRenMode"><option value="Billboard" ${trRen.renderMode==='Billboard'?'selected':''}>Billboard</option><option value="Horizontal" ${trRen.renderMode==='Horizontal'?'selected':''}>Horizontal</option><option value="Vertical" ${trRen.renderMode==='Vertical'?'selected':''}>Vertical</option><option value="VerticalBillboard" ${trRen.renderMode==='VerticalBillboard'?'selected':''}>VerticalBillboard</option><option value="Model" ${trRen.renderMode==='Model'?'selected':''}>Model</option></select>`);
    trRenHtml += fld('渲染层', `<select id="trRenLayer"><option value="Opaque" ${trRen.layer==='Opaque'?'selected':''}>Opaque</option><option value="Translucent" ${trRen.layer==='Translucent'?'selected':''}>Translucent</option></select>`);
    trRenHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="trRenBloom" ${trRen.bloomEffect?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">发光效果</label></div></div>`;
    const trBc = trRen.bloomColor || { r: 1, g: 1, b: 1 };
    trRenHtml += `<div class="fld"><div class="fld-l">发光颜色</div><div class="fld-r"><button id="trRenBloomColorBtn" style="width:24px;height:16px;border:1px solid #555;border-radius:2px;background:rgb(${Math.round((trBc.r||0)*255)},${Math.round((trBc.g||0)*255)},${Math.round((trBc.b||0)*255)})"></button></div></div>`;
    const trCul = trRen.cull || { enable: false, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 } };
    trRenHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="trRenCullEnable" ${trCul.enable?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">裁剪</label></div></div>`;
    if (trCul.enable) {
      trRenHtml += fld('起始 (X/Y/Z)', `<div class="fld-sp"><span style="font-size:10px;color:#667;width:14px">X</span><input type="number" id="trRenCullFrom_x" value="${trCul.from.x||0}" step="0.1"><span style="font-size:10px;color:#667;width:14px">Y</span><input type="number" id="trRenCullFrom_y" value="${trCul.from.y||0}" step="0.1"><span style="font-size:10px;color:#667;width:14px">Z</span><input type="number" id="trRenCullFrom_z" value="${trCul.from.z||0}" step="0.1"></div>`);
      trRenHtml += fld('结束 (X/Y/Z)', `<div class="fld-sp"><span style="font-size:10px;color:#667;width:14px">X</span><input type="number" id="trRenCullTo_x" value="${trCul.to.x||0}" step="0.1"><span style="font-size:10px;color:#667;width:14px">Y</span><input type="number" id="trRenCullTo_y" value="${trCul.to.y||0}" step="0.1"><span style="font-size:10px;color:#667;width:14px">Z</span><input type="number" id="trRenCullTo_z" value="${trCul.to.z||0}" step="0.1"></div>`);
    }
    const trRenEnabled = trRen.enable !== undefined ? trRen.enable : (trRen.bloomEffect || trRen.renderMode !== 'Billboard' || trRen.layer !== 'Translucent' || trCul.enable);
    trHtml += sec('渲染器', trRenHtml, false, true, trRenEnabled);

    // --- Trail Fixed Light (same layout as particle fixed light) ---
    const trLt = tr.lights || {};
    let trLtHtml = '';
    trLtHtml += fld('天空光照', buildNFInput(trLt.skyLight, 'trSkyLight', true));
    trLtHtml += fld('方块光照', buildNFInput(trLt.blockLight, 'trBlockLight', true));
    const trLtEnabled = trLt.enable;
    trHtml += sec('固定光源', trLtHtml, false, true, trLtEnabled);

    // --- Trail UV Animation (same layout as particle UV animation) ---
    const trUva = tr.uvAnimation || {};
    let trUvaHtml = '';
    trUvaHtml += fld('平铺 X', `<input type="number" id="trUvaTileX" value="${trUva.tiles.a}" min="1" step="1">`);
    trUvaHtml += fld('平铺 Y', `<input type="number" id="trUvaTileY" value="${trUva.tiles.b}" min="1" step="1">`);
    trUvaHtml += fld('动画模式', `<select id="trUvaAnim"><option value="WholeSheet" ${trUva.animation==='WholeSheet'?'selected':''}>WholeSheet</option><option value="SingleRow" ${trUva.animation==='SingleRow'?'selected':''}>SingleRow</option></select>`);
    trUvaHtml += fld('帧随时间', buildNFInput(trUva.frameOverTime, 'trUvaFrameOverTime', true));
    trUvaHtml += fld('起始帧', buildNFInput(trUva.startFrame, 'trUvaStartFrame', true));
    trUvaHtml += fld('循环次数', `<input type="number" id="trUvaCycle" value="${trUva.cycle}" min="0" step="0.1">`);
    const trUvaEnabled = trUva.enable;
    trHtml += sec('UV 动画', trUvaHtml, false, true, trUvaEnabled);
  }
  html += sec('拖尾', trHtml, false, true, tr.enable);

  // === Sub Emitters (optional) ===
  const sub = cfg.subEmitters || { enable: false, emitters: [] };
  let subHtml = '';
  {
    // Build emitter name candidates list (all emitters in the project)
    const emitterNames = (app.emitters || []).map(e => e.name || '').filter(n => n);
    // Emitters list
    let emittersHtml = '';
    if (sub.emitters && sub.emitters.length > 0) {
      sub.emitters.forEach((e, i) => {
        const emitterOpen = e._open ? ' open' : '';
        const enabled = e._enabled !== false;
        // Build dropdown options for emitter selector
        let emitterOpts = `<option value="">-- 选择发射器 --</option>`;
        emitterNames.forEach(n => {
          emitterOpts += `<option value="${n}" ${e.emitter === n ? 'selected' : ''}>${n}</option>`;
        });
        emittersHtml += `<div class="sec${emitterOpen}" style="margin-left:8px;border-left:2px solid #2a3a5a;padding-left:6px;margin-bottom:2px">`;
        emittersHtml += `<div class="sec-h" data-sub-emitter="${i}"><input type="checkbox" class="sub-emitter-enabled" data-idx="${i}" ${enabled?'checked':''} style="margin-right:4px"><span class="sec-title" style="font-size:11px;color:${enabled?'#00d9ff':'#8899aa'}">${e.emitter || 'emitter #' + (i+1)}</span><div class="sec-arrow${emitterOpen ? ' down' : ''}"></div></div>`;
        emittersHtml += `<div class="sec-body">`;
        emittersHtml += fld('发射器', `<select id="sub_emitter_${i}" style="width:100%;padding:2px 6px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px">${emitterOpts}</select>`);
        emittersHtml += fld('事件', `<select id="sub_event_${i}" style="width:100%;padding:2px 6px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px"><option value="Birth" ${e.event==='Birth'?'selected':''}>Birth (出生)</option><option value="Death" ${e.event==='Death'?'selected':''}>Death (死亡)</option><option value="Collision" ${e.event==='Collision'?'selected':''}>Collision (碰撞)</option><option value="FirstCollision" ${e.event==='FirstCollision'?'selected':''}>FirstCollision (首次碰撞)</option><option value="Tick" ${e.event==='Tick'?'selected':''}>Tick (每tick)</option></select>`);
        emittersHtml += fld('发射概率', buildNFInput(e.emitProbability || new Constant(0), `sub_emitProbability_${i}`, true));
        emittersHtml += fld('Tick间隔', `<input type="number" id="sub_tickInterval_${i}" value="${e.tickInterval!==undefined?e.tickInterval:1}" min="1" step="1" style="width:100%;padding:2px 6px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px">`);
        emittersHtml += `<div class="fld"><div class="fld-r" style="display:flex;flex-wrap:wrap;gap:8px"><label style="font-size:11px;color:#8899aa"><input type="checkbox" id="sub_inheritColor_${i}" ${e.inheritColor?'checked':''}> 继承颜色</label><label style="font-size:11px;color:#8899aa"><input type="checkbox" id="sub_inheritSize_${i}" ${e.inheritSize?'checked':''}> 继承大小</label><label style="font-size:11px;color:#8899aa"><input type="checkbox" id="sub_inheritRotation_${i}" ${e.inheritRotation?'checked':''}> 继承旋转</label><label style="font-size:11px;color:#8899aa"><input type="checkbox" id="sub_inheritLifetime_${i}" ${e.inheritLifetime?'checked':''}> 继承生命周期</label><label style="font-size:11px;color:#8899aa"><input type="checkbox" id="sub_inheritDuration_${i}" ${e.inheritDuration?'checked':''}> 继承持续时间</label></div></div>`;
        emittersHtml += `<div class="fld"><div class="fld-r"><button class="btn btn-sec remove-sub-emitter-btn" data-idx="${i}" style="padding:2px 8px;font-size:10px">删除</button></div></div>`;
        emittersHtml += `</div></div>`;
      });
    }
    subHtml += `<div class="fld"><div class="fld-r" style="display:flex;align-items:center;justify-content:space-between"><span style="font-size:12px;color:#8899aa">子发射器列表</span><button class="btn btn-sec" id="addSubEmitterBtn" style="padding:2px 10px;font-size:11px">+ 添加</button></div></div>`;
    subHtml += `<div style="margin-top:4px">${emittersHtml}</div>`;
  }
  html += sec('子发射器', subHtml, false, true, sub.enable);

  // === Fixed Light (optional) ===
  const lt = cfg.lights;
  let lightHtml = '';
  lightHtml += fld('天空光照', buildNFInput(lt.skyLight, 'skyLight', true));
  lightHtml += fld('方块光照', buildNFInput(lt.blockLight, 'blockLight', true));
  const lightEnabled = lt.enable;
  html += sec('固定光照', lightHtml, false, true, lightEnabled);

  // === Physics (optional) ===
  const ph = cfg.physics;
  let physHtml = '';
  physHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="hasCollision" ${ph.hasCollision?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">碰撞</label></div></div>`;
  physHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="removedWhenCollided" ${ph.removedWhenCollided?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">碰撞后移除</label></div></div>`;
  physHtml += fld('摩擦', buildNFInput(ph.friction, 'friction', true));
  physHtml += fld('重力', buildNFInput(ph.gravity, 'gravity', true));
  physHtml += fld('反弹概率', buildNFInput(ph.bounceChance, 'bounceChance', true));
  physHtml += fld('反弹速度', buildNFInput(ph.bounceRate, 'bounceRate', true));
  physHtml += fld('反弹扩散', buildNFInput(ph.bounceSpreadRate, 'bounceSpreadRate', true));
  const physEnabled = ph.hasCollision || ph.removedWhenCollided || (ph.gravity && _nfVal(ph.gravity) !== 0) || (ph.friction && _nfVal(ph.friction) !== 0) || (ph.bounceChance && _nfVal(ph.bounceChance) !== 0) || (ph.bounceRate && _nfVal(ph.bounceRate) !== 0) || (ph.bounceSpreadRate && _nfVal(ph.bounceSpreadRate) !== 0);
  html += sec('物理', physHtml, false, true, physEnabled);

  // === Drag (optional) ===
  const dr = cfg.drag;
  let dragHtml = '';
  if (dr) {
    dragHtml += fld('阻力', buildNFInput(dr.drag, 'drag', true));
    dragHtml += `<div class="fld-hint">阻力值越大粒子减速越快 (0=无阻力, 1=快速停止)</div>`;
  }
  const dragEnabled = dr && dr.enable && (dr.drag && _nfVal(dr.drag) !== 0);
  html += sec('阻力 (Drag)', dragHtml, false, true, dragEnabled);

  // === Renderer (optional) ===
  const ren = cfg.renderer;
  let renHtml = '';
  renHtml += fld('渲染模式', `<select id="renderMode"><option value="Billboard" ${ren.renderMode==='Billboard'?'selected':''}>Billboard</option><option value="Horizontal" ${ren.renderMode==='Horizontal'?'selected':''}>Horizontal</option><option value="Vertical" ${ren.renderMode==='Vertical'?'selected':''}>Vertical</option><option value="VerticalBillboard" ${ren.renderMode==='VerticalBillboard'?'selected':''}>VerticalBillboard</option><option value="Model" ${ren.renderMode==='Model'?'selected':''}>Model</option></select>`);
  renHtml += fld('渲染层', `<select id="layer"><option value="Opaque" ${ren.layer==='Opaque'?'selected':''}>Opaque</option><option value="Translucent" ${ren.layer==='Translucent'?'selected':''}>Translucent</option></select>`);
  renHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="bloomEffect" ${ren.bloomEffect?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">发光效果</label></div></div>`;
  const bc = ren.bloomColor || { r: 1, g: 1, b: 1 };
  renHtml += `<div class="fld"><div class="fld-l">发光颜色</div><div class="fld-r"><button id="bloomColorBtn" style="width:24px;height:16px;border:1px solid #555;border-radius:2px;background:rgb(${Math.round((bc.r||0)*255)},${Math.round((bc.g||0)*255)},${Math.round((bc.b||0)*255)})"></button></div></div>`;
  const cul = ren.cull || { enable: false, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 } };
  renHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="cullEnable" ${cul.enable?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">裁剪</label></div></div>`;
  if (cul.enable) {
    renHtml += fld('起始 (X/Y/Z)', `<div class="fld-sp"><span style="font-size:10px;color:#667;width:14px">X</span><input type="number" id="cullFrom_x" value="${cul.from.x||0}" step="0.1"><span style="font-size:10px;color:#667;width:14px">Y</span><input type="number" id="cullFrom_y" value="${cul.from.y||0}" step="0.1"><span style="font-size:10px;color:#667;width:14px">Z</span><input type="number" id="cullFrom_z" value="${cul.from.z||0}" step="0.1"></div>`);
    renHtml += fld('结束 (X/Y/Z)', `<div class="fld-sp"><span style="font-size:10px;color:#667;width:14px">X</span><input type="number" id="cullTo_x" value="${cul.to.x||0}" step="0.1"><span style="font-size:10px;color:#667;width:14px">Y</span><input type="number" id="cullTo_y" value="${cul.to.y||0}" step="0.1"><span style="font-size:10px;color:#667;width:14px">Z</span><input type="number" id="cullTo_z" value="${cul.to.z||0}" step="0.1"></div>`);
  }
  const renEnabled = ren.bloomEffect || ren.renderMode !== 'Billboard' || ren.layer !== 'Translucent' || cul.enable;
  html += sec('渲染器', renHtml, false, true, renEnabled);

  // === Material ===
  const mat = cfg.material || {};
  const mm = mat.material || {};
  const bm = mat.blendMode || {};

  // Resolve texture data: prefer _texData (uploaded), fallback to appResources by path
  let texDataSrc = mm._texData && mm._texData.length > 10 ? mm._texData : '';
  if (!texDataSrc && mm.texture && appResources && appResources.textures) {
    const match = appResources.textures.find(t => t.path === mm.texture);
    if (match && match.data && match.data.length > 10) texDataSrc = match.data;
  }

  const blendFactors = ['Zero','One','SourceColor','OneMinusSourceColor','SourceAlpha','OneMinusSourceAlpha','DestinationColor','OneMinusDestinationColor','DestinationAlpha','OneMinusDestinationAlpha','ConstantColor','OneMinusConstantColor','ConstantAlpha','OneMinusConstantAlpha'];
  const blendOps = ['Add','Subtract','ReverseSubtract','Min','Max'];
  const selOpt = (opts, val) => opts.map(o => `<option value="${o}" ${val===o?'selected':''}>${o}</option>`).join('');

  let matHtml = '';
  // preview
  if (texDataSrc) {
    matHtml += `<div class="fld"><div class="fld-l">纹理预览</div><div class="fld-r tex-drop-target" style="justify-content:center" ondragover="onTexDragOver(event)" ondrop="onTexDrop(event)"><img src="${texDataSrc}" style="width:64px;height:64px;object-fit:contain;border:1px solid #555;border-radius:4px;background:#0a1020;pointer-events:none"></div></div>`;
  } else {
    matHtml += `<div class="fld"><div class="fld-l">纹理预览</div><div class="fld-r tex-drop-target" style="justify-content:center" ondragover="onTexDragOver(event)" ondrop="onTexDrop(event)"><div style="width:64px;height:64px;border:2px dashed #3a4a6a;border-radius:4px;display:flex;align-items:center;justify-content:center"><span style="font-size:10px;color:#556">无纹理</span></div></div></div>`;
  }

  // Blend Mode sub-section (matches native BlendMode)
  let blendHtml = '';
  blendHtml += `<div class="fld"><div class="fld-r"><input type="checkbox" id="matEnableBlend" ${bm.enableBlend!==false?'checked':''}><label style="font-size:11px;color:#8899aa;margin-left:4px">启用混合</label></div></div>`;
  blendHtml += fld('源颜色因子', `<select id="matSrcColor">${selOpt(blendFactors, bm.src||'SourceAlpha')}</select>`);
  blendHtml += fld('目标颜色因子', `<select id="matDstColor">${selOpt(blendFactors, bm.dst||'OneMinusSourceAlpha')}</select>`);
  blendHtml += fld('源透明因子', `<select id="matSrcAlpha">${selOpt(blendFactors, bm.srcAlpha||'One')}</select>`);
  blendHtml += fld('目标透明因子', `<select id="matDstAlpha">${selOpt(blendFactors, bm.dstAlpha||'OneMinusSourceAlpha')}</select>`);
  blendHtml += fld('混合函数', `<select id="matBlendFunc">${selOpt(blendOps, bm.op||bm.blendFunc||'Add')}</select>`);
  matHtml += sec('混合模式', blendHtml, false);

  // cull / depthTest / depthMask
  matHtml += `<div class="fld"><div class="fld-l">背面剔除</div><div class="fld-r" style="gap:8px"><label style="font-size:11px;color:#8899aa"><input type="radio" name="matCull" id="matCullOn" value="true" ${mat.cull!==false?'checked':''}> 开</label><label style="font-size:11px;color:#8899aa"><input type="radio" name="matCull" id="matCullOff" value="false" ${mat.cull===false?'checked':''}> 关</label></div></div>`;
  matHtml += `<div class="fld"><div class="fld-l">深度测试</div><div class="fld-r" style="gap:8px"><label style="font-size:11px;color:#8899aa"><input type="radio" name="matDepthTest" id="matDepthTestOn" value="true" ${mat.depthTest!==false?'checked':''}> 开</label><label style="font-size:11px;color:#8899aa"><input type="radio" name="matDepthTest" id="matDepthTestOff" value="false" ${mat.depthTest===false?'checked':''}> 关</label></div></div>`;
  matHtml += `<div class="fld"><div class="fld-l">深度写入</div><div class="fld-r" style="gap:8px"><label style="font-size:11px;color:#8899aa"><input type="radio" name="matDepthMask" id="matDepthMaskOn" value="true" ${mat.depthMask===true?'checked':''}> 开</label><label style="font-size:11px;color:#8899aa"><input type="radio" name="matDepthMask" id="matDepthMaskOff" value="false" ${mat.depthMask!==true?'checked':''}> 关</label></div></div>`;

  // Setting sub-section
  let settingHtml = '';
  // shader preview placeholder (small square)
  settingHtml += `<div class="fld"><div class="fld-l">预览</div><div class="fld-r" style="justify-content:center"><div style="width:64px;height:64px;border:1px solid #555;border-radius:4px;background:#0a1020;display:flex;align-items:center;justify-content:center"><span style="font-size:10px;color:#556">着色器</span></div></div></div>`;
  settingHtml += `<div class="fld"><div class="fld-r"><button class="btn btn-sec" id="matRecompileBtn" style="width:100%">重新编译</button></div></div>`;
  settingHtml += fld('着色器路径', `<input type="text" id="matShader" value="${mm.shader||''}" placeholder="photon:shaders/...">`);
  // uniform settings dynamic list
  const uniforms = mm.uniformTag && mm.uniformTag.uniforms ? mm.uniformTag.uniforms : {};
  let uniHtml = '<div id="matUniformList" style="display:flex;flex-direction:column;gap:4px">';
  let uniIdx = 0;
  for (const uName in uniforms) {
    const uVal = Array.isArray(uniforms[uName]) ? uniforms[uName].join(', ') : String(uniforms[uName]);
    uniHtml += `<div class="mat-uni-row" data-idx="${uniIdx}" data-uname="${uName}" style="display:flex;gap:4px;align-items:center"><input type="text" class="mat-uni-name" value="${uName}" placeholder="名称" style="flex:1;min-width:0"><input type="text" class="mat-uni-val" value="${uVal}" placeholder="值" style="flex:2;min-width:0"><button class="btn btn-sec mat-uni-del" style="flex-shrink:0;padding:2px 6px">-</button></div>`;
    uniIdx++;
  }
  uniHtml += '</div>';
  uniHtml += `<div class="fld"><div class="fld-r"><button class="btn btn-sec" id="matAddUniform" style="width:100%;margin-top:4px">+ 添加 Uniform</button></div></div>`;
  settingHtml += fld('Uniform 设置', uniHtml);
  matHtml += sec('着色器设置', settingHtml, false);

  html += sec('材质', matHtml, false);

  return html;
}

function buildBeamProperties(cfg) {
  let html = '';
  html += `<div class="section-header"><h3 class="font-semibold">光束设置</h3></div>`;
  html += `<div class="field-group"><label>终点 (X/Y/Z)</label><input type="number" id="beamEndX" value="${cfg.end.x}" step="0.1"><input type="number" id="beamEndY" value="${cfg.end.y}" step="0.1"><input type="number" id="beamEndZ" value="${cfg.end.z}" step="0.1"></div>`;
  html += `<div class="field-group"><label>宽度</label>`;
  html += buildNFInput(cfg.width, 'beamWidth', true);
  html += `</div>`;
  html += `<div class="field-group"><label>颜色</label><button id="editBeamColorBtn" class="edit-btn">编辑颜色</button></div>`;
  html += `<div class="field-group"><label>发射速率</label>`;
  html += buildNFInput(cfg.emitRate, 'beamEmitRate', true);
  html += `</div>`;
  // material
  html += `<div class="section-header"><h3 class="font-semibold">材质</h3></div>`;
  const mm = cfg.material && cfg.material.material ? cfg.material.material : {};
  html += `<div class="field-group"><label>纹理</label><input type="text" id="beamMatTexture" value="${mm.texture||''}"><button id="beamUploadTexBtn" class="edit-btn">上传</button></div>`;
  return html;
}

function buildTrailProperties(cfg) {
  let html = '';
  html += `<div class="section-header"><h3 class="font-semibold">拖尾设置</h3></div>`;
  html += `<div class="field-group"><label>长度 (ticks)</label><input type="number" id="trailTime" value="${cfg.time}" min="1"></div>`;
  html += `<div class="field-group"><label>最小顶点距离</label><input type="number" id="trailMinDist" value="${cfg.minVertexDistance}" step="0.01" min="0.01"></div>`;
  html += `<div class="field-group"><label><input type="checkbox" id="trailSmooth" ${cfg.smoothInterpolation?'checked':''}> 平滑插值</label></div>`;
  html += `<div class="field-group"><label><input type="checkbox" id="trailSmoothShader" ${cfg.calculateSmoothByShader?'checked':''}> 着色器计算平滑</label></div>`;
  html += `<div class="field-group"><label>UV模式</label><select id="trailUVMode"><option ${cfg.uvMode==='Stretch'?'selected':''}>Stretch</option><option ${cfg.uvMode==='Tile'?'selected':''}>Tile</option></select></div>`;
  html += `<div class="field-group"><label>宽度</label>`;
  html += buildNFInput(cfg.widthOverTrail, 'trailWidth', true);
  html += `</div>`;
  html += `<div class="field-group"><label>颜色</label><button class="edit-color-btn" data-nf="colorOverTrail">编辑颜色</button></div>`;
  html += `<div class="section-header"><h3 class="font-semibold">材质</h3></div>`;
  const mm = cfg.material && cfg.material.material ? cfg.material.material : {};
  html += `<div class="field-group"><label>纹理</label><input type="text" id="trailMatTexture" value="${mm.texture||''}"><button id="trailUploadTexBtn" class="edit-btn">上传</button></div>`;
  return html;
}

// NF type dropdown options
const NF_TYPES = ['Constant', 'RandomConstant', 'Curve', 'RandomCurve'];
const NF_SHORT = { Constant: 'Constant', RandomConstant: 'Random', Curve: 'Curve', RandomCurve: 'RandCurve' };

const COLOR_TYPES = ['Color', 'RandomColor', 'Gradient', 'RandomGradient'];
const COLOR_SHORT = { Color: 'Color', RandomColor: 'RandColor', Gradient: 'Gradient', RandomGradient: 'RandGrad' };

// Global registry for NF bindings
let _nfBindings = {};

window._nfTypeChange = function(id, newType) {
  const sel = getSelectedEmitter();
  if (!sel || !sel.config) return;
  // Parse id to locate target NF
  var targetObj, targetKey;
  if (id === 'startSize_all') { targetObj = sel.config.startSize; targetKey = 'x'; }
  else if (id === 'startSize_x') { targetObj = sel.config.startSize; targetKey = 'x'; }
  else if (id === 'startSize_y') { targetObj = sel.config.startSize; targetKey = 'y'; }
  else if (id === 'startSize_z') { targetObj = sel.config.startSize; targetKey = 'z'; }
  else if (id === 'startRot_all') { targetObj = sel.config.startRotation; targetKey = 'x'; }
  else if (id === 'startRot_x') { targetObj = sel.config.startRotation; targetKey = 'x'; }
  else if (id === 'startRot_y') { targetObj = sel.config.startRotation; targetKey = 'y'; }
  else if (id === 'startRot_z') { targetObj = sel.config.startRotation; targetKey = 'z'; }
  else if (id === 'startLifetime') { targetObj = sel.config; targetKey = 'startLifetime'; }
  else if (id === 'startSpeed') { targetObj = sel.config; targetKey = 'startSpeed'; }
  else if (id === 'emissionRate') { targetObj = sel.config.emission; targetKey = 'emissionRate'; }
  // collisionRadius removed - not in native PhysicsSetting
  else if (id === 'sizeOverLifetime') { targetObj = sel.config.sizeOverLifetime; targetKey = 'size'; }
  else if (id === 'shapePos_x') { targetObj = sel.config.shape.position; targetKey = 'x'; }
  else if (id === 'shapePos_y') { targetObj = sel.config.shape.position; targetKey = 'y'; }
  else if (id === 'shapePos_z') { targetObj = sel.config.shape.position; targetKey = 'z'; }
  else if (id === 'shapeRot_x') { targetObj = sel.config.shape.rotation; targetKey = 'x'; }
  else if (id === 'shapeRot_y') { targetObj = sel.config.shape.rotation; targetKey = 'y'; }
  else if (id === 'shapeRot_z') { targetObj = sel.config.shape.rotation; targetKey = 'z'; }
  else if (id === 'shapeScale_x') { targetObj = sel.config.shape.scale; targetKey = 'x'; }
  else if (id === 'shapeScale_y') { targetObj = sel.config.shape.scale; targetKey = 'y'; }
  else if (id === 'shapeScale_z') { targetObj = sel.config.shape.scale; targetKey = 'z'; }
  else if (id === 'friction') { targetObj = sel.config.physics; targetKey = 'friction'; }
  else if (id === 'gravity') { targetObj = sel.config.physics; targetKey = 'gravity'; }
  else if (id === 'bounceChance') { targetObj = sel.config.physics; targetKey = 'bounceChance'; }
  else if (id === 'bounceRate') { targetObj = sel.config.physics; targetKey = 'bounceRate'; }
  else if (id === 'bounceSpreadRate') { targetObj = sel.config.physics; targetKey = 'bounceSpreadRate'; }
  else if (id === 'drag') { if (sel.config.drag) { targetObj = sel.config.drag; targetKey = 'drag'; } }
  else if (id.startsWith('burst_count_')) {
    const idx = parseInt(id.split('_')[2]);
    if (sel.config.emission && sel.config.emission.bursts && sel.config.emission.bursts[idx]) {
      targetObj = sel.config.emission.bursts[idx];
      targetKey = 'count';
    }
  }
  else if (id === 'vol_linear_all') { targetObj = sel.config.velocityOverLifetime.linear; targetKey = 'x'; }
  else if (id === 'vol_linear_x') { targetObj = sel.config.velocityOverLifetime.linear; targetKey = 'x'; }
  else if (id === 'vol_linear_y') { targetObj = sel.config.velocityOverLifetime.linear; targetKey = 'y'; }
  else if (id === 'vol_linear_z') { targetObj = sel.config.velocityOverLifetime.linear; targetKey = 'z'; }
  else if (id === 'vol_orbital_all') { targetObj = sel.config.velocityOverLifetime.orbital; targetKey = 'x'; }
  else if (id === 'vol_orbital_x') { targetObj = sel.config.velocityOverLifetime.orbital; targetKey = 'x'; }
  else if (id === 'vol_orbital_y') { targetObj = sel.config.velocityOverLifetime.orbital; targetKey = 'y'; }
  else if (id === 'vol_orbital_z') { targetObj = sel.config.velocityOverLifetime.orbital; targetKey = 'z'; }
  else if (id === 'vol_offset_all') { targetObj = sel.config.velocityOverLifetime.offset; targetKey = 'x'; }
  else if (id === 'vol_offset_x') { targetObj = sel.config.velocityOverLifetime.offset; targetKey = 'x'; }
  else if (id === 'vol_offset_y') { targetObj = sel.config.velocityOverLifetime.offset; targetKey = 'y'; }
  else if (id === 'vol_offset_z') { targetObj = sel.config.velocityOverLifetime.offset; targetKey = 'z'; }
  else if (id === 'vol_speedModifier') { targetObj = sel.config.velocityOverLifetime; targetKey = 'speedModifier'; }
  else if (id === 'iv_multiply') { targetObj = sel.config.inheritVelocity; targetKey = 'multiply'; }
  else if (id === 'les_multiplier') { targetObj = sel.config.lifetimeByEmitterSpeed; targetKey = 'multiplier'; }
  else if (id === 'fol_force_all') { targetObj = sel.config.forceOverLifetime.force; targetKey = 'x'; }
  else if (id === 'fol_force_x') { targetObj = sel.config.forceOverLifetime.force; targetKey = 'x'; }
  else if (id === 'fol_force_y') { targetObj = sel.config.forceOverLifetime.force; targetKey = 'y'; }
  else if (id === 'fol_force_z') { targetObj = sel.config.forceOverLifetime.force; targetKey = 'z'; }
  else if (id === 'sol_size_all') { targetObj = sel.config.sizeOverLifetime.size; targetKey = 'x'; }
  else if (id === 'sol_size_x') { targetObj = sel.config.sizeOverLifetime.size; targetKey = 'x'; }
  else if (id === 'sol_size_y') { targetObj = sel.config.sizeOverLifetime.size; targetKey = 'y'; }
  else if (id === 'sol_size_z') { targetObj = sel.config.sizeOverLifetime.size; targetKey = 'z'; }
  else if (id === 'sbs_size_all') { targetObj = sel.config.sizeBySpeed.size; targetKey = 'x'; }
  else if (id === 'sbs_size_x') { targetObj = sel.config.sizeBySpeed.size; targetKey = 'x'; }
  else if (id === 'sbs_size_y') { targetObj = sel.config.sizeBySpeed.size; targetKey = 'y'; }
  else if (id === 'sbs_size_z') { targetObj = sel.config.sizeBySpeed.size; targetKey = 'z'; }
  else if (id === 'rol_roll') { targetObj = sel.config.rotationOverLifetime; targetKey = 'roll'; }
  else if (id === 'rol_pitch') { targetObj = sel.config.rotationOverLifetime; targetKey = 'pitch'; }
  else if (id === 'rol_yaw') { targetObj = sel.config.rotationOverLifetime; targetKey = 'yaw'; }
  else if (id === 'rbs_roll') { targetObj = sel.config.rotationBySpeed; targetKey = 'roll'; }
  else if (id === 'rbs_pitch') { targetObj = sel.config.rotationBySpeed; targetKey = 'pitch'; }
  else if (id === 'rbs_yaw') { targetObj = sel.config.rotationBySpeed; targetKey = 'yaw'; }
  else if (id === 'noisePos_all') { targetObj = sel.config.noise.position; targetKey = 'x'; }
  else if (id === 'noisePos_x') { targetObj = sel.config.noise.position; targetKey = 'x'; }
  else if (id === 'noisePos_y') { targetObj = sel.config.noise.position; targetKey = 'y'; }
  else if (id === 'noisePos_z') { targetObj = sel.config.noise.position; targetKey = 'z'; }
  else if (id === 'noiseSize') { targetObj = sel.config.noise; targetKey = 'size'; }
  else if (id === 'noiseRotation') { targetObj = sel.config.noise; targetKey = 'rotation'; }
  else if (id === 'noiseRemap') { targetObj = sel.config.noise.remap; targetKey = 'remapCurve'; }
  else if (id === 'uvaFrameOverTime') { targetObj = sel.config.uvAnimation; targetKey = 'frameOverTime'; }
  else if (id === 'uvaStartFrame') { targetObj = sel.config.uvAnimation; targetKey = 'startFrame'; }
  else if (id === 'trLifetime') { targetObj = sel.config.trails; targetKey = 'lifetime'; }
  else if (id.startsWith('sub_emitProbability_')) {
    const idx = parseInt(id.split('_')[2]);
    if (sel.config.subEmitters && sel.config.subEmitters.emitters && sel.config.subEmitters.emitters[idx]) {
      targetObj = sel.config.subEmitters.emitters[idx];
      targetKey = 'emitProbability';
    }
  }
  else { return; }
  const cur = targetObj[targetKey];
  const curType = cur ? cur.constructor.name : 'Constant';
  if (newType === curType) return;
  const oldVal = cur ? _nfVal(cur) : 0;
  var newNF;
  if (newType === 'Constant') newNF = new Constant(oldVal);
  else if (newType === 'RandomConstant') newNF = new RandomConstant(oldVal, oldVal + 1);
  else if (newType === 'Curve') newNF = new Curve();
  else if (newType === 'RandomCurve') newNF = new RandomCurve();
  targetObj[targetKey] = newNF;
  updatePropertiesPanel();
};

window._colorTypeChange = function(id, newType) {
  const sel = getSelectedEmitter();
  if (!sel || !sel.config) return;
  var targetObj, targetKey;
  if (id === 'trailsColorOverLifetime') { targetObj = sel.config.trails; targetKey = 'colorOverLifetime'; }
  else if (id === 'trailsColorOverTrail') { targetObj = sel.config.trails.config || sel.config.trails; targetKey = 'colorOverTrail'; }
  else if (id === 'colorOverLifetime') { targetObj = sel.config; targetKey = 'colorOverLifetime'; }
  else if (id === 'colorBySpeed') { targetObj = sel.config; targetKey = 'colorBySpeed'; }
  else if (id === 'colorOverTrail') { targetObj = sel.config; targetKey = 'colorOverTrail'; }
  else { return; }
  const cur = targetObj[targetKey];
  const curType = cur ? cur.constructor.name : 'Gradient';
  if (newType === curType) return;
  var newColor;
  if (newType === 'Color') newColor = new Color(0xFFFFFFFF);
  else if (newType === 'RandomColor') newColor = new RandomColor(0xFF808080, 0xFFFFFFFF);
  else if (newType === 'Gradient') newColor = new Gradient();
  else if (newType === 'RandomGradient') newColor = new RandomGradient();
  targetObj[targetKey] = newColor;
  updatePropertiesPanel();
};

function buildNFInput(nf, id, showEdit) {
  if (!nf) return '<span style="color:#555">无</span>';
  var type = nf.constructor.name;
  var html = '<div class="nf-wrap" style="display:flex;align-items:center;gap:4px;width:100%">';
  html += '<select id="' + id + '_type" onchange="window._nfTypeChange(\'' + id + '\',this.value)" style="flex:none;width:80px;padding:2px 4px;font-size:11px;background:#0f3460;color:#eee;border:1px solid #2a3a5a;border-radius:4px;appearance:auto;-webkit-appearance:auto">';
  for (var i = 0; i < NF_TYPES.length; i++) {
    html += '<option value="' + NF_TYPES[i] + '" ' + (type === NF_TYPES[i] ? 'selected' : '') + '>' + NF_SHORT[NF_TYPES[i]] + '</option>';
  }
  html += '</select>';
  // Value area
  html += '<span id="' + id + '_valArea" style="flex:1;display:flex;align-items:center;gap:4px;min-width:0">';
  if (type === 'Constant') {
    html += '<input type="number" id="' + id + '_val" value="' + nf.number + '" step="0.1" style="flex:1;min-width:0;padding:2px 6px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px">';
  } else if (type === 'RandomConstant') {
    html += '<input type="number" id="' + id + '_a" value="' + nf.a + '" step="0.1" style="width:50px;padding:2px 4px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px"><span style="font-size:10px;color:#667;flex:none">~</span><input type="number" id="' + id + '_b" value="' + nf.b + '" step="0.1" style="width:50px;padding:2px 4px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px">';
    html += '<label style="font-size:10px;color:#667;white-space:nowrap;flex:none"><input type="checkbox" id="' + id + '_dec" ' + (nf.isDecimals ? 'checked' : '') + '> 小数</label>';
  } else if (type === 'Curve') {
    html += '<input type="number" id="' + id + '_lower" value="' + nf.lower + '" step="0.1" style="width:50px;padding:2px 4px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px"><span style="font-size:10px;color:#667;flex:none">~</span><input type="number" id="' + id + '_upper" value="' + nf.upper + '" step="0.1" style="width:50px;padding:2px 4px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px">';
    if (showEdit) html += '<button class="edit-curve-btn" data-nf="' + id + '" style="flex:none;padding:2px 8px;font-size:11px">编辑</button>';
  } else if (type === 'RandomCurve') {
    html += '<input type="number" id="' + id + '_lower" value="' + nf.lower + '" step="0.1" style="width:50px;padding:2px 4px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px"><span style="font-size:10px;color:#667;flex:none">~</span><input type="number" id="' + id + '_upper" value="' + nf.upper + '" step="0.1" style="width:50px;padding:2px 4px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px">';
    if (showEdit) html += '<button class="edit-curve-btn" data-nf="' + id + '" style="flex:none;padding:2px 8px;font-size:11px">编辑</button>';
  }
  html += '</span></div>';
  return html;
}

function buildColorNFInput(nf, id, showEdit) {
  if (!nf) return '<span style="color:#555">无</span>';
  var type = nf.constructor.name;
  var html = '<div class="nf-wrap" style="display:flex;align-items:center;gap:4px;width:100%">';
  html += '<select id="' + id + '_type" onchange="window._colorTypeChange(\'' + id + '\',this.value)" style="flex:none;width:80px;padding:2px 4px;font-size:11px;background:#0f3460;color:#eee;border:1px solid #2a3a5a;border-radius:4px;appearance:auto;-webkit-appearance:auto">';
  for (var i = 0; i < COLOR_TYPES.length; i++) {
    html += '<option value="' + COLOR_TYPES[i] + '" ' + (type === COLOR_TYPES[i] ? 'selected' : '') + '>' + COLOR_SHORT[COLOR_TYPES[i]] + '</option>';
  }
  html += '</select>';
  // Value area
  html += '<span id="' + id + '_valArea" style="flex:1;display:flex;align-items:center;gap:4px;min-width:0">';
  if (type === 'Color') {
    const r = Math.round(nf.r * 255).toString(16).padStart(2, '0');
    const g = Math.round(nf.g * 255).toString(16).padStart(2, '0');
    const b = Math.round(nf.b * 255).toString(16).padStart(2, '0');
    const hex = '#' + r + g + b;
    html += '<input type="color" id="' + id + '_val" value="' + hex + '" style="width:40px;height:24px;padding:0;border:none;background:transparent;cursor:pointer">';
    html += '<span style="font-size:10px;color:#667">' + hex + '</span>';
  } else if (type === 'RandomColor') {
    html += '<input type="number" id="' + id + '_a" value="' + (nf.a || 0) + '" step="1" style="width:60px;padding:2px 4px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px"><span style="font-size:10px;color:#667;flex:none">~</span><input type="number" id="' + id + '_b" value="' + (nf.b || 0xFFFFFFFF) + '" step="1" style="width:60px;padding:2px 4px;font-size:11px;background:#0a0a1a;color:#eee;border:1px solid #2a3a5a;border-radius:4px">';
  } else if (type === 'Gradient') {
    if (showEdit) html += '<button class="edit-color-btn" data-nf="' + id + '" style="flex:none;padding:2px 8px;font-size:11px">编辑</button>';
    html += '<span style="font-size:10px;color:#667">' + (nf.aP ? nf.aP.length + ' pts' : '0 pts') + '</span>';
  } else if (type === 'RandomGradient') {
    if (showEdit) html += '<button class="edit-color-btn" data-nf="' + id + '" style="flex:none;padding:2px 8px;font-size:11px">编辑</button>';
    html += '<span style="font-size:10px;color:#667">Random</span>';
  }
  html += '</span></div>';
  return html;
}

function bindNF(id, targetObj, targetKey) {
  _nfBindings[id] = { targetObj: targetObj, targetKey: targetKey };
  // Value input bindings
  var valIn = document.getElementById(id + '_val');
  if (valIn) valIn.oninput = function() { if (targetObj[targetKey] && targetObj[targetKey].number !== undefined) targetObj[targetKey].number = parseFloat(valIn.value) || 0; };
  var aIn = document.getElementById(id + '_a');
  if (aIn) aIn.oninput = function() { if (targetObj[targetKey] && targetObj[targetKey].a !== undefined) targetObj[targetKey].a = parseFloat(aIn.value) || 0; };
  var bIn = document.getElementById(id + '_b');
  if (bIn) bIn.oninput = function() { if (targetObj[targetKey] && targetObj[targetKey].b !== undefined) targetObj[targetKey].b = parseFloat(bIn.value) || 0; };
  var decChk = document.getElementById(id + '_dec');
  if (decChk) decChk.onchange = function() { if (targetObj[targetKey]) targetObj[targetKey].isDecimals = decChk.checked; };
  var lowerIn = document.getElementById(id + '_lower');
  if (lowerIn) lowerIn.oninput = function() { if (targetObj[targetKey] && targetObj[targetKey].lower !== undefined) targetObj[targetKey].lower = parseFloat(lowerIn.value) || 0; };
  var upperIn = document.getElementById(id + '_upper');
  if (upperIn) upperIn.oninput = function() { if (targetObj[targetKey] && targetObj[targetKey].upper !== undefined) targetObj[targetKey].upper = parseFloat(upperIn.value) || 0; };
}

function _nfVal(n) {
  if (n.number !== undefined) return n.number;
  if (n.a !== undefined) return n.a;
  if (typeof n.evaluate === 'function') {
    const v = n.evaluate(0);
    if (v !== undefined && v !== null) return v;
  }
  return 0;
}
function buildNF3Input(nf3, prefix) {
  if (!nf3) return '';
  const vx = _nfVal(nf3.x);
  const vy = _nfVal(nf3.y);
  const vz = _nfVal(nf3.z);
  return `<span>X:</span><input type="number" id="${prefix}_x" value="${vx}" step="0.1">` +
    `<span>Y:</span><input type="number" id="${prefix}_y" value="${vy}" step="0.1">` +
    `<span>Z:</span><input type="number" id="${prefix}_z" value="${vz}" step="0.1">`;
}

function buildShapeFields(sh, fldFn) {
  let html = '';
  switch (sh.type) {
    case 'cone':
      html += fldFn('angle', `<input type="number" id="shapeAngle" value="${sh.angle}" step="5" min="0" max="90">`);
      html += fldFn('radius', `<input type="number" id="shapeRadius" value="${sh.radius}" step="0.1">`);
      html += fldFn('radiusThickness', `<input type="number" id="shapeRadiusThickness" value="${sh.radiusThickness}" step="0.05" min="0" max="1">`);
      html += fldFn('arc', `<input type="number" id="shapeArc" value="${sh.arc}" step="10" min="0" max="360">`);
      break;
    case 'sphere':
    case 'circle':
    case 'cylinder':
    case 'hemisphere':
      html += fldFn('radius', `<input type="number" id="shapeRadius" value="${sh.radius}" step="0.1">`);
      html += fldFn('radiusThickness', `<input type="number" id="shapeRadiusThickness" value="${sh.radiusThickness}" step="0.05" min="0" max="1">`);
      html += fldFn('arc', `<input type="number" id="shapeArc" value="${sh.arc}" step="10" min="0" max="360">`);
      break;
    case 'torus':
      html += fldFn('majorRadius', `<input type="number" id="shapeMajorRadius" value="${sh.majorRadius}" step="0.1" min="0">`);
      html += fldFn('minorRadius', `<input type="number" id="shapeMinorRadius" value="${sh.minorRadius}" step="0.05" min="0">`);
      html += fldFn('radiusThickness', `<input type="number" id="shapeRadiusThickness" value="${sh.radiusThickness}" step="0.05" min="0" max="1">`);
      html += fldFn('arc', `<input type="number" id="shapeArc" value="${sh.arc}" step="10" min="0" max="360">`);
      break;
    case 'box':
      html += fldFn('emitFrom', `<select id="shapeEmitFrom"><option value="Volume" ${sh.emitFrom==='Volume'?'selected':''}>Volume</option><option value="Shell" ${sh.emitFrom==='Shell'?'selected':''}>Shell</option><option value="Edge" ${sh.emitFrom==='Edge'?'selected':''}>Edge</option></select>`);
      break;
    case 'line':
    case 'dot':
    case 'point':
      // No parameters - position/rotation/scale are configured below
      break;
  }
  return html;
}

function bindPropertyEvents(cfg, sel) {
  // Use event delegation on the panel to survive DOM rebuilds
  const panel = document.getElementById('paramContent');
  if (!panel) return;

  // Remove old delegation listener if exists
  if (panel._sectionClickHandler) {
    panel.removeEventListener('click', panel._sectionClickHandler);
  }

  // Single consolidated handler for both toggle and expand/collapse
  panel._sectionClickHandler = (e) => {
    // --- Toggle button click (enable/disable opt sections) ---
    // Use closest() so clicks on text inside sec-toggle also work
    const toggleEl = e.target.closest('.sec-toggle');
    if (toggleEl) {
      e.stopPropagation();
      const sec = toggleEl.closest('.sec');
      if (!sec) return;
      const willEnable = !sec.classList.contains('enabled');
      sec.classList.toggle('enabled');
      if (willEnable) sec.classList.add('open');
      // Sync cfg enable by title
      const title = sec.querySelector('.sec-title')?.textContent?.trim();
      const selNow = getSelectedEmitter();
      if (selNow && selNow.config) {
        const c = selNow.config;
        const map = {
          '生命周期内速度': () => c.velocityOverLifetime.enable = willEnable,
          '继承速度': () => c.inheritVelocity.enable = willEnable,
          '发射器速度控制生命周期': () => c.lifetimeByEmitterSpeed.enable = willEnable,
          '生命周期内力': () => c.forceOverLifetime.enable = willEnable,
          '生命周期内颜色': () => c.colorOverLifetime.enable = willEnable,
          '速度控制颜色': () => c.colorBySpeed.enable = willEnable,
          '生命周期内大小': () => c.sizeOverLifetime.enable = willEnable,
          '速度控制大小': () => c.sizeBySpeed.enable = willEnable,
          '生命周期内旋转': () => c.rotationOverLifetime.enable = willEnable,
          '速度控制旋转': () => c.rotationBySpeed.enable = willEnable,
          '噪声': () => c.noise.enable = willEnable,
          'UV 动画': () => { c.uvAnimation.enable = willEnable; if (c.trails) c.trails.uvAnimation.enable = willEnable; },
          '拖尾': () => { if (c.trails) c.trails.enable = willEnable; },
          '子发射器': () => { if (c.subEmitters) c.subEmitters.enable = willEnable; },
          '固定光照': () => { c.lights.enable = willEnable; },
          '物理': () => { /* physics enabled state is auto-computed */ },
          '阻力 (Drag)': () => { if (c.drag) c.drag.enable = willEnable; },
          '渲染器': () => { if (c.renderer) c.renderer.enable = willEnable; if (c.trails && c.trails.renderer) c.trails.renderer.enable = willEnable; },
          '材质': () => { if (c.material) c.material.enable = willEnable; if (c.trails && c.trails.material) c.trails.material.enable = willEnable; },
          '固定光源': () => { if (c.lights) c.lights.enable = willEnable; if (c.trails) c.trails.lights.enable = willEnable; },
        };
        if (map[title]) map[title]();
      }
      return;
    }

    // --- Section header click (expand/collapse) ---
    const secH = e.target.closest('.sec-h');
    if (!secH) return;

    // Skip if clicking on interactive elements inside the header (inputs, buttons, selects)
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
    if (e.target.closest('input, button, select, textarea, .btn')) return;

    const sec = secH.closest('.sec');
    if (!sec) return;

    if (sec.classList.contains('opt')) {
      if (!sec.classList.contains('enabled')) {
        sec.classList.add('enabled', 'open');
      } else {
        sec.classList.toggle('open');
      }
    } else {
      sec.classList.toggle('open');
    }
  };
  panel.addEventListener('click', panel._sectionClickHandler);

  // Shape type change
  const shapeType = document.getElementById('shapeType');
  if (shapeType) shapeType.onchange = () => {
    const shapeObj = cfg.shape.shape || cfg.shape;
    const newType = shapeType.value;
    // Initialize default fields for the new shape type by instantiating the class
    if (window.ShapeTypeMap && window.ShapeTypeMap[newType]) {
      const defaults = new (window.ShapeTypeMap[newType])();
      // Preserve position/rotation/scale if they exist on the shape setting
      // (they live on cfg.shape, not on shapeObj, so no need to touch them)
      // Clear old shape-specific fields and copy new defaults
      const preserve = ['position', 'rotation', 'scale'];
      for (const k of Object.keys(shapeObj)) {
        if (k !== 'type' && !preserve.includes(k)) delete shapeObj[k];
      }
      for (const k of Object.keys(defaults)) {
        if (k !== 'type') shapeObj[k] = defaults[k];
      }
    }
    shapeObj.type = newType;
    updatePropertiesPanel();
  };
  // Material type change
  const matType = document.getElementById('matType');
  if (matType) matType.onchange = () => {
    cfg.material.material._type = matType.value;
    updatePropertiesPanel();
  };

  // Common
  const durInput = document.getElementById('propDuration');
  if (durInput) durInput.oninput = () => { cfg.duration = parseInt(durInput.value) || 100; };
  const loopInput = document.getElementById('propLooping');
  if (loopInput) loopInput.onchange = () => { cfg.looping = loopInput.checked; };
  const prewarmInput = document.getElementById('propPrewarm');
  if (prewarmInput) prewarmInput.onchange = () => { cfg.prewarm = prewarmInput.checked; };
  const delayInput = document.getElementById('propDelay');
  if (delayInput) delayInput.oninput = () => { sel.delay = parseInt(delayInput.value) || 0; };
  const simSpace = document.getElementById('simSpace');
  if (simSpace) simSpace.onchange = () => { cfg.simulationSpace = simSpace.value; };
  const maxP = document.getElementById('maxParticles');
  if (maxP) maxP.oninput = () => { cfg.maxParticles = parseInt(maxP.value) || 2000; };
  const parallelUpd = document.getElementById('parallelUpdate');
  if (parallelUpd) parallelUpd.onchange = () => { cfg.parallelUpdate = parallelUpd.checked; };
  const parallelRen = document.getElementById('parallelRendering');
  if (parallelRen) parallelRen.onchange = () => { cfg.parallelRendering = parallelRen.checked; };

  // Emission
  const emRate = document.getElementById('emissionRate_val');
  if (emRate && cfg.emission && cfg.emission.emissionRate) {
    emRate.oninput = () => { cfg.emission.emissionRate.number = parseFloat(emRate.value) || 0; };
  }
  const emMode = document.getElementById('emissionMode');
  if (emMode) emMode.onchange = () => { cfg.emission.emissionMode = emMode.value; };
  // Burst events
  const addBurstBtn = document.getElementById('addBurstBtn');
  if (addBurstBtn) {
    addBurstBtn.onclick = (e) => {
      e.stopPropagation();
      cfg.emission.bursts.push({ count: new Constant(10), time: 0, interval: 1, cycles: 1, probability: 1, _enabled: true, _open: true });
      updatePropertiesPanel();
    };
  }
  // Burst remove
  document.querySelectorAll('.remove-burst-btn').forEach(btn => {
    btn.onclick = () => {
      const idx = parseInt(btn.dataset.idx);
      cfg.emission.bursts.splice(idx, 1);
      updatePropertiesPanel();
    };
  });
  // Burst toggle open
  document.querySelectorAll('[data-burst]').forEach(h => {
    h.onclick = (e) => {
      if (e.target.classList.contains('burst-enabled')) return;
      e.stopPropagation();
      const idx = parseInt(h.dataset.burst);
      const burst = cfg.emission.bursts[idx];
      if (burst) { burst._open = !burst._open; updatePropertiesPanel(); }
    };
  });
  // Burst enabled checkbox
  document.querySelectorAll('.burst-enabled').forEach(chk => {
    chk.onchange = () => {
      const idx = parseInt(chk.dataset.idx);
      const burst = cfg.emission.bursts[idx];
      if (burst) burst._enabled = chk.checked;
    };
  });
  // Burst field edits
  document.querySelectorAll('[id^="burst_time_"]').forEach(inp => {
    const idx = parseInt(inp.id.split('_')[2]);
    inp.oninput = () => { cfg.emission.bursts[idx].time = parseInt(inp.value) || 0; };
  });
  document.querySelectorAll('[id^="burst_cycles_"]').forEach(inp => {
    const idx = parseInt(inp.id.split('_')[2]);
    inp.oninput = () => { cfg.emission.bursts[idx].cycles = parseInt(inp.value) || 1; };
  });
  document.querySelectorAll('[id^="burst_interval_"]').forEach(inp => {
    const idx = parseInt(inp.id.split('_')[2]);
    inp.oninput = () => { cfg.emission.bursts[idx].interval = parseInt(inp.value) || 0; };
  });
  document.querySelectorAll('[id^="burst_probability_"]').forEach(inp => {
    const idx = parseInt(inp.id.split('_')[2]);
    inp.oninput = () => { cfg.emission.bursts[idx].probability = parseFloat(inp.value) || 0; };
  });
  // Burst count NF bindings
  if (cfg.emission && cfg.emission.bursts) {
    cfg.emission.bursts.forEach((b, i) => {
      bindNF(`burst_count_${i}`, b, 'count');
    });
  }

  // Shape fields - modify cfg.shape.shape (the actual shape config object)
  const shapeObj = cfg.shape.shape || cfg.shape;
  const shapeRadius = document.getElementById('shapeRadius');
  if (shapeRadius) shapeRadius.oninput = () => { shapeObj.radius = parseFloat(shapeRadius.value) || 0; };
  const shapeRadiusThickness = document.getElementById('shapeRadiusThickness');
  if (shapeRadiusThickness) shapeRadiusThickness.oninput = () => { shapeObj.radiusThickness = parseFloat(shapeRadiusThickness.value) || 0; };
  const shapeAngle = document.getElementById('shapeAngle');
  if (shapeAngle) shapeAngle.oninput = () => { shapeObj.angle = parseFloat(shapeAngle.value) || 0; };
  const shapeArc = document.getElementById('shapeArc');
  if (shapeArc) shapeArc.oninput = () => { shapeObj.arc = parseFloat(shapeArc.value) || 0; };
  const shapeEmitFrom = document.getElementById('shapeEmitFrom');
  if (shapeEmitFrom) shapeEmitFrom.onchange = () => { shapeObj.emitFrom = shapeEmitFrom.value; };
  const shapeMajorRadius = document.getElementById('shapeMajorRadius');
  if (shapeMajorRadius) shapeMajorRadius.oninput = () => { shapeObj.majorRadius = parseFloat(shapeMajorRadius.value) || 0; };
  const shapeMinorRadius = document.getElementById('shapeMinorRadius');
  if (shapeMinorRadius) shapeMinorRadius.oninput = () => { shapeObj.minorRadius = parseFloat(shapeMinorRadius.value) || 0; };
  // Shape position / rotation / scale (NF3)
  const sp = cfg.shape.position || {x:new Constant(0),y:new Constant(0),z:new Constant(0)};
  bindNF('shapePos_x', sp, 'x'); bindNF('shapePos_y', sp, 'y'); bindNF('shapePos_z', sp, 'z');
  const sr = cfg.shape.rotation || {x:new Constant(0),y:new Constant(0),z:new Constant(0)};
  bindNF('shapeRot_x', sr, 'x'); bindNF('shapeRot_y', sr, 'y'); bindNF('shapeRot_z', sr, 'z');
  const sscl = cfg.shape.scale || {x:new Constant(1),y:new Constant(1),z:new Constant(1)};
  bindNF('shapeScale_x', sscl, 'x'); bindNF('shapeScale_y', sscl, 'y'); bindNF('shapeScale_z', sscl, 'z');

  // Start values
  const slInput = document.getElementById('startLifetime_val');
  if (slInput && cfg.startLifetime) slInput.oninput = () => { cfg.startLifetime.number = parseFloat(slInput.value) || 100; };
  const ssInput = document.getElementById('startSpeed_val');
  if (ssInput && cfg.startSpeed) ssInput.oninput = () => { cfg.startSpeed.number = parseFloat(ssInput.value) || 1; };
  // startSize: All in one / Separate mode
  const startSizeMode = document.getElementById('startSize_mode');
  if (startSizeMode) {
    startSizeMode.onchange = () => {
      cfg.startSize._allInOne = startSizeMode.value === 'all';
      document.getElementById('startSize_all').style.display = startSizeMode.value === 'all' ? 'block' : 'none';
      document.getElementById('startSize_sep').style.display = startSizeMode.value === 'all' ? 'none' : 'block';
    };
  }
  bindNF('startSize_all', cfg.startSize, 'x');
  bindNF('startSize_x', cfg.startSize, 'x');
  bindNF('startSize_y', cfg.startSize, 'y');
  bindNF('startSize_z', cfg.startSize, 'z');
  // startRotation: All in one / Separate mode
  const startRotMode = document.getElementById('startRot_mode');
  if (startRotMode) {
    startRotMode.onchange = () => {
      cfg.startRotation._allInOne = startRotMode.value === 'all';
      document.getElementById('startRot_all').style.display = startRotMode.value === 'all' ? 'block' : 'none';
      document.getElementById('startRot_sep').style.display = startRotMode.value === 'all' ? 'none' : 'block';
    };
  }
  bindNF('startRot_all', cfg.startRotation, 'x');
  bindNF('startRot_x', cfg.startRotation, 'x');
  bindNF('startRot_y', cfg.startRotation, 'y');
  bindNF('startRot_z', cfg.startRotation, 'z');
  // Velocity over Lifetime
  const volMode = document.getElementById('vol_mode');
  if (volMode) {
    volMode.onchange = () => {
      cfg.velocityOverLifetime._allInOne = volMode.value === 'all';
      document.getElementById('vol_all').style.display = volMode.value === 'all' ? 'block' : 'none';
      document.getElementById('vol_sep').style.display = volMode.value === 'all' ? 'none' : 'block';
    };
  }
  bindNF('vol_linear_all', cfg.velocityOverLifetime.linear, 'x');
  bindNF('vol_linear_x', cfg.velocityOverLifetime.linear, 'x');
  bindNF('vol_linear_y', cfg.velocityOverLifetime.linear, 'y');
  bindNF('vol_linear_z', cfg.velocityOverLifetime.linear, 'z');
  const volOrbitalMode = document.getElementById('volOrbitalMode');
  if (volOrbitalMode) volOrbitalMode.onchange = () => { cfg.velocityOverLifetime.orbitalMode = volOrbitalMode.value; };
  const volOrbitalModeSel = document.getElementById('volOrbital_mode');
  if (volOrbitalModeSel) {
    volOrbitalModeSel.onchange = () => {
      cfg.velocityOverLifetime._orbitalAllInOne = volOrbitalModeSel.value === 'all';
      document.getElementById('volOrbital_all').style.display = volOrbitalModeSel.value === 'all' ? 'block' : 'none';
      document.getElementById('volOrbital_sep').style.display = volOrbitalModeSel.value === 'all' ? 'none' : 'block';
    };
  }
  bindNF('vol_orbital_all', cfg.velocityOverLifetime.orbital, 'x');
  bindNF('vol_orbital_x', cfg.velocityOverLifetime.orbital, 'x');
  bindNF('vol_orbital_y', cfg.velocityOverLifetime.orbital, 'y');
  bindNF('vol_orbital_z', cfg.velocityOverLifetime.orbital, 'z');
  const volOffsetMode = document.getElementById('volOffset_mode');
  if (volOffsetMode) {
    volOffsetMode.onchange = () => {
      cfg.velocityOverLifetime._offsetAllInOne = volOffsetMode.value === 'all';
      document.getElementById('volOffset_all').style.display = volOffsetMode.value === 'all' ? 'block' : 'none';
      document.getElementById('volOffset_sep').style.display = volOffsetMode.value === 'all' ? 'none' : 'block';
    };
  }
  bindNF('vol_offset_all', cfg.velocityOverLifetime.offset, 'x');
  bindNF('vol_offset_x', cfg.velocityOverLifetime.offset, 'x');
  bindNF('vol_offset_y', cfg.velocityOverLifetime.offset, 'y');
  bindNF('vol_offset_z', cfg.velocityOverLifetime.offset, 'z');
  bindNF('vol_speedModifier', cfg.velocityOverLifetime, 'speedModifier');

  // Inherit Velocity
  const ivMode = document.getElementById('ivMode');
  if (ivMode) ivMode.onchange = () => { cfg.inheritVelocity.mode = ivMode.value; };
  bindNF('iv_multiply', cfg.inheritVelocity, 'multiply');

  // Lifetime by Emitter Speed
  const lesSpeedMin = document.getElementById('lesSpeedMin');
  if (lesSpeedMin) lesSpeedMin.oninput = () => { cfg.lifetimeByEmitterSpeed.speedRange.a = parseFloat(lesSpeedMin.value) || 0; };
  const lesSpeedMax = document.getElementById('lesSpeedMax');
  if (lesSpeedMax) lesSpeedMax.oninput = () => { cfg.lifetimeByEmitterSpeed.speedRange.b = parseFloat(lesSpeedMax.value) || 1; };
  bindNF('les_multiplier', cfg.lifetimeByEmitterSpeed, 'multiplier');

  // Force over Lifetime
  const folMode = document.getElementById('fol_mode');
  if (folMode) {
    folMode.onchange = () => {
      cfg.forceOverLifetime._allInOne = folMode.value === 'all';
      document.getElementById('fol_all').style.display = folMode.value === 'all' ? 'block' : 'none';
      document.getElementById('fol_sep').style.display = folMode.value === 'all' ? 'none' : 'block';
    };
  }
  bindNF('fol_force_all', cfg.forceOverLifetime.force, 'x');
  bindNF('fol_force_x', cfg.forceOverLifetime.force, 'x');
  bindNF('fol_force_y', cfg.forceOverLifetime.force, 'y');
  bindNF('fol_force_z', cfg.forceOverLifetime.force, 'z');
  const folSimSpace = document.getElementById('folSimSpace');
  if (folSimSpace) folSimSpace.onchange = () => { cfg.forceOverLifetime.simulationSpace = folSimSpace.value; };

  // Color over Lifetime type
  const colType = document.getElementById('colType');
  if (colType) {
    colType.onchange = () => {
      const old = cfg.colorOverLifetime.color;
      if (colType.value === 'Gradient') cfg.colorOverLifetime.color = new Gradient();
      else if (colType.value === 'RandomGradient') cfg.colorOverLifetime.color = new RandomGradient();
      updatePropertiesPanel();
    };
  }

  // Color by Speed
  const cbsType = document.getElementById('cbsType');
  if (cbsType) {
    cbsType.onchange = () => {
      const old = cfg.colorBySpeed.color;
      if (cbsType.value === 'Gradient') cfg.colorBySpeed.color = new Gradient();
      else if (cbsType.value === 'RandomGradient') cfg.colorBySpeed.color = new RandomGradient();
      updatePropertiesPanel();
    };
  }
  const cbsSpeedMin = document.getElementById('cbsSpeedMin');
  if (cbsSpeedMin) cbsSpeedMin.oninput = () => { cfg.colorBySpeed.speedRange.a = parseFloat(cbsSpeedMin.value) || 0; };
  const cbsSpeedMax = document.getElementById('cbsSpeedMax');
  if (cbsSpeedMax) cbsSpeedMax.oninput = () => { cfg.colorBySpeed.speedRange.b = parseFloat(cbsSpeedMax.value) || 1; };

  // Size over Lifetime
  const solMode = document.getElementById('sol_mode');
  if (solMode) {
    solMode.onchange = () => {
      cfg.sizeOverLifetime._allInOne = solMode.value === 'all';
      document.getElementById('sol_all').style.display = solMode.value === 'all' ? 'block' : 'none';
      document.getElementById('sol_sep').style.display = solMode.value === 'all' ? 'none' : 'block';
    };
  }
  bindNF('sol_size_all', cfg.sizeOverLifetime.size, 'x');
  bindNF('sol_size_x', cfg.sizeOverLifetime.size, 'x');
  bindNF('sol_size_y', cfg.sizeOverLifetime.size, 'y');
  bindNF('sol_size_z', cfg.sizeOverLifetime.size, 'z');

  // Size by Speed
  const sbsMode = document.getElementById('sbs_mode');
  if (sbsMode) {
    sbsMode.onchange = () => {
      cfg.sizeBySpeed._allInOne = sbsMode.value === 'all';
      document.getElementById('sbs_all').style.display = sbsMode.value === 'all' ? 'block' : 'none';
      document.getElementById('sbs_sep').style.display = sbsMode.value === 'all' ? 'none' : 'block';
    };
  }
  bindNF('sbs_size_all', cfg.sizeBySpeed.size, 'x');
  bindNF('sbs_size_x', cfg.sizeBySpeed.size, 'x');
  bindNF('sbs_size_y', cfg.sizeBySpeed.size, 'y');
  bindNF('sbs_size_z', cfg.sizeBySpeed.size, 'z');
  const sbsSpeedMin = document.getElementById('sbsSpeedMin');
  if (sbsSpeedMin) sbsSpeedMin.oninput = () => { cfg.sizeBySpeed.speedRange.a = parseFloat(sbsSpeedMin.value) || 0; };
  const sbsSpeedMax = document.getElementById('sbsSpeedMax');
  if (sbsSpeedMax) sbsSpeedMax.oninput = () => { cfg.sizeBySpeed.speedRange.b = parseFloat(sbsSpeedMax.value) || 1; };

  // Rotation Over Lifetime
  bindNF('rol_roll', cfg.rotationOverLifetime, 'roll');
  bindNF('rol_pitch', cfg.rotationOverLifetime, 'pitch');
  bindNF('rol_yaw', cfg.rotationOverLifetime, 'yaw');

  // Rotation By Speed
  bindNF('rbs_roll', cfg.rotationBySpeed, 'roll');
  bindNF('rbs_pitch', cfg.rotationBySpeed, 'pitch');
  bindNF('rbs_yaw', cfg.rotationBySpeed, 'yaw');
  const rbsSpeedMin = document.getElementById('rbsSpeedMin');
  if (rbsSpeedMin) rbsSpeedMin.oninput = () => { cfg.rotationBySpeed.speedRange.a = parseFloat(rbsSpeedMin.value) || 0; };
  const rbsSpeedMax = document.getElementById('rbsSpeedMax');
  if (rbsSpeedMax) rbsSpeedMax.oninput = () => { cfg.rotationBySpeed.speedRange.b = parseFloat(rbsSpeedMax.value) || 1; };

  // Noise
  const noiseFrequency = document.getElementById('noiseFrequency');
  if (noiseFrequency) noiseFrequency.oninput = () => { cfg.noise.frequency = parseFloat(noiseFrequency.value) || 1; drawNoisePreview(); };
  const noiseQuality = document.getElementById('noiseQuality');
  if (noiseQuality) noiseQuality.onchange = () => { cfg.noise.quality = noiseQuality.value; drawNoisePreview(); };
  const noisePosMode = document.getElementById('noisePos_mode');
  if (noisePosMode) {
    noisePosMode.onchange = () => {
      cfg.noise._allInOne = noisePosMode.value === 'all';
      document.getElementById('noisePos_all').style.display = noisePosMode.value === 'all' ? 'block' : 'none';
      document.getElementById('noisePos_sep').style.display = noisePosMode.value === 'all' ? 'none' : 'block';
    };
  }
  bindNF('noisePos_all', cfg.noise.position, 'x');
  bindNF('noisePos_x', cfg.noise.position, 'x');
  bindNF('noisePos_y', cfg.noise.position, 'y');
  bindNF('noisePos_z', cfg.noise.position, 'z');
  bindNF('noiseSize', cfg.noise, 'size');
  bindNF('noiseRotation', cfg.noise, 'rotation');
  const noiseRemapEnable = document.getElementById('noiseRemapEnable');
  if (noiseRemapEnable) noiseRemapEnable.onchange = () => { cfg.noise.remap.enable = noiseRemapEnable.checked; updatePropertiesPanel(); };
  // Draw noise preview (matches native NoisePreview)
  function drawNoisePreview() {
    const canvas = document.getElementById('noisePreviewCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    const pn = new PerlinNoise();
    // Use a fixed seed for consistent preview (matches native LDLib.random.nextGaussian() * 255)
    const seed = (Math.random() - 0.5) * 6 * 255; // approximate gaussian
    pn.setSeed(seed);
    const freq = cfg.noise.frequency || 1;
    const quality = cfg.noise.quality || 'Noise2D';
    const img = ctx.createImageData(w, h);
    for (let i = 0; i < w; i++) {
      for (let j = 0; j < h; j++) {
        let value;
        if (quality === 'Noise1D') {
          value = (pn.noise1D(i * freq) + 1) / 2;
        } else if (quality === 'Noise3D') {
          value = (pn.noise(i * freq, j * freq, 1) + 1) / 2;
        } else {
          value = (pn.noise2D(i * freq, j * freq) + 1) / 2;
        }
        if (cfg.noise.remap && cfg.noise.remap.enable && cfg.noise.remap.remapCurve) {
          const remapped = cfg.noise.remap.remapCurve.getValue(value, null);
          value = (typeof remapped === 'number' ? remapped : 1) * 0.5 + 0.5;
        }
        const idx = (j * w + i) * 4;
        const c = Math.max(0, Math.min(255, Math.round(value * 255)));
        img.data[idx] = c; img.data[idx + 1] = c; img.data[idx + 2] = c; img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  drawNoisePreview();

  // UV Animation
  const uvaTileX = document.getElementById('uvaTileX');
  if (uvaTileX) uvaTileX.oninput = () => { cfg.uvAnimation.tiles.a = parseInt(uvaTileX.value) || 1; };
  const uvaTileY = document.getElementById('uvaTileY');
  if (uvaTileY) uvaTileY.oninput = () => { cfg.uvAnimation.tiles.b = parseInt(uvaTileY.value) || 1; };
  const uvaAnim = document.getElementById('uvaAnim');
  if (uvaAnim) uvaAnim.onchange = () => { cfg.uvAnimation.animation = uvaAnim.value; };
  bindNF('uvaFrameOverTime', cfg.uvAnimation, 'frameOverTime');
  bindNF('uvaStartFrame', cfg.uvAnimation, 'startFrame');
  const uvaCycle = document.getElementById('uvaCycle');
  if (uvaCycle) uvaCycle.oninput = () => { cfg.uvAnimation.cycle = parseFloat(uvaCycle.value) || 1; };

  // Trails
  const trRatio = document.getElementById('trRatio');
  if (trRatio) trRatio.oninput = () => { cfg.trails.ratio = parseFloat(trRatio.value) || 0; };
  bindNF('trLifetime', cfg.trails, 'lifetime');
  const trDieWithParticles = document.getElementById('trDieWithParticles');
  if (trDieWithParticles) trDieWithParticles.onchange = () => { cfg.trails.dieWithParticles = trDieWithParticles.checked; };
  const trSizeAffectsWidth = document.getElementById('trSizeAffectsWidth');
  if (trSizeAffectsWidth) trSizeAffectsWidth.onchange = () => { cfg.trails.sizeAffectsWidth = trSizeAffectsWidth.checked; };
  const trSizeAffectsLifetime = document.getElementById('trSizeAffectsLifetime');
  if (trSizeAffectsLifetime) trSizeAffectsLifetime.onchange = () => { cfg.trails.sizeAffectsLifetime = trSizeAffectsLifetime.checked; };
  const trInheritColor = document.getElementById('trInheritColor');
  if (trInheritColor) trInheritColor.onchange = () => { cfg.trails.inheritParticleColor = trInheritColor.checked; };
  // Trail sub-emitter fields
  const trDuration = document.getElementById('trDuration');
  if (trDuration) trDuration.oninput = () => { cfg.duration = parseInt(trDuration.value) || 100; };
  const trLooping = document.getElementById('trLooping');
  if (trLooping) trLooping.onchange = () => { cfg.looping = trLooping.checked; };
  bindNF('trStartDelay', cfg, 'startDelay');
  const trMinDist = document.getElementById('trMinDist');
  if (trMinDist) trMinDist.oninput = () => {
    if (!cfg.trails.config) cfg.trails.config = {};
    cfg.trails.config.minVertexDistance = parseFloat(trMinDist.value) || 0.05;
  };
  const trSmooth = document.getElementById('trSmooth');
  if (trSmooth) trSmooth.onchange = () => {
    if (!cfg.trails.config) cfg.trails.config = {};
    cfg.trails.config.smoothInterpolation = trSmooth.checked;
  };
  const trCalcSmoothByShader = document.getElementById('trCalcSmoothByShader');
  if (trCalcSmoothByShader) trCalcSmoothByShader.onchange = () => {
    if (!cfg.trails.config) cfg.trails.config = {};
    cfg.trails.config.calculateSmoothByShader = trCalcSmoothByShader.checked;
  };
  const trParallel = document.getElementById('trParallel');
  if (trParallel) trParallel.onchange = () => {
    if (!cfg.trails.config) cfg.trails.config = {};
    cfg.trails.config.parallelRendering = trParallel.checked;
  };
  const trUVMode = document.getElementById('trUVMode');
  if (trUVMode) trUVMode.onchange = () => {
    if (!cfg.trails.config) cfg.trails.config = {};
    cfg.trails.config.uvMode = trUVMode.value;
  };
  bindNF('trWidth', cfg.trails.config || cfg.trails, 'widthOverTrail');
  // Trail color value inputs (for Color type)
  const trColOL_val = document.getElementById('trailsColorOverLifetime_val');
  if (trColOL_val) trColOL_val.oninput = () => {
    const hex = trColOL_val.value;
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    if (cfg.trails.colorOverLifetime instanceof Color) {
      cfg.trails.colorOverLifetime.r = r;
      cfg.trails.colorOverLifetime.g = g;
      cfg.trails.colorOverLifetime.b = b;
    }
  };
  const trColOT_val = document.getElementById('trailsColorOverTrail_val');
  if (trColOT_val) trColOT_val.oninput = () => {
    const hex = trColOT_val.value;
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const trColorTarget = cfg.trails.config || cfg.trails;
    if (trColorTarget.colorOverTrail instanceof Color) {
      trColorTarget.colorOverTrail.r = r;
      trColorTarget.colorOverTrail.g = g;
      trColorTarget.colorOverTrail.b = b;
    }
  };
  // Trail Material (trail-specific) - same controls as particle material
  const trMatEnableBlend = document.getElementById('trMatEnableBlend');
  if (trMatEnableBlend) trMatEnableBlend.onchange = () => {
    if (!cfg.trails.material.blendMode) cfg.trails.material.blendMode = {};
    cfg.trails.material.blendMode.enableBlend = trMatEnableBlend.checked;
  };
  const trMatSrcColor = document.getElementById('trMatSrcColor');
  if (trMatSrcColor) trMatSrcColor.onchange = () => { if (!cfg.trails.material.blendMode) cfg.trails.material.blendMode = {}; cfg.trails.material.blendMode.src = trMatSrcColor.value; };
  const trMatDstColor = document.getElementById('trMatDstColor');
  if (trMatDstColor) trMatDstColor.onchange = () => { if (!cfg.trails.material.blendMode) cfg.trails.material.blendMode = {}; cfg.trails.material.blendMode.dst = trMatDstColor.value; };
  const trMatSrcAlpha = document.getElementById('trMatSrcAlpha');
  if (trMatSrcAlpha) trMatSrcAlpha.onchange = () => { if (!cfg.trails.material.blendMode) cfg.trails.material.blendMode = {}; cfg.trails.material.blendMode.srcAlpha = trMatSrcAlpha.value; };
  const trMatDstAlpha = document.getElementById('trMatDstAlpha');
  if (trMatDstAlpha) trMatDstAlpha.onchange = () => { if (!cfg.trails.material.blendMode) cfg.trails.material.blendMode = {}; cfg.trails.material.blendMode.dstAlpha = trMatDstAlpha.value; };
  const trMatBlendFunc = document.getElementById('trMatBlendFunc');
  if (trMatBlendFunc) trMatBlendFunc.onchange = () => {
    if (!cfg.trails.material.blendMode) cfg.trails.material.blendMode = {};
    cfg.trails.material.blendMode.blendFunc = trMatBlendFunc.value;
    cfg.trails.material.blendMode.op = trMatBlendFunc.value;
  };
  const trMatCullOn = document.getElementById('trMatCullOn');
  if (trMatCullOn) trMatCullOn.onchange = () => { cfg.trails.material.cull = true; };
  const trMatCullOff = document.getElementById('trMatCullOff');
  if (trMatCullOff) trMatCullOff.onchange = () => { cfg.trails.material.cull = false; };
  const trMatDepthTestOn = document.getElementById('trMatDepthTestOn');
  if (trMatDepthTestOn) trMatDepthTestOn.onchange = () => { cfg.trails.material.depthTest = true; };
  const trMatDepthTestOff = document.getElementById('trMatDepthTestOff');
  if (trMatDepthTestOff) trMatDepthTestOff.onchange = () => { cfg.trails.material.depthTest = false; };
  const trMatDepthMaskOn = document.getElementById('trMatDepthMaskOn');
  if (trMatDepthMaskOn) trMatDepthMaskOn.onchange = () => { cfg.trails.material.depthMask = true; };
  const trMatDepthMaskOff = document.getElementById('trMatDepthMaskOff');
  if (trMatDepthMaskOff) trMatDepthMaskOff.onchange = () => { cfg.trails.material.depthMask = false; };
  const trMatShader = document.getElementById('trMatShader');
  if (trMatShader) trMatShader.oninput = () => { cfg.trails.material.material.shader = trMatShader.value; };
  // Trail material recompile button
  const trMatRecompileBtn = document.getElementById('trMatRecompileBtn');
  if (trMatRecompileBtn) trMatRecompileBtn.onclick = async () => {
    const trMm = cfg.trails.material.material;
    if (!trMm || trMm._type !== 'CustomShaderMaterial') return;
    // Clear cached shader to force reload
    if (typeof _shaderConfigCache !== 'undefined' && trMm.shader) {
      delete _shaderConfigCache[trMm.shader];
      try {
        const config = await loadNativeShaderConfig(trMm.shader);
        if (config && config.fragment) { const fragKey = config.fragment; if (_shaderSourceCache[fragKey]) delete _shaderSourceCache[fragKey]; }
        if (config && config.vertex) { const vertKey = config.vertex; if (_shaderSourceCache[vertKey]) delete _shaderSourceCache[vertKey]; }
      } catch(e) {}
    }
    // Force trail mesh recreation
    const trailMeshKey = 'ptrail_' + app.selectedIdx;
    const existingMesh = typeof particleTrailMeshes !== 'undefined' ? particleTrailMeshes.get(trailMeshKey) : null;
    if (existingMesh) {
      scene.remove(existingMesh);
      if (existingMesh.geometry) existingMesh.geometry.dispose();
      if (existingMesh.material) existingMesh.material.dispose();
      particleTrailMeshes.delete(trailMeshKey);
    }
  };
  // Trail uniform editors
  const trMatAddUniform = document.getElementById('trMatAddUniform');
  if (trMatAddUniform) {
    trMatAddUniform.onclick = () => {
      if (!cfg.trails.material.material.uniformTag) cfg.trails.material.material.uniformTag = { uniforms: {}, samplers: {} };
      if (!cfg.trails.material.material.uniformTag.uniforms) cfg.trails.material.material.uniformTag.uniforms = {};
      const uniList = document.getElementById('trMatUniformList');
      const idx = uniList ? uniList.children.length : 0;
      const newName = 'uniform' + idx;
      cfg.trails.material.material.uniformTag.uniforms[newName] = [0];
      updatePropertiesPanel();
    };
  }
  document.querySelectorAll('#trMatUniformList .mat-uni-row').forEach(row => {
    const nameIn = row.querySelector('.mat-uni-name');
    const valIn = row.querySelector('.mat-uni-val');
    const delBtn = row.querySelector('.mat-uni-del');
    if (nameIn) {
      nameIn.oninput = () => {
        const oldName = row.dataset.uname || '';
        const newName = nameIn.value;
        if (oldName && cfg.trails.material.material.uniformTag && cfg.trails.material.material.uniformTag.uniforms) {
          const val = cfg.trails.material.material.uniformTag.uniforms[oldName];
          delete cfg.trails.material.material.uniformTag.uniforms[oldName];
          cfg.trails.material.material.uniformTag.uniforms[newName] = val;
          row.dataset.uname = newName;
        }
      };
    }
    if (valIn) {
      valIn.oninput = () => {
        const name = row.dataset.uname || (nameIn ? nameIn.value : '');
        if (name && cfg.trails.material.material.uniformTag && cfg.trails.material.material.uniformTag.uniforms) {
          const parts = valIn.value.split(',').map(s => parseFloat(s.trim()) || 0);
          cfg.trails.material.material.uniformTag.uniforms[name] = parts;
        }
      };
    }
    if (delBtn) {
      delBtn.onclick = () => {
        const name = row.dataset.uname || (nameIn ? nameIn.value : '');
        if (name && cfg.trails.material.material.uniformTag && cfg.trails.material.material.uniformTag.uniforms) {
          delete cfg.trails.material.material.uniformTag.uniforms[name];
          updatePropertiesPanel();
        }
      };
    }
  });
  // Trail Renderer (trail-specific) - same controls as particle renderer
  const trRenMode = document.getElementById('trRenMode');
  if (trRenMode) trRenMode.onchange = () => { cfg.trails.renderer.renderMode = trRenMode.value; };
  const trRenLayer = document.getElementById('trRenLayer');
  if (trRenLayer) trRenLayer.onchange = () => { cfg.trails.renderer.layer = trRenLayer.value; };
  const trRenBloom = document.getElementById('trRenBloom');
  if (trRenBloom) trRenBloom.onchange = () => { cfg.trails.renderer.bloomEffect = trRenBloom.checked; };
  const trRenBloomColorBtn = document.getElementById('trRenBloomColorBtn');
  if (trRenBloomColorBtn) trRenBloomColorBtn.onclick = () => {
    const bc = cfg.trails.renderer.bloomColor || { r: 1, g: 1, b: 1 };
    const tempC = new Color(((Math.round((bc.r||0)*255)&0xFF)<<16)|((Math.round((bc.g||0)*255)&0xFF)<<8)|(Math.round((bc.b||0)*255)&0xFF));
    showColorDialog(tempC, () => {
      cfg.trails.renderer.bloomColor = { r: tempC.r, g: tempC.g, b: tempC.b };
      updatePropertiesPanel();
    });
  };
  const trRenCullEnable = document.getElementById('trRenCullEnable');
  if (trRenCullEnable) trRenCullEnable.onchange = () => {
    if (!cfg.trails.renderer.cull) cfg.trails.renderer.cull = { enable: false, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 } };
    cfg.trails.renderer.cull.enable = trRenCullEnable.checked;
    updatePropertiesPanel();
  };
  const trRenCullFromX = document.getElementById('trRenCullFrom_x');
  if (trRenCullFromX) trRenCullFromX.oninput = () => { if (!cfg.trails.renderer.cull) cfg.trails.renderer.cull = { enable: true, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 } }; cfg.trails.renderer.cull.from.x = parseFloat(trRenCullFromX.value) || 0; };
  const trRenCullFromY = document.getElementById('trRenCullFrom_y');
  if (trRenCullFromY) trRenCullFromY.oninput = () => { if (!cfg.trails.renderer.cull) cfg.trails.renderer.cull = { enable: true, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 } }; cfg.trails.renderer.cull.from.y = parseFloat(trRenCullFromY.value) || 0; };
  const trRenCullFromZ = document.getElementById('trRenCullFrom_z');
  if (trRenCullFromZ) trRenCullFromZ.oninput = () => { if (!cfg.trails.renderer.cull) cfg.trails.renderer.cull = { enable: true, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 } }; cfg.trails.renderer.cull.from.z = parseFloat(trRenCullFromZ.value) || 0; };
  const trRenCullToX = document.getElementById('trRenCullTo_x');
  if (trRenCullToX) trRenCullToX.oninput = () => { if (!cfg.trails.renderer.cull) cfg.trails.renderer.cull = { enable: true, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 } }; cfg.trails.renderer.cull.to.x = parseFloat(trRenCullToX.value) || 0; };
  const trRenCullToY = document.getElementById('trRenCullTo_y');
  if (trRenCullToY) trRenCullToY.oninput = () => { if (!cfg.trails.renderer.cull) cfg.trails.renderer.cull = { enable: true, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 } }; cfg.trails.renderer.cull.to.y = parseFloat(trRenCullToY.value) || 0; };
  const trRenCullToZ = document.getElementById('trRenCullTo_z');
  if (trRenCullToZ) trRenCullToZ.oninput = () => { if (!cfg.trails.renderer.cull) cfg.trails.renderer.cull = { enable: true, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 } }; cfg.trails.renderer.cull.to.z = parseFloat(trRenCullToZ.value) || 0; };
  // Trail Fixed Light (trail-specific) - same controls as particle fixed light
  bindNF('trSkyLight', cfg.trails.lights, 'skyLight');
  bindNF('trBlockLight', cfg.trails.lights, 'blockLight');
  // Trail UV Animation (trail-specific) - same controls as particle UV animation
  const trUvaTileX = document.getElementById('trUvaTileX');
  if (trUvaTileX) trUvaTileX.oninput = () => { cfg.trails.uvAnimation.tiles.a = parseInt(trUvaTileX.value) || 1; };
  const trUvaTileY = document.getElementById('trUvaTileY');
  if (trUvaTileY) trUvaTileY.oninput = () => { cfg.trails.uvAnimation.tiles.b = parseInt(trUvaTileY.value) || 1; };
  const trUvaAnim = document.getElementById('trUvaAnim');
  if (trUvaAnim) trUvaAnim.onchange = () => { cfg.trails.uvAnimation.animation = trUvaAnim.value; };
  bindNF('trUvaFrameOverTime', cfg.trails.uvAnimation, 'frameOverTime');
  bindNF('trUvaStartFrame', cfg.trails.uvAnimation, 'startFrame');
  const trUvaCycle = document.getElementById('trUvaCycle');
  if (trUvaCycle) trUvaCycle.oninput = () => { cfg.trails.uvAnimation.cycle = parseFloat(trUvaCycle.value) || 1; };

  // startColor
  const startColorType = document.getElementById('startColorType');
  if (startColorType) {
    startColorType.onchange = () => {
      const newType = startColorType.value;
      const oldVal = cfg.startColor;
      let newNF;
      if (newType === 'Color') newNF = new Color(oldVal.number !== undefined ? oldVal.number : 0xFFFFFFFF);
      else if (newType === 'RandomColor') newNF = new RandomColor(oldVal.number !== undefined ? oldVal.number : 0xFF808080, 0xFFFFFFFF);
      else if (newType === 'Gradient') newNF = new Gradient();
      else if (newType === 'RandomGradient') newNF = new RandomGradient();
      cfg.startColor = newNF;
      updatePropertiesPanel();
    };
  }
  const editStartColorBtn = document.getElementById('editStartColorBtn');
  if (editStartColorBtn) {
    editStartColorBtn.onclick = () => {
      if (cfg.startColor instanceof Gradient) {
        showGradientDialog(cfg.startColor, () => { updatePropertiesPanel(); updateColorPreview(); });
      } else if (cfg.startColor instanceof RandomGradient) {
        if (!cfg.startColor.gradient0) cfg.startColor.gradient0 = new Gradient();
        showGradientDialog(cfg.startColor.gradient0, () => { updatePropertiesPanel(); updateColorPreview(); });
      } else {
        showColorDialog(cfg.startColor, () => { updatePropertiesPanel(); updateColorPreview(); });
      }
    };
  }
  const editStartColorMinBtn = document.getElementById('editStartColorMinBtn');
  if (editStartColorMinBtn) {
    editStartColorMinBtn.onclick = () => {
      const minC = new Color(cfg.startColor.min !== undefined ? cfg.startColor.min : 0xFF808080);
      showColorDialog(minC, () => {
        cfg.startColor.min = minC.number;
        updatePropertiesPanel(); updateColorPreview();
      });
    };
  }
  const editStartColorMaxBtn = document.getElementById('editStartColorMaxBtn');
  if (editStartColorMaxBtn) {
    editStartColorMaxBtn.onclick = () => {
      const maxC = new Color(cfg.startColor.max !== undefined ? cfg.startColor.max : 0xFFFFFFFF);
      showColorDialog(maxC, () => {
        cfg.startColor.max = maxC.number;
        updatePropertiesPanel(); updateColorPreview();
      });
    };
  }

  // Fixed Light
  bindNF('skyLight', cfg.lights, 'skyLight');
  bindNF('blockLight', cfg.lights, 'blockLight');

  // Physics
  const hasCollision = document.getElementById('hasCollision');
  if (hasCollision) hasCollision.onchange = () => { cfg.physics.hasCollision = hasCollision.checked; updatePropertiesPanel(); };
  const removedWhenCollided = document.getElementById('removedWhenCollided');
  if (removedWhenCollided) removedWhenCollided.onchange = () => { cfg.physics.removedWhenCollided = removedWhenCollided.checked; };
  bindNF('friction', cfg.physics, 'friction');
  bindNF('gravity', cfg.physics, 'gravity');
  bindNF('bounceChance', cfg.physics, 'bounceChance');
  bindNF('bounceRate', cfg.physics, 'bounceRate');
  bindNF('bounceSpreadRate', cfg.physics, 'bounceSpreadRate');

  // Drag
  if (cfg.drag) {
    bindNF('drag', cfg.drag, 'drag');
  }

  // Renderer
  const renderMode = document.getElementById('renderMode');
  if (renderMode) renderMode.onchange = () => { cfg.renderer.renderMode = renderMode.value; };
  const layerSel = document.getElementById('layer');
  if (layerSel) layerSel.onchange = () => { cfg.renderer.layer = layerSel.value; };
  const bloom = document.getElementById('bloomEffect');
  if (bloom) bloom.onchange = () => { cfg.renderer.bloomEffect = bloom.checked; };
  const bloomColorBtn = document.getElementById('bloomColorBtn');
  if (bloomColorBtn) {
    bloomColorBtn.onclick = () => {
      if (!cfg.renderer.bloomColor) cfg.renderer.bloomColor = { r: 1, g: 1, b: 1 };
      showColorDialog(cfg.renderer.bloomColor, () => { updatePropertiesPanel(); });
    };
  }
  const cullEnable = document.getElementById('cullEnable');
  if (cullEnable) {
    cullEnable.onchange = () => {
      if (!cfg.renderer.cull) cfg.renderer.cull = { enable: false, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 } };
      cfg.renderer.cull.enable = cullEnable.checked;
      updatePropertiesPanel();
    };
  }
  const cullFromX = document.getElementById('cullFrom_x');
  if (cullFromX) cullFromX.oninput = () => { if (cfg.renderer.cull && cfg.renderer.cull.from) cfg.renderer.cull.from.x = parseFloat(cullFromX.value) || 0; };
  const cullFromY = document.getElementById('cullFrom_y');
  if (cullFromY) cullFromY.oninput = () => { if (cfg.renderer.cull && cfg.renderer.cull.from) cfg.renderer.cull.from.y = parseFloat(cullFromY.value) || 0; };
  const cullFromZ = document.getElementById('cullFrom_z');
  if (cullFromZ) cullFromZ.oninput = () => { if (cfg.renderer.cull && cfg.renderer.cull.from) cfg.renderer.cull.from.z = parseFloat(cullFromZ.value) || 0; };
  const cullToX = document.getElementById('cullTo_x');
  if (cullToX) cullToX.oninput = () => { if (cfg.renderer.cull && cfg.renderer.cull.to) cfg.renderer.cull.to.x = parseFloat(cullToX.value) || 0; };
  const cullToY = document.getElementById('cullTo_y');
  if (cullToY) cullToY.oninput = () => { if (cfg.renderer.cull && cfg.renderer.cull.to) cfg.renderer.cull.to.y = parseFloat(cullToY.value) || 0; };
  const cullToZ = document.getElementById('cullTo_z');
  if (cullToZ) cullToZ.oninput = () => { if (cfg.renderer.cull && cfg.renderer.cull.to) cfg.renderer.cull.to.z = parseFloat(cullToZ.value) || 0; };

  // Material
  const matTexture = document.getElementById('matTexture');
  if (matTexture) matTexture.oninput = () => { cfg.material.material.texture = matTexture.value; };
  const uploadTexBtn = document.getElementById('uploadTexBtn');
  if (uploadTexBtn) {
    uploadTexBtn.onclick = () => {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = 'image/*';
      input.onchange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
          cfg.material.material._texData = ev.target.result;
          updateParticleTexture();
          updatePropertiesPanel();
        };
        reader.readAsDataURL(file);
      };
      input.click();
    };
  }
  const matUseMesh = document.getElementById('matUseMesh');
  if (matUseMesh) matUseMesh.onchange = () => { cfg.material.material.useCustomMesh = matUseMesh.checked; };

  // Blend Mode
  const matEnableBlend = document.getElementById('matEnableBlend');
  if (matEnableBlend) matEnableBlend.onchange = () => {
    if (!cfg.material.blendMode) cfg.material.blendMode = {};
    cfg.material.blendMode.enableBlend = matEnableBlend.checked;
  };
  const matSrcColor = document.getElementById('matSrcColor');
  if (matSrcColor) matSrcColor.onchange = () => { if (!cfg.material.blendMode) cfg.material.blendMode = {}; cfg.material.blendMode.src = matSrcColor.value; };
  const matDstColor = document.getElementById('matDstColor');
  if (matDstColor) matDstColor.onchange = () => { if (!cfg.material.blendMode) cfg.material.blendMode = {}; cfg.material.blendMode.dst = matDstColor.value; };
  const matSrcAlpha = document.getElementById('matSrcAlpha');
  if (matSrcAlpha) matSrcAlpha.onchange = () => { if (!cfg.material.blendMode) cfg.material.blendMode = {}; cfg.material.blendMode.srcAlpha = matSrcAlpha.value; };
  const matDstAlpha = document.getElementById('matDstAlpha');
  if (matDstAlpha) matDstAlpha.onchange = () => { if (!cfg.material.blendMode) cfg.material.blendMode = {}; cfg.material.blendMode.dstAlpha = matDstAlpha.value; };
  const matBlendFunc = document.getElementById('matBlendFunc');
  if (matBlendFunc) matBlendFunc.onchange = () => {
    if (!cfg.material.blendMode) cfg.material.blendMode = {};
    cfg.material.blendMode.blendFunc = matBlendFunc.value;
    cfg.material.blendMode.op = matBlendFunc.value;
  };

  // cull / depthTest / depthMask
  const matCullOn = document.getElementById('matCullOn');
  if (matCullOn) matCullOn.onchange = () => { if (matCullOn.checked) cfg.material.cull = true; };
  const matCullOff = document.getElementById('matCullOff');
  if (matCullOff) matCullOff.onchange = () => { if (matCullOff.checked) cfg.material.cull = false; };
  const matDepthTestOn = document.getElementById('matDepthTestOn');
  if (matDepthTestOn) matDepthTestOn.onchange = () => { if (matDepthTestOn.checked) cfg.material.depthTest = true; };
  const matDepthTestOff = document.getElementById('matDepthTestOff');
  if (matDepthTestOff) matDepthTestOff.onchange = () => { if (matDepthTestOff.checked) cfg.material.depthTest = false; };
  const matDepthMaskOn = document.getElementById('matDepthMaskOn');
  if (matDepthMaskOn) matDepthMaskOn.onchange = () => { if (matDepthMaskOn.checked) cfg.material.depthMask = true; };
  const matDepthMaskOff = document.getElementById('matDepthMaskOff');
  if (matDepthMaskOff) matDepthMaskOff.onchange = () => { if (matDepthMaskOff.checked) cfg.material.depthMask = false; };

  // Shader settings
  const matShader = document.getElementById('matShader');
  if (matShader) matShader.oninput = () => { cfg.material.material.shader = matShader.value; };
  const matRecompileBtn = document.getElementById('matRecompileBtn');
  if (matRecompileBtn) matRecompileBtn.onclick = async () => {
    const mm = cfg.material.material;
    if (!mm || mm._type !== 'CustomShaderMaterial') return;
    // Clear cached shader to force reload
    if (typeof _shaderConfigCache !== 'undefined' && mm.shader) {
      delete _shaderConfigCache[mm.shader];
      // Also clear compiled source cache (fragment may have changed)
      const config = await loadNativeShaderConfig(mm.shader);
      if (config && config.fragment) {
        const fragKey = config.fragment;
        if (_shaderSourceCache[fragKey]) delete _shaderSourceCache[fragKey];
      }
      if (config && config.vertex) {
        const vertKey = config.vertex;
        if (_shaderSourceCache[vertKey]) delete _shaderSourceCache[vertKey];
      }
    }
    // Force recreation of particle objects (will recompile shader)
    _forceRecreateAll = true;
  };

  // Uniform settings
  const matAddUniform = document.getElementById('matAddUniform');
  if (matAddUniform) {
    matAddUniform.onclick = () => {
      if (!cfg.material.material.uniformTag) cfg.material.material.uniformTag = { uniforms: {}, samplers: {} };
      if (!cfg.material.material.uniformTag.uniforms) cfg.material.material.uniformTag.uniforms = {};
      const uniList = document.getElementById('matUniformList');
      const idx = uniList ? uniList.children.length : 0;
      const newName = 'uniform' + idx;
      cfg.material.material.uniformTag.uniforms[newName] = [0];
      updatePropertiesPanel();
    };
  }
  document.querySelectorAll('.mat-uni-row').forEach(row => {
    const idx = row.dataset.idx;
    const nameIn = row.querySelector('.mat-uni-name');
    const valIn = row.querySelector('.mat-uni-val');
    const delBtn = row.querySelector('.mat-uni-del');
    if (nameIn) {
      nameIn.oninput = () => {
        const oldName = row.dataset.uname || '';
        const newName = nameIn.value;
        if (oldName && cfg.material.material.uniformTag && cfg.material.material.uniformTag.uniforms) {
          const val = cfg.material.material.uniformTag.uniforms[oldName];
          delete cfg.material.material.uniformTag.uniforms[oldName];
          cfg.material.material.uniformTag.uniforms[newName] = val;
          row.dataset.uname = newName;
        }
      };
    }
    if (valIn) {
      valIn.oninput = () => {
        const name = row.dataset.uname || (nameIn ? nameIn.value : '');
        if (name && cfg.material.material.uniformTag && cfg.material.material.uniformTag.uniforms) {
          const parts = valIn.value.split(',').map(s => parseFloat(s.trim()) || 0);
          cfg.material.material.uniformTag.uniforms[name] = parts;
        }
      };
    }
    if (delBtn) {
      delBtn.onclick = () => {
        const name = row.dataset.uname || (nameIn ? nameIn.value : '');
        if (name && cfg.material.material.uniformTag && cfg.material.material.uniformTag.uniforms) {
          delete cfg.material.material.uniformTag.uniforms[name];
          updatePropertiesPanel();
        }
      };
    }
  });

  // Beam props
  if (sel.type === 'beam') {
    const beamEndX = document.getElementById('beamEndX');
    if (beamEndX) beamEndX.oninput = () => { cfg.end.x = parseFloat(beamEndX.value) || 0; };
    const beamEndY = document.getElementById('beamEndY');
    if (beamEndY) beamEndY.oninput = () => { cfg.end.y = parseFloat(beamEndY.value) || 0; };
    const beamEndZ = document.getElementById('beamEndZ');
    if (beamEndZ) beamEndZ.oninput = () => { cfg.end.z = parseFloat(beamEndZ.value) || 0; };
    const beamWidth = document.getElementById('beamWidth_val');
    if (beamWidth && cfg.width) beamWidth.oninput = () => { cfg.width.number = parseFloat(beamWidth.value) || 0.2; };
    const beamEmitRate = document.getElementById('beamEmitRate_val');
    if (beamEmitRate && cfg.emitRate) beamEmitRate.oninput = () => { cfg.emitRate.number = parseFloat(beamEmitRate.value) || 0; };
    const beamMatTexture = document.getElementById('beamMatTexture');
    if (beamMatTexture && cfg.material) beamMatTexture.oninput = () => { cfg.material.material.texture = beamMatTexture.value; };
    const beamUploadTexBtn = document.getElementById('beamUploadTexBtn');
    if (beamUploadTexBtn) {
      beamUploadTexBtn.onclick = () => {
        const input = document.createElement('input');
        input.type = 'file'; input.accept = 'image/*';
        input.onchange = (e) => {
          const file = e.target.files[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = (ev) => {
            cfg.material.material._texData = ev.target.result;
            updatePropertiesPanel();
          };
          reader.readAsDataURL(file);
        };
        input.click();
      };
    }
    const editBeamColorBtn = document.getElementById('editBeamColorBtn');
    if (editBeamColorBtn) {
      editBeamColorBtn.onclick = () => {
        showColorDialog(cfg.color, () => { updatePropertiesPanel(); });
      };
    }
  }

  // Trail props
  if (sel.type === 'trail') {
    const trailTime = document.getElementById('trailTime');
    if (trailTime) trailTime.oninput = () => { cfg.time = parseInt(trailTime.value) || 20; };
    const trailMinDist = document.getElementById('trailMinDist');
    if (trailMinDist) trailMinDist.oninput = () => { cfg.minVertexDistance = parseFloat(trailMinDist.value) || 0.05; };
    const trailSmooth = document.getElementById('trailSmooth');
    if (trailSmooth) trailSmooth.onchange = () => { cfg.smoothInterpolation = trailSmooth.checked; };
    const trailSmoothShader = document.getElementById('trailSmoothShader');
    if (trailSmoothShader) trailSmoothShader.onchange = () => { cfg.calculateSmoothByShader = trailSmoothShader.checked; };
    const trailUVMode = document.getElementById('trailUVMode');
    if (trailUVMode) trailUVMode.onchange = () => { cfg.uvMode = trailUVMode.value; };
    const trailWidth = document.getElementById('trailWidth_val');
    if (trailWidth && cfg.widthOverTrail) trailWidth.oninput = () => { cfg.widthOverTrail.number = parseFloat(trailWidth.value) || 0.2; };
    const trailMatTexture = document.getElementById('trailMatTexture');
    if (trailMatTexture && cfg.material) trailMatTexture.oninput = () => { cfg.material.material.texture = trailMatTexture.value; };
    const trailUploadTexBtn = document.getElementById('trailUploadTexBtn');
    if (trailUploadTexBtn) {
      trailUploadTexBtn.onclick = () => {
        const input = document.createElement('input');
        input.type = 'file'; input.accept = 'image/*';
        input.onchange = (e) => {
          const file = e.target.files[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = (ev) => {
            cfg.material.material._texData = ev.target.result;
            updatePropertiesPanel();
          };
          reader.readAsDataURL(file);
        };
        input.click();
      };
    }
  }

  // Sub Emitters
  const addSubEmitterBtn = document.getElementById('addSubEmitterBtn');
  if (addSubEmitterBtn) {
    addSubEmitterBtn.onclick = (e) => {
      e.stopPropagation();
      cfg.subEmitters.emitters.push({ emitter: '', event: 'Birth', emitProbability: new Constant(0), tickInterval: 1, inheritColor: false, inheritSize: false, inheritRotation: false, inheritLifetime: false, inheritDuration: false, _enabled: true, _open: true });
      updatePropertiesPanel();
    };
  }
  document.querySelectorAll('.remove-sub-emitter-btn').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const idx = parseInt(btn.dataset.idx);
      cfg.subEmitters.emitters.splice(idx, 1);
      updatePropertiesPanel();
    };
  });
  document.querySelectorAll('[data-sub-emitter]').forEach(h => {
    h.onclick = (e) => {
      if (e.target.classList.contains('sub-emitter-enabled')) return;
      e.stopPropagation();
      const idx = parseInt(h.dataset.subEmitter);
      const em = cfg.subEmitters.emitters[idx];
      if (em) { em._open = !em._open; updatePropertiesPanel(); }
    };
  });
  document.querySelectorAll('.sub-emitter-enabled').forEach(chk => {
    chk.onchange = () => {
      const idx = parseInt(chk.dataset.idx);
      const em = cfg.subEmitters.emitters[idx];
      if (em) em._enabled = chk.checked;
    };
  });
  document.querySelectorAll('[id^="sub_emitter_"]').forEach(inp => {
    const idx = parseInt(inp.id.split('_')[2]);
    inp.oninput = () => { cfg.subEmitters.emitters[idx].emitter = inp.value; };
  });
  document.querySelectorAll('[id^="sub_event_"]').forEach(selEl => {
    const idx = parseInt(selEl.id.split('_')[2]);
    selEl.onchange = () => { cfg.subEmitters.emitters[idx].event = selEl.value; };
  });
  document.querySelectorAll('[id^="sub_tickInterval_"]').forEach(inp => {
    const idx = parseInt(inp.id.split('_')[2]);
    inp.oninput = () => { cfg.subEmitters.emitters[idx].tickInterval = parseInt(inp.value) || 1; };
  });
  document.querySelectorAll('[id^="sub_inheritColor_"]').forEach(chk => {
    const idx = parseInt(chk.id.split('_')[2]);
    chk.onchange = () => { cfg.subEmitters.emitters[idx].inheritColor = chk.checked; };
  });
  document.querySelectorAll('[id^="sub_inheritSize_"]').forEach(chk => {
    const idx = parseInt(chk.id.split('_')[2]);
    chk.onchange = () => { cfg.subEmitters.emitters[idx].inheritSize = chk.checked; };
  });
  document.querySelectorAll('[id^="sub_inheritRotation_"]').forEach(chk => {
    const idx = parseInt(chk.id.split('_')[2]);
    chk.onchange = () => { cfg.subEmitters.emitters[idx].inheritRotation = chk.checked; };
  });
  document.querySelectorAll('[id^="sub_inheritLifetime_"]').forEach(chk => {
    const idx = parseInt(chk.id.split('_')[2]);
    chk.onchange = () => { cfg.subEmitters.emitters[idx].inheritLifetime = chk.checked; };
  });
  document.querySelectorAll('[id^="sub_inheritDuration_"]').forEach(chk => {
    const idx = parseInt(chk.id.split('_')[2]);
    chk.onchange = () => { cfg.subEmitters.emitters[idx].inheritDuration = chk.checked; };
  });
  if (cfg.subEmitters && cfg.subEmitters.emitters) {
    cfg.subEmitters.emitters.forEach((e, i) => {
      bindNF('sub_emitProbability_' + i, e, 'emitProbability');
    });
  }

  // Transform
  const t = sel.transform || { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1 };
  ['x','y','z'].forEach(k => {
    const inp = document.getElementById('tf_' + k);
    if (inp) inp.oninput = () => { t[k] = parseFloat(inp.value) || 0; };
  });
  ['rx','ry','rz'].forEach(k => {
    const inp = document.getElementById('tf_' + k);
    if (inp) inp.oninput = () => { t[k] = parseFloat(inp.value) || 0; };
  });
  ['sx','sy','sz'].forEach(k => {
    const inp = document.getElementById('tf_' + k);
    if (inp) inp.oninput = () => { t[k] = parseFloat(inp.value) || 1; };
  });

  // Curve edit buttons
  document.querySelectorAll('.edit-curve-btn').forEach(btn => {
    btn.onclick = () => {
      const nfKey = btn.dataset.nf;
      const nf = getNFByKey(cfg, nfKey);
      if (nf) showCurveDialog(nf, nfKey, () => { updatePropertiesPanel(); });
    };
  });

  // Color edit buttons (for ColorFunction/Gradient)
  document.querySelectorAll('.edit-color-btn').forEach(btn => {
    btn.onclick = () => {
      const nfKey = btn.dataset.nf;
      const cf = getColorFunctionByKey(cfg, nfKey);
      // cf may be a wrapper object (like ColorOverLifetimeSetting) or the color itself (like TrailsSetting.colorOverLifetime)
      const colorObj = cf && cf.color !== undefined ? cf.color : cf;
      if (colorObj instanceof Gradient) {
        showGradientDialog(colorObj, () => { updatePropertiesPanel(); });
      } else if (colorObj instanceof RandomGradient) {
        if (!colorObj.gradient0) colorObj.gradient0 = new Gradient();
        showGradientDialog(colorObj.gradient0, () => { updatePropertiesPanel(); });
      } else if (colorObj instanceof Color) {
        showColorDialog(colorObj, () => { updatePropertiesPanel(); });
      } else if (colorObj) {
        showColorDialog(new Color(colorObj.number !== undefined ? colorObj.number : 0xFFFFFFFF), () => { updatePropertiesPanel(); });
      } else {
        showColorDialog(new Color(0xFFFFFFFF), () => { updatePropertiesPanel(); });
      }
    };
  });
}

function getNFByKey(cfg, key) {
  const map = {
    'emissionRate': cfg.emission && cfg.emission.emissionRate,
    'startLifetime': cfg.startLifetime,
    'startSpeed': cfg.startSpeed,
    'startSize_all': cfg.startSize && cfg.startSize.x,
    'startSize_x': cfg.startSize && cfg.startSize.x,
    'startSize_y': cfg.startSize && cfg.startSize.y,
    'startSize_z': cfg.startSize && cfg.startSize.z,
    'startRot_all': cfg.startRotation && cfg.startRotation.x,
    'startRot_x': cfg.startRotation && cfg.startRotation.x,
    'startRot_y': cfg.startRotation && cfg.startRotation.y,
    'startRot_z': cfg.startRotation && cfg.startRotation.z,
    'sizeOverLifetime': cfg.sizeOverLifetime && cfg.sizeOverLifetime.size,
    // collisionRadius removed - not in native PhysicsSetting
    'beamWidth': cfg.width,
    'beamEmitRate': cfg.emitRate,
    'trailWidth': cfg.widthOverTrail,
    'noiseStrength': cfg.noise && cfg.noise.noiseStrength,
    'noiseFrequency': cfg.noise && cfg.noise.noiseFrequency,
    'skyLight': cfg.lights && cfg.lights.skyLight,
    'blockLight': cfg.lights && cfg.lights.blockLight,
    'inheritVelocityCurve': cfg.inheritVelocity && cfg.inheritVelocity.curve,
    'trailsTime': cfg.trails && cfg.trails.time,
    'trailsWidth': cfg.trails && cfg.trails.config && cfg.trails.config.widthOverTrail,
    'trLifetime': cfg.trails && cfg.trails.lifetime,
    'trStartDelay': cfg.startDelay,
    'trWidth': cfg.trails && cfg.trails.config && cfg.trails.config.widthOverTrail,
    'trLtRange': cfg.lights && cfg.lights.range,
    'trLtIntensity': cfg.lights && cfg.lights.intensity,
    'trUvaFrameOverTime': cfg.uvAnimation && cfg.uvAnimation.frameOverTime,
    'trUvaStartFrame': cfg.uvAnimation && cfg.uvAnimation.startFrame,
    'uvFps': cfg.uvAnimation && cfg.uvAnimation.fps,
    'uvTileX': cfg.uvAnimation && cfg.uvAnimation.tileX,
    'uvTileY': cfg.uvAnimation && cfg.uvAnimation.tileY,
    'shapePos_x': cfg.shape && cfg.shape.position && cfg.shape.position.x,
    'shapePos_y': cfg.shape && cfg.shape.position && cfg.shape.position.y,
    'shapePos_z': cfg.shape && cfg.shape.position && cfg.shape.position.z,
    'shapeRot_x': cfg.shape && cfg.shape.rotation && cfg.shape.rotation.x,
    'shapeRot_y': cfg.shape && cfg.shape.rotation && cfg.shape.rotation.y,
    'shapeRot_z': cfg.shape && cfg.shape.rotation && cfg.shape.rotation.z,
    'shapeScale_x': cfg.shape && cfg.shape.scale && cfg.shape.scale.x,
    'shapeScale_y': cfg.shape && cfg.shape.scale && cfg.shape.scale.y,
    'shapeScale_z': cfg.shape && cfg.shape.scale && cfg.shape.scale.z,
    'friction': cfg.physics && cfg.physics.friction,
    'gravity': cfg.physics && cfg.physics.gravity,
    'bounceChance': cfg.physics && cfg.physics.bounceChance,
    'bounceRate': cfg.physics && cfg.physics.bounceRate,
    'bounceSpreadRate': cfg.physics && cfg.physics.bounceSpreadRate,
    'vol_linear_all': cfg.velocityOverLifetime && cfg.velocityOverLifetime.linear && cfg.velocityOverLifetime.linear.x,
    'vol_linear_x': cfg.velocityOverLifetime && cfg.velocityOverLifetime.linear && cfg.velocityOverLifetime.linear.x,
    'vol_linear_y': cfg.velocityOverLifetime && cfg.velocityOverLifetime.linear && cfg.velocityOverLifetime.linear.y,
    'vol_linear_z': cfg.velocityOverLifetime && cfg.velocityOverLifetime.linear && cfg.velocityOverLifetime.linear.z,
    'vol_orbital_all': cfg.velocityOverLifetime && cfg.velocityOverLifetime.orbital && cfg.velocityOverLifetime.orbital.x,
    'vol_orbital_x': cfg.velocityOverLifetime && cfg.velocityOverLifetime.orbital && cfg.velocityOverLifetime.orbital.x,
    'vol_orbital_y': cfg.velocityOverLifetime && cfg.velocityOverLifetime.orbital && cfg.velocityOverLifetime.orbital.y,
    'vol_orbital_z': cfg.velocityOverLifetime && cfg.velocityOverLifetime.orbital && cfg.velocityOverLifetime.orbital.z,
    'vol_offset_all': cfg.velocityOverLifetime && cfg.velocityOverLifetime.offset && cfg.velocityOverLifetime.offset.x,
    'vol_offset_x': cfg.velocityOverLifetime && cfg.velocityOverLifetime.offset && cfg.velocityOverLifetime.offset.x,
    'vol_offset_y': cfg.velocityOverLifetime && cfg.velocityOverLifetime.offset && cfg.velocityOverLifetime.offset.y,
    'vol_offset_z': cfg.velocityOverLifetime && cfg.velocityOverLifetime.offset && cfg.velocityOverLifetime.offset.z,
    'vol_speedModifier': cfg.velocityOverLifetime && cfg.velocityOverLifetime.speedModifier,
    'iv_multiply': cfg.inheritVelocity && cfg.inheritVelocity.multiply,
    'les_multiplier': cfg.lifetimeByEmitterSpeed && cfg.lifetimeByEmitterSpeed.multiplier,
    'fol_force_all': cfg.forceOverLifetime && cfg.forceOverLifetime.force && cfg.forceOverLifetime.force.x,
    'fol_force_x': cfg.forceOverLifetime && cfg.forceOverLifetime.force && cfg.forceOverLifetime.force.x,
    'fol_force_y': cfg.forceOverLifetime && cfg.forceOverLifetime.force && cfg.forceOverLifetime.force.y,
    'fol_force_z': cfg.forceOverLifetime && cfg.forceOverLifetime.force && cfg.forceOverLifetime.force.z,
    'sol_size_all': cfg.sizeOverLifetime && cfg.sizeOverLifetime.size && cfg.sizeOverLifetime.size.x,
    'sol_size_x': cfg.sizeOverLifetime && cfg.sizeOverLifetime.size && cfg.sizeOverLifetime.size.x,
    'sol_size_y': cfg.sizeOverLifetime && cfg.sizeOverLifetime.size && cfg.sizeOverLifetime.size.y,
    'sol_size_z': cfg.sizeOverLifetime && cfg.sizeOverLifetime.size && cfg.sizeOverLifetime.size.z,
    'sbs_size_all': cfg.sizeBySpeed && cfg.sizeBySpeed.size && cfg.sizeBySpeed.size.x,
    'sbs_size_x': cfg.sizeBySpeed && cfg.sizeBySpeed.size && cfg.sizeBySpeed.size.x,
    'sbs_size_y': cfg.sizeBySpeed && cfg.sizeBySpeed.size && cfg.sizeBySpeed.size.y,
    'sbs_size_z': cfg.sizeBySpeed && cfg.sizeBySpeed.size && cfg.sizeBySpeed.size.z,
    'rol_roll': cfg.rotationOverLifetime && cfg.rotationOverLifetime.roll,
    'rol_pitch': cfg.rotationOverLifetime && cfg.rotationOverLifetime.pitch,
    'rol_yaw': cfg.rotationOverLifetime && cfg.rotationOverLifetime.yaw,
    'rbs_roll': cfg.rotationBySpeed && cfg.rotationBySpeed.roll,
    'rbs_pitch': cfg.rotationBySpeed && cfg.rotationBySpeed.pitch,
    'rbs_yaw': cfg.rotationBySpeed && cfg.rotationBySpeed.yaw,
    'noisePos_all': cfg.noise && cfg.noise.position && cfg.noise.position.x,
    'noisePos_x': cfg.noise && cfg.noise.position && cfg.noise.position.x,
    'noisePos_y': cfg.noise && cfg.noise.position && cfg.noise.position.y,
    'noisePos_z': cfg.noise && cfg.noise.position && cfg.noise.position.z,
    'noiseSize': cfg.noise && cfg.noise.size,
    'noiseRotation': cfg.noise && cfg.noise.rotation,
    'noiseRemap': cfg.noise && cfg.noise.remap && cfg.noise.remap.remapCurve,
    'uvaFrameOverTime': cfg.uvAnimation && cfg.uvAnimation.frameOverTime,
    'uvaStartFrame': cfg.uvAnimation && cfg.uvAnimation.startFrame,
  };
  // Sub emitter emitProbability dynamic keys
  if (cfg.subEmitters && cfg.subEmitters.emitters) {
    cfg.subEmitters.emitters.forEach((e, i) => {
      map['sub_emitProbability_' + i] = e.emitProbability;
    });
  }
  // Burst count dynamic keys
  if (cfg.emission && cfg.emission.bursts) {
    cfg.emission.bursts.forEach((b, i) => {
      map['burst_count_' + i] = b.count;
    });
  }
  return map[key] || null;
}

function getColorFunctionByKey(cfg, key) {
  const map = {
    'colorOverLifetime': cfg.colorOverLifetime,
    'colorBySpeed': cfg.colorBySpeed,
    'colorOverTrail': cfg.colorOverTrail,
    'trailsColorOverLifetime': cfg.trails && cfg.trails.colorOverLifetime,
    'trailsColorOverTrail': cfg.trails && cfg.trails.config && cfg.trails.config.colorOverTrail,
  };
  return map[key] || null;
}

// ====== 发射器列表 ======
function updateEmitterList() {
  const list = document.getElementById('emitterList');
  list.innerHTML = '';
  app.emitters.forEach((em, i) => {
    const div = document.createElement('div');
    div.className = 'emitter-item' + (i === app.selectedIdx ? ' selected' : '');
    const visible = em.visible !== false;
    div.innerHTML = `<span class="vis-toggle ${visible?'':'off'}" title="${visible?'隐藏':'显示'}">${visible?'👁':'—'}</span><span class="emitter-type-badge">${em.type}</span><span class="emitter-name">${em.name}</span>`;
    // visibility toggle
    const toggle = div.querySelector('.vis-toggle');
    toggle.onclick = (e) => { e.stopPropagation(); em.visible = !visible; updateEmitterList(); };
    div.onclick = () => { selectEmitter(i); };
    div.ondblclick = () => { renameEmitter(i); };
    list.appendChild(div);
  });
}

function selectEmitter(idx) {
  app.selectedIdx = idx;
  updateEmitterList();
  updatePropertiesPanel();
  updateTransformPanel();
}

function renameEmitter(idx) {
  const em = app.emitters[idx];
  const newName = prompt('重命名发射器:', em.name);
  if (newName) {
    em.name = newName;
    updateEmitterList();
  }
}

function addEmitter(type) {
  const em = createEmitterData(type);
  app.emitters.push(em);
  app.selectedIdx = app.emitters.length - 1;
  updateEmitterList();
  updatePropertiesPanel();
  updateTransformPanel();
}

function removeEmitter() {
  if (app.selectedIdx < 0) return;
  app.emitters.splice(app.selectedIdx, 1);
  if (app.selectedIdx >= app.emitters.length) app.selectedIdx = app.emitters.length - 1;
  updateEmitterList();
  updatePropertiesPanel();
  updateTransformPanel();
}

// ====== Transform 面板 ======
function updateTransformPanel() {
  // Transform is now rendered inside buildParticleProperties as a section
}

// ====== 预设系统 ======
function showPresets() {
  const overlay = document.getElementById('presetOverlay');
  if (!overlay) return;
  overlay.style.display = 'flex';
  const list = document.getElementById('presetList');
  if (!list) return;
  list.innerHTML = '';
  for (const [name, preset] of Object.entries(PRESETS)) {
    const div = document.createElement('div');
    div.className = 'preset-item';
    div.textContent = name;
    div.onclick = () => {
      const em = preset();
      app.emitters.push(em);
      app.selectedIdx = app.emitters.length - 1;
      updateEmitterList();
      updatePropertiesPanel();
      updateTransformPanel();
      overlay.style.display = 'none';
    };
    list.appendChild(div);
  }
}

// ====== 预设 ======
const PRESETS = {
  '基础粒子': () => { const em = createEmitterData('particle'); em.name = '基础粒子'; return em; },
  '火焰': () => { const em = createEmitterData('particle'); em.name = '火焰'; em.config.shape.shape.type = 'point'; em.config.startSpeed.number = 0.5; em.config.startLifetime.number = 40; return em; },
  '烟雾': () => { const em = createEmitterData('particle'); em.name = '烟雾'; em.config.shape.shape.type = 'circle'; em.config.shape.shape.radius = 0.5; em.config.startLifetime.number = 80; em.config.startSpeed.number = 0.3; return em; },
  '火花': () => { const em = createEmitterData('particle'); em.name = '火花'; em.config.shape.shape.type = 'sphere'; em.config.shape.shape.radius = 0.2; em.config.startSpeed.number = 2; em.config.startLifetime.number = 20; return em; },
  '光束': () => { const em = createEmitterData('beam'); em.name = '光束'; return em; },
  '拖尾': () => { const em = createEmitterData('trail'); em.name = '拖尾'; return em; },
};

// ====== Perlin noise for UI (noise remap curve editor) ======
let _perlinInstance = null;
function _seedPerlin(seed) { _perlinInstance = new PerlinNoise(seed); }
function _perlin1(x) { return _perlinInstance ? _perlinInstance.noise1D(x) : 0; }
function _perlin2(x, y) { return _perlinInstance ? _perlinInstance.noise2D(x, y) : 0; }
function _perlin3(x, y, z) { return _perlinInstance ? _perlinInstance.noise3D(x, y, z) : 0; }

// Simple 1D noise fallback (PerlinNoise class doesn't have noise1D — use noise2D with y=0)
// Patch the class if needed
if (PerlinNoise && !PerlinNoise.prototype.noise1D) {
  PerlinNoise.prototype.noise1D = function(x) { return this.noise2D(x, 0); };
}

// ====== Resource tab switching ======
function switchResTab(tab, btn) {
  document.querySelectorAll('#resourceBar .res-tab').forEach(t => t.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderResourceGrid();
}

// ====== Backward compatibility aliases for import-export.js ======
// Rename to match original function names used throughout the codebase
window.renderEmitterList = updateEmitterList;
window.renderParams = function(needsRebuild) { updatePropertiesPanel(); };
window.getSelectedEmitter = function() { return app.selectedIdx >= 0 ? app.emitters[app.selectedIdx] : null; };
window.deleteEmitter = removeEmitter;
window.selectEmitter = selectEmitter;
window.addEmitter = addEmitter;

// Also define as direct globals (not just window properties) for cleaner access
var renderEmitterList = updateEmitterList;
var renderParams = function(needsRebuild) { updatePropertiesPanel(); };
var getSelectedEmitter = function() { return app.selectedIdx >= 0 ? app.emitters[app.selectedIdx] : null; };
var deleteEmitter = removeEmitter;
var selectEmitter = selectEmitter;
var addEmitter = addEmitter;

// Missing global functions referenced by HTML onclick handlers
function switchTab(tabName, btn) {
  document.querySelectorAll('#tabs .tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('#sidebar .panel').forEach(p => p.classList.remove('active'));
  if (btn) btn.classList.add('active');
  const panel = document.getElementById('panel-' + tabName);
  if (panel) panel.classList.add('active');
}

function loadPreset(name) {
  const presetMap = {
    'explosion': { name:'爆炸', duration:30, looping:false, maxParticles:500, shape:'sphere' },
    'smoke': { name:'烟雾', duration:200, looping:true, maxParticles:300, shape:'cone' },
    'fire': { name:'火焰', duration:100, looping:true, maxParticles:200, shape:'cone' },
    'sparkle': { name:'星光', duration:60, looping:true, maxParticles:100, shape:'sphere' },
    'beam': { type:'beam', name:'光束' },
    'trail': { type:'trail', name:'拖尾' }
  };
  const p = presetMap[name];
  if (!p) return;
  const em = createEmitterData(p.type || 'particle');
  em.name = p.name;
  if (p.duration) em.config.duration = p.duration;
  if (p.looping !== undefined) em.config.looping = p.looping;
  if (p.maxParticles) em.config.maxParticles = p.maxParticles;
  if (p.shape) em.config.shape.shape.type = p.shape;
  app.emitters.push(em);
  app.selectedIdx = app.emitters.length - 1;
  app.age = 0;
  emitterParticles.clear();
  if (typeof orphanedTrails !== 'undefined') orphanedTrails.clear();
  updateEmitterList();
  updatePropertiesPanel();
}

function togglePlay() {
  app.paused = !app.paused;
  const btn = document.getElementById('playBtn');
  if (btn) btn.textContent = app.paused ? '播放' : '暂停';
}

function restartEmitter() {
  app.age = 0;
  emitterParticles.clear();
  if (typeof orphanedTrails !== 'undefined') orphanedTrails.clear();
  trailData.clear();
  trailEmitterData.clear();
  app.emitters.forEach(em => { em._lastEmitTick = -1; });
  // Prewarm: simulate duration ticks so looping emitters start fully populated
  app.emitters.forEach((em, idx) => {
    if (em.visible === false) return;
    if (em.type !== 'particle') return;
    if (!em.config.prewarm) return;
    const dur = em.config.duration || 100;
    const prewarmTicks = Math.min(dur, 200); // cap to avoid freeze
    for (let t = 0; t < prewarmTicks; t++) {
      emitParticle(em, idx, 1/20, 1);
      updateParticles(1/20, em.config, idx, 1);
    }
  });
}

function resetAll() {
  app.emitters = [];
  app.selectedIdx = -1;
  app.age = 0;
  emitterParticles.clear();
  if (typeof orphanedTrails !== 'undefined') orphanedTrails.clear();
  trailData.clear();
  trailEmitterData.clear();
  scene.children.forEach(c => { if (c.isInstancedMesh) scene.remove(c); });
  updateEmitterList();
}

function debugToggle() {
  console.log('Debug:', app.emitters.length, 'emitters', emitterParticles.size, 'particle groups');
}

function screenshot() {
  renderer.render(scene, camera);
  const link = document.createElement('a');
  link.download = 'screenshot.png';
  link.href = renderer.domElement.toDataURL('image/png');
  link.click();
}

function getConstVal(nf) {
  if (!nf) return 0;
  if (nf.number !== undefined) return nf.number;
  if (nf.min !== undefined) return nf.min;
  return 0;
}

function buildUI() {
  // Transform panel is now in index.html inside panel-params
  updateTransformPanel();
}

function initCurveEditor() {
  // Curve editor is initialized lazily in showCurveDialog
}

function initColorEditor() {
  // Color editor is initialized lazily in showColorDialog
}

// ====== Gradient Editor ======
// Simplified UI matching native Photon: color picker + alpha slider below gradient tracks.
function showGradientDialog(gradient, onApply) {
  const overlay = document.getElementById('gradientOverlay');
  if (!overlay) return;
  overlay.style.display = 'flex';

  const alphaCanvas = document.getElementById('gradientAlphaCanvas');
  const rgbCanvas = document.getElementById('gradientRGBCanvas');
  const rgbTrack = document.getElementById('gradientRGBTrack');
  const colorInput = document.getElementById('gradientStopColor');
  const alphaInput = document.getElementById('gradientStopAlpha');
  const alphaVal = document.getElementById('gradientStopAlphaVal');

  if (!gradient.stops || gradient.stops.length === 0) {
    gradient.stops = [
      { t: 0, color: new Color(0xFFFFFFFF) },
      { t: 1, color: new Color(0xFFFFFFFF) }
    ];
  }

  let selectedIdx = -1;
  let isDragging = false;
  let lastClickTime = 0;

  function getTrackWidth() {
    return rgbTrack.clientWidth;
  }
  function tToX(t) {
    return t * getTrackWidth();
  }
  function xToT(x) {
    return Math.max(0, Math.min(1, x / getTrackWidth()));
  }
  function getColorAt(t) {
    return gradient.evaluate(t);
  }
  function drawCheckers(ctx, w, h) {
    const sz = 6;
    for (let x = 0; x < w; x += sz) {
      for (let y = 0; y < h; y += sz) {
        ctx.fillStyle = ((x / sz + y / sz) % 2 === 0) ? '#fff' : '#999';
        ctx.fillRect(x, y, sz, sz);
      }
    }
  }
  function draw() {
    const w = getTrackWidth();
    // RGB track (top, 28px)
    rgbCanvas.width = w; rgbCanvas.height = 28;
    const rctx = rgbCanvas.getContext('2d');
    drawCheckers(rctx, w, 28);
    for (let i = 0; i < w; i++) {
      const c = getColorAt(i / w);
      rctx.fillStyle = `rgba(${Math.round(c.r*255)},${Math.round(c.g*255)},${Math.round(c.b*255)},${c.a})`;
      rctx.fillRect(i, 0, 1, 28);
    }
    // Stops on RGB track (up triangles)
    gradient.stops.forEach((s, i) => {
      const x = tToX(s.t);
      rctx.fillStyle = i === selectedIdx ? '#00d9ff' : '#eee';
      rctx.beginPath();
      rctx.moveTo(x, 0);
      rctx.lineTo(x - 5, 8);
      rctx.lineTo(x + 5, 8);
      rctx.closePath();
      rctx.fill();
    });
    // Alpha track (bottom, 16px)
    alphaCanvas.width = w; alphaCanvas.height = 16;
    const actx = alphaCanvas.getContext('2d');
    drawCheckers(actx, w, 16);
    for (let i = 0; i < w; i++) {
      const c = getColorAt(i / w);
      actx.fillStyle = `rgba(0,0,0,${c.a})`;
      actx.fillRect(i, 0, 1, 16);
    }
    // Stops on alpha track (down triangles)
    gradient.stops.forEach((s, i) => {
      const x = tToX(s.t);
      actx.fillStyle = i === selectedIdx ? '#00d9ff' : '#eee';
      actx.beginPath();
      actx.moveTo(x, 16);
      actx.lineTo(x - 4, 8);
      actx.lineTo(x + 4, 8);
      actx.closePath();
      actx.fill();
    });
  }
  function updateInputs() {
    if (selectedIdx >= 0 && selectedIdx < gradient.stops.length) {
      const s = gradient.stops[selectedIdx];
      const r = Math.round(s.color.r * 255).toString(16).padStart(2, '0');
      const g = Math.round(s.color.g * 255).toString(16).padStart(2, '0');
      const b = Math.round(s.color.b * 255).toString(16).padStart(2, '0');
      colorInput.value = `#${r}${g}${b}`;
      alphaInput.value = Math.round(s.color.a * 255);
      alphaVal.textContent = Math.round(s.color.a * 255);
    }
  }
  function addStop(t) {
    const c = getColorAt(t);
    let idx = gradient.stops.length;
    for (let i = 0; i < gradient.stops.length; i++) {
      if (gradient.stops[i].t > t) { idx = i; break; }
    }
    gradient.stops.splice(idx, 0, { t: t, color: new Color(c.number) });
    selectedIdx = idx;
    draw(); updateInputs();
  }
  function removeSelected() {
    if (selectedIdx >= 0 && gradient.stops.length > 1) {
      gradient.stops.splice(selectedIdx, 1);
      selectedIdx = -1;
      draw(); updateInputs();
    }
  }
  function hitTest(clientX) {
    const rect = rgbTrack.getBoundingClientRect();
    const x = clientX - rect.left;
    for (let i = 0; i < gradient.stops.length; i++) {
      const sx = tToX(gradient.stops[i].t);
      if (Math.abs(x - sx) <= 6) return i;
    }
    return -1;
  }

  function onPointerDown(e) {
    e.preventDefault();
    const rect = rgbTrack.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const idx = hitTest(e.clientX);
    if (e.button === 2) {
      if (idx >= 0) { selectedIdx = idx; removeSelected(); }
      return;
    }
    if (idx >= 0) {
      selectedIdx = idx;
      isDragging = true;
      draw(); updateInputs();
      return;
    }
    const now = Date.now();
    if (now - lastClickTime < 300) {
      addStop(xToT(x));
    }
    lastClickTime = now;
  }
  function onPointerMove(e) {
    if (!isDragging) return;
    const rect = rgbTrack.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const t = xToT(x);
    if (selectedIdx >= 0) {
      gradient.stops[selectedIdx].t = t;
      draw(); updateInputs();
    }
  }
  function onPointerUp() {
    isDragging = false;
  }

  rgbTrack.onmousedown = onPointerDown;
  rgbTrack.oncontextmenu = (e) => e.preventDefault();
  document.addEventListener('mousemove', onPointerMove);
  document.addEventListener('mouseup', onPointerUp);

  colorInput.oninput = () => {
    if (selectedIdx >= 0) {
      const hex = colorInput.value;
      const rr = parseInt(hex.slice(1, 3), 16) / 255;
      const gg = parseInt(hex.slice(3, 5), 16) / 255;
      const bb = parseInt(hex.slice(5, 7), 16) / 255;
      gradient.stops[selectedIdx].color.r = rr;
      gradient.stops[selectedIdx].color.g = gg;
      gradient.stops[selectedIdx].color.b = bb;
      draw();
    }
  };
  alphaInput.oninput = () => {
    if (selectedIdx >= 0) {
      gradient.stops[selectedIdx].color.a = parseInt(alphaInput.value) / 255;
      alphaVal.textContent = alphaInput.value;
      draw();
    }
  };

  document.getElementById('gradientDeleteBtn').onclick = removeSelected;
  document.getElementById('gradientCloseBtn').onclick = () => {
    overlay.style.display = 'none';
    document.removeEventListener('mousemove', onPointerMove);
    document.removeEventListener('mouseup', onPointerUp);
  };
  document.getElementById('gradientApplyBtn').onclick = () => {
    overlay.style.display = 'none';
    document.removeEventListener('mousemove', onPointerMove);
    document.removeEventListener('mouseup', onPointerUp);
    if (onApply) onApply();
  };

  draw(); updateInputs();
}
