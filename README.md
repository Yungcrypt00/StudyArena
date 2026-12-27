# StudyArena

**Plan it. Lock in. Earn it.**

StudyArena is a hackathon MVP that merges two ideas into one student-success loop:

1. **CGPA Planner**: plan your CGPA backwards. Enter your current CGPA, units completed,
   and target CGPA; add this semester's courses and expected grades. StudyArena calculates
   the average grade points you need, projects your CGPA, tells you honestly whether the
   target is realistic, tight, or impossible this semester, and ranks courses by CGPA impact.
2. **Study Accountability Rooms**: create or join a live room by code, set tonight's
   goal (auto-suggested from your highest-impact course), run a shared focus timer,
   check in, and build a streak on the room leaderboard. Friends join from their own
   devices and see members, goal, timer, and check-ins update in real time.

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
  - Create a room (generates a 6-character shareable code) or join with a code.
    Joining validates that the room really exists, a wrong code shows an error.
  - Display name saved in your browser, live presence for every member
    (in the room, locked in, or checked in), removed automatically on disconnect
  - Shared tonight's goal with a one-tap suggestion from your planner's
    top-priority course, synced to everyone as you type
  - Shared focus timer with 25 / 50 / 90-minute presets and custom minutes.
    Start, pause, reset, and presets sync to all members.
  - Room check-ins feed from everyone, a leaderboard from real checked-in
    minutes, plus your personal streak and totals
  - Leave room button removes your presence
- **Local demo fallback**: if Firebase is not configured yet, or the Firebase
  scripts fail to load, the site keeps working exactly as a local demo with
  clearly labelled demo members. The planner is unaffected either way.
- **Persistence**: planner, display name, goal, and personal check-ins are saved
  in `localStorage`
- **Accessible & responsive**: labelled controls, visible focus states, mobile-first layout,
  premium dark design in the CIPHER HQ style

## Honest scope note

The CGPA planner runs entirely in your browser. Study rooms are live and
multi-user once Firebase is configured (steps below). Before that setup, rooms
run in local demo mode: members marked "demo" are simulated and nothing syncs
between devices. No statistics or testimonials are claimed anywhere in the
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
6. Open the **Rules** tab, replace everything with the hackathon demo rules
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
   room data. That is fine for a hackathon demo with no sensitive data, but
   tighten them after the hackathon, for example with Firebase Authentication
   and per-user rules, before promoting StudyArena publicly.
7. Commit and push `firebase-config.js` (and any other changed files) to
   GitHub, wait a minute for GitHub Pages to redeploy, then hard refresh the
   site (close the tab and reopen it, or add `?v=2` to the URL).
8. Test it: create a room on your phone, then open the site on another device
   or browser, enter a different display name, and join with the code. You
   should see both members, and the goal, timer, and check-ins should sync.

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

## Project structure

```
studyarena-site/
├── index.html          # Page structure: hero, planner, room, how-it-works, features
├── styles.css          # Premium dark theme, responsive layout, focus states
├── firebase-config.js  # Your Firebase Web config (placeholder until setup)
├── app.js              # CGPA math, planner UI, live/demo rooms, timer, check-ins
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

- [x] Realtime rooms with Firebase (live presence, shared goal/timer, shared leaderboard)
- [ ] Tighten database rules with Firebase Authentication after the hackathon
- [ ] Accounts and cross-device sync
- [ ] Exam-season challenges and badges
- [ ] Course templates by department/level (starting with Physiology)
- [ ] Premium rooms for classes, hostels, and student communities
- [ ] Reminder nudges before streaks break

## License

Hackathon project by Cipher. Add a license of your choice before public reuse.
