/**
 * Checks the live tracker's scoring, attribution and statistics.
 * Run after any change under src/math/:  node scripts/validate-tracker.mjs   (no network)
 */
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { isDeepStrictEqual } from 'util';
import { buildReturnsPanel } from '../src/math/returnsPanel.js';
import * as index from '../src/math/portfolioIndex.js';
import { buildLiveAttribution } from '../src/math/attribution.js';
import { COST, halfSpreadBps } from '../src/math/transactionCosts.js';
import * as stats from '../src/math/inference.js';
import * as forward from '../src/math/forwardTest.js';
import { packRecord, unpackRecord } from '../src/liveRecord.js';
import { SECOND_TEST_CONFIGS, buildSecondTest } from './lib/kappaExpand.mjs';
import { sharpeFromExcess } from '../../portfolio-app/src/math/performance.js';
import { rateAsOf as archiveRateAsOf } from '../../portfolio-app/data/bi-rate.js';

const DATA = join(dirname(fileURLToPath(import.meta.url)), '../data');
const read = name => JSON.parse(readFileSync(join(DATA, name), 'utf8'));

let pass = 0, fail = 0;
function check(label, ok, note = '') {
  if (ok) { console.log('  OK:', label); pass++; }
  else { console.warn('FAIL:', label, note); fail++; }
}
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
const last = series => series[series.length - 1].value;

// ── A market small enough to work out by hand ─────────────────────────────────
const dates = ['2026-01-02', '2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08'];
const flat = dates.map(() => 1e12);   // very liquid: half-spread sits on its floor
const asset = (ticker, adjClose, dollarVol = flat) => ({ ticker, priceHistory: { dates, adjClose, dollarVol } });
const assets = [asset('UP', [100, 110, 110, 121, 121]), asset('DOWN', [100, 90, 90, 90, 99])];
const market = { dates, adjClose: [100, 100, 102, 102, 102] };
const panel = buildReturnsPanel(assets, market, dates[0]);
const stream = (...rows) => ({ id: 't', rebalances: rows.map(([effective, weights]) => ({ effective, weights })) });
const score = (s, opts) => index.buildTrackerSeries(s, panel, dates[0], opts);

console.log('\n─── Return arithmetic ───────────────────────────────────────');
const half = stream([dates[0], { UP: 0.5, DOWN: 0.5 }]);
check('+10% and −10% at half weight each is exactly 0% (log weighting would say −0.5%)',
  near(score(half)[1].value, 100, 1e-4), score(half)[1].value);
check('a one-stock portfolio reproduces its price', near(last(score(stream([dates[0], { UP: 1 }]))), 121, 1e-4));
check('IHSG series reproduces the index', near(last(index.buildIHSGSeries(panel, dates[0])), 102, 1e-4));
check('uninvested weight earns nothing', near(last(score(stream([dates[0], { UP: 0.5 }]))), 105 * 1.05, 1e-2));

console.log('\n─── Rebalance timing ────────────────────────────────────────');
const swap = stream([dates[0], { UP: 1 }], ['2026-01-07', { DOWN: 1 }]);
check('protocol fill: new weights earn the bar of their effective date',
  near(last(score(swap, { fill: 'prior' })), 110 * 1.1, 1e-3));      // DOWN: 0% then +10%
check('strict fill: the old holding earns that bar, the new one starts after it',
  near(last(score(swap, { fill: 'next' })), 121 * 1.1, 1e-3));       // UP +10%, then DOWN +10%
const sunday = stream([dates[0], { UP: 1 }], ['2026-01-04', { DOWN: 1 }]);
check('a weekend date takes effect on the next bar (protocol) …', near(score(sunday)[1].value, 90, 1e-4));
check('… and fills at that bar\'s close (strict)', near(score(sunday, { fill: 'next' })[1].value, 110, 1e-4));
check('strict holdings drift between rebalances (buy and hold)',
  near(last(score(half, { fill: 'next' })), 100 * (0.5 * 1.21 + 0.5 * 0.99), 1e-3));
check('the level never resets on a rebalance', score(swap).every((r, i, a) => i === 0 || r.value / a[i - 1].value < 1.2));

console.log('\n─── Costs ───────────────────────────────────────────────────');
const buy = (COST.halfSpreadFloorBps + COST.feeBuyBps) / 1e4, sell = (COST.halfSpreadFloorBps + COST.feeSellBps) / 1e4;
check('deploying from cash costs one buy side', near(score(stream([dates[0], { UP: 1 }]), { net: true })[1].value, 110 * (1 - buy), 1e-3));
check('a full switch costs one sell plus one buy',
  near(last(score(swap, { net: true })) / last(score(swap)), (1 - buy) * (1 - buy - sell), 1e-6));
check('strict fill charges the same switch', near(last(score(swap, { net: true, fill: 'next' })) / last(score(swap, { fill: 'next' })), (1 - buy) * (1 - buy - sell), 1e-6));
check('thin names cost more to trade', halfSpreadBps(1e9) > halfSpreadBps(1e12) && halfSpreadBps(null) === COST.halfSpreadCeilBps);
const ew = index.equalWeightStream(['UP', 'DOWN'], swap);
check('equal weight pays only its deployment under the protocol', near(last(score(ew, { net: true })) / last(score(ew)), 1 - buy, 1e-6));
check('equal weight pays to rebalance under strict fills', last(score(ew, { net: true, fill: 'next' })) / last(score(ew, { fill: 'next' })) < 1 - buy);

// ── The committed record ──────────────────────────────────────────────────────
console.log('\n─── Committed data ──────────────────────────────────────────');
const snapshot = read('live-market-snapshot.json'), portfolios = read('portfolios.json');
const test = forward.openForwardTest(snapshot, portfolios);
const setup = forward.DEFAULT_SETUP;
const headline = forward.findStream(test.streams, setup);
check('the headline stream exists', headline?.id === 'max-sharpe@bl-cap-t03', headline?.id);
const settingsOf = p => ({
  start: p.inception ?? null, signal: p.signal ?? 'analyst', base: p.base, methodology: p.methodology, prior: p.prior, tau: p.tau, kappa: p.kappa ?? 0,
});
check('settings find exactly one stream each', test.streams.every(p => forward.findStream(test.streams, settingsOf(p)) === p));
check('packing the record for the browser loses nothing', isDeepStrictEqual(unpackRecord(packRecord({ snapshot, portfolios })), { snapshot, portfolios }));
check('every weight set sums to 1', test.streams.every(p => (p.rebalances ?? []).every(r =>
  near(Object.values(r.weights).reduce((s, w) => s + w, 0), 1, 0.005))));

/** Second implementation, written from the definition and sharing no code with the first. */
function byHand(portfolio, start) {
  const closes = snapshot.assets.map(a => [a.ticker, new Map(a.priceHistory.dates.map((d, i) => [d, a.priceHistory.adjClose[i]]))]);
  const rows = [...portfolio.rebalances].sort((a, b) => a.effective.localeCompare(b.effective));
  let value = 100;
  const days = test.panel.dates.filter(d => d >= start);
  for (let i = 1; i < days.length; i++) {
    const active = rows.filter(r => r.effective <= days[i]).at(-1) ?? rows[0];
    value *= 1 + closes.reduce((s, [t, px]) => s + (active.weights[t] ?? 0) * (px.get(days[i]) / px.get(days[i - 1]) - 1), 0);
  }
  return value;
}
const started = test.streams.filter(p => p.rebalances?.length && test.startOf(p) === test.inception);
const sample = started.filter((_, i) => i % 37 === 0);
check(`series match a second implementation (${sample.length} streams)`, sample.every(p =>
  near(last(index.buildTrackerSeries(p, test.panel, test.inception)), byHand(p, test.inception), 1e-3)));

for (const rules of [{}, { net: true }, { net: true, fill: 'next' }, { net: true, fill: 'next', frequency: 'monthly' }]) {
  const series = index.buildTrackerSeries(headline, test.panel, test.inception, rules);
  const a = buildLiveAttribution(headline, test.panel, test.inception, rules);
  const total = index.sinceInceptionReturn(series), sum = a.rows.reduce((s, r) => s + r.returnContrib, 0) + a.costContrib;
  check(`attribution adds up to the total return ${JSON.stringify(rules)}`,
    near(sum, a.totalReturn, 1e-12) && near(sum, total, 1e-5) && near(a.rows.reduce((s, r) => s + r.riskContrib, 0), 1, 1e-9),
    `${sum} vs ${total}`);
}
const later = test.panel.dates[Math.floor(test.panel.dates.length / 2)];
const joined = index.buildTrackerSeries({ ...headline, inception: later }, test.panel, test.inception);
check('a stream with its own start date begins at 100 on that date', joined[0].date === later && joined[0].value === 100);

const group = forward.scoreGroup(test, test.inception, forward.DEFAULT_RULES);
const row = group.rows.find(r => r.stream === headline);
const steps = forward.returnSteps(test, group, row, forward.DEFAULT_RULES);
check('return steps add up from IHSG to the stream', near(steps.from + steps.steps.reduce((s, x) => s + x.value, 0), steps.to, 1e-12));
const months = forward.monthlyReturns(row.series);
check('months compound to the total', near(months.reduce((v, m) => v * (1 + m.value), 1) - 1, row.metrics.totalReturn, 1e-5));
const spread = forward.spreadByDay(group.rows);
check('the spread brackets every stream', group.rows.every(r => r.series.every((x, t) => x.value >= spread[t].low && x.value <= spread[t].high)));

console.log('\n─── A second test next to the first ─────────────────────────');
{
  // Real weights under the second test's ids, starting on the rebalance halfway through the record.
  const sunday = headline.rebalances[Math.floor(headline.rebalances.length / 2)].effective;
  const second = buildSecondTest(sunday).map((p, i) => ({
    ...p, rebalances: started[(i * 7) % started.length].rebalances.filter(r => r.effective >= sunday),
  }));
  const both = forward.openForwardTest(snapshot, { ...portfolios, portfolios: [...started, ...second] });
  const everyone = both.streams;
  check('the record holds two tests, the original first', JSON.stringify(forward.testsIn(everyone)) === JSON.stringify([null, sunday]));
  check('settings still find exactly one stream each', everyone.every(p => forward.findStream(everyone, settingsOf(p)) === p));
  const offered = forward.choicesIn(everyone, sunday);
  check('the second test offers its own choices only', offered.signal.length === 3 && offered.methodology.join() === 'bl' && offered.tau.join() === '0.03' && offered.kappa.join() === '0');
  const moved = forward.moveToTest(everyone, { ...setup, methodology: 'pert', prior: 'equal', tau: 0.1, kappa: 0.5, base: 'tail-20' }, sunday);
  check('changing test keeps shared choices and resets the rest', moved.prior === 'equal' && moved.base === 'tail-20' && moved.methodology === 'bl' && moved.tau === 0.03
    && moved.kappa === 0 && forward.findStream(everyone, moved)?.id === 'tail-20@analyst-equal-t03');
  const later = forward.scoreGroup(both, sunday, forward.DEFAULT_RULES), original = forward.scoreGroup(both, both.inception, forward.DEFAULT_RULES);
  check('each test is scored on its own streams and days', later.rows.length === SECOND_TEST_CONFIGS.length * 6 && later.ihsg.series[0].date === both.panel.dates.find(d => d >= sunday)
    && original.rows.length === started.length && original.ihsg.series[0].date === both.inception);
  check('the first test reads the same with the second beside it', JSON.stringify(original.rows.map(r => r.metrics)) === JSON.stringify(group.rows.map(r => r.metrics)));
  const readings = forward.signalReadings(later);
  check('its predictions compare the three sources', readings.trailing1y === later.rows.find(r => r.stream.id === 'max-sharpe@trailing1y-cap-t03').metrics.sharpe
    && forward.signalReadings(original) === null);
  check('a test is judged a year after it starts', forward.verdictDate('2026-06-30') === '2027-06-30' && forward.verdictDate('2026-10-04') === '2027-10-04');
}

console.log('\n─── Mirrored code stays in step with portfolio-app ──────────');
const rets = Array.from({ length: 60 }, (_, i) => Math.sin(i * 1.7) * 0.01 + 0.0004);
check('Sharpe matches performance.js', near(index.calcSharpe(rets.map(Math.log1p), 0.0002), sharpeFromExcess(rets, 0.0002, 252), 1e-9));
const archive = portfolios.riskFreeRateSeries ?? [];
check('dated BI-Rate lookup matches bi-rate.js', ['2015-01-01', '2026-07-01', '2026-08-20', '2030-01-01'].every(d =>
  index.rateAsOf(archive, d) === archiveRateAsOf(archive, d)));

// ── Statistics, on data whose answer is known ─────────────────────────────────
console.log('\n─── Inference ───────────────────────────────────────────────');
let seed = 1;
const uniform = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const normal = () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
const noise = (n, drift = 0) => Array.from({ length: n }, () => drift + 0.006 * normal());

const strong = stats.testMean(noise(250, 0.002));
check('a real edge is found', strong.p < 0.01 && strong.low > 0, JSON.stringify(strong));
const one = noise(120);
check('same record, same p-value', stats.testMean(one).p === stats.testMean(one).p);
const [daily, weekly] = [252, 52].map(perYear => stats.testMean(one, { perYear }));
check('the length of a period scales the yearly figures and nothing else', daily.p === weekly.p
  && ['annual', 'low', 'high'].every(key => near(daily[key] / 252, weekly[key] / 52, 1e-12)) && stats.testMean(one).annual === daily.annual);
const trials = Array.from({ length: 1500 }, () => stats.testMean(noise(120), { draws: 400 }));
const rate = trials.filter(r => r.p < 0.05).length / trials.length;
check('pure luck is called significant about 5% of the time', rate > 0.03 && rate < 0.07, `rate ${rate}`);
check('the interval excludes zero exactly when p < 0.05', trials.every(r => (r.p < 0.05) === (r.low > 0 || r.high < 0)));
check('the interval is centred on the estimate', trials.every(r => near((r.low + r.high) / 2, r.annual, 1e-9)));

const lucky = Array.from({ length: 200 }, () => Array.from({ length: 40 }, () => noise(120)));
const bestRate = lucky.filter(cols => stats.testBest(cols, { draws: 200 }).p < 0.05).length / lucky.length;
const naive = lucky.filter(cols => cols.some(c => stats.testMean(c, { draws: 100 }).p < 0.05)).length / lucky.length;
check('best-of-40 correction holds where testing each one does not', bestRate < 0.10 && naive > 0.6, `${bestRate} vs ${naive}`);
check('copies of one stream correlate at 1', near(stats.averageCorrelation([one, one, one]), 1, 1e-9));
check('independent streams correlate near 0', Math.abs(stats.averageCorrelation(lucky[0])) < 0.05);
check('mismatched dates are refused', (() => { try { stats.activeReturns([1, 2, 3], [1, 2]); return false; } catch { return true; } })());

console.log(`\n═══ Result: ${pass} passed, ${fail} failed ═══`);
process.exit(fail ? 1 : 0);
