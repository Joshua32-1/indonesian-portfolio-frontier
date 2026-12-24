/**
 * App.jsx — the live walk-forward test.
 *
 * Scores the weights in portfolios.json against IHSG and an equal-weight basket, for any
 * stream in the matrix and any scoring rule. Read-only: all maths is in src/math/.
 *
 * Runs two ways: as the opening tab of the workbench, which passes `data`, or on its own,
 * where it fetches /live-market-snapshot.json and /portfolios.json.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_RULES, DEFAULT_SETUP, averageEvidence, findStream, hypothesisReadings, openForwardTest,
  ownEvidence, returnSteps, returnUnder, scoreGroup, signalReadings,
} from './math/forwardTest.js';
import SetupBar from './components/SetupBar.jsx';
import Headline from './components/Headline.jsx';
import PerformancePanel from './components/PerformancePanel.jsx';
import EvidencePanel from './components/EvidencePanel.jsx';
import ReturnSteps from './components/ReturnSteps.jsx';
import { FirstPredictions, SecondPredictions } from './components/Predictions.jsx';
import ConfigGrid from './components/ConfigGrid.jsx';
import { MetricsTable, MonthTable } from './components/StrategyTables.jsx';
import Holdings from './components/Holdings.jsx';
import Method from './components/Method.jsx';
import { day } from './labels.js';
import './tracker.css';

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
}

/**
 * @param {{ data?: { snapshot: object, portfolios: object }|null, error?: string|null }} props
 *        leave `data` out to have the app fetch its own files; null means "still loading"
 */
export default function App({ data: given, error: givenError = null }) {
  const [own, setOwn] = useState(null);
  const [ownError, setOwnError] = useState(null);
  const standalone = given === undefined;
  useEffect(() => {
    if (!standalone) return;
    Promise.all([getJson('/live-market-snapshot.json'), getJson('/portfolios.json')])
      .then(([snapshot, portfolios]) => setOwn({ snapshot, portfolios }))
      .catch(err => setOwnError(err.message));
  }, [standalone]);

  const data = standalone ? own : given;
  const error = standalone ? ownError : givenError;
  if (error) return <div className="wf"><div className="wf-blank"><strong>The live record could not be loaded</strong><p>{error}</p></div></div>;
  if (!data) return <div className="wf"><div className="wf-blank"><p>Loading the live record…</p></div></div>;
  return <WalkForward {...data} />;
}

/** Runs `compute` after the page has painted, and forgets the answer when its inputs change. */
function useAfterPaint(compute, inputs) {
  const [state, setState] = useState(null);
  const key = JSON.stringify(inputs.map(idOf));
  useEffect(() => {
    if (inputs.some(x => x == null)) return undefined;
    const timer = setTimeout(() => setState({ key, value: compute(...inputs) }), 30);
    return () => clearTimeout(timer);
    // `key` stands for the inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state?.key === key ? state.value : null;
}
const ids = new WeakMap();
let nextId = 0;
/** A stable number per object, so effects can depend on identity through one string. */
function idOf(object) {
  if (object == null) return null;
  if (!ids.has(object)) ids.set(object, ++nextId);
  return ids.get(object);
}

function WalkForward({ snapshot, portfolios }) {
  const [setup, setSetup] = useState(DEFAULT_SETUP);
  const [rules, setRules] = useState(DEFAULT_RULES);

  const test = useMemo(() => openForwardTest(snapshot, portfolios), [snapshot, portfolios]);
  const stream = useMemo(() => findStream(test.streams, setup), [test, setup]);
  const start = stream ? test.startOf(stream) : null;
  const group = useMemo(() => (start ? scoreGroup(test, start, rules) : null), [test, start, rules]);
  const row = group?.rows.find(r => r.stream === stream) ?? null;

  const steps = useMemo(() => (row ? returnSteps(test, group, row, rules) : null), [test, group, row, rules]);
  const otherFill = useMemo(
    () => (row ? returnUnder(test, row.stream, { ...rules, fill: rules.fill === 'next' ? 'prior' : 'next' }) : null),
    [test, row, rules],
  );
  const first = setup.start === null;
  const readings = useMemo(
    () => (group ? (first ? hypothesisReadings(group, setup) : signalReadings(group)) : null),
    [group, first, setup],
  );
  const own = useAfterPaint(ownEvidence, [group, row]);
  const overall = useAfterPaint(averageEvidence, [group]);

  const last = test.panel?.dates.at(-1);
  const days = row ? row.series.length - 1 : 0;

  return (
    <div className="wf">
      <main className="wf-page">
        <div className="wf-head">
          <h1>Can an optimizer beat the Indonesian stock market?</h1>
          <p className="wf-lede">
            A live test on {test.tickers.length} large Jakarta-listed companies. Every week the optimizer commits new
            portfolio weights to GitHub, and this page scores them from the next market close, after trading costs.
          </p>
          <dl className="wf-clock">
            <dt>Running since</dt><dd>{day(start ?? test.inception)}</dd>
            <dt>Trading days</dt><dd>{days}</dd>
            <dt>Prices to</dt><dd>{day(last)}</dd>
          </dl>
        </div>

        <SetupBar streams={test.streams} inception={test.inception} setup={setup} rules={rules} onSetup={setSetup} onRules={setRules} />

        {!row ? <NotStarted start={start} /> : (
          <>
            <Headline group={group} row={row} rules={rules} otherFill={otherFill} correlation={overall?.ihsg.correlation} />
            <PerformancePanel group={group} row={row} />
            <div className="wf-pair">
              <EvidencePanel group={group} row={row} own={own} overall={overall} />
              <ReturnSteps steps={steps} row={row} stocks={test.tickers.length} />
            </div>
            {readings && (first ? <FirstPredictions readings={readings} start={start} /> : <SecondPredictions readings={readings} />)}
            <MetricsTable group={group} row={row} riskFree={test.riskFree} onPick={base => setSetup({ ...setup, base })} />
            <MonthTable group={group} row={row} />
            <ConfigGrid group={group} setup={setup} onSetup={setSetup} />
            <Holdings test={test} group={group} row={row} rules={rules} />
          </>
        )}
        <Method stocks={test.tickers.length} second={!first} />
      </main>
    </div>
  );
}

/** A test without two scored days yet. Nothing is ever filled in backwards. */
function NotStarted({ start }) {
  return (
    <section className="wf-panel">
      <header><h2>No results yet</h2></header>
      <p className="wf-label">
        This test began on {day(start)}. Results appear once two trading days have closed. Nothing is filled in backwards.
      </p>
    </section>
  );
}
