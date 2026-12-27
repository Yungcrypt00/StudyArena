# StudyArena

**Plan it. Lock in. Earn it.**

StudyArena is a hackathon MVP that merges two ideas into one student-success loop:

1. **CGPA Planner** — plan your CGPA backwards. Enter your current CGPA, units completed,
   and target CGPA; add this semester's courses and expected grades. StudyArena calculates
   the average grade points you need, projects your CGPA, tells you honestly whether the
   target is realistic, tight, or impossible this semester, and ranks courses by CGPA impact.
2. **Study Accountability Rooms** — create or join a room by code, set tonight's goal
   (auto-suggested from your highest-impact course), run a focus timer, check in,
   and build a streak on the room leaderboard.

> Don't just calculate your CGPA. Plan it — then lock in with your people.

Built by **Cipher** — Web3 creator, community builder, and Physiology student.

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
- **Study room (local demo)**
  - Create a room (generates a shareable code) or join with a code
  - Tonight's goal with a one-tap suggestion from your planner's top-priority course
  - Focus timer with 25 / 50 / 90-minute presets and custom minutes
  - Check-ins with notes, a day streak, total focused minutes, and a leaderboard
- **Persistence** — planner, room, goal, and check-ins are saved in `localStorage`
- **Accessible & responsive** — labelled controls, visible focus states, mobile-first layout,
  premium dark design in the CIPHER HQ style

## Honest scope note

This hackathon version runs **entirely in your browser**. Study rooms are a local demo:
members marked “demo” are simulated, and there is no realtime multi-user sync yet.
The next milestone is a realtime backend (Firebase or Supabase) for live rooms,
presence, and shared leaderboards. No statistics or testimonials are claimed anywhere
in the product — the sample courses are editable examples.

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

3. On GitHub, open **Settings → Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**,
   select `main` and `/ (root)`, then save.
5. Your site will be live at `https://<your-username>.github.io/studyarena/`
   within a minute or two.

## Project structure

```
studyarena-site/
├── index.html    # Page structure: hero, planner, room, how-it-works, features
├── styles.css    # Premium dark theme, responsive layout, focus states
├── app.js        # CGPA math, planner UI, room/timer/check-ins, localStorage
├── README.md     # This file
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

- [ ] Realtime rooms with Firebase/Supabase (live presence, shared leaderboard)
- [ ] Accounts and cross-device sync
- [ ] Exam-season challenges and badges
- [ ] Course templates by department/level (starting with Physiology)
- [ ] Premium rooms for classes, hostels, and student communities
- [ ] Reminder nudges before streaks break

## License

Hackathon project by Cipher. Add a license of your choice before public reuse.
