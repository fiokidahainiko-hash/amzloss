import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  ALGORITHM_VERSION,
  MEASUREMENT_VERSION,
  SCAN_STAGES
} from "./guided-scan.mjs";

const read = (name) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

const scanHtml = read("scan.html");
const appJs = read("app.js");
const guidedJs = read("guided-scan.js");
const voiceJs = read("voice-coach.js");

/* ------------------------------------------------------------------ */
/* Static wiring checks                                               */
/* ------------------------------------------------------------------ */

test("scan page exposes Quick Scan, stop-voice and voice opt-out controls", () => {
  for (const id of [
    "scan-quick-actions", "quick-scan-btn", "prep-quick-controls",
    "prep-quick-scan", "prep-disable-voice", "prep-voice-stop", "voice-stop"
  ]) {
    assert.match(scanHtml, new RegExp(`id="${id}"`), `missing #${id}`);
  }
  assert.match(scanHtml, /Skip Guidance — Quick Scan/);
  assert.match(scanHtml, /Disable voice guidance for future scans/);
  assert.match(scanHtml, /class="scan-quick-actions" hidden/);
  assert.match(scanHtml, /class="prep-quick-controls" hidden/);
});

test("Quick Scan and stop-voice handlers are wired to the real scanner", () => {
  assert.match(appJs, /function cancelBrowserSpeech\(\)[\s\S]{0,160}window\.speechSynthesis\?\.cancel\(\)/);
  assert.match(appJs, /function handleQuickScanClick\(\)[\s\S]{0,260}quickScanMode = true;[\s\S]{0,260}stopVoiceGuidance\(\)/);
  assert.match(appJs, /function handleStopVoiceClick\(\)[\s\S]{0,120}stopVoiceGuidance\(\)/);
  assert.match(appJs, /prep-quick-scan[\s\S]{0,140}handleQuickScanClick/);
  assert.match(appJs, /quick-scan-btn[\s\S]{0,140}handleQuickScanClick/);
  assert.match(appJs, /prep-voice-stop[\s\S]{0,140}handleStopVoiceClick/);
  assert.match(appJs, /voice-stop[\s\S]{0,140}handleStopVoiceClick/);
  assert.match(appJs, /prep-disable-voice[\s\S]{0,140}handleVoicePreferenceChange/);
  // Quick Scan enters the genuine guided scanning engine after model setup.
  assert.match(appJs, /if \(quickScanMode\) \{[\s\S]{0,520}runtime\.quickScan = true;[\s\S]{0,260}beginGuidedScanning\(runtime\)/);
  // Voice cleanup on pagehide.
  assert.match(appJs, /addEventListener\("pagehide"[\s\S]{0,260}cancelBrowserSpeech\(\)/);
});

/* ------------------------------------------------------------------ */
/* Behavioral harness (real app.js, guided-scan.js, voice-coach.js)   */
/* ------------------------------------------------------------------ */

class FakeClassList {
  constructor() { this.values = new Set(); }
  add(...tokens) { tokens.forEach((token) => this.values.add(token)); }
  remove(...tokens) { tokens.forEach((token) => this.values.delete(token)); }
  contains(token) { return this.values.has(token); }
  toggle(token, force) {
    if (force === undefined) {
      if (this.values.has(token)) { this.values.delete(token); return false; }
      this.values.add(token);
      return true;
    }
    if (force) { this.values.add(token); return true; }
    this.values.delete(token);
    return false;
  }
}

function create2dContext() {
  const gradient = { addColorStop() {} };
  return {
    drawImage() {},
    getImageData() {
      return { data: new Uint8ClampedArray(50 * 50 * 4).fill(120), width: 50, height: 50 };
    },
    setTransform() {}, clearRect() {}, beginPath() {}, arc() {}, stroke() {}, fill() {},
    moveTo() {}, lineTo() {}, closePath() {}, fillText() {}, strokeText() {},
    strokeRect() {}, fillRect() {}, ellipse() {}, save() {}, restore() {},
    translate() {}, rotate() {}, scale() {}, setLineDash() {},
    bezierCurveTo() {}, quadraticCurveTo() {},
    createLinearGradient() { return gradient; },
    createRadialGradient() { return gradient; },
    measureText() { return { width: 0 }; }
  };
}

class FakeElement {
  constructor(id) {
    this.id = id;
    this.textContent = "";
    this.innerHTML = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.dataset = {};
    this.style = {};
    this.classList = new FakeClassList();
    this.listeners = new Map();
    this.attributes = new Map();
    this.offsetWidth = 0;
    this.width = id === "quality-canvas" ? 50 : 320;
    this.height = id === "quality-canvas" ? 50 : 480;
    this.readyState = 4;
    this.videoWidth = id === "camera-video" ? 640 : 0;
    this.videoHeight = id === "camera-video" ? 480 : 0;
    this.currentTime = 0;
    this.srcObject = null;
    this.muted = false;
    this.playsInline = false;
    this._context2d = null;
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  removeEventListener(type, listener) {
    const list = this.listeners.get(type);
    if (!list) return;
    this.listeners.set(type, list.filter((entry) => entry !== listener));
  }
  dispatch(type, event = {}) {
    const payload = {
      type, target: this, currentTarget: this,
      preventDefault() {}, stopPropagation() {},
      ...event
    };
    return [...(this.listeners.get(type) || [])].map((listener) => listener(payload));
  }
  click() { return this.dispatch("click"); }
  focus() {}
  blur() {}
  setAttribute(key, value) { this.attributes.set(key, String(value)); }
  getAttribute(key) { return this.attributes.get(key) ?? null; }
  removeAttribute(key) { this.attributes.delete(key); }
  appendChild() {}
  remove() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  closest() { return null; }
  getBoundingClientRect() {
    return { width: 320, height: 480, left: 0, top: 0, right: 320, bottom: 480 };
  }
  getContext() {
    if (!this._context2d) this._context2d = create2dContext();
    return this._context2d;
  }
  play() { return Promise.resolve(); }
  pause() {}
}

function createStorage(initial = {}) {
  const map = new Map(Object.entries(initial).map(([key, value]) => [key, String(value)]));
  return {
    getItem(key) { return map.has(String(key)) ? map.get(String(key)) : null; },
    setItem(key, value) { map.set(String(key), String(value)); },
    removeItem(key) { map.delete(String(key)); },
    clear() { map.clear(); },
    key(index) { return [...map.keys()][index] ?? null; },
    get length() { return map.size; }
  };
}

function createFakeTimers() {
  let nextId = 1;
  const timeouts = new Map();
  const intervals = new Map();
  return {
    timeouts,
    intervals,
    setTimeout(callback, ms) {
      const id = nextId++;
      timeouts.set(id, { callback, ms });
      return id;
    },
    clearTimeout(id) { timeouts.delete(id); },
    setInterval(callback, ms) {
      const id = nextId++;
      intervals.set(id, { callback, ms });
      return id;
    },
    clearInterval(id) { intervals.delete(id); }
  };
}

function createFakeSynth() {
  const voiceListeners = new Map();
  const synth = {
    paused: false,
    cancelCalls: 0,
    resumeCalls: 0,
    spoken: [],
    getVoices() { return []; },
    speak(utterance) {
      synth.spoken.push(String(utterance.text || ""));
      // Simulate a real browser completing the utterance and firing events.
      utterance.onstart?.();
      utterance.onend?.();
    },
    cancel() { synth.cancelCalls += 1; },
    resume() { synth.resumeCalls += 1; synth.paused = false; },
    addEventListener(type, listener) {
      if (!voiceListeners.has(type)) voiceListeners.set(type, []);
      voiceListeners.get(type).push(listener);
    },
    removeEventListener(type, listener) {
      const list = voiceListeners.get(type);
      if (list) voiceListeners.set(type, list.filter((entry) => entry !== listener));
    }
  };
  return synth;
}

class FakeUtterance {
  constructor(text) { this.text = text; this.rate = 1; this.pitch = 1; this.lang = "en-US"; }
}

function face({ yaw = 0, roll = 0, width = 0.4, cx = 0.5, cy = 0.5 } = {}) {
  const points = Array.from({ length: 478 }, () => ({ x: cx, y: cy, z: 0 }));
  const half = width / 2;
  points[10] = { x: cx, y: cy - 0.44, z: 0 };
  points[152] = { x: cx, y: cy + 0.44, z: 0 };
  points[234] = { x: cx - half, y: cy, z: 0 };
  points[454] = { x: cx + half, y: cy, z: 0 };
  points[33] = { x: cx - 0.3 * half, y: cy - 0.16, z: 0 };
  points[263] = { x: cx + 0.3 * half, y: cy - 0.16, z: 0 };
  points[1] = { x: cx + (yaw / 60) * half, y: cy + 0.16, z: 0 };
  points[172] = { x: cx - 0.8 * half, y: cy + 0.5, z: 0 };
  points[397] = { x: cx + 0.8 * half, y: cy + 0.5, z: 0 };
  points[61] = { x: cx - 0.3 * half, y: cy + 0.36, z: 0 };
  points[291] = { x: cx + 0.3 * half, y: cy + 0.36, z: 0 };
  points[105] = { x: cx - 0.47 * half, y: cy - 0.23, z: 0 };
  points[332] = { x: cx + 0.47 * half, y: cy - 0.23, z: 0 };
  if (roll) {
    const radians = (roll * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    for (const point of points) {
      const dx = point.x - cx;
      const dy = point.y - cy;
      point.x = cx + dx * cos - dy * sin;
      point.y = cy + dx * sin + dy * cos;
    }
  }
  return points;
}

function blendshapes(overrides = {}) {
  return [{
    categories: Object.entries({
      eyeBlinkLeft: 0,
      eyeBlinkRight: 0,
      mouthSmileLeft: 0,
      mouthSmileRight: 0,
      jawOpen: 0,
      ...overrides
    }).map(([categoryName, score]) => ({ categoryName, score }))
  }];
}

function detectionForStage(stageId, frameIndex) {
  let yaw = 0;
  if (stageId === "left") yaw = 18;
  if (stageId === "right") yaw = -18;
  let shapes = blendshapes();
  if (stageId === "blink") {
    if (frameIndex < 3) shapes = blendshapes({ eyeBlinkLeft: 0.04, eyeBlinkRight: 0.04 });
    else if (frameIndex < 6) shapes = blendshapes({ eyeBlinkLeft: 0.82, eyeBlinkRight: 0.78 });
    else shapes = blendshapes({ eyeBlinkLeft: 0.06, eyeBlinkRight: 0.05 });
  } else if (stageId === "smile") {
    shapes = frameIndex === 0
      ? blendshapes({ mouthSmileLeft: 0.08, mouthSmileRight: 0.08 })
      : blendshapes({ mouthSmileLeft: 0.72, mouthSmileRight: 0.68 });
  }
  return {
    faceLandmarks: [face({ yaw })],
    faceBlendshapes: shapes,
    facialTransformationMatrixes: []
  };
}

function createScanEnvironment({
  local = {},
  session = {},
  authUser = null,
  supabaseReady = false
} = {}) {
  const localStorage = createStorage(local);
  const sessionStorage = createStorage(session);
  const timers = createFakeTimers();
  const synth = createFakeSynth();

  const scanIds = [
    "camera-container", "camera-loading", "camera-video", "camera-warning",
    "complete-scan", "error-message", "face-overlay", "instruction-title",
    "liveness-instruction", "prep-cancel", "prep-countdown", "prep-disable-voice",
    "prep-overlay", "prep-quick-controls", "prep-quick-scan", "prep-ring-progress",
    "prep-start", "prep-status", "prep-title", "prep-voice-error",
    "prep-voice-error-text", "prep-voice-retry", "prep-voice-status",
    "prep-voice-stop", "qrcode", "quality-canvas", "quick-scan-btn",
    "scan-capture-flash", "scan-complete-loading", "scan-error-actions",
    "scan-feedback", "scan-quick-actions", "scan-replay", "scan-retry",
    "scan-stage-progress", "scan-status", "scan-step-label", "scan-title",
    "stage-retry", "stage-skip", "start-camera-btn", "voice-error",
    "voice-error-text", "voice-retry", "voice-status", "voice-stop",
    "prep-ring"
  ];
  const elements = new Map(scanIds.map((id) => [id, new FakeElement(id)]));
  for (const id of [
    "camera-container", "camera-loading", "camera-warning", "prep-overlay",
    "prep-quick-controls", "prep-voice-error", "scan-error-actions",
    "scan-quick-actions", "scan-complete-loading", "stage-retry", "stage-skip",
    "voice-error"
  ]) elements.get(id).hidden = true;
  elements.get("complete-scan").disabled = true;
  elements.get("prep-overlay").dataset.mode = "intro";
  const video = elements.get("camera-video");
  video.srcObject = null;
  video.readyState = 4;
  video.videoWidth = 640;
  video.videoHeight = 480;

  const documentListeners = new Map();
  const windowListeners = new Map();
  const document = new FakeElement("#document");
  document.body = new FakeElement("body");
  document.hidden = false;
  document.getElementById = (id) => elements.get(id) || null;
  document.querySelector = (selector) => selector === ".prep-ring" ? elements.get("prep-ring") : null;
  document.querySelectorAll = () => [];
  document.createElement = (tag) => new FakeElement(tag);
  document.addEventListener = (type, listener) => {
    if (!documentListeners.has(type)) documentListeners.set(type, []);
    documentListeners.get(type).push(listener);
  };
  document.removeEventListener = () => {};

  let clockNow = 1000;
  let currentDetection = { faceLandmarks: [], faceBlendshapes: [], facialTransformationMatrixes: [] };
  const rafQueue = new Map();
  let rafId = 0;
  let uuidCounter = 0;

  const tracks = [{
    stopped: false,
    addEventListener() {},
    stop() { this.stopped = true; }
  }];
  const stream = {
    getVideoTracks() { return tracks; },
    getTracks() { return tracks; }
  };

  const landmarker = {
    closed: false,
    detectForVideo() { return currentDetection; },
    close() { this.closed = true; }
  };
  const vision = {
    FilesetResolver: { forVisionTasks: async () => ({}) },
    FaceLandmarker: { createFromOptions: async () => landmarker }
  };

  const location = {
    href: "https://amzloss.com/scan.html",
    search: "",
    hostname: "amzloss.com",
    replaced: null,
    replace(url) { location.replaced = url; }
  };

  const sandbox = {
    console: { log() {}, warn() {}, info() {}, error: (...args) => console.error(...args) },
    document,
    localStorage,
    sessionStorage,
    navigator: { mediaDevices: { getUserMedia: async () => stream } },
    location,
    performance: { now: () => clockNow },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    confirm: () => true,
    crypto: { randomUUID: () => `test-scan-${++uuidCounter}` },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    requestAnimationFrame: (callback) => {
      const id = ++rafId;
      rafQueue.set(id, callback);
      return id;
    },
    cancelAnimationFrame: (id) => { rafQueue.delete(id); },
    speechSynthesis: synth,
    SpeechSynthesisUtterance: FakeUtterance,
    DebloatPWA: { setBusy() {} },
    __TEST_VISION__: vision,
    __setDetection(detection) { currentDetection = detection; },
    addEventListener(type, listener) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(listener);
    },
    removeEventListener(type, listener) {
      const list = windowListeners.get(type);
      if (list) windowListeners.set(type, list.filter((entry) => entry !== listener));
    }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;

  const authListeners = [];
  if (supabaseReady) {
    sandbox.DebloatSupabase = {
      isReady: () => true,
      getSession: async () => (authUser ? { user: authUser } : null),
      onAuthStateChange: (callback) => {
        authListeners.push(callback);
        return { data: { subscription: { unsubscribe() {} } } };
      },
      getClient: () => null
    };
  }

  const context = createContext(sandbox);
  const run = (code) => runInContext(code, context);
  run(guidedJs);
  run(voiceJs);
  const appSource = appJs.replace(
    "vision = await import(GUIDED_SCAN_CDN);",
    "vision = window.__TEST_VISION__;"
  );
  assert.notEqual(appSource, appJs, "test harness must stub the MediaPipe dynamic import");
  run(appSource);

  const value = (expression) => run(`(${expression})`);
  const flush = async (turns = 6) => {
    for (let index = 0; index < turns; index += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  const waitFor = async (predicate, message, attempts = 120) => {
    for (let index = 0; index < attempts; index += 1) {
      if (predicate()) return;
      await flush(1);
    }
    throw new Error(message);
  };
  const dispatchWindow = (type, event = {}) => {
    const payload = { type, preventDefault() {}, stopPropagation() {}, ...event };
    return [...(windowListeners.get(type) || [])].map((listener) => listener(payload));
  };
  const click = (id) => elements.get(id).click();
  const rafTick = () => {
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    clockNow += 50;
    video.currentTime += 0.05;
    for (const [, callback] of entries) callback();
  };
  const init = async () => {
    dispatchWindow("DOMContentLoaded");
    await flush(8);
  };
  const driveToCompletion = async () => {
    let lastStageId = null;
    let stageCount = 0;
    for (let index = 0; index < 400; index += 1) {
      if (localStorage.getItem("scanResults")) break;
      const state = value("guidedScanRuntime && guidedScanRuntime.state");
      if (!state) break;
      const stage = SCAN_STAGES[state.stageIndex];
      if (!stage) break;
      if (stage.id !== lastStageId) {
        lastStageId = stage.id;
        stageCount = 0;
      }
      sandbox.__setDetection(detectionForStage(stage.id, stageCount));
      stageCount += 1;
      rafTick();
      await flush(1);
    }
    await flush(8);
  };

  return {
    sandbox, document, elements, localStorage, sessionStorage, timers, synth,
    location, landmarker, tracks, context, run, value, flush, waitFor,
    dispatchWindow, click, rafTick, init, driveToCompletion,
    fireDocument(type, event = {}) {
      const payload = { type, preventDefault() {}, stopPropagation() {}, ...event };
      return [...(documentListeners.get(type) || [])].map((listener) => listener(payload));
    }
  };
}

/* ------------------------------------------------------------------ */
/* Returning-user detection and first-time defaults                   */
/* ------------------------------------------------------------------ */

test("prior scan markers and active sessions identify returning users, but survey handoff does not", async () => {
  const env = createScanEnvironment();
  await env.init();
  assert.equal(env.value("hasLocalPriorScanMarker()"), false);
  assert.equal(env.value("returningScanUser"), false);

  env.localStorage.setItem("debloatScanPending", "1");
  assert.equal(env.value("hasLocalPriorScanMarker()"), false, "first-time survey handoff must not count as returning");
  env.localStorage.removeItem("debloatScanPending");

  env.localStorage.setItem("scanResults", "{}");
  assert.equal(env.value("hasLocalPriorScanMarker()"), false);
  env.localStorage.setItem("scanResults", JSON.stringify({ scanId: "prior-scan" }));
  assert.equal(env.value("hasLocalPriorScanMarker()"), true);
  env.localStorage.removeItem("scanResults");

  env.localStorage.setItem("debloatPendingScanSaves", "[]");
  assert.equal(env.value("hasLocalPriorScanMarker()"), false);
  env.localStorage.setItem("debloatPendingScanSaves", JSON.stringify([{ clientScanId: "queued" }]));
  assert.equal(env.value("hasLocalPriorScanMarker()"), true);
  env.localStorage.removeItem("debloatPendingScanSaves");

  env.sessionStorage.setItem("debloatScanCompleted", "1");
  assert.equal(env.value("hasLocalPriorScanMarker()"), true);
  env.sessionStorage.removeItem("debloatScanCompleted");
  env.localStorage.setItem("debloatScanCompleted", "1");
  assert.equal(env.value("hasLocalPriorScanMarker()"), true);

  const signedIn = createScanEnvironment({ supabaseReady: true, authUser: { id: "user-1" } });
  await signedIn.init();
  assert.equal(signedIn.value("returningScanUser"), true);
  assert.equal(signedIn.value("hasLocalPriorScanMarker()"), false);
  assert.equal(signedIn.elements.get("prep-quick-controls").hidden, false);
  assert.equal(signedIn.elements.get("scan-quick-actions").hidden, false);
});

test("first-time and unauthenticated users keep the normal guided flow by default", async () => {
  const env = createScanEnvironment();
  await env.init();
  assert.equal(env.value("returningScanUser"), false);
  assert.equal(env.value("quickScanMode"), false);
  assert.equal(env.elements.get("prep-quick-controls").hidden, true);
  assert.equal(env.elements.get("scan-quick-actions").hidden, true);
  assert.equal(env.elements.get("prep-overlay").hidden, false);
  assert.match(env.elements.get("prep-status").textContent, /Review these five steps/);

  env.click("prep-start");
  await env.waitFor(
    () => env.value("guidedScanRuntime?.phase === 'verifying'"),
    "normal guided setup should wait for face verification"
  );
  assert.equal(env.synth.spoken.length > 0, true, "normal first run still initializes voice guidance");

  // A real face starts the long preparation briefing and countdown; it does
  // not jump straight into scanning.
  env.sandbox.__setDetection(detectionForStage("frontInitial", 0));
  env.rafTick();
  await env.flush(8);
  assert.equal(env.value("guidedScanRuntime?.phase"), "preparing");
  assert.equal(env.value("prepRuntime !== null"), true);
  assert.equal(env.elements.get("prep-overlay").hidden, false);
  assert.equal(env.elements.get("prep-overlay").dataset.mode, "counting");
  assert.equal(env.elements.get("prep-countdown").textContent, "15");
  assert.equal(env.timers.intervals.size, 1, "normal flow keeps the real 15-second countdown interval");
  assert.equal(env.localStorage.getItem("scanResults"), null);

  // Navigating away cleans up the interval, runtime and speech queue.
  const cancelsBefore = env.synth.cancelCalls;
  env.dispatchWindow("pagehide");
  assert.equal(env.value("prepRuntime"), null);
  assert.equal(env.value("guidedScanRuntime"), null);
  assert.equal(env.timers.intervals.size, 0);
  assert.ok(env.synth.cancelCalls > cancelsBefore, "pagehide must cancel browser speech");
});

/* ------------------------------------------------------------------ */
/* Quick Scan behavior                                                */
/* ------------------------------------------------------------------ */

test("Quick Scan cancels speech, skips briefing/countdown and completes with valid measurements", async () => {
  const env = createScanEnvironment({
    local: { debloatScanCompleted: "1", userProfile: JSON.stringify({ primaryGoal: "Defined Jawline" }) }
  });
  await env.init();
  assert.equal(env.value("returningScanUser"), true);
  assert.equal(env.elements.get("prep-quick-controls").hidden, false);
  assert.equal(env.elements.get("scan-quick-actions").hidden, false);
  assert.match(env.elements.get("prep-status").textContent, /Welcome back/);

  const cancelsBefore = env.synth.cancelCalls;
  const clickResults = env.click("prep-quick-scan");
  // Speech is cancelled synchronously inside the click gesture, before any await.
  assert.ok(env.synth.cancelCalls > cancelsBefore, "Quick Scan must cancel browser speech immediately");
  const quickClick = clickResults.find((result) => result && typeof result.then === "function");
  assert.ok(quickClick, "Quick Scan handler should be async");
  await quickClick;
  await env.waitFor(
    () => env.value("guidedScanRuntime?.phase === 'scanning'"),
    "Quick Scan should enter real scanning"
  );

  assert.equal(env.value("quickScanMode"), true);
  assert.equal(env.value("voiceMutedForRun"), true);
  assert.equal(env.value("guidedScanRuntime?.quickScan"), true);
  assert.equal(env.value("prepRuntime"), null);
  assert.equal(env.elements.get("prep-overlay").hidden, true);
  assert.equal(env.timers.intervals.size, 0, "Quick Scan must not start the preparation countdown");
  assert.equal(env.synth.spoken.length, 0, "Quick Scan must not speak the tutorial or confirmation");
  assert.equal(env.localStorage.getItem("scanResults"), null);
  assert.equal(env.elements.get("complete-scan").disabled, true);

  // Drive the genuine six-stage capture engine with synthetic landmarks.
  await env.driveToCompletion();

  const raw = env.localStorage.getItem("scanResults");
  assert.ok(raw, "a completed scan must persist results");
  const results = JSON.parse(raw);
  assert.equal(results.validationStatus, "valid");
  assert.equal(results.algorithmVersion, ALGORITHM_VERSION);
  assert.equal(results.measurementVersion, MEASUREMENT_VERSION);
  assert.equal(results.measurementVersion, "3.1.0");
  assert.ok(results.acceptedFrameCount >= 24, "both frontal captures need real accepted frames");
  assert.equal(results.validation.neutralFrontalCaptured, true);
  assert.equal(results.validation.captureComplete, true);
  assert.deepEqual(results.validation.missingStages, []);
  assert.ok(results.measurements && Number.isFinite(results.measurements.cheekWidth));
  assert.ok(Number.isFinite(results.measurements.jawWidth));
  assert.ok(Number.isFinite(results.ratios.faceLengthToCheekWidth));
  assert.ok(Number.isFinite(results.ratios.jawToCheekWidth));
  assert.ok(Number.isFinite(results.asymmetry.zonePercent.eyes));
  assert.ok(results.frameStats.accepted > 0);
  assert.ok(results.repeatability && results.repeatability.available === true);
  assert.equal(env.synth.spoken.length, 0, "Quick Scan must stay silent through completion");
  assert.equal(env.elements.get("complete-scan").disabled, false);
  assert.equal(env.localStorage.getItem("debloatScanCompleted"), "1");
  assert.equal(env.elements.get("prep-quick-controls").hidden, false);
});

test("Quick Scan keeps incomplete sessions honestly marked incomplete and stop-voice works", async () => {
  const env = createScanEnvironment({ local: { debloatScanCompleted: "1" } });
  await env.init();

  // Stop voice is available outside Quick Scan too and cancels speech right away.
  const cancelsBefore = env.synth.cancelCalls;
  env.click("prep-voice-stop");
  assert.ok(env.synth.cancelCalls > cancelsBefore);
  assert.equal(env.value("voiceMutedForRun"), true);
  assert.equal(env.elements.get("voice-status").textContent, "Voice stopped");
  assert.equal(env.elements.get("prep-voice-status").textContent, "Voice stopped");

  // The persisted opt-out preference is honored and stored.
  const checkbox = env.elements.get("prep-disable-voice");
  checkbox.checked = true;
  checkbox.dispatch("change", { target: checkbox });
  assert.equal(env.localStorage.getItem("debloatDisableVoiceGuidance"), "1");
  assert.equal(env.value("voicePreferenceDisabled()"), true);

  const clickResults = env.click("quick-scan-btn");
  const quickClick = clickResults.find((result) => result && typeof result.then === "function");
  await quickClick;
  await env.waitFor(
    () => env.value("guidedScanRuntime?.phase === 'scanning'"),
    "Quick Scan from the page action should enter scanning"
  );
  assert.equal(env.localStorage.getItem("scanResults"), null);
  assert.equal(env.elements.get("complete-scan").disabled, true);

  // Finishing with no accepted captures must not fake a valid scan.
  env.run("finishGuidedScan(guidedScanRuntime.state);");
  await env.flush(8);
  const results = JSON.parse(env.localStorage.getItem("scanResults"));
  assert.equal(results.validationStatus, "incomplete");
  assert.equal(results.acceptedFrameCount, 0);
  assert.equal(results.validation.neutralFrontalCaptured, false);
  assert.equal(env.elements.get("complete-scan").disabled, true);
  assert.match(env.elements.get("scan-status").textContent, /Capture incomplete|not produced|incomplete/i);
  assert.equal(env.synth.spoken.length, 0);
});
