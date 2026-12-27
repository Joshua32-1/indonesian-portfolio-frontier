#!/usr/bin/env node
/**
 * survivorship.mjs — how much of a backtest's return comes from picking the stocks today, and
 * whether the optimizer beats equal weight without that help.
 *
 * Runs the Backtest page's quarterly walk twice for every expected-return source:
 *   today   today's LQ45 members, applied to every past date
 *   dated   the LQ45 members as they stood at each rebalance
 * Everything else is shared: prices, rebalance dates, costs, prior, τ, and the rule that a
 * stock needs a year of prices before it can be held. The only difference is hindsight.
 *
 * A quarterly walk can start in any of 13 weeks and one start can flatter or punish a signal by
 * several points a year, so every figure is the average over all 13. The lowest and highest of
 * them are kept too. `lead` is the test against equal weight on the same stocks; see evidence.js.
 *
 * Writes src/survivorship.json, which the Backtest page shows next to its own results.
 *
 *   npm run survivorship          needs public/backtest-history-pit.json (every past member).
 *                                 About two minutes on four cores
 */
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
import { FREQUENCIES, VIEW_MODES, runLiveStrategy } from '../src/backtestEngine.js';
import { testLead } from '../src/evidence.js';
import { snapshotAsOf } from '../../portfolio-app/data/index-members.js';

const here = dirname(fileURLToPath(import.meta.url));
const load = (...path) => JSON.parse(readFileSync(join(here, ...path), 'utf8'));
const STARTS = FREQUENCIES.quarterly.step;
const THREADS = 4;

/** One universe from one start week: a run per expected-return source. */
function walk({ universe, shift }, { data, views, members }) {
  let membership = members;
  if (universe === 'today') {
    // Hindsight, written as a membership archive: the newest member list at every date.
    const newest = snapshotAsOf(members, members.dates.at(-1)).members;
    membership = { ...members, snapshots: members.dates.map(date => ({ date, members: newest })) };
  }
  const riskCache = new Map(); // the covariances depend on membership and dates, not on the signal
  return VIEW_MODES.map(viewMode => {
    const run = runLiveStrategy(data, null, {
      frequency: 'quarterly', priorMode: 'cap', factorConfig: { tau: 0.03 }, viewMode, views, membership, riskCache, shift,
    });
    if (!run.ok) throw new Error(`${universe}/${viewMode}: ${run.warnings.join(' ')}`);
    const { dates, curves, metrics } = run;
    return { universe, viewMode, dates, curves, metrics };
  });
}

if (!isMainThread) {
  const inputs = {
    data: load('..', 'public', 'backtest-history-pit.json'),
    views: load('..', '..', 'portfolio-app', 'data', 'analyst-views.json'),
    members: load('..', '..', 'portfolio-app', 'data', 'index-members.json'),
  };
  for (const task of workerData) parentPort.postMessage(walk(task, inputs));
} else {
  const tasks = ['today', 'dated'].flatMap(universe => Array.from({ length: STARTS }, (_, shift) => ({ universe, shift })));
  const runs = [];
  await Promise.all(Array.from({ length: THREADS }, (_, k) => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: tasks.filter((_, i) => i % THREADS === k) });
    worker.on('message', done => { runs.push(...done); console.log(`${runs.length / VIEW_MODES.length} of ${tasks.length} walks done`); });
    worker.on('error', reject);
    worker.on('exit', resolve);
  })));

  const mean = (list, key) => list.reduce((sum, m) => sum + m[key], 0) / list.length;
  const round = (values, digits) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, +v.toFixed(digits)]));
  function summary(list, key) {
    const metrics = list.map(run => run.metrics[key]);
    const annual = metrics.map(m => m.annReturn);
    return {
      ...round({ annReturn: mean(metrics, 'annReturn'), low: Math.min(...annual), high: Math.max(...annual) }, 4),
      sharpe: +mean(metrics, 'sharpe').toFixed(3),
      maxDrawdown: +mean(metrics, 'maxDrawdown').toFixed(4),
    };
  }
  const tested = (list, key) => ({ ...summary(list, key), lead: round(testLead(list, key), 4) });
  const universes = Object.fromEntries(['today', 'dated'].map(universe => {
    const of = Object.fromEntries(VIEW_MODES.map(mode => [mode, runs.filter(r => r.universe === universe && r.viewMode === mode)]));
    return [universe, {
      maxSharpe: Object.fromEntries(VIEW_MODES.map(mode => [mode, tested(of[mode], 'MaxSharpe')])),
      // These three don't use the signal, so any one source's runs have them.
      MinVar: tested(of.off, 'MinVar'), EqualWeight: summary(of.off, 'EqualWeight'), IHSG: summary(of.off, 'IHSG'),
    }];
  }));

  const { index, dates } = load('..', '..', 'portfolio-app', 'data', 'index-members.json');
  const days = runs.flatMap(r => [r.dates[0], r.dates.at(-1)]).sort();
  writeFileSync(join(here, '..', 'src', 'survivorship.json'), `${JSON.stringify({
    _comment: 'Written by scripts/survivorship.mjs. Quarterly, after costs, market-cap prior, tau 0.03. Averages over every start week.',
    index, membersOn: dates.at(-1), starts: STARTS, window: { start: days[0], end: days.at(-1) }, universes,
  }, null, 2)}\n`);

  const pct = v => `${(v * 100).toFixed(1).padStart(6)}`;
  for (const [universe, { maxSharpe, ...rest }] of Object.entries(universes)) {
    for (const [name, m] of [...Object.entries(maxSharpe), ...Object.entries(rest)]) {
      console.log(`${universe.padEnd(6)} ${name.padEnd(12)} ${pct(m.annReturn)}%/yr (${pct(m.low)} to ${pct(m.high)})  Sharpe ${m.sharpe.toFixed(2).padStart(5)}`
        + (m.lead ? `  over equal weight ${pct(m.lead.value)} points (${pct(m.lead.low)} to ${pct(m.lead.high)}), p = ${m.lead.p.toFixed(3)}` : ''));
    }
  }
}
