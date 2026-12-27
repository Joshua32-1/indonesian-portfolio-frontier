/**
 * Shell.jsx
 * ─────────────────────────────────────────────────────────────────────────────
 * The one public site: a nav over four pages.
 *
 *   #walk-forward  live-dashboard-portfolio/src/App.jsx   the live test, and the opening page
 *   #optimizer     portfolio-app/src/App.jsx              Monte Carlo + BL + robust optimization
 *   #backtest      backtest-portfolio/src/App.jsx         cost-aware walk-forward on history
 *   #universe      the ticker list the two tools run over
 *
 * The three apps are imported in place and handed their data as props. None was forked, and
 * each still runs on its own against its own files.
 *
 * The opening page needs one small static file. The tools need years of prices for every
 * ticker, so their code and data load only when one of them is first opened.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import WalkForwardApp from '../../live-dashboard-portfolio/src/App.jsx';
import { unpackRecord } from '../../live-dashboard-portfolio/src/liveRecord.js';
import { REPO } from '../../live-dashboard-portfolio/src/labels.js';
import { UniverseProvider, useUniverse } from './universe/UniverseContext.jsx';
import './shell.css';

const OptimizerApp = lazy(() => import('../../portfolio-app/src/App.jsx'));
const BacktestTab = lazy(() => import('./BacktestTab.jsx'));
const UniversePanel = lazy(() => import('./universe/UniversePanel.jsx'));

const TABS = [
  { id: 'walk-forward', name: 'Walk-forward' },
  { id: 'optimizer', name: 'Optimizer' },
  { id: 'backtest', name: 'Backtest' },
  { id: 'universe', name: 'Universe' },
];
const tabInAddress = () => TABS.find(t => `#${t.id}` === window.location.hash)?.id ?? TABS[0].id;

/** The open tab, kept in the address so a page can be linked to and Back works. */
function useTab() {
  const [tab, setTab] = useState(tabInAddress);
  const shown = useRef(tab);
  const scrolled = useRef({});
  useEffect(() => {
    const onChange = () => {
      scrolled.current[shown.current] = window.scrollY;
      shown.current = tabInAddress();
      setTab(shown.current);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  // Each page comes back where it was left.
  useEffect(() => { window.scrollTo(0, scrolled.current[tab] ?? 0); }, [tab]);
  return tab;
}

function useLiveRecord() {
  const [state, setState] = useState({ data: null, error: null });
  useEffect(() => {
    const abort = new AbortController();
    fetch('/live-record.json', { signal: abort.signal })
      .then(res => {
        if (!res.ok) throw new Error(`The server answered ${res.status}.`);
        return res.json();
      })
      .then(packed => setState({ data: unpackRecord(packed), error: null }))
      .catch(err => { if (!abort.signal.aborted) setState({ data: null, error: err.message }); });
    return () => abort.abort();
  }, []);
  return state;
}

export default function Shell() {
  const tab = useTab();
  const record = useLiveRecord();
  const onTool = tab !== 'walk-forward';
  const [toolsOpened, setToolsOpened] = useState(onTool);
  useEffect(() => { if (onTool) setToolsOpened(true); }, [onTool]);

  return (
    <UniverseProvider enabled={toolsOpened}>
      <div className="shell">
        <nav className="shell-ui shell-nav" aria-label="Pages">
          <a className="shell-brand" href="#walk-forward">IDX Portfolio Frontier</a>
          <div className="shell-tabs">
            {TABS.map(t => <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? 'page' : undefined}>{t.name}</a>)}
          </div>
          <div className="shell-side">
            {onTool && <UniverseStatus />}
            <a href={REPO}>Code on GitHub</a>
          </div>
        </nav>
        <div hidden={onTool}><WalkForwardApp data={record.data} error={record.error} /></div>
        {toolsOpened && <Tools tab={tab} />}
      </div>
    </UniverseProvider>
  );
}

/** Which stocks the tools are looking at, and how fresh their prices are. */
function UniverseStatus() {
  const { symbols, asOf, isStale, isDefault } = useUniverse();
  return (
    <>
      <span>
        {isDefault ? `The live test's ${symbols.length} stocks` : `${symbols.length} stocks`}
        {!isDefault && !isStale && ', your list'}
        {isStale && <span className="changed"> (changed, not loaded yet)</span>}
      </span>
      {asOf?.lastBar && (
        <span title={`Newest daily close loaded: ${asOf.lastBar}. Last full week began ${asOf.lastFullWeek}. Fetched ${new Date(asOf.fetchedAt).toLocaleString()}.\nYahoo only publishes settled bars, so the newest close is normally the previous session.`}>
          Prices to {asOf.lastBar}
        </span>
      )}
    </>
  );
}

/** Each tool mounts when first opened, then stays mounted so a long run survives a tab switch. */
function Tools({ tab }) {
  const { status, progress, error, snapshot, history, version, symbols, run } = useUniverse();
  const [opened, setOpened] = useState(() => new Set());
  useEffect(() => { setOpened(prev => (prev.has(tab) ? prev : new Set(prev).add(tab))); }, [tab]);
  if (tab === 'walk-forward' && opened.size === 0) return null;

  const ready = snapshot && history;
  const page = (id, content) => (opened.has(id) || tab === id) && (
    <div key={id} hidden={tab !== id}><Suspense fallback={<Wait title="Loading…" />}>{content}</Suspense></div>
  );
  // The universe page stays usable when the prices fail to load: it is where a bad ticker gets fixed.
  const needsPrices = tab === 'optimizer' || tab === 'backtest';
  return (
    <>
      {!ready && needsPrices && (status === 'error' ? (
        <Wait title="Prices could not be loaded" text={error}>
          <button type="button" className="shell-button" onClick={run}>Try again</button>
          <a href="#universe">Check the stock list</a>
        </Wait>
      ) : (
        <Wait title="Fetching prices from Yahoo Finance"
          text={progress ? `${progress.done} of ${progress.total} done` : `${symbols.length} stocks, about 15 years each`} spin />
      ))}
      {ready && page('optimizer', <OptimizerApp snapshot={snapshot} chrome={false} />)}
      {ready && page('backtest', <BacktestTab history={history} version={version} />)}
      {page('universe', <UniversePanel />)}
    </>
  );
}

function Wait({ title, text, spin, children }) {
  return (
    <div className="shell-ui shell-wait" role="status">
      {spin && <div className="shell-spinner" />}
      <strong>{title}</strong>
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}
