/* AsciiPortraitScene — GPU-instanced 3D ASCII portrait (three.js r128 global).
 * Usage: new AsciiPortraitScene(el, {mode, interactive, freeOrbit, autoRotate, enableHoverRipple, transparent})
 * Methods: setPaused(bool), replayAssemble(), applyPalette(mode), resetView(), dispose()
 */
(function () {
  'use strict';
  if (!window.THREE) return;
  var THREE = window.THREE;

  var PALETTES = {
    crimson:  { lo: 0xC41E2A, hi: 0xFFF7EB, mix: 0 },
    ivory:    { lo: 0xD9A978, hi: 0xFFFFFF, mix: 0 },
    original: { lo: 0x000000, hi: 0xFFFFFF, mix: 1 }
  };

  var VERT = [
    'attribute vec3 aOffset; attribute vec3 aColor; attribute float aLumN; attribute float aGlyph; attribute vec4 aRand;',
    'uniform float uTime, uAssemble, uRippleR, uRippleA, uMotion, uAtlas;',
    'uniform vec2 uHit; uniform vec2 uGlyphSize;',
    'varying vec2 vUv; varying vec3 vColor; varying float vAlpha; varying float vLum; varying float vBoost;',
    'void main(){',
    '  float delay = aRand.w;',
    '  float p = clamp((uAssemble * 1.7 - delay) / 0.7, 0.0, 1.0);',
    '  float e = 1.0 - pow(1.0 - p, 3.0);',
    '  vec3 pos = aOffset;',
    '  vec3 scatter = (aRand.xyz - 0.5) * vec3(90.0, 90.0, 140.0);',
    '  pos = mix(pos + scatter, pos, e);',
    '  float d = distance(aOffset.xy, uHit);',
    '  float w = exp(-pow((d - uRippleR) / 5.5, 2.0)) * uRippleA;',
    '  float halo = exp(-d * d / 90.0) * uRippleA;',
    '  pos.z += w * 7.0 + halo * 2.0;',
    '  pos.z += sin(uTime * 0.9 + aOffset.x * 0.18 + aOffset.y * 0.12) * 0.35 * uMotion * e;',
    '  float idx = aGlyph;',
    '  if (p < 1.0) idx = floor(fract(aRand.x * 7.3 + floor(uTime * 14.0 + aRand.y * 9.0) * 0.137) * uAtlas);',
    '  vec2 corner = position.xy;',
    '  vec3 v = pos + vec3(corner * uGlyphSize * max(e, 0.001), 0.0);',
    '  vUv = vec2((uv.x + idx) / uAtlas, uv.y);',
    '  vColor = aColor; vAlpha = e; vBoost = w * 0.9 + halo * 0.35;',
    '  vLum = aLumN;',
    '  gl_Position = projectionMatrix * modelViewMatrix * vec4(v, 1.0);',
    '}'
  ].join('\n');

  var FRAG = [
    'uniform sampler2D uTex; uniform vec3 uLo, uHi; uniform float uMix, uGain;',
    'varying vec2 vUv; varying vec3 vColor; varying float vAlpha; varying float vLum; varying float vBoost;',
    'void main(){',
    '  float a = smoothstep(0.04, 0.45, texture2D(uTex, vUv).a);',
    '  if (a < 0.06 || vAlpha < 0.01) discard;',
    '  float l = pow(clamp(vLum, 0.0, 1.0), 0.65);',
    '  vec3 tone = mix(uLo, uHi, smoothstep(0.0, 1.0, l));',
    '  vec3 col = mix(tone, vColor, uMix);',
    '  col += vBoost * vec3(0.55, 0.42, 0.3);',
    '  gl_FragColor = vec4(min(col * uGain, vec3(1.0)), a * vAlpha);',
    '}'
  ].join('\n');

  function makeAtlas(chars) {
    var cell = 64, c = document.createElement('canvas');
    c.width = cell * chars.length; c.height = cell;
    var g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 54px "JetBrains Mono","Fira Code",ui-monospace,Menlo,Consolas,monospace';
    chars.forEach(function (ch, i) { g.fillText(ch, i * cell + cell / 2, cell / 2 + 3); });
    var t = new THREE.CanvasTexture(c);
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
    return t;
  }

  function hex3(h) { var c = new THREE.Color(h); return c; }

  function AsciiPortraitScene(container, opts) {
    opts = opts || {};
    var data = opts.data || window.ASCII_PORTRAIT_DATA;
    if (!data) return;
    var self = this;
    this.container = container;
    this.opts = opts;
    this.paused = false;
    this.disposed = false;
    this.reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    // ---- renderer / camera / scene
    var renderer = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: opts.transparent !== false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:' + (opts.freeOrbit ? 'none' : 'pan-y') + ';';
    renderer.domElement.addEventListener('webglcontextlost', function (e) {
      e.preventDefault();
      self.paused = true;
    }, false);
    renderer.domElement.addEventListener('webglcontextrestored', function () {
      self.paused = false;
      self._resize();
      self.clock.getDelta();
    }, false);
    container.appendChild(renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 1, 1000);
    this.group = new THREE.Group();
    if (opts.offsetY) this.group.position.y = opts.offsetY;
    this.scene.add(this.group);

    // ---- geometry
    var chars = data.groups.map(function (g) { return g.char; });
    var total = 0, minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    data.groups.forEach(function (g) {
      total += g.items.length;
      g.items.forEach(function (it) {
        if (it[0] < minX) minX = it[0]; if (it[0] > maxX) maxX = it[0];
        if (it[1] < minY) minY = it[1]; if (it[1] > maxY) maxY = it[1];
      });
    });
    var cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    this.height = maxY - minY + 2; this.width = maxX - minX + 2;
    var depth = (data.depthScale || 1) * 10;

    var offs = new Float32Array(total * 3), cols = new Float32Array(total * 3),
        gl = new Float32Array(total), lum = new Float32Array(total), rnd = new Float32Array(total * 4);
    var n = 0, col = new THREE.Color();
    data.groups.forEach(function (g, gi) {
      g.items.forEach(function (it) {
        offs[n * 3] = it[0] - cx; offs[n * 3 + 1] = it[1] - cy; offs[n * 3 + 2] = it[2] * depth;
        col.setStyle('#' + it[3]);
        cols[n * 3] = col.r; cols[n * 3 + 1] = col.g; cols[n * 3 + 2] = col.b;
        gl[n] = gi; lum[n] = 0.299 * col.r + 0.587 * col.g + 0.114 * col.b;
        var r = Math.random;
        rnd[n * 4] = r(); rnd[n * 4 + 1] = r(); rnd[n * 4 + 2] = r();
        // delay: sweep top->bottom with radial bias + noise
        var ny = 1 - (it[1] - minY) / (maxY - minY);
        var rad = Math.hypot((it[0] - cx) / (this.width / 2), (it[1] - cy) / (this.height / 2));
        rnd[n * 4 + 3] = Math.min(1, ny * 0.55 + rad * 0.25 + r() * 0.2) * 0.95;
        n++;
      }, this);
    }, this);

    var sorted = Array.prototype.slice.call(lum).sort(function (a, b) { return a - b; });
    var lo = sorted[Math.floor(total * 0.03)], hi = sorted[Math.floor(total * 0.97)] || 1;
    for (var i = 0; i < total; i++) lum[i] = Math.max(0, Math.min(1, (lum[i] - lo) / Math.max(1e-4, hi - lo)));
    var base = new THREE.PlaneBufferGeometry(1, 1);
    var geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offs, 3));
    geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(cols, 3));
    geo.setAttribute('aLumN', new THREE.InstancedBufferAttribute(lum, 1));
    geo.setAttribute('aGlyph', new THREE.InstancedBufferAttribute(gl, 1));
    geo.setAttribute('aRand', new THREE.InstancedBufferAttribute(rnd, 4));
    geo.instanceCount = total;

    var pal = PALETTES[opts.mode] || PALETTES.crimson;
    this.pal = { lo: hex3(pal.lo), hi: hex3(pal.hi), mix: pal.mix };
    var mat = this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
      uniforms: {
        uTex: { value: makeAtlas(chars) }, uAtlas: { value: chars.length },
        uTime: { value: 0 }, uAssemble: { value: this.reduced ? 1.4 : 0 },
        uRippleR: { value: 0 }, uRippleA: { value: 0 }, uMotion: { value: this.reduced ? 0 : 1 },
        uHit: { value: new THREE.Vector2(1e5, 1e5) }, uGlyphSize: { value: new THREE.Vector2(0.85, 1.2) },
        uLo: { value: this.pal.lo.clone() }, uHi: { value: this.pal.hi.clone() },
        uMix: { value: this.pal.mix }, uGain: { value: opts.gain || 1.45 }
      }
    });
    var mesh = this.mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    this.group.add(mesh);

    // ---- interaction state
    this.rot = { x: 0, y: 0 };        // current
    this.tgt = { x: 0, y: 0 };        // hover tilt target
    this.drag = { x: 0, y: 0, on: false, lx: 0, ly: 0 };
    this.zoom = 1; this.zoomTgt = 1;
    this.assembleStart = performance.now();
    this.assembling = !this.reduced;
    this.rippleT = -1;
    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.hasPointer = false;
    this.pointerHit = new THREE.Vector2(1e5, 1e5);
    this.clock = new THREE.Clock();

    this._bind();
    this._resize();
    this._observe();
    this._tick = this._tick.bind(this);
    this.raf = requestAnimationFrame(this._tick);
  }

  var P = AsciiPortraitScene.prototype;

  P._bind = function () {
    var self = this, el = this.renderer.domElement, o = this.opts;
    this._h = {};
    function ndc(e) {
      var r = el.getBoundingClientRect();
      self.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      return { r: r, nx: self.ndc.x, ny: self.ndc.y };
    }
    this._h.move = function (e) {
      if (!o.interactive) return;
      var q = ndc(e);
      self.hasPointer = true;
      if (self.drag.on) {
        self.drag.y += (e.clientX - self.drag.lx) * 0.008;
        self.drag.x += (e.clientY - self.drag.ly) * 0.008;
        self.drag.x = Math.max(-1.2, Math.min(1.2, self.drag.x));
        self.drag.lx = e.clientX; self.drag.ly = e.clientY;
      } else if (!o.freeOrbit) {
        self.tgt.y = q.nx * 0.45; self.tgt.x = -q.ny * 0.22;
      }
      self._updateHit();
    };
    this._h.down = function (e) {
      if (!o.interactive) return;
      self.drag.on = true; self.drag.lx = e.clientX; self.drag.ly = e.clientY;
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
      el.style.cursor = 'grabbing';
      if (o.enableHoverRipple) self.rippleT = 0;
    };
    this._h.up = function (e) {
      self.drag.on = false; el.style.cursor = 'grab';
      try { el.releasePointerCapture(e.pointerId); } catch (_) {}
    };
    this._h.leave = function () {
      self.hasPointer = false; self.tgt.x = 0; self.tgt.y = 0;
      self.mat.uniforms.uHit.value.set(1e5, 1e5);
    };
    this._h.wheel = function (e) {
      if (!o.freeOrbit) return;
      e.preventDefault();
      self.zoomTgt = Math.max(0.5, Math.min(2.2, self.zoomTgt * (e.deltaY > 0 ? 0.92 : 1.08)));
    };
    this._h.dbl = function () { self.resetView(); };
    if (o.interactive) {
      el.style.cursor = 'grab';
      el.addEventListener('pointermove', this._h.move);
      el.addEventListener('pointerdown', this._h.down);
      el.addEventListener('pointerup', this._h.up);
      el.addEventListener('pointercancel', this._h.up);
      el.addEventListener('pointerleave', this._h.leave);
      el.addEventListener('wheel', this._h.wheel, { passive: false });
      el.addEventListener('dblclick', this._h.dbl);
    }
  };

  P._updateHit = function () {
    // intersect pointer ray with the group's local z = 0 plane
    this.group.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    var inv = new THREE.Matrix4().copy(this.group.matrixWorld).invert();
    var ray = this.raycaster.ray.clone().applyMatrix4(inv);
    if (Math.abs(ray.direction.z) < 1e-5) return;
    var t = -ray.origin.z / ray.direction.z;
    var x = ray.origin.x + ray.direction.x * t, y = ray.origin.y + ray.direction.y * t;
    this.pointerHit.set(x, y);
    if (this.opts.enableHoverRipple) this.mat.uniforms.uHit.value.copy(this.pointerHit);
  };

  P._observe = function () {
    var self = this;
    if (window.ResizeObserver) {
      this._ro = new ResizeObserver(function () { self._resize(); });
      this._ro.observe(this.container);
    } else {
      this._onWin = function () { self._resize(); };
      window.addEventListener('resize', this._onWin);
    }
    if (window.IntersectionObserver) {
      this._io = new IntersectionObserver(function (en) {
        var nowVis = en[0].isIntersecting;
        self.visible = nowVis;
        if (nowVis && self.opts.assembleOnView && !self._assembledOnce) {
          self._assembledOnce = true;
          self.replayAssemble();
        }
      }, { threshold: 0.01 });
      this._io.observe(this.container);
    }
    // Check immediately in case already in viewport (e.g. hard refresh / scroll restoration)
    var rect = this.container.getBoundingClientRect();
    var inViewNow = rect.bottom > 0 && rect.top < (window.innerHeight || 900);
    this.visible = true;
    if (inViewNow && this.opts.assembleOnView && !this._assembledOnce) {
      this._assembledOnce = true;
      this.replayAssemble();
    }
  };

  P._resize = function () {
    var w = this.container.clientWidth || 1, h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    var fov = this.camera.fov * Math.PI / 180;
    var pad = this.opts.pad || 1.22;
    var fitH = (this.height * pad) / 2 / Math.tan(fov / 2);
    var fitW = (this.width * pad) / 2 / (Math.tan(fov / 2) * this.camera.aspect);
    this.baseDist = this.opts.cover ? Math.min(fitH, fitW) : Math.max(fitH, fitW);
    this.camera.position.set(0, 0, this.baseDist);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
  };

  P._tick = function () {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this._tick);
    if (this.paused || !this.visible || document.hidden) { this.clock.getDelta(); return; }
    var dt = Math.min(this.clock.getDelta(), 0.05), u = this.mat.uniforms;
    u.uTime.value += dt;

    if (this.opts.assembleOnView && !this._assembledOnce && !this.reduced && this._io) {
      // If still waiting for scroll, show gently assembled instead of invisible black
      u.uAssemble.value = 1.4;
    } else if (this.assembling) {
      var k = (performance.now() - this.assembleStart) / (this.opts.assembleMs || 2600);
      u.uAssemble.value = Math.min(1.4, k * 1.4);
      if (k >= 1) { this.assembling = false; u.uAssemble.value = 1.4; }
    }
    // click ripple
    if (this.rippleT >= 0) {
      this.rippleT += dt;
      u.uRippleR.value = this.rippleT * 38;
      u.uRippleA.value = Math.max(0, 1 - this.rippleT / 1.6);
      if (this.rippleT > 1.6) { this.rippleT = -1; u.uRippleA.value = 0; }
    } else if (this.opts.enableHoverRipple && this.hasPointer && !this.reduced) {
      u.uRippleA.value += (0.45 - u.uRippleA.value) * 0.1; u.uRippleR.value = 0;
    } else {
      u.uRippleA.value += (0 - u.uRippleA.value) * 0.1;
    }

    // rotation
    var o = this.opts, tx, ty;
    if (o.freeOrbit) { tx = this.drag.x; ty = this.drag.y + (o.autoRotate ? u.uTime.value * 0.3 : 0); }
    else {
      if (!this.drag.on) { this.drag.x *= 0.92; this.drag.y *= 0.92; }
      tx = this.tgt.x + this.drag.x; ty = this.tgt.y + this.drag.y + (o.autoRotate ? Math.sin(u.uTime.value * 0.4) * 0.3 : 0);
    }
    var f = 1 - Math.pow(0.001, dt);
    this.rot.x += (tx - this.rot.x) * f * 0.6; this.rot.y += (ty - this.rot.y) * f * 0.6;
    this.group.rotation.set(this.rot.x, this.rot.y, 0);
    this.zoom += (this.zoomTgt - this.zoom) * f * 0.6;
    this.camera.position.z = this.baseDist / this.zoom;
    if (this.hasPointer && !this.drag.on) this._updateHit();

    // palette easing
    var t = this.pal, lerpK = 1 - Math.pow(0.0005, dt);
    u.uLo.value.lerp(t.lo, lerpK); u.uHi.value.lerp(t.hi, lerpK);
    u.uMix.value += (t.mix - u.uMix.value) * lerpK;

    this.renderer.render(this.scene, this.camera);
  };

  P.setPaused = function (p) { this.paused = !!p; if (!p) this.clock.getDelta(); };
  P.replayAssemble = function () {
    this.assembleStart = performance.now();
    this.mat.uniforms.uAssemble.value = this.reduced ? 1.4 : 0;
    this.assembling = !this.reduced;
  };
  P.applyPalette = function (mode) {
    var p = PALETTES[mode] || PALETTES.crimson;
    this.pal = { lo: hex3(p.lo), hi: hex3(p.hi), mix: p.mix };
  };
  P.resetView = function () {
    this.drag.x = 0; this.drag.y = 0; this.tgt.x = 0; this.tgt.y = 0; this.zoomTgt = 1;
  };
  P.dispose = function () {
    this.disposed = true; cancelAnimationFrame(this.raf);
    if (this._ro) this._ro.disconnect(); if (this._io) this._io.disconnect();
    if (this._onWin) window.removeEventListener('resize', this._onWin);
    this.mesh.geometry.dispose(); this.mat.dispose(); this.mat.uniforms.uTex.value.dispose();
    this.renderer.dispose();
    try { this.renderer.forceContextLoss(); } catch (_) {}
    if (this.renderer.domElement.parentNode) this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
  };

  window.AsciiPortraitScene = AsciiPortraitScene;
})();
