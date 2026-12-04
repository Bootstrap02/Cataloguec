const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveLeagues } = require('./leagues');
const { runCycle, clearLocal } = require('./runCycle');
const paper = require('./paperTrack');
const rules = JSON.parse(fs.readFileSync(path.join(__dirname, 'rules-of-engagement', 'rules.json'), 'utf8'));

const [bundesliga] = resolveLeagues('bundesliga');
const A = bundesliga.teams[0];
const dirOf = () => fs.mkdtempSync(path.join(os.tmpdir(), 'paper-'));
const lines = (dir, name) => { try { return fs.readFileSync(path.join(dir, name), 'utf8').trim().split('\n').map((line) => JSON.parse(line)); } catch (error) { return []; } };

// cards newest first (as the Results window gives them); every match 1-1 unless `special` says otherwise
function cards(leagueId, from, to, special = {}) {
  const out = [];
  for (let week = from; week <= to; week += 1) {
    const rows = [];
    for (let i = 0; i < bundesliga.teams.length; i += 2) rows.push({ home: bundesliga.teams[i], away: bundesliga.teams[i + 1], ht: [0, 0], ft: [1, 1], ...(special[`${week}|${bundesliga.teams[i]}`] || {}) });
    out.unshift({ leagueId, week, rows, complete: true });
  }
  return out;
}
const run = (dir, read, extra = {}) => runCycle({ leagues: [bundesliga], readLeague: async () => read, dir, rules, log: () => {}, ...extra });
const percentiles = (dir, value = 10) => fs.writeFileSync(path.join(dir, 'percentiles.json'), JSON.stringify({ pulledAt: 't', leagues: { bundesliga: { cycleId: 'c', percentiles: { [A]: { 'HTFT_1X': value } } } } }));
const sixNil = (week) => ({ [`${week}|${A}`]: { ht: [1, 0], ft: [1, 1] } });

// two clean seasons without a 6-0, then the third begins and runs to week 5: the 6-0 of A is a signal (percentile 10 = band 0 = 2 seasons)
async function signalAtWeek5() {
  const dir = dirOf();
  percentiles(dir);
  await run(dir, cards('S1', 1, 34));
  await run(dir, cards('S2', 1, 34));
  const first = await run(dir, cards('S3', 1, 5));
  return { dir, first };
}

test('a signal is put on paper once, with every condition, and an entry point is logged once however many runs show it', async () => {
  const { dir, first } = await signalAtWeek5();
  assert.equal(first.signals.length, 1);
  assert.equal(first.paper.added.length, 1);
  await run(dir, cards('S3', 1, 8));
  await run(dir, cards('S3', 1, 9));
  const { entries } = paper.load(dir);
  assert.equal(entries.length, 1, 'the same signal in the same season is one entry');
  const entry = entries[0];
  assert.deepEqual([entry.status, entry.team, entry.optionId, entry.firedWeek, entry.percentile, entry.bandRange, entry.seasonsNeeded, entry.seasonsMissed, entry.stake], ['OPEN', A, 'HTFT_1X', 5, 10, '0-20', 2, 2, 500]);
  assert.equal(lines(dir, 'signals-log.ndjson').length, 1, 'one entry point logged, not one per run');
  const logged = lines(dir, 'signals-log.ndjson')[0];
  assert.deepEqual([logged.percentileRange, logged.seasonsMissed, logged.week, logged.stake, logged.baseStake], ['0-20', 2, 5, 500, 500]);
});

test('when the option lands later in the season the signal is a WINNER: printed, saved with its entry point, and no longer a signal', async () => {
  const { dir } = await signalAtWeek5();
  const out = [];
  const report = await run(dir, cards('S3', 1, 9, sixNil(7)), { log: (line) => out.push(line) });
  assert.equal(report.paper.won.length, 1);
  const win = report.paper.won[0];
  assert.deepEqual([win.status, win.hitWeek, win.firedWeek], ['HIT', 7, 5]);
  assert.ok(out.some((line) => /WINNER/.test(line) && /week 7/.test(line) && /Entry was at week 5/.test(line) && /Percentile 10/.test(line) && /stake target N500/.test(line)));
  assert.equal(report.signals.length, 0, 'it hit, so it is no longer open this season');
  const winners = lines(dir, 'winners-log.ndjson');
  assert.equal(winners.length, 1);
  assert.deepEqual([winners[0].result, winners[0].entryWeek, winners[0].hitWeek, winners[0].percentileRange, winners[0].seasonsMissed, winners[0].stake], ['WIN', 5, 7, '0-20', 2, 500]);
  await run(dir, cards('S3', 1, 12));
  assert.equal(lines(dir, 'winners-log.ndjson').length, 1, 'a winner is logged once');
});

test('the season ends without the option: the signal is a MISS', async () => {
  const { dir } = await signalAtWeek5();
  const out = [];
  const report = await run(dir, cards('S3', 1, 34), { log: (line) => out.push(line) });
  assert.equal(report.paper.missed.length, 1);
  assert.equal(paper.load(dir).entries[0].status, 'MISS');
  assert.ok(out.some((line) => /season over, no hit/.test(line)));
  assert.equal(lines(dir, 'winners-log.ndjson').length, 0);
});

test('a hit in the very last week still counts, and weeks nobody saw make the outcome UNKNOWN, not a miss', async () => {
  const last = await signalAtWeek5();
  await run(last.dir, cards('S3', 1, 34, sixNil(34)));
  assert.deepEqual([paper.load(last.dir).entries[0].status, paper.load(last.dir).entries[0].hitWeek], ['HIT', 34]);
  const gappy = await signalAtWeek5();
  const out = [];
  await run(gappy.dir, cards('S3', 10, 34), { log: (line) => out.push(line) });   // weeks 6-9 were never seen
  const entry = paper.load(gappy.dir).entries[0];
  assert.equal(entry.status, 'UNKNOWN');
  assert.match(entry.note, /6-9 were never seen/);
  assert.ok(out.some((line) => /could not be settled/.test(line)));
});

test('the morning wipe turns open signals into UNKNOWN but keeps the paper ledger and the winners', async () => {
  const win = await signalAtWeek5();
  await run(win.dir, cards('S3', 1, 9, sixNil(7)));
  const open = await signalAtWeek5();
  assert.equal(paper.load(open.dir).entries[0].status, 'OPEN');
  clearLocal(open.dir);
  assert.equal(paper.load(open.dir).entries[0].status, 'UNKNOWN');
  assert.match(paper.load(open.dir).entries[0].note, /wiped/);
  clearLocal(win.dir);
  assert.ok(fs.existsSync(path.join(win.dir, 'paper-signals.json')));
  assert.equal(lines(win.dir, 'winners-log.ndjson').length, 1);
  assert.ok(!fs.existsSync(path.join(win.dir, 'tally-bundesliga.json')));
});

test('the same option in the NEXT season is a new entry, and the report shows hit rate by percentile range', async () => {
  const { dir } = await signalAtWeek5();
  await run(dir, cards('S3', 1, 34));                       // season 3: a miss
  const next = await run(dir, cards('S4', 1, 4));           // season 4 begins: 3 seasons without it, a signal again
  assert.equal(next.paper.added.length, 1);
  await run(dir, cards('S4', 1, 9, sixNil(6)));             // season 4: a hit
  const entries = paper.load(dir).entries;
  assert.deepEqual(entries.map((entry) => entry.status), ['MISS', 'HIT']);
  const text = paper.report({ dir }).join('\n');
  assert.match(text, /2 signal\(s\): 1 HIT, 1 MISS, 0 still open, 0 unknown/);
  assert.match(text, /range 0-20\s+2 signal\(s\),\s+1 hit =\s+50%/);
  assert.match(text, /LATEST WINNERS/);
  assert.match(paper.report({ dir: dirOf() }).join('\n'), /no signal has been recorded yet/);
});

test('the two-season / three-season rule end to end: percentile 20 or below signals after 2 seasons, above 20 only after 3', async () => {
  const low = await signalAtWeek5();                       // percentile 10: two seasons are enough
  assert.equal(low.first.signals.length, 1);
  assert.equal(low.first.signals[0].seasons, 2);
  const dir = dirOf();
  percentiles(dir, 25);                                    // above 20: needs 3
  await run(dir, cards('S1', 1, 34));
  await run(dir, cards('S2', 1, 34));
  assert.equal((await run(dir, cards('S3', 1, 5))).signals.length, 0, 'only 2 seasons missed: wait');
  await run(dir, cards('S3', 1, 34));
  const fourth = await run(dir, cards('S4', 1, 5));
  assert.equal(fourth.signals.length, 1, '3 seasons missed: signal');
  assert.deepEqual([fourth.signals[0].seasons, fourth.signals[0].missed, fourth.signals[0].bandRange, fourth.signals[0].stake], [3, 3, '20+', 1000]);
});
