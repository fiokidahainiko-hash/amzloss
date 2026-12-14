/*
 * Debloat PWA installation experience.
 *
 * One shared module for every page. It owns the beforeinstallprompt event,
 * the installation state, the one-time suggestion, and the platform-specific
 * manual instructions. Pages only need:
 *
 *   <script src="pwa-install.js" defer></script>
 *   <button type="button" data-debloat-install>Install Debloat App</button>
 *
 * Nothing here touches authentication, scans, measurements or cloud records.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.DebloatPWA = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var DISMISS_KEY = "debloatInstallDismissedUntil";
  var INSTALLED_KEY = "debloatInstallInstalled";
  var ACCEPTED_KEY = "debloatInstallAcceptedAt";
  var DISMISS_DAYS = 30;
  var CLOSE_DAYS = 90;
  var ACCEPTED_SUPPRESS_DAYS = 365;
  var MIN_DWELL_MS = 30000;
  var SCROLL_THRESHOLD = 0.55;
  var AUTO_PROMPT_PATHS = ["/", "/index.html", "/docs.html", "/privacy.html", "/terms.html"];

  function safeGet(storage, key) {
    try {
      return storage ? storage.getItem(key) : null;
    } catch (error) {
      return null;
    }
  }

  function safeSet(storage, key, value) {
    try {
      if (storage) storage.setItem(key, String(value));
    } catch (error) {
      /* Private mode or a full quota must never break the page. */
    }
  }

  function safeRemove(storage, key) {
    try {
      if (storage) storage.removeItem(key);
    } catch (error) {
      /* Ignore. */
    }
  }

  function normalizePath(path) {
    var value = String(path || "/").split("#")[0].split("?")[0];
    if (!value) return "/";
    if (value.length > 1 && value.charAt(value.length - 1) === "/") value = value.slice(0, -1);
    return value || "/";
  }

  function isStandaloneMode(win) {
    try {
      if (win.matchMedia) {
        if (win.matchMedia("(display-mode: standalone)").matches) return true;
        if (win.matchMedia("(display-mode: fullscreen)").matches) return true;
        if (win.matchMedia("(display-mode: minimal-ui)").matches) return true;
      }
    } catch (error) {
      /* matchMedia can be unavailable in old or embedded browsers. */
    }
    return Boolean(win.navigator && win.navigator.standalone === true);
  }

  function detectPlatform(win) {
    var ua = String((win.navigator && win.navigator.userAgent) || "");
    var isIpadOs = /Macintosh/i.test(ua) && Number(win.navigator && win.navigator.maxTouchPoints) > 1;
    if (/iPad|iPhone|iPod/i.test(ua) || isIpadOs) return "ios";
    if (/Android/i.test(ua)) return "android";
    if (/Edg\//i.test(ua)) return "edge";
    if (/Chrome\//i.test(ua) || /CriOS\//i.test(ua)) return "chrome";
    if (/Safari\//i.test(ua)) return "safari";
    return "other";
  }

  function instructionsFor(platform) {
    if (platform === "ios") {
      return [
        "Open this page in Safari.",
        "Tap the Share button in the toolbar.",
        "Choose Add to Home Screen.",
        "Tap Add to confirm."
      ];
    }
    if (platform === "edge") {
      return [
        "Open the ... menu in the top-right corner of Edge.",
        "Choose Apps, then Install this site as an app.",
        "Confirm by selecting Install."
      ];
    }
    if (platform === "android") {
      return [
        "Open the browser menu (three dots).",
        "Choose Add to Home screen or Install app.",
        "Confirm the name and tap Add or Install."
      ];
    }
    if (platform === "chrome") {
      return [
        "Open the browser menu (three dots).",
        "Choose Cast, save and share, then Install page as app.",
        "Confirm by selecting Install."
      ];
    }
    if (platform === "safari") {
      return [
        "Open the Share menu in the toolbar.",
        "Choose Add to Home Screen.",
        "Confirm by selecting Add."
      ];
    }
    return [
      "Open your browser menu.",
      "Look for Install app or Add to Home screen.",
      "Confirm the installation."
    ];
  }

  function nextDismissal(now, reason) {
    var days = reason === "close" ? CLOSE_DAYS : DISMISS_DAYS;
    if (reason === "accepted") days = ACCEPTED_SUPPRESS_DAYS;
    return Number(now) + days * 24 * 60 * 60 * 1000;
  }

  function isDismissed(storage, now) {
    var until = Number(safeGet(storage, DISMISS_KEY) || 0);
    return Number.isFinite(until) && until > Number(now);
  }

  function isInstalled(storage) {
    return safeGet(storage, INSTALLED_KEY) === "1";
  }

  function shouldAutoPrompt(options) {
    var opts = options || {};
    if (opts.installed || opts.standalone) return false;
    if (opts.dismissed) return false;
    if (AUTO_PROMPT_PATHS.indexOf(normalizePath(opts.path)) === -1) return false;
    return Boolean(opts.nativeAvailable) || opts.platform === "ios";
  }

  function createInstaller(options) {
    var opts = options || {};
    var win = opts.win;
    var doc = opts.doc;
    var storage = opts.storage || null;
    var now = typeof opts.now === "function" ? opts.now : function () { return Date.now(); };
    var setTimer = opts.setTimeout || (win && win.setTimeout ? win.setTimeout.bind(win) : setTimeout);
    var clearTimer = opts.clearTimeout || (win && win.clearTimeout ? win.clearTimeout.bind(win) : clearTimeout);

    if (!win || !doc) throw new Error("createInstaller requires a window and a document");

    var platform = detectPlatform(win);
    var state = {
      started: false,
      deferredEvent: null,
      nativeAvailable: false,
      installed: isInstalled(storage) || isStandaloneMode(win),
      busy: false,
      promptVisible: false,
      promptShownThisPage: false,
      modalOpen: false,
      timer: null,
      scrollBound: false
    };
    var refs = {};
    var lastFocused = null;

    function hasDom() {
      return Boolean(doc && doc.body && typeof doc.createElement === "function");
    }

    function make(tag, className, text) {
      var node = doc.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = text;
      return node;
    }

    function injectStyles() {
      if (!hasDom() || doc.getElementById("debloat-pwa-styles")) return;
      var style = doc.createElement("style");
      style.id = "debloat-pwa-styles";
      style.textContent = [
        ".debloat-pwa-prompt{position:fixed;right:20px;bottom:20px;z-index:2147482000;display:flex;gap:14px;width:min(380px,calc(100vw - 32px));padding:18px;border:1px solid rgba(0,229,255,.28);border-radius:16px;background:linear-gradient(160deg,#151d2e 0%,#0c111c 100%);box-shadow:0 24px 60px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.03) inset;color:#fff;font-family:Inter,system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}",
        ".debloat-pwa-prompt[hidden]{display:none!important}",
        ".debloat-pwa-prompt__icon{flex:none;width:42px;height:42px;border-radius:11px;box-shadow:0 6px 18px rgba(0,229,255,.16)}",
        ".debloat-pwa-prompt__body{min-width:0;flex:1}",
        ".debloat-pwa-prompt__title{margin:0 0 5px;color:#fff;font-size:.98rem;font-weight:700;letter-spacing:-.01em;line-height:1.25}",
        ".debloat-pwa-prompt__copy{margin:0;color:#b7c4d8;font-size:.79rem;line-height:1.5}",
        ".debloat-pwa-prompt__actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:13px}",
        ".debloat-pwa-prompt__actions button{min-height:38px;padding:9px 13px;border-radius:9px;font:inherit;font-size:.78rem;font-weight:700;cursor:pointer}",
        ".debloat-pwa-prompt__install{color:#061018;border:0;background:linear-gradient(90deg,#00e5ff,#b829ff)}",
        ".debloat-pwa-prompt__later{color:#dbe6f5;border:1px solid #2a3449;background:transparent}",
        ".debloat-pwa-prompt__later:hover,.debloat-pwa-prompt__later:focus-visible{border-color:rgba(0,229,255,.5)}",
        ".debloat-pwa-prompt__actions button:focus-visible,.debloat-pwa-prompt__close:focus-visible{outline:2px solid rgba(0,229,255,.65);outline-offset:2px}",
        ".debloat-pwa-prompt__close{position:absolute;top:8px;right:8px;width:30px;height:30px;color:#a9b7cc;border:0;border-radius:50%;background:transparent;font:inherit;font-size:1rem;line-height:1;cursor:pointer}",
        ".debloat-pwa-prompt__close:hover{color:#fff;background:rgba(255,255,255,.07)}",
        ".debloat-pwa-modal{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:18px;background:rgba(3,6,12,.74)}",
        ".debloat-pwa-modal[hidden]{display:none!important}",
        ".debloat-pwa-dialog{position:relative;width:min(450px,100%);max-height:86vh;overflow:auto;padding:24px;border:1px solid #2a3449;border-radius:18px;background:#121826;color:#fff;font-family:Inter,system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;box-shadow:0 30px 80px rgba(0,0,0,.6)}",
        ".debloat-pwa-dialog h2{margin:0 0 8px;font-size:1.2rem;letter-spacing:-.01em}",
        ".debloat-pwa-dialog p{margin:0 0 14px;color:#b7c4d8;font-size:.86rem;line-height:1.55}",
        ".debloat-pwa-dialog ol{margin:0;padding-left:20px;color:#c6d2e6;font-size:.86rem;line-height:1.7}",
        ".debloat-pwa-dialog__close{position:absolute;top:12px;right:12px;width:34px;height:34px;color:#fff;border:1px solid #2a3449;border-radius:50%;background:#1a2235;font:inherit;font-size:1rem;line-height:1;cursor:pointer}",
        ".debloat-pwa-dialog__close:focus-visible{outline:2px solid rgba(0,229,255,.65);outline-offset:2px}",
        "body.debloat-pwa-modal-open{overflow:hidden}",
        "@media (max-width:520px){.debloat-pwa-prompt{right:12px;left:12px;bottom:12px;width:auto;padding:16px}.debloat-pwa-prompt__actions button{flex:1 1 auto}}",
        "@media (prefers-reduced-motion:reduce){.debloat-pwa-prompt,.debloat-pwa-modal{transition:none!important}}"
      ].join("\n");
      (doc.head || doc.body).appendChild(style);
    }

    function buildPrompt() {
      if (!hasDom() || refs.prompt) return;
      var prompt = make("section", "debloat-pwa-prompt");
      prompt.setAttribute("role", "dialog");
      prompt.setAttribute("aria-modal", "false");
      prompt.setAttribute("aria-labelledby", "debloat-pwa-title");
      prompt.setAttribute("aria-describedby", "debloat-pwa-copy");
      prompt.hidden = true;

      var icon = make("img", "debloat-pwa-prompt__icon");
      icon.src = "/assets/icon-192x192.png?v=2";
      icon.alt = "";
      icon.width = 42;
      icon.height = 42;

      var body = make("div", "debloat-pwa-prompt__body");
      var title = make("h2", "debloat-pwa-prompt__title", "Get the Debloat App");
      title.id = "debloat-pwa-title";
      var copy = make("p", "debloat-pwa-prompt__copy", "Enjoy a smoother experience with Debloat. Install the app for convenient access to your personal facial wellness journey.");
      copy.id = "debloat-pwa-copy";

      var actions = make("div", "debloat-pwa-prompt__actions");
      var install = make("button", "debloat-pwa-prompt__install", "Install Debloat App");
      install.type = "button";
      var later = make("button", "debloat-pwa-prompt__later", "Maybe Later");
      later.type = "button";
      actions.appendChild(install);
      actions.appendChild(later);

      var close = make("button", "debloat-pwa-prompt__close", "\u00d7");
      close.type = "button";
      close.setAttribute("aria-label", "Close installation suggestion");

      body.appendChild(title);
      body.appendChild(copy);
      body.appendChild(actions);
      prompt.appendChild(icon);
      prompt.appendChild(body);
      prompt.appendChild(close);
      doc.body.appendChild(prompt);

      install.addEventListener("click", function () { installApp(); });
      later.addEventListener("click", function () { dismiss("later"); });
      close.addEventListener("click", function () { dismiss("close"); });

      refs.prompt = prompt;
      refs.installButton = install;
      refs.laterButton = later;
      refs.closeButton = close;
    }

    function buildInstructions() {
      if (!hasDom() || refs.modal) return;
      var modal = make("div", "debloat-pwa-modal");
      modal.hidden = true;
      var dialog = make("div", "debloat-pwa-dialog");
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      dialog.setAttribute("aria-labelledby", "debloat-pwa-install-title");

      var title = make("h2", "", "Install Debloat");
      title.id = "debloat-pwa-install-title";
      var intro = make("p", "", "Your browser will guide you. These are the usual steps for this device.");
      var list = make("ol", "");

      var close = make("button", "debloat-pwa-dialog__close", "\u00d7");
      close.type = "button";
      close.setAttribute("aria-label", "Close installation instructions");

      dialog.appendChild(title);
      dialog.appendChild(intro);
      dialog.appendChild(list);
      dialog.appendChild(close);
      modal.appendChild(dialog);
      doc.body.appendChild(modal);

      close.addEventListener("click", closeInstructions);
      modal.addEventListener("click", function (event) {
        if (event.target === modal) closeInstructions();
      });

      refs.modal = modal;
      refs.modalList = list;
      refs.modalClose = close;
    }

    function openInstructions() {
      buildInstructions();
      if (!refs.modal) return;
      var steps = instructionsFor(platform);
      refs.modalList.textContent = "";
      for (var i = 0; i < steps.length; i += 1) {
        refs.modalList.appendChild(make("li", "", steps[i]));
      }
      lastFocused = doc.activeElement || null;
      refs.modal.hidden = false;
      state.modalOpen = true;
      hidePrompt();
      safeSet(storage, DISMISS_KEY, nextDismissal(now(), "later"));
      if (doc.body && doc.body.classList) doc.body.classList.add("debloat-pwa-modal-open");
      try {
        refs.modalClose.focus();
      } catch (error) {
        /* Ignore. */
      }
    }

    function closeInstructions() {
      if (!refs.modal || !state.modalOpen) return;
      refs.modal.hidden = true;
      state.modalOpen = false;
      if (doc.body && doc.body.classList) doc.body.classList.remove("debloat-pwa-modal-open");
      try {
        if (lastFocused && typeof lastFocused.focus === "function") lastFocused.focus();
      } catch (error) {
        /* Ignore. */
      }
    }

    function hidePrompt() {
      if (refs.prompt) refs.prompt.hidden = true;
      state.promptVisible = false;
    }

    function dismiss(reason) {
      safeSet(storage, DISMISS_KEY, nextDismissal(now(), reason));
      hidePrompt();
    }

    function markInstalled(source) {
      state.installed = true;
      state.deferredEvent = null;
      state.nativeAvailable = false;
      safeSet(storage, INSTALLED_KEY, "1");
      safeRemove(storage, DISMISS_KEY);
      safeRemove(storage, ACCEPTED_KEY);
      hidePrompt();
      closeInstructions();
      refreshButtons();
      try {
        var event = new win.CustomEvent("debloat:pwa-installed", { detail: { source: source || "appinstalled" } });
        win.dispatchEvent(event);
      } catch (error) {
        /* CustomEvent is optional in very old browsers. */
      }
    }

    function bindInstallButton(button) {
      // Page-level "Install App" buttons were previously only restyled, never
      // wired, so tapping them did nothing. Bind once per element.
      if (!button || button.__debloatInstallBound) return;
      button.__debloatInstallBound = true;
      button.addEventListener("click", function (event) {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        installApp();
      });
    }

    function refreshButtons() {
      if (!doc || typeof doc.querySelectorAll !== "function") return;
      var buttons = doc.querySelectorAll("[data-debloat-install]");
      for (var i = 0; i < buttons.length; i += 1) {
        var button = buttons[i];
        if (!button) continue;
        bindInstallButton(button);
        button.setAttribute("aria-haspopup", "dialog");
        if (state.installed) {
          button.hidden = true;
        } else if (!button.hasAttribute || !button.hasAttribute("data-debloat-install-preserve-hidden")) {
          button.hidden = false;
        }
      }
      var blocks = doc.querySelectorAll("[data-debloat-install-block]");
      for (var j = 0; j < blocks.length; j += 1) {
        if (blocks[j]) blocks[j].hidden = state.installed;
      }
    }

    function eligible() {
      return shouldAutoPrompt({
        installed: state.installed,
        standalone: isStandaloneMode(win),
        dismissed: isDismissed(storage, now()),
        path: win.location && win.location.pathname,
        nativeAvailable: state.nativeAvailable,
        platform: platform
      });
    }

    function showPrompt() {
      if (!eligible() || state.busy || state.promptVisible || state.modalOpen) return false;
      if (doc.body && doc.body.classList && doc.body.classList.contains("prep-lock")) return false;
      buildPrompt();
      if (!refs.prompt) return false;
      refs.prompt.hidden = false;
      state.promptVisible = true;
      state.promptShownThisPage = true;
      return true;
    }

    function scheduleAutoPrompt() {
      if (state.timer || state.promptShownThisPage || !eligible()) return;
      state.timer = setTimer(function () {
        state.timer = null;
        showPrompt();
      }, MIN_DWELL_MS);
    }

    function markEngaged() {
      if (!eligible() || state.promptShownThisPage) return;
      if (state.timer) {
        clearTimer(state.timer);
        state.timer = null;
      }
      setTimer(function () { showPrompt(); }, 900);
    }

    function setBusy(value) {
      state.busy = Boolean(value);
      if (state.busy) hidePrompt();
    }

    function installApp() {
      if (state.installed) return Promise.resolve({ status: "installed" });
      var promptEvent = state.deferredEvent;
      if (!promptEvent) {
        openInstructions();
        return Promise.resolve({ status: "instructions" });
      }
      state.deferredEvent = null;
      state.nativeAvailable = false;
      hidePrompt();
      try {
        var promptResult = promptEvent.prompt();
        // Newer Chromium returns a promise. If the prompt is refused (for
        // example because the user gesture has expired), fall back to the
        // written instructions instead of leaving a dead button.
        if (promptResult && typeof promptResult.catch === "function") {
          promptResult.catch(function () { openInstructions(); });
        }
      } catch (error) {
        openInstructions();
        return Promise.resolve({ status: "instructions" });
      }
      var choice = promptEvent.userChoice;
      if (!choice || typeof choice.then !== "function") {
        return Promise.resolve({ status: "prompted" });
      }
      return choice.then(function (result) {
        if (result && result.outcome === "accepted") {
          safeSet(storage, ACCEPTED_KEY, String(now()));
          safeSet(storage, DISMISS_KEY, nextDismissal(now(), "accepted"));
          return { status: "accepted" };
        }
        safeSet(storage, DISMISS_KEY, nextDismissal(now(), "later"));
        return { status: "dismissed" };
      }).catch(function () {
        return { status: "error" };
      });
    }

    function onBeforeInstallPrompt(event) {
      if (event && typeof event.preventDefault === "function") event.preventDefault();
      state.deferredEvent = event;
      state.nativeAvailable = true;
      if (typeof event.userChoice === "undefined") {
        try {
          event.userChoice = Promise.resolve({ outcome: "dismissed" });
        } catch (error) {
          /* Ignore. */
        }
      }
      refreshButtons();
      scheduleAutoPrompt();
    }

    function onAppInstalled() {
      markInstalled("appinstalled");
    }

    function onScroll() {
      if (state.promptShownThisPage) return;
      var scrollTop = Number(win.scrollY || win.pageYOffset || 0);
      var height = Number(doc.documentElement && doc.documentElement.scrollHeight || 0) - Number(win.innerHeight || 0);
      if (height <= 0) return;
      if (scrollTop / height >= SCROLL_THRESHOLD) markEngaged();
    }

    function onKeydown(event) {
      if (!event) return;
      if (event.key === "Escape") {
        if (state.modalOpen) {
          closeInstructions();
          return;
        }
        if (state.promptVisible) dismiss("close");
        return;
      }
      if (state.modalOpen && event.key === "Tab") {
        event.preventDefault();
        try {
          refs.modalClose.focus();
        } catch (error) {
          /* Ignore. */
        }
      }
    }

    function onStorage(event) {
      if (!event) return;
      if (event.key === INSTALLED_KEY && event.newValue === "1") {
        state.installed = true;
        hidePrompt();
        refreshButtons();
      }
      if (event.key === DISMISS_KEY) hidePrompt();
    }

    function onDisplayModeChange() {
      if (isStandaloneMode(win)) markInstalled("display-mode");
    }

    function checkInstalledRelatedApps() {
      var related = win.navigator && win.navigator.getInstalledRelatedApps;
      if (typeof related !== "function") return;
      var result;
      try {
        result = related.call(win.navigator);
      } catch (error) {
        return;
      }
      if (!result || typeof result.then !== "function") return;
      result.then(function (apps) {
        if (Array.isArray(apps) && apps.some(function (app) { return app && app.platform === "webapp"; })) {
          markInstalled("related-app");
        }
      }).catch(function () { /* Not supported for this app. */ });
    }

    function start() {
      if (state.started) return;
      state.started = true;
      injectStyles();
      buildPrompt();
      buildInstructions();
      refreshButtons();

      win.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      win.addEventListener("appinstalled", onAppInstalled);
      win.addEventListener("storage", onStorage);
      win.addEventListener("scroll", onScroll, { passive: true });
      doc.addEventListener("keydown", onKeydown);

      try {
        var query = win.matchMedia ? win.matchMedia("(display-mode: standalone)") : null;
        if (query && typeof query.addEventListener === "function") {
          query.addEventListener("change", onDisplayModeChange);
        }
      } catch (error) {
        /* Ignore. */
      }

      checkInstalledRelatedApps();
      // Some Chromium builds fire beforeinstallprompt before this deferred
      // script runs. The page captures that first event in the head, and it is
      // replayed here so the install button still works.
      var early = win.__debloatDeferredInstallPrompt;
      if (early && !state.deferredEvent) {
        try {
          win.__debloatDeferredInstallPrompt = null;
        } catch (error) {
          /* Ignore. */
        }
        onBeforeInstallPrompt(early);
      }
      scheduleAutoPrompt();
    }

    function destroy() {
      if (state.timer) clearTimer(state.timer);
      state.timer = null;
      win.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      win.removeEventListener("appinstalled", onAppInstalled);
      win.removeEventListener("storage", onStorage);
      win.removeEventListener("scroll", onScroll);
      if (doc.removeEventListener) doc.removeEventListener("keydown", onKeydown);
      if (refs.prompt && refs.prompt.parentNode) refs.prompt.parentNode.removeChild(refs.prompt);
      if (refs.modal && refs.modal.parentNode) refs.modal.parentNode.removeChild(refs.modal);
      refs = {};
      state.started = false;
    }

    function getState() {
      return {
        installed: state.installed,
        standalone: isStandaloneMode(win),
        nativeAvailable: state.nativeAvailable,
        busy: state.busy,
        promptVisible: state.promptVisible,
        modalOpen: state.modalOpen,
        platform: platform
      };
    }

    return {
      start: start,
      destroy: destroy,
      install: installApp,
      showPrompt: showPrompt,
      dismiss: dismiss,
      markEngaged: markEngaged,
      setBusy: setBusy,
      openInstructions: openInstructions,
      closeInstructions: closeInstructions,
      getState: getState,
      refreshButtons: refreshButtons
    };
  }

  return {
    createInstaller: createInstaller,
    isStandaloneMode: isStandaloneMode,
    detectPlatform: detectPlatform,
    instructionsFor: instructionsFor,
    nextDismissal: nextDismissal,
    isDismissed: isDismissed,
    isInstalled: isInstalled,
    shouldAutoPrompt: shouldAutoPrompt,
    normalizePath: normalizePath,
    DISMISS_KEY: DISMISS_KEY,
    INSTALLED_KEY: INSTALLED_KEY,
    ACCEPTED_KEY: ACCEPTED_KEY,
    DISMISS_DAYS: DISMISS_DAYS,
    CLOSE_DAYS: CLOSE_DAYS,
    MIN_DWELL_MS: MIN_DWELL_MS,
    AUTO_PROMPT_PATHS: AUTO_PROMPT_PATHS
  };
});

/* Boot once per page. The module is inert in Node because window is undefined. */
if (typeof window !== "undefined" && typeof document !== "undefined" && window.DebloatPWA) {
  (function () {
    var boot = function () {
      if (window.__debloatPWAStarted) return;
      window.__debloatPWAStarted = true;
      var controller = window.DebloatPWA.createInstaller({
        win: window,
        doc: document,
        storage: window.localStorage
      });
      window.DebloatPWA.controller = controller;
      window.DebloatPWA.install = function () { return controller.install(); };
      window.DebloatPWA.markEngaged = function () { controller.markEngaged(); };
      window.DebloatPWA.setBusy = function (value) { controller.setBusy(value); };
      window.DebloatPWA.getState = function () { return controller.getState(); };
      controller.start();
    };
    if (document.body) {
      boot();
    } else {
      document.addEventListener("DOMContentLoaded", boot, { once: true });
    }
  })();
}
