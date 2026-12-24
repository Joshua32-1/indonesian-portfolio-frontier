/**
 * returnSignals.js
 * ─────────────────────────────────────────────────────────────────────────────
 * The return signals that are not analyst targets: a stock's own past year, and the
 * blend of the two. Shared by the backtester and the weekly forward test, so
 * "1-year return" is the same number in both.
 *
 * Pure mathematics module — no React, no I/O.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/**
 * Signals the forward test can run on (optimize.mjs --signal). The backtester has two more
 * modes, none and analyst-else-past-year; see VIEW_MODES in its backtestEngine.js.
 */
export const SIGNALS = ['analyst', 'trailing1y', 'both'];

/** About one quarter of daily returns. With fewer, a mean is noise rather than an estimate. */
export const MIN_TRAILING_OBS = 60;

/** Ω entry for "no opinion on this stock": Black-Litterman leaves it at the prior. */
export const NO_VIEW = 1e12;

const TRADING_DAYS = 252;

/**
 * Expected annual return implied by each stock's trailing daily returns (252 of them, dividends
 * included, since both apps store dividend-adjusted closes).
 *
 * UNITS. `dailyReturns` are LOG returns, while everything downstream wants an annual SIMPLE
 * return: the Sharpe objective subtracts r_f from wᵀμ, and robustObjective turns μ back into a
 * log drift with ln(1+μ) − Σᵢᵢ/2. So this applies exactly the inverse:
 *
 *   m  = mean(daily log returns) × 252
 *   μᵢ = exp(m + Σᵢᵢ/2) − 1
 *
 * Without the ½σ² term μ would be understated most on the most volatile stocks, by about
 * 2.6 points a year at 23% volatility.
 *
 * The mean is equal-weighted although the volatility is decayed. A one-year mean already has a
 * standard error as large as the stock's annual volatility, and decay would cut the sample further.
 *
 * @param {{meta:{dailyReturns:number[]}}[]} assets
 * @param {number[][]} covMatrix  annualized
 * @returns {(number|null)[]} annual simple total return, or null with under MIN_TRAILING_OBS days
 */
export function trailingMeanReturns(assets, covMatrix) {
  return assets.map((asset, i) => {
    const r = asset.meta?.dailyReturns;
    if (!r || r.length < MIN_TRAILING_OBS) return null;
    const mLog = r.reduce((s, v) => s + v, 0) / r.length * TRADING_DAYS;
    const varAnn = Math.max(covMatrix[i][i], 0);
    return Math.exp(mLog + varAnn / 2) - 1;
  });
}

/**
 * Merge several equally trusted views of each stock into one.
 *
 * Two independent views with variance ω carry the same information as a single view at their
 * average with variance ω/2, so this gives the posterior Black-Litterman would reach with the
 * views stacked. Equal trust is deliberate: neither signal has a record here that would justify
 * tilting toward it, and simple averages of forecasts are hard to beat.
 *
 * @param {(number|null)[][]} sources  one vector per signal; null = that signal has no view
 * @param {number[]} omega             variance of a single view, per stock
 * @returns {{ Q: (number|null)[], omega: number[] }} Q is null where no signal has a view
 */
export function averageViews(sources, omega) {
  const Q = [], merged = [];
  omega.forEach((w, i) => {
    const views = sources.map(s => s[i]).filter(q => q != null);
    Q.push(views.length ? views.reduce((s, q) => s + q, 0) / views.length : null);
    merged.push(views.length ? w / views.length : NO_VIEW);
  });
  return { Q, omega: merged };
}
