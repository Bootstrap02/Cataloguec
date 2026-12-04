// THE RESULTS RECORDER, LOCAL FIRST.
//   runCycle   one run: read every league's Results window, add the new rounds, judge the signals. It uses ONLY files on this
//              computer and never calls the backend. Everything it learns is saved here:
//                tally-<league>.json      the running tally (see tally.js)
//                results-<league>.ndjson  every round it has read, one line each (kept for analysis, and what upload sends)
//                percentiles.json         the odds percentiles downloaded earlier by pullPercentiles
//                sync-<league>.json       how many lines of the results file the backend already has
//   uploadAll  the only thing that sends results to the backend (the U key / `upload`)
//   pullAll    the other way: make this computer's data the backend's (a new laptop, or a fresh start from the backend)
//   pullPercentiles  download the odds percentiles that the odds collector (Catalogueb) uploaded
const fs = require('node:fs');
const path = require('node:path');
const { newTally, applyCard } = require('./tally');
const { computeSignals, describeSignal } = require('./signals');
const { resolveLeagues } = require('./leagues');
const paper = require('./paperTrack');

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { return fallback; } };
const writeJson = (file, value) => { const temporary = `${file}.tmp`; fs.writeFileSync(temporary, `${JSON.stringify(value)}\n`); fs.renameSync(temporary, file); };
const files = (dir, key) => ({ tally: path.join(dir, `tally-${key}.json`), results: path.join(dir, `results-${key}.ndjson`), sync: path.join(dir, `sync-${key}.json`) });
const readLines = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch (error) { return []; } };

function loadTally(dir, league) {
  const saved = readJson(files(dir, league.key).tally, null);
  return saved?.tally ? { tally: saved.tally, baseVersion: saved.baseVersion || 0, exists: true } : { tally: newTally(league), baseVersion: 0, exists: false };
}
const saveTally = (dir, league, tally, baseVersion, now) => writeJson(files(dir, league.key).tally, { baseVersion, savedAt: now().toISOString(), tally });
const loadPercentiles = (dir) => readJson(path.join(dir, 'percentiles.json'), null);

// rounds read here that the backend does not have yet, per league
function unsentCounts(dir, leagues) {
  const out = {};
  for (const league of leagues) {
    const f = files(dir, league.key);
    out[league.key] = Math.max(0, readLines(f.results).length - (readJson(f.sync, { uploadedLines: 0 }).uploadedLines || 0));
  }
  return out;
}

async function runCycle({ leagues, readLeague, dir, rules, log = console.log, now = () => new Date() }) {
  fs.mkdirSync(dir, { recursive: true });
  const stored = loadPercentiles(dir);
  if (!stored) log('  No percentiles are saved on this computer yet, so no signal can be judged. Run:  bash run.sh pull-odds  (after the odds collector has uploaded a season).');
  else log(`  Percentiles saved here: downloaded ${stored.pulledAt || '?'}.`);

  const report = { leagues: {}, signals: [], waiting: 0, noOdds: 0, failed: [], paper: { won: [], missed: [], unknown: [], added: [] } };
  for (const league of leagues) {
    let cards;
    try { cards = await readLeague(league); log(`  [${league.key}] read ${cards.length} round(s) from the Results window.`); } catch (error) { report.failed.push(league.key); log(`  [${league.key}] could not be read: ${String(error.message).split('\n')[0]}`); continue; }

    const base = loadTally(dir, league);
    const tally = JSON.parse(JSON.stringify(base.tally));
    const ordered = [...cards].filter((card) => card.complete).reverse();   // oldest first; the window gives newest first
    const applied = [];
    const events = [];
    for (const card of ordered) {
      const result = applyCard(tally, league, card, now);
      events.push(...result.events);
      if (!result.skipped) applied.push(card);
    }
    const waitingWeeks = events.filter((event) => event.type === 'waiting').map((event) => event.week);
    if (waitingWeeks.length) log(`  [${league.key}] waiting for week 1 of the next season: the window shows week${waitingWeeks.length > 1 ? 's' : ''} ${Math.min(...waitingWeeks)}${waitingWeeks.length > 1 ? `-${Math.max(...waitingWeeks)}` : ''}, so those were NOT saved.`);
    for (const event of events) {
      if (event.type === 'gap') log(`  [${league.key}] GAP: weeks ${event.from}-${event.to} were missed (the window moved on). This season cannot count as a miss.`);
      if (event.type === 'season-started') log(`  [${league.key}] season ${event.season} begins${event.partial ? ` at week ${event.firstWeek}: seen only from the middle, so it will not count` : ''}.`);
      if (event.type === 'season-counted') log(`  [${league.key}] season ${event.season} finished and COUNTS${event.chained ? '' : ' (a new count starts here)'}.`);
      if (event.type === 'season-not-counted') log(`  [${league.key}] season ${event.season} finished but does NOT count (${event.partial ? 'started after week 1' : 'weeks were missing'}).`);
    }

    // saved on this computer, nothing else
    const f = files(dir, league.key);
    if (applied.length) fs.appendFileSync(f.results, `${applied.map((card) => JSON.stringify({ league: league.key, leagueId: String(card.leagueId), week: card.week, savedAt: now().toISOString(), matches: card.rows.map((row) => ({ home: row.home, away: row.away, ht: row.ht, ft: row.ft })) })).join('\n')}\n`);
    saveTally(dir, league, tally, base.baseVersion, now);

    // paper tracking: settle the signals shown in earlier runs with what this run saw, then record the signals shown now
    const settled = paper.settle({ dir, league, events, now });
    for (const key of ['won', 'missed', 'unknown']) report.paper[key].push(...settled[key]);
    const found = computeSignals({ tally, league, percentiles: stored?.leagues?.[league.key]?.percentiles, rules });
    report.paper.added.push(...paper.register({ dir, league, tally, signals: found.signals, now }));
    report.signals.push(...found.signals);
    report.waiting += found.waiting.length;
    report.noOdds += found.noOdds.length;
    report.leagues[league.key] = { added: applied.length, season: tally.season, week: tally.lastWeek, weeks: league.weeks, signals: found.signals.length };
    log(`  [${league.key}] ${applied.length} new round(s); season ${tally.season}, week ${tally.lastWeek}/${league.weeks}. Saved on this computer.`);
  }

  log('');
  if (report.paper.won.length) {
    log(`*** ${report.paper.won.length} WINNER(S): signals shown earlier that have now landed ***\u0007`);
    for (const entry of report.paper.won) log(`  WINNER  ${paper.describeWin(entry)}`);
    log('(every winner is saved in winners-log.ndjson)');
    log('');
  }
  for (const entry of report.paper.missed) log(`  season over, no hit: ${entry.teamName} (${entry.leagueName}) ${entry.option} (entered week ${entry.firedWeek}, range ${entry.bandRange}, stake target N${entry.stake})`);
  for (const entry of report.paper.unknown) log(`  could not be settled: ${entry.teamName} (${entry.leagueName}) ${entry.option}: ${entry.note}`);
  if (report.signals.length) {
    log(`*** ${report.signals.length} SIGNAL(S) READY TO PLACE ***\u0007`);
    for (const signal of report.signals) for (const line of describeSignal(signal)) log(line);
  } else log('No signal this time.');
  if (report.waiting) log(`${report.waiting} option(s) have missed some seasons but not enough for their percentile yet.`);
  if (report.noOdds) log(`${report.noOdds} option(s) have missed 2+ seasons but have no percentile saved here.`);
  if (report.failed.length) log(`NOT READ this time: ${report.failed.join(', ')}. Run again soon: the window keeps only about 30 minutes.`);
  if (report.paper.added.length) {   // a permanent record of every entry point, written once, when the signal first shows in a season, with its conditions
    fs.appendFileSync(path.join(dir, 'signals-log.ndjson'), `${report.paper.added.map((entry) => JSON.stringify({ at: entry.firedAt, league: entry.league, team: entry.team, teamName: entry.teamName, option: entry.option, optionId: entry.optionId, percentile: entry.percentile, percentileRange: entry.bandRange, band: entry.band, seasonsNeeded: entry.seasonsNeeded, seasonsMissed: entry.seasonsMissed, season: entry.season, week: entry.firedWeek, weeksLeft: entry.weeksLeft, stake: entry.stake, baseStake: entry.base, multiplier: entry.multiplier, special: entry.special })).join('\n')}\n`);
    log(`(${report.paper.added.length} new entry point(s) saved in signals-log.ndjson with their conditions)`);
  }
  report.unsent = unsentCounts(dir, leagues);
  const waitingToSend = Object.values(report.unsent).reduce((a, b) => a + b, 0);
  log(`Not yet sent to the backend: ${waitingToSend} round(s). (Press U at the end of a run, or:  bash run.sh upload)`);
  writeJson(path.join(dir, 'last-run.json'), { at: now().toISOString(), ...report });
  return report;
}

// Send what this computer holds to the backend. The rounds first (they can be sent twice without harm), then the tally.
async function uploadAll({ leagues, request, dir, log = console.log, force = false, now = () => new Date() }) {
  const summary = { sent: 0, leagues: {}, conflicts: [] };
  for (const league of leagues) {
    const f = files(dir, league.key);
    const local = loadTally(dir, league);
    if (!local.exists) { log(`  [${league.key}] nothing saved here yet.`); continue; }
    const lines = readLines(f.results);
    const sync = readJson(f.sync, { uploadedLines: 0 });
    const pending = lines.slice(sync.uploadedLines || 0).map((line) => JSON.parse(line));
    let ok = true;
    for (let i = 0; i < pending.length && ok; i += 40) {
      const part = pending.slice(i, i + 40).map((row) => ({ leagueId: row.leagueId, week: row.week, matches: row.matches }));
      const answer = await request('POST', '/bundesliga/results/weeks', { league: league.key, weeks: part });
      if (answer.status !== 200) { ok = false; log(`  [${league.key}] the rounds were not stored (${answer.status || 'no answer'} ${answer.body?.message || ''}).`); }
    }
    if (!ok) continue;
    let version = local.baseVersion;
    let answer = await request('PUT', `/bundesliga/results/tally/${league.key}`, { tally: local.tally, baseVersion: version });
    if (answer.status === 409 && force) {
      const current = await request('GET', '/bundesliga/results');
      version = current.body?.leagues?.[league.key]?.version || 0;
      answer = await request('PUT', `/bundesliga/results/tally/${league.key}`, { tally: local.tally, baseVersion: version });
    }
    if (answer.status === 409) { summary.conflicts.push(league.key); log(`  [${league.key}] the backend holds a different version (another computer saved, or it was wiped). Nothing was overwritten. To replace the backend with THIS computer's data: bash run.sh upload --force   To take the backend's data instead: bash run.sh pull`); continue; }
    if (answer.status !== 200) { log(`  [${league.key}] the tally was not saved (${answer.status || 'no answer'} ${answer.body?.message || ''}).`); continue; }
    saveTally(dir, league, local.tally, answer.body.version, now);
    writeJson(f.sync, { uploadedLines: lines.length });
    summary.sent += pending.length;
    summary.leagues[league.key] = { rounds: pending.length, version: answer.body.version };
    log(`  [${league.key}] sent ${pending.length} round(s); the backend is now at version ${answer.body.version}.`);
  }
  return summary;
}

// Make this computer's saved data the backend's (for a new laptop). Local results files of those leagues are reset: the backend has them.
async function pullAll({ leagues, request, dir, log = console.log, now = () => new Date() }) {
  fs.mkdirSync(dir, { recursive: true });
  const answer = await request('GET', '/bundesliga/results');
  if (answer.status !== 200) { log(`  The backend did not answer (${answer.status || 'no answer'}).`); return { ok: false }; }
  for (const league of leagues) {
    const f = files(dir, league.key);
    for (const file of [f.tally, f.results, f.sync]) fs.rmSync(file, { force: true });
    const remote = answer.body?.leagues?.[league.key];
    if (remote) { saveTally(dir, league, remote.tally, remote.version, now); writeJson(f.sync, { uploadedLines: 0 }); log(`  [${league.key}] downloaded: season ${remote.tally.season}, week ${remote.tally.lastWeek}/${league.weeks} (backend version ${remote.version}).`); } else log(`  [${league.key}] the backend has none: starting empty.`);
  }
  return { ok: true };
}

async function pullPercentiles({ request, dir, log = console.log, now = () => new Date() }) {
  fs.mkdirSync(dir, { recursive: true });
  const answer = await request('GET', '/bundesliga/odds/percentiles');
  if (answer.status !== 200) { log(`  The backend did not answer (${answer.status || 'no answer'}).`); return { ok: false }; }
  const leagues = answer.body?.leagues || {};
  writeJson(path.join(dir, 'percentiles.json'), { pulledAt: now().toISOString(), leagues });
  const keys = Object.keys(leagues);
  if (!keys.length) log('  The backend has no percentiles yet: the odds collector has not finished a season of odds for any league.');
  for (const key of keys) log(`  [${key}] percentiles from odds cycle ${leagues[key].cycleId}${leagues[key].partial ? ' (PARTIAL: some weeks missing)' : ''}, finished ${leagues[key].completedAt || '?'}.`);
  return { ok: true, leagues: keys };
}

// the morning wipe, local side: every result, tally and sync file kept here (the downloaded percentiles stay)
function clearLocal(dir) {
  let removed = 0;
  paper.abandonOpen(dir);   // the open paper signals can no longer be settled: they become UNKNOWN (the paper ledger itself is kept)
  try { for (const file of fs.readdirSync(dir)) if (/^(tally|results|sync)-.*\.(json|ndjson)$/.test(file) || file === 'last-run.json') { fs.rmSync(path.join(dir, file)); removed += 1; } } catch (error) { /* nothing there */ }
  return removed;
}

// The big teams' 6-0 watch: which of the listed teams have NOT had a 6-0 win since the last wipe (the day so far). Read from the saved tallies.
function sixNilReport({ dir, rules }) {
  const cap = (rules.specialCaps || []).find((item) => item.optionId === 'CS_6-0');
  const lines = [];
  if (!cap) return lines;
  const without = [];
  const withSix = [];
  for (const leagueKey of Object.keys(cap.teams)) {
    const [league] = resolveLeagues(leagueKey);
    const label = league.name.replace(/\s*\(.*\)/, '');
    const saved = readJson(files(dir, leagueKey).tally, null);
    const tally = saved?.tally;
    for (const team of cap.teams[leagueKey]) {
      const name = league.names?.[team] || team;
      const entry = tally?.teams?.[team];
      if (entry?.sixNil?.count) withSix.push(`  ${name} (${label}): ${entry.sixNil.count} x 6-0 so far, latest in season ${entry.sixNil.season}, week ${entry.sixNil.week}`);
      else without.push(`  ${name} (${label}): no 6-0 yet, ${entry?.missed?.['CS_6-0'] || 0} of ${cap.maxSeasons} completed seasons missed${tally?.season ? ` (now in season ${tally.season}, week ${tally.lastWeek}/${league.weeks})` : ' (nothing recorded yet)'}`);
    }
  }
  lines.push('6-0 WATCH (since the last wipe, as of now):');
  lines.push(without.length ? `Big teams WITHOUT a 6-0 win (${without.length}):` : 'Every listed big team has had a 6-0 win.');
  lines.push(...without);
  if (withSix.length) { lines.push(`Big teams that HAVE had a 6-0 win (${withSix.length}):`); lines.push(...withSix); }
  return lines;
}

module.exports = { sixNilReport, runCycle, uploadAll, pullAll, pullPercentiles, clearLocal, unsentCounts, loadTally };
