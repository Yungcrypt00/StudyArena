"use strict";

/* ============================================================
   StudyArena, plain JavaScript, no build step.
   Planner + live study rooms on Firebase Realtime Database.
   If Firebase is unavailable, room controls pause gracefully and the
   planner keeps working. Planner and personal records persist locally.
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


/* ---------- Pure room helpers (also testable in Node) ---------- */

function isFirebaseConfigReady(config) {
  if (!config || typeof config !== "object") return false;
  return ["apiKey", "authDomain", "databaseURL", "projectId", "appId"].every(
    (key) => typeof config[key] === "string" && config[key].trim().length > 0
  );
}

function normalizeDisplayName(name) {
  const clean = String(name || "").trim().slice(0, 40);
  return clean || "Student";
}

function normalizeRoomCode(code) {
  return String(code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
}

function timerRemainingFromRemote(remoteTimer, nowMs) {
  if (!remoteTimer || typeof remoteTimer !== "object") return null;
  const durationSec = clamp(Math.round(Number(remoteTimer.durationSec) || 0), 0, 600 * 60);
  if (durationSec <= 0) return null;
  let remainingSec;
  if (remoteTimer.running && Number(remoteTimer.endsAt) > 0) {
    remainingSec = (Number(remoteTimer.endsAt) - (Number(nowMs) || Date.now())) / 1000;
  } else {
    remainingSec = Number(remoteTimer.remainingSec);
    if (!Number.isFinite(remainingSec)) remainingSec = durationSec;
  }
  return {
    durationSec,
    remainingSec: clamp(remainingSec, 0, durationSec),
    running: Boolean(remoteTimer.running) && remainingSec > 0
  };
}

function sortMembersByMinutes(members) {
  return (members || []).slice().sort((a, b) =>
    (Number(b.minutes) || 0) - (Number(a.minutes) || 0) ||
    String(a.name || "").localeCompare(String(b.name || ""))
  );
}

function buildInviteUrl(origin, pathname, code) {
  const cleanCode = normalizeRoomCode(code);
  const base = String(origin || "") + String(pathname || "/");
  return base + "?room=" + encodeURIComponent(cleanCode);
}

function parseInviteRoomCode(search) {
  try {
    const params = new URLSearchParams(String(search || ""));
    return normalizeRoomCode(params.get("room") || "");
  } catch (err) {
    return "";
  }
}

function presenceLabel(member, timerRunning) {
  if (!member || member.online === false || member.state === "offline") return "offline";
  if (timerRunning) return "focusing";
  return "on break";
}

function presenceRank(label) {
  if (label === "focusing") return 0;
  if (label === "on break") return 1;
  return 2;
}

function sortMembersByPresence(members, timerRunning) {
  return (members || []).slice().sort((a, b) =>
    presenceRank(presenceLabel(a, timerRunning)) - presenceRank(presenceLabel(b, timerRunning)) ||
    String(a.name || "").localeCompare(String(b.name || ""))
  );
}

function sessionPresenceMs(presence, sessionId, nowMs) {
  if (!presence || presence.sessionId !== sessionId) return 0;
  let total = Math.max(0, Number(presence.presentMs) || 0);
  const since = Number(presence.presentSince);
  if (Number.isFinite(since) && since > 0) {
    total += Math.max(0, (Number(nowMs) || Date.now()) - since);
  }
  return total;
}

function isCreditEligible(input) {
  const durationMs = Math.max(0, Number(input && input.durationSec) || 0) * 1000;
  if (durationMs <= 0 || !(input && input.presentAtFinish)) return false;
  return Math.max(0, Number(input.presentMs) || 0) >= durationMs / 2;
}

function earnedMinutesForDuration(durationSec) {
  return Math.max(0, Math.round((Number(durationSec) || 0) / 60));
}

// Earned minutes only ever grow. Merging local and server values with max
// means a stale snapshot or presence write can never revert credited minutes.
function mergeMinutes(localMinutes, serverMinutes) {
  return Math.max(
    Math.max(0, Number(localMinutes) || 0),
    Math.max(0, Number(serverMinutes) || 0)
  );
}

function nextTimerVersion(lastSeenVersion, nowMs) {
  const floor = Math.max(0, Number(lastSeenVersion) || 0);
  const clock = Math.max(0, Number(nowMs) || Date.now()) * 1000;
  return Math.max(clock, floor + 1);
}

// Decide whether a remote timer snapshot may replace local timer state.
// Versions are monotonic across writes. An echo of our own latest write is a
// no-op. Anything older than the newest version we have written or applied
// is stale and must never stop a locally running timer.
function shouldApplyRemoteTimer(input) {
  const localVersion = Math.max(0, Number(input && input.localVersion) || 0);
  const appliedVersion = Math.max(0, Number(input && input.appliedVersion) || 0);
  const remoteVersion = Math.max(0, Number(input && input.remoteVersion) || 0);
  const newestKnown = Math.max(localVersion, appliedVersion);
  if (remoteVersion > 0 && remoteVersion === localVersion) return "echo";
  if (remoteVersion > 0 && remoteVersion < newestKnown) return "stale";
  if (remoteVersion > 0 && remoteVersion === appliedVersion) return "echo";
  if (remoteVersion === 0 && newestKnown > 0) {
    // Legacy unversioned snapshot. Only trust it if it is clearly newer
    // than our last local write, otherwise it may be a delayed paused state.
    const remoteUpdatedAt = Math.max(0, Number(input && input.remoteUpdatedAt) || 0);
    const localUpdatedAt = Math.max(0, Number(input && input.localUpdatedAt) || 0);
    if (input && input.localRunning && !input.remoteRunning &&
        remoteUpdatedAt <= localUpdatedAt) return "stale";
    if (remoteUpdatedAt > 0 && localUpdatedAt > 0 && remoteUpdatedAt < localUpdatedAt) return "stale";
  }
  return "apply";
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
    displayName: "",
    clientId: "",
    goal: "",
    checkins: [], // { dateKey, note, goal, at }
    completedMinutes: 0,
    creditedSessionIds: []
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
        displayName: typeof parsed.displayName === "string" ? parsed.displayName : "",
        clientId: typeof parsed.clientId === "string" ? parsed.clientId : "",
        goal: parsed.goal || "",
        checkins: Array.isArray(parsed.checkins) ? parsed.checkins : [],
        completedMinutes: Math.max(0, Number(parsed.completedMinutes) || 0),
        creditedSessionIds: Array.isArray(parsed.creditedSessionIds) ? parsed.creditedSessionIds : []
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
    displayName: $("displayName"),
    heroLiveLabel: $("heroLiveLabel"),
    heroRoomNote: $("heroRoomNote"),
    roomModeNote: $("roomModeNote"),
    leaderboardNote: $("leaderboardNote"),
    recentCheckinsHeading: $("recentCheckinsHeading"),
    honestScopeText: $("honestScopeText"),
    footerRoomNote: $("footerRoomNote"),
    roomName: $("roomName"),
    createRoomBtn: $("createRoomBtn"),
    copyInviteBtn: $("copyInviteBtn"),
    inviteStatus: $("inviteStatus"),
    leaveRoomBtn: $("leaveRoomBtn"),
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
      ? "N/A" : Number(value).toFixed(digits === undefined ? 2 : digits);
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
    if (needed <= 0) return "Target holds even without this course, still, bank the grade.";
    if (needed > 5) return "Even an A here is not enough on its own, other courses must carry more.";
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
      ? "N/A"
      : fmt(Math.max(0, plan.requiredAverage)) + " / 5.00";

    const statusMap = {
      "empty": ["Add courses", "status-neutral",
        "Add this semester's courses and StudyArena will tell you exactly what average you need."],
      "already-met": ["Target already safe", "status-good",
        "Even with the lowest grades this semester, your target CGPA holds. Use the room to protect it anyway."],
      "realistic": ["Realistic", "status-good",
        "You need an average of " + fmt(plan.requiredAverage) + " grade points this semester. Challenging, but very doable with a plan."],
      "tight": ["Tight", "status-tight",
        "You need an average of " + fmt(plan.requiredAverage) + " grade points, near-perfect. Every high-unit course is a battleground. Consider whether the target is for this semester or graduation."],
      "impossible": ["Not this semester", "status-bad",
        "Hitting " + fmt(plan.targetCgpa) + " this semester would need an average of " + fmt(plan.requiredAverage) +
        " grade points, above the 5.00 maximum. Lower the semester target or spread it over more semesters, the plan still shows your best path."]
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
        : "Already at F. Every grade gained here is pure recovery";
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

  /* ----- Live rooms (Firebase), shared timer, presence, honest credit ----- */

  if (!state.clientId) {
    state.clientId = "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    saveState();
  }

  const timer = {
    durationSec: 50 * 60,
    remainingSec: 50 * 60,
    running: false,
    intervalId: null,
    lastTick: null,
    endsAt: null,
    sessionId: null,
    startedAt: null
  };

  const live = {
    enabled: false,
    connected: null, // null unknown, true online, false offline
    db: null,
    code: null,
    roomRef: null,
    membersRef: null,
    checkinsRef: null,
    memberRef: null,
    members: [],
    checkins: [],
    myMinutes: 0,
    sessionPresence: null,
    handledFinishSessions: new Set(),
    goalDebounceId: null,
    lastSentGoal: null,
    busy: false,
    lastLocalTimerVersion: 0,
    lastAppliedTimerVersion: 0,
    lastLocalTimerWriteAt: 0,
    timerWriteChain: Promise.resolve(),
    timerHealId: null
  };

  (function initFirebase() {
    const config = window.STUDYARENA_FIREBASE_CONFIG;
    if (!isFirebaseConfigReady(config)) return;
    if (!window.firebase || typeof window.firebase.initializeApp !== "function" ||
        typeof window.firebase.database !== "function") return;
    try {
      const app = window.firebase.apps && window.firebase.apps.length
        ? window.firebase.app()
        : window.firebase.initializeApp(config);
      live.db = window.firebase.database(app);
      live.enabled = true;
      live.db.ref(".info/connected").on("value", (snapshot) => {
        const wasConnected = live.connected;
        live.connected = snapshot.val() === true;
        if (live.connected && wasConnected === false && live.code && live.memberRef) {
          registerDisconnect();
          updatePresence();
          if (timer.running && timer.sessionId) openSessionPresence(timer.sessionId);
        }
        renderModeCopy();
        if (!live.code && document.activeElement !== els.displayName) renderRoom();
      });
    } catch (err) {
      live.enabled = false;
      live.db = null;
    }
  })();

  function displayName() {
    return normalizeDisplayName(state.displayName);
  }

  function makeRoomCode() {
    const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 6; i += 1) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  function makeSessionId() {
    return "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  function avatarClass(name) {
    const classes = ["avatar-purple", "avatar-cyan", "avatar-pink", "avatar-amber", "avatar-indigo"];
    let sum = 0;
    for (const ch of String(name || "S")) sum += ch.charCodeAt(0);
    return classes[sum % classes.length];
  }

  function myPresenceLabel() {
    return timer.running ? "focusing" : "on break";
  }

  function renderModeCopy() {
    if (live.enabled) {
      els.heroLiveLabel.textContent = "Live rooms are on";
      els.heroRoomNote.textContent = "Create a room below, copy the invite link, and your people join from their own devices.";
      els.roomModeNote.textContent = "Live rooms are on. Create a room or join with an invite link, set tonight's goal, run the shared focus timer, and check in when you're done. Members, goal, timer, and check-ins sync in real time.";
      els.honestScopeText.textContent = "Live rooms run on Firebase Realtime Database. Your planner and personal streak stay saved in your browser.";
      els.footerRoomNote.textContent = "Built by Cipher · Hackathon MVP · Live rooms powered by Firebase.";
    } else {
      els.heroLiveLabel.textContent = "Live rooms unavailable";
      els.heroRoomNote.textContent = "Live rooms are unavailable right now. Your CGPA planner still works, check your connection and refresh to try the room again.";
      els.roomModeNote.textContent = "Live rooms are unavailable right now, so room creation and joining are paused. Your CGPA planner still works. Check your connection and refresh to try again.";
      els.honestScopeText.textContent = "Live rooms run on Firebase Realtime Database. If the connection is unavailable, rooms pause and your planner keeps working in your browser.";
      els.footerRoomNote.textContent = "Built by Cipher · Hackathon MVP · Live rooms powered by Firebase.";
    }
    els.leaderboardNote.textContent = "Minutes are earned only when a shared timer finishes. Be present for at least half the session and at the finish to earn them.";
    els.recentCheckinsHeading.textContent = live.code ? "Room check-ins" : "Recent check-ins";
    els.leaveRoomBtn.hidden = !(live.enabled && live.code);
    els.copyInviteBtn.hidden = !(live.enabled && live.code);
    els.createRoomBtn.disabled = !live.enabled || live.busy;
    els.joinRoomBtn.disabled = !live.enabled || live.busy;
  }

  function lastSeenText(member) {
    const at = Number(member.lastSeen);
    if (!Number.isFinite(at) || at <= 0) return "offline";
    const when = new Date(at);
    return "offline · last seen " + when.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  function memberListItem(member) {
    const li = document.createElement("li");
    const name = normalizeDisplayName(member.name);
    const label = presenceLabel(member, timer.running);
    const stateText = label === "offline" ? lastSeenText(member) : label;
    li.className = "presence-" + (label === "on break" ? "break" : label);
    li.innerHTML =
      '<span class="avatar ' + avatarClass(name) + '" aria-hidden="true">' +
        escapeHtml(name.charAt(0).toUpperCase()) + "</span>" +
      "<span>" + escapeHtml(name) + "</span>" +
      (member.isYou ? '<span class="tag you-tag">you</span>' : "") +
      '<span class="member-state"><span class="presence-dot" aria-hidden="true"></span>' +
        escapeHtml(stateText) + "</span>";
    return li;
  }

  function renderRoom() {
    renderModeCopy();
    els.memberList.innerHTML = "";
    if (!live.enabled) {
      els.roomStatus.textContent = "Live rooms are unavailable right now. Check your connection and refresh, your planner still works.";
      const li = document.createElement("li");
      li.className = "member-empty";
      li.textContent = "Members will appear here once live rooms reconnect.";
      els.memberList.appendChild(li);
      return;
    }
    if (live.code && state.room) {
      els.roomStatus.innerHTML =
        "You're live in <strong>" + escapeHtml(state.room.name) + "</strong> · code " +
        '<span class="room-code">' + escapeHtml(live.code) + "</span>" +
        ". Copy the invite link and share it on WhatsApp so your people join in one tap.";
      const members = live.members.length
        ? sortMembersByPresence(live.members, timer.running)
        : [{ name: displayName(), isYou: true, online: true, state: myPresenceLabel(), minutes: live.myMinutes }];
      members.forEach((member) => els.memberList.appendChild(memberListItem(member)));
    } else {
      els.roomStatus.textContent = live.connected === false
        ? "Connecting to live rooms..."
        : "Live rooms are on. Create a room or join with an invite link from a friend.";
      const li = document.createElement("li");
      li.className = "member-empty";
      li.textContent = "No members yet. Create or join a room to see who is focusing.";
      els.memberList.appendChild(li);
    }
  }

  function setRoomBusy(busy) {
    live.busy = busy;
    renderModeCopy();
  }

  function detachLiveRoom() {
    if (live.roomRef) live.roomRef.off();
    if (live.membersRef) live.membersRef.off();
    if (live.checkinsRef) live.checkinsRef.off();
    if (live.goalDebounceId) clearTimeout(live.goalDebounceId);
    live.goalDebounceId = null;
    live.roomRef = null;
    live.membersRef = null;
    live.checkinsRef = null;
    live.memberRef = null;
    live.code = null;
    live.members = [];
    live.checkins = [];
    live.sessionPresence = null;
    live.lastLocalTimerVersion = 0;
    live.lastAppliedTimerVersion = 0;
    live.lastLocalTimerWriteAt = 0;
    if (live.timerHealId) clearTimeout(live.timerHealId);
    live.timerHealId = null;
  }

  function serverTimestamp() {
    return window.firebase.database.ServerValue.TIMESTAMP;
  }

  function registerDisconnect() {
    if (!live.memberRef) return;
    live.memberRef.onDisconnect().update({
      state: "offline",
      online: false,
      lastSeen: serverTimestamp(),
      "sessionPresence/presentSince": null
    });
  }

  function updatePresence() {
    if (!live.enabled || !live.memberRef) return Promise.resolve();
    // Never write minutes here: a stale local value would clobber minutes
    // credited by the finish transaction. Minutes are written only by that
    // transaction (and initialised once for a brand new member).
    return live.memberRef.update({
      name: displayName(),
      state: myPresenceLabel(),
      online: true,
      lastSeen: Date.now()
    }).catch(() => { /* presence is best effort */ });
  }

  /* ----- Session presence and honest credit ----- */

  function openSessionPresence(sessionId) {
    if (!live.memberRef || !sessionId) return;
    if (live.sessionPresence && live.sessionPresence.sessionId === sessionId &&
        live.sessionPresence.presentSince) return;
    const base = live.sessionPresence && live.sessionPresence.sessionId === sessionId
      ? Math.max(0, Number(live.sessionPresence.presentMs) || 0)
      : 0;
    live.sessionPresence = { sessionId, presentMs: base, presentSince: Date.now() };
    live.memberRef.child("sessionPresence").set(live.sessionPresence).catch(() => {});
  }

  function closeSessionPresence(nowMs) {
    if (!live.sessionPresence || !live.sessionPresence.presentSince) return;
    const now = Number(nowMs) || Date.now();
    live.sessionPresence = {
      sessionId: live.sessionPresence.sessionId,
      presentMs: sessionPresenceMs(live.sessionPresence, live.sessionPresence.sessionId, now),
      presentSince: null
    };
    if (live.memberRef) {
      live.memberRef.child("sessionPresence").set(live.sessionPresence).catch(() => {});
    }
  }

  async function creditFinishedSession(sessionId, durationSec) {
    if (!sessionId || live.handledFinishSessions.has(sessionId)) return;
    live.handledFinishSessions.add(sessionId);
    const finishNow = Date.now();
    const presentMs = sessionPresenceMs(live.sessionPresence, sessionId, finishNow);
    closeSessionPresence(finishNow);
    if (!live.enabled || !live.code || !live.memberRef) return;
    const eligible = isCreditEligible({ durationSec, presentMs, presentAtFinish: true });
    const minutes = earnedMinutesForDuration(durationSec);
    if (!eligible || minutes <= 0) {
      els.timerState.textContent = "Session complete. Minutes go to members present for at least half the session and at the finish, check in and bank that streak.";
      updatePresence();
      return;
    }
    try {
      const result = await live.memberRef.transaction((current) => {
        if (!current) return; // abort if the member record is gone
        const credited = current.creditedSessions || {};
        if (credited[sessionId]) return; // abort, already credited exactly once
        const storedPresenceMs = sessionPresenceMs(current.sessionPresence, sessionId, finishNow);
        const bestPresentMs = Math.max(storedPresenceMs, presentMs);
        if (!isCreditEligible({ durationSec, presentMs: bestPresentMs, presentAtFinish: true })) return;
        credited[sessionId] = minutes;
        current.creditedSessions = credited;
        current.minutes = Math.max(0, Number(current.minutes) || 0) + minutes;
        current.state = "on break";
        current.online = true;
        current.lastSeen = finishNow;
        return current;
      });
      const snapshot = result && result.snapshot;
      const member = snapshot && snapshot.val();
      if (member && member.creditedSessions && member.creditedSessions[sessionId]) {
        live.myMinutes = mergeMinutes(live.myMinutes, member.minutes);
        if (!state.creditedSessionIds.includes(sessionId)) {
          state.creditedSessionIds.push(sessionId);
          state.completedMinutes += minutes;
        }
        state.completedMinutes = mergeMinutes(state.completedMinutes, live.myMinutes);
        saveState();
        els.timerState.textContent = "Session complete. You earned " + minutes + " focus minutes. Check in and bank that streak.";
      }
    } catch (err) {
      els.timerState.textContent = "Session complete. Your minutes could not sync, check your connection.";
    }
    renderCheckins();
    renderLeaderboard();
  }

  /* ----- Shared timer ----- */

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

  function stopTimerInterval() {
    timer.running = false;
    timer.lastTick = null;
    timer.endsAt = null;
    if (timer.intervalId) clearInterval(timer.intervalId);
    timer.intervalId = null;
  }

  function startTimerInterval() {
    if (timer.intervalId) clearInterval(timer.intervalId);
    timer.lastTick = Date.now();
    timer.intervalId = setInterval(tick, 250);
  }

  function handleTimerFinished() {
    const sessionId = timer.sessionId;
    const durationSec = timer.durationSec;
    timer.remainingSec = 0;
    stopTimerInterval();
    renderTimer();
    if (live.code && sessionId) {
      creditFinishedSession(sessionId, durationSec);
      pushTimerToRoom(sessionId);
    } else {
      els.timerState.textContent = "Session complete. Join a room to earn leaderboard minutes, check in and bank that streak.";
    }
    renderRoom();
  }

  function tick() {
    const now = Date.now();
    if (timer.endsAt) {
      timer.remainingSec = Math.max(0, (timer.endsAt - now) / 1000);
    } else if (timer.lastTick) {
      timer.remainingSec -= (now - timer.lastTick) / 1000;
    }
    timer.lastTick = now;
    if (timer.remainingSec <= 0) {
      handleTimerFinished();
      return;
    }
    renderTimer();
  }

  function pushTimerToRoom(expectedSessionId) {
    if (!live.enabled || !live.roomRef) return;
    // A finish push must not overwrite a newer session started since.
    if (expectedSessionId !== undefined && timer.sessionId !== expectedSessionId) return;
    const now = Date.now();
    const version = nextTimerVersion(
      Math.max(live.lastLocalTimerVersion, live.lastAppliedTimerVersion), now);
    live.lastLocalTimerVersion = version;
    live.lastLocalTimerWriteAt = now;
    const payload = {
      durationSec: timer.durationSec,
      endsAt: timer.running ? now + Math.round(timer.remainingSec * 1000) : null,
      remainingSec: Math.round(timer.remainingSec),
      running: timer.running,
      sessionId: timer.sessionId || null,
      startedAt: timer.startedAt || null,
      updatedBy: state.clientId,
      updatedAt: now,
      version
    };
    const timerRef = live.roomRef.child("timer");
    // Serialize writes so a Set custom paused write can never land after
    // the Start write that followed it.
    live.timerWriteChain = live.timerWriteChain
      .then(() => timerRef.set(payload))
      .catch(() => {
        if (payload.running) {
          els.timerState.textContent = "Timer is running on this device, but it could not sync to the room.";
        }
      });
  }

  function scheduleTimerHeal() {
    // The server holds a stale timer state older than our local one.
    // Re-push local state once so other members converge on it.
    if (live.timerHealId || !live.code) return;
    live.timerHealId = setTimeout(() => {
      live.timerHealId = null;
      pushTimerToRoom();
    }, 600);
  }

  function applyRemoteTimer(remoteTimer) {
    const parsed = timerRemainingFromRemote(remoteTimer, Date.now());
    if (!parsed) return;
    const remoteVersion = Math.max(0, Number(remoteTimer.version) || 0);
    const decision = shouldApplyRemoteTimer({
      localVersion: live.lastLocalTimerVersion,
      appliedVersion: live.lastAppliedTimerVersion,
      remoteVersion,
      remoteUpdatedAt: Number(remoteTimer.updatedAt) || 0,
      localUpdatedAt: live.lastLocalTimerWriteAt,
      localRunning: timer.running,
      remoteRunning: parsed.running
    });
    if (decision === "echo") {
      live.lastAppliedTimerVersion = Math.max(live.lastAppliedTimerVersion, remoteVersion);
      return;
    }
    if (decision === "stale") {
      // Never let a delayed paused snapshot stop a newer local timer.
      // If the server state disagrees with ours, heal it with a re-push.
      const remoteSessionId = typeof remoteTimer.sessionId === "string" ? remoteTimer.sessionId : null;
      if (parsed.running !== timer.running || remoteSessionId !== timer.sessionId ||
          parsed.durationSec !== timer.durationSec) {
        scheduleTimerHeal();
      }
      return;
    }
    live.lastAppliedTimerVersion = Math.max(live.lastAppliedTimerVersion, remoteVersion);
    const wasRunning = timer.running;
    const previousSessionId = timer.sessionId;
    timer.durationSec = parsed.durationSec;
    timer.sessionId = typeof remoteTimer.sessionId === "string" ? remoteTimer.sessionId : null;
    timer.startedAt = Number(remoteTimer.startedAt) || null;

    if (parsed.running) {
      timer.remainingSec = parsed.remainingSec;
      timer.running = true;
      timer.endsAt = Number(remoteTimer.endsAt) || (Date.now() + parsed.remainingSec * 1000);
      startTimerInterval();
      els.timerState.textContent = state.goal
        ? "Locked in on: " + state.goal + ". Minutes count when the timer finishes."
        : "Locked in with your room. Minutes count when the timer finishes.";
      if (timer.sessionId) openSessionPresence(timer.sessionId);
      if (!wasRunning) updatePresence();
    } else {
      const finished = parsed.remainingSec <= 0 && timer.sessionId;
      stopTimerInterval();
      timer.remainingSec = parsed.remainingSec;
      if (finished && wasRunning && previousSessionId === timer.sessionId) {
        handleTimerFinished();
        return;
      }
      if (finished) {
        // Late joiner or reload after the finish: show the finished timer, no credit.
        live.handledFinishSessions.add(timer.sessionId);
        els.timerState.textContent = "Session complete. Start a new focus session when you're ready.";
      } else if (wasRunning) {
        closeSessionPresence();
        els.timerState.textContent = parsed.remainingSec > 0 && parsed.remainingSec < parsed.durationSec
          ? "Paused. Your room is still here when you're ready."
          : "Ready when you are.";
        updatePresence();
      }
      if (!timer.sessionId) closeSessionPresence();
    }
    renderTimer();
    renderRoom();
  }

  function setTimerMinutes(minutes) {
    const mins = clamp(Math.round(minutes) || 50, 1, 600);
    closeSessionPresence();
    stopTimerInterval();
    timer.durationSec = mins * 60;
    timer.remainingSec = timer.durationSec;
    timer.sessionId = null;
    timer.startedAt = null;
    els.timerState.textContent = mins + "-minute session ready. Set your goal and lock in. Minutes count when the timer finishes.";
    renderTimer();
    renderRoom();
    pushTimerToRoom();
    updatePresence();
  }

  presetBtns.forEach((btn) => {
    btn.addEventListener("click", () => setTimerMinutes(Number(btn.dataset.minutes)));
  });

  els.customTimerBtn.addEventListener("click", () => {
    const mins = parseInt(els.customMinutes.value, 10);
    if (!mins || mins < 1) {
      els.timerState.textContent = "Enter custom minutes first (1 to 600).";
      els.customMinutes.focus();
      return;
    }
    setTimerMinutes(mins);
  });

  els.startPauseBtn.addEventListener("click", () => {
    if (timer.running) {
      if (timer.endsAt) timer.remainingSec = Math.max(0, (timer.endsAt - Date.now()) / 1000);
      closeSessionPresence();
      stopTimerInterval();
      els.timerState.textContent = "Paused for everyone. Your room is still here when you're ready.";
    } else {
      if (timer.remainingSec <= 0 || !timer.sessionId) {
        if (timer.remainingSec <= 0) timer.remainingSec = timer.durationSec;
        timer.sessionId = makeSessionId();
        timer.startedAt = Date.now();
      }
      timer.running = true;
      timer.endsAt = Date.now() + timer.remainingSec * 1000;
      startTimerInterval();
      openSessionPresence(timer.sessionId);
      els.timerState.textContent = state.goal
        ? "Locked in on: " + state.goal + ". Minutes count when the timer finishes."
        : "Locked in. Minutes count when the timer finishes.";
    }
    renderTimer();
    renderRoom();
    pushTimerToRoom();
    updatePresence();
  });

  els.resetTimerBtn.addEventListener("click", () => {
    closeSessionPresence();
    stopTimerInterval();
    timer.remainingSec = timer.durationSec;
    timer.sessionId = null;
    timer.startedAt = null;
    els.timerState.textContent = "Timer reset for everyone. Ready when you are.";
    renderTimer();
    renderRoom();
    pushTimerToRoom();
    updatePresence();
  });

  /* ----- Room attach, create, join, leave, invite ----- */

  async function attachLiveRoom(code, roomData) {
    detachLiveRoom();
    live.code = code;
    live.roomRef = live.db.ref("rooms/" + code);
    live.membersRef = live.roomRef.child("members");
    live.checkinsRef = live.roomRef.child("checkins");
    live.memberRef = live.membersRef.child(state.clientId);

    const existingMember = await live.memberRef.once("value");
    const existing = existingMember.exists() ? (existingMember.val() || {}) : {};
    live.myMinutes = Math.max(0, Number(existing.minutes) || 0);
    live.sessionPresence = existing.sessionPresence || null;
    // Do not write minutes for an existing member: the snapshot could be
    // stale relative to a just-committed credit. Initialise only if new.
    const attachUpdate = {
      name: displayName(),
      state: myPresenceLabel(),
      online: true,
      lastSeen: Date.now()
    };
    if (!existingMember.exists()) attachUpdate.minutes = 0;
    await live.memberRef.update(attachUpdate);
    registerDisconnect();

    state.room = { name: String(roomData.name || "Study Room"), code };
    els.roomName.value = state.room.name;
    els.joinCode.value = code;
    saveState();

    live.roomRef.on("value", (snapshot) => {
      const data = snapshot.val();
      if (!data) {
        detachLiveRoom();
        state.room = null;
        saveState();
        renderRoom();
        renderLeaderboard();
        renderCheckins();
        els.roomStatus.textContent = "That room no longer exists. Create a new one or join with another invite link.";
        return;
      }
      state.room = { name: String(data.name || "Study Room"), code };
      const remoteGoal = typeof data.goal === "string" ? data.goal : "";
      if (remoteGoal !== state.goal && remoteGoal !== live.lastSentGoal &&
          document.activeElement !== els.goalInput) {
        state.goal = remoteGoal;
        els.goalInput.value = remoteGoal;
        saveState();
      }
      if (data.timer) applyRemoteTimer(data.timer);
      renderRoom();
    }, () => {
      els.roomStatus.textContent = "Live room connection hit a problem. Check your connection and refresh.";
    });

    live.membersRef.on("value", (snapshot) => {
      const raw = snapshot.val() || {};
      live.members = Object.keys(raw).map((id) => ({
        id,
        name: normalizeDisplayName(raw[id] && raw[id].name),
        state: String((raw[id] && raw[id].state) || "on break"),
        online: !(raw[id] && raw[id].online === false),
        lastSeen: Number(raw[id] && raw[id].lastSeen) || 0,
        minutes: Math.max(0, Number(raw[id] && raw[id].minutes) || 0),
        isYou: id === state.clientId
      }));
      const me = live.members.find((member) => member.isYou);
      if (me) {
        // Minutes only grow: a stale snapshot must not revert earned credit.
        live.myMinutes = mergeMinutes(live.myMinutes, me.minutes);
        me.minutes = live.myMinutes;
        if (state.completedMinutes < live.myMinutes) {
          state.completedMinutes = live.myMinutes;
          saveState();
        }
      }
      renderRoom();
      renderLeaderboard();
      renderCheckins();
    });

    live.checkinsRef.limitToLast(20).on("value", (snapshot) => {
      const raw = snapshot.val() || {};
      live.checkins = Object.keys(raw).map((id) => ({ id, ...(raw[id] || {}) }))
        .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
      renderCheckins();
    });

    renderRoom();
    renderLeaderboard();
    renderCheckins();
  }

  async function createLiveRoom() {
    const name = els.roomName.value.trim() || "Night Grind";
    setRoomBusy(true);
    els.roomStatus.textContent = "Creating your live room...";
    try {
      let code = makeRoomCode();
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const existing = await live.db.ref("rooms/" + code).once("value");
        if (!existing.exists()) break;
        code = makeRoomCode();
      }
      const roomData = {
        name,
        createdAt: Date.now(),
        goal: state.goal || "",
        timer: {
          durationSec: timer.durationSec,
          endsAt: null,
          remainingSec: Math.round(timer.remainingSec),
          running: false,
          sessionId: null,
          startedAt: null,
          updatedBy: state.clientId,
          updatedAt: Date.now(),
          version: nextTimerVersion(0, Date.now())
        }
      };
      await live.db.ref("rooms/" + code).set(roomData);
      await attachLiveRoom(code, roomData);
      els.inviteStatus.textContent = "Room ready. Tap Copy invite link to share it on WhatsApp.";
    } catch (err) {
      els.roomStatus.textContent = "Could not create a live room. Check your connection and try again.";
    } finally {
      setRoomBusy(false);
    }
  }

  async function joinLiveRoom(code, options) {
    const silent = options && options.silent;
    setRoomBusy(true);
    if (!silent) els.roomStatus.textContent = "Joining room " + code + "...";
    try {
      const snapshot = await live.db.ref("rooms/" + code).once("value");
      if (!snapshot.exists()) {
        if (state.room && state.room.code === code) {
          state.room = null;
          saveState();
        }
        renderRoom();
        els.roomStatus.textContent = "No live room found with code " + code + ". Check the invite link, or create a room and share yours.";
        return false;
      }
      await attachLiveRoom(code, snapshot.val() || {});
      return true;
    } catch (err) {
      els.roomStatus.textContent = "Could not join that room. Check your connection and try again.";
      return false;
    } finally {
      setRoomBusy(false);
    }
  }

  els.displayName.addEventListener("input", () => {
    state.displayName = els.displayName.value.slice(0, 40);
    saveState();
    renderRoom();
    renderLeaderboard();
    updatePresence();
  });

  els.createRoomBtn.addEventListener("click", () => {
    if (!live.enabled) return;
    createLiveRoom();
  });

  els.joinRoomBtn.addEventListener("click", () => {
    const code = normalizeRoomCode(els.joinCode.value);
    if (!code) {
      els.roomStatus.textContent = "Enter a room code first, or create a room and share your invite link.";
      els.joinCode.focus();
      return;
    }
    if (!live.enabled) return;
    joinLiveRoom(code);
  });

  els.copyInviteBtn.addEventListener("click", async () => {
    if (!live.code) return;
    const url = buildInviteUrl(window.location.origin, window.location.pathname, live.code);
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
        copied = true;
      }
    } catch (err) { copied = false; }
    if (!copied) {
      const helper = document.createElement("textarea");
      helper.value = url;
      helper.setAttribute("readonly", "");
      helper.style.position = "fixed";
      helper.style.opacity = "0";
      document.body.appendChild(helper);
      helper.select();
      try { copied = document.execCommand("copy"); } catch (err) { copied = false; }
      helper.remove();
    }
    if (copied) {
      els.inviteStatus.textContent = "Invite link copied. Paste it on WhatsApp and your people join in one tap.";
    } else {
      els.inviteStatus.textContent = "Copy this invite link: " + url;
      window.prompt("Copy your StudyArena invite link", url);
    }
  });

  els.leaveRoomBtn.addEventListener("click", async () => {
    if (!live.enabled || !live.code) return;
    const memberRef = live.memberRef;
    closeSessionPresence();
    detachLiveRoom();
    state.room = null;
    saveState();
    stopTimerInterval();
    timer.remainingSec = timer.durationSec;
    timer.sessionId = null;
    renderTimer();
    renderRoom();
    renderLeaderboard();
    renderCheckins();
    els.inviteStatus.textContent = "";
    els.roomStatus.textContent = "You left the room. Create a new one or join with an invite link whenever you're ready.";
    if (memberRef) {
      try {
        await memberRef.onDisconnect().cancel();
        await memberRef.update({ state: "offline", online: false, lastSeen: Date.now() });
      } catch (err) { /* disconnect handler still marks you offline */ }
    }
  });

  /* ----- Goal ----- */

  function syncGoalToRoom() {
    if (!live.enabled || !live.roomRef) return;
    live.lastSentGoal = state.goal;
    live.roomRef.child("goal").set(state.goal).catch(() => {
      els.goalSuggestion.textContent = "Goal saved on this device, but it could not sync to the room.";
    });
  }

  els.goalInput.addEventListener("input", () => {
    state.goal = els.goalInput.value;
    saveState();
    if (live.enabled && live.roomRef) {
      if (live.goalDebounceId) clearTimeout(live.goalDebounceId);
      live.goalDebounceId = setTimeout(syncGoalToRoom, 400);
    }
  });

  els.suggestGoalBtn.addEventListener("click", () => {
    const top = latestPlan && latestPlan.priorities[0];
    if (!top) {
      els.goalSuggestion.textContent = "Add courses in the planner first, then I can suggest your highest-impact study goal.";
      return;
    }
    const suggestion = top.name + ", highest CGPA impact (" + top.units + " units, expected " +
      POINT_TO_GRADE[top.grade] + ")";
    els.goalInput.value = suggestion;
    state.goal = suggestion;
    saveState();
    syncGoalToRoom();
    els.goalSuggestion.textContent = "Suggested from your planner: start with " + top.name + ".";
  });

  /* ----- Check-ins, streak, leaderboard ----- */

  function todayKey() {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function userFocusMinutes() {
    return live.code ? live.myMinutes : state.completedMinutes;
  }

  function checkinListItem(checkin, showName) {
    const li = document.createElement("li");
    const when = new Date(checkin.at);
    const dateText = Number.isNaN(when.getTime())
      ? ""
      : when.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    const title = showName
      ? normalizeDisplayName(checkin.name) + ": " + (checkin.note || "Study session")
      : (checkin.note || "Study session");
    li.innerHTML =
      "<strong>" + escapeHtml(title) + "</strong>" +
      '<span class="checkin-meta">' +
        escapeHtml(dateText) +
        (checkin.goal ? " · " + escapeHtml(checkin.goal) : "") +
      "</span>";
    return li;
  }

  function renderCheckins() {
    renderModeCopy();
    els.streakCount.textContent = String(computeStreak(state.checkins, todayKey()));
    els.totalCheckins.textContent = String(state.checkins.length);
    els.totalFocusMinutes.textContent = String(userFocusMinutes());

    els.checkinList.innerHTML = "";
    if (live.enabled && live.code) {
      live.checkins.slice(0, 8).forEach((checkin) => {
        els.checkinList.appendChild(checkinListItem(checkin, true));
      });
      els.checkinEmpty.textContent = "No room check-ins yet. Finish a focus session and log it.";
      els.checkinEmpty.hidden = live.checkins.length > 0;
    } else {
      state.checkins.slice(-5).reverse().forEach((checkin) => {
        els.checkinList.appendChild(checkinListItem(checkin, false));
      });
      els.checkinEmpty.textContent = "No check-ins yet. Finish a focus session and log it.";
      els.checkinEmpty.hidden = state.checkins.length > 0;
    }
  }

  function renderLeaderboard() {
    els.leaderboardList.innerHTML = "";
    if (!live.enabled || !live.code || !live.members.length) {
      const li = document.createElement("li");
      li.className = "member-empty";
      li.textContent = live.enabled
        ? "Join a room to see the leaderboard. Minutes are earned when a shared timer finishes."
        : "Leaderboard unavailable while live rooms are offline.";
      els.leaderboardList.appendChild(li);
      return;
    }
    sortMembersByMinutes(live.members).forEach((entry) => {
      const li = document.createElement("li");
      if (entry.isYou) li.className = "is-you";
      const label = presenceLabel(entry, timer.running);
      li.innerHTML =
        "<span>" + escapeHtml(normalizeDisplayName(entry.name)) + "</span>" +
        (entry.isYou ? '<span class="tag you-tag">you</span>' : "") +
        '<span class="tag">' + escapeHtml(label) + "</span>" +
        '<span class="board-minutes">' + (Math.max(0, Number(entry.minutes) || 0)) + " min</span>";
      els.leaderboardList.appendChild(li);
    });
  }

  els.checkinBtn.addEventListener("click", async () => {
    const note = els.checkinNote.value.trim();
    const timerFinished = !timer.running && timer.remainingSec <= 0;
    if (!note && !timerFinished) {
      els.checkinStatus.textContent = "Write what you covered, then check in. Leaderboard minutes count only when the timer finishes.";
      els.checkinNote.focus();
      return;
    }
    const record = {
      dateKey: todayKey(),
      note: note || "Focus session",
      goal: state.goal || "",
      at: new Date().toISOString()
    };
    state.checkins.push(record);
    els.checkinNote.value = "";
    saveState();
    els.checkinStatus.textContent = "Checked in. Streak updated. Consistency is the whole game.";
    renderCheckins();

    if (live.enabled && live.code && live.checkinsRef) {
      try {
        await live.checkinsRef.push({
          name: displayName(),
          note: record.note,
          goal: record.goal,
          minutes: 0,
          at: Date.now(),
          clientId: state.clientId
        });
      } catch (err) {
        els.checkinStatus.textContent = "Checked in on this device. It could not sync to the room, check your connection.";
      }
    }
  });

  /* ----- Init ----- */

  els.currentCgpa.value = state.planner.currentCgpa;
  els.unitsCompleted.value = state.planner.unitsCompleted;
  els.targetCgpa.value = state.planner.targetCgpa;
  els.displayName.value = state.displayName || "";
  if (state.room) els.roomName.value = state.room.name;
  els.goalInput.value = state.goal || "";

  renderCourseRows();
  renderResults();
  renderTimer();
  renderRoom();
  renderCheckins();
  renderLeaderboard();

  const inviteCode = parseInviteRoomCode(window.location.search);
  if (inviteCode) {
    els.joinCode.value = inviteCode;
    const roomSection = document.getElementById("room");
    if (roomSection) roomSection.scrollIntoView({ behavior: "smooth", block: "start" });
    if (!live.enabled) {
      els.roomStatus.textContent = "Live rooms are unavailable right now, so room " + inviteCode + " cannot be joined yet. Check your connection and refresh.";
    } else if (state.displayName && state.displayName.trim()) {
      joinLiveRoom(inviteCode);
    } else {
      els.roomStatus.textContent = "Enter your name to join room " + inviteCode + ", then tap Join.";
      els.displayName.focus({ preventScroll: true });
    }
  } else if (live.enabled && state.room && state.room.code) {
    joinLiveRoom(normalizeRoomCode(state.room.code), { silent: true });
  }

  /* ----- PWA install + service worker ----- */

  (function setupPwa() {
    const installBtn = document.getElementById("installAppBtn");
    const installHint = document.getElementById("installHint");
    const isStandalone = window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;
    let deferredInstallPrompt = null;

    if (!isStandalone) {
      window.addEventListener("beforeinstallprompt", (event) => {
        event.preventDefault();
        deferredInstallPrompt = event;
        if (installBtn) installBtn.hidden = false;
      });

      if (installBtn) {
        installBtn.addEventListener("click", async () => {
          if (!deferredInstallPrompt) return;
          deferredInstallPrompt.prompt();
          try { await deferredInstallPrompt.userChoice; } catch (err) { /* dismissed */ }
          deferredInstallPrompt = null;
          installBtn.hidden = true;
        });
      }

      window.addEventListener("appinstalled", () => {
        deferredInstallPrompt = null;
        if (installBtn) installBtn.hidden = true;
        if (installHint) installHint.hidden = true;
      });

      const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent) ||
        (window.navigator.platform === "MacIntel" && window.navigator.maxTouchPoints > 1);
      const isSafari = /safari/i.test(window.navigator.userAgent) &&
        !/crios|fxios|edgios/i.test(window.navigator.userAgent);
      if (isIos && isSafari && installHint) installHint.hidden = false;
    }

    if ("serviceWorker" in navigator &&
        (window.location.protocol === "https:" ||
         window.location.hostname === "localhost" ||
         window.location.hostname === "127.0.0.1")) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("sw.js").catch(() => {
          /* Offline support is a bonus, the site works without it. */
        });
      });
    }
  })();
}

/* Node export for verification (ignored in the browser) */
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    calculatePlan, computeStreak, isFirebaseConfigReady, normalizeDisplayName,
    normalizeRoomCode, timerRemainingFromRemote, sortMembersByMinutes,
    buildInviteUrl, parseInviteRoomCode, presenceLabel, sortMembersByPresence,
    sessionPresenceMs, isCreditEligible, earnedMinutesForDuration, mergeMinutes,
    nextTimerVersion, shouldApplyRemoteTimer,
    GRADE_POINTS, SAMPLE_COURSES
  };
}
