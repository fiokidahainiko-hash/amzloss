/*
 * Account page controller: Supabase Auth, private scan history, comparison,
 * export, local import, and account deletion.
 *
 * The authenticated Supabase session is the only source of truth. Nothing here
 * treats a stored email address as a login.
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const bridge = () => window.DebloatSupabase;
  const store = () => window.DebloatScanStore;
  const consentApi = () => window.DebloatCloudConsent;

  let client = null;
  let session = null;
  let rows = [];
  let mode = "signin";
  let redirecting = false;
  let sessionReady = false;
  let consentState = null;
  let consentSaving = false;
  let consentLoadToken = 0;

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    wire();
    const b = bridge();
    if (!b || typeof b.isConfigured !== "function" || !b.isConfigured()) {
      $("setup-notice").hidden = false;
      return;
    }
    client = b.getClient();
    if (!client) {
      $("setup-notice").hidden = false;
      return;
    }
    $("auth-area").hidden = false;

    const params = new URLSearchParams(window.location.search);
    if (params.get("verified") === "1") {
      setMessage("auth-message", "Your email is verified. Sign in to continue.", "success");
    }
    // Supabase returns OAuth failures in the query or hash. Surface a short,
    // non-technical message instead of leaving the user on a blank auth card.
    const hashParams = new URLSearchParams(String(window.location.hash || "").replace(/^#/, ""));
    const oauthError = params.get("error_description") || params.get("error")
      || hashParams.get("error_description") || hashParams.get("error");
    if (oauthError) {
      console.warn("[Auth] Google sign-in returned an error:", oauthError);
      setMessage("auth-message", "Google sign-in did not complete. Please try again.", "error");
    }
    const requested = params.get("mode");
    if (requested === "signup" || requested === "forgot" || requested === "reset") setMode(requested);

    setConsentControlsLoading();

    b.onAuthStateChange((event, nextSession) => {
      if (event === "PASSWORD_RECOVERY") {
        $("auth-area").hidden = false;
        $("dashboard").hidden = true;
        setMode("reset");
        return;
      }
      // Never evaluate consent before the initial session restoration finishes.
      if (!sessionReady) return;
      renderSession(nextSession);
    });

    const initial = await b.getSession();
    sessionReady = true;
    if (mode === "reset") {
      $("auth-area").hidden = false;
      $("dashboard").hidden = true;
      setMode("reset");
      return;
    }
    renderSession(initial);
  }

  function wire() {
    document.querySelectorAll("[data-auth-mode]").forEach((tab) => {
      tab.addEventListener("click", () => setMode(tab.dataset.authMode));
    });
    $("auth-form")?.addEventListener("submit", handleAuthSubmit);
    $("google-signin")?.addEventListener("click", handleGoogleLogin);
    $("forgot-link")?.addEventListener("click", () => setMode("forgot"));
    $("back-link")?.addEventListener("click", () => setMode("signin"));
    $("forgot-form")?.addEventListener("submit", handleForgot);
    $("reset-form")?.addEventListener("submit", handleReset);
    $("signout-btn")?.addEventListener("click", handleSignOut);
    document.querySelectorAll("[data-signout]").forEach((button) => {
      if (button.id !== "signout-btn") button.addEventListener("click", handleSignOut);
    });
    $("cloud-consent")?.addEventListener("change", handleConsentToggle);
    $("consent-retry")?.addEventListener("click", () => {
      if (session?.user) loadDashboard(session.user);
    });
    $("export-all")?.addEventListener("click", exportAll);
    $("import-local")?.addEventListener("click", importLocal);
    $("delete-account")?.addEventListener("click", handleDeleteAccount);
    $("compare-btn")?.addEventListener("click", compareSelected);
    $("sync-now")?.addEventListener("click", syncNow);
    $("detail-close")?.addEventListener("click", () => { $("detail-modal").hidden = true; });
    $("detail-modal")?.addEventListener("click", (event) => {
      if (event.target.id === "detail-modal") $("detail-modal").hidden = true;
    });
    $("history-list")?.addEventListener("click", handleHistoryClick);
    $("history-list")?.addEventListener("change", updateCompareButton);
    $("routines-list")?.addEventListener("click", handleRoutinesClick);
    $("routines-list")?.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const card = event.target?.closest?.("[data-routine-id]");
      if (!card) return;
      event.preventDefault();
      handleRoutinesClick(event);
    });
    $("today-routine")?.addEventListener("click", handleRoutinesClick);
    $("today-routine")?.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const card = event.target?.closest?.("[data-routine-id]");
      if (!card) return;
      event.preventDefault();
      handleRoutinesClick(event);
    });
    $("today-latest")?.addEventListener("click", (event) => {
      const card = event.target?.closest?.("[data-today-latest]");
      if (!card) return;
      const latest = rows[0];
      if (latest) viewScan(latest);
    });
    $("today-latest")?.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const card = event.target?.closest?.("[data-today-latest]");
      if (!card) return;
      event.preventDefault();
      const latest = rows[0];
      if (latest) viewScan(latest);
    });
    wireDashTabs();
    window.addEventListener("debloat:scan-saved", () => {
      if (session?.user && !$("dashboard").hidden) loadDashboard(session.user);
    });
  }

  /* ---------------- Dashboard time-horizon tabs ---------------- */

  function queryAll(selector) {
    return typeof document.querySelectorAll === "function" ? Array.from(document.querySelectorAll(selector)) : [];
  }

  function setDashTab(name) {
    const target = name || "today";
    const tabs = queryAll("[data-dash-tab]");
    const panels = queryAll("[data-dash-panel]");
    tabs.forEach((tab) => {
      const active = tab.dataset.dashTab === target;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    panels.forEach((panel) => {
      panel.hidden = panel.dataset.dashPanel !== target;
    });
  }

  function wireDashTabs() {
    const tabs = queryAll("[data-dash-tab]");
    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => setDashTab(tab.dataset.dashTab));
      tab.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowRight" && event.key !== "ArrowLeft" && event.key !== "Home" && event.key !== "End") return;
        event.preventDefault();
        let nextIndex = index;
        if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
        if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
        if (event.key === "Home") nextIndex = 0;
        if (event.key === "End") nextIndex = tabs.length - 1;
        const next = tabs[nextIndex];
        if (!next) return;
        setDashTab(next.dataset.dashTab);
        if (typeof next.focus === "function") next.focus();
      });
    });
    queryAll("[data-dash-jump]").forEach((button) => {
      button.addEventListener("click", () => setDashTab(button.dataset.dashJump));
    });
  }

  /* ---------------- Authentication ---------------- */

  function setMode(next) {
    mode = next;
    const signup = next === "signup";
    const forgot = next === "forgot";
    const reset = next === "reset";
    $("auth-form").hidden = forgot || reset;
    $("google-signin").hidden = forgot || reset;
    $("auth-divider").hidden = forgot || reset;
    $("forgot-form").hidden = !forgot;
    $("reset-form").hidden = !reset;
    $("name-field").hidden = !signup;
    $("confirm-field").hidden = !signup;
    $("forgot-link").hidden = forgot || reset;
    $("back-link").hidden = !forgot;
    $("tab-signin").classList.toggle("is-active", next === "signin");
    $("tab-signup").classList.toggle("is-active", signup);
    $("tab-signin").setAttribute("aria-selected", String(next === "signin"));
    $("tab-signup").setAttribute("aria-selected", String(signup));
    $("auth-title").textContent = signup
      ? "Create your account"
      : reset
        ? "Reset your password"
        : forgot
          ? "Forgot your password?"
          : "Sign in";
    $("auth-subtitle").textContent = signup
      ? "One account keeps your scan history private and available on any device."
      : reset
        ? "Choose a new password for your account."
        : forgot
          ? "Enter your account email to receive a reset link."
          : "Sign in to keep your facial scan history across devices. Camera images never leave your device.";
    $("auth-submit").textContent = signup ? "Create account" : "Sign in";
    $("auth-password").autocomplete = signup ? "new-password" : "current-password";
    hideMessage("auth-message");
  }

  async function handleAuthSubmit(event) {
    event.preventDefault();
    const signup = mode === "signup";
    const email = $("auth-email").value.trim();
    const password = $("auth-password").value;
    const name = $("auth-name").value.trim();
    const confirm = $("auth-confirm").value;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return setMessage("auth-message", "Enter a valid email address.", "error");
    }
    if (password.length < 8) {
      return setMessage("auth-message", "Password must be at least 8 characters.", "error");
    }
    if (signup) {
      if (name.length < 2) return setMessage("auth-message", "Enter your full name.", "error");
      if (password !== confirm) return setMessage("auth-message", "The passwords do not match.", "error");
    }

    setBusy($("auth-submit"), true);
    hideMessage("auth-message");
    try {
      if (signup) {
        const verifyTarget = new URL(bridge().redirectUrl("verified"), window.location.href);
        const next = safeNext();
        if (next) verifyTarget.searchParams.set("next", next);
        const { data, error } = await client.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: name },
            emailRedirectTo: verifyTarget.href
          }
        });
        if (error) throw error;
        if (data.session) {
          setMessage("auth-message", "Account created. You are signed in.", "success");
          renderSession(data.session);
        } else if (Array.isArray(data.user?.identities) && data.user.identities.length === 0) {
          setMessage("auth-message", "If this email already has an account, sign in or reset your password.", "info");
        } else {
          setMessage("auth-message", "Account created. Check your email to verify your address, then sign in.", "success");
        }
      } else {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        setMessage("auth-message", "Signed in.", "success");
        renderSession(data.session);
      }
    } catch (error) {
      setMessage("auth-message", friendlyAuthError(error), "error");
    } finally {
      setBusy($("auth-submit"), false);
    }
  }

  async function handleForgot(event) {
    event.preventDefault();
    const email = $("forgot-email").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return setMessage("auth-message", "Enter a valid email address.", "error");
    }
    setBusy($("forgot-submit"), true);
    try {
      const { error } = await client.auth.resetPasswordForEmail(email, {
        redirectTo: bridge().redirectUrl("recovery")
      });
      if (error && !/rate limit/i.test(error.message || "")) throw error;
      setMessage("auth-message", "If an account exists for that email, a password reset link is on its way.", "success");
    } catch (error) {
      setMessage("auth-message", friendlyAuthError(error), "error");
    } finally {
      setBusy($("forgot-submit"), false);
    }
  }

  async function handleReset(event) {
    event.preventDefault();
    const password = $("reset-password").value;
    const confirm = $("reset-confirm").value;
    if (password.length < 8) return setMessage("auth-message", "Password must be at least 8 characters.", "error");
    if (password !== confirm) return setMessage("auth-message", "The passwords do not match.", "error");
    setBusy($("reset-submit"), true);
    try {
      const { error } = await client.auth.updateUser({ password });
      if (error) throw error;
      setMessage("auth-message", "Password updated. You can continue.", "success");
      window.history.replaceState({}, "", window.location.pathname);
      setMode("signin");
      const current = await bridge().getSession();
      renderSession(current);
    } catch (error) {
      setMessage("auth-message", friendlyAuthError(error), "error");
    } finally {
      setBusy($("reset-submit"), false);
    }
  }

  async function handleSignOut() {
    consentApi()?.closeModal?.();
    await client.auth.signOut();
    session = null;
    rows = [];
    consentState = null;
    consentLoadToken += 1;
    $("history-list").innerHTML = "";
    if ($("routines-list")) $("routines-list").innerHTML = "";
    if ($("routines-empty")) $("routines-empty").hidden = false;
    if ($("local-scans-list")) $("local-scans-list").innerHTML = "";
    if ($("detail-modal")) $("detail-modal").hidden = true;
    $("compare-panel").hidden = true;
    $("dashboard").hidden = true;
    $("auth-area").hidden = false;
    setConsentControlsLoading();
    setMode("signin");
    setMessage("auth-message", "Signed out.", "info");
  }

  async function handleGoogleLogin() {
    const button = $("google-signin");
    if (!client) {
      setMessage("auth-message", "Account services are not configured yet.", "error");
      return;
    }
    if (button) button.disabled = true;
    setMessage("auth-message", "Redirecting to Google\u2026", "info");
    try {
      const { error } = await client.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: new URL("account.html", window.location.href).href }
      });
      if (error) throw error;
      // On success the browser leaves this page for Google. The button stays
      // disabled so a second click cannot start a duplicate flow.
    } catch (error) {
      console.error("Google login failed:", error?.message || error);
      if (button) button.disabled = false;
      setMessage("auth-message", "Failed to connect to Google. Please try again.", "error");
    }
  }

  function renderSession(nextSession) {
    session = nextSession || null;
    if (mode === "reset") {
      $("auth-area").hidden = false;
      $("dashboard").hidden = true;
      return;
    }
    if (session?.user) {
      const user = session.user;
      $("auth-area").hidden = true;
      $("dashboard").hidden = false;
      loadDashboard(user).then(() => maybePromptConsent(user)).then((decision) => {
        if (!session?.user || session.user.id !== user.id) return null;
        if (decision?.prompted && decision.persisted) {
          return loadDashboard(user).then(() => decision);
        }
        return decision;
      }).then(() => {
        if (!session?.user) return;
        const next = safeNext();
        if (next && !redirecting) {
          redirecting = true;
          window.location.replace(next);
        }
      }).catch((error) => {
        console.warn("[Account] Session startup failed.", error);
      });
    } else {
      consentState = null;
      $("dashboard").hidden = true;
      $("auth-area").hidden = false;
      setConsentControlsLoading();
    }
  }

  async function maybePromptConsent(user) {
    const api = consentApi();
    if (!api?.maybePrompt || !client || !user?.id) return null;
    try {
      const decision = await api.maybePrompt({
        client,
        user,
        onDecision: (result) => {
          if (!result?.persisted) return;
          if (result.status === "granted") {
            setMessage("dash-message", "Cloud storage enabled. Completed scans will now be saved to your private account.", "success");
          } else if (result.status === "declined") {
            setMessage("dash-message", "Cloud storage is off. Scans stay on this device and will not automatically appear in another device. You can enable cloud storage later in Account Settings.", "info");
          }
        }
      });
      return decision;
    } catch (error) {
      console.warn("[Account] Consent prompt failed.", error);
      return null;
    }
  }

  function safeNext() {
    const next = new URLSearchParams(window.location.search).get("next");
    return next && /^(scan|survey|results|exercise)\.html(\?[^#]*)?$/.test(next) ? next : null;
  }

  function friendlyAuthError(error) {
    const message = String(error?.message || error || "Something went wrong.");
    if (/invalid login credentials/i.test(message)) return "Email or password is incorrect.";
    if (/email not confirmed/i.test(message)) return "Verify your email before signing in.";
    if (/user already registered/i.test(message)) return "This email already has an account. Sign in instead.";
    if (/password should be at least/i.test(message)) return "Password must be at least 8 characters.";
    if (/rate limit|too many/i.test(message)) return "Too many attempts. Wait a moment and try again.";
    if (/fetch|network|failed to fetch/i.test(message)) return "Could not reach the account service. Check your connection and try again.";
    return message;
  }

  /* ---------------- Dashboard ---------------- */

  async function loadDashboard(user) {
    $("profile-email").textContent = user.email || "—";
    const fallbackName = user.user_metadata?.full_name || (user.email || "").split("@")[0] || "Your account";
    $("profile-name").textContent = fallbackName;

    try {
      const profile = await store().loadProfile(client, user.id);
      if (profile.ok && profile.profile?.display_name) $("profile-name").textContent = profile.profile.display_name;
    } catch (error) {
      /* The profile row is optional; the auth metadata name is still shown. */
    }

    consentState = await refreshConsentState(user);
    const granted = Boolean(consentApi()?.isGranted(consentState));

    // Pending uploads are retried only when the server record confirms current
    // cloud-storage consent for this account.
    if (granted) {
      try {
        const synced = await store().syncPending({ client, storage: localStorage });
        if (synced.synced > 0) {
          setMessage("dash-message", `Saved ${synced.synced} pending scan${synced.synced === 1 ? "" : "s"} to your account.`, "success");
        }
        if (typeof store().syncPendingRoutines === "function") {
          const syncedRoutines = await store().syncPendingRoutines({ client, storage: localStorage });
          if (syncedRoutines.synced > 0 && synced.synced === 0) {
            setMessage("dash-message", `Saved ${syncedRoutines.synced} pending routine${syncedRoutines.synced === 1 ? "" : "s"} to your account.`, "success");
          }
        }
      } catch (error) {
        console.warn("[Account] Pending sync failed.", error);
      }
    }

    const result = await store().listScans(client);
    if (!result.ok) {
      setMessage("dash-message", `Could not load your scan history: ${result.error}`, "error");
      rows = [];
    } else {
      rows = result.scans;
    }
    reconcileLocalScan(rows);
    renderStats();
    renderHistory();
    renderSavedRoutines(user);
    renderPending(user);
    renderLocalScans(user);
  }

  function renderStats() {
    const stats = store().historyStats(rows);
    const latest = rows[0] || null;
    const snapshot = latest?.result_snapshot || {};
    const latestLabel = snapshot.faceShape || latest?.classification_confidence?.label || null;
    $("stat-total").textContent = String(stats.total);
    if ($("stat-latest")) $("stat-latest").textContent = latest ? (latestLabel || "Saved scan") : "—";
    if ($("stat-date")) $("stat-date").textContent = stats.latestDate ? formatDate(stats.latestDate) : "—";
    const version = latest?.measurement_version || stats.measurementVersions.slice(-1)[0] || null;
    $("stat-versions").textContent = version ? `v${version}` : "—";
    const cloudStatus = $("stat-cloud");
    if (cloudStatus) {
      const api = consentApi();
      const granted = Boolean(api?.isGranted?.(consentState));
      if (!consentState) cloudStatus.textContent = "Checking…";
      else if (!consentState.ok) cloudStatus.textContent = "Unavailable";
      else if (granted) cloudStatus.textContent = "Cloud storage on";
      else cloudStatus.textContent = "Cloud storage off";
    }
    renderTodayLatest();
  }

  function renderTodayLatest() {
    const container = $("today-latest");
    if (!container) return;
    const latest = rows[0];
    if (!latest) {
      container.innerHTML = `<div class="today-empty">
        <p class="muted">No cloud-saved scan yet. Complete a scan with cloud storage enabled and it will appear here.</p>
        <a class="secondary-link" href="survey.html">Start a new analysis</a>
      </div>`;
      return;
    }
    const snapshot = latest.result_snapshot || {};
    const tendency = snapshot.faceShape || latest.classification_confidence?.label || "Tendency unavailable";
    const repeat = latest.repeatability?.label || latest.repeatability?.level || snapshot.repeatability?.label || snapshot.repeatability?.level || "Repeatability unavailable";
    const version = latest.measurement_version ? `v${esc(latest.measurement_version)}` : "version unavailable";
    const routineSaved = Boolean(latest.routine_snapshot && typeof latest.routine_snapshot === "object");
    container.innerHTML = `<article class="today-latest-card" data-today-latest tabindex="0" role="button" aria-label="Open latest scan from ${esc(formatDate(latest.created_at))}">
      <div class="today-latest-main">
        <span class="today-latest-kicker">Latest cloud-saved scan · ${esc(formatDate(latest.created_at))}</span>
        <h3>${esc(tendency)}</h3>
        <p>${esc(repeat)} · ${esc(qualityLabel(latest))} · ${version}</p>
        <p class="today-latest-meta">${routineSaved ? "Routine snapshot saved with this scan" : "No routine snapshot saved with this scan"}</p>
      </div>
      <button type="button" data-action="view-latest">View scan</button>
    </article>`;
  }

  /* ---------------- Cloud-storage consent ---------------- */

  function setConsentControlsLoading() {
    const checkbox = $("cloud-consent");
    if (checkbox) {
      checkbox.disabled = true;
      checkbox.checked = false;
    }
    const status = $("consent-status");
    if (status) {
      status.dataset.tone = "";
      status.textContent = "Checking your cloud storage preference…";
    }
    if ($("consent-error")) {
      $("consent-error").hidden = true;
      $("consent-error").textContent = "";
    }
    if ($("consent-retry")) $("consent-retry").hidden = true;
  }

  async function refreshConsentState(user) {
    const api = consentApi();
    const token = ++consentLoadToken;
    if (!api?.loadConsent || !client || !user?.id) {
      if (token === consentLoadToken) {
        consentState = {
          ok: false,
          error: "Account services are not available right now.",
          schemaMissing: false
        };
        renderConsentControls(consentState);
      }
      return consentState;
    }
    if (!consentSaving) {
      const checkbox = $("cloud-consent");
      if (checkbox) checkbox.disabled = true;
      if ($("consent-status")) $("consent-status").textContent = "Checking your cloud storage preference…";
    }
    const state = await api.loadConsent(client, user.id);
    if (token !== consentLoadToken) return consentState;
    consentState = state;
    renderConsentControls(state);
    return state;
  }

  function renderConsentControls(state) {
    const api = consentApi();
    const checkbox = $("cloud-consent");
    const status = $("consent-status");
    const errorBox = $("consent-error");
    const retry = $("consent-retry");
    const granted = Boolean(api?.isGranted(state));
    if (checkbox) {
      checkbox.checked = granted;
      checkbox.disabled = consentSaving || !state?.ok;
    }
    if (retry) retry.hidden = Boolean(state?.ok);
    if (!state?.ok) {
      if (status) {
        status.dataset.tone = "error";
        status.textContent = state?.error || "Could not load your cloud storage preference.";
      }
      if (errorBox) {
        errorBox.hidden = false;
        errorBox.textContent = state?.schemaMissing
          ? "The server does not have the cloud storage consent table yet. Nothing was recorded and no new scans will upload."
          : "Your cloud storage preference could not be loaded. No scans will upload until this succeeds.";
      }
      return;
    }
    if (errorBox) {
      errorBox.hidden = true;
      errorBox.textContent = "";
    }
    if (!status) return;
    if (granted) {
      status.dataset.tone = "success";
      status.textContent = `Cloud storage is on. Completed scans are saved automatically to your private account. Consent version ${api.CONSENT_VERSION}${state.recordedAt ? ` recorded ${formatDate(state.recordedAt)}` : ""}.`;
    } else if (state.status === "granted") {
      status.dataset.tone = "error";
      status.textContent = "Your cloud storage consent needs to be confirmed again for the current disclosure.";
    } else if (state.status === "revoked") {
      status.dataset.tone = "";
      status.textContent = `Cloud storage is off. Future scans will not upload. Pending scans on this device are kept, and existing cloud records stay in your account until you delete them.${state.recordedAt ? ` Turned off ${formatDate(state.recordedAt)}.` : ""}`;
    } else if (state.status === "declined") {
      status.dataset.tone = "";
      status.textContent = "Cloud storage is off. Scans stay on this device and will not automatically appear on another device. You can enable cloud storage here at any time.";
    } else {
      status.dataset.tone = "";
      status.textContent = "Cloud storage is off. Enable it to save completed scans to your private account and retrieve them across devices.";
    }
  }

  async function handleConsentToggle(event) {
    const checkbox = event.target;
    const user = session?.user;
    const api = consentApi();
    if (!checkbox || !user || !api?.recordConsent || consentSaving) return;
    const desired = checkbox.checked ? "granted" : "revoked";
    const previous = Boolean(consentState?.ok && api.isGranted(consentState));
    consentSaving = true;
    checkbox.disabled = true;
    const status = $("consent-status");
    if ($("consent-error")) {
      $("consent-error").hidden = true;
      $("consent-error").textContent = "";
    }
    if (status) {
      status.dataset.tone = "";
      status.textContent = desired === "granted"
        ? "Saving cloud storage consent to your account…"
        : "Turning off cloud storage for future scans…";
    }
    let result;
    try {
      result = await api.recordConsent(client, user.id, desired);
    } catch (error) {
      result = { ok: false, error: "Could not save your cloud storage choice. Check your connection and try again." };
    }
    consentSaving = false;
    if (!result.ok) {
      checkbox.checked = previous;
      checkbox.disabled = false;
      renderConsentControls(consentState || { ok: false, error: result.error });
      const errorBox = $("consent-error");
      if (errorBox) {
        errorBox.hidden = false;
        errorBox.textContent = result.error || "Could not save your cloud storage choice. Nothing changed.";
      }
      if (status) status.textContent = result.error || "Could not save your cloud storage choice. Nothing changed.";
      setMessage("dash-message", result.error || "Could not save your cloud storage choice. Nothing changed.", "error");
      return;
    }
    consentState = result;
    renderConsentControls(result);
    if (desired === "granted") {
      setMessage("dash-message", "Cloud storage enabled. Completed scans will now be saved to your private account, and pending scans on this device will retry.", "success");
    } else {
      setMessage("dash-message", "Cloud storage turned off. Future scans will not upload. Pending scans on this device are kept, and scans already saved in your account remain there until you delete them.", "info");
    }
    await loadDashboard(user);
  }

  function renderPending(user) {
    const api = consentApi();
    const granted = Boolean(api?.isGranted(consentState));
    const pending = store().pendingForUser(localStorage, user.id);
    $("pending-notice").hidden = pending.length === 0;
    const button = $("sync-now");
    if (pending.length) {
      const failedCount = pending.filter((entry) => entry.lastError).length;
      $("pending-text").textContent = failedCount
        ? `${pending.length} local scan${pending.length === 1 ? "" : "s"} waiting to sync (${failedCount} upload${failedCount === 1 ? "" : "s"} failed).`
        : `${pending.length} local scan${pending.length === 1 ? "" : "s"} waiting to sync.`;
      if (button) {
        button.hidden = !granted;
        button.disabled = !granted;
      }
      if (!granted) {
        $("pending-text").textContent += " Cloud storage is off, so they stay on this device until you enable it in Account Settings.";
      }
    } else if (button) {
      button.hidden = false;
      button.disabled = false;
    }
  }

  function stateOfCloudSave(row) {
    return row?.cloudSave?.status || null;
  }

  function reconcileLocalScan(rows) {
    let scan = null;
    try { scan = JSON.parse(localStorage.getItem("scanResults") || "null"); } catch (error) { scan = null; }
    if (!scan?.scanId || !Array.isArray(rows)) return;
    const remote = rows.find((row) => row.client_scan_id === scan.scanId);
    if (!remote) return;
    if (scan.cloudSave?.status === "saved" && scan.cloudSave.remoteId === remote.id) return;
    scan.cloudSave = {
      status: "saved",
      remoteId: remote.id || null,
      duplicate: Boolean(scan.cloudSave?.duplicate),
      error: null,
      at: new Date().toISOString()
    };
    try { localStorage.setItem("scanResults", JSON.stringify(scan)); } catch (error) { /* best-effort */ }
  }

  function renderLocalScans(user) {
    const list = $("local-scans-list");
    const empty = $("local-scans-empty");
    if (!list || !empty) return;
    const entries = [];
    const seen = new Set();
    const pending = store().pendingForUser(localStorage, user.id);
    for (const entry of pending) {
      if (!entry?.clientScanId || seen.has(entry.clientScanId)) continue;
      seen.add(entry.clientScanId);
      const failed = Boolean(entry.lastError);
      entries.push({
        id: entry.clientScanId,
        timestamp: entry.scan?.timestamp || entry.queuedAt || null,
        version: entry.scan?.measurementVersion || null,
        status: failed ? "failed" : "pending",
        label: failed ? "Upload failed — retry available" : "Pending upload",
        detail: failed ? `Last attempt: ${entry.lastError}` : "Waiting to sync to your account."
      });
    }
    let localScan = null;
    try { localScan = JSON.parse(localStorage.getItem("scanResults") || "null"); } catch (error) { localScan = null; }
    if (localScan?.scanId && !seen.has(localScan.scanId)) {
      const ownerOk = !localScan.ownerUserId || localScan.ownerUserId === user.id;
      const status = stateOfCloudSave(localScan);
      if (ownerOk && status !== "saved") {
        let mapped = "local";
        let label = "Local scan — cloud storage not enabled";
        let detail = "Stored only in this browser.";
        if (status === "saving") {
          mapped = "saving";
          label = "Saving to cloud";
          detail = "Waiting for Supabase to confirm the save.";
        } else if (status === "pending" || status === "failed" || status === "consent-error") {
          mapped = "failed";
          label = "Upload failed — retry available";
          detail = localScan.cloudSave?.error || "The scan is kept on this device until it can retry.";
        } else if (status === "foreign-owner") {
          return;
        }
        entries.push({
          id: localScan.scanId,
          timestamp: localScan.timestamp || null,
          version: localScan.measurementVersion || null,
          status: mapped,
          label,
          detail
        });
      }
    }
    empty.hidden = entries.length > 0;
    list.innerHTML = entries.map((entry) => `
      <article class="local-scan-row" data-local-scan-id="${esc(entry.id)}">
        <div class="local-scan-main">
          <strong>${esc(formatDate(entry.timestamp))}</strong>
          <p>Scan ${esc(String(entry.id).slice(0, 8))} · ${entry.version ? `v${esc(entry.version)}` : "version unavailable"} · ${esc(entry.detail)}</p>
        </div>
        <span class="local-scan-status" data-status="${esc(entry.status)}">${esc(entry.label)}</span>
      </article>`).join("");
  }

  function renderHistory() {
    const list = $("history-list");
    $("history-empty").hidden = rows.length > 0;
    if (!rows.length) {
      list.innerHTML = "";
      updateCompareButton();
      return;
    }
    list.innerHTML = rows.map((row) => {
      const snapshot = row.result_snapshot || {};
      const tendency = snapshot.faceShape || row.classification_confidence?.label || "Tendency unavailable";
      const confidence = row.classification_confidence?.confidence ?? snapshot.faceShapeConfidence ?? "none";
      const repeat = row.repeatability?.label || row.repeatability?.level || snapshot.repeatability?.label || snapshot.repeatability?.level || "Repeatability unavailable";
      const version = row.measurement_version ? `v${esc(row.measurement_version)}` : "version unavailable";
      const savedRoutine = Boolean(row.routine_snapshot && typeof row.routine_snapshot === "object");
      return `
        <article class="history-row" data-id="${esc(row.id)}">
          <input type="checkbox" class="compare-pick" value="${esc(row.id)}" aria-label="Select scan from ${esc(formatDate(row.created_at))} for comparison">
          <div class="history-main">
            <div class="history-headline">
              <strong>${esc(formatDate(row.created_at))}</strong>
              <span class="pill" data-status="${esc(row.scan_status)}">${esc(row.scan_status)}</span>
            </div>
            <p class="history-sub">${esc(tendency)} · confidence ${esc(confidence)}</p>
            <div class="history-chips">
              <span class="history-chip">${version}</span>
              <span class="history-chip">${esc(repeat)}</span>
              <span class="history-chip">${esc(qualityLabel(row))}</span>
              ${savedRoutine ? `<span class="history-chip history-chip-routine">Routine saved</span>` : ""}
            </div>
          </div>
          <div class="history-actions">
            <button type="button" data-action="view">View</button>
            <button type="button" data-action="export">Export</button>
            <button type="button" data-action="delete">Delete</button>
          </div>
        </article>`;
    }).join("");
    updateCompareButton();
  }

  function handleHistoryClick(event) {
    const article = event.target.closest("[data-id]");
    if (!article) return;
    const row = rows.find((item) => item.id === article.dataset.id);
    if (!row) return;
    const button = event.target.closest("[data-action]");
    if (button) {
      if (button.dataset.action === "view") viewScan(row);
      if (button.dataset.action === "export") exportOne(row);
      if (button.dataset.action === "delete") removeScan(row);
      return;
    }
    // The card opens the saved snapshot; the comparison checkbox is excluded.
    if (event.target.closest(".compare-pick")) return;
    viewScan(row);
  }

  function renderSavedRoutines(user) {
    const list = $("routines-list");
    const empty = $("routines-empty");
    if (!list || !empty) return;
    const saved = rows.filter((row) => row.routine_snapshot
      && typeof row.routine_snapshot === "object"
      && Array.isArray(row.routine_snapshot.days)
      && row.routine_snapshot.days.some((day) => Array.isArray(day?.exercises) && day.exercises.length));
    empty.hidden = saved.length > 0;
    if (!saved.length) {
      list.innerHTML = "";
      renderTodayRoutine([]);
      return;
    }
    list.innerHTML = saved.map((row) => {
      const routine = row.routine_snapshot;
      const title = routine.programTitle || routine.title || "Saved routine";
      const dayCount = routine.days.length;
      const exerciseCount = routine.days.reduce((total, day) => total + (Array.isArray(day?.exercises) ? day.exercises.length : 0), 0);
      const focus = routine.days[0]?.focus || "";
      const version = row.measurement_version ? `v${esc(row.measurement_version)}` : "version unavailable";
      return `
        <article class="saved-routine-card" data-routine-id="${esc(row.id)}" tabindex="0" role="button" aria-label="Open saved routine from ${esc(formatDate(row.created_at))}">
          <div class="saved-routine-main">
            <span class="saved-routine-kicker">Saved routine · ${esc(formatDate(row.created_at))}</span>
            <h3>${esc(title)}</h3>
            <p>${esc(String(dayCount))} day${dayCount === 1 ? "" : "s"} · ${esc(String(exerciseCount))} exercise${exerciseCount === 1 ? "" : "s"}${focus ? ` · ${esc(focus)}` : ""}</p>
            <p class="saved-routine-meta">Stored with scan ${esc(String(row.client_scan_id || row.id).slice(0, 8))} · ${version}</p>
          </div>
          <span class="saved-routine-open" data-action="open-routine">Open saved routine →</span>
        </article>`;
    }).join("");
    renderTodayRoutine(saved);
  }

  function renderTodayRoutine(saved) {
    const container = $("today-routine");
    if (!container) return;
    const savedRows = Array.isArray(saved) ? saved : [];
    if (!savedRows.length) {
      container.innerHTML = `<div class="today-empty">
        <p class="muted">No saved routine yet. Complete a validated scan with cloud storage enabled and your routine snapshot will appear here.</p>
        <a class="secondary-link" href="survey.html">Start a new analysis</a>
      </div>`;
      return;
    }
    const row = savedRows[0];
    const routine = row.routine_snapshot || {};
    const title = routine.programTitle || routine.title || "Saved routine";
    const days = Array.isArray(routine.days) ? routine.days : [];
    const dayCount = days.length;
    const exerciseCount = days.reduce((total, day) => total + (Array.isArray(day?.exercises) ? day.exercises.length : 0), 0);
    const focus = days[0]?.focus || "";
    const version = row.measurement_version ? `v${esc(row.measurement_version)}` : "version unavailable";
    container.innerHTML = `<article class="today-routine-card" data-routine-id="${esc(row.id)}" tabindex="0" role="button" aria-label="Open saved routine from ${esc(formatDate(row.created_at))}">
      <div class="saved-routine-main">
        <span class="saved-routine-kicker">Saved routine · ${esc(formatDate(row.created_at))}</span>
        <h3>${esc(title)}</h3>
        <p>${esc(String(dayCount))} day${dayCount === 1 ? "" : "s"} · ${esc(String(exerciseCount))} exercise${exerciseCount === 1 ? "" : "s"}${focus ? ` · ${esc(focus)}` : ""}</p>
        <p class="saved-routine-meta">Stored with scan ${esc(String(row.client_scan_id || row.id).slice(0, 8))} · ${version}</p>
      </div>
      <span class="saved-routine-open" data-action="open-routine">Open saved routine →</span>
    </article>`;
  }

  function handleRoutinesClick(event) {
    const card = event.target?.closest?.("[data-routine-id]");
    if (!card) return;
    const row = rows.find((item) => item.id === card.dataset.routineId);
    if (!row) return;
    viewScan(row, { scrollToRoutine: true });
  }

  function viewScan(row, options = {}) {
    const snapshot = row.result_snapshot && typeof row.result_snapshot === "object" ? row.result_snapshot : {};
    const routineSnapshot = row.routine_snapshot && typeof row.routine_snapshot === "object" ? row.routine_snapshot : null;
    const classification = row.classification_confidence && typeof row.classification_confidence === "object"
      ? row.classification_confidence
      : {};
    const meta = {
      timestamp: snapshot.timestamp || row.created_at || null,
      measurementVersion: row.measurement_version || snapshot.measurementVersion || null,
      validationStatus: snapshot.validationStatus || row.scan_status || null,
      acceptedFrameCount: row.frame_statistics?.accepted ?? snapshot.acceptedFrameCount ?? null,
      classification: {
        label: classification.label || classification.tendency || null,
        confidence: classification.confidence || snapshot.faceShapeConfidence || null
      },
      repeatability: row.repeatability || null
    };
    const title = $("detail-title");
    if (title) title.textContent = `Scan ${formatDate(row.created_at)}`;
    const body = $("detail-body");
    const report = window.DebloatReport;
    if (body) {
      if (report && typeof report.renderStoredReport === "function") {
        report.renderStoredReport({
          root: body,
          snapshot,
          routineSnapshot,
          meta
        });
      } else {
        body.innerHTML = `<p class="muted">The stored report view could not be loaded. No values were recalculated. Reload the page and try again.</p>`;
      }
    }
    const modal = $("detail-modal");
    if (modal) modal.hidden = false;
    if (options.scrollToRoutine && body && typeof body.querySelector === "function") {
      const routineSection = body.querySelector(".stored-routine-section");
      if (routineSection && typeof routineSection.scrollIntoView === "function") {
        routineSection.scrollIntoView({ block: "start" });
      }
    }
  }

  async function removeScan(row) {
    const confirmed = window.confirm(`Delete the scan from ${formatDate(row.created_at)}? This removes it from your account and cannot be undone.`);
    if (!confirmed) return;
    const result = await store().deleteScan(client, row.id);
    if (!result.ok) return setMessage("dash-message", `Could not delete the scan: ${result.error}`, "error");
    rows = rows.filter((item) => item.id !== row.id);
    if ($("detail-modal")) $("detail-modal").hidden = true;
    renderStats();
    renderHistory();
    if (session?.user) renderSavedRoutines(session.user);
    setMessage("dash-message", "Scan deleted from your account.", "success");
  }

  function updateCompareButton() {
    const count = document.querySelectorAll(".compare-pick:checked").length;
    $("compare-btn").disabled = count < 2;
  }

  function compareSelected() {
    const selectedIds = [...document.querySelectorAll(".compare-pick:checked")].map((input) => input.value);
    const selected = rows.filter((row) => selectedIds.includes(row.id));
    const guided = window.DebloatGuidedScan;
    if (!guided?.compareScanSessions) {
      return setMessage("dash-message", "The comparison module did not load. Reload the page and try again.", "error");
    }
    const result = guided.compareScanSessions(store().mapForComparison(selected));
    const ratioNames = {
      faceLengthToCheekWidth: "Face length / cheek",
      jawToCheekWidth: "Jaw / cheek",
      upperFaceToCheekWidth: "Upper face / cheek",
      jawToLowerFaceHeight: "Jaw / lower face",
      eyeToCheekWidth: "Eyes / cheek",
      mouthToCheekWidth: "Mouth / cheek"
    };
    const tableRows = Object.entries(result.measurements).map(([key, stats]) => `
      <tr>
        <td>${esc(ratioNames[key] || key)}</td>
        <td>${stats.count}</td>
        <td>${formatNumber(stats.mean)}</td>
        <td>${formatNumber(stats.median)}</td>
        <td>${formatNumber(stats.standardDeviation)}</td>
        <td>${formatNumber(stats.range)}</td>
        <td>${stats.relativeVariation === null ? "—" : `${(stats.relativeVariation * 100).toFixed(2)}%`}</td>
      </tr>`).join("");
    $("compare-panel").hidden = false;
    $("compare-panel").innerHTML = `
      <h3 style="margin:0 0 4px;">Compared ${result.comparedCount} scan${result.comparedCount === 1 ? "" : "s"}</h3>
      <p class="muted" style="font-size:.78rem;margin:0 0 8px;">Tendency counts: ${esc(JSON.stringify(result.classification.counts))}. A matching label is not proof of accuracy.</p>
      <table class="compare-table">
        <thead><tr><th>Measurement</th><th>n</th><th>Mean</th><th>Median</th><th>SD</th><th>Range</th><th>Relative variation</th></tr></thead>
        <tbody>${tableRows}</tbody>
      </table>
      ${result.rejected.length ? `<p class="muted" style="font-size:.78rem;">Excluded: ${esc(result.rejected.map((item) => `${item.clientScanId || item.scanSessionId || "scan"}: ${item.reason}`).join("; "))}</p>` : ""}
      <p class="muted" style="font-size:.76rem;">${esc(result.distinction)}</p>`;
  }

  /* ---------------- Export ---------------- */

  function exportAll() {
    if (!rows.length) return setMessage("dash-message", "There are no saved scans to export yet.", "info");
    const payload = store().exportPayload({ scans: rows, user: session?.user });
    download(`debloat-scan-history-${dateStamp()}.json`, payload);
    setMessage("dash-message", `Exported ${rows.length} scan${rows.length === 1 ? "" : "s"} as JSON.`, "success");
  }

  function exportOne(row) {
    const payload = {
      ...store().exportPayload({ scans: [row], user: session?.user }),
      kind: "debloat-scan-export"
    };
    download(`debloat-scan-${dateStamp(row.created_at)}.json`, payload);
  }

  function download(filename, payload) {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* ---------------- Local import ---------------- */

  async function importLocal() {
    let scan = null;
    try { scan = JSON.parse(localStorage.getItem("scanResults") || "null"); } catch (error) { scan = null; }
    if (!scan) return setMessage("dash-message", "The local scan could not be read.", "error");
    if (scan.ownerUserId && scan.ownerUserId !== session?.user?.id) {
      return setMessage("dash-message", "This local scan belongs to a different account. Sign in as that account to import it.", "error");
    }
    consentState = await refreshConsentState(session.user);
    if (!consentApi()?.isGranted(consentState)) {
      return setMessage("dash-message", "Cloud storage is not enabled for this account, so nothing was uploaded. Enable cloud storage in Account Settings first. Your local scan stays on this device.", "info");
    }

    const analysis = store().analyzeLocalImport(localStorage);
    if (!analysis.records.length) {
      if (analysis.invalid.length) {
        return setMessage(
          "dash-message",
          "The local scan cannot be imported because it is missing a scan identifier or measurement version. It was not uploaded.",
          "info"
        );
      }
      return setMessage("dash-message", "No importable scan was found on this device.", "info");
    }
    const record = analysis.records[0];
    const invalidNote = analysis.invalid.length
      ? `\n\n${analysis.invalid.length} record(s) will be skipped as invalid or missing a measurement version.`
      : "";
    const confirmed = window.confirm(
      `Import this local scan into your account?\n\n`
      + `Scan: ${record.clientScanId}\n`
      + `Measurement version: ${record.measurementVersion}\n`
      + `Status: ${record.validationStatus}\n`
      + `Date: ${record.timestamp || "unknown"}${invalidNote}\n\n`
      + `Only derived measurements, capture quality, and diagnostics are uploaded. Images and raw landmarks are never uploaded. Your local copy is kept.`
    );
    if (!confirmed) return;

    let diagnostics = [];
    try { diagnostics = JSON.parse(localStorage.getItem("debloatMeasurementDiagnostics") || "[]"); } catch (error) { diagnostics = []; }
    const diagnostic = Array.isArray(diagnostics)
      ? diagnostics.find((item) => item.scanId === scan.scanId || item.scanSessionId === scan.scanId) || null
      : null;
    let survey = null;
    try { survey = JSON.parse(localStorage.getItem("userProfile") || "null"); } catch (error) { survey = null; }

    const result = await store().importLocalScan({
      client,
      scan,
      surveySnapshot: survey,
      diagnostic,
      storage: localStorage
    });
    if (result.status === "saved") {
      setMessage("dash-message", result.duplicate ? "That scan is already saved in your account." : "Local scan imported.", "success");
    } else if (result.status === "pending") {
      setMessage("dash-message", "The import could not reach the account service, so it stays queued on this device and will retry.", "info");
    } else {
      setMessage("dash-message", `Import failed: ${result.error || result.status}`, "error");
    }
    await loadDashboard(session.user);
  }

  async function syncNow() {
    const user = session?.user;
    if (!user) return;
    consentState = await refreshConsentState(user);
    if (!consentApi()?.isGranted(consentState)) {
      setMessage("dash-message", "Cloud storage is not enabled for this account. Pending scans stay on this device; enable cloud storage in Account Settings to sync them.", "info");
      renderPending(user);
      renderLocalScans(user);
      return;
    }
    const result = await store().syncPending({ client, storage: localStorage });
    let routineSynced = 0;
    if (typeof store().syncPendingRoutines === "function") {
      try {
        const routines = await store().syncPendingRoutines({ client, storage: localStorage });
        routineSynced = routines.synced || 0;
      } catch (error) {
        console.warn("[Account] Pending routine sync failed.", error);
      }
    }
    if (result.synced > 0 || routineSynced > 0) {
      const parts = [];
      if (result.synced > 0) parts.push(`${result.synced} scan${result.synced === 1 ? "" : "s"}`);
      if (routineSynced > 0) parts.push(`${routineSynced} routine${routineSynced === 1 ? "" : "s"}`);
      setMessage("dash-message", `Saved ${parts.join(" and ")} to your account.`, "success");
    } else if (result.remaining > 0) {
      setMessage("dash-message", "Still offline or the service rejected the sync. Your scans remain queued on this device.", "error");
    }
    await loadDashboard(user);
  }

  /* ---------------- Account deletion ---------------- */

  async function handleDeleteAccount() {
    const accountId = session?.user?.id || null;
    const first = window.confirm(
      "Delete your Debloat account?\n\nThis permanently deletes your profile and every scan saved to your account. Local device copies are not deleted automatically. This cannot be undone."
    );
    if (!first) return;
    const typed = window.prompt('Type DELETE to confirm account deletion.');
    if (typed !== "DELETE") return setMessage("dash-message", "Account deletion cancelled.", "info");

    const result = await store().deleteOwnAccount(client);
    if (!result.ok) return setMessage("dash-message", `Account deletion failed: ${result.error}`, "error");
    const remaining = store().readPending(localStorage).filter((entry) => entry.userId !== accountId);
    localStorage.setItem(store().PENDING_KEY, JSON.stringify(remaining));
    if (typeof store().readPendingRoutines === "function" && store().ROUTINE_PENDING_KEY) {
      const remainingRoutines = store().readPendingRoutines(localStorage).filter((entry) => entry.userId !== accountId);
      localStorage.setItem(store().ROUTINE_PENDING_KEY, JSON.stringify(remainingRoutines));
    }
    session = null;
    rows = [];
    if ($("routines-list")) $("routines-list").innerHTML = "";
    if ($("history-list")) $("history-list").innerHTML = "";
    if ($("detail-modal")) $("detail-modal").hidden = true;
    $("dashboard").hidden = true;
    $("auth-area").hidden = false;
    setMode("signin");
    setMessage("auth-message", "Your account and its saved scans were deleted.", "success");
  }

  /* ---------------- Tiny helpers ---------------- */

  function setMessage(id, text, tone = "info") {
    const element = $(id);
    if (!element) return;
    element.hidden = false;
    element.dataset.tone = tone;
    element.textContent = text;
  }

  function hideMessage(id) {
    const element = $(id);
    if (element) element.hidden = true;
  }

  function setBusy(button, busy) {
    if (!button) return;
    button.disabled = busy;
    if (busy) {
      button.dataset.label = button.textContent;
      button.textContent = "Please wait…";
    } else if (button.dataset.label) {
      button.textContent = button.dataset.label;
    }
  }

  function formatDate(value) {
    if (!value) return "Unknown date";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
  }

  function dateStamp(value) {
    const date = value ? new Date(value) : new Date();
    return Number.isNaN(date.getTime()) ? String(Date.now()) : date.toISOString().slice(0, 10);
  }

  function formatNumber(value) {
    return typeof value === "number" && Number.isFinite(value) ? value.toFixed(3) : "—";
  }

  function formatPercent(value) {
    return typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(2)}%` : "—";
  }

  function qualityLabel(row) {
    const quality = row.capture_quality || {};
    const initial = quality.frontInitial || quality.initial;
    if (!initial) return "quality unavailable";
    const parts = [];
    if (typeof initial.brightness === "number") parts.push(`brightness ${initial.brightness}`);
    if (typeof initial.clippedFraction === "number") parts.push(`clipped ${(initial.clippedFraction * 100).toFixed(1)}%`);
    parts.push(initial.stable === true ? "stable" : "not stable");
    return parts.join(" · ");
  }

  function cameraLabel(row) {
    const camera = row.camera_metadata || {};
    return camera.width && camera.height ? `${camera.width}×${camera.height}` : "camera metadata unavailable";
  }

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[character]));
  }
})();
