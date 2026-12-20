#!/bin/sh
# The closing check's hourly run on the dev Mac (#1858), while an Epic is open:
#
#   scripts/epic-close-hourly.sh <epic>
#
# It runs `node scripts/epic-close.mjs <epic> --hourly`: the postmortem's list is ticked from the
# proofs, the Epic is closed once every step is done (and by nothing else), the Epic page's data
# is written to the ledger (`epic-close.json`), and what nothing is working on, or what Stephan is
# asked for the first time, is appended to the ledger's `epic-close-wake.md`, which wakes the
# coordinator's watcher. Each run's report goes to $EPIC_CLOSE_LOG, else to standard output.
# docs/epics.md has the line that schedules it; nothing here installs a schedule.
set -u
epic="${1:?usage: scripts/epic-close-hourly.sh <epic>}"
here=$(cd "$(dirname "$0")/.." && pwd) || exit 1
# A schedule starts with a bare PATH: Homebrew's node and gh are added.
PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export PATH
cd "$here" || exit 1
{
  echo "=== $(date -u +%Y-%m-%dT%H:%MZ)"
  node scripts/epic-close.mjs "$epic" --hourly
  echo "=== exit $?"
} >> "${EPIC_CLOSE_LOG:-/dev/stdout}" 2>&1
