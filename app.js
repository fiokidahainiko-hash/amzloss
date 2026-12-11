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
  if (faceShapeElement) faceShapeElement.textContent = hasValidScan ? (scanResults.faceShape || "Uncertain") : "Unavailable";
  if (jawScoreElement) jawScoreElement.textContent = hasValidScan && Number.isFinite(Number(scanResults.jawlineScore)) ? `${scanResults.jawlineScore}%` : "Unavailable";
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
  const completeButton = document.getElementById("complete-scan");
  const loading = document.getElementById("scan-complete-loading");
  const status = document.getElementById("scan-status");
  if (!completeButton) return;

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

function assessFaceQuality(landmarks) {
  const xs = landmarks.map((point) => point.x);
  const ys = landmarks.map((point) => point.y);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const width = right - left;
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;
  const eyeDeltaX = landmarks[263].x - landmarks[33].x;
  const eyeDeltaY = landmarks[263].y - landmarks[33].y;
  const roll = Math.abs(Math.atan2(eyeDeltaY, eyeDeltaX));

  return {
    left,
    right,
    top,
    bottom,
    width,
    centerX,
    centerY,
    isCloseEnough: width >= 0.3,
    isCentered: Math.abs(centerX - 0.5) <= 0.15 && Math.abs(centerY - 0.5) <= 0.18,
    isStraight: roll <= 0.14
  };
}

function showQualityWarning(reason) {
  const modal = document.getElementById("quality-warning-modal");
  const reasonElement = document.getElementById("quality-warning-reason");
  if (!modal || modal.dataset.dismissed === "true") return;
  reasonElement.textContent = reason;
  modal.hidden = false;
}

function initQualityWarning() {
  const modal = document.getElementById("quality-warning-modal");
  document.getElementById("quality-continue")?.addEventListener("click", () => {
    if (modal) {
      modal.dataset.dismissed = "true";
      modal.hidden = true;
    }
    const results = JSON.parse(localStorage.getItem("scanResults") || "{}");
    localStorage.setItem("scanResults", JSON.stringify({ ...results, qualityWarning: true }));
  });
  document.getElementById("quality-switch-device")?.addEventListener("click", () => {
    if (modal) modal.hidden = true;
    showCameraWarning("Scan this QR code with your phone to continue.");
  });
}

function calculateFacialMetrics(landmarks) {
  const point = (index) => landmarks[index];
  const distance = (first, second) => Math.hypot(
    point(first).x - point(second).x,
    point(first).y - point(second).y
  );
  const scoreDifference = (difference, scale = 0.12) => Math.max(0, Math.min(100, Math.round(100 - (difference / scale) * 100)));
  const angle = (first, vertex, third) => {
    const a = { x: point(first).x - point(vertex).x, y: point(first).y - point(vertex).y };
    const b = { x: point(third).x - point(vertex).x, y: point(third).y - point(vertex).y };
    return Math.atan2(Math.abs(a.x * b.y - a.y * b.x), a.x * b.x + a.y * b.y);
  };
  const faceMidline = (point(234).x + point(454).x) / 2;
  const jawlineRatio = distance(234, 454) / Math.max(distance(33, 263), Number.EPSILON);

  const eyeLevel = scoreDifference(Math.abs(
    Math.atan2(point(33).y - point(263).y, point(33).x - point(263).x)
  ), 0.25);
  const noseDeviation = scoreDifference(Math.abs(point(1).x - faceMidline), 0.25);
  const mouthParity = scoreDifference(Math.abs(point(61).y - point(291).y), 0.25);
  const jawAngle = scoreDifference(Math.abs(angle(234, 152, 172) - angle(454, 152, 397)), 0.35);
  const browArch = scoreDifference(Math.abs(point(105).y - point(334).y), 0.1);
  const cheekWidth = scoreDifference(Math.abs(distance(234, 1) - distance(454, 1)), 0.12);
  const zoneScores = { eyes: eyeLevel, nose: noseDeviation, mouth: mouthParity, jaw: jawAngle, brows: browArch, cheeks: cheekWidth };
  const symmetryScore = Math.round(Object.values(zoneScores).reduce((total, score) => total + score, 0) / Object.values(zoneScores).length);

  // Face Shape Detection Math
  const faceLength = distance(10, 152);
  const foreheadWidth = distance(103, 332);
  const cheekWidthMeasurement = distance(234, 454);
  const jawWidth = distance(172, 397);

  let faceShape = "Oval";
  if (faceLength > cheekWidthMeasurement * 1.5) {
    faceShape = "Oblong";
  } else if (Math.abs(faceLength - cheekWidthMeasurement) < cheekWidthMeasurement * 0.1) {
    if (foreheadWidth > jawWidth * 1.1) faceShape = "Heart";
    else if (jawWidth > foreheadWidth * 1.1) faceShape = "Triangle";
    else faceShape = "Square";
  } else if (cheekWidthMeasurement > foreheadWidth && cheekWidthMeasurement > jawWidth) {
    faceShape = "Diamond";
  }

  let jawScore = Math.round((jawlineRatio / 1.35) * 100);
  jawScore = Math.max(0, Math.min(100, jawScore));
  const asymmetryScore = 100 - symmetryScore;

  return {
    symmetryScore,
    jawlineRatio: Number(jawlineRatio.toFixed(2)),
    jawlineScore: jawScore,
    asymmetryScore,
    faceShape,
    zoneScores
  };
}

async function startCameraScan() {
  const startButton = document.getElementById("start-camera-btn");
  const loading = document.getElementById("camera-loading");
  const container = document.getElementById("camera-container");
  const video = document.getElementById("camera-video");
  const canvas = document.getElementById("face-overlay");
  const status = document.getElementById("scan-status");
  const completeButton = document.getElementById("complete-scan");
  const qualityCanvas = document.getElementById("quality-canvas");
  const qualityContext = qualityCanvas?.getContext("2d", { willReadFrequently: true });

  if (!startButton || !container || !video || !canvas) {
    alert("Error: Missing HTML elements.");
    return;
  }

  let frameCount = 0;
  console.log("[FaceScan] Start button clicked.");
  startButton.hidden = true;
  if (loading) loading.hidden = false;
  if (status) status.textContent = "Requesting camera access...";

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" } });
    console.log("[FaceScan] Camera permission granted.");
    video.srcObject = stream;
    await new Promise((resolve) => {
      if (video.readyState >= 1 && video.videoWidth && video.videoHeight) resolve();
      else video.addEventListener("loadedmetadata", resolve, { once: true });
    });
    if (status) status.textContent = "Camera ON";
    if (video.videoWidth < 640 || video.videoHeight < 480) {
      showQualityWarning("Camera resolution is low; results may be less reliable.");
    }
    
    container.hidden = false;
    container.style.display = "block"; 
    
    await video.play();
    console.log("[FaceScan] video.play() succeeded.");

    if (loading) loading.hidden = true;
    if (status) status.textContent = "Camera ON. Downloading AI model...";
    let vision;
    try {
      vision = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/+esm");
    } catch (err) {
      throw new Error("Failed to download MediaPipe: " + err.message);
    }
    if (status) status.textContent = "AI Model downloaded. Initializing...";

    const filesetResolver = await vision.FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm"
    );

    const faceLandmarker = await vision.FaceLandmarker.createFromOptions(filesetResolver, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
        delegate: "CPU" 
      },
      runningMode: "VIDEO",
      numFaces: 1
    });
    console.log("[FaceScan] MediaPipe initialized successfully.");
    if (status) status.textContent = "AI Ready. Look at the camera";

    const context = canvas.getContext("2d");
    let detectedFrames = 0;
    let scannerPhase = 0;
    let livenessState = 0;
    let smileBaseline = null;
    let stateFrames = 0;
    let metricsBuffer = [];
    let scanReady = false;
    let lastDecodedTime = -1;
    let neutralFrames = 0;
    const livenessInstruction = document.getElementById("liveness-instruction");
    const setLivenessInstruction = (message) => { if (livenessInstruction) livenessInstruction.textContent = message; };
    const pointDistance = (first, second) => Math.hypot(first.x - second.x, first.y - second.y);
    const livenessProgress = () => [0, 25, 50, 75, 100][livenessState];
    const detectFrame = () => {
      frameCount += 1;
      scannerPhase += 0.035;
      if (frameCount % 60 === 0) {
        console.log("[FaceScan] detectFrame running", { frameCount, readyState: video.readyState, width: video.videoWidth, height: video.videoHeight });
      }
      if (video.readyState >= 2) {
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }
        const results = faceLandmarker.detectForVideo(video, performance.now());
        if (frameCount % 30 === 0 && qualityContext && qualityCanvas) {
          qualityContext.drawImage(video, 0, 0, qualityCanvas.width, qualityCanvas.height);
          const pixels = qualityContext.getImageData(0, 0, qualityCanvas.width, qualityCanvas.height).data;
          let brightness = 0;
          let brightPixels = 0;
          for (let index = 0; index < pixels.length; index += 4) {
            const luminance = (pixels[index] * 0.299) + (pixels[index + 1] * 0.587) + (pixels[index + 2] * 0.114);
            brightness += luminance;
            if (luminance > 245) brightPixels += 1;
          }
          const averageBrightness = brightness / (pixels.length / 4);
          if (averageBrightness < 40 || averageBrightness > 220) {
            showQualityWarning("Poor lighting detected.");
          } else if (brightPixels / (pixels.length / 4) > 0.2) {
            showQualityWarning("Glasses or screen glare detected. Please remove glasses for accurate results.");
          }
        }
        context.clearRect(0, 0, canvas.width, canvas.height);
        const gridSize = 48;
        context.strokeStyle = "rgba(210, 235, 240, 0.12)";
        context.lineWidth = 1;
        for (let x = 0; x <= canvas.width; x += gridSize) {
          context.beginPath();
          context.moveTo(x, 0);
          context.lineTo(x, canvas.height);
          context.stroke();
        }
        for (let y = 0; y <= canvas.height; y += gridSize) {
          context.beginPath();
          context.moveTo(0, y);
          context.lineTo(canvas.width, y);
          context.stroke();
        }

        if (results.faceLandmarks?.length) {
          const landmarks = results.faceLandmarks[0];
          const faceX = Math.min(...landmarks.map((point) => point.x)) * canvas.width;
          const faceY = Math.min(...landmarks.map((point) => point.y)) * canvas.height;
          const faceRight = Math.max(...landmarks.map((point) => point.x)) * canvas.width;
          const faceBottom = Math.max(...landmarks.map((point) => point.y)) * canvas.height;
          const centerX = (faceX + faceRight) / 2;
          const centerY = (faceY + faceBottom) / 2;
          const radius = Math.max(faceRight - faceX, faceBottom - faceY) * 0.58;
          context.beginPath();
          context.arc(centerX, centerY, radius, 0, Math.PI * 2);
          context.strokeStyle = "rgba(220, 250, 250, 0.72)";
          context.lineWidth = 1.5;
          context.stroke();
          context.beginPath();
          context.arc(centerX, centerY, radius + 8 + Math.sin(scannerPhase) * 3, 0, Math.PI * 2);
          context.strokeStyle = "rgba(170, 225, 225, 0.22)";
          context.stroke();
           context.beginPath();
           context.arc(centerX, centerY, radius + 16, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * livenessProgress() / 100));
           context.strokeStyle = "#00e5ff";
           context.lineWidth = 5;
           context.stroke();
        }

        if (results.faceLandmarks?.length) {
          const landmarks = results.faceLandmarks[0];
          const quality = assessFaceQuality(landmarks);
          context.setLineDash([8, 5]);
          context.beginPath();
          context.rect(quality.left * canvas.width, quality.top * canvas.height, quality.width * canvas.width, (quality.bottom - quality.top) * canvas.height);
          context.strokeStyle = "rgba(220, 250, 250, 0.42)";
          context.lineWidth = 1;
          context.stroke();
          context.setLineDash([]);
           if (completeButton) completeButton.disabled = livenessState < 4;
          if (!quality.isCloseEnough) { setLivenessInstruction("Move closer to the camera"); window.requestAnimationFrame(detectFrame); return; }
          if (!quality.isCentered) { setLivenessInstruction("Center your face in the frame"); window.requestAnimationFrame(detectFrame); return; }
          if (!quality.isStraight && livenessState === 0) { setLivenessInstruction("Please keep your head straight"); window.requestAnimationFrame(detectFrame); return; }
          const leftMouth = landmarks[61], rightMouth = landmarks[291], nose = landmarks[1], leftCheek = landmarks[234], rightCheek = landmarks[454];
          const mouthWidth = pointDistance(leftMouth, rightMouth);
          if (livenessState === 0) { stateFrames += 1; if (stateFrames > 10) { livenessState = 1; stateFrames = 0; setLivenessInstruction("Please smile \u{1F60A}"); } }
          else if (livenessState === 1) { smileBaseline = smileBaseline || mouthWidth; if (mouthWidth > smileBaseline * 1.2) { livenessState = 2; setLivenessInstruction("Slowly turn your head to the right \u{1F449}"); } }
          else if (livenessState === 2 && Math.abs(nose.x - rightCheek.x) < Math.abs(nose.x - leftCheek.x)) { livenessState = 3; setLivenessInstruction("Slowly turn your head to the left \u{1F448}"); }
          else if (livenessState === 3 && Math.abs(nose.x - leftCheek.x) < Math.abs(nose.x - rightCheek.x)) { livenessState = 4; metricsBuffer = []; detectedFrames = 0; setLivenessInstruction("Return to neutral: look straight ahead and relax"); }
           if (livenessState !== 4) { if (status) status.textContent = `Liveness verification ${livenessProgress()}% complete`; }
           if (livenessState === 4 && video.currentTime !== lastDecodedTime && quality.isStraight && (!smileBaseline || mouthWidth <= smileBaseline * 1.08)) {
             lastDecodedTime = video.currentTime;
             const metrics = calculateFacialMetrics(landmarks);
              metricsBuffer.push(metrics);
              detectedFrames += 1;
              if (status) status.textContent = `Collecting neutral measurements ${Math.min(100, Math.round((detectedFrames / 30) * 100))}%`;
              if (detectedFrames >= 30 && completeButton && completeButton.disabled && !scanReady) {
              scanReady = true;
                const median = (values) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]; };
                const aggregate = (key) => Math.round(median(metricsBuffer.map((item) => Number(item[key]))));
                const aggregateZone = (zone) => Math.round(median(metricsBuffer.map((item) => Number(item.zoneScores?.[zone]))));
                const avgSymmetry = aggregate("symmetryScore");
                const zoneScores = Object.fromEntries(Object.keys(metrics.zoneScores).map((zone) => [zone, aggregateZone(zone)]));
                const ratio = Number(median(metricsBuffer.map((item) => item.jawlineRatio)).toFixed(2));
                const shapeCounts = {};
                metricsBuffer.forEach((item) => { shapeCounts[item.faceShape] = (shapeCounts[item.faceShape] || 0) + 1; });
                const faceShape = Object.keys(shapeCounts).reduce((first, second) => shapeCounts[first] > shapeCounts[second] ? first : second);
                const scanResults = { scanId: crypto.randomUUID(), timestamp: new Date().toISOString(), algorithmVersion: "2.0.0", symmetryScore: avgSymmetry, jawlineScore: aggregate("jawlineScore"), asymmetryScore: 100 - avgSymmetry, faceShape, jawlineRatio: ratio, zoneScores, acceptedFrameCount: metricsBuffer.length, variability: { symmetryScore: median(metricsBuffer.map((item) => Math.abs(item.symmetryScore - avgSymmetry))) }, quality: { neutralFrames: metricsBuffer.length }, confidence: "moderate", validationStatus: "valid", limitations: ["Measurements are geometric observations, not medical or attractiveness ratings."] };
                localStorage.setItem("scanResults", JSON.stringify(scanResults));
                if (status) status.textContent = "Analysis Complete!";
                setLivenessInstruction("Scan complete. Review your measurements below.");
                completeButton.disabled = false;
              }
            }
          }
        }
        window.requestAnimationFrame(detectFrame);
      };
      window.requestAnimationFrame(detectFrame);
    
  } catch (err) {
    console.error("[FaceScan] Camera or MediaPipe error:", err);
    if (loading) loading.hidden = true;
    if (status) {
      status.textContent = "AI Error: " + (err.message || "Unable to initialize face tracking.");
    }
    const cameraUnavailable = ["NotFoundError", "NotSupportedError"].includes(err.name);
    if (cameraUnavailable) {
      showCameraWarning("No camera is available on this device. Use the QR code to continue on your phone.");
    } else {
      showCameraError("Camera could not start. Please allow camera access and try again.");
    }
  }
}

window.addEventListener("DOMContentLoaded", () => {
  initAuth();
  initSurvey();
  initResults();
  initScan();
  initQualityWarning();
  setupInstallAppButton();

  const startCameraButton = document.getElementById("start-camera-btn");
  if (startCameraButton) {
    startCameraButton.addEventListener("click", startCameraScan);
  }
});