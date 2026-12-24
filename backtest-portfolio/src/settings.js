/** The Backtest page's choices, and how a set of them becomes one run of the engine. */

import { ANALYST_MODES, DEFAULT_WINDOW_START } from './backtestEngine.js';

export const STRATEGIES = [
  { id: 'MaxSharpe', name: 'Max Sharpe', color: '#338ced' },
  { id: 'MinVar', name: 'Min variance', color: '#e76624' },
  { id: 'Tail-0.1', name: 'Tail-aware 0.10', color: '#00a888', lambda: 0.1 },
  { id: 'Tail-0.25', name: 'Tail-aware 0.25', color: '#d28e05', lambda: 0.25 },
  { id: 'Tail-0.35', name: 'Tail-aware 0.35', color: '#e24d8b', lambda: 0.35 },
  { id: 'Tail-0.5', name: 'Tail-aware 0.50', color: '#0aac23', lambda: 0.5 },
];
export const strategyOf = id => STRATEGIES.find(s => s.id === id);
/** A run holds at most one tail-aware book, filed under 'Tail' whatever its λ. */
export const resultKey = id => (strategyOf(id).lambda ? 'Tail' : id);

/** Where each stock's expected return comes from: the engine's VIEW_MODES. */
export const SIGNALS = [
  { id: 'analyst', name: 'Analyst targets', phrase: 'on analyst targets' },
  { id: 'sample', name: '1-year return', phrase: 'on the past-year return' },
  { id: 'both', name: 'Analysts + 1-year', phrase: 'on analyst targets and the past-year return' },
  { id: 'hybrid', name: 'Analysts, else 1-year', phrase: 'on analyst targets, or the past-year return where there are none' },
  { id: 'off', name: 'Prior only', phrase: 'on the prior alone' },
];
export const signalOf = id => SIGNALS.find(s => s.id === id);

export const PRIORS = [
  { id: 'cap', name: 'Market cap' },
  { id: 'shrunk', name: 'Half and half' },
  { id: 'equal', name: 'Equal weight' },
  { id: 'none', name: 'No prior' },
];
export const TAUS = [0.01, 0.03, 0.1];
export const KAPPAS = [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9];
export const FREQUENCIES = [
  { id: 'weekly', name: 'Weekly' },
  { id: 'monthly', name: 'Every 4 weeks' },
  { id: 'quarterly', name: 'Quarterly' },
];
export const STOCK_CAPS = [1, 0.2, 0.15, 0.1];
export const SECTOR_CAPS = [1, 0.5, 0.4, 0.3, 0.25, 0.2, 0.15];

export const DEFAULTS = {
  strategy: 'MaxSharpe', signal: 'analyst', prior: 'cap', tau: 0.03,
  frequency: 'quarterly', kappa: 0, stockCap: 1, sectorCap: 1, net: true,
};

/** A stock listed by this day has traded for a year when the walk starts. The rest join later. */
export const LONG_HISTORY = `${Number(DEFAULT_WINDOW_START.slice(0, 4)) - 1}${DEFAULT_WINDOW_START.slice(4)}`;

/** Without a prior there is nothing to fall back on, so these two signals become the same run as another. */
export const WITHOUT_PRIOR = { off: 'sample', analyst: 'hybrid' };

/** The settings a run would really use: what the page shows as selected. */
export function normalise(setup, hasViews) {
  let { signal } = setup;
  if (!hasViews && ANALYST_MODES.includes(signal)) signal = signal === 'analyst' ? 'off' : 'sample';
  if (setup.prior === 'none') signal = WITHOUT_PRIOR[signal] ?? signal;
  return signal === setup.signal ? setup : { ...setup, signal };
}

/** τ sets how far views move the result from the prior, so it needs both. */
export const tauCounts = ({ signal, prior }) => signal !== 'off' && prior !== 'none';

/**
 * One run of the engine: `options` for runLiveStrategy, and a `key` that two runs share exactly
 * when their numbers would be the same. A `brief` run sends back its metrics only.
 */
export function jobFor(setup, stocks, { shift = 0, brief = false } = {}) {
  const { lambda = null } = strategyOf(setup.strategy);
  const options = {
    stocks: [...stocks].sort(),
    frequency: setup.frequency, shift, lambda,
    kappa: setup.kappa,
    maxPositionCap: setup.stockCap,
    sectorCap: setup.sectorCap < 1 ? setup.sectorCap : null,
    priorMode: setup.prior, viewMode: setup.signal,
    factorConfig: tauCounts(setup) ? { tau: setup.tau } : null,
    // Tail-aware walks are the slow ones. The comparison runs them on fewer draws.
    ...(brief && lambda ? { paths: 40, optimizeMaxIter: 12 } : {}),
  };
  return { key: `${brief ? 'brief' : 'full'} ${JSON.stringify(options)}`, options, brief };
}

/** Other weeks the same walk could have started in, spread over the holding period. */
export const OTHER_STARTS = { weekly: [], monthly: [1, 2, 3], quarterly: [3, 7, 10] };
