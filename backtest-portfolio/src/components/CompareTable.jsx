import { useState } from 'react';
import { heat } from '../../../live-dashboard-portfolio/src/components/ConfigGrid.jsx';
import { percent, ratio } from '../../../live-dashboard-portfolio/src/labels.js';
import { ANALYST_MODES } from '../backtestEngine.js';
import { PRIORS, SIGNALS, WITHOUT_PRIOR, jobFor, resultKey, signalOf, strategyOf } from '../settings.js';
import { scores } from './Result.jsx';

const BRAKES = [0, 0.1, 0.25, 0.5, 0.75];

/** The table's rows, each with one cell per prior: { patch, job }, or null where there is no such run. */
export function compareRows(setup, stocks, axis, hasViews) {
  // Min variance ignores both axes, so the table shows Max Sharpe instead.
  const strategy = setup.strategy === 'MinVar' ? 'MaxSharpe' : setup.strategy;
  const rows = axis === 'signal'
    ? SIGNALS.map(s => ({ name: s.name, patch: { signal: s.id } }))
    : BRAKES.map(kappa => ({ name: kappa === 0 ? 'No brake' : `κ ${kappa.toFixed(2)}`, patch: { kappa } }));
  return rows.map(({ name, patch }) => ({
    name,
    cells: PRIORS.map(({ id }) => {
      const cell = { ...setup, ...patch, strategy, prior: id };
      const missing = !hasViews && ANALYST_MODES.includes(cell.signal);
      if (missing || (id === 'none' && WITHOUT_PRIOR[cell.signal])) return null;
      return { patch: { ...patch, strategy, prior: id }, job: jobFor(cell, stocks, { brief: true }) };
    }),
  }));
}

const MEASURES = {
  annual: { name: 'Return', text: 'Return a year', show: v => percent(v, { sign: true }) },
  sharpe: { name: 'Sharpe', text: 'Sharpe ratio', show: ratio },
};

/** One strategy across its assumptions. A cell is a button that loads it. */
export default function CompareTable({ rows, setup, axis, onAxis, results, onPick, onRun }) {
  const [measure, setMeasure] = useState('annual');
  const { text, show } = MEASURES[measure];
  const strategy = setup.strategy === 'MinVar' ? 'MaxSharpe' : setup.strategy;
  const valueOf = cell => {
    const result = cell && results.get(cell.job.key);
    return result?.ok ? scores(result.metrics[resultKey(strategy)], setup.net)[measure] : null;
  };
  const values = rows.flatMap(r => r.cells.map(valueOf)).filter(v => v != null);
  const shade = heat(values);
  const cells = rows.flatMap(r => r.cells).filter(Boolean).length;

  return (
    <section className="wf-panel">
      <header>
        <div>
          <h2>{axis === 'signal' ? 'Which expected return?' : 'How hard to brake?'}</h2>
          <p>
            {text} for {strategyOf(strategy).name} {setup.net ? 'after' : 'before'} costs
            {axis === 'kappa' && ` ${signalOf(setup.signal).phrase}`}, by what it falls back on. Pick a cell to load it.
          </p>
        </div>
        <div className="bt-switches">
          <div className="wf-switch">
            <button type="button" aria-pressed={axis === 'signal'} onClick={() => onAxis('signal')}>Expected return</button>
            <button type="button" aria-pressed={axis === 'kappa'} onClick={() => onAxis('kappa')}>Turnover brake</button>
          </div>
          <div className="wf-switch">
            {Object.entries(MEASURES).map(([id, m]) => (
              <button type="button" key={id} aria-pressed={measure === id} onClick={() => setMeasure(id)}>{m.name}</button>
            ))}
          </div>
        </div>
      </header>
      <div className="wf-scroll">
        <table className="wf-grid-table bt-compare">
          <thead><tr><th scope="col">{axis === 'signal' ? 'Expected return' : 'Brake'}</th>{PRIORS.map(p => <th scope="col" key={p.id}>{p.name}</th>)}</tr></thead>
          <tbody>
            {rows.map(({ name, cells: row }) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                {row.map((cell, i) => {
                  if (!cell) return <td key={PRIORS[i].id} className="none" title="Without a prior this is the same as a row below, or the data is missing">–</td>;
                  const value = valueOf(cell);
                  const chosen = Object.entries(cell.patch).every(([k, v]) => setup[k] === v);
                  return (
                    <td key={PRIORS[i].id}>
                      <button type="button" aria-pressed={chosen} className={value == null ? 'empty' : undefined}
                        style={value == null ? undefined : shade(value)} onClick={() => onPick(cell.patch)}>
                        {value == null ? '\u00a0' : show(value)}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {onRun && values.length < cells && (
        <p className="wf-after"><button type="button" className="bt-button" onClick={onRun}>Fill in the table</button>{' '}
          <span className="wf-note">{cells - values.length} runs, which take a while at this setting.</span></p>
      )}
    </section>
  );
}
