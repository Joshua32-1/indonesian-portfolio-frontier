/**
 * liveRecord.js
 * Packs the live test's two data files into one for the browser, and unpacks it again.
 *
 * portfolios.json spells out every ticker in every rebalance of every stream, which is
 * 5.5 MB by December 2026 and grows each week. Packed, a rebalance is a date number and a
 * row of weights in one shared ticker order: about 290 KB gzipped, half of what gzip makes
 * of the original.
 *
 * Pure JS — no React, no I/O.
 */

/** Weights are stored to 4 decimals, so in these units they are whole numbers. */
const UNITS = 10000;

/** @param {{ snapshot: object, portfolios: object }} files  the two files, parsed */
export function packRecord({ snapshot, portfolios }) {
  const { portfolios: streams, ...rest } = portfolios;
  const rebalances = streams.flatMap(p => p.rebalances ?? []);
  const tickers = [...new Set(rebalances.flatMap(r => Object.keys(r.weights)))].sort();
  const dates = [...new Set(rebalances.map(r => r.effective))].sort();
  const at = new Map(dates.map((d, i) => [d, i]));
  const pack = w => (w == null ? null : Number((w * UNITS).toFixed(6)));
  return {
    snapshot,
    portfolios: {
      ...rest,
      tickers,
      dates,
      streams: streams.map(({ rebalances: rows, ...stream }) => [
        stream, (rows ?? []).map(r => [at.get(r.effective), tickers.map(t => pack(r.weights[t]))]),
      ]),
    },
  };
}

/** The inverse: { snapshot, portfolios } in the shape of the original files. */
export function unpackRecord({ snapshot, portfolios: { tickers, dates, streams, ...rest } }) {
  return {
    snapshot,
    portfolios: {
      ...rest,
      portfolios: streams.map(([stream, rows]) => ({
        ...stream,
        rebalances: rows.map(([date, row]) => {
          const weights = {};
          row.forEach((w, i) => { if (w != null) weights[tickers[i]] = w / UNITS; });
          return { effective: dates[date], weights };
        }),
      })),
    },
  };
}
