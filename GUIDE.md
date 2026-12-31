# ARJO Focus Guide

## The Pomodoro rhythm

Work in one focused block, then take a short break. After several focus blocks (four in the Classic profile) take a longer break. ARJO Focus tracks the cycle for you: the dots under the clock show how many focus sessions of the current cycle are complete.

## Starting a session

Choose a profile and optionally a task, then press **Start focus**. Use the quick lengths (15, 25, 50, 90 minutes) or a custom length for a one-off session without changing your profile. Pause keeps the remaining time; Skip ends the phase early and records the time actually spent; Reset returns to a full phase without recording (it asks first if time is on the clock).

## Tasks

Add tasks with a pomodoro estimate. When a session is linked to a task, completed focus sessions count toward that task, so you can see estimate against reality. Marking a task done keeps its history. Deleting a task keeps recorded time but removes the link.

## Blocklist

The blocklist is a stored list of distracting sites and apps, shown during focus sessions as a reminder. For sites, ARJO Focus prepares a hosts-file snippet you can preview, copy, or save as a file, with an optional `www.` form for each site. **ARJO Focus never writes /etc/hosts and never closes other apps.** If you want system-level blocking, paste the snippet into `/etc/hosts` yourself with administrator rights, and remove those lines when you want access back. App entries are a reminder list only.

## Breaks

Stand up, look away from the screen, drink water, and move. Short breaks are for resting your eyes and posture, not for starting another task. Profiles can start breaks or the next focus session automatically if you prefer a hands-free rhythm.

## Sounds

End-of-phase sounds (chime, bell, soft tone, or silent), an optional per-second tick, and generated rain or brown-noise ambience are produced locally with WebAudio. Volume is stored per profile. Optional desktop notifications announce phase changes.

## Statistics, streaks and goals

Statistics count actual focused time, not planned time. A streak day needs one completed focus session or at least ten focus minutes; today not being done yet does not break yesterday's streak. The daily goal comes from the active profile and is drawn on the chart. Export sessions as CSV for a spreadsheet, or a full JSON backup you can import later. Import always asks first and reports any invalid entries it dropped.

## Keyboard

**Space** or **S** starts and pauses, **K** skips the phase, **R** resets, **1-6** switch sections, and **Esc** closes the menu or a dialog. Shortcuts do not fire while you are typing in a field.

## Your data

Everything is stored locally on this computer. There is no account and no network use. If stored data is ever damaged, ARJO Focus recovers every valid entry it can, keeps a backup copy, and tells you what happened instead of failing silently. Limits: 20 profiles, 500 tasks, 500 blocklist entries, and the newest 5,000 sessions.

## Contributing

Verified bug reporters who explicitly opt in may be credited by their chosen display name and GitHub profile as development contributors. Ownership remains with A.R.J.

© A.R.J
