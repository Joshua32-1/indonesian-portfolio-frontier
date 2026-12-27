import { percent } from '../labels.js';

function axisFor(bars) {
  const reach = Math.max(...bars.flatMap(b => [Math.abs(b.low), Math.abs(b.high)])) * 100;
  const step = [5, 10, 20, 25, 50, 100, 200].find(s => reach / s <= 3) ?? 500;
  const low = Math.floor(Math.min(...bars.map(b => b.low * 100), 0) / step) * step;
  const high = Math.ceil(Math.max(...bars.map(b => b.high * 100), 0) / step) * step;
  const at = v => `${((v - low) / (high - low)) * 100}%`;
  return { at, ticks: Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => low + i * step) };
}

function Bar({ at, of, value, low, high, color }) {
  const [middle, from, to] = [value, low, high].map(v => percent(v, { sign: true }));
  const who = of ? `${of}: ` : '';
  return (
    <div className="bar" style={{ '--key': color }} role="img" aria-label={`${who}${middle} a year, between ${from} and ${to}`}
      title={`${who}${middle} a year, 95% interval ${from} to ${to}`}>
      <i className="range" style={{ left: at(low * 100), right: `calc(100% - ${at(high * 100)})` }} />
      <i className="dot" style={{ left: at(value * 100) }} />
    </div>
  );
}

/**
 * Yearly outperformance with its 95% interval, one row per test on a shared axis.
 *
 * @param {object[]} props.rows  { id, name, bars, figure, note, chosen }. `figure` and `note` are the two
 *   lines printed at the end of the row, and `bars` holds up to two intervals to go with them:
 *   { value, low, high, color, of }, fractions a year, where `of` says whose it is if there are two
 */
export default function Intervals({ rows }) {
  const bars = rows.flatMap(row => row.bars);
  const axis = bars.length > 0 && axisFor(bars);
  return (
    <div className="wf-rows">
      {rows.map(row => (
        <div className={`wf-ci${row.chosen ? ' on' : ''}`} key={row.id}>
          <div>{row.name}</div>
          <div className={`wf-track${row.bars.length > 1 ? ' two' : ''}`}>
            {axis && <i className="zero" style={{ left: axis.at(0) }} />}
            {row.bars.map((bar, i) => <Bar key={i} at={axis.at} {...bar} />)}
          </div>
          <div className="p">{row.figure}<span>{row.note}</span></div>
        </div>
      ))}
      {axis && (
        <div className="wf-ci wf-ci-axis" aria-hidden="true">
          <span />
          <div className="wf-track">
            {axis.ticks.map(t => <span className="tick" key={t} style={{ left: axis.at(t) }}>{percent(t / 100, { sign: true, digits: 0 })}</span>)}
          </div>
          <span />
        </div>
      )}
    </div>
  );
}
