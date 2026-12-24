import { STRATEGIES, modelName, percent } from '../labels.js';

const RAMP = ['#0e3d7e', '#0f4a96', '#1757ac', '#1b64be', '#2370cd', '#257de0', '#338ced', '#519ced', '#6aabf1', '#84b9f3', '#9dc8f7'];

/** Shades a table by value: one hue, dark (lowest) to light (highest), in the text colour that reads on it. */
export function heat(values) {
  const low = Math.min(...values), high = Math.max(...values);
  return value => {
    const step = Math.round(((value - low) / (high - low || 1)) * (RAMP.length - 1));
    return { background: RAMP[step], color: step >= 6 ? '#04101f' : '#fff' };
  };
}

/** Every model × strategy at the selected turnover brake. A cell is a button that loads it. */
export default function ConfigGrid({ group, setup, onSetup }) {
  const cells = group.rows.filter(r => (r.stream.kappa ?? 0) === setup.kappa);
  const shade = heat(cells.map(r => r.metrics.totalReturn));

  const models = [...new Map(cells.map(({ stream }) => [modelName(stream), stream]))];
  const second = setup.start !== null;

  return (
    <section className="wf-panel">
      <header>
        <div>
          <h2>Every setup</h2>
          <p>
            Return since the start for each {second ? 'source of expected return' : 'model'} and strategy
            {second ? '' : `, with the turnover brake at ${setup.kappa.toFixed(2)}`}. Pick one to load it above.
          </p>
        </div>
      </header>
      <div className="wf-scroll">
        <table className="wf-grid-table">
          <thead>
            <tr><th scope="col">{second ? 'Expected return and prior' : 'Prior and τ'}</th>{STRATEGIES.map(s => <th scope="col" key={s.id}>{s.name}</th>)}</tr>
          </thead>
          <tbody>
            {models.map(([name, model]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                {STRATEGIES.map(s => {
                  const cell = cells.find(r => r.stream.base === s.id && modelName(r.stream) === name);
                  if (!cell) return <td key={s.id} />;
                  const chosen = setup.base === s.id && modelName(setup) === name;
                  return (
                    <td key={s.id}>
                      <button type="button" aria-pressed={chosen}
                        style={shade(cell.metrics.totalReturn)}
                        onClick={() => onSetup({
                          ...setup, base: s.id, methodology: model.methodology, signal: model.signal ?? 'analyst',
                          ...(model.methodology === 'pert' ? {} : { prior: model.prior, tau: model.tau }),
                        })}>
                        {percent(cell.metrics.totalReturn, { sign: true })}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
