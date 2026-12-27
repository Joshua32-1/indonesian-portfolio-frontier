/**
 * evidence.js
 * Does a strategy beat equal weight on the same stocks, or could its lead be luck?
 *
 * Pure JS: takes finished runs of runLiveStrategy, returns numbers. The page tests the reader's
 * setup with it, and scripts/survivorship.mjs the runs without hindsight.
 */

import { testMean } from '../../live-dashboard-portfolio/src/math/inference.js';

const WEEKS = 52;
const YEARLY = { net: 'annReturn', gross: 'grossAnnReturn' };

/**
 * One strategy's lead over equal weight, with the live test's bootstrap on weekly returns.
 *
 * The same rules can start in any week of a holding period, and a lucky start is worth points a
 * year. So `runs` holds one run per start week, and the test is on the average of their leads.
 *
 * Weekly leads are differences between LOG returns. Those add up to the difference between two
 * compounded returns, the number the page shows, so the lead and its p-value are about the same
 * thing. Plain returns would credit a volatile portfolio with growth it never had.
 *
 * @param {object[]} runs        runLiveStrategy results: the same setup, one start week each
 * @param {'MaxSharpe'|'Tail'|'MinVar'} key
 * @param {'net'|'gross'} [side] after or before costs
 * @returns {{ value: number, low: number, high: number, p: number }|null} the lead and its 95%
 *   interval, a year (0.02 is two points), and the two-sided p-value; null with too few weeks to test
 */
export function testLead(runs, key, side = 'net') {
  // Every week any of them covers, in date order: the bootstrap resamples stretches of consecutive weeks.
  const weeks = [...new Set(runs.flatMap(r => r.dates.slice(1)))].sort();
  const at = new Map(weeks.map((date, i) => [date, i]));
  const leads = weeks.map(() => 0);
  for (const { dates, curves } of runs) {
    const own = curves[key][side], equal = curves.EqualWeight[side];
    // The runs begin and end up to a quarter apart. This share makes each start week count the same.
    const share = weeks.length / (runs.length * (dates.length - 1));
    for (let t = 1; t < dates.length; t++) {
      leads[at.get(dates[t])] += share * (Math.log(own[t] / own[t - 1]) - Math.log(equal[t] / equal[t - 1]));
    }
  }
  const test = testMean(leads, { perYear: WEEKS });
  if (!test) return null;
  // From a ratio of growth to points a year. It never changes a sign, so the interval still
  // excludes zero exactly when p < 0.05.
  const growth = 1 + runs.reduce((sum, r) => sum + r.metrics.EqualWeight[YEARLY[side]], 0) / runs.length;
  const points = x => growth * Math.expm1(x);
  return { value: points(test.annual), low: points(test.low), high: points(test.high), p: test.p };
}
