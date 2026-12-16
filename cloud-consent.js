/*
 * Cloud-storage consent for Debloat.
 *
 * Consent is stored against the authenticated Supabase user in
 * public.cloud_storage_consents (see
 * supabase/migrations/202612150002_cloud_consent.sql). localStorage is only a
 * cache of a server-confirmed decision and is never treated as consent on its
 * own. The legacy localStorage-only "debloatCloudConsent" flag is ignored.
 */
(function () {
  "use strict";

  const TABLE = "cloud_storage_consents";
  const CONSENT_VERSION = "2026-12-15";
  const CACHE_KEY = "debloatCloudConsentStateV2";
  const LEGACY_KEY = "debloatCloudConsent";
  const VALID_STATUSES = new Set(["granted", "declined", "revoked"]);

  const memory = new Map();
  let activeModal = null;
  let promptInFlight = null;
  let promptInFlightUser = null;

  function storage() {
    try {
      return window.localStorage || null;
    } catch (error) {
      return null;
    }
  }

  function readCacheMap() {
    const store = storage();
    if (!store) return {};
    try {
      const parsed = JSON.parse(store.getItem(CACHE_KEY) || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function readCachedConsent(userId) {
    if (!userId) return null;
    if (memory.has(userId)) return memory.get(userId);
    const entry = readCacheMap()[userId];
    if (!entry || !entry.status) return null;
    const state = {
      ok: true,
      userId,
      status: VALID_STATUSES.has(entry.status) ? entry.status : "none",
      version: entry.version || null,
      recordedAt: entry.recordedAt || null,
      cached: true
    };
    memory.set(userId, state);
    return state;
  }

  function writeCachedConsent(userId, state) {
    if (!userId) return;
    if (state?.ok) memory.set(userId, state);
    const store = storage();
    if (!store) return;
    try {
      const map = readCacheMap();
      map[userId] = {
        status: state.status,
        version: state.version || null,
        recordedAt: state.recordedAt || null,
        savedAt: new Date().toISOString()
      };
      store.setItem(CACHE_KEY, JSON.stringify(map));
    } catch (error) {
      console.warn("[CloudConsent] Could not cache the confirmed consent state.", error);
    }
  }

  function normalizeError(error) {
    const code = String(error?.code || "");
    const message = String(error?.message || error || "Unknown error");
    const schemaMissing = /42P01|42P02|42703|PGRST204|PGRST205/i.test(code)
      || /does not exist|could not find the table|schema cache|unknown column/i.test(message);
    return {
      ok: false,
      error: schemaMissing
        ? "Cloud storage preferences are not available on the server yet. No preference was saved."
        : "Could not reach the cloud storage settings. Check your connection and try again.",
      errorDetail: message,
      errorCode: code || null,
      schemaMissing
    };
  }

  function stateFromRow(row, userId) {
    if (!row) {
      return { ok: true, userId, status: "none", version: null, recordedAt: null };
    }
    if (row.user_id && row.user_id !== userId) {
      return { ok: false, userId, error: "The consent record belongs to another account.", errorDetail: "owner-mismatch", errorCode: "owner-mismatch", schemaMissing: false };
    }
    if (!VALID_STATUSES.has(row.status)) {
      return { ok: false, userId, error: "The stored cloud-storage preference could not be read.", errorDetail: "invalid-status", errorCode: "invalid-status", schemaMissing: false };
    }
    return {
      ok: true,
      userId,
      status: row.status,
      version: row.consent_version || null,
      recordedAt: row.recorded_at || null
    };
  }

  async function loadConsent(client, userId) {
    if (!client?.from || !userId) {
      return { ok: false, userId: userId || null, error: "Account services are not available right now.", errorDetail: "missing-client", errorCode: "missing-client", schemaMissing: false };
    }
    try {
      const { data, error } = await client
        .from(TABLE)
        .select("user_id, status, consent_version, recorded_at")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) return normalizeError(error);
      const state = stateFromRow(data, userId);
      if (!state.ok) return state;
      writeCachedConsent(userId, state);
      return state;
    } catch (error) {
      return normalizeError(error);
    }
  }

  async function recordConsent(client, userId, status) {
    if (!VALID_STATUSES.has(status)) {
      return { ok: false, userId: userId || null, error: "Invalid cloud-storage preference.", errorDetail: "invalid-status", errorCode: "invalid-status", schemaMissing: false };
    }
    if (!client?.from || !userId) {
      return { ok: false, userId: userId || null, error: "Account services are not available right now.", errorDetail: "missing-client", errorCode: "missing-client", schemaMissing: false };
    }
    if (typeof client.auth?.getSession !== "function") {
      return { ok: false, userId, error: "Could not verify your signed-in account. No preference was saved.", errorDetail: "no-session", errorCode: "no-session", schemaMissing: false };
    }
    try {
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      const sessionUser = sessionData?.session?.user || null;
      if (sessionError || !sessionUser || sessionUser.id !== userId) {
        return { ok: false, userId, error: "Could not verify your signed-in account. No preference was saved.", errorDetail: "owner-mismatch", errorCode: "owner-mismatch", schemaMissing: false };
      }
      const now = new Date().toISOString();
      const row = {
        user_id: sessionUser.id,
        status,
        consent_version: CONSENT_VERSION,
        recorded_at: now,
        updated_at: now
      };
      const { data, error } = await client
        .from(TABLE)
        .upsert(row, { onConflict: "user_id" })
        .select("user_id, status, consent_version, recorded_at")
        .single();
      if (error) return normalizeError(error);
      if (!data || data.user_id !== sessionUser.id) {
        return { ok: false, userId, error: "The server did not confirm your preference. Nothing was recorded.", errorDetail: "no-acknowledgement", errorCode: "no-acknowledgement", schemaMissing: false };
      }
      const state = stateFromRow(data, userId);
      if (!state.ok) return state;
      writeCachedConsent(userId, state);
      return state;
    } catch (error) {
      return normalizeError(error);
    }
  }

  function isGranted(state) {
    return Boolean(state?.ok && state.status === "granted" && state.version === CONSENT_VERSION);
  }

  function shouldPrompt(state) {
    if (!state?.ok) return false;
    if (state.status === "none") return true;
    if (state.status === "granted" && state.version !== CONSENT_VERSION) return true;
    return false;
  }

  function isGrantedCached(userId) {
    return isGranted(readCachedConsent(userId));
  }

  const MODAL_HTML = `
    <div class="dcc-dialog" id="debloat-consent-dialog" role="dialog" aria-modal="true" aria-labelledby="debloat-consent-title" aria-describedby="debloat-consent-desc" tabindex="-1">
      <p class="dcc-eyebrow">Cloud storage</p>
      <h2 id="debloat-consent-title">Keep your scan history with you.</h2>
      <p class="dcc-lead" id="debloat-consent-desc">Enabling cloud storage lets you retrieve your saved scan records whenever you sign in to the same Debloat account, including from another device.</p>
      <div class="dcc-columns">
        <section class="dcc-panel" aria-labelledby="debloat-consent-stored-title">
          <h3 id="debloat-consent-stored-title">What is stored in your private account</h3>
          <ul>
            <li>Completed facial measurement results.</li>
            <li>Relevant derived scan information, such as ratios, classification tendency, capture quality and repeatability.</li>
            <li>Necessary survey information associated with the scan results.</li>
            <li>Scan dates, measurement versions and scan history records.</li>
            <li>Routine records, once persistent routine storage is implemented.</li>
          </ul>
        </section>
        <section class="dcc-panel" aria-labelledby="debloat-consent-never-title">
          <h3 id="debloat-consent-never-title">What is never uploaded</h3>
          <ul>
            <li>Camera images.</li>
            <li>Camera video.</li>
            <li>Raw facial landmark coordinates.</li>
            <li>Face identity templates.</li>
          </ul>
        </section>
      </div>
      <p class="dcc-note">This choice covers cloud storage only and is separate from AI processing. When you ask Debloat to generate a routine, your survey answers, derived measurements and exercise history are sent to the AI provider through our routine service; that is a separate request you make and is described in the <a href="privacy.html" target="_blank" rel="noopener">Privacy Policy</a>. Enabling cloud storage does not opt you into any other AI processing.</p>
      <label class="dcc-check" for="debloat-consent-checkbox">
        <input id="debloat-consent-checkbox" type="checkbox">
        <span>I agree to Debloat storing my scan records and the information described above in my private account.</span>
      </label>
      <p id="debloat-consent-error" class="dcc-error" role="alert" hidden></p>
      <p id="debloat-consent-status" class="dcc-status" role="status" aria-live="polite"></p>
      <div class="dcc-actions">
        <button id="debloat-consent-primary" class="dcc-primary" type="button" disabled>Enable Cloud Storage & Continue</button>
        <button id="debloat-consent-secondary" class="dcc-secondary" type="button">Not now — continue without cloud storage</button>
      </div>
      <p class="dcc-footnote">Without cloud storage, completed scans stay on this device and will not automatically appear in your account on another device. You can enable cloud storage later in <a href="account.html#settings-title">Account Settings</a>. You can also turn it off there at any time; pending local scans are kept and existing cloud records are not deleted automatically.</p>
    </div>`;

  const MODAL_STYLES = `
    .dcc-backdrop { position: fixed; inset: 0; z-index: 10000; display: flex; align-items: center; justify-content: center; padding: clamp(14px, 4vw, 32px); box-sizing: border-box; overflow-x: hidden; overflow-y: auto; background: radial-gradient(circle at 15% 0%, rgba(0, 229, 255, .16), transparent 45%), radial-gradient(circle at 90% 100%, rgba(184, 41, 255, .16), transparent 45%), rgba(5, 8, 15, .86); backdrop-filter: blur(6px); }
    .dcc-backdrop[hidden] { display: none !important; }
    .dcc-dialog { position: relative; width: min(100%, 680px); max-width: 100%; max-height: calc(100dvh - 28px); overflow-y: auto; overflow-x: hidden; box-sizing: border-box; padding: clamp(20px, 4vw, 34px); color: #fff; border: 1px solid rgba(0, 229, 255, .28); border-radius: 20px; background: linear-gradient(160deg, #131c30 0%, #0d1424 55%, #151024 100%); box-shadow: 0 32px 90px rgba(0, 0, 0, .6), 0 0 0 1px rgba(184, 41, 255, .12); font-family: Inter, system-ui, -apple-system, "Segoe UI", sans-serif; overflow-wrap: anywhere; }
    .dcc-dialog::before { content: ""; position: absolute; top: 0; left: 24px; right: 24px; height: 3px; border-radius: 0 0 4px 4px; background: linear-gradient(90deg, #00e5ff, #b829ff); }
    .dcc-dialog:focus { outline: none; }
    .dcc-eyebrow { margin: 0 0 10px; color: #7cecff; font-size: .72rem; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; }
    .dcc-dialog h2 { margin: 0 0 10px; color: #fff; font-size: clamp(1.35rem, 4vw, 1.85rem); line-height: 1.18; letter-spacing: -.02em; }
    .dcc-lead { margin: 0 0 18px; color: #d5e0f2; font-size: .94rem; line-height: 1.6; }
    .dcc-columns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 0 0 16px; }
    .dcc-panel { min-width: 0; padding: 14px 16px; border: 1px solid rgba(124, 236, 255, .16); border-radius: 14px; background: rgba(255, 255, 255, .035); }
    .dcc-panel h3 { margin: 0 0 8px; color: #fff; font-size: .86rem; line-height: 1.35; }
    .dcc-panel ul { margin: 0; padding-left: 18px; color: #bcc9de; font-size: .8rem; line-height: 1.55; }
    .dcc-panel li + li { margin-top: 4px; }
    .dcc-note { margin: 0 0 16px; color: #b9c6db; font-size: .8rem; line-height: 1.6; }
    .dcc-dialog a { color: #7cecff; text-decoration: underline; text-underline-offset: 2px; }
    .dcc-dialog a:focus-visible { outline: 2px solid #7cecff; outline-offset: 3px; border-radius: 4px; }
    .dcc-check { display: flex; gap: 11px; align-items: flex-start; margin: 0 0 12px; padding: 13px 14px; color: #eef4ff; border: 1px solid rgba(124, 236, 255, .22); border-radius: 12px; background: rgba(0, 229, 255, .05); font-size: .86rem; line-height: 1.5; cursor: pointer; }
    .dcc-check input { flex: none; width: 19px; height: 19px; margin: 1px 0 0; accent-color: #00e5ff; }
    .dcc-check input:focus-visible { outline: 2px solid #7cecff; outline-offset: 3px; }
    .dcc-error { margin: 0 0 12px; padding: 10px 12px; color: #ffc2cb; border: 1px solid rgba(255, 107, 129, .45); border-radius: 10px; background: rgba(255, 107, 129, .1); font-size: .8rem; line-height: 1.5; }
    .dcc-error[hidden] { display: none !important; }
    .dcc-status { min-height: 1.1em; margin: 0 0 10px; color: #9fb0c9; font-size: .78rem; }
    .dcc-status:empty { display: none; }
    .dcc-actions { display: flex; flex-direction: column; gap: 10px; }
    .dcc-primary, .dcc-secondary { width: 100%; min-height: 46px; padding: 12px 16px; border-radius: 12px; font: inherit; font-size: .88rem; font-weight: 800; cursor: pointer; transition: transform 140ms ease, opacity 140ms ease, border-color 140ms ease; }
    .dcc-primary { color: #041018; border: 0; background: linear-gradient(90deg, #00e5ff, #b829ff); box-shadow: 0 10px 26px rgba(0, 229, 255, .18); }
    .dcc-primary:disabled { opacity: .42; cursor: not-allowed; box-shadow: none; }
    .dcc-secondary { color: #e8f0ff; border: 1px solid rgba(213, 224, 242, .28); background: rgba(255, 255, 255, .03); }
    .dcc-secondary:hover:not(:disabled) { border-color: rgba(124, 236, 255, .55); }
    .dcc-primary:focus-visible, .dcc-secondary:focus-visible { outline: 2px solid #7cecff; outline-offset: 3px; }
    .dcc-primary:hover:not(:disabled) { filter: saturate(1.08); }
    .dcc-primary:disabled:hover, .dcc-secondary:disabled:hover { transform: none; }
    .dcc-primary:disabled:focus-visible { outline: none; }
    .dcc-primary:disabled + .dcc-secondary { margin-top: 0; }
    .dcc-footnote { margin: 14px 0 0; color: #93a3bc; font-size: .75rem; line-height: 1.55; }
    @media (max-width: 600px) {
      .dcc-backdrop { align-items: flex-start; padding: 12px; }
      .dcc-dialog { padding: 22px 16px; border-radius: 16px; max-height: none; }
      .dcc-columns { grid-template-columns: minmax(0, 1fr); }
      .dcc-actions { gap: 8px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .dcc-primary, .dcc-secondary { transition: none; }
    }`;

  function ensureModal() {
    if (typeof document === "undefined") return null;
    const existing = document.getElementById("debloat-consent-modal");
    if (existing) return existing;
    if (!document.body) return null;
    if (!document.getElementById("debloat-consent-styles")) {
      const style = document.createElement("style");
      style.id = "debloat-consent-styles";
      style.textContent = MODAL_STYLES;
      document.head?.appendChild?.(style) || document.body.appendChild(style);
    }
    const root = document.createElement("div");
    root.id = "debloat-consent-modal";
    root.className = "dcc-backdrop";
    root.hidden = true;
    root.innerHTML = MODAL_HTML;
    document.body.appendChild(root);
    return root;
  }

  function modalElements() {
    ensureModal();
    if (typeof document === "undefined") return null;
    const root = document.getElementById("debloat-consent-modal");
    const dialog = document.getElementById("debloat-consent-dialog");
    const checkbox = document.getElementById("debloat-consent-checkbox");
    const primary = document.getElementById("debloat-consent-primary");
    const secondary = document.getElementById("debloat-consent-secondary");
    const error = document.getElementById("debloat-consent-error");
    const status = document.getElementById("debloat-consent-status");
    if (!root || !dialog || !checkbox || !primary || !secondary) return null;
    return { root, dialog, checkbox, primary, secondary, error, status };
  }

  function showConsentModal({ client, userId, onDecision }) {
    const elements = modalElements();
    if (!elements) {
      return Promise.resolve({ prompted: false, ok: false, error: "The consent dialog could not be displayed." });
    }
    return new Promise((resolve) => {
      const { root, dialog, checkbox, primary, secondary, error, status } = elements;
      const previousFocus = typeof document !== "undefined" ? document.activeElement : null;
      const previousOverflow = document.body?.style?.overflow || "";
      let saving = false;
      let declineFallback = false;
      let settled = false;

      checkbox.checked = false;
      checkbox.disabled = false;
      primary.disabled = true;
      primary.textContent = "Enable Cloud Storage & Continue";
      secondary.textContent = "Not now — continue without cloud storage";
      secondary.disabled = false;
      if (error) {
        error.hidden = true;
        error.textContent = "";
      }
      if (status) status.textContent = "";
      root.hidden = false;
      if (dialog && typeof dialog.setAttribute === "function") dialog.setAttribute("aria-busy", "false");
      if (document.body?.style) document.body.style.overflow = "hidden";
      try { dialog?.focus?.(); } catch (errorFocus) { /* focus is best-effort */ }

      const syncPrimary = () => {
        if (primary) primary.disabled = saving || !checkbox.checked;
      };
      const setSaving = (next) => {
        saving = next;
        checkbox.disabled = next || declineFallback;
        secondary.disabled = next;
        if (dialog && typeof dialog.setAttribute === "function") dialog.setAttribute("aria-busy", String(next));
        if (status) status.textContent = next ? "Saving your choice\u2026" : "";
        syncPrimary();
      };
      const showError = (message) => {
        if (!error) return;
        error.textContent = message || "Could not save your choice. Please try again.";
        error.hidden = false;
      };
      const clearError = () => {
        if (!error) return;
        error.hidden = true;
        error.textContent = "";
      };
      const finish = (result) => {
        if (settled) return;
        settled = true;
        root.hidden = true;
        if (document.body?.style) document.body.style.overflow = previousOverflow;
        if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
          document.removeEventListener("keydown", onKeydown, true);
        }
        checkbox.onchange = null;
        primary.onclick = null;
        secondary.onclick = null;
        try { previousFocus?.focus?.(); } catch (errorFocus) { /* ignore */ }
        const finalResult = { prompt: true, ...result };
        if (activeModal && activeModal.elements === elements) activeModal = null;
        try {
          if (typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
            window.dispatchEvent(new CustomEvent("debloat:consent-changed", {
              detail: { userId, status: finalResult.status, persisted: finalResult.persisted, state: finalResult.state || null }
            }));
          }
        } catch (errorEvent) { /* event dispatch is best-effort */ }
        if (typeof onDecision === "function") {
          try { onDecision(finalResult); } catch (errorCallback) { console.warn("[CloudConsent] Decision handler failed.", errorCallback); }
        }
        resolve(finalResult);
      };

      function onKeydown(event) {
        if (root.hidden || settled) return;
        if (event.key === "Escape") {
          event.preventDefault?.();
          if (!saving && !secondary.disabled) secondary.onclick?.();
          return;
        }
        if (event.key !== "Tab") return;
        const focusables = typeof dialog?.querySelectorAll === "function"
          ? [...dialog.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
            .filter((element) => !element.hidden)
          : [];
        if (!focusables.length) {
          event.preventDefault?.();
          dialog?.focus?.();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const current = document.activeElement;
        if (event.shiftKey && (current === first || current === dialog)) {
          event.preventDefault?.();
          last.focus?.();
        } else if (!event.shiftKey && current === last) {
          event.preventDefault?.();
          first.focus?.();
        }
      }

      checkbox.onchange = () => {
        clearError();
        syncPrimary();
      };
      primary.onclick = async () => {
        if (saving || !checkbox.checked) return;
        clearError();
        setSaving(true);
        const result = await recordConsent(client, userId, "granted");
        if (result.ok) {
          finish({ status: "granted", persisted: true, ok: true, state: result });
          return;
        }
        setSaving(false);
        showError(result.error);
        syncPrimary();
      };
      secondary.onclick = async () => {
        if (saving) return;
        if (declineFallback) {
          finish({ status: "declined", persisted: false, ok: false, error: (error && error.textContent) || "Not recorded", state: null });
          return;
        }
        clearError();
        setSaving(true);
        const result = await recordConsent(client, userId, "declined");
        if (result.ok) {
          finish({ status: "declined", persisted: true, ok: true, state: result });
          return;
        }
        setSaving(false);
        declineFallback = true;
        secondary.textContent = "Continue without cloud storage";
        showError(`${result.error} You can continue without cloud storage; it stays off on this device.`);
      };

      if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        document.addEventListener("keydown", onKeydown, true);
      }
      activeModal = {
        userId,
        elements,
        finish,
        close: () => finish({ status: "cancelled", persisted: false, ok: false, state: null })
      };
    });
  }

  function maybePrompt({ client, user, onDecision } = {}) {
    const userId = user?.id || null;
    if (!client || !userId) return Promise.resolve({ prompted: false, ok: false, reason: "not-signed-in" });
    // Several pages ask for consent during startup and again on an auth-state
    // event. Share one in-flight check/prompt so the dialog cannot be opened
    // twice with duplicate handlers.
    if (promptInFlight && promptInFlightUser === userId) return promptInFlight;
    if (activeModal) {
      if (activeModal.userId === userId) return activeModal.promise || Promise.resolve({ prompted: true, pending: true });
      activeModal.close?.();
    }
    const promise = (async () => {
      const state = await loadConsent(client, userId);
      if (!state.ok) {
        return { prompted: false, ok: false, error: state.error, schemaMissing: Boolean(state.schemaMissing), state };
      }
      if (!shouldPrompt(state)) {
        return { prompted: false, ok: true, status: state.status, state };
      }
      const modalPromise = showConsentModal({ client, userId, onDecision });
      if (activeModal) {
        activeModal.userId = userId;
        activeModal.promise = modalPromise;
      }
      return modalPromise;
    })();
    promptInFlight = promise;
    promptInFlightUser = userId;
    const clear = () => {
      if (promptInFlight === promise) {
        promptInFlight = null;
        promptInFlightUser = null;
      }
    };
    promise.then(clear, clear);
    return promise;
  }

  function closeModal() {
    if (activeModal) activeModal.close?.();
  }

  window.DebloatCloudConsent = {
    TABLE,
    CONSENT_VERSION,
    CACHE_KEY,
    LEGACY_KEY,
    loadConsent,
    recordConsent,
    isGranted,
    shouldPrompt,
    readCachedConsent,
    isGrantedCached,
    maybePrompt,
    closeModal
  };
})();
