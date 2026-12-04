const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveLeagues } = require('./leagues');
const { runCycle, uploadAll, pullAll, pullPercentiles, clearLocal, unsentCounts } = require('./runCycle');
const { newTally } = require('./tally');
const rules = JSON.parse(fs.readFileSync(path.join(__dirname, 'rules-of-engagement', 'rules.json'), 'utf8'));

const [bundesliga] = resolveLeagues('bundesliga');
const dirOf = () => fs.mkdtempSync(path.join(os.tmpdir(), 'run-'));
const silent = () => {};
const [A] = bundesliga.teams;
const key = `${A}-${bundesliga.teams[1]}`;

// cards newest first, as the Results window gives them. Every match is 1-1 (nothing hits) unless `special` says otherwise.
function cards(leagueId, from, to, special = {}) {
  const out = [];
  for (let week = from; week <= to; week += 1) {
    const rows = [];
    for (let i = 0; i < bundesliga.teams.length; i += 2) rows.push({ home: bundesliga.teams[i], away: bundesliga.teams[i + 1], ht: [0, 0], ft: [1, 1], ...(special[`${week}|${bundesliga.teams[i]}`] || {}) });
    out.unshift({ leagueId, week, rows, complete: true });
  }
  return out;
}
const run = (dir, read, extra = {}) => runCycle({ leagues: [bundesliga], readLeague: async () => read, dir, rules, log: silent, ...extra });
const savePercentiles = (dir, percentiles) => fs.writeFileSync(path.join(dir, 'percentiles.json'), JSON.stringify({ pulledAt: 'test', leagues: { bundesliga: { cycleId: 'c1', percentiles } } }));

// the backend, in memory: versioned tally, repeatable weeks, percentiles
function fakeBackend({ percentiles = {} } = {}) {
  const state = { tallies: {}, weeks: new Map(), down: false, calls: [] };
  const request = async (method, url, body) => {
    state.calls.push(`${method} ${url}`);
    if (state.down) return { status: 0, body: { message: 'no answer' } };
    if (method === 'GET' && url === '/bundesliga/results') return { status: 200, body: { ok: true, leagues: Object.fromEntries(Object.entries(state.tallies).map(([k, v]) => [k, { version: v.version, tally: v.tally }])) } };
    if (method === 'GET' && url === '/bundesliga/odds/percentiles') return { status: 200, body: { ok: true, leagues: percentiles } };
    if (method === 'POST' && url === '/bundesliga/results/weeks') { for (const item of body.weeks) state.weeks.set(`${body.league}|${item.leagueId}|${item.week}`, item); return { status: 200, body: { ok: true } }; }
    if (method === 'PUT') {
      const league = url.split('/').pop();
      const version = state.tallies[league]?.version || 0;
      if (body.baseVersion !== version) return { status: 409, body: { message: 'stale', version } };
      state.tallies[league] = { version: version + 1, tally: body.tally };
      return { status: 200, body: { ok: true, version: version + 1 } };
    }
    return { status: 404, body: {} };
  };
  return { state, request };
}

test('a run saves everything on this computer and never needs the backend', async () => {
  const dir = dirOf();
  const report = await run(dir, cards('S1', 1, 10));
  assert.equal(report.leagues.bundesliga.added, 10);
  assert.ok(fs.existsSync(path.join(dir, 'tally-bundesliga.json')));
  assert.equal(fs.readFileSync(path.join(dir, 'results-bundesliga.ndjson'), 'utf8').trim().split('\n').length, 10);
  assert.equal(report.unsent.bundesliga, 10);
  const again = await run(dir, cards('S1', 1, 12));
  assert.equal(again.leagues.bundesliga.added, 2, 'only weeks 11 and 12 are new');
  assert.equal(fs.readFileSync(path.join(dir, 'results-bundesliga.ndjson'), 'utf8').trim().split('\n').length, 12);
  assert.equal((await run(dir, cards('S1', 1, 12))).leagues.bundesliga.added, 0);
});

test('two seasons then a third begun: signal at band 0, waiting at band 1, and a hit option is left out (percentiles saved on this computer)', async () => {
  const dir = dirOf();
  savePercentiles(dir, { [A]: { 'HTFT_1X': 10, 'CS_5-0': 30, 'CS_4-0': 10 } });
  await run(dir, cards('S1', 1, 38));
  await run(dir, cards('S2', 1, 38));
  const lines = [];
  const report = await run(dir, cards('S3', 1, 5, { [`2|${A}`]: { ht: [0, 0], ft: [4, 0] } }), { log: (line) => lines.push(line) });
  const keys = report.signals.map((s) => `${s.team}|${s.optionId}`);
  assert.ok(keys.includes(`${A}|HTFT_1X`), 'missed 2 seasons, percentile 10 (band 0 needs 2), still open');
  assert.ok(!keys.includes(`${A}|CS_5-0`), 'percentile 30 is band 1: needs 3 seasons');
  assert.ok(!keys.includes(`${A}|CS_4-0`), 'a 4-0 already showed up this season');
  assert.equal(report.signals.find((s) => s.optionId === 'HTFT_1X').stake, 500);
  assert.ok(lines.some((line) => /SIGNAL/.test(line)));
});

test('without saved percentiles there is no signal, only a count and a hint', async () => {
  const dir = dirOf();
  await run(dir, cards('S1', 1, 38));
  await run(dir, cards('S2', 1, 38));
  const lines = [];
  const report = await run(dir, cards('S3', 1, 3), { log: (line) => lines.push(line) });
  assert.equal(report.signals.length, 0);
  assert.ok(report.noOdds > 0);
  assert.ok(lines.some((line) => /pull-odds/.test(line)));
});

test('a window that does not show week 1 saves nothing, and every signal is written to signals-log.ndjson', async () => {
  const dir = dirOf();
  const mid = await run(dir, cards('S1', 20, 29));
  assert.equal(mid.leagues.bundesliga.added, 0, 'weeks 20-29 are not saved: week 1 was never seen');
  assert.ok(!fs.existsSync(path.join(dir, 'results-bundesliga.ndjson')));
  savePercentiles(dir, { [A]: { 'HTFT_1X': 10 } });
  await run(dir, cards('S1', 1, 38));
  await run(dir, cards('S2', 1, 38));
  const report = await run(dir, cards('S3', 1, 3));
  assert.ok(report.signals.length >= 1);
  const lines = fs.readFileSync(path.join(dir, 'signals-log.ndjson'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const row = lines.find((entry) => entry.optionId === 'HTFT_1X' && entry.team === A);
  assert.equal(row.percentileRange, '0-20');
  assert.equal(row.seasonsNeeded, 2);
  assert.equal(row.stake, 500);
});

test('upload (the U key) sends only the rounds the backend does not have, and the tally; a second upload sends nothing new', async () => {
  const dir = dirOf();
  const backend = fakeBackend();
  await run(dir, cards('S1', 1, 10));
  assert.equal(backend.state.calls.length, 0, 'the run itself made no backend call');
  const first = await uploadAll({ leagues: [bundesliga], request: backend.request, dir, log: silent });
  assert.equal(first.sent, 10);
  assert.equal(backend.state.weeks.size, 10);
  assert.equal(backend.state.tallies.bundesliga.tally.lastWeek, 10);
  await run(dir, cards('S1', 1, 14));
  assert.equal(unsentCounts(dir, [bundesliga]).bundesliga, 4);
  const second = await uploadAll({ leagues: [bundesliga], request: backend.request, dir, log: silent });
  assert.equal(second.sent, 4);
  assert.equal(backend.state.weeks.size, 14);
  assert.equal(backend.state.tallies.bundesliga.version, 2);
  assert.equal(unsentCounts(dir, [bundesliga]).bundesliga, 0);
});

test('upload when the backend is down changes nothing, and works later', async () => {
  const dir = dirOf();
  const backend = fakeBackend();
  await run(dir, cards('S1', 1, 6));
  backend.state.down = true;
  const failed = await uploadAll({ leagues: [bundesliga], request: backend.request, dir, log: silent });
  assert.equal(failed.sent, 0);
  assert.equal(unsentCounts(dir, [bundesliga]).bundesliga, 6);
  backend.state.down = false;
  assert.equal((await uploadAll({ leagues: [bundesliga], request: backend.request, dir, log: silent })).sent, 6);
});

test('a conflict (another laptop saved, or the backend was wiped) is reported, and --force overwrites', async () => {
  const dir = dirOf();
  const backend = fakeBackend();
  await run(dir, cards('S1', 1, 5));
  await uploadAll({ leagues: [bundesliga], request: backend.request, dir, log: silent });
  backend.state.tallies.bundesliga = { version: 7, tally: { ...newTally(bundesliga), season: 4 } };   // another computer saved in the meantime
  await run(dir, cards('S1', 1, 8));
  const refused = await uploadAll({ leagues: [bundesliga], request: backend.request, dir, log: silent });
  assert.deepEqual(refused.conflicts, ['bundesliga']);
  assert.equal(backend.state.tallies.bundesliga.tally.season, 4, 'nothing was overwritten');
  const forced = await uploadAll({ leagues: [bundesliga], request: backend.request, dir, log: silent, force: true });
  assert.equal(forced.conflicts.length, 0);
  assert.equal(backend.state.tallies.bundesliga.tally.lastWeek, 8);
});

test('pull makes this computer the backend\'s copy (a new laptop), then the next upload sends only new rounds', async () => {
  const backend = fakeBackend();
  const dirA = dirOf();
  await run(dirA, cards('S1', 1, 9));
  await uploadAll({ leagues: [bundesliga], request: backend.request, dir: dirA, log: silent });
  const dirB = dirOf();   // the other laptop: nothing saved
  await pullAll({ leagues: [bundesliga], request: backend.request, dir: dirB, log: silent });
  const next = await run(dirB, cards('S1', 1, 12));
  assert.equal(next.leagues.bundesliga.added, 3, 'weeks 10-12 only: 1-9 came from the backend');
  const sent = await uploadAll({ leagues: [bundesliga], request: backend.request, dir: dirB, log: silent });
  assert.equal(sent.sent, 3);
  assert.equal(backend.state.tallies.bundesliga.tally.lastWeek, 12);
});

test('pull-odds saves the percentiles here, and the wipe removes results but keeps them', async () => {
  const dir = dirOf();
  const backend = fakeBackend({ percentiles: { bundesliga: { cycleId: 'c9', completedAt: 'x', percentiles: { [A]: { 'HTFT_1X': 12 } } } } });
  const pulled = await pullPercentiles({ request: backend.request, dir, log: silent });
  assert.deepEqual(pulled.leagues, ['bundesliga']);
  await run(dir, cards('S1', 1, 4));
  assert.ok(clearLocal(dir) >= 3);
  assert.ok(!fs.existsSync(path.join(dir, 'tally-bundesliga.json')));
  assert.ok(fs.existsSync(path.join(dir, 'percentiles.json')));
});
