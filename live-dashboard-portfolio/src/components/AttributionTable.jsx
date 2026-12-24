import { percent, points } from '../labels.js';

/** A bar from a shared zero line: gains to the right, losses to the left. */
function Bar({ value, low, high }) {
  const at = v => ((v - low) / (high - low || 1)) * 100;
  const from = Math.min(at(0), at(value)), to = Math.max(at(0), at(value));
  return (
    <div style={{ position: 'relative', height: 10, minWidth: 120 }} aria-hidden="true">
      <i style={{ position: 'absolute', left: `${at(0)}%`, top: -8, bottom: -8, width: 1, background: '#3b5474' }} />
      <i style={{ position: 'absolute', left: `${from}%`, width: `max(1px, ${to - from}%)`, height: 10, borderRadius: 2, background: value < 0 ? '#eb6263' : '#338ced' }} />
    </div>
  );
}

/**
 * Per-stock return and risk contribution.
 * @param {Array}  rows         from buildLiveAttribution, largest contribution first
 * @param {number} costContrib  what trading costs took off (≤ 0)
 */
export default function AttributionTable({ rows, costContrib = 0 }) {
  const held = rows.filter(r => r.avgWeight > 0);
  const values = [...held.map(r => r.returnContrib), costContrib, 0];
  const low = Math.min(...values), high = Math.max(...values);
  return (
    <div className="wf-scroll">
      <table className="wf-table">
        <thead>
          <tr>
            <th scope="col">Stock</th><th scope="col">Average weight</th><th scope="col">Added, points</th>
            <th scope="col" style={{ width: '40%' }} aria-label="Added, as a bar" /><th scope="col">Share of risk</th>
          </tr>
        </thead>
        <tbody>
          {held.map(r => (
            <tr key={r.ticker}>
              <th scope="row">{r.ticker}</th>
              <td>{percent(r.avgWeight)}</td>
              <td>{points(r.returnContrib)}</td>
              <td><Bar value={r.returnContrib} low={low} high={high} /></td>
              <td>{percent(r.riskContrib)}</td>
            </tr>
          ))}
          {costContrib < 0 && (
            <tr className="quiet">
              <th scope="row">Trading costs</th><td>–</td><td>{points(costContrib)}</td>
              <td><Bar value={costContrib} low={low} high={high} /></td><td>–</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
