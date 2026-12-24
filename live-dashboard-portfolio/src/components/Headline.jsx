import { day, percent, points, ratio, strategyOf } from '../labels.js';

export function Tile({ label, value, unit, note }) {
  return (
    <div className="wf-tile">
      <div className="wf-label">{label}</div>
      <div className="value">{value}{unit && <small> {unit}</small>}</div>
      <div className="wf-note">{note}</div>
    </div>
  );
}

/**
 * The result in one glance: the selected strategy, and how far ahead of each benchmark it is.
 * `otherFill` is the same strategy's return under the fill rule that is not selected.
 */
export default function Headline({ group, row, rules, otherFill, correlation }) {
  const own = row.metrics, ihsg = group.ihsg.metrics, equal = group.equal.metrics;
  const ahead = group.rows.filter(r => r.metrics.totalReturn > ihsg.totalReturn).length;
  return (
    <div className="wf-hero">
      <div className="wf-lead">
        <div className="wf-label">{strategyOf(row.stream.base).name}, {rules.net ? 'after' : 'before'} costs</div>
        <div className="value">{percent(own.totalReturn, { sign: true })}</div>
        <div className="wf-label">
          since {day(group.start)}, when the index returned {percent(ihsg.totalReturn, { sign: true })}
        </div>
        <p className="wf-note">
          {rules.fill === 'next'
            ? `It would be ${percent(otherFill, { sign: true })} with trades at the previous close${row.stream.inception ? '' : ', the rule the test began with'}.`
            : `Trades at the previous close were never possible. At the next close it would be ${percent(otherFill, { sign: true })}.`}
        </p>
      </div>
      <div className="wf-tiles">
        <Tile label="Against IHSG" value={points(own.totalReturn - ihsg.totalReturn)} unit="points"
          note="The Jakarta Composite, which leaves out dividends" />
        <Tile label="Against equal weight" value={points(own.totalReturn - equal.totalReturn)} unit="points"
          note={`The same stocks with no optimizer returned ${percent(equal.totalReturn, { sign: true })}`} />
        <Tile label="Worst fall" value={percent(own.maxDrawdown)}
          note={`IHSG ${percent(ihsg.maxDrawdown)}. Sharpe ${ratio(own.sharpe)} against ${ratio(ihsg.sharpe)}`} />
        <Tile label="Setups beating IHSG" value={ahead} unit={`of ${group.rows.length}`}
          note={correlation == null ? 'Every model and strategy in the test'
            : `They move together (correlation ${correlation.toFixed(2)}), so read this as one result`} />
      </div>
    </div>
  );
}
