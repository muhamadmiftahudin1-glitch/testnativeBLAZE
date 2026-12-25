/*
 * perf.js v2 - dijalankan aplikasi SEBELUM script game dimuat (document-start).
 *
 * - Hapus efek CSS (shadow/filter/blur/transisi), matikan MSAA, minta GPU performa tinggi.
 * - Resolusi render otomatis: jika FPS di bawah target, resolusi diturunkan bertahap
 *   (dengan pengecekan apakah memang membantu), lalu level terbaik diingat untuk sesi berikutnya.
 * - Jika game memakai three.js: matikan shadow map.
 * - Tombol gear di tengah-atas membuka panel diagnostik + pengaturan (tanpa perlu build ulang APK).
 */
(function () {
  'use strict';
  if (window.__pbPerf) return;
  try { Object.defineProperty(window, '__pbPerf', { value: true }); } catch (e) { window.__pbPerf = true; }

  var isTop = (window.top === window);

  /* ================= Konfigurasi ================= */
  var DEFAULTS = {
    maxDpr: 2.0,            // batas atas resolusi (skala piksel). 10 = pakai resolusi asli layar
    minDpr: 1.0,            // batas bawah untuk resolusi otomatis
    autoRes: true,          // turunkan resolusi otomatis jika FPS < targetFps
    targetFps: 55,
    warmupMs: 10000,        // abaikan 10 detik pertama (loading)
    lowSecs: 3,             // FPS harus rendah selama N detik berturut-turut
    noAntialias: true,
    highPerfGpu: true,
    killCssEffects: true,
    killThreeShadows: true,
    showFps: true,
    stats: false            // hitung draw call (sedikit lebih berat)
  };
  var KEY_CFG = '__pb_cfg', KEY_SCALE = '__pb_scale';
  var CFG = {}, k;
  for (k in DEFAULTS) { CFG[k] = DEFAULTS[k]; }

  function lsGet(key) { try { return window.localStorage.getItem(key); } catch (e) { return null; } }
  function lsSet(key, v) { try { window.localStorage.setItem(key, v); } catch (e) {} }
  function lsDel(key) { try { window.localStorage.removeItem(key); } catch (e) {} }

  try {
    var saved = JSON.parse(lsGet(KEY_CFG) || '{}');
    for (k in saved) {
      if (DEFAULTS.hasOwnProperty(k) && typeof saved[k] === typeof DEFAULTS[k]) { CFG[k] = saved[k]; }
    }
  } catch (e) {}

  /* ================= 1. devicePixelRatio ================= */
  var realDpr = window.devicePixelRatio || 1;
  var scale = Math.min(realDpr, CFG.maxDpr);
  var learned = parseFloat(lsGet(KEY_SCALE)) || 0;
  if (CFG.autoRes && learned > 0) { scale = Math.min(scale, Math.max(learned, CFG.minDpr)); }
  try {
    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      get: function () { return scale; }
    });
  } catch (e) {}

  /* ================= 2. Context WebGL (AA, GPU) + statistik ================= */
  var gl0 = null, glType = '';
  function wrapGetContext(proto) {
    if (!proto || typeof proto.getContext !== 'function' || proto.__pbWrapped) return;
    var orig = proto.getContext;
    proto.getContext = function (type, attrs) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
        var a = {};
        if (attrs) { for (var kk in attrs) { a[kk] = attrs[kk]; } }
        if (CFG.noAntialias) a.antialias = false;
        if (CFG.highPerfGpu) a.powerPreference = 'high-performance';
        var rest = Array.prototype.slice.call(arguments, 2);
        var ctx = orig.apply(this, [type, a].concat(rest));
        if (ctx && !gl0) { gl0 = ctx; glType = type; }
        return ctx;
      }
      return orig.apply(this, arguments);
    };
    try { Object.defineProperty(proto, '__pbWrapped', { value: true }); } catch (e) {}
  }
  wrapGetContext(window.HTMLCanvasElement && HTMLCanvasElement.prototype);
  wrapGetContext(window.OffscreenCanvas && OffscreenCanvas.prototype);

  var drawCalls = 0, dcPerFrame = 0;
  function wrapDraw(proto) {
    if (!proto) return;
    ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements']
      .forEach(function (n) {
        var o = proto[n];
        if (typeof o !== 'function') return;
        proto[n] = function () { drawCalls++; return o.apply(this, arguments); };
      });
  }
  if (CFG.stats) {
    wrapDraw(window.WebGLRenderingContext && WebGLRenderingContext.prototype);
    wrapDraw(window.WebGL2RenderingContext && WebGL2RenderingContext.prototype);
  }

  /* ================= 3. Efek CSS ================= */
  var CSS =
    '*,*::before,*::after{' +
      'box-shadow:none!important;text-shadow:none!important;' +
      'filter:none!important;-webkit-filter:none!important;' +
      'backdrop-filter:none!important;-webkit-backdrop-filter:none!important;' +
      'mix-blend-mode:normal!important;' +
      /* durasi ~0 (bukan 0) agar event transitionend/animationend tetap terpicu */
      'transition-duration:.001s!important;transition-delay:0s!important;' +
      'animation-duration:.001s!important;animation-delay:0s!important;animation-iteration-count:1!important;' +
      'scroll-behavior:auto!important;' +
      '-webkit-tap-highlight-color:transparent;-webkit-touch-callout:none;' +
      '-webkit-user-select:none;user-select:none;' +
    '}' +
    'input,textarea,[contenteditable]{-webkit-user-select:text!important;user-select:text!important}' +
    'html,body{overscroll-behavior:none;touch-action:manipulation}' +
    'canvas{touch-action:none}';

  function injectCss() {
    var host = document.head || document.documentElement;
    if (!host) return false;
    if (document.getElementById('__pb_perf_css')) return true;
    var st = document.createElement('style');
    st.id = '__pb_perf_css';
    st.textContent = CSS;
    host.appendChild(st);
    return true;
  }
  if (CFG.killCssEffects) {
    if (!injectCss()) {
      var mo = new MutationObserver(function () {
        if (document.documentElement && injectCss()) mo.disconnect();
      });
      mo.observe(document, { childList: true });
    }
  }

  /* ================= 4. three.js (jika dipakai game) =================
   * three.js mengumumkan renderer ke window.__THREE_DEVTOOLS__ (mekanisme resmi
   * ekstensi three.js devtools). Dipakai untuk mematikan shadow map dan mengatur pixel ratio. */
  var renderers = [], threeRev = '';
  try {
    var bus = window.__THREE_DEVTOOLS__;
    if (!bus) {
      bus = new EventTarget();
      Object.defineProperty(window, '__THREE_DEVTOOLS__', { value: bus, configurable: true, writable: true });
    }
    bus.addEventListener('register', function (ev) {
      try { threeRev = String(ev.detail.revision); } catch (e) {}
    });
    bus.addEventListener('observe', function (ev) {
      var o = ev && ev.detail;
      if (!o || !o.shadowMap || typeof o.setPixelRatio !== 'function') return;   // hanya WebGLRenderer
      renderers.push(o);
      if (CFG.killThreeShadows) {
        try {
          Object.defineProperty(o.shadowMap, 'enabled', {
            configurable: true,
            get: function () { return false; },
            set: function () {}
          });
        } catch (e) {}
      }
      try {
        var origSet = o.setPixelRatio;
        o.setPixelRatio = function (v) { return origSet.call(o, Math.min(v, scale)); };
        o.setPixelRatio(scale);
      } catch (e) {}
    });
  } catch (e) {}

  /* ================= 5. Pengukuran FPS + resolusi otomatis ================= */
  var fps = 0, frames = 0, lastT = 0, t0 = 0;
  var lowCount = 0, cooldownUntil = 0, autoState = 'aktif', pending = null;

  function bufferW() {
    var m = 0, cs = document.getElementsByTagName('canvas');
    for (var i = 0; i < cs.length; i++) { if (cs[i].width > m) m = cs[i].width; }
    return m;
  }

  function applyScale(s) {
    scale = s;
    for (var i = 0; i < renderers.length; i++) { try { renderers[i].setPixelRatio(s); } catch (e) {} }
    try { window.dispatchEvent(new Event('resize')); } catch (e) {}
  }

  function checkPending() {
    var p = pending; pending = null;
    var bw = bufferW();
    if (bw && p.bw && bw === p.bw) {                 // ukuran buffer tidak berubah
      applyScale(p.prev); autoState = 'dimatikan: engine tidak mengikuti DPR'; return;
    }
    if (fps < p.fpsBefore * 1.08) {                  // resolusi turun tapi FPS tidak naik
      applyScale(p.prev); autoState = 'dimatikan: bottleneck CPU/JS, bukan GPU'; return;
    }
    lsSet(KEY_SCALE, String(scale));                 // ingat level yang berhasil
  }

  function evaluate(now) {
    if (!CFG.autoRes || autoState.charAt(0) !== 'a') return;      // 'aktif'
    if (document.hidden || fps < 5) { lowCount = 0; return; }
    if (now - t0 < CFG.warmupMs || now < cooldownUntil) return;
    if (pending) { checkPending(); return; }
    if (fps < CFG.targetFps) { lowCount++; } else { lowCount = 0; }
    if (lowCount < CFG.lowSecs) return;
    lowCount = 0;
    var ratio = Math.sqrt(fps / CFG.targetFps);                   // FPS ~ 1/piksel ~ 1/skala^2
    var ns = scale * Math.min(0.92, Math.max(0.7, ratio * 0.97));
    ns = Math.max(CFG.minDpr, Math.round(ns * 20) / 20);
    if (ns >= scale - 0.04) { autoState = 'aktif (sudah di batas minimum)'; return; }
    pending = { prev: scale, fpsBefore: fps, bw: bufferW() };
    applyScale(ns);
    cooldownUntil = now + 2500;
  }

  function tick(now) {
    frames++;
    if (!lastT) { lastT = now; t0 = now; }
    if (now - lastT >= 1000) {
      fps = Math.round(frames * 1000 / (now - lastT));
      dcPerFrame = Math.round(drawCalls / Math.max(1, frames));
      frames = 0; drawCalls = 0; lastT = now;
      evaluate(now);
      if (ui.refresh) ui.refresh();
    }
    requestAnimationFrame(tick);
  }

  /* ================= 6. Panel diagnostik / pengaturan ================= */
  var ui = { built: false, refresh: null };

  function engine() {
    var r = [];
    if (renderers.length || window.__THREE__) {
      var rev = threeRev || window.__THREE__;
      r.push('three.js' + (rev ? ' r' + rev : ''));
    }
    if (window.BABYLON) r.push('Babylon.js');
    if (window.pc && window.pc.Application) r.push('PlayCanvas');
    if (window.PIXI) r.push('PixiJS');
    if (window.Phaser) r.push('Phaser');
    if (window.createUnityInstance || window.UnityLoader || window.unityInstance) r.push('Unity WebGL');
    return r.length ? r.join(', ') : 'tidak terdeteksi';
  }

  var gpuStr = '';
  function gpuName() {
    if (gpuStr) return gpuStr;
    try {
      if (gl0) {
        var ext = gl0.getExtension('WEBGL_debug_renderer_info');
        gpuStr = String(ext ? gl0.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl0.getParameter(gl0.RENDERER));
      }
    } catch (e) {}
    return gpuStr;
  }

  function bufferStr() {
    try { if (gl0) return gl0.drawingBufferWidth + 'x' + gl0.drawingBufferHeight; } catch (e) {}
    var w = bufferW();
    return w ? (w + ' px lebar') : '-';
  }

  function el(tag, css, text) {
    var e = document.createElement(tag);
    if (css) e.style.cssText = css;
    if (text != null) e.textContent = text;
    return e;
  }

  function onTap(node, fn) {
    node.addEventListener('pointerup', function (e) { e.stopPropagation(); fn(e); });
    ['pointerdown', 'touchstart', 'touchend', 'mousedown', 'mouseup', 'click'].forEach(function (ev) {
      node.addEventListener(ev, function (e) { e.stopPropagation(); });
    });
  }

  function buildUi() {
    if (ui.built || !document.documentElement || !document.body) return;
    ui.built = true;

    var P = {};
    for (var kk in CFG) { P[kk] = CFG[kk]; }

    var host = document.createElement('div');
    host.id = '__pb_ui';
    host.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;';
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;

    var CHIP = 'display:inline-block;margin:2px 3px 2px 0;padding:7px 10px;border-radius:6px;background:#2a2f38;color:#e8eaed;font:12px sans-serif;';
    var CHIP_ON = 'background:#ff5a1f;color:#fff;';

    /* bar: gear + FPS */
    var bar = el('div', 'position:fixed;top:4px;left:50%;transform:translateX(-50%);display:flex;align-items:center;opacity:.6;');
    var gear = el('div', 'width:30px;height:30px;line-height:30px;text-align:center;font-size:18px;background:rgba(0,0,0,.55);color:#fff;border-radius:15px;margin-right:6px;', '\u2699');
    gear.setAttribute('data-act', 'gear');
    var fpsTxt = el('div', 'background:rgba(0,0,0,.55);color:#0f0;padding:4px 7px;border-radius:4px;font:12px monospace;pointer-events:none;', '');
    bar.appendChild(gear); bar.appendChild(fpsTxt);

    /* panel */
    var panel = el('div', 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:360px;max-width:92vw;max-height:92vh;overflow:auto;' +
      'box-sizing:border-box;background:rgba(14,17,22,.97);color:#e8eaed;border:1px solid #333;border-radius:10px;padding:10px;font:12px/1.4 sans-serif;display:none;');
    panel.setAttribute('data-act', 'panel');
    var head = el('div', 'position:sticky;top:0;z-index:1;background:#0e1116;margin:-10px -10px 6px;padding:10px 10px 4px;');
    var btnRow = el('div', '');
    panel.appendChild(head);
    head.appendChild(el('div', 'font:600 14px sans-serif;margin-bottom:4px;','PB Perf \u2013 diagnostik & pengaturan'));
    var infoBox = el('div', 'white-space:pre;font:11px/1.5 monospace;background:#0b0e12;padding:6px;border-radius:6px;overflow:auto;margin-bottom:6px;', '');
    head.appendChild(btnRow);
    panel.appendChild(infoBox);

    var chips = [], toggles = [];
    function paint() {
      chips.forEach(function (c) { c.node.style.cssText = CHIP + (P[c.key] === c.val ? CHIP_ON : ''); });
      toggles.forEach(function (t) {
        t.node.textContent = (P[t.key] ? '\u2713 ' : '\u2717 ') + t.label;
        t.node.style.cssText = CHIP + (P[t.key] ? CHIP_ON : '');
      });
    }
    function section(text) { panel.appendChild(el('div', 'margin:8px 0 2px;color:#9aa0a6;', text)); }
    function chipRow(key, vals) {
      var row = el('div', '');
      vals.forEach(function (v) {
        var c = el('div', CHIP, v[1]);
        c.setAttribute('data-act', key + ':' + v[0]);
        onTap(c, function () { P[key] = v[0]; paint(); });
        row.appendChild(c); chips.push({ node: c, key: key, val: v[0] });
      });
      panel.appendChild(row);
    }
    function toggleRow(key, label) {
      var c = el('div', CHIP, '');
      c.setAttribute('data-act', 'toggle:' + key);
      onTap(c, function () { P[key] = !P[key]; paint(); });
      panel.appendChild(c); toggles.push({ node: c, key: key, label: label });
    }

    section('Resolusi maksimum (makin kecil = makin kencang, gambar lebih lembut)');
    chipRow('maxDpr', [[1, '1.0'], [1.25, '1.25'], [1.5, '1.5'], [2, '2.0'], [10, 'Asli']]);
    section('Resolusi minimum untuk mode otomatis');
    chipRow('minDpr', [[0.75, '0.75'], [1, '1.0'], [1.25, '1.25']]);
    section('Target FPS mode otomatis');
    chipRow('targetFps', [[40, '40'], [50, '50'], [55, '55'], [60, '60']]);
    section('Opsi');
    toggleRow('autoRes', 'Resolusi otomatis');
    toggleRow('noAntialias', 'Matikan anti-alias (MSAA)');
    toggleRow('killCssEffects', 'Hapus efek CSS (shadow/filter/blur)');
    toggleRow('killThreeShadows', 'Matikan bayangan three.js');
    toggleRow('showFps', 'Tampilkan FPS di layar');
    toggleRow('stats', 'Statistik draw call');

    function btn(label, act, fn, on) {
      var b = el('div', CHIP + (on ? CHIP_ON : ''), label);
      b.setAttribute('data-act', act);
      onTap(b, fn);
      btnRow.appendChild(b);
    }
    btn('Terapkan & muat ulang', 'apply', function () {
      lsSet(KEY_CFG, JSON.stringify(P)); lsDel(KEY_SCALE); location.reload();
    }, true);
    btn('Reset', 'reset', function () { lsDel(KEY_CFG); lsDel(KEY_SCALE); location.reload(); });
    btn('Tutup', 'close', function () { setOpen(false); });
    /* sentuhan/scroll di panel tidak boleh sampai ke handler game */
    ['touchstart', 'touchmove', 'touchend', 'pointerdown', 'pointermove', 'wheel', 'mousedown', 'mouseup'].forEach(function (ev) {
      panel.addEventListener(ev, function (e) { e.stopPropagation(); }, { passive: true });
    });
    paint();

    var open = false;
    function setOpen(v) { open = v; panel.style.display = v ? 'block' : 'none'; if (v) ui.refresh(); }
    onTap(gear, function () { setOpen(!open); });

    ui.refresh = function () {
      fpsTxt.style.display = CFG.showFps ? '' : 'none';
      fpsTxt.textContent = fps + ' FPS \u00b7 ' + scale.toFixed(2) + 'x';
      if (!open) return;
      infoBox.textContent = [
        'FPS             : ' + fps,
        'Skala (DPR)     : ' + scale.toFixed(2) + ' (asli ' + realDpr.toFixed(2) + ', maks ' + (CFG.maxDpr >= 10 ? 'asli' : CFG.maxDpr) + ')',
        'Buffer render   : ' + bufferStr(),
        'WebGL           : ' + (glType || '-'),
        'GPU             : ' + (gpuName() || '-'),
        'Engine          : ' + engine(),
        'Draw call/frame : ' + (CFG.stats ? dcPerFrame : '(aktifkan Statistik)'),
        'Resolusi otomatis: ' + (CFG.autoRes ? autoState : 'mati')
      ].join('\n');
    };

    root.appendChild(bar);
    root.appendChild(panel);
    document.documentElement.appendChild(host);
    ui.refresh();
  }

  if (isTop) {
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', buildUi); }
    else { buildUi(); }
    window.addEventListener('load', buildUi);
    requestAnimationFrame(tick);
  }

  /* untuk debugging/pengujian */
  try {
    Object.defineProperty(window, '__pbPerfInfo', {
      value: function () {
        return { fps: fps, scale: scale, real: realDpr, auto: autoState, renderers: renderers.length, cfg: CFG };
      }
    });
  } catch (e) {}
})();
