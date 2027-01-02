/**
 * TW Framework -- client runtime v2 (~5KB, no dependencies).
 *
 * Loaded on every TW page. Provides:
 *   1. Reactive state (seeded from <script id="__tw_state">)
 *   2. Event delegation for [data-tw-event-*] handlers (.prevent/.stop)
 *   3. Live interpolation spans [data-tw-i]
 *   4. Two-way input binding [data-tw-model]
 *   5. Conditional blocks [data-tw-if] / [data-tw-not]
 *   6. Live list rendering <tw-for data-tw-var data-tw-list data-tw-tpl>
 *   7. SPA client-side router (link interception, prefetch, popstate)
 */
(function () {
  "use strict";

  var stateEl = document.getElementById("__tw_state");
  var state = {};
  try { state = stateEl ? JSON.parse(stateEl.textContent) : {}; } catch (e) { state = {}; }

  // Strict symbol scope (spec): only the page's OWN imports are exposed
  // via __twClient.$page; layout imports carry dependency, not symbols.
  var twClientScope = function () {
    try { var c = globalThis.__twClient; return (c && c.$page) || {}; } catch (e) { return {}; }
  };

  var warnedExprs = {};
  function evalExpr(expr) {
    try {
      return (new Function("state", "tw", "with (tw) { with (state) { return (" + expr + "); } }"))(state, twClientScope());
    } catch (e) {
      // Silent failures were a debugging nightmare: a typo in an
      // expression just blanked every span it touched. Warn once per
      // expression, then stay quiet.
      if (!warnedExprs[expr]) {
        warnedExprs[expr] = 1;
        try { console.warn("[tw] expression failed:", expr, "-", e.message); } catch (we) { /* ignore */ }
      }
      return undefined;
    }
  }

  function runHandler(code) {
    try {
      (new Function("state", "event", "tw", "with (tw) { with (state) { " + code + "; } }"))(state, window.__twEvent || {}, twClientScope());
    } catch (e) {
      console.error("[tw] handler error:", code, e.message);
    }
  }

  function setSpanText(el, expr) {
    var val = evalExpr(expr);
    var txt = val === undefined || val === null ? "" : String(val);
    if (el.textContent !== txt) el.textContent = txt;
  }

  // --- Conditional blocks -----------------------------------------------------

  function refreshIfs(scope) {
    // A conditional inside a live list belongs to that list: its expression uses
    // the loop variable, which is bound only while the list renders. Evaluating
    // it here (variable out of scope) hid the correct branch for every item, so
    // the whole list showed the else branch.
    var ownedByLoop = function (el) { return !!(el.closest && el.closest("tw-for")); };
    var ifs = (scope || document).querySelectorAll("[data-tw-if]");
    for (var i = 0; i < ifs.length; i++) {
      var el = ifs[i];
      if (ownedByLoop(el)) continue;
      var val = evalExpr(el.getAttribute("data-tw-if"));
      // Not client state (a server { } value): keep the branch the server chose.
      if (val === undefined) continue;
      var show = !!val && val !== "false" && val !== "0" && val !== "";
      el.style.display = show ? "" : "none";
    }
    var nots = (scope || document).querySelectorAll("[data-tw-not]");
    for (var j = 0; j < nots.length; j++) {
      var el2 = nots[j];
      if (ownedByLoop(el2)) continue;
      var val2 = evalExpr(el2.getAttribute("data-tw-not"));
      if (val2 === undefined) continue;
      var hide = !!val2 && val2 !== "false" && val2 !== "0" && val2 !== "";
      el2.style.display = hide ? "none" : "";
    }
  }

  // --- Live lists (<tw-for>) ---------------------------------------------------

  function renderTemplateString(tpl, loopVar, itemRef) {
    // Evaluate all data-tw-i spans in the template HTML string, resolve
    // nested conditionals, and substitute the loop variable inside event
    // handlers so `todos.filter(x => x !== t)` works per item.
    var holder = document.createElement("tw-render");
    holder.innerHTML = tpl;
    var spans = holder.querySelectorAll("[data-tw-i]");
    for (var i = 0; i < spans.length; i++) {
      if (evalExpr(spans[i].getAttribute("data-tw-i")) === undefined) continue;
      setSpanText(spans[i], spans[i].getAttribute("data-tw-i"));
    }

    // Nested if/not inside the loop body (evaluated while loopVar is bound)
    var all = holder.querySelectorAll("*");
    for (var a = 0; a < all.length; a++) {
      var el = all[a];
      var ifAttr = el.getAttribute && el.getAttribute("data-tw-if");
      if (ifAttr !== null && ifAttr !== undefined && el.hasAttribute("data-tw-if")) {
        var v1 = evalExpr(ifAttr);
        // `undefined` means the expression could not be evaluated here (a name
        // out of scope). Forcing "none" then hid a branch the build had already
        // resolved correctly, so the whole list showed the wrong branch. Leave
        // the markup alone when there is no answer.
        if (v1 !== undefined) el.style.display = (v1 && v1 !== "false" && v1 !== "0" && v1 !== "") ? "" : "none";
      }
      var notAttr = el.getAttribute("data-tw-not");
      if (notAttr !== null && notAttr !== undefined && el.hasAttribute("data-tw-not")) {
        var v2 = evalExpr(notAttr);
        if (v2 !== undefined) el.style.display = (v2 && v2 !== "false" && v2 !== "0" && v2 !== "") ? "none" : "";
      }
    }

    // Substitute the loop variable inside event handler expressions.
    // itemRef is a state key bound to the ACTUAL array item (identity is
    // preserved, so `todos.filter(x => x !== t)` works by reference).
    if (loopVar && itemRef) {
      var re = new RegExp("\\b" + loopVar + "\\b", "g");
      for (var e2 = 0; e2 < all.length; e2++) {
        var el2 = all[e2];
        if (!el2.attributes) continue;
        for (var ai = 0; ai < el2.attributes.length; ai++) {
          var attr = el2.attributes[ai];
          if (attr.name && attr.name.indexOf("data-tw-event-") === 0 && attr.name.indexOf("-prevent") === -1 && attr.name.indexOf("-stop") === -1) {
            var nv = attr.value.replace(re, itemRef);
            if (nv !== attr.value) el2.setAttribute(attr.name, nv);
          }
        }
      }
    }

    var out = holder.innerHTML;
    return out;
  }

  var twItemSeq = 0;

  function refreshLoops() {
    var loops = document.querySelectorAll("tw-for[data-tw-list]");
    for (var i = 0; i < loops.length; i++) {
      var el = loops[i];
      var arr = evalExpr(el.getAttribute("data-tw-list"));
      // `undefined` means the name is not client state -- a value a server { }
      // block produced, which is never serialised into __tw_state. Treating it
      // as [] wiped the items the server had already rendered.
      if (arr === undefined) continue;
      var v = el.getAttribute("data-tw-var");
      var tpl = el.getAttribute("data-tw-tpl") || "";
      if (!Array.isArray(arr)) arr = [];
      // clean refs from the previous render
      if (el.__twRefs) {
        for (var r = 0; r < el.__twRefs.length; r++) delete state[el.__twRefs[r]];
      }
      el.__twRefs = [];
      var html = "";
      // The loop var is BORROWED state space: save the user's own value
      // (if any) and restore it after -- the old code deleted it, so a
      // loop over a var named like an existing state key destroyed it.
      var __twPrevV = state[v];
      var __twHadV = Object.prototype.hasOwnProperty.call(state, v);
      for (var k = 0; k < arr.length; k++) {
        var ref = "__tw_item_" + (++twItemSeq);
        state[ref] = arr[k];
        el.__twRefs.push(ref);
        state[v] = arr[k];
        html += renderTemplateString(tpl, v, ref);
      }
      if (__twHadV) state[v] = __twPrevV;
      else delete state[v];
      if (el.__twLen !== arr.length + ":" + html.length || el.__twHtml !== html) {
        el.innerHTML = html;
        el.__twLen = arr.length + ":" + html.length;
        el.__twHtml = html;
      }
    }
  }

  // --- Full refresh --------------------------------------------------------

  function refresh() {
    try { applyActiveClass(); } catch (e) { /* non-DOM context */ }
    try { scanPrefetch(); } catch (e) { /* non-DOM context */ }
    var spans = document.querySelectorAll("[data-tw-i]");
    for (var i = 0; i < spans.length; i++) {
      // A span inside a live list belongs to that list: its expression uses the
      // loop variable, which is only bound while the list renders. Evaluating it
      // here (with the variable out of scope) blanked the text the build had
      // already produced correctly.
      if (spans[i].closest && spans[i].closest("tw-for")) continue;
      // Same rule: an expression that is not client state leaves the
      // server-rendered text alone instead of blanking it.
      if (evalExpr(spans[i].getAttribute("data-tw-i")) === undefined) continue;
      setSpanText(spans[i], spans[i].getAttribute("data-tw-i"));
    }
    var inputs = document.querySelectorAll("[data-tw-model]");
    for (var j = 0; j < inputs.length; j++) {
      var key = inputs[j].getAttribute("data-tw-model");
      if (key in state) {
        var v = state[key];
        var isCheck = inputs[j].type === "checkbox" || inputs[j].type === "radio";
        if (isCheck) {
          // Boolean binding for checkboxes/radios (these used to
          // read .value ("on") and never reflect boolean state).
          if (inputs[j].type === "radio") inputs[j].checked = String(v) === inputs[j].value;
          else inputs[j].checked = !!v;
        } else if (String(inputs[j].value) !== String(v)) {
          inputs[j].value = v;
        }
      }
    }
    refreshLoops();
    refreshIfs();
  }

  // --- Event delegation ----------------------------------------------------

  var EVENTS = ["click", "dblclick", "input", "change", "submit", "keydown",
    "keyup", "keypress", "focus", "blur", "mouseenter", "mouseleave", "wheel"];

  EVENTS.forEach(function (ev) {
    // Delegate on the BUBBLE phase so the innermost handler runs first
    // (capture=true inverted the expected order for nested
    // data-tw-event elements). focus/blur do not bubble -- those two
    // keep the capture phase.
    var useCapture = ev === "focus" || ev === "blur";
    document.addEventListener(ev, function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var host = t.closest("[data-tw-event-" + ev + "]");
      if (!host) return;
      var code = host.getAttribute("data-tw-event-" + ev);
      if (!code) return;
      if (host.getAttribute("data-tw-event-" + ev + "-prevent") === "true") e.preventDefault();
      if (host.getAttribute("data-tw-event-" + ev + "-stop") === "true") e.stopPropagation();
      window.__twEvent = { target: t, value: t.value, type: ev };
      try { runHandler(code); } finally {
        // Event context is scoped to THIS handler only (the
        // stale window.__twEvent leaked the previous event's target and
        // value into later handlers that read it).
        try { delete window.__twEvent; } catch (ee) { window.__twEvent = undefined; }
      }
      refresh();
    }, useCapture);
  });

  // Two-way: input with data-tw-model writes to state
  document.addEventListener("input", function (e) {
    var t = e.target;
    if (t && t.getAttribute && t.getAttribute("data-tw-model")) {
      var mk = t.getAttribute("data-tw-model");
      if (t.type === "checkbox" || t.type === "radio") {
        // checkbox -> boolean; radio -> its value when checked (
        // the old code wrote the literal string "on").
        state[mk] = t.type === "checkbox" ? !!t.checked : (t.checked ? t.value : state[mk]);
      } else {
        state[mk] = t.value;
      }
      refresh();
    }
  });

  // --- SPA client-side router ----------------------------------------------

  var prefetched = {};

  function sameOrigin(href) {
    return href.charAt(0) === "/" && href.charAt(1) !== "/";
  }

  function swapPage(html, path) {
    var newDoc = null;
    try {
      newDoc = new DOMParser().parseFromString(html, "text/html");
    } catch (e) { newDoc = null; }

    // Swap roots must stay symmetric: a page compiled with an interactive
    // root ([data-tw-root]) swaps that node only; a fully static page (no
    // interactive root) swaps the whole <body>, so layout chrome that only
    // exists on the incoming page is not lost.
    var liveRoot = document.querySelector("[data-tw-root]");
    var newRoot = newDoc ? (liveRoot ? (newDoc.querySelector("[data-tw-root]") || newDoc.body) : newDoc.body) : null;
    var oldRoot = liveRoot || document.body;
    if (!newRoot) { window.location.href = path; return; }

    // Merge new state into the live state object (keep identity)
    var seedEl = newDoc ? newDoc.getElementById("__tw_state") : null;
    if (seedEl) {
      try {
        var fresh = JSON.parse(seedEl.textContent);
        for (var k in state) delete state[k];
        for (var k2 in fresh) state[k2] = fresh[k2];
      } catch (e) { /* keep state */ }
    }
    // The new page may stream signals (or may not) -- re-evaluate the
    // connection and derived specs against the swapped-in DOM.
    loadDerivedSpecs();
    recomputeDerived();
    connectSignalStream();

    // Sync route stylesheets: SPA navigation must load any stylesheet the
    // incoming page links that the live document does not have yet
    // (route-split css assets). Links already present are kept as-is.
    try {
      var newLinks = newDoc ? newDoc.querySelectorAll('link[rel="stylesheet"]') : [];
      var have = {};
      var cur = document.querySelectorAll('link[rel="stylesheet"]');
      for (var ci = 0; ci < cur.length; ci++) have[cur[ci].getAttribute("href")] = true;
      for (var ni = 0; ni < newLinks.length; ni++) {
        var href = newLinks[ni].getAttribute("href");
        if (href && !have[href]) {
          var l = document.createElement("link");
          l.setAttribute("rel", "stylesheet");
          l.setAttribute("href", href);
          document.head.appendChild(l);
        }
      }
    } catch (e) { /* stylesheet sync is best-effort on SPA swap */ }

    // Keep the live <body> element (preserves document.body identity and
    // any listeners bound to it); swap its content instead of replacing it.
    if (oldRoot === document.body) {
      oldRoot.innerHTML = newRoot.innerHTML;
    } else {
      var imported = document.importNode ? document.importNode(newRoot, true) : newRoot.cloneNode(true);
      if (oldRoot.replaceWith) oldRoot.replaceWith(imported);
      else oldRoot.innerHTML = newRoot.innerHTML;
    }
    // innerHTML-inserted <script> tags never execute (pages
    // relying on scripts silently died after an SPA swap). Re-create
    // each script node so the browser runs it.
    try {
      var liveRoot = document.querySelector("[data-tw-root]") || document.body;
      var swapped = liveRoot.querySelectorAll("script");
      for (var si = 0; si < swapped.length; si++) {
        var os = swapped[si];
        var ns = document.createElement("script");
        for (var ai = 0; ai < os.attributes.length; ai++) {
          ns.setAttribute(os.attributes[ai].name, os.attributes[ai].value);
        }
        ns.textContent = os.textContent;
        if (os.parentNode) os.parentNode.replaceChild(ns, os);
      }
    } catch (e) { /* script re-run is best-effort */ }

    var t = newDoc ? newDoc.querySelector("title") : null;
    if (t) document.title = t.textContent;

    // re-run scripts inside the new root? (SSR pages usually have none)
    refresh();
  }

  function navigate(path, push) {
    // loading.tw skeleton (docs/commands-reference.md): the boundary ships
    // hidden; show it while the navigation fetch runs, hide it again after.
    var lb = document.querySelector("[data-loading-boundary]");
    function hideSkeleton() {
      if (lb) try { lb.style.display = "none"; } catch (e) { /* gone */ }
    }
    if (lb) {
      // Show via the framework's own display style (empty string would
      // fall back to the default block and fight the inline display:none).
      try { lb.style.display = "block"; } catch (e) { /* ignore */ }
    }
    fetch(path, {
      headers: { "X-TW-Navigate": "1" },
      // Hover-prefetch warms the HTTP cache WITHOUT the navigate header;
      // a real navigation must bypass that cache so the server can render
      // `(.)page.tw` interceptors (and other nav-specific output).
      cache: "reload",
    })
      .then(function (r) { return r.text(); })
      .then(function (html) {
        swapPage(html, path);
        if (push !== false) {
          try { history.pushState({ tw: 1 }, "", path); } catch (e) { /* ignore */ }
        }
        window.scrollTo(0, 0);
        hideSkeleton();
      })
      .catch(function () { hideSkeleton(); window.location.href = path; });
  }

  document.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    var a = e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    var href = a.getAttribute("href");
    if (!href || !sameOrigin(href) || href.startsWith("/api/")) return;
    if (a.hasAttribute("data-tw-native") || a.target === "_blank") return;
    e.preventDefault();
    navigate(href, true);
  });

  window.addEventListener("popstate", function () {
    navigate(window.location.pathname + window.location.search, false);
  });

  // Prefetch on hover (warms the HTTP cache)
  document.addEventListener("mouseover", function (e) {
    var a = e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    var href = a.getAttribute("href");
    if (!href || !sameOrigin(href) || prefetched[href]) return;
    if (a.hasAttribute("data-tw-no-prefetch")) return;
    twPrefetch(href);
  }, true);

  // RouterLink prefetch strategies. The hover handler below covers the
  // default; these cover the explicit ones:
  //   data-tw-prefetch="always"   -> fetched immediately on load
  //   data-tw-prefetch="viewport" -> fetched when the link scrolls into view
  //   data-tw-no-prefetch          -> never fetched
  var prefetchOrder = [];
  function twPrefetch(href) {
    if (!href || !sameOrigin(href) || prefetched[href]) return;
    prefetched[href] = true;
    // Bound the cache (it grew forever on long SPA sessions).
    prefetchOrder.push(href);
    while (prefetchOrder.length > 60) {
      var old2 = prefetchOrder.shift();
      delete prefetched[old2];
    }
    try { fetch(href).catch(function () {}); } catch (e) { /* ignore */ }
  }

  function scanPrefetch() {
    var now = document.querySelectorAll('a[data-tw-prefetch="always"]');
    for (var i = 0; i < now.length; i++) twPrefetch(now[i].getAttribute("href"));

    var vp = document.querySelectorAll('a[data-tw-prefetch="viewport"]');
    for (var j = 0; j < vp.length; j++) {
      var a = vp[j];
      if (a.__twObserved) continue;
      a.__twObserved = true;
      if (typeof IntersectionObserver === "undefined") {
        twPrefetch(a.getAttribute("href"));
        continue;
      }
      try {
        var io = new IntersectionObserver(function (entries, obs) {
          for (var k = 0; k < entries.length; k++) {
            if (entries[k].isIntersecting) {
              var el = entries[k].target;
              el.__twViewportDone = true;
              twPrefetch(el.getAttribute("href"));
              obs.unobserve(el);
            }
          }
        }, { rootMargin: "200px" });
        io.observe(a);
      } catch (e) { twPrefetch(a.getAttribute("href")); }
    }
  }

  // RouterLink active-class: highlight the link whose route is current.
  // Exact match wins; "/blog" also matches "/blog/post-1" (prefix).
  function applyActiveClass() {
    var links = document.querySelectorAll("a[data-tw-active-class]");
    var path = window.location.pathname;
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var href = a.getAttribute("href") || "";
      var on = href === path || (href !== "/" && path.indexOf(href + "/") === 0);
      var cls = a.getAttribute("data-tw-active-class");
      if (on) a.classList.add(cls);
      else a.classList.remove(cls);
    }
  }

  // Signal Streaming (docs/183): pages with a __TW_SIGNALS__ manifest open
  // a persistent stream and patch their signal bindings in place. Reconnect
  // resumes from the last applied sequence number.
  var activeStream = null;

  // Derived signals (docs/183): named computed state, recomputed from the
  // other state vars on boot and after every stream frame.
  var derivedSpecs = null;
  function loadDerivedSpecs() {
    var el = document.getElementById("__TW_DERIVED__");
    derivedSpecs = null;
    if (!el) return;
    try {
      var spec = JSON.parse(el.textContent || "{}");
      derivedSpecs = spec.derived || null;
    } catch (e) { derivedSpecs = null; }
  }
  function recomputeDerived() {
    if (!derivedSpecs) return;
    for (var name in derivedSpecs) {
      try { state[name] = evalExpr(derivedSpecs[name]); } catch (e) { /* keep old */ }
    }
  }
  loadDerivedSpecs();
  recomputeDerived();

  function connectSignalStream() {
    if (activeStream) { activeStream.close(); activeStream = null; }
    var el = document.getElementById("__TW_SIGNALS__");
    if (!el) return;
    var manifest;
    try { manifest = JSON.parse(el.textContent || "{}"); } catch (e) { return; }
    var names = Object.keys(manifest.signals || {});
    if (!names.length) return;
    var lastSeq = 0;
    // The server reads this page's built __tw_state for the default values, so
    // the very first snapshot frame can carry them.
    var routeParam = manifest.route ? "&route=" + encodeURIComponent(manifest.route) : "";

    function apply(payload) {
      if (!payload || payload.v !== 1) return;
      if (payload.snapshot) {
        for (var k in payload.snapshot) {
          if (state[k] !== undefined || names.indexOf(k) >= 0) state[k] = payload.snapshot[k];
        }
      }
      var ups = payload.updates || [];
      for (var i = 0; i < ups.length; i++) {
        var name = ups[i][0], value = ups[i][1];
        if (names.indexOf(name) >= 0) state[name] = value;
      }
      if (payload.seq) lastSeq = payload.seq;
      recomputeDerived();
      refresh();
    }

    // Transport is chosen by the manifest (strategy signals.transport):
    //   "sse"       -> EventSource (default)
    //   "ws"        -> WebSocket
    //   "long-poll" -> repeated fetch of /_tw/poll
    var transport = manifest.transport || "sse";
    // v2: exponential backoff reconnect -- 1s, 2s, 4s, 8s, cap 10s.
    // Every successfully applied frame resets the delay.
    var backoffMs = 1000, reconnectTimer = null;
    var closer = null;

    function scheduleReconnect(open) {
      reconnectTimer = setTimeout(open, backoffMs);
      backoffMs = Math.min(backoffMs * 2, 10000);
    }

    function openSSE() {
      var es = new EventSource(
        "/_tw/stream?s=" + encodeURIComponent(names.join(",")) + "&since=" + lastSeq + routeParam
      );
      es.onmessage = function (ev) {
        try { apply(JSON.parse(ev.data)); backoffMs = 1000; } catch (e) { /* malformed */ }
      };
      es.onerror = function () {
        try { es.close(); } catch (e) { /* already closed */ }
        es = null;
        if (activeStream) scheduleReconnect(openSSE);
      };
      closer = function () { try { es.close(); } catch (e) { /* already closed */ } };
    }

    function openWS() {
      var proto = location.protocol === "https:" ? "wss" : "ws";
      var ws = new WebSocket(
        proto + "://" + location.host + "/_tw/ws?s=" +
        encodeURIComponent(names.join(",")) + "&since=" + lastSeq + routeParam
      );
      ws.onmessage = function (ev) {
        try { apply(JSON.parse(ev.data)); backoffMs = 1000; } catch (e) { /* malformed */ }
      };
      ws.onclose = function () {
        ws = null;
        if (activeStream) scheduleReconnect(openWS);
      };
      ws.onerror = function () { try { ws.close(); } catch (e) { /* already closed */ } };
      closer = function () { try { ws.close(); } catch (e) { /* already closed */ } };
    }

    function openLongPoll() {
      var ctl = null, stopped = false;
      function tick() {
        if (stopped) return;
        ctl = (typeof AbortController !== "undefined") ? new AbortController() : null;
        fetch("/_tw/poll?s=" + encodeURIComponent(names.join(",")) + "&since=" + lastSeq + routeParam, {
          signal: ctl ? ctl.signal : undefined,
          cache: "no-store",
        })
          .then(function (r) { return r.json(); })
          .then(function (data) {
            var frames = (data && data.frames) || [];
            for (var i = 0; i < frames.length; i++) {
              try { apply(JSON.parse(frames[i])); } catch (e) { /* malformed */ }
            }
            backoffMs = 1000;
            tick(); // immediately re-poll -- this is the "stream"
          })
          .catch(function () {
            if (stopped) return;
            reconnectTimer = setTimeout(tick, backoffMs);
            backoffMs = Math.min(backoffMs * 2, 10000);
          });
      }
      tick();
      closer = function () { stopped = true; try { ctl && ctl.abort(); } catch (e) { /* no ctl */ } };
    }

    function open() {
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      if (transport === "ws") openWS();
      else if (transport === "long-poll") openLongPoll();
      else openSSE();
    }
    open();
    activeStream = {
      close: function () {
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
        if (closer) { try { closer(); } catch (e) { /* already closed */ } }
        activeStream = null;
      },
    };
    window.__tw.signalStream = {
      transport: transport,
      reconnect: open,
      lastSeq: function () { return lastSeq; },
      backoffMs: function () { return backoffMs; },
    };
  }

  // expose for debugging / userland
  window.__tw = {
    state: state,
    refresh: refresh,
    eval: evalExpr,
    navigate: navigate,
  };

  refresh();
  connectSignalStream();
})();
