#!/bin/bash
# Run wrapper for event-watch, called by event-watch.service (systemd on the
# Pi; the launchd/ directory name is historical). Daily, 06:00.
#
# Why a wrapper at all: `opencode run` doesn't resolve custom slash commands
# (upstream bug, confirmed as of opencode 1.17.20), so the model and prompt
# are read out of .opencode/commands/event-watch.md here and passed directly.
#
# The shared plumbing (PATH, git pull, command parsing, cost logging, the
# timeout, the completion guards, the heartbeat pi-ops reads) lives in
# radar-kit's scripts/agent-run.sh since 2026-09-28; this file keeps only
# what's specific to event-watch.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$REPO_DIR/.opencode/node_modules/radar-kit/scripts/agent-run.sh" \
  || { echo "event-watch: radar-kit's scripts/agent-run.sh is missing -- run pi-ops/update-radar-kit.sh" >&2; exit 1; }

rk_init event-watch
# opencode's built-in Exa web search/fetch: exported here, not only in the
# unit, so a manual terminal run searches too.
export OPENCODE_ENABLE_EXA=true
rk_pull

# The four Rochester bookstore calendars are fetched by script, not searched
# for: the agent reads venue-events.json. Removed first so a failed fetch
# can't leave yesterday's file looking current; a failure is non-fatal (the
# prompt falls back to one targeted search per venue).
rm -f "$REPO_DIR/venue-events.json"
if command -v node >/dev/null; then
  node "$REPO_DIR/scripts/fetch-venues.mjs" \
    || echo "event-watch: venue pre-fetch failed (non-fatal) — agent falls back to search." >&2
else
  echo "event-watch: node not on PATH — skipping venue pre-fetch." >&2
fi

# The canon gaps (shelf's bin/canon-gaps.js): the Shakespeare plays and Wes
# Anderson films not yet read or seen, so the theatre and Wes Anderson
# categories can put those first. Read-only on shelf.json; removed first so a
# failure can't leave a stale list, and a failure is non-fatal (the prompt
# treats a missing file as "no steer").
rm -f "$REPO_DIR/canon-gaps.json"
if command -v node >/dev/null && [ -f "$REPO_DIR/../shelf/bin/canon-gaps.js" ]; then
  node "$REPO_DIR/../shelf/bin/canon-gaps.js" --out "$REPO_DIR/canon-gaps.json" \
    || echo "event-watch: canon-gaps failed (non-fatal) — no canon steer this run." >&2
fi

rk_load_command "$REPO_DIR/.opencode/commands/event-watch.md"
rk_add_today

# The silent-stall guard: record_outcome writes this as the run's last step,
# on both the sent and the nothing-new paths.
OUTCOME_FILE="$REPO_DIR/logs/run-outcome.json"
rm -f "$OUTCOME_FILE"

# No shell, no file writing, nothing outside this repo (opencode.json's
# "permission"). Checked before every run: see rk_require_limits.
rk_require_limits
rk_cost_begin
rk_run_opencode 45m "$MODEL" "$PROMPT"
rk_fail_if_exists "$REPO_DIR/new-events.json" \
  "new-events.json was left behind -- render_digest ran but append_seen_events did not, so the digest was not sent (or seen-events.json not advanced)."
rk_fail_unless_exists "$OUTCOME_FILE" \
  "logs/run-outcome.json was not written -- the model never called record_outcome, so the run stopped before the digest pipeline completed."

# seen-events.json is committed here, not by the model, even after a failed run:
# once the email is out, the events in it must not be sent again. Keep the
# wording: eink-app's server/fleet_runs.py reads the count from it.
COUNT=$(node -e '
  const size = (t) => { const d = JSON.parse(t); return (Array.isArray(d) ? d : d.events).length }
  const had = size(require("child_process").execFileSync("git", ["show", "HEAD:seen-events.json"], { maxBuffer: 1 << 28 }))
  console.log(Math.max(0, size(require("fs").readFileSync("seen-events.json", "utf8")) - had))
' 2>/dev/null || echo "some")
rk_commit "Add $COUNT new events from $TODAY run" seen-events.json
rk_cost_record
rk_heartbeat
exit "$EXIT_CODE"
