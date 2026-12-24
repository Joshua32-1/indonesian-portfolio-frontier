import { useEffect, useState, useSyncExternalStore } from 'react';

const IDLE = { active: null, progress: null, waiting: [] };

/**
 * Backtests in one background worker, with every result kept.
 *
 * The page declares the runs it wants, most urgent first. Whatever it stops wanting is dropped,
 * and a run already under way for it is cut short: the engine can't be interrupted, so that means
 * a fresh worker.
 */
function createRunner(data, views) {
  let state = { ...IDLE, results: new Map(), failures: new Map() };
  let worker = null;
  const listeners = new Set();
  const update = patch => { state = { ...state, ...patch }; listeners.forEach(notify => notify()); };
  const add = (map, key, value) => new Map(map).set(key, value);
  // A full run answers the brief one with the same options too.
  const keep = (key, result) => add(add(state.results, key, result), key.replace('full', 'brief'), result);

  function stop() {
    worker?.terminate();
    worker = null;
  }

  function finish(patch) {
    update({ ...patch, active: null, progress: null });
    next();
  }

  function start() {
    worker = new Worker(new URL('./backtestWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { key, type, progress, result, message } }) => {
      if (type === 'progress') update({ progress });
      else if (type === 'result') finish({ results: keep(key, result) });
      else finish({ failures: add(state.failures, key, message) });
    };
    worker.onerror = event => {
      stop();
      finish({ failures: add(state.failures, state.active, event.message || 'The calculation could not start.') });
    };
    worker.postMessage({ type: 'init', data, views });
  }

  function next() {
    const [job, ...waiting] = state.waiting;
    if (state.active || !job) return;
    if (!worker) start();
    update({ active: job.key, waiting });
    worker.postMessage({ type: 'run', ...job });
  }

  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    snapshot: () => state,
    want(jobs) {
      const waiting = jobs.filter(({ key }, i) => !state.results.has(key) && !state.failures.has(key)
        && key !== state.active && jobs.findIndex(j => j.key === key) === i);
      const dropped = state.active && !jobs.some(({ key }) => key === state.active);
      if (dropped) stop();
      update({ waiting, ...(dropped ? { active: null, progress: null } : {}) });
      next();
    },
    /** Lets a failed run be asked for again. */
    forget(key) {
      const failures = new Map(state.failures);
      failures.delete(key);
      update({ failures });
    },
    close() { stop(); update(IDLE); },
  };
}

/** The runner for one price file. Mount a new component (by key) for new data. */
export function useRunner(data, views) {
  const [runner] = useState(() => createRunner(data, views));
  const state = useSyncExternalStore(runner.subscribe, runner.snapshot);
  useEffect(() => () => runner.close(), [runner]);
  return [state, runner];
}
