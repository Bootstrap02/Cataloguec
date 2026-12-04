const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { report, bandOf, rangeOf } = require('./percentileView');
const { ruleFor } = require('./rulesEngine');
const rules = JSON.parse(fs.readFileSync(path.join(__dirname, 'rules-of-engagement', 'rules.json'), 'utf8'));

test('the viewer uses exactly the same bands as the real rule, for the default scheme and for the old flat one', () => {
  const flat = { ...rules, firstBandUpTo: 16, firstBandWidth: 8, bandGrowth: 1 };
  for (const p of [3, 16, 16.5, 17, 20, 20.4, 24, 25, 38, 38.1, 40, 41, 69, 120.4, 121, 122, 400, 2260, 10000]) {
    assert.equal(bandOf(p, rules), ruleFor(p, rules).band, `percentile ${p}`);
    assert.equal(bandOf(p, flat), ruleFor(p, flat).band, `flat percentile ${p}`);
  }
  assert.deepEqual([0, 1].map((b) => rangeOf(b, rules)), ['0-20', '20+'], 'the two-season rule: 20 and below, and everything above 20');
  assert.deepEqual([0, 1, 2, 3].map((b) => rangeOf(b, { ...rules, firstBandWidth: 18, bandGrowth: 1.7 })), ['0-20', '20-38', '38-69', '69-121'], 'the growing bands are still a setting');
  assert.deepEqual([0, 1, 2].map((b) => rangeOf(b, flat)), ['0-16', '16-24', '24-32']);
});

test('the report counts team-options per band, compares the schemes, writes a CSV, and can show one team', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-'));
  const percentiles = { BVB: { HTFT_1X: 30 }, BMU: { HTFT_1X: 12 }, FRA: { HTFT_1X: 20 }, LEV: { HTFT_1X: 100 } };
  fs.writeFileSync(path.join(dir, 'percentiles.json'), JSON.stringify({ pulledAt: 'now', leagues: { bundesliga: { cycleId: 'c1', completedAt: 'x', percentiles } } }));
  const text = report({ dir, rules }).join('\n');
  assert.match(text, /4 team x option percentiles/);
  assert.match(text, /band 0\s+0-20\s+needs 2\s+season\(s\): 2/, '12 and 20 are band 0');
  assert.match(text, /band 1\s+20\+\s+needs 3\s+season\(s\): 2/, '30 and 100 are above 20');
  assert.doesNotMatch(text, /band 2 /);
  assert.match(text, /HOW MUCH CAN SIGNAL IN ONE DAY/);
  const csv = fs.readFileSync(path.join(dir, 'percentiles.csv'), 'utf8');
  assert.match(csv, /^league,team,team_name,option_id,option,percentile,range,seasons_needed/);
  assert.match(csv, /bundesliga,BVB,"Borussia Dortmund",HTFT_1X,.*,30,20\+,3/);
  const one = report({ dir, rules, team: 'bvb' }).join('\n');
  assert.match(one, /BVB: every option/);
  assert.match(one, /range 20\+ -> 3 seasons/);
  assert.match(report({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'pv-')), rules }).join('\n'), /No percentiles are saved/);
});
