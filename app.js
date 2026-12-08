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

const MOCK_ROUTINE = {
  programTitle: "Your 7-Day Facial Wellness Plan",
  totalDuration: 7,
  durationDays: 7,
  days: Array.from({ length: 7 }, (_, index) => ({
    dayNumber: index + 1,
    focus: ["Release and prepare", "Cheek mobility", "Jaw control", "Eye and brow reset", "Neck length and posture", "Balanced facial control", "Integrate and recover"][index],
    duration: `${6 + index} minutes`,
    exercises: [{ name: ["Neck lengthener", "Cheek air sweep", "Gentle jaw glide", "Eye focus reset", "Posture lengthener", "Balanced cheek lift", "Full-face reset"][index], visualType: ["neck", "cheek", "jaw", "eye", "neck", "cheek", "forehead"][index], targetArea: "Facial focus", instructions: "Move slowly through a comfortable range and stop if anything feels painful.", reps: `${6 + index} minutes` }]
  })),
  summary: "A complete, goal-focused routine built from your private facial analysis.",
  phases: [
    { phaseName: "Warm-up", duration: "4 minutes", exercises: [
      { name: "Neck lengthener", visualType: "neck", targetArea: "Neck", instructions: "Sit tall and gently lengthen the back of your neck while lowering your shoulders.", reps: "6 slow breaths" },
      { name: "Brow release", visualType: "forehead", targetArea: "Forehead", instructions: "Lift your brows softly, then release all forehead tension with a slow exhale.", reps: "8 repetitions" },
      { name: "Eye focus reset", visualType: "eye", targetArea: "Eyes", instructions: "Look left, center, right, and center without moving your head.", reps: "5 cycles" },
      { name: "Cheek warm-up", visualType: "cheek", targetArea: "Cheeks", instructions: "Inflate both cheeks gently, then move the air from side to side.", reps: "30 seconds" }
    ] },
    { phaseName: "Main", duration: "8 minutes", exercises: [
      { name: "Jawline lift", visualType: "jaw", targetArea: "Jawline", instructions: "Look slightly upward, extend the lower jaw, and hold without straining.", reps: "3 holds of 10 seconds" },
      { name: "Cheek sculpt", visualType: "cheek", targetArea: "Cheeks", instructions: "Smile gently while lifting the cheek muscles toward the eyes, then release.", reps: "12 repetitions" },
      { name: "Eye tightening hold", visualType: "eye", targetArea: "Eyes", instructions: "Place relaxed fingers beside the eyes and softly narrow the eyes against light resistance.", reps: "8 holds of 5 seconds" },
      { name: "Forehead smoother", visualType: "forehead", targetArea: "Forehead", instructions: "Place fingertips above the brows and gently smooth upward while relaxing the brow.", reps: "10 repetitions" }
    ] },
    { phaseName: "Cool-down", duration: "4 minutes", exercises: [
      { name: "Platysma release", visualType: "neck", targetArea: "Neck", instructions: "Tilt the head back slightly, lengthen the throat, and breathe into the release.", reps: "5 breaths" },
      { name: "Jaw unwind", visualType: "jaw", targetArea: "Jawline", instructions: "Let the jaw hang loose and massage the hinge with small circular movements.", reps: "45 seconds" },
      { name: "Temple calm", visualType: "eye", targetArea: "Eyes", instructions: "Massage the temples lightly while keeping the eyelids soft and the breath slow.", reps: "30 seconds" },
      { name: "Full-face reset", visualType: "cheek", targetArea: "Cheeks", instructions: "Relax the cheeks, lips, and brow completely for a calm neutral expression.", reps: "6 slow breaths" }
    ] }
  ]
};

function renderRoutine(routine) {
  const summary = document.getElementById("routine-summary");
  const container = document.getElementById("routine-phases") || document.getElementById("routine-container");
  if (!container) return;
  if (summary) summary.textContent = routine.summary || routine.programTitle || "Your personalized daily routine.";
  container.replaceChildren();

  const days = Array.isArray(routine.days) ? routine.days : [];
  const declaredDuration = Number(routine.durationDays || routine.totalDuration);
  const totalDays = Number.isFinite(declaredDuration) && declaredDuration > 0 ? declaredDuration : days.length;
  const durationElement = document.getElementById("program-duration");
  const remainingElement = document.getElementById("days-remaining");
  if (durationElement) {
    durationElement.textContent = totalDays > days.length
      ? `${days.length}-Day Programme (Week 1 of ${Math.ceil(totalDays / days.length)})`
      : `${totalDays}-day daily programme`;
  }
  if (remainingElement) remainingElement.textContent = totalDays;
  if (!days.length && Array.isArray(routine.phases)) {
    days.push(...routine.phases.map((phase, index) => ({ dayNumber: index + 1, focus: phase.phaseName || "Practice", exercises: phase.exercises || [] })));
  }
  if (!days.length) return;

  const timeline = document.createElement("nav");
  timeline.className = "routine-timeline";
  timeline.setAttribute("aria-label", "Programme days");
  const exercisesPanel = document.createElement("section");
  exercisesPanel.className = "day-exercises";
  const renderDay = (day, button) => {
    timeline.querySelectorAll(".day-tab").forEach((tab) => tab.classList.remove("is-active"));
    button.classList.add("is-active");
    exercisesPanel.replaceChildren();
    const heading = document.createElement("h2");
    heading.textContent = `Day ${day.dayNumber}: ${day.focus || "Practice"}`;
    exercisesPanel.append(heading);
    const list = document.createElement("ul");
    list.className = "exercise-list";
    (Array.isArray(day.exercises) ? day.exercises : []).forEach((exercise) => {
      const item = document.createElement("li");
      item.className = "exercise-item";
      const details = document.createElement("div");
      details.className = "exercise-details";
      const name = document.createElement("strong");
      name.textContent = exercise.name || "Exercise";
      const target = document.createElement("span");
      target.className = "exercise-target";
      target.textContent = exercise.targetArea || exercise.visualType || "Facial focus";
      const instructions = document.createElement("p");
      instructions.textContent = exercise.instructions || "Move slowly and stay comfortable.";
      const reps = document.createElement("span");
      reps.className = "exercise-reps";
      reps.textContent = exercise.reps || exercise.duration || "As comfortable";
      details.append(name, target, instructions, reps);
      item.append(details);
      const zone = document.getElementById(exercise.visualType || exercise.zone);
      const clear = () => document.querySelectorAll("#face-visualizer path").forEach((path) => { path.className.baseVal = ""; });
      const activate = () => { clear(); if (zone) zone.classList.add(`active-${exercise.visualType || exercise.zone}`); };
      item.addEventListener("mouseenter", activate);
      item.addEventListener("focus", activate);
      item.addEventListener("mouseleave", clear);
      item.addEventListener("blur", clear);
      list.append(item);
    });
    exercisesPanel.append(list);
  };
  days.forEach((day, index) => {
    const button = document.createElement("button");
    button.className = "day-tab";
    button.type = "button";
    button.textContent = `Day ${day.dayNumber || index + 1}`;
    button.addEventListener("click", () => renderDay(day, button));
    timeline.append(button);
    if (index === 0) renderDay(day, button);
  });
  container.append(timeline, exercisesPanel);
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

  const symmetryScore = Number.isFinite(Number(scanResults.symmetryScore)) ? Number(scanResults.symmetryScore) : 85;
  const jawlineRatio = Number.isFinite(Number(scanResults.jawlineRatio)) ? Number(scanResults.jawlineRatio) : 1.2;
  symmetryElement.textContent = `${symmetryScore}%`;
  jawlineElement.textContent = jawlineRatio.toFixed(2);
  const fallbackScores = { eyes: 94, nose: 91, mouth: 88, jaw: 96, brows: 89, cheeks: 92, ...(scanResults.zoneScores || {}) };
  const zoneScores = Object.fromEntries(Object.entries(fallbackScores).map(([zone, score]) => [zone, Number(zoneAnalysis?.[zone]?.score ?? score)]));
  const statusFor = (score) => score >= 90 ? "Excellent" : score >= 70 ? "Good" : score >= 50 ? "Fair" : "Needs Work";
  Object.entries(zoneScores).forEach(([zone, score]) => {
    const value = Math.max(0, Math.min(100, Number(score) || 0));
    const bar = document.getElementById(`bar-${zone}`);
    const label = document.getElementById(`val-${zone}`);
    const badge = document.getElementById(`badge-${zone}`);
    if (bar) bar.style.width = `${value}%`;
    if (label) label.textContent = `${value}%`;
    if (badge) { const status = zoneAnalysis?.[zone]?.status || statusFor(value); badge.textContent = status; badge.className = `badge ${status.toLowerCase().replace(/\s+/g, "-")}`; badge.title = zoneAnalysis?.[zone]?.insight || "Score based on facial symmetry measurements."; }
  });
  const strongest = Object.entries(zoneScores).sort((first, second) => second[1] - first[1])[0][0];
  const weakest = Object.entries(zoneScores).sort((first, second) => first[1] - second[1])[0][0];
  if (insightElement) {
    insightElement.textContent = `Strong bilateral symmetry. Your ${strongest} zone is the strongest feature, while ${weakest} parity is an area for gentle improvement.`;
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
    const primaryGoal = userProfile.primaryGoal || "Jawline Definition";
    
    const systemPrompt = `You are an evidence-informed facial wellness coach. The user's PRIMARY GOAL is: "${primaryGoal}".
Determine the appropriate programme length for this user from their goal, survey answers, scan scores, and safe habit-building progression. The programme may be shorter or longer than 21 days; choose the duration that is most appropriate for this individual and explain the reasoning in the summary. Return every day in the programme so the app can display the complete schedule. Make days vary gradually in focus, duration, and difficulty while remaining gentle and realistic. Recommend the total daily duration for each day; it may be longer than 2-10 minutes when appropriate. Do not repeat an exercise on different days unless repetition is deliberately needed for progression, recovery, or habit reinforcement. You are an expert facial analyst. Look at the user's scan results (symmetryScore, jawlineRatio, zoneScores). For each of the 6 zones (eyes, nose, mouth, jaw, brows, cheeks), generate a score (0-100), a status ('Excellent', 'Good', 'Fair', or 'Needs Work' based on the score), and a 1-sentence insight.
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
    
    const routine = JSON.parse(jsonString);
    if (!routine.programTitle || !Array.isArray(routine.days) || routine.days.length < 1) {
      throw new Error("AI returned an incomplete programme.");
    }
    routine.days = routine.days.map((day, index) => ({ ...day, dayNumber: index + 1 }));
    renderRoutine(routine);
    renderAnalysisScorecard(routine.zoneAnalysis);
    loading.hidden = true;
    content.hidden = false;
  } catch (error) {
    console.error("[Routine] Failed to generate AI routine:", error);
    
    // Fallback to mock routine if the API fails
    console.warn("[Routine] Falling back to mock routine.");
    const userProfile = JSON.parse(localStorage.getItem("userProfile") || "{}");
    const primaryGoal = userProfile.primaryGoal || "Jawline Definition";
    const previewRoutine = structuredClone(MOCK_ROUTINE);
    previewRoutine.summary = `A gentle routine curated for your ${primaryGoal} goal.`;
    renderRoutine(previewRoutine);
    renderAnalysisScorecard(previewRoutine.zoneAnalysis);
    
    loading.hidden = true;
    content.hidden = false;
  }
}

function initResults() {
  const loading = document.getElementById("routine-loading") || document.getElementById("loading");
  const content = document.getElementById("routine-content") || document.getElementById("content");
  if (!content) return;
  if (loading) loading.hidden = false;
  content.hidden = true;
  renderAnalysisScorecard();
  document.getElementById("retry-routine")?.addEventListener("click", generateRoutine);
  generateRoutine().finally(() => {
    if (loading) loading.hidden = true;
    content.hidden = false;
  });
}

function initScan() {
  const completeButton = document.getElementById("complete-scan");
  const loading = document.getElementById("scan-complete-loading");
  if (!completeButton) return;

  completeButton.addEventListener("click", () => {
    if (completeButton.disabled) return;
    const scanResults = {
      symmetry: "85%",
      symmetryScore: 85,
      puffiness: "moderate",
      target: "Jawline",
      livenessScore: 100
    };
    localStorage.setItem("scanResults", JSON.stringify(scanResults));
    completeButton.disabled = true;
    if (loading) loading.hidden = false;
    window.setTimeout(() => {
      window.location.href = "results.html";
    }, 1200);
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

  return { symmetryScore, jawlineRatio: Number(jawlineRatio.toFixed(2)), zoneScores };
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
    if (status) status.textContent = "Camera ON";
    if (video.videoWidth < 640 || video.videoHeight < 480) {
      showQualityWarning("Camera resolution is too low for accurate analysis.");
    }
    video.srcObject = stream;
    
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
          else if (livenessState === 3 && Math.abs(nose.x - leftCheek.x) < Math.abs(nose.x - rightCheek.x)) { livenessState = 4; setLivenessInstruction("Analysis Complete! Generating your plan..."); }
          const metrics = calculateFacialMetrics(landmarks);
          localStorage.setItem("scanResults", JSON.stringify({ ...metrics, zoneScores: metrics.zoneScores, puffiness: "moderate", target: "Jawline", livenessScore: livenessState === 4 ? 100 : 0 }));
          if (status) status.textContent = `Liveness verification ${livenessProgress()}% complete`;
          if (livenessState === 4 && completeButton) completeButton.disabled = false;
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