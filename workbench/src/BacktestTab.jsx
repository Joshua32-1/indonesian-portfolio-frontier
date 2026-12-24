import { useEffect, useState } from 'react';
import BacktestApp from '../../backtest-portfolio/src/App.jsx';
import { DEFAULT_WINDOW_START } from '../../backtest-portfolio/src/backtestEngine.js';
import { loadViews } from './universe/marketDataClient.js';

// A year before the walk can begin. /api/views also keeps the last half-year before the cut, so
// the first steps see exactly what the full archive would show them.
const VIEWS_FROM = `${Number(DEFAULT_WINDOW_START.slice(0, 4)) - 1}${DEFAULT_WINDOW_START.slice(4)}`;

/**
 * The backtester plus the analyst archive for its stocks, which only this tab needs.
 * `views` is undefined while the archive is on its way and null when it is unavailable.
 */
export default function BacktestTab({ history, version }) {
  const [loaded, setLoaded] = useState({ version: null, views: undefined });
  useEffect(() => {
    const abort = new AbortController();
    loadViews(history.tickers.map(t => t.ticker), { from: VIEWS_FROM, signal: abort.signal })
      .then(views => { if (!abort.signal.aborted) setLoaded({ version, views }); });
    return () => abort.abort();
  }, [history, version]);

  return (
    <BacktestApp history={history} dataVersion={version}
      views={loaded.version === version ? loaded.views : undefined} />
  );
}
