import { monthlyReturns } from '../math/forwardTest.js';
import { STRATEGIES, monthName, percent, points, ratio, strategyOf } from '../labels.js';

const COLUMNS = [
  ['Return', m => percent(m.totalReturn, { sign: true })],
  ['Per year', m => percent(m.annReturn, { sign: true })],
  ['Volatility', m => percent(m.annVol)],
  ['Sharpe', m => ratio(m.sharpe)],
  ['Worst fall', m => percent(m.maxDrawdown)],
  ['Tracking error', m => percent(m.trackingError)],
  ['Information ratio', m => ratio(m.infoRatio)],
];

export function MetricsTable({ group, row, riskFree, onPick }) {
  const siblings = STRATEGIES.map(s => ({
    ...s,
    row: group.rows.find(r => r.stream.base === s.id
      && ['methodology', 'prior', 'tau', 'kappa', 'signal'].every(k => r.stream[k] === row.stream[k])),
  })).filter(s => s.row);
  const cells = metrics => COLUMNS.map(([name, show]) => <td key={name}>{show(metrics)}</td>);
  return (
    <section className="wf-panel">
      <header><h2>Six strategies, same model</h2></header>
      <div className="wf-scroll">
        <table className="wf-table">
          <thead><tr><th scope="col">Strategy</th>{COLUMNS.map(([name]) => <th scope="col" key={name}>{name}</th>)}</tr></thead>
          <tbody>
            {siblings.map(s => (
              <tr key={s.id} className={s.row === row ? 'on' : undefined}>
                <th scope="row">
                  <button type="button" className="pick" onClick={() => onPick(s.id)}>
                    <i className="wf-key" style={{ '--key': s.color }} />{s.name}
                  </button>
                </th>
                {cells(s.row.metrics)}
              </tr>
            ))}
            <tr className="quiet"><th scope="row">Equal weight</th>{cells(group.equal.metrics)}</tr>
            <tr className="quiet"><th scope="row">IHSG</th>{cells(group.ihsg.metrics)}</tr>
          </tbody>
        </table>
      </div>
      <p className="wf-note wf-after">
        Sharpe uses daily returns above the BI-Rate in force on each day ({percent(riskFree.latest, { digits: 2 })} now).
        {' '}Tracking error and information ratio are against IHSG. Yearly figures from less than a year of data swing a lot.
      </p>
    </section>
  );
}

export function MonthTable({ group, row }) {
  const own = monthlyReturns(row.series), ihsg = monthlyReturns(group.ihsg.series), equal = monthlyReturns(group.equal.series);
  const lines = [
    [strategyOf(row.stream.base).name, own, v => percent(v, { sign: true })],
    ['Equal weight', equal, v => percent(v, { sign: true })],
    ['IHSG', ihsg, v => percent(v, { sign: true })],
    ['Ahead of IHSG', own.map((m, i) => ({ ...m, value: m.value - ihsg[i].value })), points],
  ];
  return (
    <section className="wf-panel">
      <header><h2>Month by month</h2></header>
      <div className="wf-scroll">
        <table className="wf-table">
          <thead>
            <tr>
              <th scope="col">Return</th>
              {own.map(({ month }, i) => (
                <th scope="col" key={month}>
                  {monthName(month)}{(i === 0 || month.endsWith('-01')) && ` ${month.slice(0, 4)}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map(([name, values, show], i) => (
              <tr key={name} className={i === 1 || i === 2 ? 'quiet' : undefined}>
                <th scope="row">{name}</th>
                {values.map(({ month, value }) => <td key={month}>{show(value)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
