import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const pwa = require("./pwa-install.js");
const read = (name) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

function createStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    _values: values
  };
}

function fakeElement(doc, tag) {
  const classes = new Set();
  const node = {
    tagName: String(tag).toUpperCase(),
    children: [],
    attributes: {},
    hidden: false,
    textContent: "",
    className: "",
    style: {},
    parentNode: null,
    listeners: {},
    classList: {
      add: (value) => classes.add(value),
      remove: (value) => classes.delete(value),
      contains: (value) => classes.has(value)
    },
    setAttribute(key, value) {
      this.attributes[key] = String(value);
    },
    hasAttribute(key) {
      return Object.prototype.hasOwnProperty.call(this.attributes, key);
    },
    removeAttribute(key) {
      delete this.attributes[key];
    },
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      const index = this.children.indexOf(child);
      if (index >= 0) this.children.splice(index, 1);
      child.parentNode = null;
      return child;
    },
    addEventListener(type, handler) {
      (this.listeners[type] || (this.listeners[type] = [])).push(handler);
    },
    removeEventListener(type, handler) {
      this.listeners[type] = (this.listeners[type] || []).filter((item) => item !== handler);
    },
    focus() {
      doc.activeElement = this;
    },
    dispatch(type, event) {
      for (const handler of this.listeners[type] || []) handler(event);
    }
  };
  return node;
}

function createFakeDom(buttonCount = 2) {
  const buttons = [];
  for (let index = 0; index < buttonCount; index += 1) {
    const button = fakeElement(null, "button");
    button.setAttribute("data-debloat-install", "");
    buttons.push(button);
  }
  const doc = {
    readyState: "complete",
    activeElement: null,
    documentElement: { scrollHeight: 1200 },
    listeners: {},
    createElement(tag) {
      return fakeElement(doc, tag);
    },
    getElementById() {
      return null;
    },
    querySelectorAll(selector) {
      if (selector === "[data-debloat-install]") return buttons;
      return [];
    },
    addEventListener(type, handler) {
      (this.listeners[type] || (this.listeners[type] = [])).push(handler);
    },
    removeEventListener(type, handler) {
      this.listeners[type] = (this.listeners[type] || []).filter((item) => item !== handler);
    },
    dispatch(type, event) {
      for (const handler of this.listeners[type] || []) handler(event);
    }
  };
  doc.head = fakeElement(doc, "head");
  doc.body = fakeElement(doc, "body");
  doc._buttons = buttons;
  return doc;
}

function createFakeWindow(options = {}) {
  const listeners = {};
  const timers = [];
  const win = {
    navigator: {
      userAgent: options.userAgent || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0 Safari/537.36",
      maxTouchPoints: options.maxTouchPoints || 0
    },
    location: { pathname: options.path || "/" },
    innerHeight: 800,
    scrollY: 0,
    timers,
    addEventListener(type, handler) {
      (listeners[type] || (listeners[type] = [])).push(handler);
    },
    removeEventListener(type, handler) {
      listeners[type] = (listeners[type] || []).filter((item) => item !== handler);
    },
    dispatchEvent(event) {
      for (const handler of listeners[event.type] || []) handler(event);
      return true;
    },
    dispatch(type, event) {
      for (const handler of listeners[type] || []) handler(event);
    },
    matchMedia(query) {
      const standalone = Boolean(options.standalone) && String(query).includes("standalone");
      return { matches: standalone, addEventListener() {}, removeEventListener() {} };
    },
    setTimeout(handler, delay) {
      timers.push({ handler, delay, cleared: false });
      return timers.length;
    },
    clearTimeout(id) {
      const timer = timers[id - 1];
      if (timer) timer.cleared = true;
    },
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init && init.detail;
      }
    }
  };
  return win;
}

function makePromptEvent(outcome = "accepted") {
  return {
    prevented: false,
    promptCalled: false,
    preventDefault() {
      this.prevented = true;
    },
    prompt() {
      this.promptCalled = true;
    },
    userChoice: Promise.resolve({ outcome })
  };
}

function createController(options = {}) {
  const doc = createFakeDom(options.buttonCount ?? 2);
  const win = createFakeWindow(options);
  const storage = createStorage(options.storage || {});
  const controller = pwa.createInstaller({ win, doc, storage, now: () => options.now || 1_700_000_000_000 });
  return { controller, doc, win, storage };
}

test("standalone detection covers display-mode and iOS navigator", () => {
  const standaloneWin = createFakeWindow({ standalone: true });
  assert.equal(pwa.isStandaloneMode(standaloneWin), true);
  const iosWin = createFakeWindow({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)" });
  iosWin.navigator.standalone = true;
  assert.equal(pwa.isStandaloneMode(iosWin), true);
  assert.equal(pwa.isStandaloneMode(createFakeWindow()), false);
});

test("dismissal windows are 30 days, 90 days for close, and one year after acceptance", () => {
  const now = 1_700_000_000_000;
  assert.equal(pwa.nextDismissal(now, "later"), now + 30 * 86400000);
  assert.equal(pwa.nextDismissal(now, "close"), now + 90 * 86400000);
  assert.equal(pwa.nextDismissal(now, "accepted"), now + 365 * 86400000);
});

test("automatic prompting is limited to public pages, native support or iOS, and no prior decision", () => {
  const base = { path: "/", now: 1000, installed: false, standalone: false, dismissed: false, platform: "chrome" };
  assert.equal(pwa.shouldAutoPrompt({ ...base, nativeAvailable: true }), true);
  assert.equal(pwa.shouldAutoPrompt({ ...base, nativeAvailable: false }), false);
  assert.equal(pwa.shouldAutoPrompt({ ...base, platform: "ios", nativeAvailable: false }), true);
  assert.equal(pwa.shouldAutoPrompt({ ...base, nativeAvailable: true, path: "/scan.html" }), false);
  assert.equal(pwa.shouldAutoPrompt({ ...base, nativeAvailable: true, path: "/results.html" }), false);
  assert.equal(pwa.shouldAutoPrompt({ ...base, nativeAvailable: true, installed: true }), false);
  assert.equal(pwa.shouldAutoPrompt({ ...base, nativeAvailable: true, standalone: true }), false);
  assert.equal(pwa.shouldAutoPrompt({ ...base, nativeAvailable: true, dismissed: true }), false);
});

test("platform instructions are specific for iOS and Edge", () => {
  const ios = pwa.instructionsFor("ios").join(" ");
  assert.match(ios, /Share/);
  assert.match(ios, /Add to Home Screen/);
  const edge = pwa.instructionsFor("edge").join(" ");
  assert.match(edge, /Install this site as an app/);
  assert.match(edge, /Apps/);
  const chrome = pwa.instructionsFor("chrome").join(" ");
  assert.match(chrome, /Install page as app/);
});

test("installed users never see the suggestion or install buttons", () => {
  const { controller, doc } = createController({
    standalone: true,
    storage: { [pwa.INSTALLED_KEY]: "1" }
  });
  controller.start();
  assert.equal(controller.getState().installed, true);
  assert.equal(controller.showPrompt(), false);
  assert.equal(doc._buttons.every((button) => button.hidden), true);
});

test("beforeinstallprompt is captured and install uses the native prompt", async () => {
  const { controller, win, storage, doc } = createController();
  controller.start();
  const event = makePromptEvent("accepted");
  win.dispatch("beforeinstallprompt", event);
  assert.equal(event.prevented, true);
  assert.equal(controller.getState().nativeAvailable, true);
  assert.equal(controller.showPrompt(), true);

  const result = await controller.install();
  assert.equal(result.status, "accepted");
  assert.equal(event.promptCalled, true);
  assert.ok(Number(storage.getItem(pwa.INSTALLED_KEY) || 0) === 0, "acceptance alone must not claim installation");
  assert.ok(Number(storage.getItem(pwa.ACCEPTED_KEY)) > 0);

  win.dispatch("appinstalled", new win.CustomEvent("appinstalled"));
  assert.equal(controller.getState().installed, true);
  assert.equal(storage.getItem(pwa.INSTALLED_KEY), "1");
  assert.equal(doc._buttons.every((button) => button.hidden), true);
});

test("dismissing stores a decision and suppresses the next visit", () => {
  const now = 1_700_000_000_000;
  const first = createController({ now });
  first.controller.start();
  first.win.dispatch("beforeinstallprompt", makePromptEvent());
  assert.equal(first.controller.showPrompt(), true);
  first.controller.dismiss("later");
  assert.equal(first.controller.getState().promptVisible, false);
  assert.ok(Number(first.storage.getItem(pwa.DISMISS_KEY)) > now);

  const second = createController({ now, storage: Object.fromEntries(first.storage._values) });
  second.controller.start();
  second.win.dispatch("beforeinstallprompt", makePromptEvent());
  assert.equal(second.controller.showPrompt(), false);
});

test("unsupported browsers keep the button useful with manual instructions", async () => {
  const { controller, doc } = createController({
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/121.0"
  });
  controller.start();
  assert.equal(controller.getState().nativeAvailable, false);
  const result = await controller.install();
  assert.equal(result.status, "instructions");
  assert.equal(controller.getState().modalOpen, true);
  assert.equal(doc.body.classList.contains("debloat-pwa-modal-open"), true);
  controller.closeInstructions();
  assert.equal(controller.getState().modalOpen, false);
});

test("iOS without beforeinstallprompt shows Add to Home Screen guidance", async () => {
  const { controller } = createController({
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
    path: "/"
  });
  controller.start();
  assert.equal(controller.showPrompt(), true, "iOS public pages may offer the manual install suggestion");
  const result = await controller.install();
  assert.equal(result.status, "instructions");
  assert.equal(controller.getState().modalOpen, true);
});

test("no suggestion while a scan or other busy flow is active", () => {
  const { controller } = createController();
  controller.start();
  controller.setBusy(true);
  assert.equal(controller.showPrompt(), false);
  controller.setBusy(false);
  assert.equal(controller.showPrompt(), false, "no native prompt on a generic desktop browser");

  const scanning = createController({ path: "/scan.html" });
  scanning.controller.start();
  scanning.win.dispatch("beforeinstallprompt", makePromptEvent());
  assert.equal(scanning.controller.showPrompt(), false);
});

test("installation state is shared across pages through the same storage", () => {
  const storage = { [pwa.INSTALLED_KEY]: "1" };
  const page = createController({ path: "/account.html", storage });
  page.controller.start();
  assert.equal(page.controller.getState().installed, true);
  assert.equal(page.doc._buttons.every((button) => button.hidden), true);
});

test("pages load one shared module and no competing install handlers remain", () => {
  const index = read("index.html");
  const account = read("account.html");
  const results = read("results.html");
  const app = read("app.js");
  const sw = read("sw.js");

  assert.match(index, /data-debloat-install/);
  assert.match(account, /data-debloat-install/);
  assert.match(index, /pwa-install\.js/);
  assert.match(account, /pwa-install\.js/);
  assert.match(results, /pwa-install\.js/);
  assert.match(sw, /pwa-install\.js/);
  assert.match(sw, /debloat-v20/);

  assert.equal(/setupInstallAppButton/.test(app), false, "the old app.js installer must be removed");
  assert.equal((app.match(/addEventListener\("beforeinstallprompt"/g) || []).length, 0);
  assert.equal((results.match(/addEventListener\("beforeinstallprompt"/g) || []).length, 0);
  assert.equal((read("pwa-install.js").match(/addEventListener\("beforeinstallprompt"/g) || []).length, 1);
});

test("the versioned stylesheet requested by pages is precached for offline rendering", () => {
  const sw = read("sw.js");
  const links = ["index.html", "survey.html", "scan.html"].map((page) => {
    const html = read(page);
    const match = html.match(/href="(style-v2\.css\?v=[^"]+)"/);
    assert.ok(match, `${page} must link the versioned stylesheet`);
    return match[1];
  });
  for (const href of links.slice(1)) {
    assert.equal(href, links[0], "all pages must request the same versioned stylesheet URL so it is precached");
  }

  const assets = sw.match(/const ASSETS_TO_CACHE = \[([\s\S]*?)\];/);
  assert.ok(assets, "ASSETS_TO_CACHE must exist");
  assert.ok(assets[1].includes(`'/${links[0]}'`), "the service worker must precache the exact versioned stylesheet URL the pages request");
  assert.equal(/'\/style-v2\.css'/.test(assets[1]), false, "do not precache only the unversioned stylesheet path");

  assert.match(sw, /request\.mode === "navigate"|request\.mode === 'navigate'/);
  assert.match(sw, /caches\.match\(request, \{ ignoreSearch: true \}\)/, "offline fallback must ignore query versions so cached CSS can style versioned requests");
  assert.match(sw, /Response\.error\(\)/, "uncached offline asset requests must resolve to a network error response");
});

test("page install buttons are wired and use the native prompt", async () => {
  const { controller, doc, win } = createController();
  controller.start();
  const event = makePromptEvent("accepted");
  win.dispatch("beforeinstallprompt", event);

  const button = doc._buttons[0];
  assert.ok(button.listeners.click && button.listeners.click.length === 1, "the install button must have a click handler");
  button.dispatch("click", { preventDefault() {} });
  await Promise.resolve();
  assert.equal(event.promptCalled, true, "clicking the page button must call the native prompt");
  assert.equal(controller.getState().installed, false, "clicking must not claim installation before appinstalled");
});

test("page install buttons open manual guidance when no native prompt exists", () => {
  const { controller, doc } = createController({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/121.0" });
  controller.start();
  doc._buttons[1].dispatch("click", { preventDefault() {} });
  assert.equal(controller.getState().modalOpen, true);
});

test("an install event fired before the module boots is replayed", () => {
  const doc = createFakeDom(1);
  const win = createFakeWindow();
  const event = makePromptEvent();
  win.__debloatDeferredInstallPrompt = event;
  const controller = pwa.createInstaller({ win, doc, storage: createStorage() });
  controller.start();
  assert.equal(controller.getState().nativeAvailable, true);
  assert.equal(event.prevented, true);
  assert.equal(win.__debloatDeferredInstallPrompt, null);
});