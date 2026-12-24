/**
 * returnsPanel.js
 * One aligned table of simple daily returns that every stream, the equal-weight
 * basket and the index are all priced from.
 *
 * Building it once matters for two reasons. Correctness: every series sits on the
 * same trading days, so a difference between two of them is never a calendar
 * artefact. Speed: scoring all the streams becomes a dot product per bar instead of
 * re-aligning 25 price histories per stream.
 *
 * Pure JS — no React, no I/O.
 */

import { alignPriceSeries } from './priceAlign.js';
import { trailingADV } from './transactionCosts.js';

/** Reserved column id for the index inside the aligned rows; no IDX ticker contains '^'. */
const INDEX_ID = '^index';

/**
 * @typedef {object} ReturnsPanel
 * @property {string[]} dates    common trading days >= inception, ascending
 * @property {string[]} tickers  column order of every vector below
 * @property {Float64Array[]} rets  rets[t][k] = simple return of ticker k from bar t-1 to t (rets[0] is zeros)
 * @property {Float64Array} index   simple index returns on the same bars (index[0] = 0)
 * @property {(weights: Record<string,number>) => Float64Array} toVector  ticker-keyed weights → column order
 * @property {(t: number) => (number|null)[]} advAt  trailing average daily value (IDR) known at bar t
 */

/**
 * @param {Array<{ ticker: string, priceHistory: { dates: string[], adjClose: number[], dollarVol?: number[] } }>} assets
 * @param {{ dates: string[], adjClose: number[] }} indexHistory
 * @param {string} inception  ISO date; the first bar is the first common day on or after it
 * @param {string[]} [tickers]  restrict to these names (default: every asset supplied)
 * @returns {ReturnsPanel|null}  null when fewer than two common bars exist
 */
export function buildReturnsPanel(assets, indexHistory, inception, tickers = null) {
  const wanted = tickers ? new Set(tickers) : null;
  const used = (assets ?? []).filter(a => !wanted || wanted.has(a.ticker));
  if (!used.length || !indexHistory?.dates?.length) return null;

  const rows = alignPriceSeries([
    { id: INDEX_ID, history: indexHistory },
    ...used.map(a => ({ id: a.ticker, history: a.priceHistory })),
  ]).filter(row => row.date >= inception);
  if (rows.length < 2) return null;

  const names = used.map(a => a.ticker);
  const column = new Map(names.map((t, k) => [t, k]));
  const change = (id, t) => {
    const p0 = rows[t - 1][id], p1 = rows[t][id];
    return p0 > 0 && p1 > 0 ? p1 / p0 - 1 : 0;
  };

  const rets = rows.map((_, t) => {
    const r = new Float64Array(names.length);
    if (t > 0) names.forEach((id, k) => { r[k] = change(id, t); });
    return r;
  });
  const index = Float64Array.from(rows, (_, t) => (t > 0 ? change(INDEX_ID, t) : 0));

  // Weight maps are immutable once stored, so each converts to a vector only once.
  const vectors = new WeakMap();
  const toVector = (weights) => {
    let v = vectors.get(weights);
    if (!v) {
      v = new Float64Array(names.length);
      for (const [ticker, w] of Object.entries(weights)) {
        const k = column.get(ticker);
        if (k !== undefined) v[k] = w;   // a name with no prices is held as idle cash
      }
      vectors.set(weights, v);
    }
    return v;
  };

  const advCache = new Map();
  const advAt = (t) => {
    if (!advCache.has(t)) {
      advCache.set(t, used.map(a => trailingADV(a.priceHistory, rows[t].date)));
    }
    return advCache.get(t);
  };

  return { dates: rows.map(r => r.date), tickers: names, rets, index, toVector, advAt };
}
