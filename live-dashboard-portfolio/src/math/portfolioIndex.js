/**
 * portfolioIndex.js
 * Builds stitched indexed performance series for tracked portfolios.
 *
 * Stitching rule: each portfolio has a rebalances[] array sorted by effective date.
 * Weights apply from their effective date forward; the index level NEVER resets
 * on rebalance — it compounds continuously from inception.
 *
 * Interval: daily adjusted close (IDX trading days only — weekends and holidays
 * have no bar and are not represented in the series).
 */

import { rebalanceCostVector, applyFrequencyToRebalances } from './transactionCosts.js';

/**
 * Returns the weight set active on or before a given ISO date.
 * @param {{ effective: string, weights: Record<string,number> }[]} rebalances - sorted ascending
 * @param {string} barDate — YYYY-MM-DD of the current daily bar
 * @returns {Record<string,number>}
 */
export function weightsAtDate(rebalances, barDate) {
  if (!rebalances?.length) return {};
  let active = rebalances[0].weights;
  for (const r of rebalances) {
    if (r.effective <= barDate) active = r.weights;
    else break;
  }
  return active;
}

/** Rebalance rows in date order, thinned to the requested cadence. */
export function scheduleOf(portfolio, frequency = 'weekly') {
  const sorted = [...(portfolio.rebalances ?? [])].sort((a, b) =>
    a.effective < b.effective ? -1 : 1,
  );
  return applyFrequencyToRebalances(sorted, frequency);
}

/** Index of the rebalance in force on a bar (0 before the first one, as in weightsAtDate). */
function activeIndex(rebalances, barDate) {
  let i = 0;
  while (i + 1 < rebalances.length && rebalances[i + 1].effective <= barDate) i++;
  return i;
}

/**
 * @typedef {object} ScoringOptions
 * @property {'weekly'|'monthly'|'quarterly'} [frequency]  the stored rebalances are weekly;
 *   monthly/quarterly apply only the first one in each period and hold it
 * @property {boolean} [net]  charge IDX turnover cost when a target changes, plus the one-time
 *   deployment from cash at inception (trailing-63 ADV from dollarVol[]; absent → flat per side)
 * @property {'prior'|'next'} [fill]
 *   'prior' — the documented forward-test protocol. Weights dated Sunday earn Monday's whole
 *             bar, i.e. they fill at Friday's close, and the target is held daily.
 *   'next'  — the strict version, which someone could really have traded. Orders fill at the
 *             close of the first bar on or after the effective date, holdings then drift with
 *             prices, and cost is charged on the drifted → target trade.
 */

/**
 * Walks one stream bar by bar, reporting what it held, earned and paid. The index series
 * and the attribution are both read off this one walk, so they cannot disagree.
 *
 * The return on a bar is the weighted sum of SIMPLE stock returns, which is what a basket
 * earns. (Until 2026-12 this summed weighted LOG returns, always the smaller number, and
 * understated the streams by about 2 points a half-year; see the scoring log in
 * FORWARD-TEST.md.)
 *
 * @param {{ rebalances: { effective: string, weights: Record<string,number> }[], inception?: string }} portfolio
 *        `inception` on the stream overrides the shared one (streams that joined later)
 * @param {import('./returnsPanel.js').ReturnsPanel} panel
 * @param {string} inception  ISO date; the walk starts on the first bar on or after it
 * @param {ScoringOptions} opts
 * @param {(bar: { t: number, held: Float64Array, gross: number, cost: number }) => void} onBar
 * @returns {number}  the base bar's index in panel.dates, or -1 when there is nothing to score
 */
export function walkStream(portfolio, panel, inception, opts, onBar) {
  const { frequency = 'weekly', net = false, fill = 'prior' } = opts ?? {};
  const rebalances = scheduleOf(portfolio, frequency);
  const start = portfolio.inception ?? inception;
  const t0 = panel ? panel.dates.findIndex(d => d >= start) : -1;
  if (!rebalances.length || t0 < 0 || panel.dates.length - t0 < 2) return -1;

  const { dates, rets, toVector, advAt } = panel;
  const n = panel.tickers.length;
  const cash = new Float64Array(n);
  const costOf = (to, from, bar) => (net ? rebalanceCostVector(to, from, advAt(bar)) : 0);

  // Under the protocol the first target is already in place on the base bar and its
  // deployment cost lands on the first return bar, like the backtester's period 0.
  const strict = fill === 'next';
  let active = strict ? -1 : activeIndex(rebalances, dates[t0]);
  let held = strict ? cash : toVector(rebalances[active].weights);

  for (let t = t0 + 1; t < dates.length; t++) {
    const tradeBar = strict ? t - 1 : t;
    let cost = !strict && t === t0 + 1 ? costOf(held, cash, tradeBar) : 0;

    const next = activeIndex(rebalances, dates[tradeBar]);
    if (next !== active) {
      const target = toVector(rebalances[next].weights);
      cost += costOf(target, held, tradeBar);
      held = target;
      active = next;
    }

    const r = rets[t];
    let gross = 0;
    for (let k = 0; k < n; k++) gross += held[k] * r[k];
    onBar({ t, held, gross, cost });

    if (strict) {
      const drifted = new Float64Array(n);
      for (let k = 0; k < n; k++) drifted[k] = held[k] * (1 + r[k]) / (1 + gross);
      held = drifted;
    }
  }
  return t0;
}

/**
 * Stitched index series (base 100 on the first bar >= inception) for one portfolio.
 *
 * @param {object} portfolio  see walkStream
 * @param {import('./returnsPanel.js').ReturnsPanel} panel
 * @param {string} inception
 * @param {ScoringOptions} [opts]
 * @returns {{ date: string, value: number, rp: number }[]}  `rp` is the bar's log return,
 *          net of cost when `net`
 */
export function buildTrackerSeries(portfolio, panel, inception, opts = {}) {
  const series = [];
  let level = 100;
  const t0 = walkStream(portfolio, panel, inception, opts, ({ t, gross, cost }) => {
    const growth = (1 + gross) * (1 - cost);
    level *= growth;
    series.push({ date: panel.dates[t], value: +level.toFixed(4), rp: Math.log(growth) });
  });
  return t0 < 0 ? [] : [{ date: panel.dates[t0], value: 100, rp: 0 }, ...series];
}

/**
 * A no-skill benchmark on the same universe: every name at 1/n, on the same rebalance
 * dates as the stream it is compared with, so both are scored under one set of rules.
 * What a stream earns above this is stock weighting; what this earns above IHSG is
 * nothing more than the choice of universe.
 *
 * @param {string[]} tickers
 * @param {{ rebalances: { effective: string }[], inception?: string }} like  stream whose dates to copy
 */
export function equalWeightStream(tickers, like) {
  const weights = Object.fromEntries(tickers.map(t => [t, 1 / tickers.length]));
  return {
    id: 'EW',
    label: 'Equal weight',
    ...(like.inception ? { inception: like.inception } : {}),
    rebalances: (like.rebalances ?? []).map(r => ({ effective: r.effective, weights })),
  };
}

/**
 * The IHSG index series (base 100 on the first bar >= inception), on the panel's trading days.
 * ^JKSE is a PRICE index: it leaves out dividends, which the streams' adjusted closes include.
 *
 * @param {import('./returnsPanel.js').ReturnsPanel} panel
 * @param {string} inception
 * @returns {{ date: string, value: number, rp: number }[]}
 */
export function buildIHSGSeries(panel, inception) {
  const t0 = panel ? panel.dates.findIndex(d => d >= inception) : -1;
  if (t0 < 0 || panel.dates.length - t0 < 2) return [];
  let level = 100;
  return panel.dates.slice(t0).map((date, i) => {
    const growth = i === 0 ? 1 : 1 + panel.index[t0 + i];
    level *= growth;
    return { date, value: +level.toFixed(4), rp: Math.log(growth) };
  });
}

/**
 * Since-inception return from an indexed series.
 * @param {{ date: string, value: number }[]} series
 * @returns {number|null} — decimal (0.12 = +12%)
 */
export function sinceInceptionReturn(series) {
  if (!series?.length) return null;
  const first = series[0].value;
  const last = series[series.length - 1].value;
  if (!first) return null;
  return last / first - 1;
}

// ── Forward-test metric helpers ────────────────────────────────────────────────

/**
 * Extracts daily log-returns from a series produced by buildTrackerSeries or
 * buildIHSGSeries. Drops the base row (rp=0 sentinel) so the length equals
 * the number of return observations, not the number of price bars.
 */
export function extractDailyReturns(series) {
  return series.slice(1).map(r => r.rp);
}

/**
 * Annualized CAGR from first to last index value.
 * nDays = number of trading-day return observations (series.length - 1).
 * @returns {number|null}  decimal (0.12 = +12%)
 */
export function calcAnnualizedReturn(series, dpy = 252) {
  if (!series || series.length < 2) return null;
  const first = series[0].value;
  const last  = series[series.length - 1].value;
  if (!first || first <= 0) return null;
  const nDays = series.length - 1;
  return Math.pow(last / first, dpy / nDays) - 1;
}

/**
 * Annualized volatility: population std dev × √dpy.
 * Uses population variance (÷n) to match the optimizer's theta-decay convention.
 * @returns {number|null}
 */
export function calcAnnualizedVol(dailyLogReturns, dpy = 252) {
  const n = dailyLogReturns.length;
  if (n < 2) return null;
  const mean = dailyLogReturns.reduce((s, r) => s + r, 0) / n;
  const variance = dailyLogReturns.reduce((s, r) => s + (r - mean) ** 2, 0) / n;
  return Math.sqrt(variance) * Math.sqrt(dpy);
}

/**
 * Maximum drawdown from peak to trough, expressed as a negative fraction.
 * e.g. −0.15 means the portfolio fell 15% from its high-water mark.
 * @returns {number|null}  always <= 0
 */
export function calcMaxDrawdown(series) {
  if (!series || series.length < 2) return null;
  let peak = series[0].value;
  let maxDD = 0;
  for (const { value } of series) {
    if (value > peak) peak = value;
    const dd = (value - peak) / peak;
    if (dd < maxDD) maxDD = dd;
  }
  return maxDD;
}

/**
 * The BI-Rate in effect ON `isoDate` — the most recent decision at-or-before it, never a
 * later one. Dates before the archive begins fall back to its oldest rate.
 *
 * MIRROR of rateAsOf in portfolio-app/data/bi-rate.js, local for the same reason calcSharpe
 * is (this app's Vercel build root cannot import across the repo). KEEP IN SYNC.
 *
 * @param {{effective: string, rate: number}[]} archive  any order
 * @param {string} isoDate
 * @returns {number|null}  null only when the archive is empty
 */
export function rateAsOf(archive, isoDate) {
  const asc = (archive ?? [])
    .filter(r => r && typeof r.effective === 'string' && Number.isFinite(r.rate))
    .slice()
    .sort((a, b) => (a.effective < b.effective ? -1 : a.effective > b.effective ? 1 : 0));
  if (!asc.length) return null;

  let lo = 0, hi = asc.length - 1, idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (asc[mid].effective <= isoDate) { idx = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return idx >= 0 ? asc[idx].rate : asc[0].rate;
}

/**
 * Per-period risk-free rates for a dated return series — the point-in-time r_f the live
 * forward test scores each day at.
 *
 * The forward test appends a row every trading day and will run for years across several
 * BI decisions. Dividing the whole history by ONE rate would retroactively re-score every
 * past day the next time BI moves, so each day is charged the rate that was actually in
 * effect on it. With no archive this returns a scalar and the behaviour is identical to
 * the old constant-rate form.
 *
 * @param {string[]} dates                        ISO dates aligned to the return series
 * @param {{effective: string, rate: number}[]|null} archive
 * @param {number} fallbackAnnual                 used when the archive is absent/empty
 * @param {number} dpy
 * @returns {number|number[]}  per-period rate(s), ready for calcSharpe
 */
export function perPeriodRiskFree(dates, archive, fallbackAnnual, dpy = 252) {
  const toPeriod = (annual) => Math.pow(1 + (annual ?? 0), 1 / dpy) - 1;
  if (!Array.isArray(archive) || !archive.length || !Array.isArray(dates) || !dates.length) {
    return toPeriod(fallbackAnnual);
  }
  return dates.map(d => toPeriod(rateAsOf(archive, d) ?? fallbackAnnual));
}

/**
 * Annualized Sharpe from PER-PERIOD excess returns:
 *
 *     e_t  = r_t − rf_t
 *     Sharpe = mean(e_t) / std(e_t) × √252
 *
 * MIRROR of sharpeFromExcess in portfolio-app/src/math/performance.js — kept local
 * because this app's Vercel build root is live-dashboard-portfolio/ and cannot import
 * across the repo (CLAUDE.md: shared data contracts, not shared code). KEEP IN SYNC:
 * a divergence makes the forward test and the backtest quietly incomparable, which is
 * the one comparison both exist to support. See that file for why this replaced
 * (annReturn − rf)/annVol — in short, the old form structurally cannot express an r_f
 * that moves inside the window, and is not the Sharpe ratio as defined.
 *
 * `dailyLogReturns` are converted to SIMPLE returns first: subtracting a simple rf from
 * a log return mixes conventions and shifts the mean by ≈σ²/2.
 *
 * @param {number[]} dailyLogReturns  the `rp` series (the portfolio's own log returns)
 * @param {number|number[]} rfPeriod  PER-PERIOD rate — scalar, or one per return (see
 *                                    perPeriodRiskFree). An array shorter than the return
 *                                    series holds its last value.
 * @param {number} dpy
 * @returns {number|null}
 */
export function calcSharpe(dailyLogReturns, rfPeriod, dpy = 252) {
  if (!Array.isArray(dailyLogReturns) || dailyLogReturns.length < 2) return null;
  const dated = Array.isArray(rfPeriod);
  const rfAt = (i) => (dated ? (rfPeriod[i] ?? rfPeriod[rfPeriod.length - 1] ?? 0) : (rfPeriod ?? 0));
  const excess = dailyLogReturns.map((r, i) => (Math.exp(r) - 1) - rfAt(i));
  const n = excess.length;
  const m = excess.reduce((s, v) => s + v, 0) / n;
  // Sample (n−1), matching portfolio-app/src/math/performance.js.
  const sd = Math.sqrt(Math.max(0, excess.reduce((s, x) => s + (x - m) * (x - m), 0) / (n - 1)));
  if (!(sd > 0) || !isFinite(sd)) return null;
  return (m / sd) * Math.sqrt(dpy);
}

/**
 * Tracking error: annualized std dev of (rp − rb) daily differences.
 * Caller must pass date-aligned parallel arrays (see App.jsx alignedPortBench).
 * @returns {number|null}
 */
export function calcTrackingError(portfolioLogReturns, benchmarkLogReturns, dpy = 252) {
  const n = Math.min(portfolioLogReturns.length, benchmarkLogReturns.length);
  if (n < 2) return null;
  const diffs = [];
  for (let i = 0; i < n; i++) diffs.push(portfolioLogReturns[i] - benchmarkLogReturns[i]);
  const mean = diffs.reduce((s, d) => s + d, 0) / n;
  const variance = diffs.reduce((s, d) => s + (d - mean) ** 2, 0) / n;
  return Math.sqrt(variance) * Math.sqrt(dpy);
}

/**
 * Information ratio: annualized excess return / tracking error.
 * @returns {number|null}
 */
export function calcInfoRatio(annualizedExcessReturn, trackingError) {
  if (annualizedExcessReturn == null || !trackingError || !isFinite(trackingError)) return null;
  return annualizedExcessReturn / trackingError;
}

/**
 * Every figure in the metrics table for one series, on one definition.
 *
 * @param {{ date: string, value: number, rp: number }[]} series
 * @param {{ date: string, value: number, rp: number }[]|null} benchmark  same dates as `series`;
 *        null for the benchmark's own row (no tracking error or information ratio)
 * @param {{ effective: string, rate: number }[]|null} rfArchive
 * @param {number} rfFallback  annual rate used when the archive is absent
 */
export function seriesMetrics(series, benchmark, rfArchive, rfFallback) {
  const rets = extractDailyReturns(series);
  const annReturn = calcAnnualizedReturn(series);
  const rf = perPeriodRiskFree(series.slice(1).map(r => r.date), rfArchive, rfFallback);
  const trackingError = benchmark ? calcTrackingError(rets, extractDailyReturns(benchmark)) : null;
  const benchReturn = benchmark ? calcAnnualizedReturn(benchmark) : null;
  return {
    totalReturn: sinceInceptionReturn(series),
    annReturn,
    annVol: calcAnnualizedVol(rets),
    sharpe: calcSharpe(rets, rf),
    maxDrawdown: calcMaxDrawdown(series),
    trackingError,
    infoRatio: annReturn != null && benchReturn != null
      ? calcInfoRatio(annReturn - benchReturn, trackingError)
      : null,
  };
}
