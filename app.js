/*
 * Camera capability and privacy fallback.
 * This file only requests a local camera preview. No image or video data is uploaded.
 */

let deferredPrompt;

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredPrompt = event;
  const installButton = document.getElementById("install-app-btn");
  if (installButton) installButton.style.display = "inline-block";
});

window.addEventListener("appinstalled", () => {
  deferredPrompt = undefined;
  const installButton = document.getElementById("install-app-btn");
  if (installButton) installButton.style.display = "none";
  console.log("App installed successfully");
});

function setupInstallAppButton() {
  const installButton = document.getElementById("install-app-btn");
  if (!installButton) return;

  installButton.addEventListener("click", async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = undefined;
    installButton.style.display = "none";
  });

  const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  if (isIos && !isStandalone) {
    const hint = document.getElementById("ios-install-hint");
    if (hint) hint.hidden = false;
  }
}

function showCameraWarning(message) {
  const warning = document.getElementById("camera-warning");
  const container = document.getElementById("camera-container");
  const qrTarget = document.getElementById("qrcode");
  const error = document.getElementById("error-message");
  const profile = encodeURIComponent(localStorage.getItem("userProfile") || "{}");
  const qrUrl = `https://amzloss.com/scan.html?profile=${profile}`;

  if (container) container.hidden = true;
  if (error && message) {
    error.textContent = message;
    error.hidden = false;
  }
  if (!warning) return;
  warning.hidden = false;

  if (qrTarget) qrTarget.innerHTML = "";

  if (qrTarget && typeof QRCode !== "undefined") {
    new QRCode(qrTarget, {
      text: qrUrl,
      width: 152,
      height: 152,
      colorDark: "#182238",
      colorLight: "#ffffff",
      correctLevel: QRCode.CorrectLevel.M
    });
  }
}

function showCameraError(message) {
  const error = document.getElementById("error-message");
  const warning = document.getElementById("camera-warning");
  if (warning) warning.hidden = true;
  if (error) {
    error.textContent = message;
    error.hidden = false;
  }
}

function openAuthModal() {
  const modal = document.getElementById("auth-modal");
  if (!modal) return;
  modal.hidden = false;
  document.body.classList.add("modal-open");
  modal.querySelector("input")?.focus();
}

function closeAuthModal() {
  const modal = document.getElementById("auth-modal");
  if (!modal) return;
  modal.hidden = true;
  document.body.classList.remove("modal-open");
}

function setAuthMode(mode) {
  const isSignup = mode === "signup";
  const title = document.getElementById("auth-title");
  const submit = document.getElementById("auth-submit");
  const loginTab = document.getElementById("login-tab");
  const signupTab = document.getElementById("signup-tab");

  if (title) title.textContent = isSignup ? "Create your space." : "Welcome back.";
  if (submit) submit.innerHTML = `${isSignup ? "Create account" : "Continue"} <span aria-hidden="true">&#8594;</span>`;
  if (loginTab) {
    loginTab.classList.toggle("is-active", !isSignup);
    loginTab.setAttribute("aria-selected", String(!isSignup));
  }
  if (signupTab) {
    signupTab.classList.toggle("is-active", isSignup);
    signupTab.setAttribute("aria-selected", String(isSignup));
  }
}

const userProfile = {};

function initSurvey() {
  const form = document.getElementById("survey-form");
  if (!form) return;

  const steps = [...form.querySelectorAll(".survey-step")];
  const nextButton = document.getElementById("next-btn");
  const backButton = document.getElementById("prev-btn");
  const submitButton = document.getElementById("survey-submit");
  const error = document.getElementById("survey-error");
  const count = document.getElementById("question-count");
  const percent = document.getElementById("progress-percent");
  const progress = document.getElementById("progress-bar");
  let currentStep = 0;

  if (!steps.length || !nextButton || !backButton || !submitButton) return;

  const fieldForStep = (step) => steps[step]?.querySelector("input:checked");

  function showStep(index) {
    currentStep = Math.max(0, Math.min(index, steps.length - 1));
    steps.forEach((step, stepIndex) => {
      step.hidden = stepIndex !== currentStep;
      step.classList.toggle("is-active", stepIndex === currentStep);
    });

    const questionNumber = currentStep + 1;
    const percentage = Math.round((questionNumber / steps.length) * 100);
    if (count) count.textContent = `Question ${questionNumber} of ${steps.length}`;
    if (percent) percent.textContent = `${percentage}%`;
    if (progress) progress.style.width = `${percentage}%`;
    
    backButton.hidden = currentStep === 0;
    nextButton.hidden = currentStep === steps.length - 1;
    submitButton.hidden = currentStep !== steps.length - 1;
    if (error) error.hidden = true;
  }

  document.body.addEventListener("click", (event) => {
    const next = event.target.closest("#next-btn, .next-btn");
    const previous = event.target.closest("#prev-btn, .prev-btn");

    if (next) {
      if (!fieldForStep(currentStep)) {
        if (error) error.hidden = false;
        return;
      }
      showStep(currentStep + 1);
    }

    if (previous) {
      showStep(currentStep - 1);
    }
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!fieldForStep(currentStep)) {
      if (error) error.hidden = false;
      return;
    }

    Object.keys(userProfile).forEach((key) => delete userProfile[key]);
    new FormData(form).forEach((value, key) => {
      userProfile[key] = value;
    });
    localStorage.setItem("userProfile", JSON.stringify(userProfile));
    window.location.href = "scan.html";
  });

  form.querySelectorAll("input").forEach((input) => {
    input.addEventListener("change", () => {
      if (error) error.hidden = true;
      if (currentStep < steps.length - 1) {
        window.setTimeout(() => showStep(currentStep + 1), 180);
      }
    });
  });

  showStep(0);
}

const getExerciseEngine = () => window.DebloatExerciseEngine || null;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
}

function exerciseDurationLabel(exercise) {
  if (Number.isFinite(Number(exercise?.durationSeconds))) return `${Math.max(1, Math.round(Number(exercise.durationSeconds) / 60))} min`;
  return escapeHtml(exercise?.duration || "As comfortable");
}

function exerciseCardHtml(rawExercise, library) {
  const exercise = library.get(rawExercise?.exerciseId) || library.get(rawExercise?.id) || rawExercise || {};
  const steps = Array.isArray(exercise.steps) && exercise.steps.length
    ? `<ol style="margin:8px 0 0 18px;padding:0;color:#d7deea;line-height:1.6;">${exercise.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}</ol>`
    : `<p style="color:#a0abc0;margin:6px 0 0;">${escapeHtml(exercise.instructions || "Move slowly and stay within a comfortable range.")}</p>`;
  return `<article class="exercise-card" style="background:#121826;border:1px solid #2a3449;border-left:4px solid #00e5ff;padding:20px;border-radius:10px;">
    <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;">
      <div><h4 style="color:#fff;margin:0 0 4px;font-size:1.05rem;">${escapeHtml(exercise.name || "Gentle facial exercise")}</h4><p style="color:#a0abc0;margin:0;font-size:.9rem;">${escapeHtml(exercise.purpose || "Gentle facial wellness practice.")}</p></div>
      <span style="color:#b829ff;font-weight:700;font-size:.82rem;white-space:nowrap;">${exerciseDurationLabel(exercise)}</span>
    </div>
    <p style="color:#8fa0bd;margin:12px 0 0;font-size:.78rem;text-transform:uppercase;letter-spacing:.06em;">How to do it</p>
    ${steps}
    ${exercise.startingPosition ? `<p style="color:#a0abc0;margin:10px 0 0;font-size:.85rem;"><strong style="color:#fff;">Start:</strong> ${escapeHtml(exercise.startingPosition)}</p>` : ""}
    ${exercise.breathing ? `<p style="color:#a0abc0;margin:6px 0 0;font-size:.85rem;"><strong style="color:#fff;">Breathing:</strong> ${escapeHtml(exercise.breathing)}</p>` : ""}
    ${exercise.safety ? `<p style="color:#ffb4b4;margin:6px 0 0;font-size:.85rem;"><strong>Stop if:</strong> ${escapeHtml(exercise.safety)}</p>` : ""}
    <p style="color:#7f8ca3;margin:10px 0 0;font-size:.74rem;">${escapeHtml(exercise.evidence || "general self-care")} ? difficulty: ${escapeHtml(exercise.difficulty || "gentle")} ? ${escapeHtml(exercise.reviewStatus || "awaiting qualified review")}</p>
  </article>`;
}

function renderRoutine(routine) {
  const tabsContainer = document.getElementById("day-tabs");
  const exerciseContainer = document.getElementById("exercise-container");
  if (!tabsContainer || !exerciseContainer) return;
  const daysData = Array.isArray(routine?.days) ? routine.days.filter((day) => Array.isArray(day?.exercises) && day.exercises.length) : [];
  tabsContainer.innerHTML = "";
  if (!daysData.length) {
    exerciseContainer.innerHTML = `<p style="color:#a0abc0;">No routine is available yet. Complete the survey and a validated scan to generate one.</p>`;
    return;
  }
  const library = new Map((window.DebloatExerciseEngine?.EXERCISE_LIBRARY || []).map((exercise) => [exercise.id, exercise]));
  daysData.forEach((day, index) => {
    const tab = document.createElement("button");
    tab.className = `day-tab ${index === 0 ? "active" : ""}`;
    tab.type = "button";
    tab.textContent = `Day ${day.dayNumber || index + 1}`;
    tab.onclick = () => showDay(index);
    tabsContainer.appendChild(tab);
  });
  exerciseContainer.onclick = (event) => {
    const button = event.target.closest("[data-start-day]");
    if (!button) return;
    const day = daysData[Number(button.dataset.startDay)];
    if (!day) return;
    try {
      localStorage.setItem("debloatSelectedDay", JSON.stringify(day));
      localStorage.setItem("debloatRoutine", JSON.stringify(routine));
    } catch (error) {
      console.warn("[Routine] Could not save the selected day.", error);
    }
    window.location.href = "exercise.html";
  };
  function showDay(selectedIndex) {
    document.querySelectorAll(".day-tab").forEach((tab, index) => tab.classList.toggle("active", index === selectedIndex));
    const day = daysData[selectedIndex];
    const cards = (day.exercises || []).map((exercise) => exerciseCardHtml(exercise, library)).join("");
    const reasons = routine.selectedReason ? `<p style="color:#a0abc0;margin:0 0 8px;font-size:.9rem;">${escapeHtml(routine.selectedReason)}</p>` : "";
    const safety = Array.isArray(routine.safetyNotes) && routine.safetyNotes.length
      ? `<p style="color:#ffb4b4;margin:0 0 8px;font-size:.85rem;">${routine.safetyNotes.map(escapeHtml).join(" ")}</p>` : "";
    const evidence = routine.evidenceNote ? `<p style="color:#7f8ca3;margin:0 0 18px;font-size:.78rem;">${escapeHtml(routine.evidenceNote)}</p>` : "";
    exerciseContainer.innerHTML = `<h2 style="color:#00e5ff;margin-bottom:5px;">Day ${day.dayNumber || selectedIndex + 1}: ${escapeHtml(day.focus || "Your guided practice")}</h2>
      <p style="color:#a0abc0;margin:0 0 14px;">${escapeHtml(day.duration || "A short, gentle session")} ? ${(day.exercises || []).length} exercise(s)</p>
      ${reasons}${safety}${evidence}
      <button type="button" class="primary-button" data-start-day="${selectedIndex}" style="margin-bottom:20px;">Start this routine ?</button>
      <div class="exercise-list" style="display:flex;flex-direction:column;gap:15px;">${cards}</div>`;
  }
  showDay(0);
}

function renderAnalysisScorecard(zoneAnalysis = null) {
  const symmetryElement = document.getElementById("ui-symmetry");
  const jawlineElement = document.getElementById("ui-jawline");
  const insightElement = document.getElementById("ai-insight");
  if (!symmetryElement || !jawlineElement) return;

  let scanResults = {};
  try {
    scanResults = JSON.parse(localStorage.getItem("scanResults") || "{}");
  } catch (error) {
    console.warn("[Results] Could not read scan results.", error);
  }

  const hasValidScan = scanResults.validationStatus === "valid" && Number(scanResults.acceptedFrameCount) > 0;
  const symmetryScore = hasValidScan && Number.isFinite(Number(scanResults.symmetryScore)) ? Number(scanResults.symmetryScore) : null;
  const jawlineRatio = hasValidScan && Number.isFinite(Number(scanResults.jawlineRatio)) ? Number(scanResults.jawlineRatio) : null;
  symmetryElement.textContent = symmetryScore === null ? "Unavailable" : `${symmetryScore}%`;
  jawlineElement.textContent = jawlineRatio === null ? "Unavailable" : jawlineRatio.toFixed(2);
  const faceShapeElement = document.getElementById("ui-face-shape");
  const jawScoreElement = document.getElementById("ui-jawline-score");
  const asymmetryElement = document.getElementById("ui-asymmetry-score");
  if (faceShapeElement) {
    const shapeLabel = scanResults.faceShape
      ? `${scanResults.faceShape}${scanResults.faceShapeConfidence ? ` (${scanResults.faceShapeConfidence} confidence)` : ""}`
      : "Uncertain";
    faceShapeElement.textContent = hasValidScan ? shapeLabel : "Unavailable";
  }
  const jawProportion = hasValidScan && Number.isFinite(Number(scanResults.jawToLowerFaceRatio))
    ? Number(scanResults.jawToLowerFaceRatio)
    : null;
  if (jawScoreElement) jawScoreElement.textContent = jawProportion === null ? "Unavailable" : jawProportion.toFixed(2);
  if (asymmetryElement) asymmetryElement.textContent = hasValidScan && Number.isFinite(Number(scanResults.asymmetryScore)) ? `${scanResults.asymmetryScore}%` : "Unavailable";
  const fallbackScores = hasValidScan ? (scanResults.zoneScores || {}) : {};
  const zoneScores = Object.fromEntries(["eyes", "nose", "mouth", "jaw", "brows", "cheeks"].map((zone) => [zone, Number(zoneAnalysis?.[zone]?.score ?? fallbackScores[zone] ?? NaN)]));
  const statusFor = (score) => score >= 90 ? "Excellent" : score >= 70 ? "Good" : score >= 50 ? "Fair" : "Needs Work";
  Object.entries(zoneScores).forEach(([zone, score]) => {
    const available = Number.isFinite(score);
    const value = available ? Math.max(0, Math.min(100, score)) : 0;
    const bar = document.getElementById(`bar-${zone}`);
    const label = document.getElementById(`val-${zone}`);
    const badge = document.getElementById(`badge-${zone}`);
    if (bar) bar.style.width = available ? `${value}%` : "0%";
    if (label) label.textContent = available ? `${value}%` : "Unavailable";
    if (badge) { const badgeText = available ? (zoneAnalysis?.[zone]?.status || statusFor(value)) : "Unavailable"; badge.textContent = badgeText; badge.className = `badge ${badgeText.toLowerCase().replace(/\s+/g, "-")}`; badge.title = available ? (zoneAnalysis?.[zone]?.insight || "Based on validated facial measurements.") : "This measurement is not available from a valid scan."; }
  });
  const availableScores = Object.entries(zoneScores).filter(([, score]) => Number.isFinite(score));
  const strongest = availableScores.sort((first, second) => second[1] - first[1])[0]?.[0];
  const weakest = availableScores.sort((first, second) => first[1] - second[1])[0]?.[0];
  if (insightElement) {
    insightElement.textContent = strongest && weakest ? `Your validated measurements show the strongest consistency in the ${strongest} zone and the greatest variation in the ${weakest} zone.` : "Complete a validated scan to view measured facial proportions.";
  }
  const scores = availableScores.map(([, score]) => score);
  const overallAvg = scores.length ? Math.round(scores.reduce((total, score) => total + score, 0) / scores.length) : null;
  const scoreValue = document.getElementById("overall-score-val");
  const verdictText = document.getElementById("overall-verdict-text");
  const scoreCircle = document.querySelector(".score-circle");
  if (scoreValue) scoreValue.textContent = overallAvg === null ? "--" : `${overallAvg}%`;
  if (verdictText && scoreCircle) {
    if (overallAvg === null) { verdictText.textContent = "Analysis unavailable"; verdictText.style.color = "#a0abc0"; scoreCircle.style.background = "conic-gradient(#334155 0%, #334155 100%)"; }
    else if (overallAvg >= 90) { verdictText.textContent = "High measurement consistency"; verdictText.style.color = "#00e5ff"; scoreCircle.style.background = "conic-gradient(#00e5ff 0%, #00e5ff 100%)"; }
    else if (overallAvg >= 75) { verdictText.textContent = "Good measurement consistency"; verdictText.style.color = "#b829ff"; scoreCircle.style.background = "conic-gradient(#00e5ff 0%, #b829ff 100%)"; }
    else if (overallAvg >= 50) { verdictText.textContent = "Moderate measurement consistency"; verdictText.style.color = "#ffa500"; scoreCircle.style.background = "conic-gradient(#ffa500 0%, #ffa500 100%)"; }
    else { verdictText.textContent = "Review measurement quality"; verdictText.style.color = "#ff4500"; scoreCircle.style.background = "conic-gradient(#ff4500 0%, #ff4500 100%)"; }
  }
}

async function generateRoutine() {
  const loading = document.getElementById("routine-loading");
  const content = document.getElementById("routine-content");
  const errorPanel = document.getElementById("routine-error");
  const errorMessage = document.getElementById("routine-error-message");
  if (!loading || !content || !errorPanel) return;

  loading.hidden = false;
  content.hidden = true;
  errorPanel.hidden = true;

  try {
    const userProfile = JSON.parse(localStorage.getItem("userProfile") || "{}");
    const scanResults = JSON.parse(localStorage.getItem("scanResults") || "{}");
    const primaryGoal = userProfile.primaryGoal || userProfile.mainGoal || "Overall wellness";
    const engine = getExerciseEngine();
    const exerciseLibrary = engine?.EXERCISE_LIBRARY || [];
    const history = JSON.parse(localStorage.getItem("debloatExerciseHistory") || "{}");
    const safetyProfile = engine?.normalizeProfile ? engine.normalizeProfile(userProfile) : userProfile;
    const systemPrompt = `You are an evidence-informed facial wellness coach. Use ONLY the approved exercise IDs supplied below. Never invent exercises, medical claims, facial measurements, or cosmetic guarantees. Exclude exercises conflicting with restrictions. Return complete, clear instructions and a plan within the user's time. Approved library: ${JSON.stringify(exerciseLibrary)}. Profile: ${JSON.stringify(safetyProfile)}. History and feedback: ${JSON.stringify(history)}. The user's PRIMARY GOAL is: "${primaryGoal}".
Build a routine for the user's weekly frequency and daily time. Use only approved exercise IDs and preserve each library exercise's instructions, safety, evidence and timing. The scan is supplementary context only; do not use it to prescribe cosmetic correction. Do not generate facial-zone numerical scores or attractiveness judgments. Explain why the selected approved exercises fit the profile.
Use the user's complete survey answers and private facial scan scores. Do not diagnose, promise fat loss, or make medical claims. Avoid painful jaw loading, forceful massage, aggressive stretching, and unsupported inversion claims. Include a safety note in the summary when relevant.

You must respond ONLY in valid JSON matching this exact schema:
{
  "programTitle": "7-Day ... Plan",
  "summary": "A concise, goal-specific explanation of the plan.",
  "zoneAnalysis": {
    "eyes": { "score": 85, "status": "Good", "insight": "Your eye level is highly symmetrical." },
    "nose": { "score": 85, "status": "Good", "insight": "Your nose alignment is balanced." },
    "mouth": { "score": 85, "status": "Good", "insight": "Your mouth parity is well balanced." },
    "jaw": { "score": 95, "status": "Excellent", "insight": "Strong, well-defined jaw angle." },
    "brows": { "score": 85, "status": "Good", "insight": "Your brow arch is even." },
    "cheeks": { "score": 85, "status": "Good", "insight": "Your cheek width is balanced." }
  },
  "totalDuration": "7 days",
  "durationDays": 7,
  "days": [{
    "dayNumber": 1,
    "focus": "Release and prepare",
    "duration": "12 minutes",
    "exercises": [{
      "name": "Exercise Name",
      "targetArea": "Jawline/Cheeks/Eyes/Forehead/Neck",
      "instructions": "Clear, safe steps...",
      "reps": "2 sets of 8",
      "visualType": "jaw|cheek|eye|forehead|neck"
    }]
  }]
}
You must return exactly one entry in the days array for every day of the program. If you recommend a 7-day program, you MUST output 7 full days of exercises. Do not truncate the array. Return one day object for every day in the chosen programme, with sequential dayNumber values starting at 1. Include a totalDuration and durationDays field matching the programme length and the number of day objects. The number of days may be shorter or longer than 21. Avoid duplicate exercise names across days unless the repetition is intentional and explain the progression in the focus or instructions.`;
    const userPrompt = `Here is my data: Survey: ${JSON.stringify(userProfile)}. Scan: ${JSON.stringify(scanResults)}. Please generate my routine.`;

    // FETCHING FROM CLOUDFLARE WORKER
    const response = await fetch("https://debloat.fiokidahainiko.workers.dev/", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: "openai/gpt-oss-20b",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        response_format: { type: "json_object" }
      })
    });

    if (!response.ok) {
      throw new Error(`API Error: ${response.status}`);
    }

    const data = await response.json();
    let jsonString = data.choices[0].message.content;
    
    // Clean up possible markdown formatting from the AI
    jsonString = jsonString.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
    
    const candidate = JSON.parse(jsonString);
    const routine = engine?.sanitizeRoutine ? engine.sanitizeRoutine(candidate, userProfile, history) : null;
    if (!routine) throw new Error("AI returned no approved exercises.");
    routine.durationDays = routine.days.length;
    routine.totalDuration = `${routine.days.length}-Day Program`;
    console.log("AI Data Received:", routine);
    renderRoutine(routine);
    renderAnalysisScorecard();
  } catch (error) {
    console.error("[Routine] Failed to generate AI routine:", error);
    const userProfile = JSON.parse(localStorage.getItem("userProfile") || "{}");
    const primaryGoal = userProfile.primaryGoal || userProfile.mainGoal || "Overall wellness";
    const engine = getExerciseEngine();
    const history = JSON.parse(localStorage.getItem("debloatExerciseHistory") || "{}");
    const previewRoutine = engine?.buildFallbackRoutine ? engine.buildFallbackRoutine(userProfile, history) : null;
    if (previewRoutine) {
      previewRoutine.summary = `A gentle routine curated for your ${primaryGoal} goal using approved exercises.`;
      renderRoutine(previewRoutine);
      renderAnalysisScorecard();
    } else {
      if (errorPanel) errorPanel.hidden = false;
      if (errorMessage) errorMessage.textContent = "We could not build a routine on this device. Please reload and try again.";
    }
  } finally {
    loading.hidden = true;
    content.hidden = false;
  }
}

function initResults() {
  const loading = document.getElementById("routine-loading");
  const content = document.getElementById("routine-content");
  if (!loading || !content) return;
  loading.hidden = false;
  content.hidden = true;
  document.getElementById("retry-routine")?.addEventListener("click", generateRoutine);
  generateRoutine().catch((error) => console.error("[Routine] Unexpected generation error:", error)).finally(() => {
    loading.hidden = true;
    content.hidden = false;
  });
}

function initScan() {
  initGuidedScanControls();
  const completeButton = document.getElementById("complete-scan");
  const loading = document.getElementById("scan-complete-loading");
  const status = document.getElementById("scan-status");
  if (!completeButton) return;

  try {
    const existing = JSON.parse(localStorage.getItem("scanResults") || "null");
    if (existing?.validationStatus === "valid" && Number(existing.acceptedFrameCount) > 0) {
      completeButton.disabled = false;
      if (status) status.textContent = "A validated scan is already saved. You can review it or run a new scan.";
    }
  } catch (error) {
    console.warn("[GuidedScan] Could not read an existing scan.", error);
  }

  completeButton.addEventListener("click", () => {
    if (completeButton.disabled) return;
    let scanResults = null;
    try { scanResults = JSON.parse(localStorage.getItem("scanResults") || "null"); } catch { scanResults = null; }
    if (!scanResults || scanResults.validationStatus !== "valid" || !scanResults.acceptedFrameCount) {
      if (status) status.textContent = "Your scan is not ready yet. Please complete the guided scan again.";
      completeButton.disabled = true;
      return;
    }
    completeButton.disabled = true;
    completeButton.hidden = true;
    if (loading) {
      loading.textContent = "Analysis complete. Generating your plan...";
      loading.hidden = false;
    }
    window.setTimeout(() => { window.location.href = "results.html"; }, 1200);
  });
}

function initAuth() {
  document.getElementById("start-analysis")?.addEventListener("click", openAuthModal);
  document.querySelectorAll("[data-auth-close]").forEach((element) => {
    element.addEventListener("click", closeAuthModal);
  });

  document.querySelectorAll("[data-auth-mode]").forEach((tab) => {
    tab.addEventListener("click", () => setAuthMode(tab.dataset.authMode));
  });

  document.getElementById("google-signin")?.addEventListener("click", () => {
    window.location.href = "survey.html";
  });

  document.getElementById("auth-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    window.location.href = "survey.html";
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeAuthModal();
  });
}

/* ------------------------------------------------------------------ */
/* Guided multi-pose capture                                          */
/* ------------------------------------------------------------------ */

const GUIDED_SCAN_CDN = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/+esm";
const GUIDED_SCAN_WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm";
const GUIDED_SCAN_MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

let guidedScanRuntime = null;
let guidedScanAudioEnabled = false;
let guidedScanLastSpoken = "";

const guidedScanModule = () => window.DebloatGuidedScan || null;

function guidedScanStatus(text) {
  const element = document.getElementById("scan-status");
  if (element) element.textContent = text;
}

function guidedScanInstruction(text) {
  const element = document.getElementById("liveness-instruction");
  if (element && element.textContent !== text) element.textContent = text;
  guidedScanSpeak(text);
}

function guidedScanFeedback(text, tone = "info") {
  const element = document.getElementById("scan-feedback");
  if (!element) return;
  if (element.textContent !== (text || "")) element.textContent = text || "";
  element.classList.toggle("is-warn", tone === "warn");
  element.classList.toggle("is-ok", tone === "ok");
}

function guidedScanSpeak(text) {
  if (!guidedScanAudioEnabled || !text || text === guidedScanLastSpoken) return;
  if (!("speechSynthesis" in window)) return;
  guidedScanLastSpoken = text;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1;
    window.speechSynthesis.speak(utterance);
  } catch (error) {
    console.warn("[GuidedScan] Audio instructions unavailable.", error);
  }
}

function guidedScanShowError(message) {
  const error = document.getElementById("error-message");
  const actions = document.getElementById("scan-error-actions");
  if (error) {
    error.textContent = message;
    error.hidden = false;
  }
  if (actions) actions.hidden = false;
}

function guidedScanClearError() {
  const error = document.getElementById("error-message");
  const actions = document.getElementById("scan-error-actions");
  if (error) { error.textContent = ""; error.hidden = true; }
  if (actions) actions.hidden = true;
}

function resetGuidedScanControls() {
  const guided = guidedScanModule();
  const total = guided?.SCAN_STAGES?.length || 6;
  const stepLabel = document.getElementById("scan-step-label");
  if (stepLabel) stepLabel.textContent = `Step 1 of ${total} \u00b7 Front`;
  document.querySelectorAll(".scan-stage-dot").forEach((dot, index) => {
    dot.classList.toggle("is-current", index === 0);
    dot.classList.remove("is-complete", "is-skipped");
  });
  guidedScanInstruction("Position your face inside the oval.");
  guidedScanFeedback("");
  const retry = document.getElementById("stage-retry");
  const skip = document.getElementById("stage-skip");
  if (retry) retry.hidden = true;
  if (skip) skip.hidden = true;
  const complete = document.getElementById("complete-scan");
  if (complete) {
    complete.disabled = true;
    complete.hidden = false;
  }
  const flash = document.getElementById("scan-capture-flash");
  if (flash) flash.classList.remove("is-active");
  guidedScanClearError();
}

function guidedScanRenderUI(state, outcome) {
  const guided = guidedScanModule();
  if (!guided || !state) return;
  const stages = guided.SCAN_STAGES;
  const stageDefinition = stages[state.stageIndex] || null;
  const stepLabel = document.getElementById("scan-step-label");
  if (stepLabel) {
    stepLabel.textContent = state.complete
      ? "Capture complete"
      : `Step ${state.stageIndex + 1} of ${stages.length} \u00b7 ${stageDefinition?.title || ""}`;
  }
  document.querySelectorAll(".scan-stage-dot").forEach((dot) => {
    const stage = state.stages[dot.dataset.stage];
    dot.classList.toggle("is-current", !state.complete && stageDefinition?.id === dot.dataset.stage);
    dot.classList.toggle("is-complete", stage?.status === "captured");
    dot.classList.toggle("is-skipped", stage?.status === "skipped" || stage?.status === "unavailable");
  });

  const instruction = outcome?.instruction || stageDefinition?.instruction || "Position your face inside the oval.";
  guidedScanInstruction(instruction);

  const capturedDefinition = stages.find((stage) => stage.id === outcome?.stageId);
  let feedback = "";
  if (outcome?.status === "captured") feedback = `${capturedDefinition?.title || "Step"} captured.`;
  else if (outcome?.status === "retrying") feedback = "The two front samples did not match closely enough, so this step is repeating.";
  else if (outcome?.status === "unavailable") feedback = "This check is unavailable on this device and will be recorded as not measured.";
  else if (outcome?.status === "collecting" && stageDefinition && stageDefinition.kind !== "blink" && stageDefinition.kind !== "smile") {
    const current = state.stages[stageDefinition.id];
    feedback = `Valid frames recorded: ${current?.acceptedFrameCount || 0} / ${stageDefinition.requiredFrames}`;
  } else if (outcome?.status === "duplicate" && stageDefinition) {
    const current = state.stages[stageDefinition.id];
    feedback = `Valid frames recorded: ${current?.acceptedFrameCount || 0} / ${stageDefinition.requiredFrames}`;
  }
  guidedScanFeedback(feedback, outcome?.tone || "info");

  const retry = document.getElementById("stage-retry");
  const skip = document.getElementById("stage-skip");
  if (retry) retry.hidden = state.complete;
  if (skip) {
    const skippable = stageDefinition && ["turn", "blink", "smile"].includes(stageDefinition.kind);
    skip.hidden = !skippable || state.complete;
    skip.textContent = stageDefinition?.kind === "turn" ? "Skip side view" : "Skip this step";
  }
}

function guidedScanFlash() {
  const flash = document.getElementById("scan-capture-flash");
  if (!flash) return;
  flash.classList.remove("is-active");
  void flash.offsetWidth;
  flash.classList.add("is-active");
}

function guidedScanDescribeError(error) {
  const name = error?.name || "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return { message: "Camera permission was denied. Allow camera access in your browser settings, then try again.", kind: "permission" };
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "NotSupportedError") {
    return { message: "No usable camera was found on this device. You can continue on your phone with the QR code.", kind: "unavailable" };
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return { message: "The camera is busy in another app. Close other apps that use the camera, then try again.", kind: "busy" };
  }
  if (name === "OverconstrainedError" || name === "ConstraintNotSatisfiedError") {
    return { message: "This camera does not support the requested settings. Retrying with default settings will usually work.", kind: "constraint" };
  }
  if (name === "TimeoutError") {
    return { message: "The camera did not start in time. Check that no other app is using it, then try again.", kind: "timeout" };
  }
  return { message: error?.message ? String(error.message) : "The camera could not start. Please try again.", kind: "unknown" };
}

function releaseGuidedCapture({ preservePreview = false } = {}) {
  const runtime = guidedScanRuntime;
  if (!runtime) return;
  runtime.running = false;
  if (runtime.rafId) window.cancelAnimationFrame(runtime.rafId);
  try { runtime.landmarker?.close?.(); } catch (error) { console.warn("[GuidedScan] Could not close the model.", error); }
  try { runtime.stream?.getTracks?.().forEach((track) => track.stop()); } catch (error) { console.warn("[GuidedScan] Could not stop the camera track.", error); }
  if (!preservePreview && runtime.video) {
    try {
      runtime.video.pause();
      runtime.video.srcObject = null;
    } catch (error) { console.warn("[GuidedScan] Could not detach the camera.", error); }
  }
  guidedScanRuntime = null;
}

function guidedScanFail(error, fallbackMessage) {
  console.error("[GuidedScan] Stop:", error);
  releaseGuidedCapture();
  const descriptor = guidedScanDescribeError(error);
  const message = fallbackMessage || descriptor.message;
  const loading = document.getElementById("camera-loading");
  const container = document.getElementById("camera-container");
  if (loading) loading.hidden = true;
  if (container) container.hidden = true;
  guidedScanStatus("Camera stopped.");
  guidedScanFeedback("");
  guidedScanShowError(message);
  const startButton = document.getElementById("start-camera-btn");
  if (startButton) {
    startButton.hidden = false;
    startButton.textContent = "Retry Face Scan \u2192";
  }
  if (descriptor.kind === "unavailable" || /no usable camera/i.test(message)) {
    showCameraWarning(message);
  }
}

async function getGuidedCameraStream() {
  if (!navigator.mediaDevices?.getUserMedia) {
    const error = new Error("This browser does not expose a camera API.");
    error.name = "NotSupportedError";
    throw error;
  }
  const preferred = {
    audio: false,
    video: {
      facingMode: { ideal: "user" },
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30, max: 30 }
    }
  };
  try {
    return await navigator.mediaDevices.getUserMedia(preferred);
  } catch (error) {
    if (error?.name === "OverconstrainedError" || error?.name === "ConstraintNotSatisfiedError") {
      console.warn("[GuidedScan] Preferred constraints rejected; retrying with defaults.", error);
      return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "user" } });
    }
    throw error;
  }
}

function waitForGuidedVideo(video, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener("loadedmetadata", ready);
      video.removeEventListener("loadeddata", ready);
      video.removeEventListener("canplay", ready);
      video.removeEventListener("error", failed);
    };
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback(value);
    };
    const ready = () => {
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) finish(resolve);
    };
    const failed = () => {
      const error = new Error("Camera playback failed.");
      error.name = "NotReadableError";
      finish(reject, error);
    };
    const timer = window.setTimeout(() => {
      const error = new Error("The camera did not become ready in time.");
      error.name = "TimeoutError";
      finish(reject, error);
    }, timeoutMs);
    video.addEventListener("loadedmetadata", ready);
    video.addEventListener("loadeddata", ready);
    video.addEventListener("canplay", ready);
    video.addEventListener("error", failed);
    ready();
  });
}

async function createGuidedFaceLandmarker(onStatus) {
  let vision;
  try {
    vision = await import(GUIDED_SCAN_CDN);
  } catch (error) {
    throw new Error("Could not download the face-tracking library. Check your connection and try again.");
  }
  const fileset = await vision.FilesetResolver.forVisionTasks(GUIDED_SCAN_WASM);
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: GUIDED_SCAN_MODEL, delegate },
    runningMode: "VIDEO",
    numFaces: 2,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true
  });
  onStatus?.("Starting the face model\u2026");
  try {
    return await vision.FaceLandmarker.createFromOptions(fileset, options("GPU"));
  } catch (gpuError) {
    console.warn("[GuidedScan] GPU delegate unavailable; falling back to CPU.", gpuError);
    onStatus?.("Starting the face model on CPU\u2026");
    try {
      return await vision.FaceLandmarker.createFromOptions(fileset, options("CPU"));
    } catch (cpuError) {
      throw new Error("The face model could not load. Check your connection and try again.");
    }
  }
}

function guidedScanBrightness(video, canvas, context) {
  try {
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const count = pixels.length / 4;
    let total = 0;
    let clipped = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      const luminance = pixels[index] * 0.299 + pixels[index + 1] * 0.587 + pixels[index + 2] * 0.114;
      total += luminance;
      if (luminance > 245) clipped += 1;
    }
    return { brightness: total / count, clippedFraction: clipped / count };
  } catch (error) {
    return { brightness: 128, clippedFraction: 0 };
  }
}

function guidedCoverPoint(point, video, boxWidth, boxHeight) {
  const scale = Math.max(boxWidth / Math.max(video.videoWidth, 1), boxHeight / Math.max(video.videoHeight, 1));
  const drawWidth = video.videoWidth * scale;
  const drawHeight = video.videoHeight * scale;
  return {
    x: (boxWidth - drawWidth) / 2 + point.x * drawWidth,
    y: (boxHeight - drawHeight) / 2 + point.y * drawHeight
  };
}

function drawGuidedOverlay(canvas, context, video, state, outcome, results) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height || !video.videoWidth) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(rect.width);
  const height = Math.round(rect.height);
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);

  const landmarks = results?.faceLandmarks?.[0];
  if (!Array.isArray(landmarks) || !landmarks.length) return;

  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const point of landmarks) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  const topLeft = guidedCoverPoint({ x: minX, y: minY }, video, width, height);
  const bottomRight = guidedCoverPoint({ x: maxX, y: maxY }, video, width, height);
  const centerX = (topLeft.x + bottomRight.x) / 2;
  const centerY = (topLeft.y + bottomRight.y) / 2;
  const radius = Math.max(bottomRight.x - topLeft.x, bottomRight.y - topLeft.y) * 0.58;

  context.beginPath();
  context.arc(centerX, centerY, radius, 0, Math.PI * 2);
  context.strokeStyle = "rgba(0, 229, 255, 0.6)";
  context.lineWidth = 1.5;
  context.stroke();

  const progress = Math.max(0, Math.min(1, outcome?.progress || 0));
  if (progress > 0) {
    context.beginPath();
    context.arc(centerX, centerY, radius + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
    context.strokeStyle = "#00e5ff";
    context.lineWidth = 4;
    context.lineCap = "round";
    context.stroke();
  }

  const keyPoints = [1, 10, 33, 61, 105, 152, 172, 234, 263, 291, 332, 397, 454];
  context.fillStyle = "rgba(0, 229, 255, 0.85)";
  for (const index of keyPoints) {
    const point = landmarks[index];
    if (!point) continue;
    const mapped = guidedCoverPoint(point, video, width, height);
    context.beginPath();
    context.arc(mapped.x, mapped.y, 2.2, 0, Math.PI * 2);
    context.fill();
  }
}

function guidedAverage(first, second) {
  const values = [first, second].filter((value) => Number.isFinite(value));
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
}

function mergeNeutralLandmarks(initial, final) {
  if (!Array.isArray(initial) || !initial.length) return Array.isArray(final) && final.length ? final : null;
  if (!Array.isArray(final) || !final.length) return initial;
  const count = Math.min(initial.length, final.length);
  const merged = [];
  for (let index = 0; index < count; index += 1) {
    const first = initial[index] || {};
    const second = final[index] || {};
    merged.push({
      x: guidedAverage(first.x, second.x),
      y: guidedAverage(first.y, second.y),
      z: guidedAverage(first.z, second.z)
    });
  }
  return merged;
}

function finishGuidedScan(state) {
  const guided = guidedScanModule();
  const runtime = guidedScanRuntime;
  if (!guided || !runtime?.running) return;
  runtime.running = false;
  if (runtime.rafId) window.cancelAnimationFrame(runtime.rafId);

  const video = runtime.video;
  const aspect = video?.videoWidth && video?.videoHeight ? video.videoWidth / video.videoHeight : 1;
  const summary = guided.finalizeScanSession(state);
  const initialCapture = summary.captureStages.frontInitial;
  const finalCapture = summary.captureStages.frontFinal;
  const neutralLandmarks = mergeNeutralLandmarks(initialCapture?.landmarks, finalCapture?.landmarks);
  const metrics = neutralLandmarks ? guided.calculateFacialMetrics(neutralLandmarks, aspect) : null;
  const neutralCaptured = Boolean(summary.validation.neutralFrontalCaptured && neutralLandmarks && metrics);
  const stability = summary.validation.measurementStability || {};
  const limitations = [
    "Facial measurements are geometric ratios from a 2D camera view. They are not centimetres, medical findings, or attractiveness ratings.",
    "Pose is estimated from landmark geometry and cross-checked with the facial transformation matrix; an ordinary webcam cannot produce a calibrated 3D scan.",
    "Blink and smile confirm the requested interaction only. They are not secure biometric liveness or identity verification."
  ];
  if (summary.validation.skippedStages.length) {
    limitations.push(`Skipped stages: ${summary.validation.skippedStages.join(", ")}. Frontal measurements rely only on completed neutral captures.`);
  }
  if (summary.validation.unavailableStages.length) {
    limitations.push(`Unavailable stages on this device: ${summary.validation.unavailableStages.join(", ")}.`);
  }
  if (stability.consistent === false) {
    limitations.push("The two frontal samples differed beyond the stability threshold, so confidence is reduced.");
  }
  if (!neutralCaptured) {
    limitations.push("No complete neutral frontal capture was available, so facial measurements are marked unavailable.");
  }

  const scanResults = {
    scanId: (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `scan-${Date.now().toString(36)}`),
    timestamp: new Date().toISOString(),
    algorithmVersion: guided.ALGORITHM_VERSION,
    validationStatus: neutralCaptured ? "valid" : "incomplete",
    acceptedFrameCount: neutralCaptured ? (Number(initialCapture?.acceptedFrameCount) || 0) + (Number(finalCapture?.acceptedFrameCount) || 0) : 0,
    confidence: neutralCaptured ? (stability.consistent === false ? "low" : "moderate") : "unavailable",
    captureStages: summary.captureStages,
    validation: summary.validation,
    quality: {
      frontInitial: initialCapture?.quality || null,
      frontFinal: finalCapture?.quality || null
    },
    limitations,
    ...(metrics || {})
  };

  try {
    localStorage.setItem("scanResults", JSON.stringify(scanResults));
  } catch (error) {
    console.warn("[GuidedScan] Could not save scan results locally.", error);
    guidedScanShowError("The scan finished, but this browser could not save the result. Free some storage and try again.");
  }

  const completeButton = document.getElementById("complete-scan");
  if (completeButton) {
    completeButton.disabled = !neutralCaptured;
    completeButton.hidden = false;
  }
  const retry = document.getElementById("stage-retry");
  const skip = document.getElementById("stage-skip");
  if (retry) retry.hidden = true;
  if (skip) skip.hidden = true;

  if (neutralCaptured) {
    guidedScanStatus("Analysis complete. Measurements were calculated from validated neutral frontal captures.");
    guidedScanInstruction("Final facial capture complete. Review your measurements below.");
    guidedScanFeedback(stability.consistent === false ? "Capture finished with reduced confidence." : "All requested captures are complete.", stability.consistent === false ? "warn" : "ok");
  } else {
    guidedScanStatus("Capture incomplete. Facial measurements were not produced.");
    guidedScanInstruction("The scan could not produce reliable measurements. Please retry.");
    guidedScanFeedback("No validated neutral frontal capture was completed.", "warn");
  }

  releaseGuidedCapture({ preservePreview: true });
}

async function startCameraScan() {
  if (guidedScanRuntime?.running) return;
  const guided = guidedScanModule();
  const startButton = document.getElementById("start-camera-btn");
  const loading = document.getElementById("camera-loading");
  const container = document.getElementById("camera-container");
  const video = document.getElementById("camera-video");
  const canvas = document.getElementById("face-overlay");
  const qualityCanvas = document.getElementById("quality-canvas");

  if (!guided) {
    guidedScanShowError("The guided scan engine did not load. Please reload the page and try again.");
    return;
  }
  if (!startButton || !container || !video || !canvas) {
    guidedScanShowError("The scan interface is missing required elements. Please reload the page.");
    return;
  }

  resetGuidedScanControls();
  startButton.hidden = true;
  container.hidden = true;
  const cameraWarning = document.getElementById("camera-warning");
  if (cameraWarning) cameraWarning.hidden = true;
  guidedScanStatus("Requesting camera permission\u2026");
  if (loading) {
    loading.hidden = false;
    loading.textContent = "Requesting camera permission\u2026";
  }

  const runtime = {
    running: true,
    stream: null,
    landmarker: null,
    rafId: null,
    video,
    state: null
  };
  guidedScanRuntime = runtime;

  try {
    const stream = await getGuidedCameraStream();
    runtime.stream = stream;
    stream.getVideoTracks?.().forEach((track) => {
      track.addEventListener("ended", () => {
        if (guidedScanRuntime?.running) {
          const error = new Error("The camera disconnected.");
          error.name = "NotReadableError";
          guidedScanFail(error, "The camera disconnected. Reconnect it and retry the scan.");
        }
      });
    });
    guidedScanStatus("Camera permission granted. Starting playback\u2026");
    if (loading) loading.textContent = "Starting camera playback\u2026";
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    container.hidden = false;
    await waitForGuidedVideo(video);
    await video.play();
    if (!video.videoWidth || !video.videoHeight) {
      throw new Error("The camera reported an invalid frame size.");
    }

    if (loading) loading.hidden = true;
    guidedScanStatus(`Camera ready (${video.videoWidth}\u00d7${video.videoHeight}). Loading the face model\u2026`);

    const landmarker = await createGuidedFaceLandmarker((message) => guidedScanStatus(message));
    runtime.landmarker = landmarker;
    guidedScanStatus("Face model ready. Everything is measured locally on this device.");

    const state = guided.createScanState();
    runtime.state = state;
    guidedScanRenderUI(state, null);

    const qualityContext = qualityCanvas?.getContext("2d", { willReadFrequently: true });
    const overlayContext = canvas.getContext("2d");
    let lastTimestamp = -1;
    let lastDetectAt = 0;
    let lastQualityAt = 0;
    let quality = { brightness: 128, clippedFraction: 0 };

    const step = () => {
      if (!runtime.running) return;
      runtime.rafId = window.requestAnimationFrame(step);
      if (video.readyState < 2 || !video.videoWidth) return;

      const now = performance.now();
      // Throttle model inference to roughly 30 fps so the main thread stays
      // responsive on phones, while still sampling unique decoded frames.
      if (now - lastDetectAt < 30) return;

      const timestamp = video.currentTime;
      if (!(timestamp > lastTimestamp + 0.0005)) return;
      lastTimestamp = timestamp;
      lastDetectAt = now;

      let results;
      try {
        results = landmarker.detectForVideo(video, now);
      } catch (error) {
        guidedScanFail(error, "Face tracking stopped unexpectedly. Please retry the scan.");
        return;
      }

      if (qualityContext && qualityCanvas && now - lastQualityAt > 500) {
        quality = guidedScanBrightness(video, qualityCanvas, qualityContext);
        lastQualityAt = now;
      }

      const faceCount = results.faceLandmarks?.length || 0;
      const landmarks = faceCount ? results.faceLandmarks[0] : null;
      const blendshapes = results.faceBlendshapes?.[0] || null;
      const matrixSource = results.facialTransformationMatrixes?.[0] || null;
      const matrix = matrixSource?.data || matrixSource || null;
      const outcome = guided.processScanFrame(state, {
        landmarks,
        blendshapes,
        matrix,
        faceCount,
        brightness: quality.brightness,
        clippedFraction: quality.clippedFraction,
        timestamp,
        now
      });

      guidedScanRenderUI(state, outcome);
      drawGuidedOverlay(canvas, overlayContext, video, state, outcome, results);
      if (outcome.stageCaptured) guidedScanFlash();
      if (outcome.allComplete || state.complete) finishGuidedScan(state);
    };
    runtime.rafId = window.requestAnimationFrame(step);
  } catch (error) {
    guidedScanFail(error);
  }
}

function initGuidedScanControls() {
  if (!document.getElementById("start-camera-btn")) return;
  document.getElementById("stage-retry")?.addEventListener("click", () => {
    const guided = guidedScanModule();
    const runtime = guidedScanRuntime;
    if (!guided || !runtime?.state) return;
    guided.retryCurrentStage(runtime.state, "user-retry");
    guidedScanInstruction("Step reset. Follow the instruction to continue.");
    guidedScanFeedback("Recording restarted for this step.", "info");
    guidedScanRenderUI(runtime.state, null);
  });

  document.getElementById("stage-skip")?.addEventListener("click", () => {
    const guided = guidedScanModule();
    const runtime = guidedScanRuntime;
    if (!guided || !runtime?.state) return;
    const confirmed = window.confirm("Skip this step? It will be recorded as skipped, not passed.");
    if (!confirmed) return;
    guided.skipCurrentStage(runtime.state, "user-skipped");
    guidedScanRenderUI(runtime.state, null);
    if (runtime.state.complete) finishGuidedScan(runtime.state);
  });

  document.getElementById("scan-retry")?.addEventListener("click", () => {
    releaseGuidedCapture();
    const container = document.getElementById("camera-container");
    const startButton = document.getElementById("start-camera-btn");
    if (container) container.hidden = true;
    if (startButton) {
      startButton.hidden = false;
      startButton.textContent = "Start Face Scan \u2192";
    }
    startCameraScan();
  });

  document.getElementById("scan-audio-toggle")?.addEventListener("click", (event) => {
    guidedScanAudioEnabled = !guidedScanAudioEnabled;
    const button = event.currentTarget;
    button.setAttribute("aria-pressed", String(guidedScanAudioEnabled));
    button.textContent = guidedScanAudioEnabled ? "Voice: on" : "Voice: off";
    if (!guidedScanAudioEnabled && "speechSynthesis" in window) {
      try { window.speechSynthesis.cancel(); } catch (error) { /* ignore */ }
    } else {
      guidedScanLastSpoken = "";
      guidedScanInstruction(document.getElementById("liveness-instruction")?.textContent || "Position your face inside the oval.");
    }
  });

  window.addEventListener("pagehide", () => releaseGuidedCapture());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && guidedScanAudioEnabled && "speechSynthesis" in window) {
      try { window.speechSynthesis.cancel(); } catch (error) { /* ignore */ }
    }
  });
}

window.addEventListener("DOMContentLoaded", () => {
  initAuth();
  initSurvey();
  initResults();
  initScan();
  setupInstallAppButton();

  const startCameraButton = document.getElementById("start-camera-btn");
  if (startCameraButton) {
    startCameraButton.addEventListener("click", startCameraScan);
  }
});