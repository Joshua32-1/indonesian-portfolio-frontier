/**
 * forwardTest.js
 * Turns the two data files into everything the walk-forward page shows: each stream
 * scored under one set of rules, its benchmarks, the readings of the four hypotheses
 * written down before the test began, and where the return came from.
 *
 * Pure JS — no React, no I/O.
 */

import { buildReturnsPanel } from './returnsPanel.js';
import {
  buildTrackerSeries,
  buildIHSGSeries,
  equalWeightStream,
  seriesMetrics,
  sinceInceptionReturn,
} from './portfolioIndex.js';
import { activeReturns, averageCorrelation, testBest, testMean } from './inference.js';

/**
 * The slice the dashboard has opened on since before the first result. Not picked for its return.
 * `start: null` is the original test; a later test is named by its inception date.
 */
export const DEFAULT_SETUP = {
  start: null, signal: 'analyst', base: 'max-sharpe', methodology: 'bl', prior: 'cap', tau: 0.03, kappa: 0,
};

/** The scoring rules the page opens on: after costs, and on fills someone could have got. */
export const DEFAULT_RULES = { frequency: 'weekly', net: true, fill: 'next' };

/** A stream's own start date, or null when it belongs to the original test. */
const ownStart = stream => stream.inception ?? null;

/** How each choice is read from a stream. Streams without a `signal` used analyst targets. */
const READ = {
  signal: p => p.signal ?? 'analyst',
  methodology: p => p.methodology,
  prior: p => p.prior,
  tau: p => p.tau,
  kappa: p => p.kappa ?? 0,
  base: p => p.base ?? String(p.id).split('@')[0],
};

/** Every test in the record, oldest first: null for the original one, then inception dates. */
export const testsIn = streams => [...new Set(streams.map(ownStart))].sort((a, b) => (a ?? '').localeCompare(b ?? ''));

/** The values each choice can take in one test. */
export function choicesIn(streams, start) {
  const own = streams.filter(p => ownStart(p) === start);
  return Object.fromEntries(Object.entries(READ).map(([key, read]) =>
    [key, [...new Set(own.map(read))].filter(v => v != null)]));
}

/** `setup` moved to another test. A choice that test does not offer goes back to its default. */
export function moveToTest(streams, setup, start) {
  const next = { ...setup, start };
  for (const [key, offered] of Object.entries(choicesIn(streams, start))) {
    if (!offered.includes(next[key])) next[key] = offered.includes(DEFAULT_SETUP[key]) ? DEFAULT_SETUP[key] : offered[0];
  }
  return next;
}

/** The day a test is judged: one year after it started, fixed in FORWARD-TEST.md before it began. */
export const verdictDate = start => `${Number(start.slice(0, 4)) + 1}${start.slice(4)}`;

/** Everything that depends only on the data files, and not on what the reader has selected. */
export function openForwardTest(snapshot, portfolios) {
  const streams = portfolios.portfolios ?? [];
  const held = [...new Set(
    streams.flatMap(p => (p.rebalances ?? []).flatMap(r => Object.keys(r.weights ?? {}))),
  )];
  const assets = snapshot.assets ?? [];
  const index = snapshot.benchmark?.priceHistory ?? null;
  const panel = buildReturnsPanel(assets, index, portfolios.inception, held);

  // The same panel on closes that leave dividends out, which is how IHSG itself is quoted.
  // Snapshots from before 2026-12 have no raw close; the page then says so in words.
  const hasClose = assets.length > 0 && assets.every(a => a.priceHistory?.close?.length);
  const pricePanel = panel && hasClose
    ? buildReturnsPanel(
        assets.map(a => ({ ...a, priceHistory: { ...a.priceHistory, adjClose: a.priceHistory.close } })),
        index, portfolios.inception, held)
    : null;

  return {
    streams,
    panel,
    pricePanel,
    tickers: panel?.tickers ?? held,
    inception: portfolios.inception,
    startOf: stream => stream.inception ?? portfolios.inception,
    riskFree: { archive: portfolios.riskFreeRateSeries ?? null, latest: portfolios.riskFreeRate ?? 0.0575 },
  };
}

/** Finds a stream by its settings; PERT has no prior or τ, so those are ignored for it. */
export function findStream(streams, setup) {
  const keys = setup.methodology === 'pert' ? ['signal', 'methodology', 'kappa', 'base'] : Object.keys(READ);
  return streams.find(p => ownStart(p) === (setup.start ?? null) && keys.every(key => READ[key](p) === setup[key])) ?? null;
}

/**
 * Scores every stream that started on `start`, plus the two benchmarks over the same days.
 * @returns {{ start: string, rows: { stream, series, metrics }[], ihsg: { series, metrics },
 *             equal: { series, metrics } }|null}  null until the group has two bars of record
 */
export function scoreGroup(test, start, rules) {
  const { panel, riskFree } = test;
  const ihsgSeries = buildIHSGSeries(panel, start);
  const group = test.streams.filter(p => test.startOf(p) === start && p.rebalances?.length);
  if (!ihsgSeries.length || !group.length) return null;

  const measure = (series, benchmark) => seriesMetrics(series, benchmark, riskFree.archive, riskFree.latest);
  const rows = group.map(stream => {
    const series = buildTrackerSeries(stream, panel, start, rules);
    return { stream, series, metrics: measure(series, ihsgSeries) };
  });
  const equalSeries = buildTrackerSeries(equalWeightStream(test.tickers, group[0]), panel, start, rules);
  return {
    start,
    rows,
    ihsg: { series: ihsgSeries, metrics: measure(ihsgSeries, null) },
    equal: { series: equalSeries, metrics: measure(equalSeries, ihsgSeries) },
  };
}

/** One stream's total return under any rules, without scoring its whole group. */
export function returnUnder(test, stream, rules) {
  return sinceInceptionReturn(buildTrackerSeries(stream, test.panel, test.startOf(stream), rules));
}

/** Lowest, middle and highest index level across the group on every day. */
export function spreadByDay(rows) {
  if (!rows.length) return [];
  return rows[0].series.map((_, t) => {
    const levels = rows.map(r => r.series[t].value).sort((a, b) => a - b);
    const mid = levels.length >> 1;
    return {
      low: levels[0],
      median: levels.length % 2 ? levels[mid] : (levels[mid - 1] + levels[mid]) / 2,
      high: levels[levels.length - 1],
    };
  });
}

/** Total return over each calendar month (the first and last may be partial). */
export function monthlyReturns(series) {
  const months = new Map();
  for (const row of series.slice(1)) {
    const key = row.date.slice(0, 7);
    months.set(key, (months.get(key) ?? 0) + row.rp);
  }
  return [...months].map(([month, logReturn]) => ({ month, value: Math.exp(logReturn) - 1 }));
}

/** Drawdown from the running peak, one value per bar (≤ 0). */
export function drawdowns(series) {
  let peak = -Infinity;
  return series.map(({ value }) => {
    peak = Math.max(peak, value);
    return value / peak - 1;
  });
}

/**
 * Splits a stream's total return into steps that start at IHSG's and add up exactly:
 * dividends IHSG leaves out, the choice of these stocks, and how the optimizer weighted them.
 * Without raw closes the first two are reported together.
 */
export function returnSteps(test, group, row, rules) {
  const ihsg = group.ihsg.metrics.totalReturn;
  const equal = group.equal.metrics.totalReturn;
  const total = row.metrics.totalReturn;
  const steps = [];
  if (test.pricePanel) {
    const priceOnly = sinceInceptionReturn(
      buildTrackerSeries(equalWeightStream(test.tickers, row.stream), test.pricePanel, group.start, rules));
    steps.push({ id: 'dividends', value: equal - priceOnly });
    steps.push({ id: 'universe', value: priceOnly - ihsg });
  } else {
    steps.push({ id: 'universe', value: equal - ihsg });
  }
  steps.push({ id: 'weights', value: total - equal });
  return { from: ihsg, steps, to: total };
}

/**
 * H2 looks at IHSG's first fall of more than 5%. This finds it: the peak it fell from,
 * the day it first passed −5%, and the bar it is judged to (its recovery, or the latest bar).
 */
export function firstSelloff(series, threshold = -0.05) {
  const falls = drawdowns(series);
  const breach = falls.findIndex(d => d < threshold);
  if (breach < 0) return null;
  let peak = breach;
  while (falls[peak] < 0) peak--;
  let end = breach;
  while (end + 1 < falls.length && falls[end + 1] < 0) end++;
  let trough = breach;
  for (let i = breach; i <= end; i++) if (falls[i] < falls[trough]) trough = i;
  return { peak, breach, trough, end, depth: falls[trough], recovered: end + 1 < falls.length };
}

/** Deepest fall within a window of bars, measured from the highest point inside it. */
function depthWithin(series, from, to) {
  return Math.min(...drawdowns(series.slice(from, to + 1)));
}

/**
 * Where each hypothesis in FORWARD-TEST.md stands today, on the group it was written for.
 * H3 needs the analyst targets that were current at inception, so it waits for its date.
 */
export function hypothesisReadings(group, setup) {
  const at = new Map(group.rows.map(r => [r.stream.id, r]));
  const sharpe = r => r.metrics.sharpe ?? -Infinity;
  const market = group.ihsg.metrics.sharpe ?? 0;
  const ahead = group.rows.filter(r => sharpe(r) > market).length;
  const best = group.rows.reduce((a, b) => (sharpe(b) > sharpe(a) ? b : a));

  const selloff = firstSelloff(group.ihsg.series);
  let tail = null;
  if (selloff) {
    const limit = 0.7 * selloff.depth;
    const depth = base => {
      const row = group.rows.find(r => r.stream === findStream([r.stream], { ...setup, base }));
      return row ? depthWithin(row.series, selloff.peak, selloff.end) : null;
    };
    const depths = { 'tail-35': depth('tail-35'), 'tail-50': depth('tail-50') };
    const known = Object.values(depths).filter(d => d != null);
    tail = {
      ...depths,
      limit,
      market: selloff.depth,
      trough: group.ihsg.series[selloff.trough].date,
      recovered: selloff.recovered,
      met: known.length === 2 && known.every(d => d >= limit),
    };
  }

  // Each Black-Litterman stream against the PERT stream with the same variant and κ.
  const pairs = group.rows
    .filter(r => r.stream.methodology === 'bl')
    .map(r => [r, at.get(r.stream.id.replace(/@bl-[a-z]+-t\d+/, '@pert'))])
    .filter(([, pert]) => pert);
  return {
    H1: { met: ahead > 0, ahead, of: group.rows.length, best: best.stream, bestSharpe: sharpe(best), market },
    H2: tail,
    H4: { met: pairs.some(([bl, pert]) => sharpe(bl) > sharpe(pert)),
          ahead: pairs.filter(([bl, pert]) => sharpe(bl) > sharpe(pert)).length, of: pairs.length },
  };
}

/**
 * The second test's two predictions: Max Sharpe on the market-cap prior, with analyst targets
 * against each of the other sources of expected return. Null without all three.
 */
export function signalReadings(group) {
  const sharpe = signal => {
    const stream = findStream(group.rows.map(r => r.stream), { ...DEFAULT_SETUP, start: group.start, signal });
    return group.rows.find(r => r.stream === stream)?.metrics.sharpe ?? null;
  };
  const readings = { analyst: sharpe('analyst'), trailing1y: sharpe('trailing1y'), both: sharpe('both') };
  return Object.values(readings).some(s => s == null) ? null : readings;
}

const benchmarksOf = group => ({ ihsg: group.ihsg.series, equal: group.equal.series });

/** One stream against each benchmark: { ihsg, equal }, each a testMean result. */
export function ownEvidence(group, row) {
  const test = benchmark => testMean(activeReturns(row.series, benchmark));
  const { ihsg, equal } = benchmarksOf(group);
  return { ihsg: test(ihsg), equal: test(equal) };
}

/**
 * The whole group against each benchmark: its average stream, its best one after correcting
 * for having picked it, and how closely the streams move together. About 0.2 s for 300
 * streams, so call it after the page has painted.
 */
export function averageEvidence(group) {
  return Object.fromEntries(Object.entries(benchmarksOf(group)).map(([name, benchmark]) => {
    const all = group.rows.map(r => activeReturns(r.series, benchmark));
    const mean = all[0].map((_, i) => all.reduce((s, x) => s + x[i], 0) / all.length);
    return [name, { average: testMean(mean), best: testBest(all), correlation: averageCorrelation(all) }];
  }));
}
