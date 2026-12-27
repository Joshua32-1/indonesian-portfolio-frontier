import { percent, ratio } from '../../../live-dashboard-portfolio/src/labels.js';
import { resultKey } from '../settings.js';
import { booksIn } from './GrowthPanel.jsx';
import { scores } from './Result.jsx';

const COLUMNS = [
  ['Return a year', (m, s) => percent(s.annual, { sign: true })],
  ['Volatility', m => percent(m.annVol)],
  ['Sharpe', (m, s) => ratio(s.sharpe)],
  ['Worst fall', (m, s) => percent(-s.fall)],
  ['Beta', m => ratio(m.beta)],
  ['Tracking error', m => percent(m.trackingError)],
  ['Information ratio', m => ratio(m.infoRatio)],
  ['t-statistic', m => ratio(m.tStat)],
  ['Turnover a year', m => (m.annualTurnover ? percent(m.annualTurnover, { digits: 0 }) : '–')],
  ['Costs a year', m => (m.annualCostDrag ? percent(m.annualCostDrag, { digits: 2 }) : '–')],
];

export default function StrategyTable({ result, setup, onPick }) {
  return (
    <section className="wf-panel">
      <header><h2>Every strategy in this run</h2></header>
      <div className="wf-scroll">
        <table className="wf-table">
          <thead><tr><th scope="col">Strategy</th>{COLUMNS.map(([name]) => <th scope="col" key={name}>{name}</th>)}</tr></thead>
          <tbody>
            {booksIn(result, setup).map(({ key, id, name, color }) => {
              const metrics = result.metrics[key], own = scores(metrics, setup.net);
              return (
                <tr key={key} className={key === resultKey(setup.strategy) ? 'on' : id ? undefined : 'quiet'}>
                  <th scope="row">
                    {id ? (
                      <button type="button" className="pick" onClick={() => onPick(id)}>
                        <i className="wf-key" style={{ '--key': color }} />{name}
                      </button>
                    ) : name}
                  </th>
                  {COLUMNS.map(([column, show]) => <td key={column}>{show(metrics, own)}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="wf-note wf-after">
        Volatility, Sharpe and the comparisons with IHSG use one return per rebalance; the worst fall uses every weekly
        close. The t-statistic is against IHSG too: above 2 is the usual bar for a real edge, and choosing the best of
        many setups raises it.
      </p>
    </section>
  );
}
