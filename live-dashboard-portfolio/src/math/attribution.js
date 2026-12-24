/**
 * attribution.js
 * Carino-linked return attribution + ex-post risk contribution for live forward-test portfolios.
 * Pure JS — no React, no I/O.
 */

import { scheduleOf, walkStream } from './portfolioIndex.js';

/** Carino's per-period linking factor, ln(1+r)/r, with its limit of 1 at r = 0. */
const carino = r => (Math.abs(r) > 1e-12 ? Math.log(1 + r) / r : 1);

/**
 * Per-asset return and risk attribution for one stream, under the same scoring options as
 * its index series. Contributions are of SIMPLE returns, so with `costContrib` they add up
 * exactly to the series' total return.
 *
 * @param {object} portfolio  see walkStream in portfolioIndex.js
 * @param {import('./returnsPanel.js').ReturnsPanel} panel
 * @param {string} inception
 * @param {import('./portfolioIndex.js').ScoringOptions} [opts]
 *
 * @returns {{
 *   rows: Array<{ ticker, avgWeight, returnContrib, returnShare, riskContrib }>,
 *   weightRows: Array<{ date: string, [ticker: string]: number }>,  target weights in %, one row per rebalance
 *   costContrib: number,  what trading cost took off the total (≤ 0; 0 when gross)
 *   totalReturn: number,
 *   order: string[],      tickers by average weight, largest first
 * }}
 */
export function buildLiveAttribution(portfolio, panel, inception, opts = {}) {
  const weightRows = scheduleOf(portfolio, opts.frequency).map(r => ({
    date: r.effective,
    ...Object.fromEntries(Object.entries(r.weights ?? {}).map(([t, w]) => [t, +(w * 100).toFixed(2)])),
  }));

  const n = panel?.tickers.length ?? 0;
  const contrib = [];               // per bar: Float64Array of held weight × return
  const grossRets = [], costRets = [];
  const weightSum = new Float64Array(n);
  walkStream(portfolio, panel, inception, opts, ({ t, held, gross, cost }) => {
    const r = panel.rets[t];
    contrib.push(Float64Array.from(held, (w, k) => w * r[k]));
    grossRets.push(gross);
    costRets.push(-cost * (1 + gross));
    for (let k = 0; k < n; k++) weightSum[k] += held[k];
  });

  const bars = contrib.length;
  if (!bars) return { rows: [], weightRows, costContrib: 0, totalReturn: 0, order: [] };

  const netRets = grossRets.map((g, i) => g + costRets[i]);
  const totalReturn = netRets.reduce((v, r) => v * (1 + r), 1) - 1;
  const K = carino(totalReturn);
  const link = netRets.map(r => carino(r) / K);

  // Risk is attributed on gross returns: a trading cost is not a source of variance to hold.
  const mean = grossRets.reduce((s, r) => s + r, 0) / bars;
  const variance = grossRets.reduce((s, r) => s + (r - mean) ** 2, 0);

  const rows = panel.tickers.map((ticker, k) => {
    let returnContrib = 0, covariance = 0;
    for (let i = 0; i < bars; i++) {
      returnContrib += link[i] * contrib[i][k];
      covariance += contrib[i][k] * (grossRets[i] - mean);
    }
    return {
      ticker,
      avgWeight: weightSum[k] / bars,
      returnContrib,
      returnShare: totalReturn !== 0 ? returnContrib / totalReturn : 0,
      riskContrib: variance > 0 ? covariance / variance : 0,
    };
  }).sort((a, b) => b.returnContrib - a.returnContrib);

  return {
    rows,
    weightRows,
    costContrib: costRets.reduce((s, c, i) => s + link[i] * c, 0),
    totalReturn,
    order: [...rows].sort((a, b) => b.avgWeight - a.avgWeight).map(r => r.ticker),
  };
}
