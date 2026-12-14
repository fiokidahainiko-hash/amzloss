/*
 * Routine persistence (pure logic, no DOM, no network of its own).
 *
 * A Supabase client is injected so the logic is testable with a fake client,
 * exactly like `scan-store.mjs`. The database contract lives in
 * `supabase/migrations/202612150001_routines.sql` and is NOT applied by this
 * module.
 *
 * Invariants:
 * - a retry resolves to the row that already exists, never to a second row;
 * - an intentional regeneration uses a new client id and a supersedes link;
 * - deletion goes through `delete_own_routine`, never a direct table delete;
 * - check-ins are bounded by the routine's own duration.
 */

import { validateCheckin } from "./routine-model.mjs";

export function isDuplicateError(error) {
  const code = String(error?.code || "");
  const message = String(error?.message || "");
  return code === "23505" || /duplicate key|already exists/i.test(message);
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

export async function saveRoutine({ client, row }) {
  if (!client) return { status: "invalid", error: "no-client" };
  if (!row?.user_id || !row?.client_routine_id) return { status: "invalid", error: "incomplete-row" };
  const user = await currentUser(client);
  if (!user) return { status: "unauthenticated", clientRoutineId: row.client_routine_id };
  if (user.id !== row.user_id) return { status: "invalid", error: "user-mismatch" };

  try {
    const { data, error } = await client
      .from("routines")
      .insert(row)
      .select("id, client_routine_id")
      .single();
    if (error) {
      if (isDuplicateError(error)) {
        // A retry must resolve to the existing row, not create a second one.
        const { data: existing, error: lookupError } = await client
          .from("routines")
          .select("id, client_routine_id")
          .eq("client_routine_id", row.client_routine_id)
          .maybeSingle();
        if (lookupError || !existing) throw lookupError || error;
        return { status: "saved", duplicate: true, id: existing.id, clientRoutineId: existing.client_routine_id };
      }
      throw error;
    }
    if (!data?.id) throw new Error("routine-not-acknowledged");
    return { status: "saved", duplicate: false, id: data.id, clientRoutineId: data.client_routine_id };
  } catch (error) {
    return { status: "error", clientRoutineId: row.client_routine_id, error: String(error?.message || error) };
  }
}

export async function listRoutines(client) {
  if (!client) return { ok: false, routines: [], error: "no-client" };
  try {
    const { data, error } = await client
      .from("routines")
      .select("id, client_routine_id, created_at, generation_source, duration_days, routine, survey_snapshot, measurement_snapshot, supersedes_routine_id, scan_session_id")
      .order("created_at", { ascending: false });
    if (error) return { ok: false, routines: [], error: error.message };
    return { ok: true, routines: Array.isArray(data) ? data : [] };
  } catch (error) {
    return { ok: false, routines: [], error: String(error?.message || error) };
  }
}

export async function loadRoutine(client, id) {
  if (!client || !id) return { ok: false, routine: null, error: "missing-id" };
  try {
    const { data, error } = await client.from("routines").select("*").eq("id", id).maybeSingle();
    if (error) return { ok: false, routine: null, error: error.message };
    return { ok: true, routine: data || null };
  } catch (error) {
    return { ok: false, routine: null, error: String(error?.message || error) };
  }
}

/** Authorised hard delete: one audit event, children cascade, content gone. */
export async function deleteRoutine(client, id) {
  if (!client?.rpc) return { ok: false, error: "no-client" };
  if (!id) return { ok: false, error: "missing-id" };
  try {
    const { error } = await client.rpc("delete_own_routine", { target_id: id });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}

export async function saveCheckin({ client, routineId, userId, checkinDay, durationDays, adherence, discomfort = false, discomfortNote = null, notes = null }) {
  if (!client) return { ok: false, error: "no-client" };
  if (!routineId || !userId) return { ok: false, error: "missing-id" };
  const validation = validateCheckin({ checkinDay, durationDays, adherence, discomfort, discomfortNote, notes });
  if (!validation.ok) return { ok: false, error: "invalid-checkin", errors: validation.errors };
  try {
    const { data, error } = await client
      .from("routine_checkins")
      .upsert({ user_id: userId, routine_id: routineId, ...validation.row }, { onConflict: "routine_id,checkin_day" })
      .select("id, checkin_day, adherence")
      .single();
    if (error) return { ok: false, error: error.message };
    return { ok: true, checkin: data || null };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}

export async function listCheckins(client, routineId) {
  if (!client || !routineId) return { ok: false, checkins: [], error: "missing-id" };
  try {
    const { data, error } = await client
      .from("routine_checkins")
      .select("id, checkin_day, adherence, discomfort, discomfort_note, notes, created_at")
      .eq("routine_id", routineId)
      .order("checkin_day", { ascending: true });
    if (error) return { ok: false, checkins: [], error: error.message };
    return { ok: true, checkins: Array.isArray(data) ? data : [] };
  } catch (error) {
    return { ok: false, checkins: [], error: String(error?.message || error) };
  }
}

export async function saveFollowup({ client, routineId, userId, adherenceSummary = null, experience = null, discomfortReported = false, followupScanSessionId = null }) {
  if (!client) return { ok: false, error: "no-client" };
  if (!routineId || !userId) return { ok: false, error: "missing-id" };
  try {
    const { data, error } = await client
      .from("routine_followups")
      .upsert({
        user_id: userId,
        routine_id: routineId,
        followup_scan_session_id: followupScanSessionId || null,
        adherence_summary: adherenceSummary,
        experience,
        discomfort_reported: Boolean(discomfortReported)
      }, { onConflict: "routine_id" })
      .select("id, created_at")
      .single();
    if (error) return { ok: false, error: error.message };
    return { ok: true, followup: data || null };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}

export async function loadFollowup(client, routineId) {
  if (!client || !routineId) return { ok: false, followup: null, error: "missing-id" };
  try {
    const { data, error } = await client
      .from("routine_followups")
      .select("id, routine_id, followup_scan_session_id, adherence_summary, experience, discomfort_reported, created_at")
      .eq("routine_id", routineId)
      .maybeSingle();
    if (error) return { ok: false, followup: null, error: error.message };
    return { ok: true, followup: data || null };
  } catch (error) {
    return { ok: false, followup: null, error: String(error?.message || error) };
  }
}

/** Export fragment for routines. No audit rows, no hashes. */
export function routinesExportPayload(routines, exportedAt = new Date().toISOString()) {
  return {
    kind: "debloat-routine-history-export",
    exportedAt,
    routineCount: Array.isArray(routines) ? routines.length : 0,
    routines: (Array.isArray(routines) ? routines : []).map((row) => ({
      clientRoutineId: row.client_routine_id,
      createdAt: row.created_at,
      generationSource: row.generation_source,
      durationDays: row.duration_days,
      survey: row.survey_snapshot,
      measurement: row.measurement_snapshot,
      routine: row.routine
    }))
  };
}

/** Next follow-up suggestion: days 18-21 after creation, once per routine. */
export function followupDueDate(createdAt, windowStart = 18, windowEnd = 21) {
  const created = new Date(createdAt);
  if (Number.isNaN(created.getTime())) return null;
  const start = new Date(created.getTime());
  start.setUTCDate(start.getUTCDate() + windowStart);
  const end = new Date(created.getTime());
  end.setUTCDate(end.getUTCDate() + windowEnd);
  return { start: start.toISOString(), end: end.toISOString() };
}

export function followupDue(createdAt, now = new Date()) {
  const window = followupDueDate(createdAt);
  if (!window) return false;
  const time = now.getTime();
  return time >= new Date(window.start).getTime() && time <= new Date(window.end).getTime();
}
