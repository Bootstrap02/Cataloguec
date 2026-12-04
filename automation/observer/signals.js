// From the tally (results) and the percentiles (odds) to the list the owner acts on, for ONE league. Only the HT/FT 1X option exists.
//   A SIGNAL = the option has missed enough COMPLETED seasons in a row AND has not shown up yet in the season being played.
//   Enough = 3 seasons, or 2 when the option's percentile is below 20 (rules-of-engagement/rules.json).
// Percentiles come from the odds collector through the backend: { TEAM: { OPTION_ID: percentile } } (the average of the highest quarter
// of the team's odds for that option: 9 of 35 odds in Kings Champions, 10 of 38 in the other leagues).
const { ruleFor, bandLabel } = require('./rulesEngine');
const { actionable } = require('./tally');
const { BY_ID } = require('./options');

function computeSignals({ tally, league, percentiles, rules }) {
  const open = actionable(tally, league, { minMissed: Math.min(rules.lowSeasons, rules.seasons) });
  const signals = [];
  const waiting = [];
  const noOdds = [];
  for (const item of open) {
    const percentile = percentiles?.[item.team]?.[item.optionId];
    const option = BY_ID[item.optionId];
    const base = { ...item, option: option ? option.label : item.optionId, leagueName: league.name };
    if (!Number.isFinite(percentile)) { noOdds.push(base); continue; }
    const rule = ruleFor(percentile, rules);
    const row = { ...base, percentile, band: rule.band, bandRange: bandLabel(rule.band, rules), seasons: rule.seasons };
    if (item.missed >= rule.seasons) signals.push(row); else waiting.push({ ...row, seasonsToGo: rule.seasons - item.missed });
  }
  return { signals, waiting, noOdds };
}

function describeSignal(signal) {
  return [
    `${signal.teamName} (${signal.leagueName}): ${signal.option}`,
    `   CONDITION: percentile ${signal.percentile} is ${signal.bandRange}, which needs ${signal.seasons} completed season(s) without it. Missed: ${signal.missed}.`,
    `   Not yet this season; ${signal.weeksLeft} week(s) left.`,
  ];
}

module.exports = { computeSignals, describeSignal };
