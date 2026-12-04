// THE PERCENTILE BANDS, in one place. rulesEngine, signals and percentileView all read the bands from here, so they can never disagree.
//
// A band is a stretch of percentile. Band 0 runs from 0 up to `firstBandUpTo`. Every next band is `bandGrowth` times as wide as the
// one before it, starting from `firstBandWidth`.      (growth 1 = every band the same width, which is the old flat scheme)
//   Scheme B (the default):  firstBandUpTo 20, firstBandWidth 18, bandGrowth 1.7
//   band 0: 0-20   band 1: 20-38   band 2: 38-69   band 3: 69-121   band 4: 121-209   band 5: 209-359 ...
// A percentile exactly on an edge belongs to the LOWER band (20 is band 0, 38 is band 1).
// The edges are rounded to whole numbers so the ranges read cleanly.
// Old rules files that only have `bandWidth` (no `firstBandWidth`) still work: they give the old equal-width bands.

const OPEN_ENDED = 100000;

const widthOf = (rules) => {
  const width = Number(rules.firstBandWidth ?? rules.bandWidth);
  if (!Number.isFinite(width) || width <= 0) throw new Error('rules.json: "firstBandWidth" must be a number above 0');
  return width;
};
const growthOf = (rules) => {
  const growth = Number(rules.bandGrowth ?? 1);
  if (!Number.isFinite(growth) || growth < 1) throw new Error('rules.json: "bandGrowth" must be 1 or more (1 = every band the same width)');
  return growth;
};

// the upper edge of `band` (band 0 -> firstBandUpTo), rounded to a whole number
function bandEdge(band, rules) {
  let edge = Number(rules.firstBandUpTo);
  let width = widthOf(rules);
  const growth = growthOf(rules);
  for (let i = 0; i < band; i += 1) { edge += width; width *= growth; }
  return Math.round(edge);
}

// percentile -> band number
function bandOf(percentile, rules) {
  let band = 0;
  while (percentile > bandEdge(band, rules) && band < 200) band += 1;
  return band;
}

// the range as the owner reads it: band 0 = "0-20", band 1 = "20-38", band 2 = "38-69" ... (above the first number, up to the second)
function bandRange(band, rules) {
  if (band <= 0) return `0-${bandEdge(0, rules)}`;
  const low = bandEdge(band - 1, rules);
  const high = bandEdge(band, rules);
  return high >= OPEN_ENDED ? `${low}+` : `${low}-${high}`;   // a band that reaches 100000 or more is "everything above"
}

// completed seasons without the option that a percentile in `band` needs (the optional rules.maxSeasons caps it; null = no cap)
function seasonsOf(band, rules) {
  const seasons = rules.firstBandSeasons + band * rules.extraSeasonsPerBand;
  return Number.isFinite(rules.maxSeasons) && rules.maxSeasons > 0 ? Math.min(seasons, rules.maxSeasons) : seasons;
}

// a scheme is { firstBandUpTo, firstBandWidth, bandGrowth }: rules with that scheme swapped in (for comparing schemes)
const withScheme = (rules, scheme) => ({ ...rules, ...scheme });

module.exports = { bandEdge, bandOf, bandRange, seasonsOf, withScheme };
