# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) and other AI coding agents when working with code in this repository. `AGENTS.md` is a symlink to this file — one copy, so the two can't drift.

## What this repo is

A scheduled agent: search the web for newly announced events across ten watched categories
(biotech/longevity, literary/BookTok, occult/esoteric, retro gaming, Wes Anderson, pen/stationery,
fall/autumn, paranormal, Rochester venues, and theatre), dedup against `seen-events.json`, email an HTML digest of what's new, and
update the store. This is the repo `job-radar` and `release-radar` are modeled on (same shape:
scheduled run, JSON store, emailed digest) — read this one first if working across the fleet.
README.md is the overview; this file plus `.opencode/commands/event-watch.md` hold the detail. `radar-kit` (`../radar-kit`) holds the plugin code this repo's own
`.opencode/plugins/event-tools.js` builds on.

## Commands

No build/lint/test tooling — the only "command" is the agent itself.

- **Run manually (opencode path, primary):** `./launchd/run-event-watch-opencode.sh` — always
  through this wrapper, never a bare `opencode run "/event-watch"`, which does not resolve custom
  slash commands (upstream opencode bug; see the comment block at the top of the script).
- **Run manually (Claude Code path, fallback):** `claude -p "/event-watch" --model haiku`

## Architecture — three parallel runners, opencode is primary

- **`markKey.mjs` is the mark key, and the only place it's written down** (since 2026-09-28). The tools, the interest-server, feed-radar's mark-rate report and pi-ops' quality-lab all import `KEY_FIELDS` from it; changing it orphans every existing mark. The interest-server is a radar-kit `createMarkServer` declaration, and `launchd/run-event-watch-opencode.sh` sources radar-kit's `scripts/agent-run.sh` for its shared plumbing (pull, command parsing, timeout, completion guards, heartbeat): see radar-kit's CLAUDE.md.
Unusually for the fleet, this repo has **three** copies of essentially the same prompt, not two:

- **`.opencode/commands/event-watch.md`** (primary, day-to-day) — the richer version. It calls
  `radar-kit`-backed tools (`read_calibration`, `filter_future_events`, `check_dedup`,
  `render_digest`, `send_digest_email`, `append_seen_events`) instead of doing search-result
  filtering, dedup, and digest assembly by hand, and includes search-budget caps and a
  Rochester/upstate-NY-first search order that the other two copies don't have.
- **`.claude/commands/event-watch.md`** (fallback) — the same behavioral intent, done by hand
  where the opencode copy uses a tool: no `read_calibration` tool, so the interested/ignored join
  is described as a manual step; no `filter_future_events`/`check_dedup` tools, so the date-check
  and dedup logic is spelled out inline instead of delegated.
- **`.agents/skills/source-command-event-watch/SKILL.md`** — a Codex-runnable copy migrated from
  the Claude Code version, used when Codex is the active runner. If you change the search/filter/
  dedup/email logic, all three need to move together, or a fallback run behaves differently from
  the primary one.
- **`launchd/run-event-watch-opencode.sh`** exists only because `opencode run` doesn't resolve
  custom slash commands (upstream bug, confirmed as of opencode 1.17.20) — it parses the model and
  prompt body out of `.opencode/commands/event-watch.md`'s frontmatter itself and passes them
  directly via `-m`/argv. `OPENCODE_ENABLE_EXA` is exported inside this script (not just the
  launchd/systemd unit's environment), specifically so a manual terminal run gets web search too,
  not just the scheduled one.
- **The wrapper enforces a stronger success check than opencode's own exit code.** `opencode run`
  exits 0 even when the model abandons a run partway through with no error, so the wrapper adds
  three guards, any of which forces a non-zero exit and fires `OnFailure=agent-alert@`:
  1. **Render-but-no-send** (confirmed 2026-08-30: `send_digest_email` failed twice on an expired
     Gmail token, the agent gave up, digest built but never sent). `render_digest` writes
     `new-events.json` as staging; `append_seen_events` deletes it only after a successful send.
     `new-events.json` still present after a clean exit means the pipeline stopped between render
     and finalize.
  2. **Stall-before-render** (confirmed 2026-09-01: the LLM stream just stopped at an internal
     step, opencode exited 0, nothing staged — indistinguishable from a legitimate "nothing new"
     run). The `record_outcome` tool writes `logs/run-outcome.json` as the final action of every
     run that reaches a real conclusion (digest sent *or* nothing new), and never on an aborted
     one; the wrapper deletes it before the run and fails the run if it's absent after a clean
     exit. This is why the prompt's FINAL STEP is load-bearing, not bookkeeping — and why
     `record_outcome` is opencode-only: it backs a check that only the opencode wrapper runs, so
     the `.claude` copy writes the same file by hand instead and the Codex copy needn't bother.
  3. **Hang**: the opencode invocation is wrapped in `timeout 45m` (skipped if `timeout(1)` is
     absent), since `Type=oneshot` has no default start timeout and a wedged run would otherwise
     hold the unit open forever with no alert.
- **The wrapper pre-fetches four bookstore sources the agent can't read via a plain web fetch.**
  `scripts/fetch-venues.mjs` (Node, no deps) pulls B&N Pittsford + Eastview (their calendar is
  embedded in a Next.js RSC payload that WebFetch's markdown conversion discards) and The Siren
  and the Sea + The Unreliable Narrator (JS SPAs backed by Bookmanager's `session/get` →
  `event/v2/list` API), and writes `venue-events.json` (gitignored, regenerated every run). All
  three prompt copies read that file for the literary/BookTok venues instead of name-searching;
  the `.claude`/Codex copies run the script themselves since they don't go through the wrapper.
  Non-fatal — every copy falls back to a per-venue name search if the file is missing or a venue
  shows `ok: false`. B&N 403s `curl` (Akamai TLS/HTTP2 fingerprinting) but not Node's `fetch`, so
  this can't be reduced to a shell one-liner.
- **Category slugs are a closed, verbatim set** — see any command file for the current ten and
  their exact `category` field values. Never invent or guess a slug; an unrecognized one breaks
  `render_digest`.
- **The C4 highlight push** (NEW-IDEAS.md) — `event-tools.js` passes `push: { pickHighlight }` to
  `send_digest_email`. After a confirmed send, radar-kit calls `pickEventHighlight` with exactly
  the events that went out; if *precisely one* starts within 3 days it POSTs one ntfy notification
  (topic `~/.config/pi-ops/ntfy-push-topic`) with a `continuum://item` deep link. Entirely
  automatic and post-send — not a pipeline step the prompt manages, and only on the opencode path
  (the `.claude`/Codex fallbacks send by hand and skip it). Best-effort: no topic file, no
  qualifying event, or a failed POST all leave the run untouched.
- **`interest-server.js`** (in `server/`) serves `interested.json`/`ignored.json`, written only by
  the web page and only ever read by the agent (via `read_calibration` on the opencode path). Never
  have the agent write them. It also serves `reviewed.json` (`POST /api/reviewed`, radar-kit's
  `createReviewedRoute`): the Continuum app's "already triaged this in the Inbox" set, keyed the same
  `(title, date)` way. The agent **never** reads it — not a calibration signal, just a client-side
  "stop showing me this" flag kept on the Pi so it survives a phone reinstall.

- **The agent has no shell, can't write files and can't read outside this repo** (`permission` in
  `opencode.json`, since 2027-01-02; fleet-docs/RADAR-PERMISSIONS-PLAN.md). The wrapper refuses to start
  otherwise, puts today's date in the prompt, and commits `seen-events.json`. A new need goes in a plugin
  tool, not back into the shell.
- **Canon gaps** (2026-10-30). The wrapper also runs shelf's `bin/canon-gaps.js` into
  `canon-gaps.json` (gitignored, removed first, non-fatal). The theatre and Wes Anderson
  categories put productions/screenings of the plays and films you haven't read or seen first
  and say so in the description. It only reorders what the searches find; it never adds searches.

- **Websearch results are trimmed before the model sees them (2026-11-24).** `.opencode/plugins/event-tools.js` has a `tool.execute.after` hook that runs `websearch` output through `src/searchTrim.mjs` (a copy of `release-radar/src/searchTrim.js`; keep the two in step): top 8 results, title/URL/date header plus the first ~1500 chars of highlights each. A run does ~40 searches and every later turn re-sends them all. If events start losing dates, raise `maxHighlightChars` in the hook first.

## Things that are easy to get wrong

- The `launchd/` directory does not mean launchd — nothing is scheduled on the Mac. The wrapper
  inside it is live and called by the Pi's systemd. See `pi-ops/FLEET.md`'s "Traps".
- The digest must be sent with **one** `send_digest_email`/Gmail call, never a "corrected" resend.
- If nothing new is found across every category, send no email and commit nothing — don't force a
  digest just because the run executed.
- CRITICAL DATE CHECK is not optional busywork: search results and cached pages routinely surface a
  recurring event's *past* occurrence looking current. Discard, don't guess, when a date is
  ambiguous.

## Scheduling lives on the Pi — never on the Mac

The Pi (`continuum`) is the canonical and only home for scheduled agent runs.
When working in this repo, never:

- register a macOS **LaunchAgent** or drop a `.plist` into `~/Library/LaunchAgents`
- `launchctl load` / `launchctl bootstrap` any `.plist`
- add a `cron`, `at`, or other login/startup item on the Mac
- wire a `run-*-opencode.sh` wrapper (or any agent run) into a local scheduler

The `launchd/` directories and `.plist` files in the agent repos are dead
history, kept for reference only — the Pi's systemd timers are what actually
run. If something needs scheduling, add a systemd unit + timer under `pi-ops`
and deploy it to the Pi. See `pi-ops/FLEET.md`.
