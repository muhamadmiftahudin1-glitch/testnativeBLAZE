/*
 * perf.js - dijalankan oleh aplikasi SEBELUM script game dimuat (document-start).
 * Tujuan: render lebih ringan di HP RAM kecil tanpa mengubah aset/tekstur/model game.
 * Semua pengaturan ada di CFG di bawah; ubah lalu build ulang APK.
 */
(function () {
  'use strict';
  if (window.__pbPerf) return;
  try { Object.defineProperty(window, '__pbPerf', { value: true }); } catch (e) { window.__pbPerf = true; }

  var CFG = {
    // 1) Batas resolusi render. Layar HP padat (DPR 2.5-3.5) merender 2-3x lebih banyak piksel
    //    tanpa selisih yang terlihat. 2.0 = tajam seperti biasa di hampir semua HP RAM 3 GB.
    //    Mau FPS lebih tinggi lagi? turunkan ke 1.5 (sedikit lebih lembut).
    maxDpr: 2.0,

    // 2) Matikan MSAA (anti-aliasing) pada WebGL. Mahal di GPU mobile, nyaris tak terlihat di layar padat.
    noAntialias: true,

    // 3) Minta GPU utama untuk context WebGL.
    highPerfGpu: true,

    // 4) Hapus efek CSS pada UI: box-shadow, text-shadow, filter, backdrop-filter, transisi.
    killCssEffects: true,

    // 5) Jika game memakai three.js: matikan shadow map (bayangan real-time) dan batasi pixel ratio.
    killThreeShadows: true,

    // Debug: tampilkan penghitung FPS kecil di pojok kiri atas.
    showFps: true
  };

  /* ---------- 1. devicePixelRatio ---------- */
  try {
    var realDpr = window.devicePixelRatio || 1;
    if (realDpr > CFG.maxDpr) {
      Object.defineProperty(window, 'devicePixelRatio', {
        configurable: true,
        get: function () { return CFG.maxDpr; }
      });
    }
  } catch (e) {}

  /* ---------- 2 & 3. Atribut context WebGL ---------- */
  function wrapGetContext(proto) {
    if (!proto || typeof proto.getContext !== 'function' || proto.__pbWrapped) return;
    var orig = proto.getContext;
    proto.getContext = function (type, attrs) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
        var a = {};
        if (attrs) { for (var k in attrs) { a[k] = attrs[k]; } }
        if (CFG.noAntialias) a.antialias = false;
        if (CFG.highPerfGpu) a.powerPreference = 'high-performance';
        var rest = Array.prototype.slice.call(arguments, 2);
        return orig.apply(this, [type, a].concat(rest));
      }
      return orig.apply(this, arguments);
    };
    try { Object.defineProperty(proto, '__pbWrapped', { value: true }); } catch (e) {}
  }
  if (CFG.noAntialias || CFG.highPerfGpu) {
    wrapGetContext(window.HTMLCanvasElement && HTMLCanvasElement.prototype);
    wrapGetContext(window.OffscreenCanvas && OffscreenCanvas.prototype);
  }

  /* ---------- 4. Efek CSS ---------- */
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
    'html,body{overscroll-behavior:none;touch-action:manipulation}';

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

  /* ---------- 5. three.js (jika dipakai game) ----------
   * three.js mengumumkan renderer/scene ke window.__THREE_DEVTOOLS__ (mekanisme resmi
   * ekstensi three.js devtools). Kita menumpang di sana untuk mematikan shadow map.
   * Jika game tidak memakai three.js, bagian ini tidak melakukan apa pun. */
  if (CFG.killThreeShadows) {
    try {
      var bus = window.__THREE_DEVTOOLS__;
      if (!bus) {
        bus = new EventTarget();
        Object.defineProperty(window, '__THREE_DEVTOOLS__', { value: bus, configurable: true, writable: true });
      }
      bus.addEventListener('observe', function (ev) {
        var o = ev && ev.detail;
        if (!o) return;
        if (o.shadowMap && typeof o.setPixelRatio === 'function') {         // WebGLRenderer
          try {
            Object.defineProperty(o.shadowMap, 'enabled', {
              configurable: true,
              get: function () { return false; },
              set: function () {}
            });
          } catch (e) {}
          try {
            var origSet = o.setPixelRatio;
            o.setPixelRatio = function (v) { return origSet.call(o, Math.min(v, CFG.maxDpr)); };
            o.setPixelRatio(window.devicePixelRatio || 1);
          } catch (e) {}
        }
      });
    } catch (e) {}
  }

  /* ---------- Debug FPS ---------- */
  if (CFG.showFps) {
    var frames = 0, last = performance.now(), box = null;
    var tick = function (t) {
      frames++;
      if (t - last >= 1000) {
        if (!box && document.documentElement) {
          box = document.createElement('div');
          box.style.cssText = 'position:fixed;left:6px;top:6px;z-index:2147483647;padding:2px 6px;' +
            'background:rgba(0,0,0,.6);color:#0f0;font:12px monospace;pointer-events:none';
          document.documentElement.appendChild(box);
        }
        if (box) box.textContent = frames + ' FPS';
        frames = 0; last = t;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
})();
