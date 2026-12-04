// CATALOGUE C: THE BUNDESLIGA RESULTS RECORDER (one option: HT/FT 1X, the team leads at half-time and the match is drawn).
// Local first: it saves everything on THIS computer. Nothing goes to the backend unless YOU send it (bash run.sh upload).
//   node results-run.js                 ONE read of the Bundesliga Results window: it saves the new rounds on THIS computer and EXITS at once.
//                                       At the end it waits 10 SECONDS for you to press U to send everything to the backend; if you do
//                                       not press U it just exits and nothing is sent. No timer. Run it again when you want the next read
//                                       (within 12 minutes: the Results window keeps only the last 10 rounds = 15 minutes).
//                                       The one exception: if a SIGNAL appears it is printed (with a beep) and its alert (email + Telegram) is sent.
//   node results-run.js --send          like the above, and the saved results are sent to the backend at the end
//   node results-run.js --no-ask        like the above, but exits at once, with no 10-second U window
//   node results-run.js --loop          NOT the default: reads again and again every 10 minutes until you press Q (U = send, P = paper scoreboard)
//   node results-run.js --upload        send what is saved here to the backend (no browser).   add --force to overwrite the backend
//   node results-run.js --percentiles [TEAM]   see the saved percentiles: how they spread over the bands (and which band scheme covers most), a CSV, or one team
//   node results-run.js --paper         the paper tracking: every signal so far, did it hit before its season ended (no money involved)
//   node results-run.js --pull          make this computer the backend's copy (a new laptop). Asks first if rounds here were never sent.
//   node results-run.js --pull-odds     download the odds percentiles that the odds collector (Catalogue D) uploaded (needed to judge signals)
//   node results-run.js --wipe          the morning wipe: the backend AND this computer's results (asks first)
//   node results-run.js --show          open the browser window (default: none)
//   node results-run.js --loop --every 8   minutes between reads in loop mode (never above 12)
// Never bets, types or logs in.
process.env.AUTOMATION_MODE = 'betking-live';
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { createBetKingLiveConfig } = require('./automation/betkingLiveConfig');
const { resolveLeagues } = require('./automation/observer/leagues');
const { createResultsWindow } = require('./automation/observer/resultsWindow');
const { createHttp } = require('./automation/observer/oddsTransfer');
const { runCycle, uploadAll, pullAll, pullPercentiles, clearLocal, unsentCounts } = require('./automation/observer/runCycle');
const { loadRules, sendToBackend } = require('./automation/observer/signalCheck');
const percentileView = require('./automation/observer/percentileView');
const paper = require('./automation/observer/paperTrack');
const { argValue, createLog, loadBackend, launchBrowser, listUrlFor } = require('./automation/observer/runtime');

const ask = (question) => new Promise((resolve) => { const terminal = readline.createInterface({ input: process.stdin, output: process.stdout }); terminal.question(question, (answer) => { terminal.close(); resolve(answer.trim()); }); });

// waits for one key: resolves with it, or null after `seconds` (or at once when there is no keyboard)
function waitForKey(seconds) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) return resolve(null);
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const finish = (key) => { clearTimeout(timer); process.stdin.removeListener('keypress', onKey); process.stdin.setRawMode(false); process.stdin.pause(); resolve(key); };
    const onKey = (text, key) => { if (key && key.ctrl && key.name === 'c') { finish(null); process.exit(130); } finish(String(text || '').toLowerCase()); };
    const timer = setTimeout(() => finish(null), seconds * 1000);
    process.stdin.on('keypress', onKey);
  });
}

async function main() {
  const argv = process.argv;
  const dir = path.join(__dirname, 'automation', 'artifacts', 'observer');
  fs.mkdirSync(dir, { recursive: true });
  const log = createLog(dir, 'results-run');
  const leagues = resolveLeagues(argValue(argv, '--league') || process.env.OBSERVER_LEAGUES);
  if (!leagues.length) { console.error('No such league. This project records only: bundesliga'); process.exit(1); }
  const backend = loadBackend(__dirname, argv);
  const request = backend ? createHttp({ url: backend.url, key: backend.key }) : null;
  const needBackend = () => { if (!request) { console.error('No backend is set up here. Run:  bash run.sh setup'); process.exit(1); } };

  if (argv.includes('--pull-odds')) { needBackend(); await pullPercentiles({ request, dir, log }); return; }
  const rulesForReport = () => loadRules(path.join(__dirname, 'automation', 'observer', 'rules-of-engagement', 'rules.json'));
  if (argv.includes('--percentiles')) { const next = argv[argv.indexOf('--percentiles') + 1]; percentileView.report({ dir, rules: rulesForReport(), team: next && !next.startsWith('--') ? next : null }).forEach((line) => console.log(line)); return; }
  if (argv.includes('--paper')) { paper.report({ dir }).forEach((line) => console.log(line)); return; }
  if (argv.includes('--upload')) { needBackend(); const result = await uploadAll({ leagues, request, dir, log, force: argv.includes('--force') }); console.log(result.conflicts.length ? 'Some leagues were NOT sent (see above).' : 'Done: the backend has everything saved here.'); return; }
  if (argv.includes('--pull')) {
    needBackend();
    const unsent = Object.values(unsentCounts(dir, leagues)).reduce((a, b) => a + b, 0);
    if (unsent && (await ask(`${unsent} round(s) saved here were never sent to the backend. Pulling REPLACES them. Type YES to continue: `)) !== 'YES') { console.log('Nothing changed.'); return; }
    await pullAll({ leagues, request, dir, log });
    return;
  }
  if (argv.includes('--wipe')) {
    if ((await ask('This deletes EVERY stored result and tally in the backend AND the results saved on this computer. Type YES to continue: ')) !== 'YES') { console.log('Nothing was deleted.'); return; }
    if (request) { const done = await request('DELETE', '/bundesliga/results?confirm=yes'); console.log(done.status === 200 ? `Backend wiped: ${done.body.weeksDeleted} rounds and ${done.body.talliesDeleted} tallies deleted.` : `The backend wipe failed (${done.status || 'no answer'} ${done.body?.message || ''}).`); } else console.log('No backend is set up: only this computer was wiped.');
    console.log(`This computer: ${clearLocal(dir)} file(s) removed.`);
    return;
  }

  const config = createBetKingLiveConfig(process.env);
  const headless = !(argv.includes('--show') || process.env.OBSERVER_HEADLESS === 'no');
  const rules = loadRules(path.join(__dirname, 'automation', 'observer', 'rules-of-engagement', 'rules.json'));
  const once = !argv.includes('--loop');   // one read, then stop, unless --loop
  const sendAtEnd = argv.includes('--send');
  const askToSend = !argv.includes('--no-ask');   // the 10-second U window at the end is on by default
  const everyMin = Math.min(12, Math.max(1, Number(argValue(argv, '--every')) || leagues[0].everyMin));
  const evidenceDir = path.join(dir, 'evidence');
  fs.mkdirSync(evidenceDir, { recursive: true });
  const saveEvidence = async (name, text) => { try { fs.writeFileSync(path.join(evidenceDir, `${name}.txt`), `${text}\n`); } catch (error) { /* evidence only */ } };
  const { context } = await launchBrowser({ config, account: (argValue(argv, '--account') || 'observer').replace(/[^a-z0-9_-]/gi, ''), headless });
  let stop = false;
  let wake = () => {};
  // a signal must TELL you: it is printed with a beep by the run, and here the alert (one email + one Telegram message per signal) goes to the backend at once
  const alertSignals = async (report) => {
    if (!backend) { console.log('  (no backend is set up here, so no email/Telegram alert was sent: bash run.sh setup)'); return; }
    const signals = report.signals.map((signal) => ({ ...signal, season: report.leagues[signal.league]?.season }));
    const delivered = await sendToBackend({ url: backend.url, key: backend.key, project: 'Catalogue C (Bundesliga results)', signals, log });
    console.log(delivered.length ? `  ALERT sent (email + Telegram) for ${delivered.length} signal(s).` : '  The alert could NOT be delivered (the signal above is still valid). Check the backend: bash run.sh setup');
  };
  const sendNow = async () => {
    if (!request) { console.log('No backend is set up here. Run:  bash run.sh setup'); return; }
    console.log('\nSending everything to the backend...');
    try { await uploadAll({ leagues, request, dir, log }); } catch (error) { console.log(`  could not send: ${error.message}`); }
  };
  try {
    const page = context.pages()[0] || await context.newPage();
    const listUrl = listUrlFor(config);
    await page.goto(listUrl, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch((error) => log(`  page load problem: ${error.message}`));
    await page.waitForTimeout(2500);
    const reader = createResultsWindow({ page, log, listUrl, evidence: saveEvidence, screenshot: async (name) => { await page.screenshot({ path: path.join(evidenceDir, `${name}.png`) }); } });
    const readLeague = async (league) => {
      try { return (await reader.readCards(league)).cards; } catch (first) {
        log(`  [${league.key}] ${String(first.message).split('\n')[0]}; reloading the page and trying once more.`);
        await reader.reloadList();
        return (await reader.readCards(league)).cards;
      }
    };
    log(`Catalogue C (Bundesliga results), build 2026-12-04-d (${headless ? 'no window' : 'window shown'}): ${once ? 'one read, then it stops' : `a read every ${everyMin} minutes; U = send, P = paper scoreboard, Q = stop`}.`);
    if (!once && process.stdin.isTTY) {
      readline.emitKeypressEvents(process.stdin);
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.on('keypress', (text, key) => {
        const letter = String(text || '').toLowerCase();
        if ((key && key.ctrl && key.name === 'c') || letter === 'q') { stop = true; wake(); console.log('\nStopping after this moment...'); }
        else if (letter === 'u') { sendNow(); }
        else if (letter === 'p') { console.log(''); paper.report({ dir, recent: 5 }).forEach((line) => console.log(line)); }
      });
    }
    while (!stop) {
      const startedAt = Date.now();
      let report = null;
      try { report = await runCycle({ leagues, readLeague, dir, rules, log }); } catch (error) { log(`  this read failed: ${error.message}; the next one will try again.`); }
      if (report && report.signals.length) await alertSignals(report);
      if (report && report.failed.length) log(`Pictures and page text of what went wrong: ${evidenceDir}   (run  bash run.sh show  to watch it work, and send me those files)`);
      if (once) break;
      const waitMs = Math.max(30000, everyMin * 60000 - (Date.now() - startedAt));
      log(`Next read at ${new Date(Date.now() + waitMs).toLocaleTimeString()}.   (U = send to the backend, P = paper scoreboard, Q = stop)`);
      await new Promise((resolve) => { const timer = setTimeout(resolve, waitMs); wake = () => { clearTimeout(timer); resolve(); }; });
    }
  } finally { await context.close().catch(() => {}); }

  if (once) {
    console.log(`\nDone: saved on this computer. Run it again before ${new Date(Date.now() + 12 * 60000).toLocaleTimeString()} (the Results window keeps only the last 10 rounds = 15 minutes).`);
    if (sendAtEnd) { if (!request) console.log('No backend is set up here, so nothing can be sent: bash run.sh setup'); else { console.log(''); await sendNow(); } }
    else if (askToSend && request && process.stdin.isTTY) {
      console.log('Press U now to send everything to the backend (any other key, or 10 seconds, to finish without sending).');
      if ((await waitForKey(10)) === 'u') { console.log(''); paper.report({ dir, recent: 5 }).forEach((line) => console.log(line)); await sendNow(); }
    }
  } else if (request) { await sendNow(); }
}

main().then(() => process.exit(0)).catch((error) => { console.error(`The run stopped: ${error.message}`); process.exit(1); });
