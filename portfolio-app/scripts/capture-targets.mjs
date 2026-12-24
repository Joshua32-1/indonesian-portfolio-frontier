/**
 * capture-targets.mjs
 * ─────────────────────────────────────────────────────────────────────────────
 * Saves today's Yahoo analyst targets for every stock the backtest can use, one file a day:
 *
 *   data/target-history/targets-<Jakarta date>.json
 *     { generated, targets: { BBCA: { mean, low, high, analysts, price }, … } }
 *
 * Yahoo only ever shows today's target, so a week that is not saved is lost. The files are the
 * record; import-analyst-views.mjs joins them on after each stock's last Bloomberg target.
 *
 * This is not data/view-history/. That is the live test's own record: the 25 pinned stocks,
 * written by fetch-snapshot.js --forward-test. This one is wider and feeds the backtest alone.
 *
 * A target that is already saved never changes. Running again on the same day only adds the
 * stocks that failed the first time.
 *
 * Usage:  node scripts/capture-targets.mjs
 * ─────────────────────────────────────────────────────────────────────────────
 */

import YahooFinance from 'yahoo-finance2'; // v3 — capitalised class import
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { TARGET_CAPTURE_JK, toBare } from '../data/universe.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'target-history');
const PARALLEL = 4;
const MAX_FAILED = 0.2; // above this share Yahoo is refusing us, and a file would record that as "no analysts"

const yahooFinance = new YahooFinance({ suppressNotices: ['yahooSurvey', 'ripHistorical'] });

const generated = new Date();
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(generated);
const file = join(DIR, `targets-${day}.json`);
const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;

const targets = { ...saved?.targets };
const wanted = TARGET_CAPTURE_JK.filter(t => !targets[toBare(t)]);
const uncovered = [], failed = [];

async function financialData(symbol) {
  const ask = () => yahooFinance.quoteSummary(symbol, { modules: ['financialData'] });
  try {
    return (await ask()).financialData;
  } catch (err) {
    if (/no fundamentals data|not found/i.test(err.message)) return null; // delisted
    await new Promise(done => { setTimeout(done, 1500); });
    return (await ask()).financialData;
  }
}

async function capture(symbol) {
  const ticker = toBare(symbol);
  try {
    const fd = await financialData(symbol);
    if (!(fd?.targetMeanPrice > 0) || !(fd.currentPrice > 0)) { uncovered.push(ticker); return; }
    targets[ticker] = {
      mean: fd.targetMeanPrice, low: fd.targetLowPrice ?? null, high: fd.targetHighPrice ?? null,
      analysts: fd.numberOfAnalystOpinions ?? 0, price: fd.currentPrice,
    };
  } catch (err) {
    failed.push(`${ticker} (${err.message.slice(0, 60)})`);
  }
}

console.log(`Yahoo targets for ${wanted.length} stocks on ${day}`);
const queue = [...wanted];
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (queue.length) await capture(queue.shift());
}));

if (failed.length) console.warn(`Failed: ${failed.join(', ')}`);
if (failed.length > MAX_FAILED * TARGET_CAPTURE_JK.length) {
  console.error('Too many failures, so nothing was saved. Run it again later.');
  process.exit(1);
}

mkdirSync(DIR, { recursive: true });
writeFileSync(file, `${JSON.stringify({
  generated: saved?.generated ?? generated.toISOString(),
  targets: Object.fromEntries(Object.entries(targets).sort(([a], [b]) => a.localeCompare(b))),
})}\n`);
console.log(`${Object.keys(targets).length} saved in ${file}`);
console.log(`No analyst target on Yahoo: ${uncovered.join(', ') || 'none'}`);
