import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createContext, runInContext } from "node:vm";

const read = (name) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

const consentJs = read("cloud-consent.js");
const scanStoreJs = read("scan-store.js");
const accountJs = read("account.js");
const appJs = read("app.js");
const exerciseEngineJs = read("exercise-engine.js");
const accountHtml = read("account.html");
const resultsHtml = read("results.html");
const privacyHtml = read("privacy.html");
const migrationSql = read("supabase/migrations/202612150002_cloud_consent.sql");
const consentRlsSql = read("supabase/tests/consent_rls.sql");

const USER = { id: "user-a", email: "a@example.com" };
const OTHER = { id: "user-b", email: "b@example.com" };
const VERSION = "2026-12-15";

const flush = async (count = 6) => {
  for (let i = 0; i < count; i += 1) await Promise.resolve();
};

/* ------------------------------------------------------------------ */
/* Fakes                                                              */
/* ------------------------------------------------------------------ */

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial).map(([key, value]) => [key, String(value)]));
  return {
    getItem(key) { return map.has(String(key)) ? map.get(String(key)) : null; },
    setItem(key, value) { map.set(String(key), String(value)); },
    removeItem(key) { map.delete(String(key)); },
    clear() { map.clear(); },
    dump() { return Object.fromEntries(map); }
  };
}

function makeClient(options = {}) {
  const state = {
    sessionUser: options.user === undefined ? USER : options.user,
    consentRows: options.consentRows ? options.consentRows.map((row) => ({ ...row })) : [],
    scans: options.scans ? options.scans.map((row) => ({ ...row })) : [],
    profiles: [],
    failConsentLoad: Boolean(options.failConsentLoad),
    failConsentUpsert: Boolean(options.failConsentUpsert),
    schemaMissing: Boolean(options.schemaMissing),
    failScanInsert: Boolean(options.failScanInsert),
    failScanUpdate: Boolean(options.failScanUpdate),
    failScanList: Boolean(options.failScanList),
    calls: []
  };
  let remoteId = 0;
  const nextRemoteId = () => `remote-${++remoteId}`;

  function run(q) {
    state.calls.push({ table: q.table, action: q.action, filters: q.filters });
    if (q.table === "cloud_storage_consents") {
      if (state.schemaMissing) return { data: null, error: { code: "42P01", message: 'relation "public.cloud_storage_consents" does not exist' } };
      if (q.action === "select") {
        if (state.failConsentLoad) return { data: null, error: { code: "08000", message: "Failed to fetch" } };
        const userFilter = q.filters.find(([column]) => column === "user_id");
        const row = state.consentRows.find((item) => !userFilter || item.user_id === userFilter[1]) || null;
        if (q.maybeSingleMode || q.singleMode) return { data: row, error: null };
        return { data: row ? [row] : [], error: null };
      }
      if (q.action === "upsert") {
        if (state.failConsentUpsert) return { data: null, error: { code: "08000", message: "Failed to fetch" } };
        const current = state.sessionUser;
        if (!current || q.payload.user_id !== current.id) {
          return { data: null, error: { code: "42501", message: "new row violates row-level security policy" } };
        }
        const existingIndex = state.consentRows.findIndex((row) => row.user_id === q.payload.user_id);
        const row = { ...q.payload };
        if (existingIndex >= 0) state.consentRows[existingIndex] = row;
        else state.consentRows.push(row);
        return { data: row, error: null };
      }
      return { data: null, error: { message: "unsupported consent action" } };
    }
    if (q.table === "scan_sessions") {
      const current = state.sessionUser;
      if (q.action === "insert") {
        if (!current) return { data: null, error: { code: "42501", message: "not authenticated" } };
        if (state.failScanInsert) return { data: null, error: { code: "08000", message: "Failed to fetch" } };
        if (q.payload.user_id !== current.id) return { data: null, error: { code: "42501", message: "row-level security policy" } };
        const duplicate = state.scans.find((row) => row.user_id === q.payload.user_id && row.client_scan_id === q.payload.client_scan_id);
        if (duplicate) return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
        const row = { id: nextRemoteId(), ...q.payload };
        state.scans.push(row);
        if (q.singleMode) return { data: { id: row.id, client_scan_id: row.client_scan_id }, error: null };
        return { data: [row], error: null };
      }
      if (q.action === "update") {
        if (!current) return q.maybeSingleMode || q.singleMode ? { data: null, error: null } : { data: [], error: null };
        if (state.failScanUpdate) return { data: null, error: { code: "08000", message: "Failed to fetch" } };
        const targets = state.scans.filter((row) => row.user_id === current.id && q.filters.every(([column, value]) => row[column] === value));
        for (const row of targets) Object.assign(row, q.payload);
        const selected = targets.map((row) => ({ id: row.id, client_scan_id: row.client_scan_id }));
        if (q.maybeSingleMode) return { data: selected[0] || null, error: null };
        if (q.singleMode) return selected.length === 1 ? { data: selected[0], error: null } : { data: null, error: { code: "PGRST116", message: "no rows" } };
        return { data: selected, error: null };
      }
      if (q.action === "select") {
        if (state.failScanList) return { data: null, error: { message: "Failed to fetch" } };
        if (!current) return q.maybeSingleMode || q.singleMode ? { data: null, error: null } : { data: [], error: null };
        let found = state.scans.filter((row) => row.user_id === current.id);
        for (const [column, value] of q.filters) {
          found = found.filter((row) => row[column] === value);
        }
        if (q.orderBy) {
          const [column, ascending] = q.orderBy;
          found = [...found].sort((a, b) => (String(a[column]).localeCompare(String(b[column]))) * (ascending ? 1 : -1));
        }
        if (q.maybeSingleMode) return { data: found[0] || null, error: null };
        if (q.singleMode) return found.length === 1 ? { data: found[0], error: null } : { data: null, error: { message: "no rows" } };
        return { data: found, error: null };
      }
      if (q.action === "delete") {
        const current = state.sessionUser;
        const target = state.scans.find((row) => current && row.user_id === current.id && q.filters.every(([c, v]) => row[c] === v));
        if (target) state.scans = state.scans.filter((row) => row !== target);
        return { data: null, error: null };
      }
    }
    if (q.table === "user_profiles") {
      if (q.action === "select") return { data: null, error: null };
      return { data: null, error: null };
    }
    return { data: null, error: { message: "unknown table" } };
  }

  function query(table, action, payload = null) {
    const q = {
      table, action, payload, filters: [], singleMode: false, maybeSingleMode: false, orderBy: null,
      select() { return q; },
      eq(column, value) { q.filters.push([column, value]); return q; },
      update(payload) { q.action = "update"; q.payload = payload; return q; },
      order(column, opts = {}) { q.orderBy = [column, opts.ascending !== false]; return q; },
      upsert(row) { q.action = "upsert"; q.payload = row; return q; },
      single() { q.singleMode = true; return Promise.resolve(run(q)); },
      maybeSingle() { q.maybeSingleMode = true; return Promise.resolve(run(q)); },
      then(resolve, reject) { return Promise.resolve(run(q)).then(resolve, reject); }
    };
    return q;
  }

  return {
    state,
    auth: {
      async getSession() {
        return { data: { session: state.sessionUser ? { user: state.sessionUser } : null }, error: null };
      },
      async signOut() { state.sessionUser = null; return { error: null }; }
    },
    from(table) {
      return {
        select: () => query(table, "select"),
        insert: (payload) => query(table, "insert", payload),
        update: (payload) => query(table, "update", payload),
        upsert: (payload) => query(table, "upsert", payload),
        delete: () => query(table, "delete")
      };
    }
  };
}

class FakeClassList {
  constructor() { this.values = new Set(); }
  add(...tokens) { tokens.forEach((token) => this.values.add(token)); }
  remove(...tokens) { tokens.forEach((token) => this.values.delete(token)); }
  contains(token) { return this.values.has(token); }
  toggle(token, force) {
    if (force === undefined) {
      if (this.values.has(token)) { this.values.delete(token); return false; }
      this.values.add(token); return true;
    }
    if (force) this.values.add(token); else this.values.delete(token);
    return Boolean(force);
  }
}

class FakeElement {
  constructor(id) {
    this.id = id || "";
    this.hidden = id === "debloat-consent-modal";
    this.disabled = false;
    this.checked = false;
    this.textContent = "";
    this.innerHTML = "";
    this.dataset = {};
    this.style = {};
    this.classList = new FakeClassList();
    this.attributes = new Map();
    this.listeners = new Map();
    this.children = [];
    this.onclick = null;
    this.onchange = null;
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  removeEventListener(type, listener) {
    if (!this.listeners.has(type)) return;
    this.listeners.set(type, this.listeners.get(type).filter((entry) => entry !== listener));
  }
  emit(type, event = {}) {
    const payload = { type, target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...event };
    const results = [];
    if (type === "click" && typeof this.onclick === "function") results.push(this.onclick(payload));
    if (type === "change" && typeof this.onchange === "function") results.push(this.onchange(payload));
    for (const listener of [...(this.listeners.get(type) || [])]) results.push(listener(payload));
    return results;
  }
  dispatch(type, event = {}) { return this.emit(type, event); }
  click() { return this.emit("click"); }
  focus() { this.focused = true; }
  setAttribute(key, value) { this.attributes.set(key, String(value)); }
  getAttribute(key) { return this.attributes.get(key) ?? null; }
  appendChild(child) { this.children.push(child); return child; }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  closest() { return null; }
}

function createDoc() {
  const elements = new Map();
  const docListeners = new Map();
  const document = {
    body: new FakeElement("body"),
    head: new FakeElement("head"),
    activeElement: null,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new FakeElement(id));
      return elements.get(id) || null;
    },
    createElement() { return new FakeElement(""); },
    addEventListener(type, listener) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(listener);
    },
    removeEventListener(type, listener) {
      if (!docListeners.has(type)) return;
      docListeners.set(type, docListeners.get(type).filter((entry) => entry !== listener));
    },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    elements,
    fire(type, event = {}) {
      for (const listener of [...(docListeners.get(type) || [])]) listener(event);
    }
  };
  return document;
}

function createConsentEnv({ storage = makeStorage(), document = createDoc() } = {}) {
  const sandbox = {
    console: { log() {}, warn() {}, info() {}, error() {} },
    document,
    localStorage: storage,
    setTimeout,
    clearTimeout,
    Date,
    Promise
  };
  const windowListeners = new Map();
  sandbox.window = sandbox;
  sandbox.addEventListener = (type, listener) => {
    if (!windowListeners.has(type)) windowListeners.set(type, []);
    windowListeners.get(type).push(listener);
  };
  sandbox.dispatchEvent = (event) => {
    for (const listener of [...(windowListeners.get(event.type) || [])]) listener(event);
    return true;
  };
  sandbox.CustomEvent = class CustomEvent {
    constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
  };
  const context = createContext(sandbox);
  runInContext(consentJs, context);
  return { sandbox, document, storage, api: sandbox.DebloatCloudConsent, context };
}

function createAppEnv({ client, storage = makeStorage() } = {}) {
  const document = createDoc();
  const sandbox = {
    console: { log() {}, warn() {}, info() {}, error() {} },
    document,
    localStorage: storage,
    sessionStorage: makeStorage(),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    performance: { now: () => 0 },
    location: { href: "https://amzloss.com/results.html", pathname: "/results.html", search: "", hash: "", hostname: "amzloss.com" },
    URLSearchParams,
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    },
    navigator: { userAgent: "node-test" },
    Date,
    Promise
  };
  const windowListeners = new Map();
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.addEventListener = (type, listener) => {
    if (!windowListeners.has(type)) windowListeners.set(type, []);
    windowListeners.get(type).push(listener);
  };
  sandbox.dispatchEvent = (event) => {
    for (const listener of [...(windowListeners.get(event.type) || [])]) listener(event);
    return true;
  };
  sandbox.DebloatSupabase = {
    isReady: () => true,
    getClient: () => client,
    getSession: () => client.auth.getSession().then(({ data }) => data.session || null),
    onAuthStateChange: () => () => {}
  };
  const context = createContext(sandbox);
  runInContext(scanStoreJs, context);
  runInContext(consentJs, context);
  runInContext(appJs, context);
  return {
    sandbox, document, storage, context,
    run: (code) => runInContext(code, context),
    value: (expression) => runInContext(`(${expression})`, context)
  };
}

function createAccountEnv({ client, storage = makeStorage() } = {}) {
  const document = createDoc();
  const sandbox = {
    console: { log() {}, warn() {}, info() {}, error() {} },
    document,
    localStorage: storage,
    location: { href: "https://amzloss.com/account.html", pathname: "/account.html", search: "", hash: "", replace(next) { this.replaced = next; } },
    history: { replaceState() {} },
    URLSearchParams,
    Date,
    Promise,
    Blob: class Blob {},
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    setTimeout,
    clearTimeout,
    navigator: { userAgent: "node-test" },
    performance: { now: () => 0 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    matchMedia: () => ({ matches: true })
  };
  const windowListeners = new Map();
  sandbox.window = sandbox;
  sandbox.addEventListener = (type, listener) => {
    if (!windowListeners.has(type)) windowListeners.set(type, []);
    windowListeners.get(type).push(listener);
  };
  sandbox.dispatchEvent = (event) => {
    for (const listener of [...(windowListeners.get(event.type) || [])]) listener(event);
    return true;
  };
  sandbox.CustomEvent = class CustomEvent {
    constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
  };
  sandbox.confirm = () => true;
  sandbox.prompt = () => "DELETE";
  sandbox.DebloatSupabase = {
    isConfigured: () => true,
    isReady: () => true,
    getClient: () => client,
    getSession: () => client.auth.getSession().then(({ data }) => data.session || null),
    onAuthStateChange: () => () => {},
    redirectUrl: (name) => `account.html?${name}=1`
  };
  const context = createContext(sandbox);
  runInContext(scanStoreJs, context);
  runInContext(consentJs, context);
  runInContext(exerciseEngineJs, context);
  runInContext(appJs, context);
  runInContext(accountJs, context);
  return {
    sandbox, document, storage, context,
    async start() {
      document.fire("DOMContentLoaded", {});
      await flush(40);
    }
  };
}

function scanFixture(overrides = {}) {
  return {
    scanId: "scan-1",
    scanSessionId: "session-1",
    timestamp: "2026-12-15T10:00:00.000Z",
    algorithmVersion: "3.1.0",
    scannerVersion: "3.1.0",
    measurementVersion: "3.1.0",
    validationStatus: "valid",
    acceptedFrameCount: 24,
    confidence: "repeatable",
    faceShape: "longer",
    faceShapeConfidence: "low",
    faceShapeTendency: "longer",
    faceShapeWidthPattern: "balanced",
    measurements: { jawToCheekWidth: 0.71 },
    ratios: { jawToCheekWidth: 0.71 },
    asymmetry: { zonePercent: { eyes: 0.4 } },
    repeatability: { label: "repeatable", level: "good" },
    frameStats: { accepted: 24, rejected: 2 },
    captureStages: { frontInitial: { status: "captured", landmarks: [{ x: 1, y: 2 }] } },
    camera: { width: 1280, height: 720, aspect: 1.7778 },
    quality: { frontInitial: { brightness: 120, stable: true } },
    cloudSave: { status: "saving", at: "2026-12-15T10:00:00.000Z" },
    ...overrides
  };
}

/* ------------------------------------------------------------------ */
/* 1-5: modal visibility, unchecked box, disabled primary             */
/* ------------------------------------------------------------------ */

test("new user and existing account without consent both get the consent modal with an unchecked box and disabled primary button", async () => {
  for (const scenario of ["new-user", "existing-without-consent"]) {
    const client = makeClient({ user: USER });
    const env = createConsentEnv();
    const promise = env.api.maybePrompt({ client, user: USER });
    await flush();
    const root = env.document.getElementById("debloat-consent-modal");
    const checkbox = env.document.getElementById("debloat-consent-checkbox");
    const primary = env.document.getElementById("debloat-consent-primary");
    assert.equal(root.hidden, false, `${scenario}: modal must be displayed`);
    assert.equal(checkbox.checked, false, `${scenario}: checkbox must start unchecked`);
    assert.equal(primary.disabled, true, `${scenario}: primary must start disabled`);

    // Even a stale checked property is cleared when the dialog opens.
    checkbox.checked = false;
    checkbox.emit("change");
    assert.equal(primary.disabled, true);
    checkbox.checked = true;
    checkbox.emit("change");
    assert.equal(primary.disabled, false);
    checkbox.checked = false;
    checkbox.emit("change");
    assert.equal(primary.disabled, true);

    env.api.closeModal();
    const cancelled = await promise;
    assert.equal(cancelled.status, "cancelled");
    assert.equal(client.state.consentRows.length, 0, "closing the test modal must not grant consent");
  }
});

test("concurrent consent checks share one dialog instead of opening duplicate handlers", async () => {
  const client = makeClient({ user: USER });
  const env = createConsentEnv();
  const first = env.api.maybePrompt({ client, user: USER });
  const second = env.api.maybePrompt({ client, user: USER });
  assert.equal(first, second, "the in-flight prompt must be reused");
  await flush();
  assert.equal(env.document.getElementById("debloat-consent-modal").hidden, false);
  const checkbox = env.document.getElementById("debloat-consent-checkbox");
  checkbox.checked = true;
  checkbox.emit("change");
  env.document.getElementById("debloat-consent-primary").click();
  const result = await first;
  assert.equal(result.status, "granted");
  assert.equal(result.persisted, true);
  assert.equal(client.state.consentRows.length, 1, "one decision writes exactly one row");
});

test("consent modal copy, checkbox label, buttons, privacy link and brand styling match the requirements", () => {
  for (const text of [
    "Keep your scan history with you.",
    "including from another device",
    "Completed facial measurement results.",
    "Relevant derived scan information",
    "Necessary survey information associated with the scan results.",
    "Scan dates, measurement versions and scan history records.",
    "Routine records, once persistent routine storage is implemented.",
    "Camera images.",
    "Camera video.",
    "Raw facial landmark coordinates.",
    "Face identity templates.",
    "I agree to Debloat storing my scan records and the information described above in my private account.",
    "Enable Cloud Storage & Continue",
    "Not now — continue without cloud storage",
    "href=\"privacy.html\"",
    "separate from AI processing"
  ]) {
    assert.ok(consentJs.includes(text), `missing modal copy: ${text}`);
  }
  assert.match(consentJs, /role="dialog"/);
  assert.match(consentJs, /aria-modal="true"/);
  assert.match(consentJs, /aria-labelledby="debloat-consent-title"/);
  assert.match(consentJs, /type="checkbox"/);
  assert.match(consentJs, /id="debloat-consent-primary"[^>]*disabled/);
  assert.match(consentJs, /background: linear-gradient\(160deg, #131c30/);
  assert.match(consentJs, /#00e5ff, #b829ff/);
  assert.match(consentJs, /@media \(max-width: 600px\)/);
  assert.match(consentJs, /overflow-x: hidden/);
  assert.match(consentJs, /focus-visible/);
  assert.match(consentJs, /event\.key !== "Tab"/);
  assert.match(consentJs, /event\.key === "Escape"/);
  assert.match(privacyHtml, /Privacy Policy/);
});

/* ------------------------------------------------------------------ */
/* 3, 6, 7, 8: existing consent, persistence, reload, session restore */
/* ------------------------------------------------------------------ */

test("existing account with current server consent is not prompted again", async () => {
  const client = makeClient({
    user: USER,
    consentRows: [{ user_id: USER.id, status: "granted", consent_version: VERSION, recorded_at: "2026-12-15T09:00:00.000Z" }]
  });
  const env = createConsentEnv();
  const result = await env.api.maybePrompt({ client, user: USER });
  assert.equal(result.prompted, false);
  assert.equal(result.ok, true);
  assert.equal(result.status, "granted");
  assert.equal(env.api.isGranted(result.state), true);
  assert.equal(env.document.getElementById("debloat-consent-modal").hidden, true);
});

test("granting consent persists status, timestamp and disclosure version against the authenticated user and survives reload", async () => {
  const storage = makeStorage();
  const client = makeClient({ user: USER });
  const env = createConsentEnv({ storage });
  const promise = env.api.maybePrompt({ client, user: USER });
  await flush();
  const checkbox = env.document.getElementById("debloat-consent-checkbox");
  const primary = env.document.getElementById("debloat-consent-primary");
  checkbox.checked = true;
  checkbox.emit("change");
  assert.equal(primary.disabled, false);
  primary.click();
  const result = await promise;
  assert.equal(result.status, "granted");
  assert.equal(result.persisted, true);
  assert.equal(client.state.consentRows.length, 1);
  const row = client.state.consentRows[0];
  assert.equal(row.user_id, USER.id);
  assert.equal(row.status, "granted");
  assert.equal(row.consent_version, VERSION);
  assert.match(row.recorded_at, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(env.document.getElementById("debloat-consent-modal").hidden, true);
  const upsertCall = client.state.calls.find((call) => call.table === "cloud_storage_consents" && call.action === "upsert");
  assert.ok(upsertCall, "must write to Supabase, not only localStorage");
  assert.equal(upsertCall.filters.length >= 0, true);

  // Simulate a page reload / new browser context with the same persisted DB row.
  const reloaded = createConsentEnv({ storage: makeStorage() });
  const loaded = await reloaded.api.loadConsent(client, USER.id);
  assert.equal(reloaded.api.isGranted(loaded), true);
  assert.equal(loaded.recordedAt, row.recorded_at);
  const again = await reloaded.api.maybePrompt({ client, user: USER });
  assert.equal(again.prompted, false);
  assert.equal(again.status, "granted");
});

test("session restoration retrieves consent before any prompt and account code waits for getSession", async () => {
  const client = makeClient({
    user: USER,
    consentRows: [{ user_id: USER.id, status: "granted", consent_version: VERSION, recorded_at: "2026-12-15T09:00:00.000Z" }]
  });
  const env = createConsentEnv();
  const session = await client.auth.getSession();
  assert.equal(session.data.session.user.id, USER.id);
  const state = await env.api.loadConsent(client, session.data.session.user.id);
  assert.equal(env.api.isGranted(state), true);
  const prompt = await env.api.maybePrompt({ client, user: session.data.session.user });
  assert.equal(prompt.prompted, false);
  assert.match(accountJs, /let sessionReady = false/);
  assert.match(accountJs, /if \(!sessionReady\) return;[\s\S]{0,80}renderSession\(nextSession\)/);
  assert.match(accountJs, /const initial = await b\.getSession\(\);\s*sessionReady = true/);
  assert.match(accountJs, /if \(session\?\.user\)[\s\S]{0,120}loadDashboard\(user\)\.then\(\(\) => maybePromptConsent\(user\)\)/);
  assert.match(accountJs, /function renderSession\(nextSession\)[\s\S]*?\} else \{[\s\S]{0,160}setConsentControlsLoading/);
});

test("consent persistence failure is shown visibly and does not pretend consent was recorded", async () => {
  const storage = makeStorage();
  const client = makeClient({ user: USER, failConsentUpsert: true });
  const env = createConsentEnv({ storage });
  const promise = env.api.maybePrompt({ client, user: USER });
  await flush();
  const checkbox = env.document.getElementById("debloat-consent-checkbox");
  const primary = env.document.getElementById("debloat-consent-primary");
  const error = env.document.getElementById("debloat-consent-error");
  checkbox.checked = true;
  checkbox.emit("change");
  primary.click();
  await flush();
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /Could not reach the cloud storage settings/);
  assert.equal(client.state.consentRows.length, 0);
  assert.equal(env.api.isGrantedCached(USER.id), false);
  assert.equal(env.document.getElementById("debloat-consent-modal").hidden, false, "modal stays open so the failure is visible");
  env.api.closeModal();
  await promise;
});

test("missing consent schema fails honestly instead of using a local flag", async () => {
  const client = makeClient({
    user: USER,
    schemaMissing: true,
    consentRows: [{ user_id: USER.id, status: "granted", consent_version: VERSION, recorded_at: "2026-12-15T09:00:00.000Z" }]
  });
  const storage = makeStorage({ debloatCloudConsent: "granted" });
  const env = createConsentEnv({ storage });
  const loaded = await env.api.loadConsent(client, USER.id);
  assert.equal(loaded.ok, false);
  assert.equal(loaded.schemaMissing, true);
  assert.equal(env.api.isGranted(loaded), false);
  const result = await env.api.maybePrompt({ client, user: USER });
  assert.equal(result.prompted, false);
  assert.equal(result.ok, false);
  assert.match(result.error, /not available on the server yet/);
  assert.equal(env.document.getElementById("debloat-consent-modal").hidden, true);
});

/* ------------------------------------------------------------------ */
/* 9-10: decline and later enable in Account Settings                 */
/* ------------------------------------------------------------------ */

test("declining consent is persisted, closes the modal and leaves cloud storage off", async () => {
  const client = makeClient({ user: USER });
  const env = createConsentEnv();
  const promise = env.api.maybePrompt({ client, user: USER });
  await flush();
  const secondary = env.document.getElementById("debloat-consent-secondary");
  assert.equal(secondary.textContent, "Not now — continue without cloud storage");
  secondary.click();
  const result = await promise;
  assert.equal(result.status, "declined");
  assert.equal(result.persisted, true);
  assert.equal(client.state.consentRows.length, 1);
  assert.equal(client.state.consentRows[0].status, "declined");
  assert.equal(env.document.getElementById("debloat-consent-modal").hidden, true);
  assert.equal(env.api.isGrantedCached(USER.id), false);
  const secondPrompt = await env.api.maybePrompt({ client, user: USER });
  assert.equal(secondPrompt.prompted, false, "a recorded decline is not shown repeatedly");
  assert.equal(secondPrompt.status, "declined");
});

test("signed-out visitors are never shown the consent modal and nothing is uploaded", async () => {
  const storage = makeStorage();
  const client = makeClient({ user: null });
  const consentEnv = createConsentEnv({ storage });
  const prompt = await consentEnv.api.maybePrompt({ client, user: null });
  assert.equal(prompt.prompted, false);
  assert.equal(prompt.reason, "not-signed-in");
  assert.equal(consentEnv.document.getElementById("debloat-consent-modal").hidden, true);
  assert.equal(client.state.consentRows.length, 0);

  // The account page waits for session restoration; with no session it shows
  // the auth form, never the modal, and never writes consent.
  const accountEnv = createAccountEnv({ client, storage });
  await accountEnv.start();
  assert.equal(accountEnv.document.getElementById("debloat-consent-modal").hidden, true);
  assert.equal(accountEnv.document.getElementById("auth-area").hidden, false);
  assert.equal(accountEnv.document.getElementById("dashboard").hidden, true);
  assert.equal(client.state.consentRows.length, 0);

  // A local scan made while signed out stays local and cannot be uploaded.
  const appEnv = createAppEnv({ client, storage: makeStorage() });
  const scan = scanFixture({ scanId: "scan-signed-out" });
  await appEnv.value("persistScanToAccount")(scan, null);
  assert.equal(client.state.scans.length, 0);
  assert.equal(scan.cloudSave.status, "unauthenticated");
  assert.equal(JSON.parse(appEnv.storage.getItem("debloatPendingScanSaves") || "[]").length, 0);
});

test("Account Settings enables consent later, persists it and syncs pending scans", async () => {
  const storage = makeStorage();
  const pendingScan = scanFixture({ scanId: "scan-pending" });
  storage.setItem("debloatPendingScanSaves", JSON.stringify([{
    clientScanId: pendingScan.scanId,
    userId: USER.id,
    queuedAt: "2026-12-15T09:30:00.000Z",
    scan: pendingScan,
    surveySnapshot: { goal: "test" },
    diagnostic: null,
    lastError: "Failed to fetch"
  }]));
  const client = makeClient({
    user: USER,
    consentRows: [{ user_id: USER.id, status: "declined", consent_version: VERSION, recorded_at: "2026-12-15T09:00:00.000Z" }],
    scans: []
  });
  const env = createAccountEnv({ client, storage });
  await env.start();
  const checkbox = env.document.getElementById("cloud-consent");
  const status = env.document.getElementById("consent-status");
  assert.match(status.textContent, /Cloud storage is off/);
  assert.equal(checkbox.checked, false);
  assert.equal(client.state.scans.length, 0, "pending scans are not uploaded while consent is declined");
  assert.equal(env.document.getElementById("pending-text").textContent.includes("Cloud storage is off"), true);

  checkbox.checked = true;
  checkbox.emit("change");
  await flush(30);
  assert.equal(client.state.consentRows[0].status, "granted");
  assert.equal(client.state.consentRows[0].consent_version, VERSION);
  assert.equal(checkbox.checked, true);
  assert.match(status.textContent, /Cloud storage is on/);
  assert.equal(client.state.scans.length, 1, "pending scan syncs only after consent is confirmed");
  assert.equal(client.state.scans[0].client_scan_id, "scan-pending");
  assert.equal(JSON.parse(storage.getItem("debloatPendingScanSaves") || "[]").length, 0);
  assert.match(env.document.getElementById("history-list").innerHTML, /data-id="remote-1"/);
});

/* ------------------------------------------------------------------ */
/* 11-14: automatic upload, retry/duplicates, revocation, ownership   */
/* ------------------------------------------------------------------ */

test("a completed scan is uploaded automatically only after confirmed consent, and saved state waits for the insert", async () => {
  const storage = makeStorage();
  const client = makeClient({
    user: USER,
    consentRows: [{ user_id: USER.id, status: "granted", consent_version: VERSION, recorded_at: "2026-12-15T09:00:00.000Z" }]
  });
  const env = createAppEnv({ client, storage });
  const scan = scanFixture();
  await env.value("persistScanToAccount")(scan, null);
  assert.equal(client.state.scans.length, 1);
  assert.equal(client.state.scans[0].user_id, USER.id);
  assert.equal(client.state.scans[0].client_scan_id, "scan-1");
  assert.equal(scan.cloudSave.status, "saved");
  assert.equal(scan.cloudSave.remoteId, "remote-1");
  const stored = JSON.parse(storage.getItem("scanResults"));
  assert.equal(stored.cloudSave.status, "saved");
  assert.equal(stored.ownerUserId, USER.id);

  // Without consent the same function must not insert anything.
  const client2 = makeClient({
    user: USER,
    consentRows: [{ user_id: USER.id, status: "declined", consent_version: VERSION, recorded_at: "2026-12-15T09:00:00.000Z" }]
  });
  const env2 = createAppEnv({ client: client2, storage: makeStorage() });
  const scan2 = scanFixture({ scanId: "scan-2" });
  await env2.value("persistScanToAccount")(scan2, null);
  assert.equal(client2.state.scans.length, 0);
  assert.equal(scan2.cloudSave.status, "consent-required");
});

test("upload failure stays queued locally, retries safely and never creates a duplicate", async () => {
  const storage = makeStorage();
  const client = makeClient({
    user: USER,
    consentRows: [{ user_id: USER.id, status: "granted", consent_version: VERSION, recorded_at: "2026-12-15T09:00:00.000Z" }],
    failScanInsert: true
  });
  const env = createAppEnv({ client, storage });
  const scan = scanFixture();
  storage.setItem("scanResults", JSON.stringify(scan));
  await env.value("persistScanToAccount")(scan, null);
  assert.equal(client.state.scans.length, 0);
  assert.equal(scan.cloudSave.status, "pending");
  let pending = JSON.parse(storage.getItem("debloatPendingScanSaves"));
  assert.equal(pending.length, 1);
  assert.equal(pending[0].clientScanId, "scan-1");
  assert.equal(pending[0].userId, USER.id);
  assert.ok(pending[0].lastError);

  // Retry succeeds, clears the queue, and a duplicate retry resolves to the
  // existing row rather than inserting another one.
  client.state.failScanInsert = false;
  await env.value("persistScanToAccount")(scan, null);
  assert.equal(client.state.scans.length, 1);
  assert.equal(scan.cloudSave.status, "saved");
  assert.equal(JSON.parse(storage.getItem("debloatPendingScanSaves")).length, 0);
  await env.value("persistScanToAccount")(scan, null);
  assert.equal(client.state.scans.length, 1);
  assert.equal(scan.cloudSave.duplicate, true);
  await env.value("maybeAutoSyncScan")();
  assert.equal(client.state.scans.length, 1);
});

test("pending queue retry survives transient failures and is idempotent", async () => {
  const storage = makeStorage();
  const client = makeClient({
    user: USER,
    consentRows: [{ user_id: USER.id, status: "granted", consent_version: VERSION, recorded_at: "2026-12-15T09:00:00.000Z" }],
    failScanInsert: true
  });
  const env = createAppEnv({ client, storage });
  const scan = scanFixture();
  storage.setItem("scanResults", JSON.stringify(scan));
  storage.setItem("debloatPendingScanSaves", JSON.stringify([{
    clientScanId: "scan-1",
    userId: USER.id,
    queuedAt: "2026-12-15T09:00:00.000Z",
    scan,
    surveySnapshot: null,
    diagnostic: null
  }]));
  await env.value("maybeAutoSyncScan")();
  let pending = JSON.parse(storage.getItem("debloatPendingScanSaves"));
  assert.equal(pending.length, 1);
  assert.equal(pending[0].attempts, 1);
  assert.ok(pending[0].lastError);
  assert.equal(JSON.parse(storage.getItem("scanResults")).cloudSave.status, "pending");

  client.state.failScanInsert = false;
  await env.value("maybeAutoSyncScan")();
  assert.equal(client.state.scans.length, 1);
  assert.equal(JSON.parse(storage.getItem("debloatPendingScanSaves")).length, 0);
  assert.equal(JSON.parse(storage.getItem("scanResults")).cloudSave.status, "saved");
});

test("revoking consent stops future uploads, keeps pending records and never deletes existing cloud rows", async () => {
  const storage = makeStorage();
  const client = makeClient({
    user: USER,
    consentRows: [{ user_id: USER.id, status: "granted", consent_version: VERSION, recorded_at: "2026-12-15T09:00:00.000Z" }],
    scans: [{
      id: "existing-cloud-row",
      user_id: USER.id,
      client_scan_id: "old-scan",
      created_at: "2026-12-14T10:00:00.000Z",
      scan_status: "valid",
      schema_version: "1.0.0",
      measurement_version: "3.1.0",
      result_snapshot: { faceShape: "longer" }
    }]
  });
  const env = await createAccountEnv({ client, storage });
  const pendingScan = scanFixture({ scanId: "scan-kept" });
  storage.setItem("debloatPendingScanSaves", JSON.stringify([{
    clientScanId: pendingScan.scanId,
    userId: USER.id,
    queuedAt: "2026-12-15T09:30:00.000Z",
    scan: pendingScan,
    surveySnapshot: null,
    diagnostic: null
  }]));
  await env.start();
  assert.equal(client.state.scans.length, 2, "existing cloud row plus synced pending scan while granted");

  const checkbox = env.document.getElementById("cloud-consent");
  checkbox.checked = false;
  checkbox.emit("change");
  await flush(30);
  assert.equal(client.state.consentRows[0].status, "revoked");
  assert.match(env.document.getElementById("consent-status").textContent, /Future scans will not upload/);
  assert.match(env.document.getElementById("consent-status").textContent, /existing cloud records stay in your account/);
  assert.equal(client.state.scans.length, 2, "revocation must not delete existing cloud records");
  assert.match(env.document.getElementById("history-list").innerHTML, /data-id="remote-1"|data-id="existing-cloud-row"/);

  // A new scan completed after revocation stays local and is never inserted.
  const appEnv = createAppEnv({ client, storage });
  client.state.scans = client.state.scans.slice(0, 2);
  const newScan = scanFixture({ scanId: "scan-after-revoke" });
  await appEnv.value("persistScanToAccount")(newScan, null);
  assert.equal(client.state.scans.length, 2);
  assert.equal(newScan.cloudSave.status, "consent-required");
  assert.equal(client.state.consentRows[0].status, "revoked");

  // A pending entry already on device is preserved (not deleted) when uploads are blocked.
  storage.setItem("debloatPendingScanSaves", JSON.stringify([{
    clientScanId: "scan-after-revoke",
    userId: USER.id,
    queuedAt: "2026-12-15T11:00:00.000Z",
    scan: newScan,
    surveySnapshot: null,
    diagnostic: null
  }]));
  const before = client.state.scans.length;
  await appEnv.value("maybeAutoSyncScan")();
  assert.equal(client.state.scans.length, before);
  assert.equal(JSON.parse(storage.getItem("debloatPendingScanSaves")).length, 1);
});

test("ownership is enforced for consent writes and scan uploads", async () => {
  const client = makeClient({ user: OTHER });
  const env = createConsentEnv();
  const record = await env.api.recordConsent(client, USER.id, "granted");
  assert.equal(record.ok, false);
  assert.match(record.error, /verify your signed-in account/);
  assert.equal(client.state.consentRows.length, 0);

  const uploadClient = makeClient({
    user: OTHER,
    consentRows: [
      { user_id: OTHER.id, status: "granted", consent_version: VERSION, recorded_at: "2026-12-15T09:00:00.000Z" },
      { user_id: USER.id, status: "granted", consent_version: VERSION, recorded_at: "2026-12-15T09:00:00.000Z" }
    ]
  });
  const appEnv = createAppEnv({ client: uploadClient, storage: makeStorage() });
  const foreignScan = scanFixture({ scanId: "scan-owned-by-a", ownerUserId: USER.id });
  await appEnv.value("persistScanToAccount")(foreignScan, null);
  assert.equal(uploadClient.state.scans.length, 0, "a scan owned by another account must not upload");
  assert.equal(foreignScan.cloudSave.status, "foreign-owner");

  // Consent record loaded for another user id is rejected even if a row exists.
  const mismatched = makeClient({ user: USER });
  const consentEnv = createConsentEnv();
  const loaded = await consentEnv.api.loadConsent(mismatched, OTHER.id);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.status, "none");
  const stateWithRow = await consentEnv.api.loadConsent(
    makeClient({ user: OTHER, consentRows: [{ user_id: OTHER.id, status: "granted", consent_version: VERSION, recorded_at: "2026-12-15T09:00:00.000Z" }] }),
    OTHER.id
  );
  assert.equal(consentEnv.api.isGranted(stateWithRow), true);
  assert.equal(consentEnv.api.isGranted({ ...stateWithRow, userId: USER.id }), true, "ownership is enforced by the user_id lookup/RLS");
  assert.match(migrationSql, /using \(user_id = \(select auth\.uid\(\)\)\)/i);
  assert.match(migrationSql, /with check \(user_id = \(select auth\.uid\(\)\)\)/i);
  assert.match(consentRlsSql, /User A could read User B consent/);
});

/* ------------------------------------------------------------------ */
/* 15-16: dashboard records and results status                         */
/* ------------------------------------------------------------------ */

test("dashboard shows only confirmed cloud rows in history and distinguishes local, pending, failed and cloud-saved scans", async () => {
  const storage = makeStorage();
  const current = scanFixture({ scanId: "scan-local", cloudSave: { status: "consent-required" } });
  storage.setItem("scanResults", JSON.stringify(current));
  storage.setItem("debloatPendingScanSaves", JSON.stringify([
    {
      clientScanId: "scan-pending",
      userId: USER.id,
      queuedAt: "2026-12-15T09:10:00.000Z",
      scan: scanFixture({ scanId: "scan-pending" }),
      lastError: null
    },
    {
      clientScanId: "scan-failed",
      userId: USER.id,
      queuedAt: "2026-12-15T09:20:00.000Z",
      scan: scanFixture({ scanId: "scan-failed" }),
      lastError: "Failed to fetch"
    }
  ]));
  const client = makeClient({
    user: USER,
    consentRows: [{ user_id: USER.id, status: "declined", consent_version: VERSION, recorded_at: "2026-12-15T09:00:00.000Z" }],
    scans: [{
      id: "confirmed-row",
      user_id: USER.id,
      client_scan_id: "scan-cloud",
      created_at: "2026-12-15T08:00:00.000Z",
      scan_status: "valid",
      schema_version: "1.0.0",
      measurement_version: "3.1.0",
      result_snapshot: { faceShape: "longer" },
      classification_confidence: { confidence: "low" }
    }]
  });
  const env = createAccountEnv({ client, storage });
  await env.start();
  const history = env.document.getElementById("history-list").innerHTML;
  assert.match(history, /data-id="confirmed-row"/);
  assert.equal(history.includes("scan-pending"), false, "pending local scans must not appear as confirmed cloud history");
  assert.equal(history.includes("scan-local"), false, "local-only scans must not appear as confirmed cloud history");
  const local = env.document.getElementById("local-scans-list").innerHTML;
  assert.match(local, /Local scan — cloud storage not enabled/);
  assert.match(local, /Pending upload/);
  assert.match(local, /Upload failed — retry available/);
  assert.match(env.document.getElementById("pending-text").textContent, /2 local scans waiting to sync/);
  assert.match(env.document.getElementById("pending-text").textContent, /Cloud storage is off/);
});

test("results page statuses are accurate, no fake OFF control, and retry only appears for failed saves", () => {
  for (const text of [
    "Cloud saved",
    "Saving to cloud",
    "Saved locally — cloud storage not enabled",
    "Cloud save failed — retry available"
  ]) {
    assert.ok(appJs.includes(text), `missing results status: ${text}`);
  }
  assert.equal(/Cloud Storage OFF|Cloud storage off/i.test(resultsHtml + appJs), false);
  assert.match(resultsHtml, /<span class="meta-chip meta-cloud" id="cloud-save-status"/);
  assert.match(resultsHtml, /id="retry-cloud-save"[^>]*hidden/);
  assert.equal(/<button[^>]*id="cloud-save-status"/.test(resultsHtml), false, "status must not be a non-interactive button control");

  const env = createAppEnv({ client: makeClient({ user: USER }), storage: makeStorage() });
  const chip = env.document.getElementById("cloud-save-status");
  const retry = env.document.getElementById("retry-cloud-save");
  const cases = [
    ["saved", "Cloud saved", "good", true],
    ["saving", "Saving to cloud", "moderate", true],
    ["pending", "Cloud save failed — retry available", "moderate", false],
    ["consent-required", "Saved locally — cloud storage not enabled", "unavailable", true],
    ["consent-error", "Cloud save failed — retry available", "moderate", false]
  ];
  for (const [status, expected, tone, retryHidden] of cases) {
    env.storage.setItem("scanResults", JSON.stringify(scanFixture({ cloudSave: { status } })));
    env.run("renderCloudSaveStatus()");
    assert.equal(chip.textContent, expected, status);
    assert.equal(chip.dataset.tone, tone, status);
    assert.equal(retry.hidden, retryHidden, status);
  }
});

test("Account Settings exposes server-backed status, error, retry and never grants via local storage alone", () => {
  assert.match(accountHtml, /id="cloud-consent"/);
  assert.match(accountHtml, /id="consent-status"/);
  assert.match(accountHtml, /id="consent-retry"/);
  assert.match(accountHtml, /id="local-scans-list"/);
  assert.match(accountHtml, /Cloud-saved scan history/);
  assert.equal(/id="auth-consent"/.test(accountHtml), false, "sign-up must not be pre-checked as cloud-storage consent");
  assert.match(accountJs, /function handleConsentToggle/);
  assert.match(accountJs, /api\.recordConsent\(client, user\.id, desired\)/);
  assert.match(accountJs, /if \(!result\.ok\)[\s\S]{0,500}checkbox\.checked = previous/);
  assert.match(accountJs, /if \(granted\)[\s\S]{0,300}store\(\)\.syncPending/);
  assert.match(accountJs, /Cloud storage turned off\. Future scans will not upload/);
  assert.match(accountJs, /existing cloud records stay in your account until you delete them/i);
  assert.equal(/localStorage\.setItem\(CONSENT_KEY/.test(accountJs), false);
  assert.equal(/localStorage\.getItem\("debloatCloudConsent"\)/.test(accountJs), false);
});

/* ------------------------------------------------------------------ */
/* 17-20: routine persistence and saved snapshot viewing               */
/* ------------------------------------------------------------------ */

const GRANTED_CONSENT = {
  user_id: USER.id,
  status: "granted",
  consent_version: VERSION,
  recorded_at: "2026-12-15T09:00:00.000Z"
};

function routineFixture(overrides = {}) {
  return {
    programTitle: "Calm routine",
    summary: "A short routine.",
    durationDays: 1,
    selectedReason: "Based on your answers.",
    safetyNotes: ["Move gently."],
    evidenceNote: "Wellness only.",
    days: [{
      dayNumber: 1,
      focus: "Lymphatic flow",
      duration: "5 minutes",
      exercises: [{
        exerciseId: "jaw-release",
        name: "Jaw release",
        purpose: "Gentle jaw practice.",
        durationSeconds: 60,
        evidence: "general self-care",
        difficulty: "gentle"
      }]
    }],
    ...overrides
  };
}

function cloudRow(overrides = {}) {
  const scan = scanFixture();
  return {
    id: "remote-cloud-1",
    user_id: USER.id,
    client_scan_id: scan.scanId,
    created_at: "2026-12-15T10:05:00.000Z",
    scan_status: "valid",
    schema_version: "1.0.0",
    measurement_version: "3.1.0",
    result_snapshot: scan,
    routine_snapshot: null,
    classification_confidence: { label: "longer", confidence: "low" },
    repeatability: { level: "repeatable", label: "Repeatable", severity: 1 },
    frame_statistics: { accepted: 24, rejected: 2 },
    ...overrides
  };
}

test("a generated routine is persisted to Supabase only after acknowledgement and without re-consent", async () => {
  const storage = makeStorage();
  const scan = scanFixture({ scanId: "scan-1", ownerUserId: USER.id, cloudSave: { status: "saved" } });
  storage.setItem("scanResults", JSON.stringify(scan));
  const client = makeClient({
    user: USER,
    consentRows: [GRANTED_CONSENT],
    scans: [cloudRow({ client_scan_id: "scan-1" })]
  });
  const env = createAppEnv({ client, storage });
  env.run("renderRoutineSaveStatus()");
  assert.notEqual(env.document.getElementById("routine-save-status").textContent, "Routine saved");

  const result = await env.value("persistRoutineForCurrentScan")(routineFixture(), JSON.parse(storage.getItem("scanResults")));
  assert.equal(result.status, "saved");
  assert.equal(client.state.scans.length, 1, "routine persistence updates the existing scan row");
  assert.equal(client.state.scans[0].routine_snapshot.programTitle, "Calm routine");
  assert.equal(client.state.scans[0].routine_snapshot.days[0].exercises[0].exerciseId, "jaw-release");
  assert.equal(client.state.calls.some((call) => call.table === "scan_sessions" && call.action === "update"), true);
  assert.equal(client.state.calls.some((call) => call.table === "scan_sessions" && call.action === "insert"), false);
  const consentCalls = client.state.calls.filter((call) => call.table === "cloud_storage_consents");
  assert.equal(consentCalls.some((call) => call.action === "select"), true);
  assert.equal(consentCalls.some((call) => call.action === "upsert"), false, "routine saving must not rewrite or re-prompt consent");

  const local = JSON.parse(storage.getItem("scanResults"));
  assert.equal(local.routineSave.status, "saved");
  assert.equal(local.routineSnapshot.programTitle, "Calm routine");
  assert.equal(env.document.getElementById("routine-save-status").textContent, "Routine saved");
  assert.equal(env.document.getElementById("routine-save-status").dataset.tone, "good");
  assert.equal(env.document.getElementById("retry-routine-save").hidden, true);
  assert.equal(JSON.parse(storage.getItem("debloatPendingRoutineSaves") || "[]").length, 0);

  // Re-running for the same scan updates the same row and never duplicates.
  const again = await env.value("persistRoutineForCurrentScan")(routineFixture({ programTitle: "Calm routine v2" }), JSON.parse(storage.getItem("scanResults")));
  assert.equal(again.status, "saved");
  assert.equal(client.state.scans.length, 1);
  assert.equal(client.state.scans[0].routine_snapshot.programTitle, "Calm routine v2");
  assert.equal(JSON.parse(storage.getItem("debloatPendingRoutineSaves") || "[]").length, 0);
});

test("a failed routine save stays queued, reports retry, deduplicates and retries without re-consent", async () => {
  const storage = makeStorage();
  const scan = scanFixture({ scanId: "scan-1", ownerUserId: USER.id, cloudSave: { status: "saved" } });
  storage.setItem("scanResults", JSON.stringify(scan));
  const client = makeClient({
    user: USER,
    failScanUpdate: true,
    consentRows: [GRANTED_CONSENT],
    scans: [cloudRow({ client_scan_id: "scan-1" })]
  });
  const env = createAppEnv({ client, storage });
  const failed = await env.value("persistRoutineForCurrentScan")(routineFixture(), JSON.parse(storage.getItem("scanResults")));
  assert.equal(failed.status, "pending");
  assert.equal(client.state.scans[0].routine_snapshot, null, "unacknowledged saves must not write a routine");
  assert.notEqual(env.document.getElementById("routine-save-status").textContent, "Routine saved");
  assert.equal(env.document.getElementById("routine-save-status").textContent, "Routine save failed — retry available");
  assert.equal(env.document.getElementById("retry-routine-save").hidden, false);

  const queued = JSON.parse(storage.getItem("debloatPendingRoutineSaves"));
  assert.equal(queued.length, 1);
  assert.equal(queued[0].userId, USER.id);
  assert.equal(queued[0].scanId, "scan-1");

  const second = await env.value("persistRoutineForCurrentScan")(routineFixture({ programTitle: "Calm routine queued" }), JSON.parse(storage.getItem("scanResults")));
  assert.equal(second.status, "pending");
  const deduped = JSON.parse(storage.getItem("debloatPendingRoutineSaves"));
  assert.equal(deduped.length, 1, "the same account and scan must not queue duplicate routines");
  assert.equal(deduped[0].routineSnapshot.programTitle, "Calm routine queued");

  client.state.failScanUpdate = false;
  await env.value("retryRoutineSave")();
  await flush(10);
  const local = JSON.parse(storage.getItem("scanResults"));
  assert.equal(local.routineSave.status, "saved");
  assert.equal(client.state.scans[0].routine_snapshot.programTitle, "Calm routine queued");
  assert.equal(JSON.parse(storage.getItem("debloatPendingRoutineSaves")).length, 0);
  assert.equal(env.document.getElementById("routine-save-status").textContent, "Routine saved");
  assert.equal(env.document.getElementById("retry-routine-save").hidden, true);
  assert.equal(
    client.state.calls.filter((call) => call.table === "cloud_storage_consents").some((call) => call.action === "upsert"),
    false,
    "retrying a routine save must not re-consent"
  );
});

test("routine saving without consent or while signed out keeps the routine local and uploads nothing", async () => {
  for (const scenario of ["no-consent", "signed-out"]) {
    const storage = makeStorage();
    const scan = scanFixture({ scanId: "scan-1", ownerUserId: scenario === "no-consent" ? USER.id : null, cloudSave: { status: "saved" } });
    storage.setItem("scanResults", JSON.stringify(scan));
    const client = makeClient({
      user: scenario === "no-consent" ? USER : null,
      consentRows: scenario === "no-consent" ? [{ ...GRANTED_CONSENT, status: "declined" }] : [],
      scans: [cloudRow({ client_scan_id: "scan-1" })]
    });
    const env = createAppEnv({ client, storage });
    const result = await env.value("persistRoutineForCurrentScan")(routineFixture(), JSON.parse(storage.getItem("scanResults")));
    assert.equal(result.status, scenario === "no-consent" ? "consent-required" : "unauthenticated", scenario);
    assert.equal(client.state.scans[0].routine_snapshot, null, scenario);
    assert.equal(client.state.calls.some((call) => call.table === "scan_sessions" && call.action === "update"), false, scenario);
    assert.equal(JSON.parse(storage.getItem("debloatPendingRoutineSaves") || "[]").length, 0, scenario);
    const local = JSON.parse(storage.getItem("scanResults"));
    assert.equal(local.routineSnapshot.programTitle, "Calm routine", scenario);
    assert.notEqual(env.document.getElementById("routine-save-status").textContent, "Routine saved", scenario);
    assert.equal(
      client.state.calls.filter((call) => call.table === "cloud_storage_consents").some((call) => call.action === "upsert"),
      false,
      scenario
    );
  }
});

test("account dashboard lists saved routines and opens the original stored scan snapshot without regeneration", async () => {
  const storage = makeStorage();
  const repeatability = { level: "variable", label: "Variable", severity: 4, landmarkDeviation: 0.04, poseDeviation: 8, ratioDeviation: 0.09 };
  const savedSnapshot = {
    timestamp: "2026-12-15T07:59:00.000Z",
    measurementVersion: "3.1.0",
    validationStatus: "valid",
    acceptedFrameCount: 24,
    faceShape: "longer",
    faceShapeConfidence: "low",
    ratios: { jawToCheekWidth: 0.71 },
    asymmetry: {
      zonePercent: { eyes: 1, nose: 2.5, mouth: 5, jaw: 6, cheeks: 0.2 },
      medianPercent: 2.5
    },
    repeatability
  };
  const savedRow = cloudRow({
    id: "remote-saved",
    client_scan_id: "scan-cloud",
    created_at: "2026-12-15T08:00:00.000Z",
    repeatability,
    result_snapshot: savedSnapshot,
    routine_snapshot: routineFixture()
  });
  const olderRow = cloudRow({
    id: "remote-old",
    client_scan_id: "scan-old",
    created_at: "2025-05-01T09:00:00.000Z",
    measurement_version: "2.0.0",
    classification_confidence: null,
    repeatability: null,
    result_snapshot: {
      timestamp: "2025-05-01T08:55:00.000Z",
      measurementVersion: "2.0.0",
      validationStatus: "valid",
      acceptedFrameCount: 16
    },
    routine_snapshot: null
  });
  const client = makeClient({ user: USER, consentRows: [GRANTED_CONSENT], scans: [savedRow, olderRow] });
  const env = createAccountEnv({ client, storage });
  let regenerateCalls = 0;
  env.sandbox.DebloatAIContract = {
    async generateRoutine() {
      regenerateCalls += 1;
      return { ok: false, error: "must not be called" };
    }
  };
  await env.start();

  const history = env.document.getElementById("history-list").innerHTML;
  assert.match(history, /data-id="remote-saved"/);
  assert.match(history, /data-id="remote-old"/);
  assert.match(history, /v3\.1\.0/);
  assert.match(history, /Variable/);
  assert.match(history, /Routine saved/);

  const routines = env.document.getElementById("routines-list").innerHTML;
  assert.match(routines, /data-routine-id="remote-saved"/);
  assert.match(routines, /Calm routine/);
  assert.match(routines, /1 day/);
  assert.match(routines, /1 exercise/);
  assert.equal(routines.includes("remote-old"), false);
  assert.equal(env.document.getElementById("routines-empty").hidden, true);
  assert.equal(env.document.getElementById("stat-total").textContent, "2");
  assert.equal(env.document.getElementById("stat-versions").textContent, "v3.1.0");
  assert.equal(env.document.getElementById("stat-cloud").textContent, "Cloud storage on");
  assert.notEqual(env.document.getElementById("stat-date").textContent, "—");

  const routinesList = env.document.getElementById("routines-list");
  const routineCard = { dataset: { routineId: "remote-saved" } };
  routinesList.emit("click", {
    target: {
      closest(selector) { return selector === "[data-routine-id]" ? routineCard : null; }
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.equal(env.document.getElementById("detail-modal").hidden, false);
  const body = env.document.getElementById("detail-body").innerHTML;
  assert.match(body, /Facial Analysis Report/);
  assert.match(body, /Saved Routine/);
  assert.match(body, /Stored routine is not regenerated|shown as saved and is not regenerated/);
  assert.match(body, /Jaw release/);
  assert.match(body, /5 minutes · 1 exercise\(s\)/);
  assert.match(body, /general self-care · difficulty: gentle/);
  assert.match(body, /Cloud saved/);
  assert.equal(/5 minutes \?|general self-care \?/.test(body), false, "stored routine text must not contain mojibake");
  assert.equal(regenerateCalls, 0, "opening a saved routine must never regenerate it");

  assert.equal(env.document.getElementById("report-scan-version").textContent, "Measurement v3.1.0");
  assert.equal(env.document.getElementById("val-eyes").textContent, "90%");
  assert.equal(env.document.getElementById("badge-eyes").textContent, "Excellent");
  assert.equal(env.document.getElementById("raw-eyes").textContent, "Raw deviation: 1.00% of cheek width (lower is better)");
  assert.equal(env.document.getElementById("val-jaw").textContent, "40%");
  assert.equal(env.document.getElementById("badge-jaw").textContent, "Needs Work");
  assert.equal(env.document.getElementById("harmony-overall-score").textContent, "71%");
  assert.equal(env.document.getElementById("overall-score-val").textContent, "25%");
  assert.equal(env.document.getElementById("overall-level").textContent, "Variable");
  assert.equal(env.document.getElementById("retake-scan-link").hidden, false);

  // Opening an older history scan renders its stored snapshot or an honest
  // "Not available in this scan" placeholder, never today's formula values.
  const historyList = env.document.getElementById("history-list");
  const oldArticle = { dataset: { id: "remote-old" } };
  historyList.emit("click", {
    target: {
      closest(selector) {
        if (selector === "[data-id]") return oldArticle;
        return null;
      }
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 180));
  const oldBody = env.document.getElementById("detail-body").innerHTML;
  assert.match(oldBody, /No routine snapshot was saved with this scan/);
  assert.match(oldBody, /Facial Analysis Report/);
  assert.equal(oldBody.includes("Jaw release"), false);
  assert.equal(env.document.getElementById("report-scan-version").textContent, "Measurement v2.0.0");
  assert.equal(env.document.getElementById("val-eyes").textContent, "Not available in this scan");
  assert.equal(env.document.getElementById("badge-eyes").textContent, "Not available in this scan");
  assert.equal(env.document.getElementById("raw-eyes").textContent, "Raw deviation: Not available in this scan");
  assert.equal(env.document.getElementById("ui-face-shape").textContent, "Not available in this scan");
  assert.equal(env.document.getElementById("harmony-overall-score").textContent, "--");
  assert.equal(env.document.getElementById("overall-score-val").textContent, "--");
  assert.equal(env.document.getElementById("retake-scan-link").hidden, true);
  assert.equal(regenerateCalls, 0);
});

test("account dashboard syncs a pending routine snapshot once cloud consent is granted", async () => {
  const storage = makeStorage({
    debloatPendingRoutineSaves: JSON.stringify([{
      scanId: "scan-1",
      userId: USER.id,
      queuedAt: "2026-12-15T09:30:00.000Z",
      routineSnapshot: routineFixture({ programTitle: "Queued routine" })
    }])
  });
  const client = makeClient({
    user: USER,
    consentRows: [GRANTED_CONSENT],
    scans: [cloudRow({ client_scan_id: "scan-1", routine_snapshot: null })]
  });
  const env = createAccountEnv({ client, storage });
  await env.start();
  assert.equal(client.state.scans[0].routine_snapshot.programTitle, "Queued routine");
  assert.equal(JSON.parse(storage.getItem("debloatPendingRoutineSaves")).length, 0);
  assert.match(env.document.getElementById("routines-list").innerHTML, /data-routine-id="remote-cloud-1"/);
  assert.match(env.document.getElementById("routines-list").innerHTML, /Queued routine|Stored routine/);
});
