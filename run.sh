#!/usr/bin/env bash
# CATALOGUE C: the Bundesliga RESULTS recorder. Run from this folder:  bash run.sh <command>
#   results      ONE read of the Results window: saves on this computer and EXITS at once (nothing sent, no timer).
#                Run it again for the next read. A signal is printed and alerted at once.
#   send         like results, and sends the saved results to the backend at the end
#   loop         NOT the default: reads every 10 minutes until you press Q (U = send, P = paper scoreboard)
#   show         like results, with the browser window visible
#   ask          like results, and waits 10 seconds at the end for U to send
#   upload       send what is saved here to the backend           (bash run.sh upload --force overwrites the backend's copy)
#   pull         make this computer the backend's copy (a new laptop)
#   pull-odds    download the odds percentiles that Catalogue D collected
#   percentiles  see the percentiles and the bands   (bash run.sh percentiles BVB for one team)
#   paper        the paper scoreboard: every signal so far and whether it hit (no money)
#   wipe         the morning wipe (asks first)
#   export       pack the saved results into one file in your home folder, to send for analysis
#   setup        one time: the backend address and key
#   test         the automatic tests
set -u
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null 2>&1 || { echo "Node.js is not installed or not on the PATH."; exit 1; }
CMD="${1:-results}"; shift || true
case "$CMD" in
  results)     exec node results-run.js "$@" ;;
  once)        exec node results-run.js "$@" ;;
  send)        exec node results-run.js --send "$@" ;;
  ask)         exec node results-run.js --ask "$@" ;;
  loop)        exec node results-run.js --loop "$@" ;;
  show)        exec node results-run.js --show "$@" ;;
  upload)      exec node results-run.js --upload "$@" ;;
  pull)        exec node results-run.js --pull "$@" ;;
  pull-odds)   exec node results-run.js --pull-odds "$@" ;;
  percentiles) exec node results-run.js --percentiles "$@" ;;
  paper)       exec node results-run.js --paper "$@" ;;
  wipe)        exec node results-run.js --wipe "$@" ;;
  setup)       exec node setup-backend.js ;;
  test)        exec node --test automation/observer/*.test.js ;;
  export)
    DIR="automation/artifacts/observer"
    OUT="$HOME/bundesliga-results-export-$(date +%F-%H%M).tar.gz"
    FILES=$(cd "$DIR" 2>/dev/null && ls tally-*.json results-*.ndjson percentiles.json last-run.json signals-log.ndjson paper-signals.json winners-log.ndjson 2>/dev/null)
    [ -n "$FILES" ] || { echo "Nothing saved here yet."; exit 1; }
    (cd "$DIR" && tar -czf "$OUT" $FILES) && echo "Packed into $OUT"
    ;;
  *) echo "Use: bash run.sh results | send | ask | loop | show | upload | pull | pull-odds | percentiles | paper | wipe | export | setup | test"; exit 1 ;;
esac
