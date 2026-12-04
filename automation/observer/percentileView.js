// SEE THE PERCENTILES (HT/FT 1X only): every team's percentile and how many seasons its signal needs (2 below 20, otherwise 3).
// Reads percentiles.json (downloaded by `bash run.sh pull-odds`) and writes percentiles.csv (open it in a spreadsheet).
const fs = require('node:fs');
const path = require('node:path');
const { resolveLeagues } = require('./leagues');
const { ruleFor, bandLabel } = require('./rulesEngine');

const round1 = (value) => Math.round(value * 10) / 10;

function rowsFrom(stored) {
  const rows = [];
  for (const [leagueKey, entry] of Object.entries(stored?.leagues || {})) {
    const [league] = resolveLeagues(leagueKey);
    for (const [team, options] of Object.entries(entry.percentiles || {})) {
      if (Number.isFinite(options.HTFT_1X)) rows.push({ league: leagueKey, team, teamName: league?.names?.[team] || team, percentile: options.HTFT_1X });
    }
  }
  return rows;
}

function report({ dir, rules, team = null }) {
  const stored = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'percentiles.json'), 'utf8')); } catch (error) { return null; } })();
  if (!stored) return ['No percentiles are saved on this computer yet. Run:  bash run.sh pull-odds'];
  const rows = rowsFrom(stored).map((row) => ({ ...row, rule: ruleFor(row.percentile, rules) }));
  if (!rows.length) return ['The saved percentiles have no HT/FT 1X values: the odds collector has not finished a season of odds yet.'];
  const lines = [`HT/FT 1X PERCENTILES saved here (downloaded ${stored.pulledAt || '?'}): ${rows.length} teams`];
  const wanted = team ? rows.filter((row) => row.team === team.toUpperCase()) : rows;
  const order = [...wanted].sort((a, b) => a.league.localeCompare(b.league) || a.percentile - b.percentile);
  let current = null;
  for (const row of order) {
    if (row.league !== current) { current = row.league; lines.push('', `${current.toUpperCase()}  (lowest percentile first)`); }
    lines.push(`  ${row.team.padEnd(4)} ${row.teamName.padEnd(22)} ${String(round1(row.percentile)).padStart(7)}   ${bandLabel(row.rule.band, rules).padEnd(12)} -> ${row.rule.seasons} seasons`);
  }
  const low = rows.filter((row) => row.rule.band === 0).length;
  lines.push('', `${low} of ${rows.length} teams are ${bandLabel(0, rules)} (signal after ${rules.lowSeasons} seasons missed); the other ${rows.length - low} need ${rules.seasons}.`);
  const csv = ['league,team,team_name,percentile,seasons_needed'].concat(rows.sort((a, b) => a.league.localeCompare(b.league) || a.percentile - b.percentile).map((row) => [row.league, row.team, `"${row.teamName}"`, round1(row.percentile), row.rule.seasons].join(','))).join('\n');
  fs.writeFileSync(path.join(dir, 'percentiles.csv'), `${csv}\n`);
  lines.push(`Also saved as a spreadsheet file: ${path.join(dir, 'percentiles.csv')}`);
  return lines;
}

module.exports = { report, rowsFrom };
