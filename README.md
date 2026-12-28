# StudyArena

**Plan it. Lock in. Earn it.**

StudyArena is a hackathon MVP that merges two ideas into one student-success loop:

1. **CGPA Planner**: plan your CGPA backwards. Enter your current CGPA, units completed,
   and target CGPA; add this semester's courses and expected grades. StudyArena calculates
   the average grade points you need, projects your CGPA, tells you honestly whether the
   target is realistic, tight, or impossible this semester, and ranks courses by CGPA impact.
2. **Study Accountability Rooms**: create a live room, copy the invite link, and
   friends join in one tap from WhatsApp or any chat. Set tonight's goal
   (auto-suggested from your highest-impact course), run one shared focus timer,
   check in, and build a streak on the room leaderboard. Members, presence, goal,
   timer, and check-ins update in real time.

> Don't just calculate your CGPA. Plan it, then lock in with your people.

Built by **Cipher**, a Web3 creator, community builder, and Physiology student.

## Features

- **Backwards CGPA planning** on a 5.0 scale (A = 5, B = 4, C = 3, D = 2, E = 1, F = 0)
  - Current CGPA, units completed, and target CGPA inputs
  - Editable course list (name, units, expected grade) with add/remove
  - Live projected CGPA and expected semester GPA
  - Required average grade points with realistic / tight / impossible status
  - Per-course impact: the CGPA cost of dropping one grade, plus the grade each course
    needs if the others go as expected
  - Study priority ranking so revision time goes where it matters
  - What-if simulation: change any expected grade and everything updates instantly
- **Live study rooms (Firebase Realtime Database)**
  - Create a room (generates a 6-character code) and tap **Copy invite link**
    to share a link like `https://yungcrypt00.github.io/StudyArena/?room=CODE`.
    Opening the link prefills the code, auto-joins if your display name is
    saved, or asks for your name first. Joining by typing a code still works,
    and joining validates that the room really exists.
  - Display name saved in your browser. Live presence next to every name:
    **focusing** while the shared timer runs, **on break** while present with
    the timer paused or finished, and **offline** with a last-seen time after
    disconnecting or leaving. Members are sorted focusing, then on break,
    then offline.
  - Shared tonight's goal with a one-tap suggestion from your planner's
    top-priority course, synced to everyone as you type
  - One shared focus timer with 25 / 50 / 90-minute presets and custom
    minutes. One person's Start, pause, reset, or preset applies to everyone,
    and late joiners see the correct remaining time.
  - **Honest leaderboard**: minutes are earned only when a shared timer
    actually finishes. To earn a session's minutes you must be present in
    the room for at least half of the session's running time and still be
    present at the finish. Joining near the end, leaving early, checking in
    mid-session, or resetting the timer earns nothing. Each finished session
    is credited exactly once per member, so reloading cannot double-count.
    Check-ins record your note and goal and keep your streak, they do not
    add minutes by themselves.
  - Room check-ins feed from everyone, plus your personal streak and earned
    focus minutes
  - Leave room marks you offline. Your earned minutes stay on the leaderboard.
- **Graceful offline state**: if Firebase is unreachable or not configured,
  room creation and joining pause with a clear unavailable message. The
  planner is unaffected either way.
- **Persistence**: planner, display name, goal, and personal check-ins are saved
  in `localStorage`
- **Accessible & responsive**: labelled controls, visible focus states, mobile-first layout,
  premium dark design in the CIPHER HQ style

## Honest scope note

The CGPA planner runs entirely in your browser. Study rooms are live and
multi-user through Firebase (setup steps below for your own copy). If Firebase
is unreachable, rooms pause with an unavailable message instead of pretending
anyone is there. No statistics or testimonials are claimed anywhere in the
product, the sample courses are editable examples.

## Turn on live rooms: Firebase setup

You only do this once. It is free on the Firebase Spark plan.

1. Go to [console.firebase.google.com](https://console.firebase.google.com)
   and sign in with your Google account.
2. Click **Add project**, name it something like `studyarena`, and finish the
   wizard. Google Analytics is optional, you can turn it off.
3. On the project home page, click the **Web** icon (`</>`) to add a Web app.
   Nickname it `StudyArena`. You do not need Firebase Hosting, GitHub Pages
   already hosts the site. Click **Register app**.
4. Firebase shows a `firebaseConfig` object. Copy these five values into
   `firebase-config.js` in this repo: `apiKey`, `authDomain`, `databaseURL`,
   `projectId`, and `appId`. If `databaseURL` is not shown yet, finish step 5
   first, then find it under **Project settings, General, Your apps**, or copy
   the URL shown at the top of the Realtime Database page.
5. In the left menu, open **Build, Realtime Database**, click
   **Create Database**, pick a location, and start in **locked mode**.
6. Open the **Rules** tab, replace everything with the open hackathon rules
   below, and click **Publish**:

   ```json
   {
     "rules": {
       "rooms": {
         ".read": true,
         ".write": true
       }
     }
   }
   ```

   **Warning:** these rules let anyone who knows a room code read and write
   room data. That is fine for a hackathon with no sensitive data, but
   tighten them after the hackathon, for example with Firebase Authentication
   and per-user rules, before promoting StudyArena publicly.
7. Commit and push `firebase-config.js` (and any other changed files) to
   GitHub, wait a minute for GitHub Pages to redeploy, then hard refresh the
   site (close the tab and reopen it, or add `?v=2` to the URL).
8. Test it: create a room on your phone, tap **Copy invite link**, and open
   the link on another device or browser. You should see both members with
   live presence, and the goal, timer, and check-ins should sync.

Security note: the Firebase web config in `firebase-config.js` is public by
design and safe to commit. It identifies your project, it is not a password
or a secret key. Your Realtime Database rules are the real protection.

## Run locally

No build step, no dependencies. Either:

- Open `index.html` directly in your browser, **or**
- Serve the folder (recommended, so everything behaves exactly like production):

```bash
# Python 3
python3 -m http.server 8000
# then visit http://localhost:8000

# or Node
npx serve .
```

## Deploy on GitHub Pages

1. Create a new GitHub repository (for example `studyarena`).
2. Push this folder's contents to the repository's `main` branch:

   ```bash
   git init
   git add .
   git commit -m "StudyArena hackathon MVP"
   git branch -M main
   git remote add origin https://github.com/<your-username>/studyarena.git
   git push -u origin main
   ```

3. On GitHub, open **Settings, then Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**,
   select `main` and `/ (root)`, then save.
5. Your site will be live at `https://<your-username>.github.io/studyarena/`
   within a minute or two.

## Install as app

StudyArena is an installable PWA, so it can live on your home screen and
open full screen like a native app, from the same link.

- **Android (Chrome):** open the site, then tap **Install app** in the hero
  when it appears, or use the Chrome menu and choose **Install app** or
  **Add to Home screen**.
- **iPhone or iPad (Safari):** tap **Share**, then **Add to Home Screen**.

The planner loads offline from the app shell cache. Live rooms still need a
connection, since presence, the shared timer, and the leaderboard sync in
real time through Firebase.

## Project structure

```
studyarena-site/
├── index.html          # Page structure: hero, planner, room, how-it-works, features
├── styles.css          # Premium dark theme, responsive layout, focus states
├── firebase-config.js  # Your Firebase Web config (placeholder until setup)
├── app.js              # CGPA math, planner UI, live rooms, shared timer, check-ins, PWA install
├── manifest.webmanifest # PWA manifest: name, icons, standalone display
├── sw.js               # Service worker: offline app shell, network-first updates
├── icon.svg            # Icon source artwork
├── README.md           # This file
└── .gitignore
```

The core CGPA calculation (`calculatePlan`) is a pure function in `app.js` and is
exported for Node, so the math can be unit-tested outside the browser:

```bash
node -e "const {calculatePlan}=require('./app.js'); console.log(calculatePlan({currentCgpa:4.21,unitsCompleted:90,targetCgpa:4.5,courses:[{name:'Physiology',units:4,grade:5}]}))"
```

## How the CGPA math works

- Current points = current CGPA × units completed
- Projected CGPA = (current points + Σ course units × expected grade points)
  ÷ (units completed + semester units)
- Required average = (target CGPA × total units − current points) ÷ semester units
  - `≤ 0` → target already safe · `≤ 4.5` → realistic · `≤ 5.0` → tight · `> 5.0` → impossible this semester
- Course impact = course units ÷ total units (the CGPA cost of dropping one grade)

## Roadmap

- [x] Realtime rooms with Firebase (invite links, live presence, shared timer, honest leaderboard)
- [ ] Tighten database rules with Firebase Authentication after the hackathon
- [ ] Accounts and cross-device sync
- [ ] Exam-season challenges and badges
- [ ] Course templates by department/level (starting with Physiology)
- [ ] Premium rooms for classes, hostels, and student communities
- [ ] Reminder nudges before streaks break

## License

Hackathon project by Cipher. Add a license of your choice before public reuse.
