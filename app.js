"use strict";

/* ============================================================
   StudyArena, plain JavaScript, no build step.
   Planner + study rooms. Live rooms use Firebase Realtime Database when
   firebase-config.js is filled in. Otherwise rooms run in local demo mode.
   Planner and personal check-ins are persisted in localStorage.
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
        displayName: typeof parsed.displayName === "string" ? parsed.displayName : "",
        clientId: typeof parsed.clientId === "string" ? parsed.clientId : "",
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

  /* ----- Room: live Firebase mode with local demo fallback ----- */

  if (!state.clientId) {
    state.clientId = "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    saveState();
  }

  const live = {
    enabled: false,
    db: null,
    code: null,
    roomRef: null,
    membersRef: null,
    checkinsRef: null,
    memberRef: null,
    members: [],
    checkins: [],
    myMinutes: 0,
    presenceState: "in the room",
    goalDebounceId: null,
    lastSentGoal: null,
    busy: false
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

  function avatarClass(name) {
    const classes = ["avatar-purple", "avatar-cyan", "avatar-pink", "avatar-amber", "avatar-indigo"];
    let sum = 0;
    for (const ch of String(name || "S")) sum += ch.charCodeAt(0);
    return classes[sum % classes.length];
  }

  function renderModeCopy() {
    if (live.enabled) {
      els.heroLiveLabel.textContent = "Live rooms are on";
      els.heroRoomNote.textContent = "Preview only. Create a room below and share the code, friends join live from their own devices.";
      els.roomModeNote.textContent = "Live rooms are on. Create a room or join with a code, set tonight's goal, run the shared focus timer, and check in when you're done. Members, goal, timer, and check-ins sync in real time.";
      els.leaderboardNote.textContent = "Focused minutes checked in by real members of this room.";
      els.recentCheckinsHeading.textContent = live.code ? "Room check-ins" : "Recent check-ins";
      els.honestScopeText.textContent = "Live rooms run on Firebase Realtime Database. Your planner and personal streak stay saved in your browser.";
      els.footerRoomNote.textContent = "Built by Cipher · Hackathon MVP · Live rooms powered by Firebase.";
    } else {
      els.heroLiveLabel.textContent = "Demo room preview";
      els.heroRoomNote.textContent = "Room members shown here are a local demo. Live rooms need Firebase setup, see the README.";
      els.roomModeNote.textContent = "Create a room or join with a code, set tonight's goal, run the focus timer, and check in when you're done. Live rooms need Firebase setup, so this page is currently in local demo mode: room members marked demo are simulated.";
      els.leaderboardNote.textContent = "Focused minutes. Demo members are simulated in local demo mode.";
      els.recentCheckinsHeading.textContent = "Recent check-ins";
      els.honestScopeText.textContent = "Live rooms run on Firebase Realtime Database when configured. Without Firebase setup, rooms stay in local demo mode on your device.";
      els.footerRoomNote.textContent = "Built by Cipher · Hackathon MVP · Live rooms need Firebase setup.";
    }
    els.leaveRoomBtn.hidden = !(live.enabled && live.code);
  }

  function memberListItem(member) {
    const li = document.createElement("li");
    const name = normalizeDisplayName(member.name);
    li.innerHTML =
      '<span class="avatar ' + avatarClass(name) + '" aria-hidden="true">' +
        escapeHtml(name.charAt(0).toUpperCase()) + "</span>" +
      "<span>" + escapeHtml(name) + "</span>" +
      (member.demo ? '<span class="demo-tag">demo</span>' : "") +
      (member.isYou ? '<span class="demo-tag you-tag">you</span>' : "") +
      '<span class="member-state">' + escapeHtml(member.state || "in the room") + "</span>";
    return li;
  }

  function renderRoom() {
    renderModeCopy();
    let members;
    if (live.enabled) {
      if (live.code && state.room) {
        els.roomStatus.innerHTML =
          "You're live in <strong>" + escapeHtml(state.room.name) + "</strong> · code " +
          '<span class="room-code">' + escapeHtml(live.code) + "</span>" +
          ", share the code with your people so they can join from their own devices.";
        members = live.members.length
          ? live.members
          : [{ name: displayName(), isYou: true, state: live.presenceState, minutes: live.myMinutes }];
      } else {
        els.roomStatus.textContent = "Live rooms are on. Create a room or join with a code from a friend.";
        members = [{ name: displayName(), isYou: true, state: "in the room", minutes: 0 }];
      }
    } else if (state.room) {
      els.roomStatus.innerHTML =
        "You're in <strong>" + escapeHtml(state.room.name) + "</strong> · code " +
        '<span class="room-code">' + escapeHtml(state.room.code) + "</span>" +
        ", share the code with your people. (Local demo: members below marked demo are simulated. Live rooms need Firebase setup.)";
      members = [
        { name: displayName(), isYou: true, state: timer.running ? "locked in" : "in the room" },
        ...DEMO_MEMBERS
      ];
    } else {
      els.roomStatus.textContent = "No room yet. Create one or join with a code. (Local demo mode: live rooms need Firebase setup.)";
      members = [{ name: displayName(), isYou: true, state: "in the room" }];
    }
    els.memberList.innerHTML = "";
    members.forEach((member) => els.memberList.appendChild(memberListItem(member)));
  }

  function setRoomBusy(busy) {
    live.busy = busy;
    els.createRoomBtn.disabled = busy;
    els.joinRoomBtn.disabled = busy;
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
  }

  function updatePresence(nextState) {
    if (nextState) live.presenceState = nextState;
    if (!live.enabled || !live.memberRef) return Promise.resolve();
    return live.memberRef.update({
      name: displayName(),
      state: live.presenceState,
      minutes: live.myMinutes,
      lastSeen: Date.now()
    }).catch(() => { /* presence is best effort, room listener reports real errors */ });
  }

  async function attachLiveRoom(code, roomData) {
    detachLiveRoom();
    live.code = code;
    live.roomRef = live.db.ref("rooms/" + code);
    live.membersRef = live.roomRef.child("members");
    live.checkinsRef = live.roomRef.child("checkins");
    live.memberRef = live.membersRef.child(state.clientId);

    const existingMember = await live.memberRef.once("value");
    live.myMinutes = existingMember.exists()
      ? Math.max(0, Number(existingMember.val().minutes) || 0)
      : 0;
    live.presenceState = "in the room";
    await live.memberRef.set({
      name: displayName(),
      state: live.presenceState,
      minutes: live.myMinutes,
      lastSeen: Date.now()
    });
    live.memberRef.onDisconnect().remove();

    state.room = { name: String(roomData.name || "Study Room"), code };
    els.roomName.value = state.room.name;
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
        els.roomStatus.textContent = "That room no longer exists. Create a new one or join with another code.";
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
        state: String((raw[id] && raw[id].state) || "in the room"),
        minutes: Math.max(0, Number(raw[id] && raw[id].minutes) || 0),
        isYou: id === state.clientId
      }));
      const me = live.members.find((member) => member.isYou);
      if (me) live.myMinutes = me.minutes;
      renderRoom();
      renderLeaderboard();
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
          updatedBy: state.clientId
        }
      };
      await live.db.ref("rooms/" + code).set(roomData);
      await attachLiveRoom(code, roomData);
    } catch (err) {
      els.roomStatus.textContent = "Could not create a live room. Check the Firebase setup and database rules in the README, then try again.";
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
        els.roomStatus.textContent = "No live room found with code " + code + ". Check the code, or create a room and share yours.";
        renderRoom();
        els.roomStatus.textContent = "No live room found with code " + code + ". Check the code, or create a room and share yours.";
        return false;
      }
      await attachLiveRoom(code, snapshot.val() || {});
      return true;
    } catch (err) {
      els.roomStatus.textContent = "Could not join that room. Check your connection and the Firebase setup, then try again.";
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
    if (live.enabled) {
      createLiveRoom();
      return;
    }
    const name = els.roomName.value.trim() || "Night Grind";
    state.room = { name, code: makeRoomCode() };
    saveState();
    renderRoom();
    renderLeaderboard();
  });

  els.joinRoomBtn.addEventListener("click", () => {
    const code = normalizeRoomCode(els.joinCode.value);
    if (!code) {
      els.roomStatus.textContent = "Enter a room code first, or create a room and share yours.";
      els.joinCode.focus();
      return;
    }
    if (live.enabled) {
      joinLiveRoom(code);
      return;
    }
    state.room = { name: els.roomName.value.trim() || "Study Room", code };
    saveState();
    renderRoom();
    renderLeaderboard();
  });

  els.leaveRoomBtn.addEventListener("click", async () => {
    if (!live.enabled || !live.code) return;
    const memberRef = live.memberRef;
    detachLiveRoom();
    state.room = null;
    saveState();
    stopTimer();
    timer.remainingSec = timer.durationSec;
    renderTimer();
    renderRoom();
    renderLeaderboard();
    renderCheckins();
    els.roomStatus.textContent = "You left the room. Create a new one or join with a code whenever you're ready.";
    if (memberRef) {
      try {
        await memberRef.onDisconnect().cancel();
        await memberRef.remove();
      } catch (err) { /* onDisconnect cleanup still covers a dropped connection */ }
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

  /* ----- Timer (shared in live mode, local in demo mode) ----- */

  const timer = {
    durationSec: 50 * 60,
    remainingSec: 50 * 60,
    running: false,
    intervalId: null,
    lastTick: null,
    endsAt: null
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
    timer.endsAt = null;
    if (timer.intervalId) clearInterval(timer.intervalId);
    timer.intervalId = null;
  }

  function startTimerInterval() {
    if (timer.intervalId) clearInterval(timer.intervalId);
    timer.lastTick = Date.now();
    timer.intervalId = setInterval(tick, 250);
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
      timer.remainingSec = 0;
      stopTimer();
      els.timerState.textContent = "Session complete. Check in and bank that streak.";
      updatePresence("in the room");
      renderRoom();
    }
    renderTimer();
  }

  function pushTimerToRoom() {
    if (!live.enabled || !live.roomRef) return;
    live.roomRef.child("timer").set({
      durationSec: timer.durationSec,
      endsAt: timer.running ? Date.now() + Math.round(timer.remainingSec * 1000) : null,
      remainingSec: Math.round(timer.remainingSec),
      running: timer.running,
      updatedBy: state.clientId,
      updatedAt: Date.now()
    }).catch(() => {
      els.timerState.textContent = "Timer is running on this device, but it could not sync to the room.";
    });
  }

  function applyRemoteTimer(remoteTimer) {
    const parsed = timerRemainingFromRemote(remoteTimer, Date.now());
    if (!parsed) return;
    const wasRunning = timer.running;
    timer.durationSec = parsed.durationSec;
    timer.remainingSec = parsed.remainingSec;
    if (parsed.running) {
      timer.running = true;
      timer.endsAt = Number(remoteTimer.endsAt) || (Date.now() + parsed.remainingSec * 1000);
      startTimerInterval();
      els.timerState.textContent = state.goal
        ? "Locked in on: " + state.goal
        : "Locked in with your room. Set a goal above so the session has a target.";
      if (!wasRunning) updatePresence("locked in");
    } else {
      stopTimer();
      timer.remainingSec = parsed.remainingSec;
      if (wasRunning) {
        els.timerState.textContent = parsed.remainingSec > 0 && parsed.remainingSec < parsed.durationSec
          ? "Paused. Your room is still here when you're ready."
          : "Ready when you are.";
        updatePresence("in the room");
      }
    }
    renderTimer();
    renderRoom();
  }

  function setTimerMinutes(minutes) {
    const mins = clamp(Math.round(minutes) || 50, 1, 600);
    stopTimer();
    timer.durationSec = mins * 60;
    timer.remainingSec = timer.durationSec;
    els.timerState.textContent = mins + "-minute session ready. Set your goal and lock in.";
    renderTimer();
    renderRoom();
    pushTimerToRoom();
    updatePresence("in the room");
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
      stopTimer();
      els.timerState.textContent = "Paused. Your room is still here when you're ready.";
      updatePresence("in the room");
    } else {
      if (timer.remainingSec <= 0) timer.remainingSec = timer.durationSec;
      timer.running = true;
      timer.endsAt = Date.now() + timer.remainingSec * 1000;
      startTimerInterval();
      els.timerState.textContent = state.goal
        ? "Locked in on: " + state.goal
        : "Locked in. Set a goal above so the session has a target.";
      updatePresence("locked in");
    }
    renderTimer();
    renderRoom();
    pushTimerToRoom();
  });

  els.resetTimerBtn.addEventListener("click", () => {
    stopTimer();
    timer.remainingSec = timer.durationSec;
    els.timerState.textContent = "Timer reset. Ready when you are.";
    renderTimer();
    renderRoom();
    pushTimerToRoom();
    updatePresence("in the room");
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
        " · " + (Math.max(0, Number(checkin.minutes) || 0)) + " focused min" +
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
    let entries;
    if (live.enabled) {
      entries = live.code && live.members.length
        ? sortMembersByMinutes(live.members)
        : [{ name: displayName(), isYou: true, minutes: userFocusMinutes() }];
    } else {
      entries = sortMembersByMinutes([
        { name: displayName(), isYou: true, minutes: userFocusMinutes() },
        ...(state.room ? DEMO_MEMBERS : [])
      ]);
    }
    els.leaderboardList.innerHTML = "";
    entries.forEach((entry) => {
      const li = document.createElement("li");
      if (entry.isYou) li.className = "is-you";
      li.innerHTML =
        "<span>" + escapeHtml(normalizeDisplayName(entry.name)) + "</span>" +
        (entry.demo ? '<span class="demo-tag">demo</span>' : "") +
        (entry.isYou ? '<span class="demo-tag you-tag">you</span>' : "") +
        '<span class="board-minutes">' + (Math.max(0, Number(entry.minutes) || 0)) + " min</span>";
      els.leaderboardList.appendChild(li);
    });
  }

  els.checkinBtn.addEventListener("click", async () => {
    const currentRemaining = timer.running && timer.endsAt
      ? Math.max(0, (timer.endsAt - Date.now()) / 1000)
      : timer.remainingSec;
    const elapsedMin = Math.round((timer.durationSec - currentRemaining) / 60);
    const note = els.checkinNote.value.trim();
    if (!note && elapsedMin === 0) {
      els.checkinStatus.textContent = "Run a focus session first, or write what you covered, then check in.";
      els.checkinNote.focus();
      return;
    }
    const minutes = Math.max(0, elapsedMin);
    const record = {
      dateKey: todayKey(),
      note: note || "Focus session",
      goal: state.goal || "",
      minutes,
      at: new Date().toISOString()
    };
    state.checkins.push(record);
    els.checkinNote.value = "";
    saveState();
    stopTimer();
    timer.remainingSec = timer.durationSec;
    els.timerState.textContent = "Checked in. Set the next goal whenever you're ready.";
    els.checkinStatus.textContent = "Checked in. Streak updated. Consistency is the whole game.";
    renderTimer();
    renderRoom();
    renderCheckins();
    renderLeaderboard();
    pushTimerToRoom();

    if (live.enabled && live.code && live.checkinsRef) {
      live.myMinutes += minutes;
      try {
        await live.checkinsRef.push({
          name: displayName(),
          note: record.note,
          goal: record.goal,
          minutes,
          at: Date.now(),
          clientId: state.clientId
        });
        await updatePresence("checked in");
      } catch (err) {
        els.checkinStatus.textContent = "Checked in on this device. It could not sync to the room, check your connection.";
      }
    } else {
      updatePresence("checked in");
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

  if (live.enabled && state.room && state.room.code) {
    joinLiveRoom(normalizeRoomCode(state.room.code), { silent: true });
  }
}

/* Node export for math verification (ignored in the browser) */
if (typeof module !== "undefined" && module.exports) {
  module.exports = { calculatePlan, computeStreak, isFirebaseConfigReady, normalizeDisplayName, normalizeRoomCode, timerRemainingFromRemote, sortMembersByMinutes, GRADE_POINTS, SAMPLE_COURSES };
}
