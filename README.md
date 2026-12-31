# ARJO Focus

Pomodoro and custom focus timers for Linux, with tasks linked to sessions, a preview-only blocklist, statistics with charts and streaks, generated sounds, and profiles. Free, private, and fully offline: no account, no network use, no tracking.

## Features

- **Timers** — Classic Pomodoro plus Deep Work, Sprint and Study 90 profiles; quick lengths (15/25/50/90) and one-off custom lengths from 1 to 480 minutes; short and long breaks with an automatic cycle; optional auto-start of breaks or the next focus session; pause, resume, skip and reset with honest recording of the time actually spent.
- **Tasks linked to sessions** — add tasks with a pomodoro estimate and notes, attach a task to a session, and see completed pomodoros and focused minutes against the estimate.
- **Blocklist (preview and copy only)** — store distracting sites and apps, see them as an avoid-list during focus sessions, and preview, copy, or save a hosts-file snippet. ARJO Focus **never writes /etc/hosts** and never closes other apps; applying a snippet is always your own manual step.
- **Statistics** — focused time today, last 7 days and all time; completion rate; average session; break time; daily bar chart (7/14/30 days) with a goal line; current and best streaks; full session history with per-session delete.
- **Sounds** — chime, bell, soft tone or silent end-of-phase sounds, optional per-second tick, and generated rain or brown-noise ambience, all produced locally with WebAudio. Volume is stored per profile.
- **Profiles** — up to 20 profiles with their own lengths, rhythm, daily goal and sound choices; duplicate and edit freely.
- **Export and backup** — sessions as CSV, full backup as JSON, import with confirmation and a report of any invalid entries dropped.
- **Data safety** — everything is stored locally with a backup copy. Damaged data is recovered entry by entry and reported, never silently discarded. Limits: 20 profiles, 500 tasks, 500 blocklist entries, newest 5,000 sessions.

## Run from source

```sh
npm install
npm start
npm test
```

## Build Linux packages

```sh
npm run dist:linux   # AppImage and deb, x64
```

## Guide

The complete guide is in [GUIDE.md](GUIDE.md) and inside the app (menu, then Guide).

## Contributing

Verified bug reporters who explicitly opt in may be credited by their chosen display name and GitHub profile as development contributors (see [CONTRIBUTORS.md](CONTRIBUTORS.md)). Ownership remains with A.R.J.

## License

Proprietary. See [LICENSE](LICENSE).

© A.R.J
