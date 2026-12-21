/* Site Viewer - user interface logic
 *
 * Every view is an iframe served by the same local server (same origin), so
 * the viewer can read the scroll position, title and URL of each one and keep
 * them in sync.
 */
(function () {
  "use strict";

  var PREFIX = "/__vp__";
  var GAP = 18;          // gap between views (must match the CSS)
  var PAD = 18;          // container padding

  var DEVICES = [
    { id: "iphone-se",   label: "iPhone SE",         w: 375,  h: 667,  group: "Phones" },
    { id: "galaxy-s23",  label: "Galaxy S23",        w: 360,  h: 780,  group: "Phones" },
    { id: "iphone-13m",  label: "iPhone 13 mini",    w: 375,  h: 812,  group: "Phones" },
    { id: "iphone-15",   label: "iPhone 15 / 14 Pro", w: 393, h: 852,  group: "Phones" },
    { id: "pixel-8",     label: "Pixel 8",           w: 412,  h: 915,  group: "Phones" },
    { id: "iphone-max",  label: "iPhone 15 Pro Max", w: 430,  h: 932,  group: "Phones" },
    { id: "ipad-mini",   label: "iPad mini",         w: 768,  h: 1024, group: "Tablet" },
    { id: "ipad-air",    label: "iPad Air",          w: 820,  h: 1180, group: "Tablet" },
    { id: "ipad-pro",    label: "iPad Pro 11\"",     w: 834,  h: 1194, group: "Tablet" },
    { id: "laptop-sm",   label: "Laptop 1024",       w: 1024, h: 768,  group: "Computer" },
    { id: "laptop",      label: "Laptop 1280",       w: 1280, h: 800,  group: "Computer" },
    { id: "desktop",     label: "Desktop 1440",      w: 1440, h: 900,  group: "Computer" },
    { id: "fullhd",      label: "Full HD 1920",      w: 1920, h: 1080, group: "Computer" }
  ];

  var PRESETS = {
    "mobile-desktop": ["iphone-15", "desktop"],
    "mobile-tablet-desktop": ["iphone-15", "ipad-mini", "desktop"],
    "mobile-only": ["iphone-se", "iphone-15", "iphone-max"],
    "desktop-only": ["laptop", "desktop", "fullhd"],
    "breakpoints": ["galaxy-s23", "ipad-mini", "laptop-sm", "desktop"]
  };

  var info = { target: "/index.html", root: "", pages: [] };
  var state = {
    url: "/index.html",
    zoom: "fit",
    syncScroll: true,
    syncNav: true,
    live: true,
    touch: true,
    panes: []
  };

  var panes = [];        // runtime objects: { cfg, el, iframe, scaler, bezel, ... }
  var scale = 1;
  var minPaneWidth = 230;   // minimum width so the pane header is not squashed
  var seq = 0;
  var driver = null;      // the view the user is actually interacting with
  var driverUntil = 0;    // until when it stays in control
  var soloUntil = 0;      // Alt held: sync temporarily disabled
  var dragging = false;

  var $ = function (sel) { return document.querySelector(sel); };
  var canvas, toastBox;

  // ------------------------------------------------------------------ utils
  function clamp(min, value, max) { return Math.max(min, Math.min(max, value)); }

  function deviceById(id) {
    for (var i = 0; i < DEVICES.length; i++) if (DEVICES[i].id === id) return DEVICES[i];
    return null;
  }

  function profileFor(width) {
    if (!state.touch) return "desktop";
    if (width < 600) return "mobile";
    if (width <= 1024) return "tablet";
    return "desktop";
  }

  function kindFor(width) {
    if (width < 600) return "mobile";
    if (width <= 1024) return "tablet";
    return "desktop";
  }

  function toast(message, kind) {
    var el = document.createElement("div");
    el.textContent = message;
    if (kind) el.className = kind;
    toastBox.appendChild(el);
    setTimeout(function () { el.remove(); }, 2400);
  }

  function storageKey() { return "siteviewer:" + info.root; }

  function save() {
    state.panes = panes.map(function (p) {
      return { device: p.cfg.device, w: p.cfg.w, h: p.cfg.h };
    });
    try { localStorage.setItem(storageKey(), JSON.stringify(state)); } catch (e) {}
  }

  function restore() {
    try {
      var raw = localStorage.getItem(storageKey());
      if (!raw) return;
      var saved = JSON.parse(raw);
      ["zoom", "syncScroll", "syncNav", "live", "touch"].forEach(function (k) {
        if (saved[k] !== undefined) state[k] = saved[k];
      });
      if (Array.isArray(saved.panes) && saved.panes.length) state.panes = saved.panes;
    } catch (e) {}
  }

  // ------------------------------------------------------------ view creation
  function buildDeviceSelect() {
    var select = document.createElement("select");
    select.className = "dev";
    var groups = {};
    DEVICES.forEach(function (d) {
      if (!groups[d.group]) {
        groups[d.group] = document.createElement("optgroup");
        groups[d.group].label = d.group;
        select.appendChild(groups[d.group]);
      }
      var option = document.createElement("option");
      option.value = d.id;
      option.textContent = d.label + "  " + d.w + "×" + d.h;
      groups[d.group].appendChild(option);
    });
    var custom = document.createElement("option");
    custom.value = "custom";
    custom.textContent = "Custom";
    select.appendChild(custom);
    return select;
  }

  function createPane(cfg) {
    var pane = { cfg: cfg, id: ++seq, pendingScroll: 0, expected: null };

    var el = document.createElement("section");
    el.className = "pane";

    // ---- header
    var head = document.createElement("div");
    head.className = "phead";

    var devSelect = buildDeviceSelect();
    devSelect.value = cfg.device;
    devSelect.addEventListener("change", function () {
      var device = deviceById(devSelect.value);
      if (device) { cfg.device = device.id; cfg.w = device.w; cfg.h = device.h; }
      else { cfg.device = "custom"; }
      syncInputs(pane);
      refreshProfile(pane);
      layout();
      save();
    });

    var inputW = document.createElement("input");
    inputW.type = "number";
    inputW.className = "num";
    var inputH = inputW.cloneNode(false);
    var separator = document.createElement("span");
    separator.className = "sep";
    separator.textContent = "×";

    function onSize() {
      cfg.w = clamp(200, parseInt(inputW.value, 10) || cfg.w, 3840);
      cfg.h = clamp(240, parseInt(inputH.value, 10) || cfg.h, 3000);
      cfg.device = matchDevice(cfg);
      devSelect.value = cfg.device;
      refreshProfile(pane);
      layout();
      save();
    }
    inputW.addEventListener("change", onSize);
    inputH.addEventListener("change", onSize);

    var spacer = document.createElement("span");
    spacer.className = "sp";

    var btnRotate = button("↻", "Rotate", function () {
      var w = cfg.w; cfg.w = cfg.h; cfg.h = w;
      cfg.device = matchDevice(cfg);
      devSelect.value = cfg.device;
      syncInputs(pane);
      refreshProfile(pane);
      layout();
      save();
    });
    var btnReload = button("⟳", "Reload this view", function () { reloadPane(pane); });
    var btnClose = button("✕", "Close this view", function () { removePane(pane); });
    btnClose.className += " del";

    head.append(devSelect, inputW, separator, inputH, spacer, btnRotate, btnReload, btnClose);

    // ---- bezel + iframe
    var bezel = document.createElement("div");
    bezel.className = "bezel";

    var scaler = document.createElement("div");
    scaler.className = "scaler";

    var iframe = document.createElement("iframe");
    iframe.name = "vp:" + profileFor(cfg.w);
    iframe.setAttribute("allow", "autoplay; fullscreen; clipboard-write");
    iframe.addEventListener("load", function () { onFrameLoad(pane); });

    var grip = document.createElement("div");
    grip.className = "grip";
    grip.title = "Drag to change the width";
    attachGrip(pane, grip);

    scaler.appendChild(iframe);
    bezel.append(scaler, grip);

    // ---- footer
    var foot = document.createElement("div");
    foot.className = "pfoot";
    var title = document.createElement("span");
    title.className = "title";
    foot.appendChild(title);

    el.append(head, bezel, foot);

    Object.assign(pane, {
      el: el, iframe: iframe, scaler: scaler, bezel: bezel,
      devSelect: devSelect, inputW: inputW, inputH: inputH,
      title: title, foot: foot, profile: profileFor(cfg.w)
    });

    canvas.appendChild(el);
    panes.push(pane);
    syncInputs(pane);
    iframe.src = state.url;
    return pane;
  }

  function button(glyph, title, handler) {
    var b = document.createElement("button");
    b.innerHTML = glyph;
    b.title = title;
    b.addEventListener("click", handler);
    return b;
  }

  function matchDevice(cfg) {
    for (var i = 0; i < DEVICES.length; i++) {
      if (DEVICES[i].w === cfg.w && DEVICES[i].h === cfg.h) return DEVICES[i].id;
    }
    return "custom";
  }

  function syncInputs(pane) {
    pane.inputW.value = pane.cfg.w;
    pane.inputH.value = pane.cfg.h;
    pane.devSelect.value = pane.cfg.device;
  }

  function removePane(pane) {
    if (driver === pane) driver = null;
    var index = panes.indexOf(pane);
    if (index >= 0) panes.splice(index, 1);
    pane.el.remove();
    layout();
    save();
  }

  /* The profile (mobile/tablet/desktop) is passed through window.name: when it
     changes the pane must be reloaded so the shim reads it again. */
  function refreshProfile(pane) {
    var next = profileFor(pane.cfg.w);
    if (next === pane.profile) return;
    pane.profile = next;
    pane.iframe.name = "vp:" + next;
    try { pane.iframe.contentWindow.name = "vp:" + next; } catch (e) {}
    reloadPane(pane);
  }

  // ------------------------------------------------------------------ layout
  function bezelPad(width) { return kindFor(width) === "desktop" ? 8 : 10; }

  /* Total width taken by the views at a given zoom level,
     taking the minimum width of each pane into account. */
  function rowWidth(candidate) {
    var total = PAD * 2 + GAP * (panes.length - 1);
    panes.forEach(function (p) {
      var pad = bezelPad(p.cfg.w);
      total += Math.max(minPaneWidth, Math.round(p.cfg.w * candidate) + pad * 2 + 2) + 8;
    });
    return total;
  }

  function computeScale() {
    if (state.zoom !== "fit") return parseFloat(state.zoom);
    if (!panes.length) return 1;

    // 88 = header (36) + footer (18) + spacing (12) + bezel (22)
    var availH = canvas.clientHeight - PAD * 2 - 88;
    var tallest = 1;
    panes.forEach(function (p) { tallest = Math.max(tallest, p.cfg.h); });

    var high = clamp(0.12, Math.min(1, availH / tallest), 1);
    if (rowWidth(high) <= canvas.clientWidth) return high;

    // the minimum pane width makes this non-linear:
    // binary-search the largest zoom level that fits
    var low = 0.12;
    for (var i = 0; i < 24; i++) {
      var mid = (low + high) / 2;
      if (rowWidth(mid) <= canvas.clientWidth) low = mid; else high = mid;
    }
    return clamp(0.12, low, 1);
  }

  function applyPane(pane) {
    var cfg = pane.cfg;
    var kind = kindFor(cfg.w);
    var pad = bezelPad(cfg.w);
    var w = Math.round(cfg.w * scale);
    var h = Math.round(cfg.h * scale);

    pane.bezel.className = "bezel " + kind;
    pane.scaler.style.width = w + "px";
    pane.scaler.style.height = h + "px";
    pane.iframe.style.width = cfg.w + "px";
    pane.iframe.style.height = cfg.h + "px";
    pane.iframe.style.transform = "scale(" + scale + ")";
    pane.el.style.width = Math.max(minPaneWidth, w + pad * 2 + 2) + "px";
  }

  function layout() {
    canvas.classList.toggle("empty", panes.length === 0);

    // With many views the minimum width has to shrink, otherwise no zoom
    // level could fit them all on screen.
    if (panes.length) {
      var perPane = (canvas.clientWidth - PAD * 2 - GAP * (panes.length - 1)) / panes.length - 8;
      minPaneWidth = clamp(110, Math.floor(perPane), 230);
    }

    scale = Math.round(computeScale() * 1000) / 1000;
    panes.forEach(applyPane);
    $("#zoom").title = "Zoom: " + Math.round(scale * 100) + "%";
  }

  // -------------------------------------------------- resize handle
  function attachGrip(pane, grip) {
    grip.addEventListener("pointerdown", function (event) {
      event.preventDefault();
      grip.setPointerCapture(event.pointerId);
      grip.classList.add("on");
      dragging = true;

      var startX = event.clientX;
      var startW = pane.cfg.w;
      var frozen = scale;                 // the zoom level is frozen while dragging

      function move(ev) {
        pane.cfg.w = clamp(200, startW + Math.round((ev.clientX - startX) / frozen), 3840);
        pane.cfg.device = matchDevice(pane.cfg);
        syncInputs(pane);
        applyPane(pane);
      }

      function up() {
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", up);
        grip.classList.remove("on");
        dragging = false;
        refreshProfile(pane);
        layout();
        save();
      }

      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", up);
    });
  }

  // ------------------------------------------------------------- navigation
  function normalize(url) {
    url = (url || "/").trim();
    if (!url.indexOf("http://") || !url.indexOf("https://")) {
      try { url = new URL(url).pathname; } catch (e) {}
    }
    if (url.charAt(0) !== "/") url = "/" + url;
    return url;
  }

  function navigate(url, origin) {
    state.url = normalize(url);
    $("#url").value = state.url;
    $("#pages").value = state.url;
    panes.forEach(function (p) {
      if (p === origin) return;
      try { p.iframe.contentWindow.location.replace(state.url); }
      catch (e) { p.iframe.src = state.url; }
    });
    save();
  }

  function reloadPane(pane, keepScroll) {
    var frame = pane.iframe;
    if (keepScroll) {
      var pos = readScroll(pane);
      pane.pendingScroll = pos ? pos.top : 0;
    }
    pane.el.classList.add("busy");
    try { frame.contentWindow.location.reload(); }
    catch (e) { frame.src = state.url; }
  }

  function reloadAll(keepScroll) {
    panes.forEach(function (p) { reloadPane(p, keepScroll); });
  }

  function onFrameLoad(pane) {
    setTimeout(function () { pane.el.classList.remove("busy"); }, 350);
    var win;
    try { win = pane.iframe.contentWindow; } catch (e) { return; }
    if (!win) return;

    // A freshly created iframe goes through about:blank: ignore that load.
    try {
      if (win.location.protocol !== "http:" && win.location.protocol !== "https:") return;
    } catch (e) { return; }

    try {
      win.addEventListener("scroll", function () { onFrameScroll(pane); }, { passive: true });
      watchInput(pane, win);
      pane.expected = null;
      if (driver === pane) driver = null;
      if (pane.pendingScroll) {
        win.scrollTo(0, pane.pendingScroll);
        pane.pendingScroll = 0;
      }
      describe(pane, win);

      var here = win.location.pathname + win.location.search;
      if (here !== state.url) {
        if (state.syncNav) navigate(here, pane);
        else { $("#url").value = here; }
      }
    } catch (e) { /* page not readable: ignore */ }
  }

  function describe(pane, win) {
    var label = "";
    try { label = win.document.title || ""; } catch (e) {}
    pane.title.textContent = label;
    pane.foot.querySelectorAll(".badge").forEach(function (b) { b.remove(); });

    var missing = false;
    try { missing = win.__vp ? !win.__vp.hasViewportMeta() : false; } catch (e) {}
    if (missing && kindFor(pane.cfg.w) !== "desktop") {
      var badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = "missing meta viewport";
      badge.title = "Without <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
                  + " a real phone would show the page zoomed out.";
      pane.foot.appendChild(badge);
    }
  }

  // --------------------------------------------------------- shared scrolling
  function readScroll(pane) {
    try {
      var win = pane.iframe.contentWindow;
      if (!win) return null;
      if (win.__vp) return win.__vp.scrollInfo();
      var doc = win.document.documentElement;
      return { top: win.pageYOffset || 0, max: Math.max(0, doc.scrollHeight - win.innerHeight) };
    } catch (e) { return null; }
  }

  /* Who is in control. Without this, the scroll the viewer applies to the
     other views would bounce back as if the user had moved them, and the
     pages would jitter up and down. */
  function claim(pane, altKey) {
    var now = Date.now();
    driver = pane;
    driverUntil = now + 800;
    if (altKey) soloUntil = now + 800;
    panes.forEach(function (p) { p.expected = null; });
  }

  function watchInput(pane, win) {
    ["wheel", "touchstart", "pointerdown", "keydown"].forEach(function (type) {
      win.addEventListener(type, function (event) {
        claim(pane, event.altKey);
      }, { passive: true, capture: true });
    });
  }

  /* "instant" overrides the site's scroll-behavior: smooth, which would
     otherwise animate every alignment and flood the views with events. */
  function setScroll(pane, top) {
    var win = pane.iframe.contentWindow;
    pane.expected = Math.round(top);
    try { win.scrollTo({ top: pane.expected, left: 0, behavior: "instant" }); }
    catch (e) { try { win.scrollTo(0, pane.expected); } catch (e2) {} }
  }

  function onFrameScroll(source) {
    if (!state.syncScroll) return;
    var now = Date.now();
    if (now < soloUntil) return;                 // Alt: scroll this view only

    var from = readScroll(source);
    if (!from) return;

    // a scroll we caused ourselves must not take control in turn
    if (source.expected !== null && Math.abs(from.top - source.expected) <= 1) {
      source.expected = null;
      return;
    }
    if (driver && driver !== source && now < driverUntil) return;
    if (!driver || now >= driverUntil) { driver = source; driverUntil = now + 800; }

    var ratio = from.max > 0 ? from.top / from.max : 0;
    panes.forEach(function (p) {
      if (p === source) return;
      var to = readScroll(p);
      if (to) setScroll(p, to.max > 0 ? ratio * to.max : 0);
    });
  }

  // ------------------------------------------------------------- live reload
  function hotSwapCss() {
    panes.forEach(function (p) {
      try {
        var doc = p.iframe.contentDocument;
        if (!doc) return;
        doc.querySelectorAll('link[rel~="stylesheet" i]').forEach(function (link) {
          var url = new URL(link.href);
          url.searchParams.set("__vp", Date.now());
          link.href = url.toString();
        });
        p.el.classList.add("busy");
        setTimeout(function () { p.el.classList.remove("busy"); }, 350);
        // reloaded stylesheets must be adapted to the pane's profile again
        setTimeout(function () {
          try { p.iframe.contentWindow.__vp.patchStyles(); } catch (e) {}
        }, 250);
      } catch (e) {}
    });
  }

  function connectEvents() {
    var source = new EventSource(PREFIX + "/events");
    source.addEventListener("change", function (event) {
      if (!state.live) return;
      var data = {};
      try { data = JSON.parse(event.data); } catch (e) { return; }
      if (data.cssOnly) {
        hotSwapCss();
        toast("CSS updated", "ok");
      } else {
        reloadAll(true);
        var files = data.files || [];
        toast("Reloaded · " + files.slice(0, 2).join(", ") +
              (files.length > 2 ? " +" + (files.length - 2) : ""), "ok");
      }
    });
    source.onerror = function () { /* EventSource reconnects automatically */ };
  }

  // ------------------------------------------------------------------- startup
  function fillPages() {
    var select = $("#pages");
    select.innerHTML = "";
    (info.pages.length ? info.pages : [state.url]).forEach(function (page) {
      var option = document.createElement("option");
      option.value = page;
      option.textContent = page;
      select.appendChild(option);
    });
    select.value = state.url;
  }

  function applyPreset(name) {
    var ids = PRESETS[name];
    if (!ids) return;
    panes.slice().forEach(function (p) { p.el.remove(); });
    panes.length = 0;
    ids.forEach(function (id) {
      var d = deviceById(id);
      createPane({ device: d.id, w: d.w, h: d.h });
    });
    layout();
    save();
  }

  function bindUi() {
    $("#url").addEventListener("keydown", function (event) {
      if (event.key === "Enter") navigate(this.value);
    });
    $("#pages").addEventListener("change", function () { navigate(this.value); });
    $("#reload").addEventListener("click", function () { reloadAll(true); });
    $("#add").addEventListener("click", function () {
      var d = deviceById("iphone-15");
      createPane({ device: d.id, w: d.w, h: d.h });
      layout();
      save();
    });
    $("#layout").addEventListener("change", function () {
      applyPreset(this.value);
      this.value = "";
    });
    $("#zoom").addEventListener("change", function () {
      state.zoom = this.value;
      layout();
      save();
    });

    var toggles = {
      "#opt-scroll": "syncScroll", "#opt-nav": "syncNav",
      "#opt-live": "live", "#opt-touch": "touch"
    };
    Object.keys(toggles).forEach(function (sel) {
      var key = toggles[sel];
      var box = $(sel);
      box.checked = state[key];
      box.addEventListener("change", function () {
        state[key] = box.checked;
        if (key === "touch") panes.forEach(refreshProfile);
        save();
      });
    });

    $("#zoom").value = state.zoom;

    window.addEventListener("resize", function () { if (!dragging) layout(); });

    // The window may appear or change size after startup: observe the
    // container directly.
    if (window.ResizeObserver) {
      new ResizeObserver(function () { if (!dragging) layout(); }).observe(canvas);
    }

    document.addEventListener("keydown", function (event) {
      var tag = (event.target.tagName || "").toLowerCase();
      if (tag === "input" || tag === "select" || tag === "textarea") return;
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      var key = event.key.toLowerCase();
      if (key === "r") { reloadAll(true); }
      else if (key === "a") { $("#add").click(); }
      else if (key === "f") { $("#zoom").value = state.zoom = "fit"; layout(); save(); }
    });
  }

  function start() {
    canvas = $("#canvas");
    toastBox = $("#toast");

    fetch(PREFIX + "/api/info")
      .then(function (r) { return r.json(); })
      .then(function (data) {
        info = data;
        state.url = info.target;
        restore();
        if (!state.panes.length) {
          state.panes = [
            { device: "iphone-15", w: 393, h: 852 },
            { device: "desktop", w: 1440, h: 900 }
          ];
        }
        document.title = info.target.replace(/^\//, "") + " · Site Viewer";
        fillPages();
        $("#url").value = state.url;
        bindUi();
        state.panes.forEach(function (cfg) { createPane(Object.assign({}, cfg)); });
        layout();
        connectEvents();
      })
      .catch(function (err) {
        toast("Cannot reach the server: " + err);
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
