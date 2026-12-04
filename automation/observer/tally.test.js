const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveLeagues } = require('./leagues');
const { newTally, applyCards, actionable } = require('./tally');

const bundesliga = resolveLeagues('bundesliga')[0];

// A round where every match is 1-1 (HT 0-0): no stake option hits. `special` = { 'ARS-NOT': { ht:[0,0], ft:[4,0] } } overrides a match.
function card(league, week, { leagueId = '100', special = {} } = {}, order = week) {
  const rows = [];
  for (let i = 0; i < league.teams.length; i += 2) {
    const home = league.teams[i];
    const away = league.teams[i + 1];
    rows.push({ home, away, ht: [0, 0], ft: [1, 1], ...(special[`${home}-${away}`] || {}) });
  }
  return { leagueId, week, rows, complete: true, order };
}
function season(league, { from = 1, leagueId = '100', special = {}, skip = [], orderBase = 0 } = {}) {
  const cards = [];
  for (let week = from; week <= league.weeks; week += 1) if (!skip.includes(week)) cards.push(card(league, week, { leagueId, special: special[week] || {} }, orderBase + week));
  return cards;
}
const first = bundesliga.teams[0];
const second = bundesliga.teams[1];
const key = `${first}-${second}`;

test('a clean season: an option that never hit is missed once, an option that hit is not carried', () => {
  const tally = newTally(bundesliga);
  const { events } = applyCards(tally, bundesliga, season(bundesliga, { special: { 12: { [key]: { ht: [1, 0], ft: [1, 1] } } } }));
  assert.ok(events.some((event) => event.type === 'season-counted'));
  assert.equal(tally.teams[first].missed['HTFT_1X'], undefined);   // led 1-0 at half-time and drew 1-1 in week 12: a hit, not missed
  assert.equal(tally.teams[second].missed['HTFT_1X'], 1);   // the away side trailed at half-time: for IT the option did not happen
});

test('missed seasons add up while the chain is clean, and a hit resets only that option', () => {
  const tally = newTally(bundesliga);
  applyCards(tally, bundesliga, season(bundesliga, { leagueId: '100' }));
  applyCards(tally, bundesliga, season(bundesliga, { leagueId: '101', orderBase: 100 }));
  assert.equal(tally.season, 2);
  assert.equal(tally.teams[first].missed['HTFT_1X'], 2);
  applyCards(tally, bundesliga, season(bundesliga, { leagueId: '102', orderBase: 200, special: { 7: { [key]: { ht: [1, 0], ft: [1, 1] } } } }));
  assert.equal(tally.teams[first].missed['HTFT_1X'], undefined);   // hit in season 3: back to zero
  assert.equal(tally.teams[second].missed['HTFT_1X'], 3);
});

test('nothing is recorded until week 1 of a season is seen; a season with a missing week does not count', () => {
  const waiting = newTally(bundesliga);
  const result = applyCards(waiting, bundesliga, season(bundesliga, { from: 5 }));
  assert.equal(result.added, 0, 'weeks 5-38 are ignored: the season was not seen from week 1');
  assert.equal(waiting.season, 0);
  assert.ok(result.events.every((event) => event.type === 'waiting'));
  const gappy = newTally(bundesliga);
  applyCards(gappy, bundesliga, season(bundesliga, { skip: [20] }));
  assert.deepEqual(gappy.teams[first].missed, {});
});

test('after waiting, the next week 1 starts recording, and only from then on', () => {
  const tally = newTally(bundesliga);
  applyCards(tally, bundesliga, season(bundesliga, { from: 30, leagueId: 'OLD' }));
  assert.equal(tally.season, 0);
  const result = applyCards(tally, bundesliga, [card(bundesliga, 1, { leagueId: 'NEW' }, 100), card(bundesliga, 2, { leagueId: 'NEW' }, 101)]);
  assert.equal(result.added, 2);
  assert.equal(tally.season, 1);
  assert.equal(tally.current.partial, false);
});

test('an uncounted season in the middle breaks the chain: the next clean season starts again at 1', () => {
  const tally = newTally(bundesliga);
  applyCards(tally, bundesliga, season(bundesliga, { leagueId: '100' }));
  applyCards(tally, bundesliga, season(bundesliga, { leagueId: '101', skip: [9], orderBase: 100 }));
  applyCards(tally, bundesliga, season(bundesliga, { leagueId: '102', orderBase: 200 }));
  assert.equal(tally.teams[first].missed['HTFT_1X'], 1);
});

test('the same card read twice is skipped, and the tally survives a save and reload', () => {
  const tally = newTally(bundesliga);
  const cards = season(bundesliga).slice(0, 10);
  assert.equal(applyCards(tally, bundesliga, cards).added, 10);
  const reloaded = JSON.parse(JSON.stringify(tally));
  assert.equal(applyCards(reloaded, bundesliga, cards).added, 0);
  assert.equal(reloaded.lastWeek, 10);
});

test('a new league id with a higher week does NOT start a season: only week 1 does', () => {
  const tally = newTally(bundesliga);
  applyCards(tally, bundesliga, season(bundesliga, { leagueId: '100' }).slice(0, 3));
  const result = applyCards(tally, bundesliga, [card(bundesliga, 8, { leagueId: '200' }, 50)]);
  assert.equal(result.added, 0);
  assert.equal(tally.season, 1);
  const next = applyCards(tally, bundesliga, [card(bundesliga, 1, { leagueId: '200' }, 60)]);
  assert.equal(next.added, 1);
  assert.equal(tally.season, 2);
});

test('actionable = missed enough seasons AND not yet shown up in the season being played', () => {
  const tally = newTally(bundesliga);
  applyCards(tally, bundesliga, season(bundesliga, { leagueId: '100' }));
  applyCards(tally, bundesliga, season(bundesliga, { leagueId: '101', orderBase: 100 }));
  applyCards(tally, bundesliga, [card(bundesliga, 1, { leagueId: '102', special: { [key]: { ht: [1, 0], ft: [1, 1] } } }, 200)]);   // season 3 begins, a 4-0 already shows up
  const list = actionable(tally, bundesliga, { minMissed: 2 });
  assert.ok(list.some((item) => item.team === second && item.optionId === 'HTFT_1X'));
  assert.ok(!list.some((item) => item.team === first && item.optionId === 'HTFT_1X'), 'the first team already hit it in season 3');
  assert.equal(list[0].weeksLeft, 33);
});

