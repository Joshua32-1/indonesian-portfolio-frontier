/**
 * Runs backtests off the page's main thread, one at a time.
 *
 *   in   { type: 'init', data, views }            once, before anything else
 *        { type: 'run', key, options, brief }     `options` is settings.js jobFor()'s
 *   out  { key, type: 'progress', progress: { label, done, total } }
 *        { key, type: 'result', result }
 *        { key, type: 'error', message }
 */
import { runLiveStrategy } from './backtestEngine.js';

let data = null, views = null;

// The covariances of a stock list outlive one run. Two lists' worth, so that toggling a stock off
// and on again costs nothing.
const caches = new Map();
function cacheFor(stocks) {
  const id = stocks.join();
  const cache = caches.get(id) ?? new Map();
  caches.delete(id);
  caches.set(id, cache);
  if (caches.size > 2) caches.delete(caches.keys().next().value);
  return cache;
}

self.onmessage = ({ data: message }) => {
  if (message.type === 'init') {
    ({ data, views } = message);
    return;
  }
  const { key, options: { stocks, ...options }, brief } = message;
  let posted = 0;
  const onProgress = (label, done, total) => {
    const now = performance.now();
    if (now - posted < 100 && done < total) return;
    posted = now;
    self.postMessage({ key, type: 'progress', progress: { label, done, total } });
  };
  try {
    const result = runLiveStrategy(data, stocks, { ...options, views, onProgress, riskCache: cacheFor(stocks) });
    const { ok, metrics, warnings } = result;
    self.postMessage({ key, type: 'result', result: brief ? { ok, metrics, warnings } : result });
  } catch (error) {
    self.postMessage({ key, type: 'error', message: error?.message ?? String(error) });
  }
};
