// CATALOGUEA RESULTS RECORDER. Local first: a run saves everything on THIS computer and does not touch the backend.
//   node results-run.js                 one run: read the four leagues (no window), save here, print any signal.
//                                       At the end: press U within 10 seconds to send everything to the backend, or ignore it.
//   node results-run.js --upload        send what is saved here to the backend (no browser).   add --force to overwrite the backend
//   node results-run.js --percentiles [TEAM]   see the saved percentiles: how they spread over the bands (width 8 and 12), a CSV, or one team
//   node results-run.js --paper         how the signals have done so far (HIT / MISS), also printed when you press U / upload
//   node results-run.js --pull          make this computer the backend's copy (a new laptop). Asks first if rounds here were never sent.
//   node results-run.js --pull-odds     download the odds percentiles that the odds collector uploaded (needed to judge signals)
//   node results-run.js --wipe          the morning wipe: the backend AND this computer's results (asks first)
//   node results-run.js --show          open the browser window (default: none, like the odds collector)
//   node results-run.js --league epl,laliga   only some leagues
// Never bets, types or logs in. Start the next run within about 30 minutes: the Results window keeps only the last 10 rounds.
process.env.AUTOMATION_MODE = 'betking-live';
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { createBetKingLiveConfig } = require('./automation/betkingLiveConfig');
const { resolveLeagues } = require('./automation/observer/leagues');
const { createResultsWindow } = require('./automation/observer/resultsWindow');
const { createHttp } = require('./automation/observer/oddsTransfer');
const { runCycle, paperReport, uploadAll, pullAll, pullPercentiles, clearLocal, unsentCounts } = require('./automation/observer/runCycle');
const { loadRules } = require('./automation/observer/signalCheck');
const percentileView = require('./automation/observer/percentileView');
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
  if (!leagues.length) { console.error('No such league. Use: epl, laliga, seriea, champions'); process.exit(1); }
  const backend = loadBackend(__dirname, argv);
  const request = backend ? createHttp({ url: backend.url, key: backend.key }) : null;
  const needBackend = () => { if (!request) { console.error('No backend is set up here. Run:  npm run laliga:sync-setup'); process.exit(1); } };

  if (argv.includes('--pull-odds')) { needBackend(); await pullPercentiles({ request, dir, log }); return; }
  const rulesForReport = () => loadRules(path.join(__dirname, 'automation', 'observer', 'rules-of-engagement', 'rules.json'));
  if (argv.includes('--percentiles')) { const next = argv[argv.indexOf('--percentiles') + 1]; percentileView.report({ dir, rules: rulesForReport(), team: next && !next.startsWith('--') ? next : null }).forEach((line) => console.log(line)); return; }
  if (argv.includes('--paper')) { paperReport({ dir }).forEach((line) => console.log(line)); return; }
  if (argv.includes('--upload')) { needBackend(); paperReport({ dir }).forEach((line) => console.log(line)); const result = await uploadAll({ leagues, request, dir, log, force: argv.includes('--force') }); console.log(result.conflicts.length ? 'Some leagues were NOT sent (see above).' : 'Done: the backend has everything saved here.'); return; }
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
  const evidenceDir = path.join(dir, 'evidence');
  fs.mkdirSync(evidenceDir, { recursive: true });
  const saveEvidence = async (name, text) => { try { fs.writeFileSync(path.join(evidenceDir, `${name}.txt`), `${text}\n`); } catch (error) { /* evidence only */ } };
  const { context } = await launchBrowser({ config, account: (argValue(argv, '--account') || 'observer').replace(/[^a-z0-9_-]/gi, ''), headless });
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
    log(`Results run, build 2026-12-03-h (${headless ? 'no window' : 'window shown'}): ${leagues.map((league) => league.key).join(', ')}.`);
    const report = await runCycle({ leagues, readLeague, dir, rules, log });
    if (report.failed.length) log(`Pictures and page text of what went wrong: ${evidenceDir}   (run  bash run.sh show  to watch it work, and send me those files)`);
  } finally { await context.close().catch(() => {}); }

  if (request && process.stdin.isTTY) {
    console.log('\nPress U now to send everything to the backend (any other key, or 10 seconds, to finish without sending).');
    if ((await waitForKey(10)) === 'u') { console.log(''); paperReport({ dir }).forEach((line) => console.log(line)); console.log('\nSending...'); await uploadAll({ leagues, request, dir, log }); }
  }
}

main().then(() => process.exit(0)).catch((error) => { console.error(`The run stopped: ${error.message}`); process.exit(1); });
