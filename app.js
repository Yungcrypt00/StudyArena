"use strict";

/* ============================================================
   StudyArena — plain JavaScript, no build step.
   Planner + local study-room demo, persisted in localStorage.
   ============================================================ */

const GRADE_POINTS = { A: 5, B: 4, C: 3, D: 2, E: 1, F: 0 };
const POINT_TO_GRADE = { 5: "A", 4: "B", 3: "C", 2: "D", 1: "E", 0: "F" };

const SAMPLE_COURSES = [
  { name: "Cardiovascular Physiology", units: 4, grade: 5 },
  { name: "Neurophysiology", units: 3, grade: 4 },
  { name: "Renal Physiology", units: 3, grade: 4 },
  { name: "Biostatistics", units: 2, grade: 3 },
  { name: "General Studies", units: 2, grade: 5 }
];

const DEMO_MEMBERS = [
  { name: "Ada", demo: true, minutes: 186, state: "focused" },
  { name: "Tunde", demo: true, minutes: 152, state: "focused" },
  { name: "Mariam", demo: true, minutes: 121, state: "checked in" }
];

/* ---------- Pure CGPA math (also testable in Node) ---------- */

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function calculatePlan(input) {
  const currentCgpa = clamp(Number(input.currentCgpa) || 0, 0, 5);
  const unitsCompleted = Math.max(0, Number(input.unitsCompleted) || 0);
  const targetCgpa = clamp(Number(input.targetCgpa) || 0, 0, 5);
  const courses = (input.courses || [])
    .map((c) => ({
      name: String(c.name || "Untitled course"),
      units: Math.max(0, Number(c.units) || 0),
      grade: clamp(Math.round(Number(c.grade) || 0), 0, 5)
    }))
    .filter((c) => c.units > 0);

  const currentPoints = currentCgpa * unitsCompleted;
  const semesterUnits = courses.reduce((sum, c) => sum + c.units, 0);
  const expectedPoints = courses.reduce((sum, c) => sum + c.units * c.grade, 0);
  const totalUnits = unitsCompleted + semesterUnits;

  const semesterGpa = semesterUnits > 0 ? expectedPoints / semesterUnits : null;
  const projectedCgpa = totalUnits > 0
    ? (currentPoints + expectedPoints) / totalUnits
    : null;

  const requiredAverage = semesterUnits > 0
    ? (targetCgpa * totalUnits - currentPoints) / semesterUnits
    : null;

  let status = "empty";
  if (semesterUnits > 0 && requiredAverage !== null) {
    if (requiredAverage <= 0) status = "already-met";
    else if (requiredAverage <= 4.5) status = "realistic";
    else if (requiredAverage <= 5) status = "tight";
    else status = "impossible";
  }

  const priorities = courses.map((course) => {
    const impact = totalUnits > 0 && course.grade > 0
      ? course.units / totalUnits
      : 0;
    const otherPoints = expectedPoints - course.units * course.grade;
    const neededGrade = course.units > 0
      ? (targetCgpa * totalUnits - currentPoints - otherPoints) / course.units
      : null;
    return { ...course, impact, neededGrade };
  }).sort((a, b) =>
    (b.impact - a.impact) ||
    (b.units - a.units) ||
    (a.grade - b.grade) ||
    a.name.localeCompare(b.name)
  );

  return {
    currentCgpa, unitsCompleted, targetCgpa, courses,
    semesterUnits, expectedPoints, totalUnits,
    semesterGpa, projectedCgpa, requiredAverage, status, priorities
  };
}

function computeStreak(checkins, todayKey) {
  const days = new Set((checkins || []).map((c) => c.dateKey));
  if (days.size === 0) return 0;
  const cursor = new Date(todayKey + "T12:00:00");
  const keyOf = (d) => d.toISOString().slice(0, 10);
  if (!days.has(keyOf(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!days.has(keyOf(cursor))) return 0;
  }
  let streak = 0;
  while (days.has(keyOf(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

/* ---------- Browser app ---------- */

if (typeof document !== "undefined") {
  const STORAGE_KEY = "studyarena-v1";

  const defaultState = {
    planner: {
      currentCgpa: 4.21,
      unitsCompleted: 90,
      targetCgpa: 4.3,
      courses: SAMPLE_COURSES.map((c) => ({ ...c }))
    },
    room: null, // { name, code }
    goal: "",
    checkins: [] // { dateKey, note, goal, minutes, at }
  };

  let state = loadState();
  let latestPlan = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(defaultState);
      const parsed = JSON.parse(raw);
      return {
        planner: { ...defaultState.planner, ...(parsed.planner || {}) },
        room: parsed.room || null,
        goal: parsed.goal || "",
        checkins: Array.isArray(parsed.checkins) ? parsed.checkins : []
      };
    } catch (err) {
      return structuredClone(defaultState);
    }
  }

  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (err) { /* storage unavailable */ }
  }

  const $ = (id) => document.getElementById(id);
  const els = {
    currentCgpa: $("currentCgpa"),
    unitsCompleted: $("unitsCompleted"),
    targetCgpa: $("targetCgpa"),
    courseRows: $("courseRows"),
    noCoursesMsg: $("noCoursesMsg"),
    addCourseForm: $("addCourseForm"),
    newCourseName: $("newCourseName"),
    newCourseUnits: $("newCourseUnits"),
    newCourseGrade: $("newCourseGrade"),
    loadSampleBtn: $("loadSampleBtn"),
    clearCoursesBtn: $("clearCoursesBtn"),
    projectedCgpa: $("projectedCgpa"),
    projectedNote: $("projectedNote"),
    semesterUnits: $("semesterUnits"),
    semesterGpa: $("semesterGpa"),
    requiredAverage: $("requiredAverage"),
    targetStatus: $("targetStatus"),
    targetMessage: $("targetMessage"),
    priorityList: $("priorityList"),
    priorityEmpty: $("priorityEmpty"),
    roomName: $("roomName"),
    createRoomBtn: $("createRoomBtn"),
    joinCode: $("joinCode"),
    joinRoomBtn: $("joinRoomBtn"),
    roomStatus: $("roomStatus"),
    memberList: $("memberList"),
    goalInput: $("goalInput"),
    suggestGoalBtn: $("suggestGoalBtn"),
    goalSuggestion: $("goalSuggestion"),
    customMinutes: $("customMinutes"),
    customTimerBtn: $("customTimerBtn"),
    timerDisplay: $("timerDisplay"),
    timerState: $("timerState"),
    startPauseBtn: $("startPauseBtn"),
    resetTimerBtn: $("resetTimerBtn"),
    checkinNote: $("checkinNote"),
    checkinBtn: $("checkinBtn"),
    checkinStatus: $("checkinStatus"),
    streakCount: $("streakCount"),
    totalCheckins: $("totalCheckins"),
    totalFocusMinutes: $("totalFocusMinutes"),
    leaderboardList: $("leaderboardList"),
    checkinList: $("checkinList"),
    checkinEmpty: $("checkinEmpty")
  };
  const presetBtns = Array.from(document.querySelectorAll(".preset-btn"));

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function fmt(value, digits) {
    return value === null || value === undefined || Number.isNaN(value)
      ? "—" : Number(value).toFixed(digits === undefined ? 2 : digits);
  }

  /* ----- Planner rendering ----- */

  function renderCourseRows() {
    els.courseRows.innerHTML = "";
    state.planner.courses.forEach((course, index) => {
      const row = document.createElement("tr");

      const nameCell = document.createElement("td");
      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.value = course.name;
      nameInput.setAttribute("aria-label", "Course name");
      nameInput.dataset.field = "name";
      nameInput.dataset.index = String(index);
      nameCell.appendChild(nameInput);

      const unitsCell = document.createElement("td");
      const unitsInput = document.createElement("input");
      unitsInput.type = "number";
      unitsInput.min = "1"; unitsInput.max = "12"; unitsInput.step = "1";
      unitsInput.value = course.units;
      unitsInput.className = "course-units-input";
      unitsInput.setAttribute("aria-label", "Units for " + course.name);
      unitsInput.dataset.field = "units";
      unitsInput.dataset.index = String(index);
      unitsCell.appendChild(unitsInput);

      const gradeCell = document.createElement("td");
      const gradeSelect = document.createElement("select");
      gradeSelect.className = "course-grade-select";
      gradeSelect.setAttribute("aria-label", "Expected grade for " + course.name);
      gradeSelect.dataset.field = "grade";
      gradeSelect.dataset.index = String(index);
      [5, 4, 3, 2, 1, 0].forEach((points) => {
        const opt = document.createElement("option");
        opt.value = String(points);
        opt.textContent = POINT_TO_GRADE[points] + " (" + points + ")";
        if (points === course.grade) opt.selected = true;
        gradeSelect.appendChild(opt);
      });
      gradeCell.appendChild(gradeSelect);

      const removeCell = document.createElement("td");
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "remove-course-btn";
      removeBtn.textContent = "Remove";
      removeBtn.setAttribute("aria-label", "Remove " + course.name);
      removeBtn.dataset.removeIndex = String(index);
      removeCell.appendChild(removeBtn);

      row.append(nameCell, unitsCell, gradeCell, removeCell);
      els.courseRows.appendChild(row);
    });
    els.noCoursesMsg.hidden = state.planner.courses.length > 0;
  }

  function neededGradeText(needed) {
    if (needed === null) return "";
    if (needed <= 0) return "Target holds even without this course — still, bank the grade.";
    if (needed > 5) return "Even an A here is not enough on its own — other courses must carry more.";
    const letter = POINT_TO_GRADE[Math.ceil(clamp(needed, 0, 5))];
    return "Needs about " + needed.toFixed(2) + " grade points (≈ " + letter + ") if other courses go as expected.";
  }

  function renderResults() {
    latestPlan = calculatePlan(state.planner);
    const plan = latestPlan;

    els.projectedCgpa.textContent = fmt(plan.projectedCgpa);
    els.projectedNote.textContent = plan.semesterUnits > 0
      ? "From " + fmt(plan.currentCgpa) + " now, if expected grades hold."
      : "Add this semester's courses to project your CGPA.";
    els.semesterUnits.textContent = String(plan.semesterUnits);
    els.semesterGpa.textContent = fmt(plan.semesterGpa);
    els.requiredAverage.textContent = plan.requiredAverage === null
      ? "—"
      : fmt(Math.max(0, plan.requiredAverage)) + " / 5.00";

    const statusMap = {
      "empty": ["Add courses", "status-neutral",
        "Add this semester's courses and StudyArena will tell you exactly what average you need."],
      "already-met": ["Target already safe", "status-good",
        "Even with the lowest grades this semester, your target CGPA holds. Use the room to protect it anyway."],
      "realistic": ["Realistic", "status-good",
        "You need an average of " + fmt(plan.requiredAverage) + " grade points this semester. Challenging, but very doable with a plan."],
      "tight": ["Tight", "status-tight",
        "You need an average of " + fmt(plan.requiredAverage) + " grade points — near-perfect. Every high-unit course is a battleground. Consider whether the target is for this semester or graduation."],
      "impossible": ["Not this semester", "status-bad",
        "Hitting " + fmt(plan.targetCgpa) + " this semester would need an average of " + fmt(plan.requiredAverage) +
        " grade points, above the 5.00 maximum. Lower the semester target or spread it over more semesters — the plan still shows your best path."]
    };
    const [label, cls, message] = statusMap[plan.status];
    els.targetStatus.textContent = label;
    els.targetStatus.className = "status-pill " + cls;
    els.targetMessage.textContent = message;

    els.priorityList.innerHTML = "";
    plan.priorities.forEach((course) => {
      const li = document.createElement("li");
      const impactText = course.grade > 0
        ? "Dropping one grade costs ≈ " + course.impact.toFixed(3) + " CGPA points"
        : "Already at F — every grade gained here is pure recovery";
      li.innerHTML =
        '<span class="priority-title">' + escapeHtml(course.name) + "</span>" +
        '<span class="priority-meta">' + course.units + " units · expected " +
          POINT_TO_GRADE[course.grade] + " (" + course.grade + ")</span>" +
        '<span class="priority-impact">' + escapeHtml(impactText) + "</span>" +
        '<span class="priority-meta">' + escapeHtml(neededGradeText(course.neededGrade)) + "</span>";
      els.priorityList.appendChild(li);
    });
    els.priorityEmpty.hidden = plan.priorities.length > 0;
  }

  function syncPlannerFromInputs() {
    state.planner.currentCgpa = clamp(parseFloat(els.currentCgpa.value) || 0, 0, 5);
    state.planner.unitsCompleted = Math.max(0, parseInt(els.unitsCompleted.value, 10) || 0);
    state.planner.targetCgpa = clamp(parseFloat(els.targetCgpa.value) || 0, 0, 5);
    saveState();
    renderResults();
  }

  [els.currentCgpa, els.unitsCompleted, els.targetCgpa].forEach((input) => {
    input.addEventListener("input", syncPlannerFromInputs);
  });

  els.courseRows.addEventListener("input", (event) => {
    const target = event.target;
    const index = Number(target.dataset.index);
    const field = target.dataset.field;
    if (!field || Number.isNaN(index) || !state.planner.courses[index]) return;
    if (field === "name") state.planner.courses[index].name = target.value;
    if (field === "units") state.planner.courses[index].units = clamp(parseInt(target.value, 10) || 1, 1, 12);
    if (field === "grade") state.planner.courses[index].grade = clamp(parseInt(target.value, 10) || 0, 0, 5);
    saveState();
    renderResults();
  });

  els.courseRows.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-remove-index]");
    if (!btn) return;
    state.planner.courses.splice(Number(btn.dataset.removeIndex), 1);
    saveState();
    renderCourseRows();
    renderResults();
  });

  els.addCourseForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const name = els.newCourseName.value.trim() || "Untitled course";
    const units = clamp(parseInt(els.newCourseUnits.value, 10) || 3, 1, 12);
    const grade = clamp(parseInt(els.newCourseGrade.value, 10) || 0, 0, 5);
    state.planner.courses.push({ name, units, grade });
    els.newCourseName.value = "";
    saveState();
    renderCourseRows();
    renderResults();
    els.newCourseName.focus();
  });

  els.loadSampleBtn.addEventListener("click", () => {
    state.planner.courses = SAMPLE_COURSES.map((c) => ({ ...c }));
    saveState();
    renderCourseRows();
    renderResults();
  });

  els.clearCoursesBtn.addEventListener("click", () => {
    state.planner.courses = [];
    saveState();
    renderCourseRows();
    renderResults();
  });

  /* ----- Room ----- */

  function makeRoomCode() {
    const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 6; i += 1) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  function avatarClass(name) {
    const classes = ["avatar-purple", "avatar-cyan", "avatar-pink", "avatar-amber", "avatar-indigo"];
    let sum = 0;
    for (const ch of name) sum += ch.charCodeAt(0);
    return classes[sum % classes.length];
  }

  function renderRoom() {
    if (state.room) {
      els.roomStatus.innerHTML =
        "You're in <strong>" + escapeHtml(state.room.name) + "</strong> · code " +
        '<span class="room-code">' + escapeHtml(state.room.code) + "</span>" +
        " — share the code with your people. (Local demo: members below marked demo are simulated.)";
    } else {
      els.roomStatus.textContent = "No room yet. Create one or join with a code.";
    }

    const members = [
      { name: "You", demo: false, state: timer.running ? "locked in" : "in the room" },
      ...(state.room ? DEMO_MEMBERS : [])
    ];
    els.memberList.innerHTML = "";
    members.forEach((member) => {
      const li = document.createElement("li");
      li.innerHTML =
        '<span class="avatar ' + avatarClass(member.name) + '" aria-hidden="true">' +
          escapeHtml(member.name.charAt(0)) + "</span>" +
        "<span>" + escapeHtml(member.name) + "</span>" +
        (member.demo ? '<span class="demo-tag">demo</span>' : "") +
        '<span class="member-state">' + escapeHtml(member.state) + "</span>";
      els.memberList.appendChild(li);
    });
  }

  els.createRoomBtn.addEventListener("click", () => {
    const name = els.roomName.value.trim() || "Night Grind";
    state.room = { name, code: makeRoomCode() };
    saveState();
    renderRoom();
    renderLeaderboard();
  });

  els.joinRoomBtn.addEventListener("click", () => {
    const code = els.joinCode.value.trim().toUpperCase();
    if (!code) {
      els.roomStatus.textContent = "Enter a room code first — or create a room and share yours.";
      els.joinCode.focus();
      return;
    }
    state.room = { name: els.roomName.value.trim() || "Study Room", code };
    saveState();
    renderRoom();
    renderLeaderboard();
  });

  /* ----- Goal ----- */

  els.goalInput.addEventListener("input", () => {
    state.goal = els.goalInput.value;
    saveState();
  });

  els.suggestGoalBtn.addEventListener("click", () => {
    const top = latestPlan && latestPlan.priorities[0];
    if (!top) {
      els.goalSuggestion.textContent = "Add courses in the planner first, then I can suggest your highest-impact study goal.";
      return;
    }
    const suggestion = top.name + " — highest CGPA impact (" + top.units + " units, expected " +
      POINT_TO_GRADE[top.grade] + ")";
    els.goalInput.value = suggestion;
    state.goal = suggestion;
    saveState();
    els.goalSuggestion.textContent = "Suggested from your planner: start with " + top.name + ".";
  });

  /* ----- Timer ----- */

  const timer = {
    durationSec: 50 * 60,
    remainingSec: 50 * 60,
    running: false,
    intervalId: null,
    lastTick: null
  };

  function formatTime(totalSec) {
    const sec = Math.max(0, Math.ceil(totalSec));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
    const ss = String(s).padStart(2, "0");
    return h > 0 ? h + ":" + mm + ":" + ss : mm + ":" + ss;
  }

  function renderTimer() {
    els.timerDisplay.textContent = formatTime(timer.remainingSec);
    els.startPauseBtn.textContent = timer.running
      ? "Pause"
      : (timer.remainingSec < timer.durationSec && timer.remainingSec > 0 ? "Resume focus" : "Start focus");
    presetBtns.forEach((btn) => {
      btn.setAttribute("aria-pressed",
        String(Number(btn.dataset.minutes) * 60 === timer.durationSec));
    });
  }

  function stopTimer() {
    timer.running = false;
    timer.lastTick = null;
    if (timer.intervalId) clearInterval(timer.intervalId);
    timer.intervalId = null;
  }

  function tick() {
    const now = Date.now();
    if (timer.lastTick) {
      timer.remainingSec -= (now - timer.lastTick) / 1000;
    }
    timer.lastTick = now;
    if (timer.remainingSec <= 0) {
      timer.remainingSec = 0;
      stopTimer();
      els.timerState.textContent = "Session complete. Check in and bank that streak.";
      renderRoom();
    }
    renderTimer();
  }

  function setTimerMinutes(minutes) {
    const mins = clamp(Math.round(minutes) || 50, 1, 600);
    stopTimer();
    timer.durationSec = mins * 60;
    timer.remainingSec = timer.durationSec;
    els.timerState.textContent = mins + "-minute session ready. Set your goal and lock in.";
    renderTimer();
    renderRoom();
  }

  presetBtns.forEach((btn) => {
    btn.addEventListener("click", () => setTimerMinutes(Number(btn.dataset.minutes)));
  });

  els.customTimerBtn.addEventListener("click", () => {
    const mins = parseInt(els.customMinutes.value, 10);
    if (!mins || mins < 1) {
      els.timerState.textContent = "Enter custom minutes first (1–600).";
      els.customMinutes.focus();
      return;
    }
    setTimerMinutes(mins);
  });

  els.startPauseBtn.addEventListener("click", () => {
    if (timer.running) {
      stopTimer();
      els.timerState.textContent = "Paused. Your room is still here when you're ready.";
    } else {
      if (timer.remainingSec <= 0) timer.remainingSec = timer.durationSec;
      timer.running = true;
      timer.lastTick = Date.now();
      timer.intervalId = setInterval(tick, 250);
      els.timerState.textContent = state.goal
        ? "Locked in on: " + state.goal
        : "Locked in. Set a goal above so the session has a target.";
    }
    renderTimer();
    renderRoom();
  });

  els.resetTimerBtn.addEventListener("click", () => {
    stopTimer();
    timer.remainingSec = timer.durationSec;
    els.timerState.textContent = "Timer reset. Ready when you are.";
    renderTimer();
    renderRoom();
  });

  /* ----- Check-ins, streak, leaderboard ----- */

  function todayKey() {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function userFocusMinutes() {
    return state.checkins.reduce((sum, c) => sum + (Number(c.minutes) || 0), 0);
  }

  function renderCheckins() {
    els.streakCount.textContent = String(computeStreak(state.checkins, todayKey()));
    els.totalCheckins.textContent = String(state.checkins.length);
    els.totalFocusMinutes.textContent = String(userFocusMinutes());

    els.checkinList.innerHTML = "";
    state.checkins.slice(-5).reverse().forEach((checkin) => {
      const li = document.createElement("li");
      const when = new Date(checkin.at);
      li.innerHTML =
        "<strong>" + escapeHtml(checkin.note || "Study session") + "</strong>" +
        '<span class="checkin-meta">' +
          escapeHtml(when.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })) +
          " · " + checkin.minutes + " focused min" +
          (checkin.goal ? " · " + escapeHtml(checkin.goal) : "") +
        "</span>";
      els.checkinList.appendChild(li);
    });
    els.checkinEmpty.hidden = state.checkins.length > 0;
  }

  function renderLeaderboard() {
    const entries = [
      { name: "You", demo: false, minutes: userFocusMinutes(), isYou: true },
      ...(state.room ? DEMO_MEMBERS : [])
    ].sort((a, b) => b.minutes - a.minutes);

    els.leaderboardList.innerHTML = "";
    entries.forEach((entry) => {
      const li = document.createElement("li");
      if (entry.isYou) li.className = "is-you";
      li.innerHTML =
        "<span>" + escapeHtml(entry.name) + "</span>" +
        (entry.demo ? '<span class="demo-tag">demo</span>' : "") +
        '<span class="board-minutes">' + entry.minutes + " min</span>";
      els.leaderboardList.appendChild(li);
    });
  }

  els.checkinBtn.addEventListener("click", () => {
    const elapsedMin = Math.round((timer.durationSec - timer.remainingSec) / 60);
    const note = els.checkinNote.value.trim();
    if (!note && elapsedMin === 0) {
      els.checkinStatus.textContent = "Run a focus session first, or write what you covered, then check in.";
      els.checkinNote.focus();
      return;
    }
    state.checkins.push({
      dateKey: todayKey(),
      note: note || "Focus session",
      goal: state.goal || "",
      minutes: Math.max(0, elapsedMin),
      at: new Date().toISOString()
    });
    els.checkinNote.value = "";
    saveState();
    stopTimer();
    timer.remainingSec = timer.durationSec;
    els.timerState.textContent = "Checked in. Set the next goal whenever you're ready.";
    els.checkinStatus.textContent = "Checked in — streak updated. Consistency is the whole game.";
    renderTimer();
    renderRoom();
    renderCheckins();
    renderLeaderboard();
  });

  /* ----- Init ----- */

  els.currentCgpa.value = state.planner.currentCgpa;
  els.unitsCompleted.value = state.planner.unitsCompleted;
  els.targetCgpa.value = state.planner.targetCgpa;
  if (state.room) els.roomName.value = state.room.name;
  els.goalInput.value = state.goal || "";

  renderCourseRows();
  renderResults();
  renderTimer();
  renderRoom();
  renderCheckins();
  renderLeaderboard();
}

/* Node export for math verification (ignored in the browser) */
if (typeof module !== "undefined" && module.exports) {
  module.exports = { calculatePlan, computeStreak, GRADE_POINTS, SAMPLE_COURSES };
}
