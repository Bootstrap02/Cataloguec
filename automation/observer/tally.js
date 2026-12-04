// THE TALLY: the small running record the recorder carries between runs, one per league.
// It replaces moving the whole match history to and from the backend. Per team it keeps only
//   missed   { OPTION_ID: n }   how many COMPLETED seasons in a row the option has missed (only options with n > 0)
//   pending  [ OPTION_ID ... ]  the options that have NOT shown up yet in the season being played. An option that shows
//                               up is removed for the rest of the season: it no longer matters, so it is not carried.
// A season counts toward "missed" only when it is complete, was seen from week 1 and has no gaps (the same rule as
// charts.js). A season that cannot count does not change the numbers, but a clean season after it starts the count again.
const { OPTIONS, optionsHit } = require('./options');

const OPTION_IDS = OPTIONS.map((option) => option.id);

function newTally(league) {
  return { league: league.key, weeks: league.weeks, season: 0, leagueId: null, lastWeek: 0, current: null, lastCleanSeason: 0, teams: {} };
}

function startSeason(tally, league, card, now) {
  tally.season += 1;
  tally.current = { firstWeek: card.week, partial: card.week > 1, gaps: [], weeks: 0, complete: false, closed: false, startedAt: now().toISOString() };
  for (const team of league.teams) {
    const entry = tally.teams[team] || (tally.teams[team] = { missed: {}, pending: [], sixNil: null });
    entry.pending = [...OPTION_IDS];
  }
}

function finishSeason(tally, now) {
  const season = tally.current;
  if (!season || season.closed) return null;
  season.closed = true;
  season.endedAt = now().toISOString();
  const clean = season.complete && !season.partial && season.gaps.length === 0;
  const closing = { season: tally.season, startedAt: season.startedAt, complete: season.complete, gapWeeks: [...season.gaps] };
  if (!clean) return { type: 'season-not-counted', ...closing, partial: season.partial, gaps: season.gaps.length };
  const chained = tally.lastCleanSeason === tally.season - 1;
  for (const entry of Object.values(tally.teams)) {
    const before = chained ? entry.missed : {};
    const after = {};
    for (const id of entry.pending) after[id] = (before[id] || 0) + 1;   // still pending at the end = missed this season
    entry.missed = after;                                                  // an option that hit goes back to 0 (left out)
  }
  tally.lastCleanSeason = tally.season;
  return { type: 'season-counted', ...closing, chained };
}

// card: { leagueId, week, rows: [{ home, away, ht:[h,a], ft:[h,a] }] }, cards oldest first. Mutates the tally.
function applyCard(tally, league, card, now = () => new Date()) {
  const events = [];
  if (tally.season > 0 && card.leagueId === tally.leagueId && card.week <= tally.lastWeek) return { skipped: true, events };   // already seen
  // Only a season seen from WEEK 1 is recorded at all. Between seasons (or when none has started yet) every round except week 1 is ignored,
  // exactly like the odds collector, which waits for week 1.
  const active = tally.current && !tally.current.closed && !tally.current.partial;
  if (!active && card.week !== 1) return { skipped: true, waiting: true, events: [{ type: 'waiting', week: card.week }] };
  const changedId = tally.season > 0 && tally.leagueId && card.leagueId && card.leagueId !== tally.leagueId;
  if ((tally.season === 0 || card.week <= tally.lastWeek || changedId) && card.week !== 1) return { skipped: true, waiting: true, events: [{ type: 'waiting', week: card.week }] };   // a new season is only ever started at week 1
  if (tally.season === 0 || card.week <= tally.lastWeek || changedId) {
    if (tally.current) { const closed = finishSeason(tally, now); if (closed) events.push(closed); }
    startSeason(tally, league, card, now);
    events.push({ type: 'season-started', season: tally.season, startedAt: tally.current.startedAt, firstWeek: card.week, partial: card.week > 1 });
  } else if (card.week > tally.lastWeek + 1) {
    const missing = Array.from({ length: card.week - tally.lastWeek - 1 }, (_, i) => tally.lastWeek + 1 + i);
    tally.current.gaps.push(...missing);
    events.push({ type: 'gap', season: tally.season, startedAt: tally.current.startedAt, from: missing[0], to: missing[missing.length - 1] });
  }
  tally.lastWeek = card.week;
  tally.leagueId = card.leagueId;
  tally.current.weeks += 1;
  for (const row of card.rows) {
    for (const [team, side] of [[row.home, 'HOME'], [row.away, 'AWAY']]) {
      const entry = tally.teams[team];
      if (!entry || !entry.pending.length) continue;
      const hits = new Set(optionsHit({ ht: row.ht, ft: row.ft }, side));
      if (hits.has('CS_6-0')) entry.sixNil = { count: (entry.sixNil?.count || 0) + 1, season: tally.season, week: card.week };   // kept for the whole day: the 6-0 watch
      if (hits.size) {
        // an option that was still pending and shows up now: a 'hit' event (the paper tracker settles its open signals with these)
        for (const id of entry.pending) if (hits.has(id)) events.push({ type: 'hit', team, optionId: id, season: tally.season, startedAt: tally.current.startedAt, week: card.week });
        entry.pending = entry.pending.filter((id) => !hits.has(id));
      }
    }
  }
  events.push({ type: 'week', season: tally.season, week: card.week, matches: card.rows.length });
  if (card.week >= league.weeks) {
    tally.current.complete = true;
    const closed = finishSeason(tally, now);
    events.push({ type: 'season-complete', season: tally.season });
    if (closed) events.push(closed);
  }
  return { skipped: false, events };
}

// cards in any order; they are applied oldest first
function applyCards(tally, league, cards, now) {
  const ordered = [...cards].filter((card) => card.complete !== false).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const events = [];
  let added = 0;
  for (const card of ordered) {
    const result = applyCard(tally, league, card, now);
    events.push(...result.events);
    if (!result.skipped) added += 1;
  }
  return { added, events };
}

// What can still be acted on: missed for `minMissed` completed seasons AND not yet shown up in the season being played.
function actionable(tally, league, { minMissed = 2 } = {}) {
  const list = [];
  if (!tally.current || tally.current.closed) return list;   // between seasons nothing is "open"
  for (const [team, entry] of Object.entries(tally.teams)) {
    const open = new Set(entry.pending);
    for (const [optionId, missed] of Object.entries(entry.missed)) {
      if (missed >= minMissed && open.has(optionId)) list.push({ league: league.key, team, teamName: league.names?.[team] || team, optionId, missed, weeksLeft: Math.max(0, league.weeks - tally.lastWeek) });
    }
  }
  return list.sort((a, b) => b.missed - a.missed || a.team.localeCompare(b.team));
}

module.exports = { OPTION_IDS, newTally, applyCard, applyCards, finishSeason, actionable };
