#!/usr/bin/env bash
# The RESULTS RECORDER (it never bets, types or logs in). A run saves only on THIS computer; the backend is used only by upload / pull.
#   bash start-results.sh              one run (no browser window). At its end press U to send everything to the backend, or ignore it
#   bash start-results.sh show         one run with the browser window shown
#   bash start-results.sh upload       send what is saved here to the backend       (add --force to overwrite the backend's copy)
#   bash start-results.sh pull         make this computer the backend's copy (a new laptop)
#   bash start-results.sh pull-odds    download the odds percentiles the odds collector uploaded
#   bash start-results.sh percentiles [TEAM]   see the saved percentiles and how they spread over the bands (width 8 and 12)
#   bash start-results.sh paper       how the signals have done so far (HIT / MISS)
#   bash start-results.sh wipe         the morning wipe: the backend AND this computer's results (asks first)
#   bash start-results.sh export       pack the saved results into one file in your home folder, to send for analysis
#   anything after the mode is passed on, for example:  bash start-results.sh run --league epl,champions
set -u
cd "$(dirname "$0")" || exit 1
MODE="${1:-run}"
shift || true
EXTRA=("$@")
if ! command -v node >/dev/null 2>&1; then echo "Node.js is not installed or not on the PATH."; exit 1; fi
[ -f results-run.js ] || { echo "results-run.js not found here. Run this from the project folder."; exit 1; }
case "$MODE" in
  run)       exec node results-run.js ${EXTRA[@]+"${EXTRA[@]}"} ;;
  show)      exec node results-run.js --show ${EXTRA[@]+"${EXTRA[@]}"} ;;
  upload)    exec node results-run.js --upload ${EXTRA[@]+"${EXTRA[@]}"} ;;
  pull)      exec node results-run.js --pull ${EXTRA[@]+"${EXTRA[@]}"} ;;
  pull-odds) exec node results-run.js --pull-odds ${EXTRA[@]+"${EXTRA[@]}"} ;;
  percentiles) exec node results-run.js --percentiles ${EXTRA[@]+"${EXTRA[@]}"} ;;
  paper)     exec node results-run.js --paper ${EXTRA[@]+"${EXTRA[@]}"} ;;
  wipe)      exec node results-run.js --wipe ${EXTRA[@]+"${EXTRA[@]}"} ;;
  export)
    DIR="automation/artifacts/observer"
    OUT="$HOME/results-export-$(date +%F-%H%M).tar.gz"
    FILES=$(cd "$DIR" 2>/dev/null && ls tally-*.json results-*.ndjson percentiles.json last-run.json paper-log.ndjson 2>/dev/null)
    [ -n "$FILES" ] || { echo "Nothing saved here yet."; exit 1; }
    (cd "$DIR" && tar -czf "$OUT" $FILES) && echo "Packed into $OUT"
    ;;
  *) echo "Unknown mode '$MODE'. Use: run | show | upload | pull | pull-odds | percentiles | paper | wipe | export"; exit 1 ;;
esac
