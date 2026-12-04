const test = require('node:test');
const assert = require('node:assert/strict');
const { LEAGUES, NAMES, resolveLeagues } = require('./leagues');
const { OPTIONS, BY_ID, SELECTION_LIST, optionsHit, oddsFor } = require('./options');
const { ruleFor } = require('./rulesEngine');
const rules = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, 'rules-of-engagement', 'rules.json'), 'utf8'));

test('the only league is the Bundesliga: 18 teams, 34 rounds of 9, a read every 10 minutes', () => {
  assert.equal(LEAGUES.length, 1);
  const [league] = resolveLeagues();
  assert.deepEqual([league.key, league.teams.length, league.weeks, league.perRound, league.everyMin], ['bundesliga', 18, 34, 9, 10]);
  assert.equal(new Set(league.teams).size, 18);
  for (const team of league.teams) assert.ok(NAMES.bundesliga[team], `a name for ${team}`);
  assert.ok(league.tabLabel.test('KINGS BUNDLIGA') && league.titleRegex.test('Kings Bundliga'));
  assert.equal(resolveLeagues('epl').length, 0, 'the other leagues belong to Catalogue A and B');
});

test('the only option is HT/FT 1X: the team leads at half-time and the match is drawn', () => {
  assert.deepEqual(OPTIONS.map((option) => option.id), ['HTFT_1X']);
  const home = (ht, ft) => optionsHit({ ht, ft }, 'HOME');
  const away = (ht, ft) => optionsHit({ ht, ft }, 'AWAY');
  assert.deepEqual(home([1, 0], [1, 1]), ['HTFT_1X'], 'home led 1-0, drew 1-1');
  assert.deepEqual(home([2, 1], [3, 3]), ['HTFT_1X']);
  assert.deepEqual(away([0, 1], [2, 2]), ['HTFT_1X'], 'the away team led and the match was drawn');
  assert.deepEqual(away([1, 0], [1, 1]), [], 'the away team TRAILED at half-time');
  assert.deepEqual(home([0, 0], [1, 1]), [], 'level at half-time');
  assert.deepEqual(home([1, 0], [2, 0]), [], 'led and won');
  assert.deepEqual(home([1, 0], [1, 2]), [], 'led and lost');
  assert.deepEqual(home([0, 1], [1, 1]), [], 'trailed at half-time, drew');
  assert.deepEqual(home([0, 0], [6, 0]), [], 'no 6-0 or any correct score is recorded');
});

test('its odds are the 1/X selection for a home team and 2/X for an away team, and only the HT/FT market is read', () => {
  assert.equal(BY_ID.HTFT_1X.selection('HOME'), '1/X');
  assert.equal(BY_ID.HTFT_1X.selection('AWAY'), '2/X');
  assert.deepEqual(Object.keys(SELECTION_LIST), ['HTFT']);
  assert.deepEqual([...SELECTION_LIST.HTFT].sort(), ['1/X', '2/X']);
  const odds = { HTFT: { '1/X': 13.7, '2/X': 16.2 } };
  assert.equal(oddsFor('HTFT_1X', odds, 'HOME'), 13.7);
  assert.equal(oddsFor('HTFT_1X', odds, 'AWAY'), 16.2);
  assert.equal(oddsFor('HTFT_1X', { HTFT: {} }, 'HOME'), null);
});

test('the two seasons rules: percentile 20 or below waits 2 seasons, above 20 waits 3, and 3 is the most', () => {
  const at = (p) => ruleFor(p, rules);
  assert.deepEqual([5, 19.9, 20].map((p) => [at(p).seasons, at(p).bandRange]), [[2, '0-20'], [2, '0-20'], [2, '0-20']]);
  assert.deepEqual([20.01, 21, 38, 69, 121, 500, 2260, 10000].map((p) => [at(p).seasons, at(p).bandRange]), Array(8).fill([3, '20+']));
  assert.deepEqual([at(10).stake, at(30).stake], [500, 1000], 'stake targets are unchanged: 500 for the first band, 1000 for the second');
  assert.deepEqual(rules.specialCaps, [], 'no 6-0 cap in the Bundesliga projects');
});

test('a signal alert goes to /bundesliga/signal with an event id that is unique per season (so the same count of missed seasons later in the day still alerts)', async () => {
  const { sendToBackend } = require('./signalCheck');
  const sent = [];
  const fetchImpl = async (url, options) => { sent.push({ url, body: JSON.parse(options.body), key: options.headers['x-sync-key'] }); return { status: 200 }; };
  const signal = { league: 'bundesliga', team: 'BVB', optionId: 'HTFT_1X', missed: 2, stake: 500 };
  const delivered = await sendToBackend({ url: 'https://backend.example/', key: 'k', project: 'Catalogue C', signals: [{ ...signal, season: 3 }, { ...signal, season: 6 }], fetchImpl });
  assert.equal(delivered.length, 2);
  assert.equal(sent[0].url, 'https://backend.example/bundesliga/signal');
  assert.equal(sent[0].key, 'k');
  assert.notEqual(sent[0].body.eventId, sent[1].body.eventId);
  assert.match(sent[0].body.eventId, /\|s3$/);
});
