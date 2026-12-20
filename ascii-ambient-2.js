/* ascii-ambient.js — generative ASCII art plates (2D canvas, no dependencies).
 * <canvas data-ascii="terrain|torus|sphere|portrait"></canvas>
 */
(function () {
  'use strict';
  var RAMP = ' .:-=+*#%@';
  var DARK = [[88, 8, 14], [168, 35, 44], [212, 163, 115], [255, 240, 220]];
  var LIGHT = [[212, 163, 115], [168, 35, 44], [121, 11, 19], [54, 4, 8]];
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function isLight() {
    var d = document.documentElement.getAttribute('data-theme') || (document.body && document.body.getAttribute('data-theme'));
    return d === 'light';
  }
  function ramp(stops, v) {
    v = Math.max(0, Math.min(1, v)) * (stops.length - 1);
    var i = Math.min(stops.length - 2, Math.floor(v)), f = v - i, a = stops[i], b = stops[i + 1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  }
  function hash(x, y) { var h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return h - Math.floor(h); }

  var LEVELS = 14;

  function Band(canvas) {
    this.c = canvas; this.ctx = canvas.getContext('2d');
    this.type = canvas.getAttribute('data-ascii');
    this.visible = false; this.t = Math.random() * 10; this.intro = reduced ? 1 : 0;
    this.mouse = { x: -1e4, y: -1e4, on: false, px: 0 };
    this.light = isLight();
    var self = this;
    this.ro = new ResizeObserver(function () { self.resize(); }); this.ro.observe(canvas.parentElement || canvas);
    this.io = new IntersectionObserver(function (e) { self.visible = e[0].isIntersecting; }, { threshold: 0.02 });
    this.io.observe(canvas);
    var host = canvas.parentElement || canvas;
    host.addEventListener('pointermove', function (e) {
      var r = canvas.getBoundingClientRect();
      self.mouse.x = e.clientX - r.left; self.mouse.y = e.clientY - r.top; self.mouse.on = true;
    });
    host.addEventListener('pointerleave', function () { self.mouse.on = false; });
    this.resize();
  }
  var P = Band.prototype;

  P.resize = function () {
    var r = this.c.getBoundingClientRect();
    this.w = Math.max(1, Math.round(r.width)); this.h = Math.max(1, Math.round(r.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.c.width = this.w * this.dpr; this.c.height = this.h * this.dpr;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    var small = this.w < 700;
    this.cw = small ? 7 : 9; this.ch = small ? 12 : 15;
    this.cols = Math.ceil(this.w / this.cw); this.rows = Math.ceil(this.h / this.ch);
    this.fs = this.ch - 1;
    this.buildColors();
    if (this.type === 'portrait') this.buildPortrait();
    this.drawn = false;
  };

  P.buildColors = function () {
    var stops = this.light ? LIGHT : DARK;
    this.colors = [];
    for (var i = 0; i < LEVELS; i++) {
      var v = i / (LEVELS - 1), c = ramp(stops, v), a = 0.18 + 0.82 * v;
      this.colors.push('rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + a.toFixed(2) + ')');
    }
  };

  /* ---------- fields: return 0..1 ---------- */
  P.field = function (x, y, t) {
    var cols = this.cols, rows = this.rows;
    if (this.type === 'terrain') {
      var h = Math.sin(x * 0.085 + t * 0.9) * 0.5 + Math.sin(x * 0.037 - t * 0.55 + y * 0.22) * 0.38 + Math.sin(y * 0.5 + t * 0.7 + x * 0.02) * 0.22;
      var r = 1 - Math.abs(Math.sin((h * 2.4 + y * 0.16 + t * 0.25) * Math.PI));
      return Math.pow(r, 3.2) * (0.55 + 0.45 * Math.sin(x * 0.02 + 1));
    }
    return 0;
  };

  P.sphereValue = function (x, y, t) {
    var px = (x - this.cols / 2) * this.cw, py = (y - this.rows / 2) * this.ch;
    var R = this.h * 0.47, d2 = px * px + py * py;
    if (d2 > R * R) {
      // orbit ring
      var ex = px / (R * 1.9), ey = py / (R * 0.32);
      var ring = Math.abs(Math.sqrt(ex * ex + ey * ey) - 1);
      return ring < 0.025 ? 0.55 + 0.3 * Math.sin(x * 0.4 - t * 3) : 0;
    }
    var nx = px / R, ny = py / R, nz = Math.sqrt(1 - nx * nx - ny * ny);
    var ca = Math.cos(t * 0.45), sa = Math.sin(t * 0.45);
    var rx = nx * ca + nz * sa, rz = -nx * sa + nz * ca;
    var lon = Math.atan2(rx, rz), lat = Math.asin(ny);
    var g1 = Math.abs(Math.sin(lon * 6)), g2 = Math.abs(Math.sin(lat * 6));
    var grid = (g1 < 0.09 || g2 < 0.09) ? 1 : 0;
    var land = Math.sin(lon * 3 + lat * 2.4) * Math.sin(lat * 4 - lon * 1.5) > 0.12 ? 1 : 0;
    var light = Math.max(0, nx * -0.5 + ny * -0.45 + nz * 0.75);
    var rim = Math.pow(1 - nz, 2.2);
    return Math.min(1, 0.2 + light * (0.4 + 0.3 * land + 0.3 * grid) + rim * 0.35 + grid * 0.12);
  };

  P.torusFrame = function (t, out) {
    var cols = this.cols, rows = this.rows, A = t * 0.7, B = t * 0.45;
    var cA = Math.cos(A), sA = Math.sin(A), cB = Math.cos(B), sB = Math.sin(B);
    var zb = new Float32Array(cols * rows);
    var K2 = 5, K1 = rows * this.ch * K2 * 0.95 / (3 * 2.6);
    for (var th = 0; th < 6.283; th += 0.05) {
      var ct = Math.cos(th), st = Math.sin(th);
      for (var ph = 0; ph < 6.283; ph += 0.014) {
        var cp = Math.cos(ph), sp = Math.sin(ph), cx = 2 + ct, ooz = 1 / (K2 + cx * sp * sA + st * cA);
        var x = cx * (cB * cp + sA * sB * sp) - st * cA * sB, y = cx * (sB * cp - sA * cB * sp) + st * cA * cB;
        var xp = ((cols / 2) + (K1 * ooz * x) / this.cw) | 0, yp = ((rows / 2) - (K1 * ooz * y) / this.ch) | 0;
        var L = cp * ct * sB - cA * ct * sp - sA * st + cB * (cA * st - ct * sA * sp);
        if (yp >= 0 && yp < rows && xp >= 0 && xp < cols && ooz > zb[xp + yp * cols]) {
          zb[xp + yp * cols] = ooz; out[xp + yp * cols] = Math.max(0.1, Math.min(0.92, L * 0.42 + 0.3));
        }
      }
    }
  };

  /* ---------- portrait plate ---------- */
  P.buildPortrait = function () {
    var D = window.ASCII_PORTRAIT_DATA; if (!D) { this.pf = null; return; }
    var H = this.h, W = this.w, s = H / 100, self = this;
    var all = [], lums = [];
    D.groups.forEach(function (g) { g.items.forEach(function (it) {
      var r = parseInt(it[3].substr(0, 2), 16), gg = parseInt(it[3].substr(2, 2), 16), b = parseInt(it[3].substr(4, 2), 16);
      var l = 0.299 * r + 0.587 * gg + 0.114 * b; all.push([it[0], it[1], g.char, l]); lums.push(l);
    }); });
    lums.sort(function (a, b) { return a - b; });
    var lo = lums[Math.floor(lums.length * 0.03)], hi = lums[Math.floor(lums.length * 0.97)];
    var stops = this.light ? LIGHT : DARK;
    function plate(bright) {
      var c = document.createElement('canvas'); c.width = W * self.dpr; c.height = H * self.dpr;
      var g = c.getContext('2d'); g.setTransform(self.dpr, 0, 0, self.dpr, 0, 0);
      g.font = '700 ' + (s * 1.25).toFixed(1) + 'px "JetBrains Mono",ui-monospace,monospace';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      all.forEach(function (a) {
        var l = Math.max(0, Math.min(1, (a[3] - lo) / (hi - lo)));
        var c2 = ramp(stops, bright ? 0.55 + 0.45 * l : 0.05 + 0.5 * l);
        g.fillStyle = 'rgba(' + (c2[0] | 0) + ',' + (c2[1] | 0) + ',' + (c2[2] | 0) + ',' + (bright ? 0.95 : 0.2 + 0.5 * l).toFixed(2) + ')';
        g.fillText(a[2], W * (W > 900 ? 0.7 : 0.5) + a[0] * s * 1.55, H * 0.5 - a[1] * s);
      });
      return c;
    }
    this.pf = { base: plate(false), bright: plate(true) };
  };

  P.drawPortrait = function () {
    var ctx = this.ctx, W = this.w, H = this.h, m = this.mouse;
    ctx.clearRect(0, 0, W, H);
    if (!this.pf) return;
    var ox = this.px = (this.px || 0) + (((m.on ? (m.x / W - 0.5) : 0) * -26) - (this.px || 0)) * 0.06;
    var intro = this.intro, rev = Math.min(1, intro * 1.25);
    ctx.save(); ctx.globalAlpha = 0.9 * rev;
    ctx.drawImage(this.pf.base, ox, 0, W, H);
    ctx.restore();
    // roaming spotlight: follows cursor, otherwise drifts on its own
    var lx = m.on ? m.x : W * 0.7 + Math.sin(this.t * 0.5) * W * 0.14;
    var ly = m.on ? m.y : H * 0.5 + Math.sin(this.t * 0.8) * H * 0.26;
    this.lx = (this.lx === undefined ? lx : this.lx + (lx - this.lx) * 0.12);
    this.ly = (this.ly === undefined ? ly : this.ly + (ly - this.ly) * 0.12);
    ctx.save(); ctx.beginPath(); ctx.arc(this.lx, this.ly, 190, 0, 6.283); ctx.clip();
    ctx.globalAlpha = rev; ctx.drawImage(this.pf.bright, ox, 0, W, H); ctx.restore();
  };

  /* ---------- main draw ---------- */
  P.draw = function () {
    var l = isLight();
    if (l !== this.light) { this.light = l; this.buildColors(); if (this.type === 'portrait') this.buildPortrait(); }
    if (this.type === 'portrait') { this.drawPortrait(); return; }
    var ctx = this.ctx, cols = this.cols, rows = this.rows, t = this.t, m = this.mouse;
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.font = '600 ' + this.fs + 'px "JetBrains Mono",ui-monospace,Menlo,monospace';
    ctx.textBaseline = 'top';
    var buf = null;
    if (this.type === 'torus') { buf = new Float32Array(cols * rows); this.torusFrame(t, buf); }
    var buckets = []; for (var b = 0; b < LEVELS; b++) buckets.push([]);
    var mc = m.x / this.cw, mr = m.y / this.ch;
    for (var y = 0; y < rows; y++) {
      var ef = Math.min(1, Math.min(y, rows - 1 - y) / (rows * 0.28));
      for (var x = 0; x < cols; x++) {
        var v = this.type === 'terrain' ? this.field(x, y, t) : this.type === 'sphere' ? this.sphereValue(x, y, t) : buf[x + y * cols];
        if (this.type === 'terrain') v *= ef;
        if (this.intro < 1 && hash(x, y) > this.intro) continue;
        if (m.on) { var dx = x - mc, dy = (y - mr) * 1.6, d2 = dx * dx + dy * dy; v += 0.55 * Math.exp(-d2 / 70); }
        if (v < 0.07) continue;
        var lv = Math.min(LEVELS - 1, (v * LEVELS) | 0);
        var gi = Math.min(RAMP.length - 1, Math.max(1, (v * RAMP.length) | 0));
        buckets[lv].push(x, y, gi);
      }
    }
    for (var k = 0; k < LEVELS; k++) {
      var arr = buckets[k]; if (!arr.length) continue;
      ctx.fillStyle = this.colors[k];
      for (var i = 0; i < arr.length; i += 3) ctx.fillText(RAMP[arr[i + 2]], arr[i] * this.cw, arr[i + 1] * this.ch);
    }
  };

  var bands = [], last = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    if (document.hidden || now - last < 33) return;
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    bands.forEach(function (b) {
      if (!b.visible) return;
      if (reduced && b.drawn) return;
      b.t += dt; if (b.intro < 1) b.intro = Math.min(1, b.intro + dt / 1.8);
      b.draw(); b.drawn = true;
    });
  }
  function init() {
    if (!window.ResizeObserver || !window.IntersectionObserver) return;
    document.querySelectorAll('canvas[data-ascii]').forEach(function (c) { bands.push(new Band(c)); });
    requestAnimationFrame(loop);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
