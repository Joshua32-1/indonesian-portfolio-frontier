#!/usr/bin/env node
/**
 * survivorship.mjs — how much of a backtest's return comes from picking the stocks today.
 *
 * Runs the same quarterly Max-Sharpe walk twice for every expected-return source:
 *   today   today's LQ45 members, applied to every past date
 *   dated   the LQ45 members as they stood at each rebalance
 * Everything else is shared: prices, rebalance dates, costs, prior, τ, and the rule that a
 * stock needs a year of prices before it can be held. The only difference is hindsight.
 *
 * A quarterly walk can start in any of 13 weeks and one start can flatter or punish a signal by
 * several points a year, so every figure is the average over four starts spread across the
 * quarter. The lowest and highest of the four are kept too.
 *
 * Writes src/survivorship.json, which the Backtest page shows next to its own results.
 *
 *   npm run survivorship          needs public/backtest-history-pit.json (every past member)
 */
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
import { runStrategyBacktest, VIEW_MODES } from '../src/backtestEngine.js';
import { snapshotAsOf } from '../../portfolio-app/data/index-members.js';

const here = dirname(fileURLToPath(import.meta.url));
const load = (...path) => JSON.parse(readFileSync(join(here, ...path), 'utf8'));
const SHIFTS = [0, 3, 7, 10]; // weeks
/** The engine keys a week by its Tuesday. The close it carries is the Friday's. */
const friday = key => new Date(Date.parse(key) + 3 * 86400000).toISOString().slice(0, 10);

if (isMainThread) {
  const dated = load('..', '..', 'portfolio-app', 'data', 'index-members.json');
  const run = universe => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: universe });
    worker.on('message', resolve);
    worker.on('error', reject);
  });
  const [today, past] = await Promise.all([run('today'), run('dated')]);
  const out = {
    _comment: 'Written by scripts/survivorship.mjs. Quarterly, after costs, market-cap prior, tau 0.03. Averages over four rebalance calendars.',
    index: dated.index, membersOn: dated.dates.at(-1), shifts: SHIFTS, window: today.window,
    universes: { today: today.results, dated: past.results },
  };
  writeFileSync(join(here, '..', 'src', 'survivorship.json'), `${JSON.stringify(out, null, 2)}\n`);
} else {
  const data = load('..', 'public', 'backtest-history-pit.json');
  const views = load('..', '..', 'portfolio-app', 'data', 'analyst-views.json');
  let membership = load('..', '..', 'portfolio-app', 'data', 'index-members.json');
  if (workerData === 'today') {
    // Hindsight, written as a membership archive: the newest member list at every date.
    const { members } = snapshotAsOf(membership, membership.dates.at(-1));
    membership = { ...membership, snapshots: membership.dates.map(date => ({ date, members })) };
  }

  const runs = {}; // strategy → one metrics object per start week
  let window = null;
  for (const shift of SHIFTS) {
    const riskCache = new Map(); // the covariances depend on membership and dates, not on the signal
    for (const viewMode of VIEW_MODES) {
      const run = runStrategyBacktest(data, null, {
        priorMode: 'cap', factorConfig: { tau: 0.03 }, frequencies: ['quarterly'], kappa: 0,
        variants: [{ key: 'MaxSharpe', label: 'Max Sharpe', mode: 'avgMuSharpe', tailPenalty: 0 }], kappaSweep: [],
        viewMode, views, membership, riskCache, shift,
      });
      if (!run.ok) throw new Error(`${workerData}/${viewMode}: ${run.warnings.join(' ')}`);
      const { metrics, dates } = run.byFrequency.quarterly;
      (runs[viewMode] ??= []).push(metrics.MaxSharpe);
      if (viewMode === 'off') {
        for (const key of ['EqualWeight', 'IHSG']) (runs[key] ??= []).push(metrics[key]);
        const start = friday(dates[0]);
        window = { start: window?.start < start ? window.start : start, end: window?.end ?? friday(dates.at(-1)) };
      }
    }
    console.log(`${workerData}: start ${SHIFTS.indexOf(shift) + 1} of ${SHIFTS.length} done`);
  }

  const mean = (list, key) => list.reduce((sum, m) => sum + m[key], 0) / list.length;
  const summary = list => ({
    annReturn: +mean(list, 'annReturn').toFixed(4),
    low: +Math.min(...list.map(m => m.annReturn)).toFixed(4),
    high: +Math.max(...list.map(m => m.annReturn)).toFixed(4),
    sharpe: +mean(list, 'sharpe').toFixed(3),
    maxDrawdown: +mean(list, 'maxDrawdown').toFixed(4),
  });
  const { EqualWeight, IHSG, ...signals } = runs;
  const results = {
    maxSharpe: Object.fromEntries(Object.entries(signals).map(([mode, list]) => [mode, summary(list)])),
    EqualWeight: summary(EqualWeight), IHSG: summary(IHSG),
  };
  const show = ([name, m]) => `${workerData.padEnd(6)} ${name.padEnd(12)} ${(m.annReturn * 100).toFixed(1).padStart(6)}%/yr`
    + ` (${(m.low * 100).toFixed(1)} to ${(m.high * 100).toFixed(1)})  Sharpe ${m.sharpe.toFixed(2)}`;
  console.log([...Object.entries(results.maxSharpe), ['equal weight', results.EqualWeight], ['IHSG', results.IHSG]].map(show).join('\n'));
  parentPort.postMessage({ results, window });
}
