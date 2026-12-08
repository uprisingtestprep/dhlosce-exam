/* DHLOSCE Exam Simulator — Application Logic */

const ACCESS_CODE  = "DHLOSCE9000";
const EXAM_SECONDS = 21600;
const PASSING_PCT  = 75;
const STORAGE_KEY  = "dhlosce_exam_state_v1";
const SIM_Q_COUNT  = 500;  // simulator serves this project's configured pool size (config.json exam.sim_questions)
const DOMAIN_LABELS = {"assessment_interpretation_evaluation_and_reevaluation": "Assessment Interpretation Evaluation and Reevaluation", "dental_hygiene_care_planning_and_evidence_based_treatment": "Dental Hygiene Care Planning and Evidence Based Treatment"};  // maps domain key -> human-readable label for display
function domainLabel(key) { return DOMAIN_LABELS[key] || key || ""; }

let questions = [];
let state = {
  phase: "gate", answers: {}, flags: {},
  current: 1, timeLeft: EXAM_SECONDS,
  submitted: false, startTime: null,
};
let timerInterval = null;

// Current angle index (0-based) shown in the model_3d viewer, per question
// number. Deliberately NOT persisted to localStorage -- it's a transient
// viewing control, not an exam answer, so it just resets to angle 1 on
// reload like scroll position would.
let modelAngleIndex = {};

// ── boot ──────────────────────────────────────────────────────────────────────
window.addEventListener("DOMContentLoaded", () => {
  const allQ = (window.EXAM_QUESTIONS || []).slice();
  shuffleArray(allQ);
  questions = allQ.slice(0, SIM_Q_COUNT);
  restoreState();

  document.getElementById("access-gate").style.display = "flex";
  document.getElementById("app").style.display = "none";
  setupAccessGate();
});

function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  // Prevent 3+ consecutive same correct answer
  for (let i = 2; i < arr.length; i++) {
    if (arr[i].correct === arr[i-1].correct && arr[i].correct === arr[i-2].correct) {
      for (let j = i + 1; j < arr.length; j++) {
        if (arr[j].correct !== arr[i-1].correct) {
          [arr[i], arr[j]] = [arr[j], arr[i]];
          break;
        }
      }
    }
  }
}

// ── access gate ───────────────────────────────────────────────────────────────
function setupAccessGate() {
  const attempt = () => {
    const val = document.getElementById("access-code-input").value.trim().toUpperCase();
    if (val === ACCESS_CODE) {
      document.getElementById("access-gate").style.display = "none";
      startExam();
    } else {
      const err = document.getElementById("access-error");
      err.textContent = "Incorrect access code. Please try again.";
      document.getElementById("access-code-input").value = "";
      document.getElementById("access-code-input").focus();
    }
  };
  document.getElementById("access-btn").addEventListener("click", attempt);
  document.getElementById("access-code-input").addEventListener("keydown",
    e => { if (e.key === "Enter") attempt(); });
}

// ── exam start ────────────────────────────────────────────────────────────────
function startExam() {
  if (state.submitted) {
    localStorage.removeItem(STORAGE_KEY);
    state = { phase: "gate", answers: {}, flags: {}, current: 1, timeLeft: EXAM_SECONDS, submitted: false, startTime: null };
  }
  document.getElementById("app").style.display = "flex";
  if (!state.startTime) state.startTime = Date.now();
  renderQuestion();
  startTimer();
  buildGrid();
  document.getElementById("submit-btn").addEventListener("click", confirmSubmit);
  document.getElementById("flag-btn").addEventListener("click",   toggleFlag);
  document.getElementById("prev-btn").addEventListener("click",   () => navigate(-1));
  document.getElementById("next-btn").addEventListener("click",   () => navigate(1));
  document.getElementById("map-btn").addEventListener("click",    openMapModal);
  document.getElementById("map-close").addEventListener("click",  closeMapModal);
  document.getElementById("map-backdrop").addEventListener("click", closeMapModal);
  document.addEventListener("keydown", keyHandler);
}

// ── timer ─────────────────────────────────────────────────────────────────────
function startTimer() {
  updateTimerDisplay();
  timerInterval = setInterval(() => {
    if (state.submitted) return;
    state.timeLeft = Math.max(0, EXAM_SECONDS - Math.floor((Date.now() - state.startTime) / 1000));
    updateTimerDisplay();
    if (state.timeLeft === 0) submitExam();
    saveState();
  }, 1000);
}

function updateTimerDisplay() {
  const h = Math.floor(state.timeLeft / 3600);
  const m = Math.floor((state.timeLeft % 3600) / 60);
  const s = state.timeLeft % 60;
  document.getElementById("timer-display").textContent =
    h > 0 ? `${h}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`
           : `${m}:${String(s).padStart(2,"0")}`;
}

// ── render ─────────────────────────────────────────────────────────────────────
// Question types: "mcq" (default, single-select A-D), "sata" (multi-select
// checkboxes over 5-7 lettered options, 2+ correct, all-or-nothing scoring).
// "model_3d" behaves exactly like mcq for answering/scoring but additionally
// carries image_type "model_3d" with image_params.angles (a list of
// pre-rendered angle images) -- simulating a rotatable 3D dental model with
// a simple prev/next static-image viewer instead of a true 3D/WebGL viewer,
// per the product decision to keep this dependency-free and touch-friendly.
function qType(q) {
  return q?.type || "mcq";
}

function optionLetters(q) {
  return Object.keys(q.options || {}).sort();
}

function isModel3d(q) {
  return q && q.image_type === "model_3d" && q.image_params && Array.isArray(q.image_params.angles) && q.image_params.angles.length > 0;
}

function renderQuestion() {
  const q = questions[state.current - 1];
  if (!q) return;
  document.getElementById("q-counter").textContent = `Question ${state.current} of ${questions.length}`;
  document.getElementById("q-domain").textContent  = domainLabel(q.domain);
  document.getElementById("question-text").textContent = q.question;
  const imgWrap = document.getElementById("q-image-wrap");
  if (isModel3d(q)) {
    imgWrap.innerHTML = "";
    imgWrap.appendChild(renderModelViewer(q, state.current));
    imgWrap.style.display = "block";
  } else if (q.image) {
    imgWrap.innerHTML = `<img src="${q.image}" alt="" class="q-image">`;
    imgWrap.style.display = "block";
  } else {
    imgWrap.innerHTML = "";
    imgWrap.style.display = "none";
  }
  const fi = document.getElementById("q-flag-indicator");
  fi.style.display = state.flags[state.current] ? "inline-block" : "none";

  document.getElementById("explanation-box").style.display = "none";

  const ol = document.getElementById("options-list");
  ol.innerHTML = "";
  const type = qType(q);

  if (type === "sata") {
    const note = document.createElement("div");
    note.className = "sata-instruction";
    note.textContent = "Select all that apply (2 or more)";
    ol.appendChild(note);
    const chosen = Array.isArray(state.answers[state.current]) ? state.answers[state.current] : [];
    optionLetters(q).forEach(letter => {
      const text = q.options[letter];
      const div = document.createElement("div");
      const isChecked = chosen.includes(letter);
      div.className = "option option-checkbox" + (isChecked ? " selected" : "");
      div.innerHTML = `<span class="opt-checkbox">${isChecked ? "☑" : "☐"}</span><span class="opt-letter">${letter}</span><span class="opt-text">${text}</span>`;
      div.addEventListener("click", () => toggleSataAnswer(state.current, letter));
      ol.appendChild(div);
    });
  } else {
    // mcq and model_3d both render as ordinary single-select options.
    const chosen = state.answers[state.current];
    ["A","B","C","D"].forEach(letter => {
      const text = q.options?.[letter];
      if (!text) return;
      const div = document.createElement("div");
      div.className = "option" + (chosen === letter ? " selected" : "");
      div.innerHTML = `<span class="opt-letter">${letter}</span><span class="opt-text">${text}</span>`;
      div.addEventListener("click", () => selectAnswer(state.current, letter));
      ol.appendChild(div);
    });
  }

  // Scroll question panel to top on navigation
  const panel = document.querySelector(".question-panel");
  if (panel) panel.scrollTop = 0;

  updateProgress();
  updateGrid();
}

// Builds the prev/next multi-angle image viewer for a model_3d question.
// No external library, no WebGL -- just an <img> whose src is swapped.
function renderModelViewer(q, qNum) {
  const angles = q.image_params.angles;
  const total = angles.length;
  if (!(qNum in modelAngleIndex)) modelAngleIndex[qNum] = 0;
  const idx = modelAngleIndex[qNum];

  const wrap = document.createElement("div");
  wrap.className = "model3d-viewer";

  const img = document.createElement("img");
  img.className = "model3d-image";
  img.src = angles[idx];
  img.alt = q.image_params.caption || "3D model view";
  wrap.appendChild(img);

  if (q.image_params.caption) {
    const cap = document.createElement("div");
    cap.className = "model3d-caption";
    cap.textContent = q.image_params.caption;
    wrap.appendChild(cap);
  }

  const controls = document.createElement("div");
  controls.className = "model3d-controls";

  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "model3d-btn";
  prevBtn.textContent = "‹ Prev";
  prevBtn.addEventListener("click", () => cycleModelAngle(qNum, -1));

  const label = document.createElement("span");
  label.className = "model3d-label";
  label.textContent = `Angle ${idx + 1} of ${total}`;

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "model3d-btn";
  nextBtn.textContent = "Next ›";
  nextBtn.addEventListener("click", () => cycleModelAngle(qNum, 1));

  controls.appendChild(prevBtn);
  controls.appendChild(label);
  controls.appendChild(nextBtn);
  wrap.appendChild(controls);

  return wrap;
}

function cycleModelAngle(qNum, dir) {
  const q = questions[qNum - 1];
  if (!q || !isModel3d(q)) return;
  const total = q.image_params.angles.length;
  const cur = modelAngleIndex[qNum] || 0;
  modelAngleIndex[qNum] = (cur + dir + total) % total;
  // Only re-render the current question if we're still looking at it
  // (guards against a stray async click after navigation).
  if (state.current === qNum) renderQuestion();
}

function selectAnswer(qNum, letter) {
  if (state.submitted) return;
  state.answers[qNum] = letter;
  renderQuestion();
  saveState();
}

function toggleSataAnswer(qNum, letter) {
  if (state.submitted) return;
  const current = Array.isArray(state.answers[qNum]) ? state.answers[qNum].slice() : [];
  const idx = current.indexOf(letter);
  if (idx === -1) current.push(letter); else current.splice(idx, 1);
  current.sort();
  if (current.length === 0) {
    delete state.answers[qNum];
  } else {
    state.answers[qNum] = current;
  }
  renderQuestion();
  saveState();
}

function navigate(dir) {
  const next = state.current + dir;
  if (next >= 1 && next <= questions.length) {
    state.current = next;
    renderQuestion();
  }
}

function toggleFlag() {
  state.flags[state.current] = !state.flags[state.current];
  renderQuestion();
  saveState();
}

// An answer only counts as "given" once it's non-empty for its type. Empty
// SATA selections are deleted from state.answers (never left as a
// zero-length array), so a plain key-presence count stays correct for both
// a single letter (mcq/model_3d) and an array of letters (sata).
function answeredCount() {
  return Object.keys(state.answers).length;
}

function updateProgress() {
  const pct = answeredCount() / questions.length * 100;
  document.getElementById("progress-bar").style.width = pct + "%";
}

// ── question map modal ────────────────────────────────────────────────────────
function openMapModal() {
  updateGrid();
  document.getElementById("map-modal").style.display = "flex";
}

function closeMapModal() {
  document.getElementById("map-modal").style.display = "none";
}

// ── grid ──────────────────────────────────────────────────────────────────────
function buildGrid() {
  const grid = document.getElementById("q-grid");
  grid.innerHTML = "";
  for (let i = 1; i <= questions.length; i++) {
    const btn = document.createElement("button");
    btn.className = "grid-btn";
    btn.id = `gb-${i}`;
    btn.textContent = i;
    btn.addEventListener("click", () => {
      state.current = i;
      closeMapModal();
      renderQuestion();
    });
    grid.appendChild(btn);
  }
}

function updateGrid() {
  for (let i = 1; i <= questions.length; i++) {
    const btn = document.getElementById(`gb-${i}`);
    if (!btn) continue;
    const answered = Array.isArray(state.answers[i]) ? state.answers[i].length > 0 : !!state.answers[i];
    btn.className = "grid-btn" +
      (answered           ? " answered" : "") +
      (state.flags[i]     ? " flagged"  : "") +
      (state.current===i  ? " active"   : "");
  }
}

// ── submit ────────────────────────────────────────────────────────────────────
function confirmSubmit() {
  const unanswered = questions.length - answeredCount();
  if (unanswered > 0) {
    alert(`You must answer all ${questions.length} questions before submitting.\n\n${unanswered} question${unanswered > 1 ? "s" : ""} still unanswered.\n\nTap "Question Map" to find unanswered questions.`);
    return;
  }
  if (confirm("Submit your exam now?")) submitExam();
}

function submitExam() {
  clearInterval(timerInterval);
  state.submitted = true;
  saveState();
  showResults();
}

// ── scoring ───────────────────────────────────────────────────────────────────
// A SATA answer is correct only if the user's selected set is EXACTLY the
// keyed set -- no partial credit (same convention as REXPN).
function sataIsCorrect(userArr, correctArr) {
  if (!Array.isArray(userArr) || !Array.isArray(correctArr)) return false;
  if (userArr.length !== correctArr.length) return false;
  const a = [...userArr].sort(), b = [...correctArr].sort();
  return a.every((v, i) => v === b[i]);
}

function isQuestionCorrect(q, userAns) {
  const type = qType(q);
  if (type === "sata") return sataIsCorrect(userAns, q.correct);
  return userAns === q.correct;
}

// ── results ───────────────────────────────────────────────────────────────────
function showResults() {
  document.getElementById("app").style.display = "none";
  document.getElementById("results-screen").style.display = "flex";

  let correct = 0;
  const domainStats = {};
  questions.forEach((q, idx) => {
    const num = idx + 1;
    const userAns = state.answers[num];
    const isRight = isQuestionCorrect(q, userAns);
    if (isRight) correct++;
    const dom = q.domain || "Other";
    if (!domainStats[dom]) domainStats[dom] = { correct: 0, total: 0 };
    domainStats[dom].total++;
    if (isRight) domainStats[dom].correct++;
  });

  const pct  = Math.round(correct / questions.length * 100);
  const passed = pct >= PASSING_PCT;
  document.getElementById("res-status").textContent = passed ? "PASS" : "FAIL";
  document.getElementById("res-status").style.color = passed ? "#059669" : "#DC2626";
  document.getElementById("res-score").textContent  = `${correct} / ${questions.length} (${pct}%)`;

  const domDiv = document.getElementById("res-domains");
  domDiv.innerHTML = "";
  Object.entries(domainStats).forEach(([dom, s]) => {
    const dp = Math.round(s.correct / s.total * 100);
    domDiv.innerHTML += `<div class="res-domain-row">
      <span class="res-domain-name">${domainLabel(dom)}</span>
      <div class="res-domain-bar-wrap"><div class="res-domain-bar" style="width:${dp}%;background:#1B3A6B"></div></div>
      <span class="res-domain-pct">${dp}%</span>
    </div>`;
  });

  document.getElementById("res-review-btn").addEventListener("click", () => {
    state.submitted = true;
    document.getElementById("results-screen").style.display = "none";
    document.getElementById("app").style.display = "flex";
    renderReview();
  });
  document.getElementById("res-restart-btn").addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    location.reload();
  });
}

function renderReview() {
  const ol = document.getElementById("options-list");
  const q  = questions[state.current - 1];
  if (!q) return;
  document.getElementById("q-counter").textContent = `Review, Question ${state.current} of ${questions.length}`;
  document.getElementById("question-text").textContent = q.question;
  const revImgWrap = document.getElementById("q-image-wrap");
  if (isModel3d(q)) {
    revImgWrap.innerHTML = "";
    revImgWrap.appendChild(renderModelViewer(q, state.current));
    revImgWrap.style.display = "block";
  } else if (q.image) {
    revImgWrap.innerHTML = `<img src="${q.image}" alt="" class="q-image">`;
    revImgWrap.style.display = "block";
  } else {
    revImgWrap.innerHTML = "";
    revImgWrap.style.display = "none";
  }
  ol.innerHTML = "";
  const userAns = state.answers[state.current];
  const type = qType(q);

  if (type === "sata") {
    const correctSet = Array.isArray(q.correct) ? q.correct : [];
    const userSet = Array.isArray(userAns) ? userAns : [];
    optionLetters(q).forEach(letter => {
      const text = q.options[letter];
      const div = document.createElement("div");
      let cls = "option option-checkbox";
      const wasSelected = userSet.includes(letter);
      const isCorrectLetter = correctSet.includes(letter);
      if (isCorrectLetter && wasSelected)      cls += " correct";
      else if (isCorrectLetter && !wasSelected) cls += " missed";     // correct but user didn't pick it
      else if (!isCorrectLetter && wasSelected) cls += " incorrect";  // picked but shouldn't have
      div.className = cls;
      const mark = wasSelected ? "☑" : "☐";
      div.innerHTML = `<span class="opt-checkbox">${mark}</span><span class="opt-letter">${letter}</span><span class="opt-text">${text}</span>`;
      ol.appendChild(div);
    });
  } else {
    ["A","B","C","D"].forEach(letter => {
      const text = q.options?.[letter];
      if (!text) return;
      const div = document.createElement("div");
      let cls = "option";
      if (letter === q.correct)      cls += " correct";
      else if (letter === userAns)   cls += " incorrect";
      div.className = cls;
      div.innerHTML = `<span class="opt-letter">${letter}</span><span class="opt-text">${text}</span>`;
      ol.appendChild(div);
    });
  }

  const box  = document.getElementById("explanation-box");
  const expl = document.getElementById("explanation-text");
  if (q.explanation) {
    expl.textContent = q.explanation;
    box.style.display = "block";
  } else {
    box.style.display = "none";
  }

  document.getElementById("prev-btn").onclick = () => { navigate(-1); renderReview(); };
  document.getElementById("next-btn").onclick = () => { navigate(1);  renderReview(); };
}

// ── persistence ───────────────────────────────────────────────────────────────
function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch(e) {}
}
function restoreState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) { const s = JSON.parse(saved); Object.assign(state, s); }
  } catch(e) {}
}

// ── keyboard ──────────────────────────────────────────────────────────────────
const SATA_LETTERS = ["A","B","C","D","E","F","G"];

function keyHandler(e) {
  const q = questions[state.current - 1];
  const type = qType(q);

  // On a model_3d question, left/right arrow keys cycle the angle viewer
  // instead of navigating between questions (Prev/Next buttons or the
  // question map still move between questions in that case).
  if (isModel3d(q) && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
    cycleModelAngle(state.current, e.key === "ArrowRight" ? 1 : -1);
    return;
  }

  if (e.ctrlKey || e.metaKey) { /* fall through to nav/escape only */ }
  else if (type === "sata") {
    // Number-row 1-7 or letter keys A-G both toggle the corresponding checkbox.
    let letter = null;
    if (/^[1-7]$/.test(e.key)) letter = SATA_LETTERS[parseInt(e.key, 10) - 1];
    else if (SATA_LETTERS.includes(e.key.toUpperCase())) letter = e.key.toUpperCase();
    if (letter && q?.options?.[letter]) toggleSataAnswer(state.current, letter);
  } else {
    const letter = e.key.toUpperCase();
    if (["A","B","C","D"].includes(letter) && q?.options?.[letter]) {
      selectAnswer(state.current, letter);
    }
  }
  if (e.key === "ArrowRight" && state.current < questions.length) navigate(1);
  if (e.key === "ArrowLeft"  && state.current > 1)                navigate(-1);
  if (e.key === "Escape") closeMapModal();
}
