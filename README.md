# Catalogue C: Bundesliga results recorder

Records the results of the **Bundesliga** ("Kings Bundliga": 18 teams, 34 rounds of 9 matches, about 51 minutes a season) and watches ONE option:

**HT/FT 1X** = the team **leads at half-time** and the match is a **draw** at full time (home team: selection `1/X`, away team: `2/X`).

It never bets, types or logs in. It only reads the Results window.

## What it does
- Each run reads the Results window ONCE, saves it on this computer, gives you 10 seconds to press U, and EXITS (no timer). Run it again within 12 minutes (the window keeps only the last 10 rounds = 15 minutes). There is no timer unless you ask for `loop`.
- For every team it counts the **completed seasons in a row without a 1X** and whether the 1X has shown up in the season being played.
- When a team has missed enough seasons for its **percentile band** (percentiles come from Catalogue D) and the 1X has not shown up yet this season, it prints a **SIGNAL** with the percentile range, seasons needed vs missed, weeks left and the stake target.
- **Paper tracking**: every signal is recorded and later settled HIT / MISS / UNKNOWN (no money). WINNERS are printed and saved.
- It saves everything on THIS computer. At the end of a run it waits **10 seconds**: press **U** to send everything to the backend; if you press nothing it exits and nothing is sent. You can also send later with `bash run.sh upload`, or read-and-send with `bash run.sh send`.
- When there is a **signal**, it is printed with a beep and the alert (one email + one Telegram message) is sent to your backend at once. That alert is separate from sending the results.

## The rule (automation/observer/rules-of-engagement/rules.json)
**Percentile 20 or below: 2 completed seasons without the 1X. Percentile above 20: 3 seasons (the maximum).** Then, while the 1X has not yet shown up in the season being played, a signal is printed with the stake target (N500 for the first group, N1000 for the second; change `baseStake` and `stakeStep` in rules.json). A Bundesliga season is about 51 minutes, so 12 hours hold about 14 seasons.

To go back to bands that grow wider, set `firstBandWidth` 18, `bandGrowth` 1.7 and `maxSeasons` null in that file. After Catalogue D's first season, `bash run.sh percentiles` shows how many team percentiles fall at 20 or below and above 20.

## Commands (run from this folder)
| Command | What it does |
|---|---|
| `bash run.sh setup` | one time: backend address and key |
| `bash run.sh pull-odds` | download the percentiles Catalogue D collected |
| `bash run.sh results` | the main job: ONE read, saved on this computer, then 10 seconds to press **U** to send to the backend, then it exits. A signal is printed and alerted at once |
| `bash run.sh send` | like results, then sends to the backend without asking |
| `bash run.sh quick` | like results, but exits at once (no 10-second window) |
| `bash run.sh loop` | NOT the default: reads every 10 minutes until you press **Q** (U = send, P = paper scoreboard) |
| `bash run.sh show` | like results, with the browser window visible (to watch it work) |
| `bash run.sh paper` | every signal so far and whether it hit |
| `bash run.sh percentiles [TEAM]` | how the percentiles spread over the bands; `BVB` shows one team |
| `bash run.sh upload` / `pull` | send to / copy from the backend (`upload --force` overwrites the backend copy) |
| `bash run.sh wipe` | the morning wipe (asks first): the Bundesliga backend data and this computer's results. Paper ledger and winners log are kept |
| `bash run.sh export` | pack the saved files in your home folder to send for analysis |
| `bash run.sh test` | automatic tests |

Files (automation/artifacts/observer/, never on GitHub): `results-bundesliga.ndjson`, `tally-bundesliga.json`, `percentiles.json`, `signals-log.ndjson` (each entry point once, with its conditions), `paper-signals.json`, `winners-log.ndjson`.

Needs Node.js 18+ and `npm install` once (Playwright, then `npx playwright install chromium`).
