// SEE THE PERCENTILES so the band scheme can be chosen with real numbers in front of you.
// Reads percentiles.json (downloaded by `bash run.sh pull-odds`) and prints
//   * how the team x option percentiles spread over the bands of the scheme now in rules.json,
//   * how much of everything could signal within a 12-hour day, for the current scheme and the other schemes worth comparing,
// and writes percentiles.csv (open it in a spreadsheet).   `bash run.sh percentiles ARS` shows one team's options.
const fs = require('node:fs');
const path = require('node:path');
const { BY_ID } = require('./options');
const { resolveLeagues } = require('./leagues');
const { bandOf, bandRange, bandEdge, seasonsOf, withScheme } = require('./bands');

const rangeOf = (band, rules) => bandRange(band, rules);
const round1 = (value) => Math.round(value * 10) / 10;

// schemes worth comparing (start / first width / growth). The current one in rules.json is always shown first.
const COMPARE = [
  { name: 'Old flat bands (16 / 8 / x1)', firstBandUpTo: 16, firstBandWidth: 8, bandGrowth: 1 },
  { name: 'A  (18 / 14 / x1.6)', firstBandUpTo: 18, firstBandWidth: 14, bandGrowth: 1.6 },
  { name: 'B  (20 / 18 / x1.7)', firstBandUpTo: 20, firstBandWidth: 18, bandGrowth: 1.7 },
  { name: 'C  (20 / 20 / x1.8)', firstBandUpTo: 20, firstBandWidth: 20, bandGrowth: 1.8 },
  { name: 'D  (20 / 25 / x1.8)', firstBandUpTo: 20, firstBandWidth: 25, bandGrowth: 1.8 },
];

function rowsFrom(stored) {
  const rows = [];
  for (const [leagueKey, entry] of Object.entries(stored?.leagues || {})) {
    const [league] = resolveLeagues(leagueKey);
    for (const [team, options] of Object.entries(entry.percentiles || {})) {
      for (const [optionId, percentile] of Object.entries(options)) rows.push({ league: leagueKey, team, teamName: league?.names?.[team] || team, optionId, option: BY_ID[optionId]?.label || optionId, percentile });
    }
  }
  return rows;
}

// share of the rows whose band needs `seasons` or fewer seasons
const share = (rows, rules, seasons) => Math.round((100 * rows.filter((row) => seasonsOf(bandOf(row.percentile, rules), rules) <= seasons).length) / rows.length);

function report({ dir, rules, team = null }) {
  const stored = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'percentiles.json'), 'utf8')); } catch (error) { return null; } })();
  if (!stored) return ['No percentiles are saved on this computer yet. Run:  bash run.sh pull-odds'];
  const rows = rowsFrom(stored);
  if (!rows.length) return ['The saved percentiles file is empty: the odds collector has not finished a season of odds yet.'];
  const now = `${rules.firstBandUpTo} / ${rules.firstBandWidth ?? rules.bandWidth} / x${rules.bandGrowth ?? 1}`;
  const lines = [`PERCENTILES saved here: downloaded ${stored.pulledAt || '?'}  (${rows.length} team x option percentiles)`];
  for (const [key, entry] of Object.entries(stored.leagues)) lines.push(`  ${key}: odds cycle ${entry.cycleId}${entry.partial ? ' (PARTIAL: some weeks were missing)' : ''}, finished ${entry.completedAt || '?'}`);
  lines.push(`Band scheme in rules.json now: start / first width / growth = ${now}`);

  if (team) {
    const mine = rows.filter((row) => row.team === team.toUpperCase()).sort((a, b) => a.percentile - b.percentile);
    lines.push('', mine.length ? `${team.toUpperCase()}: every option, lowest percentile first` : `No team with the code ${team.toUpperCase()} in the saved percentiles.`);
    for (const row of mine) { const band = bandOf(row.percentile, rules); lines.push(`  ${row.league.padEnd(9)} ${row.option.padEnd(24)} ${String(round1(row.percentile)).padStart(7)}   range ${rangeOf(band, rules)} -> ${seasonsOf(band, rules)} seasons`); }
    return lines;
  }

  const sorted = rows.map((row) => row.percentile).sort((a, b) => a - b);
  const at = (portion) => round1(sorted[Math.min(sorted.length - 1, Math.floor(portion * sorted.length))]);
  lines.push('', `Spread: lowest ${round1(sorted[0])}, a quarter of them below ${at(0.25)}, median ${at(0.5)}, three quarters below ${at(0.75)}, 90% below ${at(0.9)}, highest ${round1(sorted[sorted.length - 1])}`);

  lines.push('', 'HOW MANY TEAM-OPTIONS FALL IN EACH BAND (and the seasons without it that a signal then needs)');
  const maxBand = 12;   // (the last row, when reached, also counts everything above it)
  for (let band = 0; band <= maxBand; band += 1) {
    if (band > 0 && bandEdge(band - 1, rules) >= 100000) break;   // the band before was 'everything above'
    const n = rows.filter((row) => (band === maxBand ? bandOf(row.percentile, rules) >= maxBand : bandOf(row.percentile, rules) === band)).length;
    lines.push(`  band ${String(band).padEnd(2)} ${`${rangeOf(band, rules)}${band === maxBand ? '+' : ''}`.padEnd(11)} needs ${`${seasonsOf(band, rules)}${band === maxBand ? '+' : ''}`.padEnd(3)} season(s): ${n}`);
  }

  lines.push('', 'HOW MUCH CAN SIGNAL IN ONE DAY? (a season is about 114 minutes, so 12 hours holds 5 to 6 seasons; 8 if you can run 15 hours)');
  lines.push(`  ${'scheme'.padEnd(40)} ${'<=5 seasons'.padStart(11)} ${'<=6'.padStart(5)} ${'<=8'.padStart(5)} ${'<=12'.padStart(6)}`);
  const compared = [{ name: `NOW in rules.json (${now})`, ...{} }, ...COMPARE];
  for (const scheme of compared) {
    const r = scheme.firstBandUpTo === undefined ? rules : withScheme(rules, { firstBandUpTo: scheme.firstBandUpTo, firstBandWidth: scheme.firstBandWidth, bandGrowth: scheme.bandGrowth });
    lines.push(`  ${scheme.name.padEnd(40)} ${`${share(rows, r, 5)}%`.padStart(11)} ${`${share(rows, r, 6)}%`.padStart(5)} ${`${share(rows, r, 8)}%`.padStart(5)} ${`${share(rows, r, 12)}%`.padStart(6)}`);
  }

  const csvPath = path.join(dir, 'percentiles.csv');
  const csv = ['league,team,team_name,option_id,option,percentile,range,seasons_needed']
    .concat(rows.sort((a, b) => a.league.localeCompare(b.league) || a.team.localeCompare(b.team) || a.percentile - b.percentile).map((row) => { const band = bandOf(row.percentile, rules); return [row.league, row.team, `"${row.teamName}"`, row.optionId, `"${row.option}"`, round1(row.percentile), rangeOf(band, rules), seasonsOf(band, rules)].join(','); }));
  fs.writeFileSync(csvPath, `${csv.join('\n')}\n`);
  lines.push('', `Every percentile is also in a spreadsheet file: ${csvPath}`, 'One team:  bash run.sh percentiles ARS      To change the bands: edit "firstBandUpTo", "firstBandWidth" and "bandGrowth" in automation/observer/rules-of-engagement/rules.json');
  return lines;
}

module.exports = { report, rowsFrom, bandOf, rangeOf, seasonsOf, COMPARE };
