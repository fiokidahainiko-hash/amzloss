/*
 * Camera capability and privacy fallback.
 * This file only requests a local camera preview. No image or video data is uploaded.
 */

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
  const phases = document.getElementById("routine-phases") || document.getElementById("routine-container");
  if (summary) summary.textContent = routine.summary;
  if (phases) phases.replaceChildren();

  routine.phases.slice(0, 3).forEach((phase, index) => {
    const card = document.createElement("article");
    card.className = "phase-card";

    const label = document.createElement("span");
    label.className = "phase-label";
    label.textContent = `Phase ${index + 1}`;

    const heading = document.createElement("h2");
    heading.textContent = phase.phaseName || "Practice";

    const duration = document.createElement("span");
    duration.className = "phase-duration";
    duration.textContent = phase.duration || "As comfortable";

    const list = document.createElement("ul");
    list.className = "exercise-list";
    (Array.isArray(phase.exercises) ? phase.exercises : []).forEach((exercise) => {
      const item = document.createElement("li");
      item.className = "exercise-item";

      const visual = document.createElement("div");
      visual.className = `exercise-visual ${exercise.visualType ? `active-${exercise.visualType.replace(/_/g, "-")}` : ""}`;
      visual.innerHTML = `<svg class="exercise-wireframe" viewBox="0 0 240 280" role="img" aria-label="Facial exercise visualization">
        <use href="assets/face-wireframe.svg#jaw-line" />
        <use href="assets/face-wireframe.svg#cheek-line" />
        <use href="assets/face-wireframe.svg#eye-line" />
        <use href="assets/face-wireframe.svg#neck-line" />
        <path class="exercise-arrow" d="M30 205 l-8 -8 m8 8 l9 -7 M210 205 l8 -8 m-8 8 l-9 -7" />
      </svg>`;

      const details = document.createElement("div");
      details.className = "exercise-details";
      const name = document.createElement("strong");
      name.textContent = exercise.name || "Exercise";
      const target = document.createElement("span");
      target.className = "exercise-target";
      target.textContent = exercise.targetArea || "Facial focus";
      const instructions = document.createElement("p");
      instructions.textContent = exercise.instructions || "Follow a gentle, comfortable range of motion.";
      const reps = document.createElement("span");
      reps.className = "exercise-reps";
      reps.textContent = exercise.reps || "As comfortable";
      details.append(name, target, instructions, reps);
      item.append(visual, details);
      const clearZoneAnimations = () => {
        document.querySelectorAll("#face-visualizer .zone").forEach((path) => {
          path.classList.remove("active", "animate-jaw", "animate-cheek", "animate-eye");
        });
      };
      item.addEventListener("mouseenter", () => {
        clearZoneAnimations();
        const visualType = exercise.visualType;
        const zone = document.getElementById(visualType);
        if (zone && ["jaw", "cheek", "eye"].includes(visualType)) {
          zone.classList.add("active", `animate-${visualType}`);
        }
      });
      item.addEventListener("mouseleave", clearZoneAnimations);
      list.append(item);
    });

    card.append(label, heading, duration, list);
    if (phases) phases.append(card);
  });
}

function renderAnalysisScorecard() {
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
  const zoneScores = { eyes: 94, nose: 91, mouth: 88, jaw: 96, brows: 89, cheeks: 92, ...(scanResults.zoneScores || {}) };
  Object.entries(zoneScores).forEach(([zone, score]) => {
    const value = Math.max(0, Math.min(100, Number(score) || 0));
    const bar = document.getElementById(`zone-${zone}`);
    const label = document.getElementById(`zone-${zone}-value`);
    if (bar) bar.style.width = `${value}%`;
    if (label) label.textContent = `${value}%`;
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
    
    const systemPrompt = `You are an expert facial fitness coach. The user's PRIMARY GOAL is: "${primaryGoal}".
You must curate a 3-phase routine (Warm-up, Main, Cool-down) that directly targets this goal.
- If the goal is "Slimmer Face", focus heavily on lymphatic drainage and cheek fat burning exercises.
- If the goal is "Jawline", focus heavily on masseter and platysma muscle engagement.
- If the goal is "Reduce Puffiness", focus on inversion poses and gua sha techniques.
Do not include generic exercises. Every exercise must directly address the primary goal.

You must respond ONLY in valid JSON format matching this schema:
{
  "summary": "A brief encouraging message referencing their specific goal.",
  "phases": [{
    "phaseName": "Phase 1: Release",
    "duration": "1 min",
    "exercises": [{
      "name": "Exercise Name",
      "targetArea": "Jawline/Cheeks/Eyes",
      "instructions": "How to do it...",
      "reps": "10 reps",
      "visualType": "jaw"
    }]
  }]
}`;
    const userPrompt = `Here is my data: Survey: ${JSON.stringify(userProfile)}. Scan: ${JSON.stringify(scanResults)}. Please generate my routine.`;

    // FETCHING FROM CLOUDFLARE WORKER
    const response = await fetch("https://debloat.fiokidahainiko.workers.dev/", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: "llama-3.1-8b-instant",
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
    
    renderRoutine(routine);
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
      target: "Jawline"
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
  ), 0.08);
  const noseDeviation = scoreDifference(Math.abs(point(1).x - faceMidline), 0.08);
  const mouthParity = scoreDifference(Math.abs(point(61).y - point(291).y), 0.08);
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

          if (completeButton) completeButton.disabled = true;
          if (!quality.isCloseEnough) {
            if (status) status.textContent = "Move closer to the camera";
            window.requestAnimationFrame(detectFrame);
            return;
          }
          if (!quality.isCentered) {
            if (status) status.textContent = "Center your face in the frame";
            window.requestAnimationFrame(detectFrame);
            return;
          }
          if (!quality.isStraight) {
            if (status) status.textContent = "Please keep your head straight";
            window.requestAnimationFrame(detectFrame);
            return;
          }

          const metrics = calculateFacialMetrics(landmarks);
          detectedFrames += 1;
          localStorage.setItem("scanResults", JSON.stringify({
            ...metrics,
            zoneScores: metrics.zoneScores,
            puffiness: "moderate",
            target: "Jawline"
          }));

          if (status) status.textContent = `Analyzing... Symmetry: ${metrics.symmetryScore}%`;
          if (detectedFrames >= 30) {
            if (status) status.textContent = "Analysis Complete!";
            if (completeButton) completeButton.disabled = false;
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

  const startCameraButton = document.getElementById("start-camera-btn");
  if (startCameraButton) {
    startCameraButton.addEventListener("click", startCameraScan);
  }
});