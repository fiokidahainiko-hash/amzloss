import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import {
  analyzeLocalImport,
  buildScanRow,
  deleteOwnAccount,
  deleteScan,
  exportPayload,
  historyStats,
  importLocalScan,
  listScans,
  loadProfile,
  loadScan,
  mapForComparison,
  pendingForUser,
  pendingRoutinesForUser,
  queuePending,
  queuePendingRoutine,
  readPending,
  readPendingRoutines,
  ROUTINE_PENDING_KEY,
  sanitizeForCloud,
  saveRoutineSnapshot,
  saveScan,
  syncPending,
  syncPendingRoutines
} from "./scan-store.mjs";

/* ------------------------------------------------------------------ */
/* Fakes: an in-memory Supabase client with owner-scoped behaviour.    */
/* ------------------------------------------------------------------ */

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    dump: () => Object.fromEntries(map)
  };
}

function makeClient({ user = null, sessionError = null, failInsert = false, failUpdate = false, failList = false, rpcError = null } = {}) {
  const state = {
    user,
    sessionError,
    failInsert,
    failUpdate,
    failList,
    rpcError,
    rows: [],
    calls: [],
    signedOut: false,
    rpcCalls: []
  };

  const owned = (row, table = "scan_sessions") => {
    if (!state.user) return false;
    return table === "user_profiles" ? row.id === state.user.id : row.user_id === state.user.id;
  };

  function run(query) {
    const name = query.table;
    state.calls.push({ action: query.action, table: name });
    if (name !== "scan_sessions" && name !== "user_profiles") {
      return { data: null, error: { message: "unknown table" } };
    }
    if (query.action === "insert") {
      if (!state.user) return { data: null, error: { code: "42501", message: "not authenticated" } };
      if (state.failInsert) return { data: null, error: { code: "08000", message: "Failed to fetch" } };
      if (query.payload.user_id !== state.user.id) {
        return { data: null, error: { code: "42501", message: "new row violates row-level security policy" } };
      }      const duplicate = state.rows.find(
        (row) => row.user_id === query.payload.user_id && row.client_scan_id === query.payload.client_scan_id
      );
      if (duplicate) return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
      const row = { id: `remote-${state.rows.length + 1}`, ...query.payload };
      state.rows.push(row);
      return { data: query.singleMode ? { id: row.id, client_scan_id: row.client_scan_id } : row, error: null };
    }
    if (query.action === "update") {
      if (!state.user) return { data: null, error: { code: "42501", message: "not authenticated" } };
      if (state.failUpdate) return { data: null, error: { code: "08000", message: "Failed to fetch" } };
      const targets = state.rows.filter((row) => owned(row, name) && query.eqFilters.every(([column, value]) => row[column] === value));
      for (const row of targets) Object.assign(row, query.payload);
      const selected = targets.map((row) => ({ id: row.id, client_scan_id: row.client_scan_id }));
      if (query.maybeSingleMode) return { data: selected[0] || null, error: null };
      if (query.singleMode) return selected.length === 1 ? { data: selected[0], error: null } : { data: null, error: { message: "no rows" } };
      return { data: selected, error: null };
    }
    if (query.action === "select") {
      if (state.failList) throw new Error("Failed to fetch");
      const visible = state.rows.filter((row) => owned(row, name));
      let found = visible;
      if (query.eqFilters.length) found = found.filter((row) => query.eqFilters.every(([column, value]) => row[column] === value));
      if (query.singleMode) {
        if (found.length !== 1) return { data: null, error: { message: "no rows" } };
        return { data: found[0], error: null };
      }
      if (query.maybeSingleMode) return { data: found[0] || null, error: null };
      const sorted = query.orderBy
        ? [...found].sort((a, b) => String(b[query.orderBy]).localeCompare(String(a[query.orderBy])))
        : found;
      return { data: sorted, error: null };
    }
    if (query.action === "delete") {
      const target = state.rows.filter((row) => query.eqFilters.every(([column, value]) => row[column] === value) && owned(row, name));
      state.rows = state.rows.filter((row) => !target.includes(row));
      return { data: null, error: null };
    }
    return { data: null, error: { message: "unsupported" } };
  }

  function query(table, action, payload = null) {
    const q = {
      table,
      action,
      payload,
      singleMode: false,
      maybeSingleMode: false,
      eqFilters: [],
      orderBy: null,
      select() { return q; },
      eq(column, value) { q.eqFilters.push([column, value]); return q; },
      update(nextPayload) { q.action = "update"; q.payload = nextPayload; return q; },
      insert(nextPayload) { q.action = "insert"; q.payload = nextPayload; return q; },
      order(column) { q.orderBy = column; return q; },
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
        if (state.sessionError) return { data: { session: null }, error: { message: state.sessionError } };
        return { data: { session: state.user ? { user: state.user } : null }, error: null };
      },
      async signOut() {
        state.signedOut = true;
        state.user = null;
        return { error: null };
      }
    },
    from(table) {
      return {
        insert: (payload) => query(table, "insert", payload),
        update: (payload) => query(table, "update", payload),
        select: () => query(table, "select"),
        delete: () => query(table, "delete")
      };
    },
    async rpc(name) {
      state.rpcCalls.push(name);
      if (state.rpcError) return { error: { message: state.rpcError } };
      if (name === "delete_own_account") {
        state.rows = state.rows.filter((row) => row.user_id !== state.user?.id);
        return { error: null };
      }
      return { error: { message: "unknown function" } };
    }
  };
}

const USER = { id: "user-a", email: "a@example.com" };
const OTHER = { id: "user-b", email: "b@example.com" };

function scanFixture(overrides = {}) {
  return {
    scanId: "scan-1",
    scanSessionId: "session-1",
    timestamp: "2026-12-13T10:00:00.000Z",
    algorithmVersion: "3.1.0",
    scannerVersion: "3.1.0",
    measurementVersion: "3.1.0",
    validationStatus: "valid",
    acceptedFrameCount: 24,
    confidence: "good",
    faceShape: "longer",
    faceShapeConfidence: "low",
    faceShapeTendency: "longer",
    faceShapeWidthPattern: "balanced",
    measurements: { jawToCheekWidth: 0.71, faceLengthToCheekWidth: 1.42 },
    ratios: { jawToCheekWidth: 0.71 },
    asymmetry: { zonePercent: { eyes: 0.4, nose: 0.7 } },
    repeatability: { label: "repeatable", level: "good" },
    validation: { status: "valid", reasons: [] },
    frameStats: { accepted: 24, rejected: 3, duplicate: 1, unstable: 2, byReason: { pose: 3 } },
    captureStages: {
      frontInitial: {
        status: "captured",
        aspect: 1.7778,
        acceptedFrameCount: 12,
        landmarks: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }],
        transformationMatrix: [1, 0, 0],
        quality: { brightness: 120, clippedFraction: 0.01, stable: true }
      },
      frontFinal: { status: "captured", landmarks: [{ x: 0.2, y: 0.3 }] }
    },
    camera: { width: 1280, height: 720, aspect: 1.7778 },
    quality: { frontInitial: { brightness: 120, clippedFraction: 0.01, stable: true } },
    limitations: [],
    cloudSave: { status: "saving" },
    image: "data:image/png;base64,AAAA",
    ...overrides
  };
}

const SURVEY = { goal: "less puffiness", water: "6 cups", email: "private@example.com" };

/* ------------------------------------------------------------------ */
/* Authentication and persistence                                     */
/* ------------------------------------------------------------------ */

test("unauthenticated save is refused and never inserts", async () => {
  const client = makeClient({ user: null });
  const result = await saveScan({ client, scan: scanFixture(), storage: makeStorage() });
  assert.equal(result.status, "unauthenticated");
  assert.equal(client.state.calls.some((call) => call.action === "insert"), false);
});

test("expired or failed session is treated as signed out", async () => {
  const client = makeClient({ user: USER, sessionError: "JWT expired" });
  const result = await saveScan({ client, scan: scanFixture(), storage: makeStorage() });
  assert.equal(result.status, "unauthenticated");
});

test("a valid scan is stored as a separate row with versions and diagnostics", async () => {
  const client = makeClient({ user: USER });
  const diagnostic = {
    kind: "debloat-measurement-diagnostic",
    scanSessionId: "session-1",
    frames: { accepted: 24, rejected: 3 },
    stages: { frontInitial: { status: "captured" } },
    proportions: { initial: { ratios: { jawToCheekWidth: 0.71 } } }
  };
  const result = await saveScan({ client, scan: scanFixture(), surveySnapshot: SURVEY, diagnostic, storage: makeStorage() });
  assert.equal(result.status, "saved");
  assert.equal(client.state.rows.length, 1);
  const row = client.state.rows[0];
  assert.equal(row.user_id, USER.id);
  assert.equal(row.client_scan_id, "scan-1");
  assert.equal(row.scan_status, "valid");
  assert.equal(row.measurement_version, "3.1.0");
  assert.equal(row.scanner_version, "3.1.0");
  assert.equal(row.schema_version, "1.0.0");
  assert.equal(row.survey_snapshot.goal, "less puffiness");
  assert.equal(row.frame_statistics.accepted, 24);
  assert.equal(row.repeatability.label, "repeatable");
  assert.equal(row.classification_confidence.tendency, "longer");
  assert.deepEqual(row.diagnostics, diagnostic);
  assert.equal(row.result_snapshot.measurementVersion, "3.1.0");
});

test("low-confidence and incomplete scans stay honestly labelled", async () => {
  const client = makeClient({ user: USER });
  await saveScan({
    client,
    scan: scanFixture({ validationStatus: "incomplete", acceptedFrameCount: 0, faceShapeConfidence: "none", repeatability: null }),
    storage: makeStorage()
  });
  const row = client.state.rows[0];
  assert.equal(row.scan_status, "incomplete");
  assert.equal(row.result_snapshot.validationStatus, "incomplete");
  assert.equal(row.repeatability, null);
});

test("missing measurements stay null and are never replaced with zero", async () => {
  const client = makeClient({ user: USER });
  await saveScan({
    client,
    scan: scanFixture({
      measurementVersion: null,
      measurements: undefined,
      ratios: undefined,
      asymmetry: undefined,
      frameStats: undefined,
      quality: undefined,
      faceShape: null,
      faceShapeConfidence: null
    }),
    storage: makeStorage()
  });
  const row = client.state.rows[0];
  assert.equal(row.measurement_version, null);
  assert.equal(row.measurements.values, null);
  assert.equal(row.measurements.ratios, null);
  assert.equal(row.frame_statistics, null);
  assert.equal(row.capture_quality, null);
  assert.equal(row.classification_confidence.confidence, null);
});

test("raw landmarks, matrices, images, and internal save state never reach the row", async () => {
  const row = buildScanRow(scanFixture(), USER.id, SURVEY, null);
  const json = JSON.stringify(row);
  assert.equal(/landmark/i.test(json), false);
  assert.equal(/transformationMatrix/i.test(json), false);
  assert.equal(/data:image/i.test(json), false);
  assert.equal(/cloudSave/i.test(json), false);
  assert.equal(/ownerUserId/i.test(json), false);
  assert.equal(row.result_snapshot.captureStages.frontInitial.status, "captured");
  assert.equal("landmarks" in row.result_snapshot.captureStages.frontInitial, false);
});

test("a duplicate retry resolves the existing row instead of creating another", async () => {
  const client = makeClient({ user: USER });
  const storage = makeStorage();
  await saveScan({ client, scan: scanFixture(), storage });
  const retry = await saveScan({ client, scan: scanFixture(), storage });
  assert.equal(retry.status, "saved");
  assert.equal(retry.duplicate, true);
  assert.equal(retry.id, "remote-1");
  assert.equal(client.state.rows.length, 1);
});

test("a failed save is queued with a stable scan id and retried without duplicates", async () => {
  const client = makeClient({ user: USER, failInsert: true });
  const storage = makeStorage();
  const first = await saveScan({ client, scan: scanFixture(), storage });
  const second = await saveScan({ client, scan: scanFixture(), storage });
  assert.equal(first.status, "pending");
  assert.equal(second.status, "pending");
  const pending = readPending(storage);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].clientScanId, "scan-1");
  assert.equal(pending[0].userId, USER.id);
  assert.equal(pending[0].scan.image, undefined);
});

test("pending sync uploads only the signed-in user's entries", async () => {
  const storage = makeStorage();
  queuePending(storage, { scan: scanFixture({ scanId: "scan-a" }), userId: USER.id });
  queuePending(storage, { scan: scanFixture({ scanId: "scan-b" }), userId: OTHER.id });
  const client = makeClient({ user: USER });
  const result = await syncPending({ client, storage });
  assert.equal(result.synced, 1);
  assert.equal(result.foreign, 1);
  assert.equal(client.state.rows.length, 1);
  assert.equal(client.state.rows[0].client_scan_id, "scan-a");
  assert.equal(readPending(storage).length, 1);
  assert.equal(pendingForUser(storage, USER.id).length, 0);
  assert.equal(pendingForUser(storage, OTHER.id).length, 1);
});

test("successful sync clears the queue", async () => {
  const storage = makeStorage();
  queuePending(storage, { scan: scanFixture(), userId: USER.id });
  const result = await syncPending({ client: makeClient({ user: USER }), storage });
  assert.equal(result.synced, 1);
  assert.equal(result.remaining, 0);
  assert.deepEqual(readPending(storage), []);
});

test("signing out hides the previous user's rows", async () => {
  const client = makeClient({ user: USER });
  await saveScan({ client, scan: scanFixture(), storage: makeStorage() });
  assert.equal((await listScans(client)).scans.length, 1);
  await client.auth.signOut();
  const after = await listScans(client);
  assert.equal(after.ok, true);
  assert.deepEqual(after.scans, []);
});

test("a failed history read is reported, not thrown", async () => {
  const client = makeClient({ user: USER, failList: true });
  const result = await listScans(client);
  assert.equal(result.ok, false);
  assert.match(result.error, /fetch/i);
});

test("individual load, delete, and cross-account delete protection", async () => {
  const client = makeClient({ user: USER });
  const storage = makeStorage();
  await saveScan({ client, scan: scanFixture(), storage });
  const loaded = await loadScan(client, "remote-1");
  assert.equal(loaded.ok, true);
  assert.equal(loaded.scan.client_scan_id, "scan-1");

  client.state.user = OTHER;
  const foreign = await deleteScan(client, "remote-1");
  assert.equal(foreign.ok, true);
  assert.equal(client.state.rows.length, 1, "User B cannot delete User A's row");

  client.state.user = USER;
  const own = await deleteScan(client, "remote-1");
  assert.equal(own.ok, true);
  assert.equal(client.state.rows.length, 0);
});

/* ------------------------------------------------------------------ */
/* History, export, import                                            */
/* ------------------------------------------------------------------ */

test("profile display name is read through the scoped store", async () => {
  const client = makeClient({ user: USER });
  client.state.rows.push({ id: USER.id, display_name: "Alice" });
  const own = await loadProfile(client, USER.id);
  assert.equal(own.ok, true);
  assert.equal(own.profile.display_name, "Alice");

  client.state.user = OTHER;
  const foreign = await loadProfile(client, USER.id);
  assert.equal(foreign.ok, true);
  assert.equal(foreign.profile, null, "User B cannot read User A's profile");
});

test("history statistics count scans, latest date, and versions", () => {
  const stats = historyStats([
    { created_at: "2026-12-01T10:00:00Z", measurement_version: "3.1.0" },
    { created_at: "2026-12-10T10:00:00Z", measurement_version: "3.0.0" }
  ]);
  assert.equal(stats.total, 2);
  assert.equal(stats.latestDate, "2026-12-10T10:00:00Z");
  assert.deepEqual(stats.measurementVersions.sort(), ["3.0.0", "3.1.0"]);
});

test("full export includes every scan and preserves missing values as null", () => {
  const payload = exportPayload({
    scans: [
      { id: "r1", created_at: "2026-12-01", measurement_version: "3.1.0", result_snapshot: { faceShape: "longer" } },
      { id: "r2", created_at: "2026-12-02", measurement_version: null, result_snapshot: { asymmetry: undefined } }
    ],
    user: USER,
    exportedAt: "2026-12-13T00:00:00.000Z"
  });
  assert.equal(payload.scanCount, 2);
  assert.equal(payload.user.email, USER.email);
  assert.equal(payload.containsImages, false);
  assert.equal(payload.containsRawLandmarks, false);
  assert.equal(payload.scans[1].measurement_version, null);
  assert.equal(payload.scans[1].result_snapshot.asymmetry, null);
});

test("local import analysis reports valid and invalid records without uploading", () => {
  const valid = analyzeLocalImport(makeStorage({
    scanResults: JSON.stringify(scanFixture()),
    debloatMeasurementDiagnostics: JSON.stringify([{ scanId: "scan-1", measurementVersion: "3.1.0" }])
  }));
  assert.equal(valid.records.length, 1);
  assert.equal(valid.invalid.length, 0);
  assert.equal(valid.diagnosticsFound, 1);
  assert.equal(valid.records[0].clientScanId, "scan-1");

  const invalid = analyzeLocalImport(makeStorage({
    scanResults: JSON.stringify(scanFixture({ scanId: null, measurementVersion: null }))
  }));
  assert.equal(invalid.records.length, 0);
  assert.equal(invalid.invalid.length, 1);
});

test("local import keeps the local copy and dedups by scan identifier", async () => {
  const client = makeClient({ user: USER });
  const storage = makeStorage();
  const first = await importLocalScan({ client, scan: scanFixture(), storage });
  const second = await importLocalScan({ client, scan: scanFixture(), storage });
  assert.equal(first.status, "saved");
  assert.equal(second.duplicate, true);
  assert.equal(client.state.rows.length, 1);
  assert.ok(storage.getItem("scanResults") === null, "import never writes to local storage");
});

test("comparison uses the stored snapshot rather than recalculating", () => {
  const mapped = mapForComparison([{
    client_scan_id: "scan-1",
    scan_status: "valid",
    measurements: { ratios: { jawToCheekWidth: 0.71 } },
    classification_confidence: { tendency: "longer", confidence: "low" },
    result_snapshot: { validation: { status: "valid" } }
  }]);
  assert.equal(mapped[0].ratios.jawToCheekWidth, 0.71);
  assert.equal(mapped[0].faceShapeTendency, "longer");
});

/* ------------------------------------------------------------------ */
/* Account deletion                                                   */
/* ------------------------------------------------------------------ */

test("account deletion calls the self-service RPC and signs out", async () => {
  const client = makeClient({ user: USER });
  await saveScan({ client, scan: scanFixture(), storage: makeStorage() });
  const result = await deleteOwnAccount(client);
  assert.equal(result.ok, true);
  assert.deepEqual(client.state.rpcCalls, ["delete_own_account"]);
  assert.equal(client.state.signedOut, true);
  assert.equal(client.state.rows.length, 0);
});

test("a refused account deletion is surfaced", async () => {
  const client = makeClient({ user: USER, rpcError: "permission denied" });
  const result = await deleteOwnAccount(client);
  assert.equal(result.ok, false);
  assert.match(result.error, /permission/);
});

/* ------------------------------------------------------------------ */
/* Sanitisation edge cases                                            */
/* ------------------------------------------------------------------ */

test("sanitisation drops non-finite numbers and keeps false values", () => {
  const clean = sanitizeForCloud({ a: NaN, b: Infinity, c: false, d: 0, e: { landmarks: [] } });
  assert.equal(clean.a, null);
  assert.equal(clean.b, null);
  assert.equal(clean.c, false);
  assert.equal(clean.d, 0);
  assert.equal("landmarks" in clean.e, false);
});

test("rows require a scan id and an owner", () => {
  assert.throws(() => buildScanRow({}, USER.id), /scan-missing-id/);
  assert.throws(() => buildScanRow(scanFixture(), null), /scan-missing-user/);
});

/* ------------------------------------------------------------------ */
/* Database and page wiring (static evidence)                         */
/* ------------------------------------------------------------------ */

const migration = readFileSync("supabase/migrations/202612130001_init.sql", "utf8");
const isolation = readFileSync("supabase/tests/rls_isolation.sql", "utf8");
const config = readFileSync("supabase-config.js", "utf8");
const clientSource = readFileSync("supabase-client.js", "utf8");
const accountSource = readFileSync("account.js", "utf8");
const appSource = readFileSync("app.js", "utf8");

test("migration enables RLS and grants only authenticated owners", () => {
  assert.match(migration, /alter table public\.user_profiles enable row level security/i);
  assert.match(migration, /alter table public\.scan_sessions enable row level security/i);
  assert.match(migration, /revoke all on public\.scan_sessions from anon/i);
  assert.match(migration, /grant select, insert, update, delete on public\.scan_sessions to authenticated/i);
  assert.match(migration, /unique \(user_id, client_scan_id\)/i);
  assert.match(migration, /scan_sessions_user_created_idx/i);
  for (const action of ["select", "insert", "update", "delete"]) {
    assert.match(migration, new RegExp(`for ${action}`, "i"));
  }
});

test("ownership policies use auth.uid for read, insert, update, and delete", () => {
  assert.match(migration, /using \(user_id = \(select auth\.uid\(\)\)\)/i);
  assert.match(migration, /with check \(user_id = \(select auth\.uid\(\)\)\)/i);
  assert.match(migration, /using \(\(select auth\.uid\(\)\) = id\)/i);
  assert.match(migration, /with check \(\(select auth\.uid\(\)\) = id\)/i);
});

test("account deletion is security definer, not a browser-held service key", () => {
  assert.match(migration, /create or replace function public\.delete_own_account\(\)[\s\S]*?security definer/i);
  assert.match(migration, /delete from auth\.users where id = uid/i);
  assert.match(migration, /grant execute on function public\.delete_own_account\(\) to authenticated/i);
  assert.equal(/service_role/i.test(migration), false);
});

test("RLS isolation test exercises anon and both test accounts", () => {
  assert.match(isolation, /User A could read User B scan/);
  assert.match(isolation, /User A inserted a scan owned by User B/);
  assert.match(isolation, /User A changed scan ownership to User B/);
  assert.match(isolation, /User A could read User B survey answers/);
  assert.match(isolation, /deleted .* of User B rows/);
  assert.match(isolation, /rollback;/);
});

test("the public config is browser-safe and holds no secret material", () => {
  assert.match(config, /url\s*:/);
  assert.match(config, /publishableKey\s*:/);
  assert.equal(/service_role\s*:/i.test(config), false);
  assert.equal(/eyJhbGciOi/.test(config), false);
  assert.equal(/db_password|database_password/i.test(config), false);
});

test("one shared client is created and reused", () => {
  const matches = clientSource.match(/createClient\(/g) || [];
  assert.equal(matches.length, 1);
  assert.match(clientSource, /persistSession: true/);
  assert.match(clientSource, /autoRefreshToken: true/);
  assert.match(clientSource, /onAuthStateChange/);
});

test("account page implements real auth, reset, history, export, import, and deletion", () => {
  for (const call of [
    "signUp(", "signInWithPassword(", "signOut(", "resetPasswordForEmail(", "updateUser(",
    "onAuthStateChange(", "deleteOwnAccount(", "exportPayload(", "analyzeLocalImport(", "loadProfile("
  ]) {    assert.ok(accountSource.includes(call), `account.js must use ${call}`);
  }
  assert.equal(/localStorage\.getItem\("userProfile"\).*signed/i.test(accountSource), false);
  assert.match(accountSource, /row\.result_snapshot/);
  assert.match(readFileSync("account.html", "utf8"), /This is the snapshot saved at scan time/);
});

test("scan page and survey load the Supabase client before shared logic", () => {
  for (const file of ["scan.html", "survey.html", "results.html"]) {
    const html = readFileSync(file, "utf8");
    const configAt = html.indexOf("supabase-config.js");
    const cdnAt = html.indexOf("@supabase/supabase-js");
    const clientAt = html.indexOf("supabase-client.js");
    const storeAt = html.indexOf("scan-store.js");
    const appAt = html.indexOf("app.js");
    assert.ok(configAt >= 0 && cdnAt > configAt && clientAt > cdnAt && storeAt > clientAt && appAt > storeAt, `${file} order`);
  }
});

test("results page exposes honest save states and a retry action", () => {
  const html = readFileSync("results.html", "utf8");
  assert.match(html, /id="cloud-save-status"/);
  assert.match(html, /id="retry-cloud-save"/);
  for (const state of [
    "Cloud saved",
    "Saving to cloud",
    "Saved locally — cloud storage not enabled",
    "Cloud save failed — retry available"
  ]) {
    assert.ok(appSource.includes(state), `missing state: ${state}`);
  }
  assert.equal(/Cloud Storage OFF/.test(html + appSource), false, "the results page must not show a fake OFF control");
  assert.match(appSource, /status: result\.status/);
});

test("cloud status is wired independently of the legacy routine panels", () => {
  assert.match(appSource, /if \(document\.getElementById\("cloud-save-status"\)\) \{/);
  const html = readFileSync("results.html", "utf8");
  assert.equal(/id="routine-loading"/.test(html), false);
  assert.match(html, /id="loading"/);
});

test("a local scan is never uploaded into a different account", () => {
  assert.match(appSource, /scanResults\.ownerUserId = session\.user\.id/);
  assert.match(appSource, /scanResults\.ownerUserId !== session\.user\.id/);
  assert.match(appSource, /status: "foreign-owner"/);
  assert.match(appSource, /Legacy scans have no cloudSave marker/);
});

test("cloud-storage consent is server-backed with RLS and never auto-granted by a local flag", () => {
  const consentSource = readFileSync("cloud-consent.js", "utf8");
  const migration = readFileSync("supabase/migrations/202612150002_cloud_consent.sql", "utf8");
  const consentTest = readFileSync("supabase/tests/consent_rls.sql", "utf8");
  assert.match(consentSource, /cloud_storage_consents/);
  assert.match(consentSource, /upsert\(/);
  assert.match(consentSource, /consent_version/);
  assert.match(consentSource, /recorded_at/);
  assert.equal(/localStorage\.getItem\("debloatCloudConsent"\)\s*===\s*"granted"/.test(appSource + accountSource), false);
  assert.match(migration, /create table if not exists public\.cloud_storage_consents/i);
  assert.match(migration, /alter table public\.cloud_storage_consents enable row level security/i);
  assert.match(migration, /revoke all on public\.cloud_storage_consents from anon/i);
  assert.match(migration, /grant select, insert, update on public\.cloud_storage_consents to authenticated/i);
  assert.match(migration, /using \(user_id = \(select auth\.uid\(\)\)\)/i);
  assert.match(migration, /with check \(user_id = \(select auth\.uid\(\)\)\)/i);
  assert.equal(/service_role/i.test(migration), false);
  assert.match(consentTest, /User A could read User B consent/);
  assert.match(consentTest, /User A inserted consent owned by User B/);
  assert.match(consentTest, /User A changed User B consent/);
});

test("scan and survey are gated by a real session when configured", () => {
  assert.match(appSource, /async function enforceScanAuthentication/);
  assert.match(appSource, /window\.location\.replace\("account\.html\?next=scan\.html/);
  assert.match(appSource, /account\.html\?next=scan\.html&from=survey/);
});

test("homepage keeps the real flow and offers Google sign-in without fake auth", () => {
  const html = readFileSync("index.html", "utf8");
  assert.equal(/BYPASS/i.test(html), false);
  assert.equal(/magic-link/.test(html), false);
  assert.equal(/auth-modal/.test(html), false);
  assert.match(html, /href="account\.html"/);
  assert.match(html, /id="google-signin"/);
  assert.match(html, />\s*Continue with Google\s*</);
});

test("Google sign-in is wired on the homepage and the account page", () => {
  for (const source of [appSource, accountSource]) {
    assert.match(source, /signInWithOAuth\(\{/);
    assert.match(source, /provider:\s*"google"/);
    assert.match(source, /redirectTo:\s*new URL\("account\.html", window\.location\.href\)\.href/);
    assert.match(source, /Failed to connect to Google\. Please try again\./);
  }
  assert.match(appSource, /getElementById\("google-signin"\)\?\.addEventListener\("click", handleGoogleLogin\)/);
  assert.match(accountSource, /\$\("google-signin"\)\?\.addEventListener\("click", handleGoogleLogin\)/);
  assert.match(readFileSync("account.html", "utf8"), /id="google-signin"/);
});

test("service worker caches the account system assets", () => {
  const sw = readFileSync("sw.js", "utf8");
  for (const asset of ["/account.html", "/account.js", "/scan-store.js", "/supabase-config.js", "/supabase-client.js", "/privacy.html", "/terms.html", "/docs.html"]) {
    assert.ok(sw.includes(asset), `sw.js must cache ${asset}`);
  }
  assert.match(sw, /debloat-v18/);
});

const SEO_PAGES = ["index.html", "survey.html", "scan.html", "results.html", "account.html", "privacy.html", "terms.html", "docs.html"];

function decodeEntities(value) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&mdash;/g, "\u2014")
    .replace(/&middot;/g, "\u00b7")
    .replace(/&nbsp;/g, " ")
    .replace(/&rsquo;/g, "\u2019")
    .replace(/&ldquo;/g, "\u201c")
    .replace(/&rdquo;/g, "\u201d")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"');
}

function headOf(html) {
  const end = html.indexOf("</head>");
  return end === -1 ? html : html.slice(0, end);
}

test("every page has a unique SEO title under 60 characters", () => {
  const seen = new Map();
  for (const file of SEO_PAGES) {
    const head = headOf(readFileSync(file, "utf8"));
    const match = head.match(/<title>([\s\S]*?)<\/title>/);
    assert.ok(match, `${file} needs a title`);
    const title = decodeEntities(match[1].trim());
    assert.ok(title.length > 0 && title.length < 60, `${file} title is ${title.length} chars: ${title}`);
    assert.equal(seen.has(title), false, `${file} title duplicates ${seen.get(title)}`);
    seen.set(title, file);
  }
});

test("every page has a unique meta description under 200 characters", () => {
  const seen = new Map();
  for (const file of SEO_PAGES) {
    const head = headOf(readFileSync(file, "utf8"));
    const match = head.match(/<meta name="description" content="([^"]*)">/);
    assert.ok(match, `${file} needs a meta description`);
    const description = decodeEntities(match[1].trim());
    assert.ok(description.length > 0 && description.length < 200, `${file} description is ${description.length} chars`);
    assert.equal(seen.has(description), false, `${file} description duplicates ${seen.get(description)}`);
    seen.set(description, file);
  }
});

test("every page carries keywords, canonical, Open Graph, and Twitter tags", () => {
  for (const file of SEO_PAGES) {
    const head = headOf(readFileSync(file, "utf8"));
    assert.match(head, /<meta name="keywords" content="[^"]*facial[^"]*">/, `${file} keywords`);
    assert.match(head, /<link rel="canonical" href="https:\/\/amzloss\.com\//, `${file} canonical`);
    for (const property of ["og:title", "og:description", "og:image", "og:url"]) {
      assert.ok(head.includes(`property="${property}"`), `${file} needs ${property}`);
    }
    for (const name of ["twitter:card", "twitter:title", "twitter:description", "twitter:image"]) {
      assert.ok(head.includes(`name="${name}"`), `${file} needs ${name}`);
    }
  }
});

test("every page links Home, Docs, Privacy, and Terms in the footer", () => {
  for (const file of SEO_PAGES) {
    const html = readFileSync(file, "utf8");
    const footerStart = html.lastIndexOf("<footer");
    assert.ok(footerStart > -1, `${file} needs a footer`);
    const footer = html.slice(footerStart);
    for (const href of ["index.html", "docs.html", "privacy.html", "terms.html"]) {
      assert.ok(footer.includes(`href="${href}"`), `${file} footer needs ${href}`);
    }
  }
});

test("every page navigation links to the docs page", () => {
  for (const file of SEO_PAGES) {
    const html = readFileSync(file, "utf8");
    const firstNav = html.indexOf("<nav");
    const navEnd = html.indexOf("</nav>", firstNav);
    assert.ok(firstNav > -1 && navEnd > firstNav, `${file} needs a nav`);
    assert.ok(html.slice(firstNav, navEnd).includes('href="docs.html"'), `${file} nav needs docs.html`);
  }
});

test("privacy and terms pages contain the required policy language", () => {
  const privacy = readFileSync("privacy.html", "utf8");
  assert.match(privacy, /<h1>Privacy Policy<\/h1>/);
  assert.match(privacy, /MediaPipe/);
  assert.match(privacy, /on your device|locally/i);
  assert.match(privacy, /Supabase/);
  assert.match(privacy, /FIOKIDAHA USEN INIKO/);
  assert.match(privacy, /admin@amzloss\.com/);

  const terms = readFileSync("terms.html", "utf8");
  assert.match(terms, /<h1>Terms of Service<\/h1>/);
  assert.match(terms, /<h2>Medical Disclaimer<\/h2>/);
  assert.match(terms, /not medical advice|not a substitute/i);
  assert.match(terms, /FIOKIDAHA USEN INIKO/);
  assert.match(terms, /admin@amzloss\.com/);
});

test("docs page uses the required headings, CTA, and FAQ schema", () => {
  const docs = readFileSync("docs.html", "utf8");
  assert.match(docs, /<h1>How Debloat Works: AI Facial Analysis Guide<\/h1>/);
  for (const heading of [
    "What is Facial Debloat?",
    "How to take the Face Symmetry Test",
    "Understanding your 6-Zone Analysis",
    "How our AI generates Jawline Exercises"
  ]) {
    assert.ok(docs.includes(`<h2 id=`) && docs.includes(`>${heading}</h2>`), `docs needs h2 ${heading}`);
  }
  assert.match(docs, /<h3>/);
  assert.match(docs, /Ready to test your face symmetry\? <a[^>]*href="scan\.html">Start your free scan here\.<\/a>/);
  assert.match(docs, /"@type": "FAQPage"/);
  assert.match(docs, /"@type": "Question"/);
});

test("index page declares the WebApplication schema", () => {
  const index = readFileSync("index.html", "utf8");
  assert.match(index, /"@type": "WebApplication"/);
  assert.match(index, /"name": "Debloat"/);
  assert.match(index, /"applicationCategory": "HealthApplication"/);
  assert.match(index, /"operatingSystem": "Any"/);
});

test("PWA manifest and homepage use the Debloat branding", () => {
  const manifestSource = readFileSync("manifest.json", "utf8");
  const manifest = JSON.parse(manifestSource);
  assert.equal(manifest.name, "Debloat — Face Wellness");
  assert.equal(manifest.short_name, "Debloat");
  assert.equal(manifest.start_url, "/index.html");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.theme_color, "#0b0f19");
  assert.equal(manifest.background_color, "#0b0f19");

  const iconPaths = manifest.icons.map((icon) => icon.src.split("?")[0]);
  assert.ok(iconPaths.includes("/assets/icon-192x192.png"));
  assert.ok(iconPaths.includes("/assets/icon-512x512.png"));
  for (const icon of manifest.icons) {
    assert.ok(existsSync(icon.src.split("?")[0].replace(/^\//, "")), `missing icon ${icon.src}`);
  }
  assert.ok(manifest.icons.some((icon) => icon.purpose === "any"));
  assert.ok(manifest.icons.some((icon) => icon.purpose === "maskable"));

  const index = readFileSync("index.html", "utf8");
  assert.match(index, /<title>Debloat[^<]*<\/title>/);
  assert.match(index, /rel="manifest" href="manifest\.json"/);
  assert.match(index, /assets\/icon-192x192\.png\?v=2/);
  assert.match(index, /assets\/icon-512x512\.png\?v=2/);
  assert.equal(/(AmzLoss\s*—|Affiliate & Webmaster)/i.test(index + manifestSource), false);
});

test("sitemap lists only the public pages and robots points to it", () => {
  const sitemap = readFileSync("sitemap.xml", "utf8");
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  const expected = ["", "docs.html", "privacy.html", "terms.html"].map((file) => `https://amzloss.com/${file}`);
  assert.deepEqual([...locs].sort(), [...expected].sort());
  assert.equal(new Set(locs).size, 4);
  for (const privatePage of ["survey.html", "scan.html", "results.html", "account.html"]) {
    assert.equal(sitemap.includes(`/${privatePage}`), false, `${privatePage} must stay out of the public sitemap`);
  }
  assert.equal(/amazon|affiliate|blogs\//i.test(sitemap), false);

  const robots = readFileSync("robots.txt", "utf8");
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Sitemap: https:\/\/amzloss\.com\/sitemap\.xml$/m);
});

/* ------------------------------------------------------------------ */
/* Routine snapshot persistence                                        */
/* ------------------------------------------------------------------ */

function routineFixture(overrides = {}) {
  return {
    programTitle: "Stored routine",
    summary: "A short stored routine.",
    durationDays: 1,
    selectedReason: "Based on your answers.",
    safetyNotes: ["Move gently."],
    evidenceNote: "General wellness only.",
    days: [{
      dayNumber: 1,
      focus: "Lymphatic flow",
      duration: "5 minutes",
      exercises: [{ exerciseId: "jaw-release", name: "Jaw release", durationSeconds: 60 }]
    }],
    ...overrides
  };
}

test("routine persistence uses the existing routine_snapshot column and owner update policy", () => {
  assert.match(migration, /routine_snapshot jsonb/i);
  assert.match(
    migration,
    /create policy "scans_update_own"[\s\S]*?on public\.scan_sessions for update[\s\S]*?using \(user_id = \(select auth\.uid\(\)\)\)[\s\S]*?with check \(user_id = \(select auth\.uid\(\)\)\)/i
  );
});

test("a generated routine is saved only after Supabase acknowledges the owner row update", async () => {
  const client = makeClient({ user: USER });
  const storage = makeStorage();
  const savedScan = await saveScan({ client, scan: scanFixture(), storage });
  assert.equal(savedScan.status, "saved");

  const result = await saveRoutineSnapshot({
    client,
    scanId: "scan-1",
    routineSnapshot: routineFixture(),
    storage
  });
  assert.equal(result.status, "saved");
  assert.equal(result.id, savedScan.id);
  assert.equal(result.clientScanId, "scan-1");
  assert.equal(client.state.rows.length, 1, "routine persistence updates the existing scan row");
  assert.equal(client.state.rows[0].routine_snapshot.programTitle, "Stored routine");
  assert.equal(client.state.rows[0].routine_snapshot.days[0].exercises[0].exerciseId, "jaw-release");
  assert.equal(client.state.calls.some((call) => call.action === "update" && call.table === "scan_sessions"), true);
  assert.equal(readPendingRoutines(storage).length, 0, "confirmed saves leave no pending routine");
});

test("routine persistence failure stays queued, deduplicates retries and syncs after acknowledgement", async () => {
  const client = makeClient({ user: USER, failUpdate: true });
  const storage = makeStorage();
  await saveScan({ client, scan: scanFixture(), storage });
  const scan = scanFixture();

  const first = await saveRoutineSnapshot({
    client,
    scanId: scan.scanId,
    routineSnapshot: routineFixture(),
    storage
  });
  assert.equal(first.status, "pending", "an unacknowledged update must not claim saved");
  assert.equal(client.state.rows[0].routine_snapshot, null);
  assert.equal(readPendingRoutines(storage).length, 1);
  assert.equal(readPendingRoutines(storage)[0].userId, USER.id);
  assert.equal(readPendingRoutines(storage)[0].scanId, scan.scanId);

  const second = await saveRoutineSnapshot({
    client,
    scanId: scan.scanId,
    routineSnapshot: routineFixture({ programTitle: "Updated routine" }),
    storage
  });
  assert.equal(second.status, "pending");
  assert.equal(readPendingRoutines(storage).length, 1, "same user and scan must not duplicate the queue");
  assert.equal(readPendingRoutines(storage)[0].routineSnapshot.programTitle, "Updated routine");
  assert.equal(pendingRoutinesForUser(storage, USER.id).length, 1);
  assert.equal(pendingRoutinesForUser(storage, OTHER.id).length, 0);

  // An entry queued for another account is never uploaded by this user.
  queuePendingRoutine(storage, {
    scanId: "foreign-scan",
    routineSnapshot: routineFixture({ programTitle: "Other account routine" }),
    userId: OTHER.id
  });
  assert.equal(readPendingRoutines(storage).length, 2);

  client.state.failUpdate = false;
  const synced = await syncPendingRoutines({ client, storage });
  assert.equal(synced.synced, 1);
  assert.equal(synced.foreign, 1);
  assert.equal(synced.remaining, 1, "only the current user's routine is removed from the queue");
  assert.equal(client.state.rows[0].routine_snapshot.programTitle, "Updated routine");
  assert.equal(client.state.rows.length, 1, "retrying never inserts a duplicate scan row");
  assert.equal(readPendingRoutines(storage)[0].userId, OTHER.id);
});

test("routine persistence does not update rows owned by another account or missing rows", async () => {
  const client = makeClient({ user: USER });
  const storage = makeStorage();
  client.state.rows.push({
    id: "remote-foreign",
    user_id: OTHER.id,
    client_scan_id: "scan-other",
    routine_snapshot: null
  });
  const foreign = await saveRoutineSnapshot({
    client,
    scanId: "scan-other",
    routineSnapshot: routineFixture(),
    storage
  });
  assert.equal(foreign.status, "pending");
  assert.equal(client.state.rows[0].routine_snapshot, null, "another account's row stays untouched");
  assert.equal(readPendingRoutines(storage).length, 1);

  const missing = await saveRoutineSnapshot({
    client,
    scanId: "scan-never-saved",
    routineSnapshot: routineFixture(),
    storage
  });
  assert.equal(missing.status, "pending");
  assert.equal(client.state.rows.length, 1);
  assert.equal(readPendingRoutines(storage).length, 2);
});

test("routine pending queue is scoped to the authenticated owner and clears only after sync", async () => {
  const storage = makeStorage({
    [ROUTINE_PENDING_KEY]: JSON.stringify([
      {
        scanId: "scan-local",
        userId: USER.id,
        routineSnapshot: routineFixture()
      }
    ])
  });
  const signedOut = makeClient({ user: null });
  const unauth = await syncPendingRoutines({ client: signedOut, storage });
  assert.equal(unauth.unauthenticated, true);
  assert.equal(unauth.remaining, 1);
  assert.equal(readPendingRoutines(storage).length, 1);

  const client = makeClient({ user: USER });
  client.state.rows.push({ id: "remote-x", user_id: USER.id, client_scan_id: "scan-local", routine_snapshot: null });
  const synced = await syncPendingRoutines({ client, storage });
  assert.equal(synced.synced, 1);
  assert.equal(synced.remaining, 0);
  assert.equal(client.state.rows[0].routine_snapshot.programTitle, "Stored routine");
  assert.equal(readPendingRoutines(storage).length, 0);
});
