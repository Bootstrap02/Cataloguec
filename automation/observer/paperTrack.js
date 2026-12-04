// PAPER TRACKING. Every signal that is printed gets an entry here, and the entry is settled later: did the option show up
// before the season ended?  No money is involved. It answers one question with real data: "when a signal fires, how often does it hit?"
//
//   paper-signals.json   one entry per signal per season (state: OPEN / HIT / MISS / UNKNOWN). Never wiped by the morning wipe.
//   winners-log.ndjson   one line each time a signal hit: the entry point and every condition around it.
//
// An entry is OPEN from the moment the signal first shows until
//   HIT      the option showed up in a later week of that same season (hitWeek says which)
//   MISS     the season finished (every week seen) and the option never showed up
//   UNKNOWN  weeks were never seen after the entry (the window moved on), or the day was wiped before the season ended,
//            so nobody can say whether it hit. UNKNOWN entries are left out of the hit rate.
// The tally reports hits, gaps and season ends as events (tally.js); runCycle hands them to settle().
const fs = require('node:fs');
const path = require('node:path');

const FILE = 'paper-signals.json';
const WINNERS = 'winners-log.ndjson';
const seasonKey = (season, startedAt) => `${season}@${startedAt}`;

function load(dir) {
  try { const saved = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')); return { entries: Array.isArray(saved.entries) ? saved.entries : [] }; } catch (error) { return { entries: [] }; }
}
function save(dir, ledger) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, FILE);
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(ledger, null, 1)}\n`);
  fs.renameSync(`${file}.tmp`, file);
}

// Put the signals of ONE league (as computeSignals gives them) into the ledger. A signal already there for this season is not added again.
function register({ dir, league, tally, signals, now = () => new Date() }) {
  if (!signals.length || !tally.current) return [];
  const ledger = load(dir);
  const key = seasonKey(tally.season, tally.current.startedAt);
  const added = [];
  for (const signal of signals) {
    const id = `${league.key}|${signal.team}|${signal.optionId}|${key}`;
    if (ledger.entries.some((entry) => entry.id === id)) continue;
    const entry = {
      id, status: 'OPEN', league: league.key, leagueName: league.name, team: signal.team, teamName: signal.teamName, optionId: signal.optionId, option: signal.option,
      season: tally.season, seasonKey: key, firedAt: now().toISOString(), firedWeek: tally.lastWeek, weeksLeft: signal.weeksLeft, seasonsInLeague: league.weeks,
      percentile: signal.percentile, band: signal.band, bandRange: signal.bandRange, seasonsNeeded: signal.seasons, seasonsMissed: signal.missed,
      stake: signal.stake, base: signal.base, multiplier: signal.multiplier, special: signal.special || null, gapWeeks: [],
    };
    ledger.entries.push(entry);
    added.push(entry);
  }
  if (added.length) save(dir, ledger);
  return added;
}

const describeWin = (entry) => `${entry.teamName} (${entry.leagueName}): ${entry.option} LANDED in week ${entry.hitWeek} of season ${entry.season}. Entry was at week ${entry.firedWeek} (${entry.hitWeek - entry.firedWeek} week(s) later). Percentile ${entry.percentile} (range ${entry.bandRange}), missed ${entry.seasonsMissed} of the ${entry.seasonsNeeded} season(s) needed, stake target N${entry.stake}.`;

// Settle the open entries of ONE league with the events of a run (hits, gaps, season ends), in the order they happened.
// -> { won: [entries], missed: [entries], unknown: [entries] } settled by this call
function settle({ dir, league, events, now = () => new Date() }) {
  const result = { won: [], missed: [], unknown: [] };
  const relevant = events.filter((event) => ['hit', 'gap', 'season-counted', 'season-not-counted'].includes(event.type));
  if (!relevant.length) return result;
  const ledger = load(dir);
  const open = (event, predicate = () => true) => ledger.entries.filter((entry) => entry.status === 'OPEN' && entry.league === league.key && entry.seasonKey === seasonKey(event.season, event.startedAt) && predicate(entry));
  const close = (entry, status, extra = {}) => { Object.assign(entry, { status, resolvedAt: now().toISOString() }, extra); };
  for (const event of relevant) {
    if (event.type === 'gap') {
      for (const entry of open(event, (item) => item.firedWeek < event.to)) entry.gapWeeks.push(`${event.from}-${event.to}`);
    } else if (event.type === 'hit') {
      for (const entry of open(event, (item) => item.team === event.team && item.optionId === event.optionId)) { close(entry, 'HIT', { hitWeek: event.week }); result.won.push(entry); }
    } else {   // the season is over
      for (const entry of open(event)) {
        if (entry.gapWeeks.length) { close(entry, 'UNKNOWN', { note: `weeks ${entry.gapWeeks.join(', ')} were never seen, so a hit may have been missed` }); result.unknown.push(entry); }
        else if (!event.complete) { close(entry, 'UNKNOWN', { note: 'the season did not finish cleanly' }); result.unknown.push(entry); }
        else { close(entry, 'MISS', { note: `no ${entry.option} through week ${entry.seasonsInLeague}` }); result.missed.push(entry); }
      }
    }
  }
  if (result.won.length || result.missed.length || result.unknown.length) save(dir, ledger);
  if (result.won.length) fs.appendFileSync(path.join(dir, WINNERS), `${result.won.map((entry) => JSON.stringify({ at: entry.resolvedAt, result: 'WIN', league: entry.league, team: entry.team, teamName: entry.teamName, optionId: entry.optionId, option: entry.option, season: entry.season, entryWeek: entry.firedWeek, hitWeek: entry.hitWeek, percentile: entry.percentile, percentileRange: entry.bandRange, seasonsNeeded: entry.seasonsNeeded, seasonsMissed: entry.seasonsMissed, stake: entry.stake, special: entry.special })).join('\n')}\n`);
  return result;
}

// The morning wipe removes the tally, so the open entries can never be settled: they become UNKNOWN. (The ledger itself is kept.)
function abandonOpen(dir, now = () => new Date()) {
  const ledger = load(dir);
  let changed = 0;
  for (const entry of ledger.entries) if (entry.status === 'OPEN') { Object.assign(entry, { status: 'UNKNOWN', resolvedAt: now().toISOString(), note: 'the day was wiped before the season ended' }); changed += 1; }
  if (changed) save(dir, ledger);
  return changed;
}

const pct = (part, whole) => (whole ? `${Math.round((100 * part) / whole)}%` : '-');
function counts(entries) {
  const out = { OPEN: 0, HIT: 0, MISS: 0, UNKNOWN: 0 };
  for (const entry of entries) out[entry.status] += 1;
  return out;
}
const oneLine = (entries) => { const c = counts(entries); return `${entries.length} signal(s): ${c.HIT} HIT, ${c.MISS} MISS, ${c.OPEN} still open, ${c.UNKNOWN} unknown.  Hit rate of the settled ones: ${pct(c.HIT, c.HIT + c.MISS)} (${c.HIT} of ${c.HIT + c.MISS})`; };

// the whole picture, for `bash run.sh paper`
function report({ dir, recent = 10 }) {
  const { entries } = load(dir);
  if (!entries.length) return ['PAPER TRACKING: no signal has been recorded yet. Every signal that prints is added here and settled when its season ends.'];
  const lines = ['PAPER TRACKING (no money: did each signal hit before its season ended?)', `  Overall: ${oneLine(entries)}`];
  const settled = entries.filter((entry) => entry.status === 'HIT' || entry.status === 'MISS');
  if (settled.length) {
    lines.push('', '  BY PERCENTILE RANGE (settled signals only)');
    const ranges = [...new Set(settled.map((entry) => entry.bandRange))].sort((a, b) => parseFloat(a) - parseFloat(b));
    for (const range of ranges) {
      const group = settled.filter((entry) => entry.bandRange === range);
      const hits = group.filter((entry) => entry.status === 'HIT').length;
      const avgPercentile = group.reduce((sum, entry) => sum + entry.percentile, 0) / group.length;
      lines.push(`    range ${range.padEnd(10)} ${String(group.length).padStart(3)} signal(s), ${String(hits).padStart(3)} hit = ${pct(hits, group.length).padStart(4)}.   Rough break-even if the odds were about the percentile (avg ${Math.round(avgPercentile)}): ${(100 / avgPercentile).toFixed(1)}%`);
    }
    lines.push('', '  BY LEAGUE (settled signals only)');
    for (const key of [...new Set(settled.map((entry) => entry.league))]) { const group = settled.filter((entry) => entry.league === key); lines.push(`    ${key.padEnd(10)} ${String(group.length).padStart(3)} signal(s), ${group.filter((entry) => entry.status === 'HIT').length} hit`); }
  }
  const open = entries.filter((entry) => entry.status === 'OPEN');
  if (open.length) { lines.push('', `  STILL OPEN (${open.length}): waiting for the option to show up before its season ends`); for (const entry of open.slice(-15)) lines.push(`    ${entry.teamName} (${entry.leagueName}) ${entry.option}: entered week ${entry.firedWeek}, range ${entry.bandRange}, stake N${entry.stake}`); }
  const wins = entries.filter((entry) => entry.status === 'HIT').slice(-recent);
  if (wins.length) { lines.push('', `  LATEST WINNERS (${wins.length})`); for (const entry of wins) lines.push(`    ${describeWin(entry)}`); }
  lines.push('', '  Only dozens of settled signals say anything: a few hits or misses is luck either way. The hit rate has to beat the break-even for the odds you really get.', `  Files: ${path.join(dir, FILE)}  and  ${path.join(dir, WINNERS)}`);
  return lines;
}

module.exports = { load, register, settle, abandonOpen, report, oneLine, describeWin, seasonKey, FILE, WINNERS };
