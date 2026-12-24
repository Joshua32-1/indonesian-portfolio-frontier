/**
 * fetch-snapshot.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Node.js ESM script (run via: node data/fetch-snapshot.js)
 *
 * Fetches weekly price history and daily returns for IDX tickers plus IHSG,
 * analyst forward targets, dividend yield, and theta-decay volatility estimates.
 * Writes the complete payload to ./live-market-snapshot.json.
 *
 * After changing TICKERS, re-run this script (or `npm run fetch-snapshot`).
 * Industry labels (Yahoo assetProfile.industry) are stored in asset.sector for
 * concentration caps — finer than GICS sector (e.g. Conglomerates vs Railroads).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import YahooFinance from 'yahoo-finance2'; // v3 — capitalised class import
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  computeThetaDecayedVol,
  DEFAULT_VOL_HALF_LIFE,
  VOL_LOOKBACK_DAYS,
} from '../src/math/matrixEngine.js';
import { resolveSectorFromQuoteSummary } from '../src/math/assetSector.js';
import { UNIVERSE_JK, FORWARD_TEST_UNIVERSE_JK } from './universe.js';
import { BI_RATE_FALLBACK } from './bi-rate.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const yahooFinance = new YahooFinance({
  suppressNotices: ['yahooSurvey', 'ripHistorical'],
});

/** IDX market calendar — all snapshot end dates use Jakarta, not local/UTC. */
const JAKARTA_TZ = 'Asia/Jakarta';

// ── Configuration ─────────────────────────────────────────────────────────────

/**
 * Which universe to fetch — see ./universe.js.
 *   default          → UNIVERSE_JK (research; `npm run dev` / `npm run build`)
 *   --forward-test   → FORWARD_TEST_UNIVERSE_JK (pinned production list)
 *
 * The forward-test workflows (weekly-rebalance, refresh-views) run in forward-test
 * mode, so editing UNIVERSE_JK never changes what the live forward test optimizes
 * over. `SNAPSHOT_UNIVERSE=forward-test` is an env equivalent of the flag.
 */
const FORWARD_TEST_MODE =
  process.argv.includes('--forward-test') || process.env.SNAPSHOT_UNIVERSE === 'forward-test';

/** IDX tickers to include in the snapshot — single source of truth in ./universe.js. */
const TICKERS = FORWARD_TEST_MODE ? FORWARD_TEST_UNIVERSE_JK : UNIVERSE_JK;

/** Yahoo Finance quoteSummary modules used per ticker. */
const QUOTE_SUMMARY_MODULES = [
  'financialData',
  'summaryDetail',
  'defaultKeyStatistics',
  'assetProfile',
  'summaryProfile',
];

/**
 * Full history window for the weekly price chart, the correlation date picker and Σ.
 *
 * Yahoo starts every weekly bar on the start date's weekday, except for names listed after it,
 * whose bars start on Monday. So the start has to be a Monday: from Saturday 2011-01-01, most
 * bars close a week later than the ones they are correlated with.
 *
 * The 300 streams that began on 2026-06-30 were built from that Saturday and stay on it, because
 * FORWARD-TEST.md rules out changing a model during its test. Streams added later pass
 * --monday-weeks. The effect is measured in FORWARD-TEST.md, "Known fault: mismatched weeks".
 */
const SATURDAY_WEEKS = FORWARD_TEST_MODE && !process.argv.includes('--monday-weeks');
const FULL_HISTORY = { start: SATURDAY_WEEKS ? '2011-01-01' : '2011-01-03', interval: '1wk' };

/** Jakarta Composite Index (IHSG) — benchmark overlay on correlation chart. */
const BENCHMARK_TICKER = '^JKSE';

/** Theta-decay half-life for volatility weighting (trading days). */
const VOL_HALF_LIFE = DEFAULT_VOL_HALF_LIFE;

/** The BI-Rate archive — the single file r_f is read from. Owned by refresh-bi-rate.js. */
const BI_RATE_ARCHIVE = join(__dirname, 'bi-rate.json');

// ── Utility helpers ───────────────────────────────────────────────────────────

/**
 * Converts adjusted closing prices into decimal daily log-returns (oldest → newest).
 * @param {number[]} prices
 * @returns {number[]}
 */
function toDecimalLogReturns(prices) {
  const returns = [];
  for (let i = 1; i < prices.length; i++) {
    if (prices[i] != null && prices[i - 1] != null && prices[i - 1] > 0) {
      returns.push(+(Math.log(prices[i] / prices[i - 1]).toFixed(6)));
    }
  }
  return returns;
}

/**
 * YYYY-MM-DD on the Jakarta calendar for `refDate`.
 * @param {Date} [refDate]
 * @returns {string}
 */
function jakartaISO(refDate = new Date()) {
  return refDate.toLocaleDateString('en-CA', { timeZone: JAKARTA_TZ });
}

/**
 * Adds calendar days to a YYYY-MM-DD string (UTC-safe; avoids local/UTC drift).
 * @param {string} isoDate
 * @param {number} days
 * @returns {string}
 */
function addCalendarDays(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Weekday in Jakarta: 0 Sun … 6 Sat. */
function jakartaWeekday(refDate = new Date()) {
  const label = refDate.toLocaleDateString('en-US', {
    timeZone: JAKARTA_TZ,
    weekday: 'short',
  });
  return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[label];
}

/**
 * Last completed Friday (YYYY-MM-DD, Jakarta).
 * Yahoo's in-progress weekly bar has null close/adjClose — exclude the open week.
 * @param {Date} [refDate]
 * @returns {string}
 */
function lastCompletedFridayISO(refDate = new Date()) {
  const day = jakartaWeekday(refDate);
  const daysBack = day >= 5 ? day - 5 : day + 2;
  const offset = day === 5 ? 7 : daysBack;
  return addCalendarDays(jakartaISO(refDate), -offset);
}

/** Last completed IDX session (yesterday in Jakarta). */
function lastCompletedTradingDayISO(refDate = new Date()) {
  return addCalendarDays(jakartaISO(refDate), -1);
}

/**
 * Price history via chart(); drops unsettled bars (null close/adjclose).
 * historical() throws on Yahoo's partial-null rows (e.g. corrupted 2026-06-01 IDX bar).
 * @param {string} ticker
 * @param {{ period1: string, period2: string, interval: string }} opts
 * @returns {Promise<Array<{ date: Date, adjClose?: number, close?: number }>>}
 */
async function fetchPriceHistory(ticker, { period1, period2, interval }) {
  const result = await yahooFinance.chart(ticker, { period1, period2, interval });
  const quotes = result.quotes ?? [];
  quotes.sort((a, b) => new Date(a.date) - new Date(b.date));

  return quotes
    .filter(q => q?.date && (q.adjclose != null || q.close != null))
    .map(({ adjclose, ...rest }) => {
      const row = { ...rest };
      if (adjclose != null) row.adjClose = adjclose;
      if (row.close == null && adjclose != null) row.close = adjclose;
      return row;
    });
}

/**
 * Serialises Yahoo weekly history into a compact { dates, adjClose } payload
 * for frontend charting and date-range correlation.
 * @param {Array<{date: Date, adjClose: number}>} history
 * @returns {{ interval: string, dates: string[], adjClose: number[] }}
 */
/** Drops weekly bars dated after `isoEnd` (open week can still have a non-null adjClose). */
function throughDate(history, isoEnd) {
  return history.filter(row => new Date(row.date).toISOString().slice(0, 10) <= isoEnd);
}

function serializePriceHistory(history) {
  const dates = [];
  const adjClose = [];
  for (const row of history) {
    if (row.adjClose == null) continue;
    dates.push(new Date(row.date).toISOString().slice(0, 10));
    adjClose.push(+row.adjClose.toFixed(4));
  }
  return { interval: '1wk', dates, adjClose };
}

/**
 * Resolve r_f by READING THE ARCHIVE — data/bi-rate.json → BI_RATE_FALLBACK literal.
 *
 * This script deliberately does NOT scrape Bank Indonesia. One script owns the archive
 * (data/refresh-bi-rate.js) and everything else reads it, so there is exactly one place a
 * rate can enter the monorepo and no way for two apps to disagree about today's r_f.
 * `npm run dev` refreshes the archive first (see `predev` in package.json), so the dev
 * server always starts from a current rate without this fetch needing network of its own.
 *
 * THE OPTIMIZER USES ONLY THE CURRENT RATE. It has no time dimension — monteCarlo.js
 * samples one-year-ahead scenario returns and sharpeRatio() is a moment ratio over that
 * distribution — so there is no historical step to date a rate to. The archive's dated
 * history exists for the backtest and the live tracker, which do have one.
 *
 * @returns {{ rate: number, effective: string|null, source: string }}
 */
function resolveBIRate() {
  try {
    const archive = JSON.parse(readFileSync(BI_RATE_ARCHIVE, "utf8"));
    if (Number.isFinite(archive.current)) {
      const n = archive.history?.length ?? 0;
      console.log(`  \u2705 BI-Rate ${(archive.current * 100).toFixed(2)}% (effective ${archive.effective}, archive of ${n} decision(s), refreshed ${archive.generated?.slice(0, 10) ?? "unknown"})\n`);
      return { rate: archive.current, effective: archive.effective ?? null, source: "archive" };
    }
    console.warn(`  \u26a0\ufe0f  BI-Rate archive has no usable \`current\``);
  } catch (err) {
    console.warn(`  \u26a0\ufe0f  BI-Rate archive unreadable (${err.message}) — run \`npm run refresh-bi-rate\``);
  }

  console.warn(`  \u2193 using fallback ${(BI_RATE_FALLBACK * 100).toFixed(2)}%\n`);
  return { rate: BI_RATE_FALLBACK, effective: null, source: "fallback" };
}

// ── Main extraction loop ──────────────────────────────────────────────────────

async function buildSnapshot() {
  console.log('🚀  IDX Portfolio Snapshot — Yahoo Finance v3');
  console.log(FORWARD_TEST_MODE
    ? `    universe: FORWARD_TEST_UNIVERSE_JK (pinned, ${TICKERS.length} names)\n`
    : `    universe: UNIVERSE_JK (research, ${TICKERS.length} names) — pass --forward-test for the pinned list\n`);

  console.log('  ↳ Reading BI-Rate archive …');
  const { rate: riskFreeRate, effective: riskFreeRateEffective } = resolveBIRate();

  const now = new Date();
  const weeklyEnd = lastCompletedFridayISO(now);
  const dailyEnd  = lastCompletedTradingDayISO(now);
  const volStart  = addCalendarDays(dailyEnd, -400); // ~1.1 calendar years → ≥252 trading days
  // chart period2 is exclusive-ish; use tomorrow Jakarta so the latest settled bar is included
  const chartEnd  = addCalendarDays(jakartaISO(now), 1);

  const assetProfiles = [];

  for (const ticker of TICKERS) {
    try {
      console.log(`  ↳ Fetching ${ticker} …`);

      // ── 1. Full 5-year weekly history ──────────────────────────────────────
      let rawHistory = await fetchPriceHistory(ticker, {
        period1:  FULL_HISTORY.start,
        period2:  chartEnd,
        interval: FULL_HISTORY.interval,
      });

      rawHistory.sort((a, b) => new Date(a.date) - new Date(b.date));
      rawHistory = throughDate(rawHistory, weeklyEnd);

      // ── 2. Theta-decay daily vol (1-year lookback, recent days weighted higher) ─
      const dailyHistory = await fetchPriceHistory(ticker, {
        period1:  volStart,
        period2:  chartEnd,
        interval: '1d',
      });
      dailyHistory.sort((a, b) => new Date(a.date) - new Date(b.date));
      const dailyPrices = dailyHistory.map(d => d.adjClose).filter(Boolean);
      const dailyReturns = toDecimalLogReturns(dailyPrices).slice(-VOL_LOOKBACK_DAYS);
      const recentDailyVol = computeThetaDecayedVol(dailyReturns, VOL_HALF_LIFE);

      // ── 3. Analyst forward estimates, dividend yield, mcap, liquidity ───
      const summary = await yahooFinance.quoteSummary(ticker, {
        modules: QUOTE_SUMMARY_MODULES,
      });
      const fd = summary.financialData ?? {};
      const sd = summary.summaryDetail ?? {};
      const ks = summary.defaultKeyStatistics ?? {};
      const sector = resolveSectorFromQuoteSummary(summary);

      const currentPrice  = fd.currentPrice ?? sd.regularMarketPrice ?? null;
      const marketCap     = sd.marketCap ?? ks.marketCap ?? null;
      const averageVolume = sd.averageVolume ?? sd.averageVolume10days ?? null;
      const floatShares   = ks.floatShares ?? null;
      const sharesOutstanding = ks.sharesOutstanding ?? null;
      const avgDailyTurnover = (averageVolume != null && currentPrice != null)
        ? averageVolume * currentPrice
        : null;
      const freeFloatPct = (floatShares != null && sharesOutstanding != null && sharesOutstanding > 0)
        ? floatShares / sharesOutstanding
        : null;

      // ── 4. Assemble asset profile ──────────────────────────────────────────
      assetProfiles.push({
        ticker: ticker.replace('.JK', ''),
        name:   summary.assetProfile?.longName ?? summary.price?.longName ?? ticker,
        sector,
        meta: {
          currentPrice,
          dividendYield:  sd.dividendYield  ?? 0,   // decimal yield (e.g. 0.057 = 5.7%)
          marketCap,
          averageVolume,
          floatShares,
          sharesOutstanding,
          avgDailyTurnover,
          freeFloatPct,
          recentDailyVol,
          dailyReturns,
          volHalfLife:    VOL_HALF_LIFE,
        },
        forwardEstimates: {
          lowTarget:     fd.targetLowPrice   ?? null,
          meanTarget:    fd.targetMeanPrice  ?? null,
          highTarget:    fd.targetHighPrice  ?? null,
          totalAnalysts: fd.numberOfAnalystOpinions ?? 0,
        },
        priceHistory: serializePriceHistory(rawHistory),
      });

      console.log(`  ✅ ${ticker} done  (${sector}, θ-vol: ${(recentDailyVol * 100).toFixed(2)}% daily, ${dailyReturns.length}d)\n`);

    } catch (err) {
      console.error(`  ❌ ${ticker} failed:`, err.message, '\n');
    }
  }

  // ── 6. IHSG benchmark history ───────────────────────────────────────────────
  let benchmark = null;
  try {
    console.log('  ↳ Fetching IHSG benchmark (^JKSE) …');
    const rawBench = await fetchPriceHistory(BENCHMARK_TICKER, {
      period1:  FULL_HISTORY.start,
      period2:  chartEnd,
      interval: FULL_HISTORY.interval,
    });
    rawBench.sort((a, b) => new Date(a.date) - new Date(b.date));
    const benchHistory = throughDate(rawBench, weeklyEnd);
    benchmark = {
      ticker:       'IHSG',
      yahooTicker:  BENCHMARK_TICKER,
      priceHistory: serializePriceHistory(benchHistory),
    };
    console.log(`  ✅ IHSG done  (${benchmark.priceHistory.dates.length} weekly bars)\n`);
  } catch (err) {
    console.error('  ❌ IHSG benchmark failed:', err.message, '\n');
  }

  // ── 7. Write snapshot ──────────────────────────────────────────────────────
  const snapshot = {
    generated:    new Date().toISOString(),
    description:  'IDX Large-Cap Live Snapshot — fetched from Yahoo Finance v3',
    riskFreeRate,          // BI-Rate — read from the bi-rate.json archive (see resolveBIRate)
    riskFreeRateEffective, // BI decision date behind that rate; null when the literal fallback was used
    historyRange: { start: FULL_HISTORY.start, end: weeklyEnd, interval: '1wk' },
    benchmark,
    assets:       assetProfiles,
  };

  const outPath = join(__dirname, 'live-market-snapshot.json');
  const payload = JSON.stringify(snapshot, null, 2);
  writeFileSync(outPath, payload);
  console.log(`\n📦  Snapshot written → ${outPath}`);
  console.log(`    ${assetProfiles.length} assets\n`);

  // Point-in-time view history: keep one TRIMMED dated copy per week so the analyst
  // targets (forwardEstimates) accumulate a true history. This is the only
  // non-reconstructible input a future full-strategy (analyst-view) walk-forward needs
  // — prices for any past date come from backtest-history.json, so we store only the
  // views + the slowly-varying fundamentals (caps, dividend yield, rf), ~5–10 KB.
  // Keyed by the snapshot's weekly-data end date — exactly one file per week.
  // Write-once: a later fetch in the same week must NOT replace the earlier
  // capture, or the archived views drift toward newer analyst targets and
  // contaminate a future κ-replay with look-ahead.
  //
  // FORWARD-TEST MODE ONLY. This archive is forward-test provenance, so it must
  // cover exactly the pinned universe. A research fetch (a changed UNIVERSE_JK)
  // would otherwise claim the week's write-once slot with the wrong ticker set and
  // lock the real capture out — see universe.js.
  if (!FORWARD_TEST_MODE) {
    console.log('🗄️   Research fetch — skipping the point-in-time view capture (forward-test mode only)\n');
    return;
  }

  const viewSnapshot = {
    asOf:         weeklyEnd || new Date().toISOString().slice(0, 10),
    generated:    snapshot.generated,
    riskFreeRate,
    assets: assetProfiles.map(a => ({
      ticker:            a.ticker,
      currentPrice:      a.meta?.currentPrice ?? null,
      dividendYield:     a.meta?.dividendYield ?? 0,
      marketCap:         a.meta?.marketCap ?? null,
      sharesOutstanding: a.meta?.sharesOutstanding ?? null,
      forwardEstimates:  a.forwardEstimates,
    })),
  };
  const viewDir = join(__dirname, 'view-history');
  mkdirSync(viewDir, { recursive: true });
  const viewPath = join(viewDir, `views-${viewSnapshot.asOf}.json`);
  if (existsSync(viewPath)) {
    console.log(`🗄️   View capture for ${viewSnapshot.asOf} already exists — keeping the earlier point-in-time capture\n`);
  } else {
    writeFileSync(viewPath, JSON.stringify(viewSnapshot));
    console.log(`🗄️   Captured point-in-time analyst views → ${viewPath}\n`);
  }
}

buildSnapshot().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
