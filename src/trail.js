// ============================================================
// Photon Trail System — Web implementation
// Note: All trail rendering logic now lives in renderer.js
// (updateParticleTrail, renderParticleTrails, updateTrailEmitter,
//  renderTrailEmitterMesh). This file is kept only for backward-
// compatibility window exports; the classes below are NOT used by
// the render pipeline.
// ============================================================

// Re-export stubs for any legacy code that may reference these.
// The actual trail data structures are managed inline in renderer.js
// via p._trailSegments / orphanedTrails / trailEmitterData.

window.Trail = class Trail {};
window.TrailVertex = class TrailVertex {};
window.TrailData = class TrailData {};
window.TrailMesh = class TrailMesh {};
window.getOrCreateTrailEmitter = function() { return null; };
window.removeTrailEmitter = function() {};
window.removeAllTrailEmitters = function() {};
window.updateAllTrails = function() {};
window.particleTraces = {};
window.initTrailTrace = function() {};
window.addTrailVertex = function() {};
window.ageTrailVertices = function() {};
window.killTrailTrace = function() {};
window.cleanupDeadTraces = function() {};
