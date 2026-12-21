/*
 * shim.js - injected at the top of every site page served by the viewer.
 *
 * Reads the pane profile from window.name (e.g. "vp:mobile"), which survives
 * in-page navigation, and adapts what the site "sees":
 *   - navigator.userAgent / platform / maxTouchPoints
 *   - touch events
 *   - pointer/hover media queries, both in matchMedia and in stylesheets
 *
 * When the page is opened outside the viewer, window.name is empty and the
 * script does nothing at all.
 */
(function () {
  "use strict";

  var match = /^vp:([a-z]+)/.exec(window.name || "");
  if (!match) return;

  var profile = match[1];
  var touch = profile === "mobile" || profile === "tablet";

  var UA = {
    mobile: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 " +
            "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    tablet: "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 " +
            "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
  };

  function define(target, prop, value) {
    try {
      Object.defineProperty(target, prop, {
        get: function () { return value; },
        configurable: true
      });
    } catch (e) { /* property cannot be redefined: skip it */ }
  }

  if (touch) {
    define(navigator, "userAgent", UA[profile]);
    define(navigator, "appVersion", UA[profile].replace("Mozilla/", ""));
    define(navigator, "platform", profile === "mobile" ? "iPhone" : "iPad");
    define(navigator, "vendor", "Apple Computer, Inc.");
    define(navigator, "maxTouchPoints", 5);
    if (navigator.userAgentData) {
      define(navigator, "userAgentData", {
        mobile: profile === "mobile",
        platform: "iOS",
        brands: [],
        getHighEntropyValues: function () { return Promise.resolve({ platform: "iOS" }); }
      });
    }
    try { window.ontouchstart = null; } catch (e) {}
  }

  // --- media query ----------------------------------------------------------
  // Only the pointer/hover terms are rewritten into always-true or always-false
  // conditions, so compound queries such as
  // "(max-width:600px) and (pointer:coarse)" stay correct.
  var ALWAYS = "(min-width: 0px)";
  var NEVER = "(min-width: 999999px)";

  function rewrite(query) {
    return String(query)
      .replace(/\(\s*(?:any-)?pointer\s*:\s*(coarse|fine|none)\s*\)/gi, function (_, value) {
        return (touch ? value === "coarse" : value === "fine") ? ALWAYS : NEVER;
      })
      .replace(/\(\s*(?:any-)?hover\s*:\s*(hover|none)\s*\)/gi, function (_, value) {
        return (touch ? value === "none" : value === "hover") ? ALWAYS : NEVER;
      });
  }

  var native = window.matchMedia ? window.matchMedia.bind(window) : null;
  if (native) {
    window.matchMedia = function (query) {
      try { return native(rewrite(query)); }
      catch (e) { return native(query); }
    };
  }

  // Same treatment for @media rules in stylesheets: without this, the
  // (pointer: coarse) / (hover: hover) rules would still match the desktop.
  function patchRules(rules) {
    for (var i = 0; i < rules.length; i++) {
      var rule = rules[i];
      try {
        if (rule.media && rule.media.mediaText && /pointer|hover/i.test(rule.media.mediaText)) {
          var next = rewrite(rule.media.mediaText);
          if (next !== rule.media.mediaText) rule.media.mediaText = next;
        }
        if (rule.cssRules) patchRules(rule.cssRules);
      } catch (e) { /* rule cannot be modified */ }
    }
  }

  function patchStyles() {
    var sheets = document.styleSheets;
    for (var i = 0; i < sheets.length; i++) {
      var rules;
      try { rules = sheets[i].cssRules; } catch (e) { continue; }  // cross-origin stylesheet
      if (rules) patchRules(rules);
    }
  }

  document.addEventListener("DOMContentLoaded", patchStyles);
  window.addEventListener("load", function () {
    patchStyles();
    setTimeout(patchStyles, 400);   // late-loaded stylesheets
  });

  // --- small API used by the viewer page -----------------------------------
  window.__vp = {
    profile: profile,
    patchStyles: patchStyles,
    hasViewportMeta: function () {
      return !!document.querySelector('meta[name="viewport" i]');
    },
    scrollInfo: function () {
      var doc = document.documentElement;
      var top = window.pageYOffset || doc.scrollTop || 0;
      var max = Math.max(0, (doc.scrollHeight || 0) - window.innerHeight);
      return { top: top, max: max };
    },
    scrollTo: function (top) {
      window.scrollTo(0, top);
    }
  };
})();
