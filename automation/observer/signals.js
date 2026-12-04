// From the tally (results) and the percentiles (odds) to the list the owner acts on, for ONE league.
//   An option is a SIGNAL when it has missed at least as many completed seasons as its percentile band requires
//   AND it has not shown up yet in the season being played (an option that already showed up this season is not carried at all).
//   The bands (rules-of-engagement/rules.json, built in bands.js): each band is wider than the one before it. Scheme B: percentile 0-20 = 2 seasons, 20-38 = 3, 38-69 = 4, 69-121 = 5, 121-209 = 6 ...
//   One special cap: the big teams' 6-0 (rules.specialCaps) never needs more than 10 seasons, however high its percentile.
// Percentiles come from the odds collector through the backend: { TEAM: { OPTION_ID: percentile } } (the average of the
// highest quarter of the team's odds for that option: 9 of 35 odds in Kings Champions, 10 of 38 in the other leagues).
const { ruleFor } = require('./rulesEngine');
const { actionable } = require('./tally');
const { BY_ID } = require('./options');
const { bandRange } = require('./bands');

function specialCap(rules, leagueKey, team, optionId) {
  for (const cap of rules.specialCaps || []) if (cap.optionId === optionId && (cap.teams?.[leagueKey] || []).includes(team)) return cap;
  return null;
}

function computeSignals({ tally, league, percentiles, rules }) {
  const open = actionable(tally, league, { minMissed: rules.firstBandSeasons });
  const signals = [];
  const waiting = [];
  const noOdds = [];
  for (const item of open) {
    const percentile = percentiles?.[item.team]?.[item.optionId];
    const option = BY_ID[item.optionId];
    const base = { ...item, option: option ? option.label : item.optionId, leagueName: league.name };
    if (!Number.isFinite(percentile)) { noOdds.push(base); continue; }
    const rule = ruleFor(percentile, rules);
    const cap = specialCap(rules, league.key, item.team, item.optionId);
    const needed = cap ? Math.min(rule.seasons, cap.maxSeasons) : rule.seasons;
    const row = {
      ...base, percentile, band: rule.band, bandRange: rule.bandRange, seasons: needed, bandSeasons: rule.bandSeasons,
      special: cap && cap.maxSeasons < rule.seasons ? `special rule: this big team's 6-0 is capped at ${cap.maxSeasons} seasons (its percentile band alone would need ${rule.seasons})` : null,
      stake: rule.stake, base: rule.base, multiplier: rules.multiplier,
    };
    if (item.missed >= needed) signals.push(row); else waiting.push({ ...row, seasonsToGo: needed - item.missed });
  }
  return { signals, waiting, noOdds };
}

function describeSignal(signal) {
  const lines = [
    `${signal.teamName} (${signal.leagueName}): ${signal.option}`,
    `   CONDITION: percentile ${signal.percentile} is in the ${signal.bandRange} range, which needs ${signal.seasons} completed season(s) without it. Missed: ${signal.missed}.`,
    `   Not yet this season; ${signal.weeksLeft} week(s) left.  STAKE TARGET: N${signal.stake} (base N${signal.base} x multiplier ${signal.multiplier}).`,
  ];
  if (signal.special) lines.push(`   (${signal.special})`);
  return lines;
}

module.exports = { computeSignals, describeSignal, bandRange, specialCap };
