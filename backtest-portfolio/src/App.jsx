import { useEffect, useMemo, useRef, useState } from 'react';
import '../../live-dashboard-portfolio/src/tracker.css';
import './backtest.css';
import BacktestSetup from './components/BacktestSetup.jsx';
import Result from './components/Result.jsx';
import Evidence from './components/Evidence.jsx';
import GrowthPanel from './components/GrowthPanel.jsx';
import Hindsight from './components/Hindsight.jsx';
import CompareTable, { compareRows } from './components/CompareTable.jsx';
import StrategyTable from './components/StrategyTable.jsx';
import Book from './components/Book.jsx';
import Limits from './components/Limits.jsx';
import ReferencePanel from './components/ReferencePanel.jsx';
import { testLead } from './evidence.js';
import { useRunner } from './runner.js';
import { DEFAULTS, LONG_HISTORY, jobFor, normalise, resultKey, strategyOf, testRows } from './settings.js';
import { day, percent } from '../../live-dashboard-portfolio/src/labels.js';

/** The three files this app is served with when it runs on its own. */
async function loadOwnFiles() {
  const read = async path => {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`${path} answered ${response.status}. Run \`npm run fetch\` first.`);
    return response.json();
  };
  const [history, rates, views] = await Promise.all([
    read('/backtest-history.json'),
    read('/bi-rate.json').catch(() => null),
    read('/analyst-views.json').catch(() => null),
  ]);
  // The rate archive is refreshed far more often than the prices, which carry an older copy of it.
  return {
    history: rates?.history?.length ? { ...history, riskFreeRate: rates.current, riskFreeRateSeries: rates.history } : history,
    views,
  };
}

/**
 * The backtester. It loads its own files unless the workbench hands it prices.
 *
 * @param {object} [props.history]      prices, in backtest-history.json's shape
 * @param {string} [props.dataVersion]  changes whenever `history` does
 * @param {object|null} [props.views]   the analyst archive: undefined while it loads, null if there is none
 */
export default function App({ history, dataVersion, views }) {
  const standalone = history === undefined;
  const [own, setOwn] = useState({ data: null, error: null });
  useEffect(() => {
    if (!standalone) return undefined;
    let current = true;
    loadOwnFiles().then(
      data => { if (current) setOwn({ data, error: null }); },
      error => { if (current) setOwn({ data: null, error: error.message }); },
    );
    return () => { current = false; };
  }, [standalone]);
  const data = standalone ? own.data : (views !== undefined && { history, views });

  // Held out here so that it survives a new stock list.
  const [setup, setSetup] = useState(DEFAULTS);

  if (!data) {
    return (
      <main className="wf">
        <div className="wf-blank" role="status">
          <strong>{own.error ? 'The prices could not be loaded' : 'Loading the price history'}</strong>
          {own.error && <span>{own.error}</span>}
        </div>
      </main>
    );
  }
  return (
    <main className="wf">
      <Explorer key={dataVersion ?? 'files'} history={data.history} views={data.views}
        setup={setup} onSetup={setSetup} standalone={standalone} />
    </main>
  );
}

/**
 * The stocks to open on: all of the site's list, which the reader can edit. On its own this app gets
 * the longer research list, and leaves out those too new to have traded for a year by the start.
 */
function openingStocks({ tickers }, standalone) {
  const old = standalone ? tickers.filter(t => t.listing <= LONG_HISTORY) : tickers;
  return (old.length >= 2 ? old : tickers).map(t => t.ticker);
}

/** testRows() with how many start weeks are in, their runs and, once all are, the test (null if there is nothing to test). */
function useTests(rows, results, failures, side) {
  const tests = useRef(new Map()); // the bootstrap takes a moment, so each row is tested once
  return rows.map(row => {
    const keys = row.jobs.map(job => job.key);
    const runs = keys.map(key => results.get(key)).filter(r => r?.ok);
    const done = keys.filter(key => results.has(key) || failures.has(key)).length;
    const id = `${row.strategy} ${side} ${keys[0]}`;
    if (done === keys.length && !tests.current.has(id)) {
      tests.current.set(id, runs.length ? testLead(runs, resultKey(row.strategy), side) : null);
    }
    return { ...row, runs, done, test: tests.current.get(id) };
  });
}

function Explorer({ history, views, setup, onSetup, standalone }) {
  const [{ results, failures, active, progress, waiting }, runner] = useRunner(history, views);
  const [stocks, setStocks] = useState(() => openingStocks(history, standalone));
  const [axis, setAxis] = useState('signal');
  const [stopped, setStopped] = useState(null); // the run the reader stopped
  const [asked, setAsked] = useState(null);     // the slow comparison the reader asked for

  const now = useMemo(() => normalise(setup, Boolean(views)), [setup, views]);
  const enough = stocks.length >= 2;
  const main = useMemo(() => jobFor(now, stocks), [now, stocks]);
  const testing = useMemo(() => testRows(now, stocks, Boolean(views)), [now, stocks, views]);
  const rows = useMemo(() => compareRows(now, stocks, axis, Boolean(views)), [now, stocks, axis, views]);

  // The tests and the comparison follow by themselves when they are quick, the chosen setup's test
  // first. Tail-aware and weekly walks take minutes, so those wait to be asked for.
  const comparison = `${main.key} ${axis}`;
  const slow = Boolean(strategyOf(now.strategy).lambda) || now.frequency === 'weekly';
  const extras = !slow || asked === comparison;
  const askForRest = slow && asked !== comparison ? () => { setStopped(null); setAsked(comparison); } : null;
  useEffect(() => {
    const others = [...[...testing].sort((a, b) => b.chosen - a.chosen).flatMap(row => row.jobs),
      ...rows.flatMap(row => row.cells.flatMap(cell => cell?.job ?? []))];
    const wanted = !enough || stopped === main.key ? [] : [main, ...(extras ? others : [])];
    const wait = setTimeout(() => runner.want(wanted), 200); // several clicks in a row are one change
    return () => clearTimeout(wait);
  }, [runner, main, testing, rows, extras, enough, stopped]);
  const tests = useTests(testing, results, failures, now.net ? 'net' : 'gross');

  // Until the new run is in, the page keeps showing the last one, dimmed.
  const fresh = results.get(main.key);
  const [shown, setShown] = useState(null);
  useEffect(() => { if (fresh?.ok) setShown({ run: main.key, result: fresh, setup: now }); }, [fresh, now, main]);
  const view = fresh?.ok ? { run: main.key, result: fresh, setup: now } : shown;
  const stale = view && view.run !== main.key;
  const problem = !enough ? 'Pick at least two stocks.'
    : failures.get(main.key) ?? (fresh && !fresh.ok ? fresh.warnings.join(' ') : null);

  const testsRun = extras && !problem && stopped !== main.key;

  const change = patch => { setStopped(null); onSetup({ ...setup, ...patch }); };
  const pick = next => { setStopped(null); setStocks(next); };
  const retry = () => { runner.forget(main.key); setStopped(null); };

  const window = view?.result.window;
  return (
    <div className="wf-page">
      <header className="wf-head">
        <h1>How would it have done since 2016?</h1>
        <p className="wf-lede">
          The same optimizer, replayed over past prices. Each rebalance sees only what was known that
          day and pays its trading costs. Change anything below and it runs again in your browser.
        </p>
        {window && (
          <dl className="wf-clock">
            <dt>From</dt><dd>{day(window.start)}</dd>
            <dt>To</dt><dd>{day(window.end)}</dd>
            <dt>Rebalances</dt><dd>{window.nRebalances}</dd>
            <dt>BI-Rate, average</dt><dd>{percent(window.riskFreeRate, { digits: 2 })}</dd>
          </dl>
        )}
      </header>

      <BacktestSetup setup={now} onChange={change} onReset={() => { setStopped(null); onSetup(DEFAULTS); }}
        tickers={history.tickers} stocks={stocks} onStocks={pick} hasViews={Boolean(views)} />

      {problem && (
        <p className="bt-problem" role="alert">
          {problem} {enough && failures.has(main.key) && <button type="button" onClick={retry}>Try again</button>}
        </p>
      )}
      {!view && !problem && (
        <div className="wf-blank" role="status">
          <strong>{stopped === main.key ? 'Stopped' : 'Running the backtest'}</strong>
          {stopped === main.key
            ? <button type="button" className="bt-button" onClick={() => setStopped(null)}>Run it</button>
            : <span>{progress ? `${progress.label}, ${progress.done} of ${progress.total}` : 'Starting…'}</span>}
        </div>
      )}
      {view && (
        <div className={stale ? 'bt-stale' : undefined} aria-busy={Boolean(stale)}>
          <Result result={view.result} setup={view.setup} checking={testsRun}
            tested={stale ? null : tests.find(row => row.chosen)} />
          <Evidence rows={tests} setup={now} running={testsRun} onRun={problem ? null : askForRest} />
          <GrowthPanel result={view.result} setup={view.setup} />
          <Hindsight signal={now.signal} />
          <CompareTable rows={rows} setup={now} axis={axis} onAxis={setAxis} results={results}
            onPick={change} onRun={askForRest} />
          <StrategyTable result={view.result} setup={view.setup} onPick={strategy => change({ strategy })} />
          <Book result={view.result} setup={view.setup} />
          <Limits result={view.result} views={views} stocks={stocks} />
        </div>
      )}
      {standalone && <ReferencePanel tickers={history.tickers} stocks={stocks} />}

      {view && active && (active === main.key || slow) && (
        <Running progress={progress} left={waiting.length} onStop={() => { setStopped(main.key); setAsked(null); }} />
      )}
      {view && stale && stopped === main.key && !active && (
        <div className="bt-running" role="status">
          <span>Stopped. The page still shows the previous setup.</span>
          <button type="button" className="bt-button" onClick={() => setStopped(null)}>Run it</button>
        </div>
      )}
    </div>
  );
}

/** Appears only when a run takes long enough to notice. */
function Running({ progress, left, onStop }) {
  return (
    <div className="bt-running late" role="status">
      <span>{progress ? progress.label : 'Starting'}{left > 0 && `, ${left} more to go`}</span>
      <progress max={progress?.total ?? 1} value={progress?.done ?? 0} />
      <button type="button" className="bt-button" onClick={onStop}>Stop</button>
    </div>
  );
}
