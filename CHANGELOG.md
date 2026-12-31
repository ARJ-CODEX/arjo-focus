# Changelog

## 1.0.0

- First release of ARJO Focus for Linux (Electron).
- Pomodoro and custom timers with profiles, quick lengths, break cycle, auto-start options, pause/skip/reset with honest session recording.
- Tasks linked to sessions with pomodoro estimates and progress.
- Blocklist for sites and apps with hosts-file snippet preview, copy and save. The app never writes /etc/hosts.
- Statistics: today/week/all-time focus, completion rate, streaks, daily chart with goal line, session history.
- Generated WebAudio sounds: chime, bell, soft tone, tick, rain and brown-noise ambience.
- CSV export, JSON backup export/import with validation and dropped-entry reporting.
- Local storage with backup copy and corrupt-data recovery; caps enforced throughout.
- A session-finish save failure is now the final message shown (with an export-now warning) instead of being overwritten by the phase-complete/skipped success toast; the same fix covers the notification-permission-denied path.
- Self bug-hunt hardening before first release: a paused phase can no longer be silently discarded by length/profile/import changes, session task/profile attribution is captured at start, timer uses a monotonic deadline with a background interval fallback, save failures roll back instead of showing unsaved data, exports refuse symlink/hard-linked targets and verify by SHA-256 hash, single-instance lock, SIGTERM/SIGINT quit promptly, desktop notifications can be granted, byte-accurate import/export caps, newest sessions kept on over-limit import, hosts snippet covers bare and www. forms, .deb permission normalization (afterPack + umask 022) and a committed package-lock.json.
