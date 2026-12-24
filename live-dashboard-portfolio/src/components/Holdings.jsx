import { useMemo, useState } from 'react';
import { buildLiveAttribution } from '../math/attribution.js';
import { weightsAtDate } from '../math/portfolioIndex.js';
import WeightsHistoryChart from './WeightsHistoryChart.jsx';
import AttributionTable from './AttributionTable.jsx';
import { STRATEGIES, day, percent, strategyOf } from '../labels.js';

/** What the strategy holds, how that changed, and what each holding contributed. */
export default function Holdings({ test, group, row, rules }) {
  const dates = useMemo(() => row.stream.rebalances.map(r => r.effective).sort().reverse(), [row]);
  const [picked, setPicked] = useState(null);
  const date = dates.includes(picked) ? picked : dates[0];
  const own = strategyOf(row.stream.base);

  const siblings = STRATEGIES.map(s => ({
    ...s,
    stream: group.rows.find(r => r.stream.base === s.id
      && ['methodology', 'prior', 'tau', 'kappa', 'signal'].every(k => r.stream[k] === row.stream[k]))?.stream,
  })).filter(s => s.stream);
  const weights = Object.fromEntries(siblings.map(s => [s.id, weightsAtDate(s.stream.rebalances, date)]));
  const rows = test.tickers
    .filter(t => siblings.some(s => (weights[s.id][t] ?? 0) > 0))
    .sort((a, b) => (weights[own.id][b] ?? 0) - (weights[own.id][a] ?? 0) || a.localeCompare(b));
  const unused = test.tickers.length - rows.length;

  const attribution = useMemo(
    () => buildLiveAttribution(row.stream, test.panel, group.start, rules),
    [row, test, group, rules],
  );

  return (
    <>
      <section className="wf-panel">
        <header>
          <div>
            <h2>What each strategy holds</h2>
            <p>Target weights, sorted by {own.name}.{unused > 0 && ` No strategy holds the other ${unused} stocks.`}</p>
          </div>
          <label className="wf-field">
            Rebalance
            <select value={date} onChange={e => setPicked(e.target.value)}>
              {dates.map(d => <option key={d} value={d}>{day(d)}</option>)}
            </select>
          </label>
        </header>
        <div className="wf-scroll">
          <table className="wf-table">
            <thead><tr><th scope="col">Stock</th>{siblings.map(s => <th scope="col" key={s.id}>{s.name}</th>)}</tr></thead>
            <tbody>
              {rows.map(t => (
                <tr key={t}>
                  <th scope="row">{t}</th>
                  {siblings.map(s => {
                    const w = weights[s.id][t] ?? 0;
                    return <td key={s.id} className={w > 0 ? undefined : 'zero-weight'}>{w > 0 ? percent(w) : '–'}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {attribution.weightRows.length > 1 && (
        <section className="wf-panel">
          <header>
            <div>
              <h2>How {own.name} has moved</h2>
              <p>Target weight at each of its {attribution.weightRows.length} rebalances. The largest seven stocks are named.</p>
            </div>
          </header>
          <WeightsHistoryChart weightRows={attribution.weightRows} order={attribution.order} end={test.panel.dates.at(-1)} />
        </section>
      )}

      {attribution.rows.length > 0 && (
        <section className="wf-panel">
          <header>
            <div>
              <h2>What each stock added</h2>
              <p>
                Contributions add up to the {percent(attribution.totalReturn, { sign: true })} return. Share of risk is
                how much of the portfolio's daily movement came from that stock.
              </p>
            </div>
          </header>
          <AttributionTable rows={attribution.rows} costContrib={attribution.costContrib} />
        </section>
      )}
    </>
  );
}
