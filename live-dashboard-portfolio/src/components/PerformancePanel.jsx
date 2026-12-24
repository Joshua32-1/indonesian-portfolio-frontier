import { useMemo, useState } from 'react';
import { drawdowns, spreadByDay } from '../math/forwardTest.js';
import { STRATEGIES, day, monthName, percent, strategyOf } from '../labels.js';
import ReturnChart, { useLegend, useNarrow } from './ReturnChart.jsx';

const BENCHMARKS = [
  { key: 'ihsg', name: 'IHSG', color: '#b1bece' },
  { key: 'equal', name: 'Equal weight', color: '#71839a' },
];

/** The first trading day of each month, so ticks land on real rows. */
const monthStarts = dates => dates.filter((d, i) => i > 0 && d.slice(0, 7) !== dates[i - 1].slice(0, 7));

export default function PerformancePanel({ group, row }) {
  const narrow = useNarrow();
  const [view, setView] = useState('one');
  const strategy = strategyOf(row.stream.base);

  const siblings = useMemo(() => STRATEGIES.map(s => ({
    ...s,
    row: group.rows.find(r => r.stream.base === s.id
      && ['methodology', 'prior', 'tau', 'kappa', 'signal'].every(k => r.stream[k] === row.stream[k])),
  })).filter(s => s.row), [group, row]);

  const data = useMemo(() => {
    const spread = spreadByDay(group.rows);
    const own = drawdowns(row.series), market = drawdowns(group.ihsg.series);
    return row.series.map(({ date, value }, t) => ({
      date,
      own: value - 100,
      ihsg: group.ihsg.series[t].value - 100,
      equal: group.equal.series[t].value - 100,
      range: [spread[t].low - 100, spread[t].high - 100],
      ownFall: own[t] * 100,
      ihsgFall: market[t] * 100,
      ...Object.fromEntries(siblings.map(s => [s.id, s.row.series[t].value - 100])),
    }));
  }, [group, row, siblings]);

  const all = view === 'all';
  const lines = [
    ...(all ? siblings.map(s => ({ key: s.id, name: s.name, color: s.color })) : [{ key: 'own', name: strategy.name, color: '#338ced' }]),
    ...BENCHMARKS,
  ];
  const { shown, items } = useLegend(lines);
  const band = all ? null : { key: 'range', name: `all ${group.rows.length} setups`, color: '#338ced' };
  const axis = { data, ticks: monthStarts(data.map(d => d.date)), tickText: monthName, syncId: 'wf' };
  const right = all ? 8 : narrow ? 58 : 158; // the same in both charts, so their dates line up

  return (
    <section className="wf-panel">
      <header>
        <h2>Return since the start</h2>
        <div className="wf-switch">
          <button type="button" aria-pressed={!all} onClick={() => setView('one')}>{strategy.name}</button>
          <button type="button" aria-pressed={all} onClick={() => setView('all')}>All six strategies</button>
        </div>
      </header>

      <ul className="wf-legend">
        {items}
        {band && <li><i className="wf-key band" style={{ '--key': band.color }} />Range of {band.name}</li>}
      </ul>
      {/* Too many lines end together in the six-strategy view to name each one there. */}
      <ReturnChart {...axis} lines={shown} band={band} height={narrow ? 300 : 400} named={!all} right={right}
        label={`Return since ${day(group.start)}: ${strategy.name} ${percent(row.metrics.totalReturn, { sign: true })}, IHSG ${percent(group.ihsg.metrics.totalReturn, { sign: true })}, equal weight ${percent(group.equal.metrics.totalReturn, { sign: true })}`} />

      <h3 className="wf-after">Fall from the previous high</h3>
      <ReturnChart {...axis} height={140} steps={3} sign={false} right={right}
        lines={[{ key: 'ownFall', name: strategy.name, color: '#338ced' }, { key: 'ihsgFall', name: 'IHSG', color: '#b1bece' }]}
        label={`Deepest fall: ${strategy.name} ${percent(row.metrics.maxDrawdown)}, IHSG ${percent(group.ihsg.metrics.maxDrawdown)}`} />
    </section>
  );
}
