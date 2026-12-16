/* Generated from scan-store.mjs. Edit the .mjs file and regenerate; do not edit by hand. */
(function () {
"use strict";

/*
 * Cloud scan storage (pure logic, no DOM).
 *
 * The browser build `scan-store.js` is generated from this file and exposes
 * `window.DebloatScanStore`. A Supabase client is injected so the logic can be
 * tested with a fake client.
 *
 * Privacy defaults enforced here:
 * - raw landmark arrays, transformation matrices, images and video are removed;
 * - missing values stay null, never zero;
 * - diagnostics contain derived measurements only.
 */

const SCAN_SCHEMA_VERSION = "1.0.0";
const PENDING_KEY = "debloatPendingScanSaves";
const ROUTINE_PENDING_KEY = "debloatPendingRoutineSaves";

const REMOVED_KEYS = new Set([
  "landmarks",
  "transformationmatrix",
  "matrix",
  "image",
  "images",
  "video",
  "recordings",
  "cloudsave",
  "clouddiagnostic",
  "owneruserid"
]);

function sanitizeForCloud(value, depth = 0) {
  if (value === null || value === undefined) return null;
  if (depth > 12) return null;
  if (Array.isArray(value)) return value.map((item) => sanitizeForCloud(item, depth + 1));
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "object") {
    const output = {};
    for (const [key, item] of Object.entries(value)) {
      if (REMOVED_KEYS.has(key.toLowerCase())) continue;
      output[key] = sanitizeForCloud(item, depth + 1);
    }
    return output;
  }
  return value;
}

function classificationOf(scan) {
  if (scan.classification) return sanitizeForCloud(scan.classification);
  return {
    label: scan.faceShape ?? null,
    confidence: scan.faceShapeConfidence ?? null,
    tendency: scan.faceShapeTendency ?? null,
    widthPattern: scan.faceShapeWidthPattern ?? null
  };
}

function buildScanRow(scan, userId, surveySnapshot = null, diagnostic = null) {
  if (!scan || !scan.scanId) throw new Error("scan-missing-id");
  if (!userId) throw new Error("scan-missing-user");
  const sanitized = sanitizeForCloud(scan);
  return {
    user_id: userId,
    client_scan_id: String(scan.scanId),
    created_at: scan.timestamp || new Date().toISOString(),
    scan_status: scan.validationStatus === "valid" ? "valid" : "incomplete",
    schema_version: SCAN_SCHEMA_VERSION,
    measurement_version: scan.measurementVersion || null,
    scanner_version: scan.scannerVersion || scan.algorithmVersion || null,
    algorithm_version: scan.algorithmVersion || null,
    camera_metadata: sanitized.camera || null,
    survey_snapshot: surveySnapshot ? sanitizeForCloud(surveySnapshot) : null,
    capture_stages: sanitized.captureStages || null,
    measurements: {
      values: sanitized.measurements || null,
      ratios: sanitized.ratios || null,
      asymmetry: sanitized.asymmetry || null
    },
    capture_quality: sanitized.quality || null,
    frame_statistics: sanitized.frameStats || null,
    repeatability: sanitized.repeatability || null,
    classification_confidence: classificationOf(scan),
    diagnostics: diagnostic ? sanitizeForCloud(diagnostic) : null,
    result_snapshot: sanitized,
    routine_snapshot: sanitizeForCloud(scan.routineSnapshot || null)
  };
}

async function currentUser(client) {
  if (!client?.auth?.getSession) return null;
  try {
    const { data, error } = await client.auth.getSession();
    if (error) return null;
    return data?.session?.user || null;
  } catch (error) {
    return null;
  }
}

function isDuplicate(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || "");
  return code === "23505" || /duplicate key|already exists/i.test(message);
}

function readPending(storage) {
  try {
    const value = JSON.parse(storage?.getItem(PENDING_KEY) || "[]");
    return Array.isArray(value) ? value : [];
  } catch (error) {
    return [];
  }
}

function writePending(storage, list) {
  try {
    storage?.setItem(PENDING_KEY, JSON.stringify(list));
  } catch (error) {
    console.warn("[ScanStore] Could not write the pending-sync queue.", error);
  }
}

function queuePending(storage, { scan, surveySnapshot = null, diagnostic = null, userId = null, lastError = null }) {
  if (!scan?.scanId) return readPending(storage);
  // The owner is stored with the entry so a queue created by one account can
  // never be uploaded into a different account on the same device.
  if (!userId) return readPending(storage);
  const existing = readPending(storage).find((entry) => entry.clientScanId === scan.scanId) || null;
  const list = readPending(storage).filter((entry) => entry.clientScanId !== scan.scanId);
  list.push({
    clientScanId: scan.scanId,
    userId,
    queuedAt: existing?.queuedAt || new Date().toISOString(),
    attempts: Number(existing?.attempts) || 0,
    lastError: lastError || existing?.lastError || null,
    lastAttemptAt: new Date().toISOString(),
    scan: sanitizeForCloud(scan),
    surveySnapshot: surveySnapshot ? sanitizeForCloud(surveySnapshot) : null,
    diagnostic: diagnostic ? sanitizeForCloud(diagnostic) : null
  });
  writePending(storage, list);
  return list;
}

/*
 * Once Supabase confirms a save (new row or a resolved duplicate), the matching
 * queued copy for the same account is no longer pending and must be removed.
 */
function clearPendingForScan(storage, userId, clientScanId) {
  if (!storage || !userId || !clientScanId) return;
  const list = readPending(storage);
  const remaining = list.filter((entry) => !(entry.clientScanId === clientScanId && entry.userId === userId));
  if (remaining.length !== list.length) writePending(storage, remaining);
}

/*
 * Resolve a duplicate insert to the row that already exists for this user.
 * The lookup is RLS-scoped to the current user and confirms the scan id so a
 * retry can never be reported as saved without a real row.
 */
async function resolveExistingScan(client, userId, clientScanId) {
  const { data, error } = await client
    .from("scan_sessions")
    .select("id, client_scan_id, user_id")
    .eq("client_scan_id", clientScanId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data?.id || data.client_scan_id !== clientScanId) {
    throw error || new Error("The existing cloud record could not be confirmed.");
  }
  if (data.user_id && data.user_id !== userId) {
    throw new Error("The existing cloud record belongs to another account.");
  }
  return data;
}

async function saveScan({ client, scan, surveySnapshot = null, diagnostic = null, storage = null }) {
  const user = await currentUser(client);
  if (!user) return { status: "unauthenticated", clientScanId: scan?.scanId || null };
  let row;
  try {
    row = buildScanRow(scan, user.id, surveySnapshot, diagnostic);
  } catch (error) {
    return { status: "invalid", clientScanId: scan?.scanId || null, error: error.message };
  }
  try {
    const { data, error } = await client
      .from("scan_sessions")
      .insert(row)
      .select("id, client_scan_id")
      .single();
    if (error) {
      if (isDuplicate(error)) {
        // A retry must resolve to the row that already exists, not to a blind
        // "saved" state. The lookup is RLS-scoped to the current user.
        const existing = await resolveExistingScan(client, user.id, row.client_scan_id);
        clearPendingForScan(storage, user.id, row.client_scan_id);
        return {
          status: "saved",
          duplicate: true,
          id: existing.id,
          clientScanId: existing.client_scan_id
        };
      }
      throw error;
    }
    if (!data?.id) throw new Error("The cloud save was not acknowledged.");
    clearPendingForScan(storage, user.id, row.client_scan_id);
    return {
      status: "saved",
      duplicate: false,
      id: data?.id || null,
      clientScanId: data?.client_scan_id || row.client_scan_id
    };
  } catch (error) {
    const message = String(error?.message || error);
    if (storage) queuePending(storage, { scan, surveySnapshot, diagnostic, userId: user.id, lastError: message });
    return {
      status: "pending",
      clientScanId: row.client_scan_id,
      error: message
    };
  }
}

function pendingForUser(storage, userId) {
  if (!userId) return [];
  return readPending(storage).filter((entry) => entry.userId === userId);
}

async function syncPending({ client, storage }) {
  const list = readPending(storage);
  if (!list.length) return { synced: 0, remaining: 0 };
  const user = await currentUser(client);
  if (!user) return { synced: 0, remaining: list.length, unauthenticated: true };
  let synced = 0;
  let failed = 0;
  const remaining = [];
  let foreign = 0;
  for (const entry of list) {
    // Entries without an owner or owned by a previous account are never
    // uploaded into the current account.
    if (!entry.userId || entry.userId !== user.id) {
      foreign += 1;
      remaining.push(entry);
      continue;
    }
    try {
      const row = buildScanRow(
        entry.scan,
        user.id,
        entry.surveySnapshot,
        entry.diagnostic
      );
      const { data, error } = await client.from("scan_sessions").insert(row).select("id, client_scan_id").single();
      if (error) {
        if (!isDuplicate(error)) throw error;
        await resolveExistingScan(client, user.id, row.client_scan_id);
      } else if (!data?.id || data.client_scan_id !== row.client_scan_id) {
        throw new Error("The cloud save was not acknowledged.");
      }
      synced += 1;
    } catch (error) {
      failed += 1;
      remaining.push({
        ...entry,
        attempts: (Number(entry.attempts) || 0) + 1,
        lastAttemptAt: new Date().toISOString(),
        lastError: String(error?.message || error)
      });
    }
  }
  writePending(storage, remaining);
  return { synced, failed, remaining: remaining.length, foreign };
}

/*
 * Routine snapshots are saved onto the same owner-scoped scan row that already
 * stores `routine_snapshot jsonb`. A routine is only reported as saved after
 * Supabase confirms the updated row id and scan id.
 */
function readPendingRoutines(storage) {
  try {
    const value = JSON.parse(storage?.getItem(ROUTINE_PENDING_KEY) || "[]");
    return Array.isArray(value) ? value : [];
  } catch (error) {
    return [];
  }
}

function writePendingRoutines(storage, list) {
  try {
    storage?.setItem(ROUTINE_PENDING_KEY, JSON.stringify(list));
  } catch (error) {
    console.warn("[ScanStore] Could not write the pending-routine queue.", error);
  }
}

function clearPendingRoutineFor(storage, userId, scanId) {
  if (!storage || !userId || !scanId) return;
  const list = readPendingRoutines(storage);
  const remaining = list.filter((entry) => !(entry.scanId === scanId && entry.userId === userId));
  if (remaining.length !== list.length) writePendingRoutines(storage, remaining);
}

function queuePendingRoutine(storage, { scanId, routineSnapshot, userId, lastError = null }) {
  if (!scanId || !routineSnapshot || !userId) return readPendingRoutines(storage);
  const sanitized = sanitizeForCloud(routineSnapshot);
  if (!sanitized) return readPendingRoutines(storage);
  const list = readPendingRoutines(storage);
  const existing = list.find((entry) => entry.scanId === String(scanId) && entry.userId === userId) || null;
  const remaining = list.filter((entry) => !(entry.scanId === String(scanId) && entry.userId === userId));
  remaining.push({
    scanId: String(scanId),
    userId,
    queuedAt: existing?.queuedAt || new Date().toISOString(),
    attempts: Number(existing?.attempts) || 0,
    lastError: lastError || existing?.lastError || null,
    lastAttemptAt: new Date().toISOString(),
    routineSnapshot: sanitized
  });
  writePendingRoutines(storage, remaining);
  return remaining;
}

function pendingRoutinesForUser(storage, userId) {
  if (!userId) return [];
  return readPendingRoutines(storage).filter((entry) => entry.userId === userId);
}

async function confirmRoutineUpdate(client, userId, scanId, routineSnapshot) {
  const { data, error } = await client
    .from("scan_sessions")
    .update({ routine_snapshot: routineSnapshot })
    .eq("user_id", userId)
    .eq("client_scan_id", String(scanId))
    .select("id, client_scan_id")
    .maybeSingle();
  if (error) throw error;
  if (!data?.id || data?.client_scan_id !== String(scanId)) {
    throw new Error("The saved scan row could not be confirmed for this routine.");
  }
  return data;
}

async function saveRoutineSnapshot({ client, scanId, routineSnapshot, storage = null }) {
  const user = await currentUser(client);
  if (!user) return { status: "unauthenticated", scanId: scanId ? String(scanId) : null };
  if (!scanId || !routineSnapshot) {
    return { status: "invalid", scanId: scanId ? String(scanId) : null, error: "routine-missing" };
  }
  const sanitized = sanitizeForCloud(routineSnapshot);
  if (!sanitized) {
    return { status: "invalid", scanId: String(scanId), error: "routine-missing" };
  }
  try {
    const row = await confirmRoutineUpdate(client, user.id, scanId, sanitized);
    clearPendingRoutineFor(storage, user.id, String(scanId));
    return { status: "saved", id: row.id, clientScanId: String(scanId) };
  } catch (error) {
    const message = String(error?.message || error);
    if (storage) {
      queuePendingRoutine(storage, {
        scanId,
        routineSnapshot: sanitized,
        userId: user.id,
        lastError: message
      });
    }
    return { status: "pending", scanId: String(scanId), error: message };
  }
}

async function syncPendingRoutines({ client, storage }) {
  const list = readPendingRoutines(storage);
  if (!list.length) return { synced: 0, remaining: 0 };
  const user = await currentUser(client);
  if (!user) return { synced: 0, remaining: list.length, unauthenticated: true };
  let synced = 0;
  let failed = 0;
  let foreign = 0;
  const remaining = [];
  for (const entry of list) {
    if (!entry.userId || entry.userId !== user.id) {
      foreign += 1;
      remaining.push(entry);
      continue;
    }
    try {
      if (!entry.scanId || !entry.routineSnapshot) throw new Error("Queued routine is incomplete.");
      await confirmRoutineUpdate(client, user.id, entry.scanId, sanitizeForCloud(entry.routineSnapshot));
      synced += 1;
    } catch (error) {
      failed += 1;
      remaining.push({
        ...entry,
        attempts: (Number(entry.attempts) || 0) + 1,
        lastAttemptAt: new Date().toISOString(),
        lastError: String(error?.message || error)
      });
    }
  }
  writePendingRoutines(storage, remaining);
  return { synced, failed, remaining: remaining.length, foreign };
}

async function listScans(client) {
  if (!client) return { ok: false, scans: [], error: "no-client" };
  try {
    const { data, error } = await client
      .from("scan_sessions")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) return { ok: false, scans: [], error: error.message };
    return { ok: true, scans: Array.isArray(data) ? data : [] };
  } catch (error) {
    return { ok: false, scans: [], error: String(error?.message || error) };
  }
}

async function loadProfile(client, userId) {
  if (!client || !userId) return { ok: false, profile: null, error: "missing-id" };
  try {
    const { data, error } = await client
      .from("user_profiles")
      .select("display_name")
      .eq("id", userId)
      .maybeSingle();
    if (error) return { ok: false, profile: null, error: error.message };
    return { ok: true, profile: data || null };
  } catch (error) {
    return { ok: false, profile: null, error: String(error?.message || error) };
  }
}

async function loadScan(client, id) {
  if (!client || !id) return { ok: false, scan: null, error: "missing-id" };
  try {
    const { data, error } = await client.from("scan_sessions").select("*").eq("id", id).single();
    if (error) return { ok: false, scan: null, error: error.message };
    return { ok: true, scan: data };
  } catch (error) {
    return { ok: false, scan: null, error: String(error?.message || error) };
  }
}

async function deleteScan(client, id) {
  if (!client || !id) return { ok: false, error: "missing-id" };
  try {
    const { error } = await client.from("scan_sessions").delete().eq("id", id);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}

function historyStats(scans) {
  const list = Array.isArray(scans) ? scans : [];
  const dates = list.map((scan) => scan.created_at).filter(Boolean).sort();
  const versions = [...new Set(list.map((scan) => scan.measurement_version).filter(Boolean))];
  return {
    total: list.length,
    latestDate: dates.length ? dates[dates.length - 1] : null,
    measurementVersions: versions
  };
}

function exportPayload({ scans, user = null, exportedAt = new Date().toISOString() }) {
  const list = Array.isArray(scans) ? scans : [];
  return {
    kind: "debloat-scan-history-export",
    exportedAt,
    user: user ? { email: user.email || null } : null,
    containsImages: false,
    containsRawLandmarks: false,
    scanCount: list.length,
    measurementVersions: [...new Set(list.map((scan) => scan.measurement_version).filter(Boolean))],
    scans: list.map((scan) => sanitizeForCloud(scan))
  };
}

function analyzeLocalImport(storage) {
  let scan = null;
  try {
    scan = JSON.parse(storage?.getItem("scanResults") || "null");
  } catch (error) {
    scan = null;
  }
  let diagnostics = [];
  try {
    const value = JSON.parse(storage?.getItem("debloatMeasurementDiagnostics") || "[]");
    diagnostics = Array.isArray(value) ? value : [];
  } catch (error) {
    diagnostics = [];
  }
  const records = [];
  const invalid = [];
  if (scan) {
    const validVersion = typeof scan.measurementVersion === "string" && scan.measurementVersion.length > 0;
    const entry = {
      source: "scanResults",
      clientScanId: scan.scanId || null,
      measurementVersion: scan.measurementVersion || null,
      validationStatus: scan.validationStatus || "unknown",
      timestamp: scan.timestamp || null,
      validVersion
    };
    if (scan.scanId && validVersion) records.push(entry);
    else invalid.push(entry);
  }
  return {
    records,
    invalid,
    diagnosticsFound: diagnostics.length,
    diagnostics: diagnostics.map((item) => ({
      scanSessionId: item.scanSessionId || null,
      scanId: item.scanId || null,
      measurementVersion: item.measurementVersion || null
    }))
  };
}

async function importLocalScan({ client, scan, surveySnapshot = null, diagnostic = null, storage = null }) {
  const result = await saveScan({ client, scan, surveySnapshot, diagnostic, storage });
  return { ...result, source: "local-import" };
}

function mapForComparison(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const snapshot = row.result_snapshot || {};
    return {
      scanId: row.client_scan_id || row.id || null,
      validationStatus: row.scan_status || snapshot.validationStatus || "unknown",
      ratios: row.measurements?.ratios || snapshot.ratios || null,
      faceShapeTendency: row.classification_confidence?.tendency ?? snapshot.faceShapeTendency ?? null,
      classification: row.classification_confidence || snapshot.classification || null,
      validation: snapshot.validation || null
    };
  });
}

async function deleteOwnAccount(client) {
  if (!client?.rpc) return { ok: false, error: "no-client" };
  try {
    const { error } = await client.rpc("delete_own_account");
    if (error) return { ok: false, error: error.message };
    await client.auth.signOut();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}

window.DebloatScanStore = { SCAN_SCHEMA_VERSION, PENDING_KEY, ROUTINE_PENDING_KEY, sanitizeForCloud, buildScanRow, readPending, queuePending, saveScan, pendingForUser, syncPending, readPendingRoutines, queuePendingRoutine, pendingRoutinesForUser, saveRoutineSnapshot, syncPendingRoutines, listScans, loadProfile, loadScan, deleteScan, historyStats, exportPayload, analyzeLocalImport, importLocalScan, mapForComparison, deleteOwnAccount };
})();
