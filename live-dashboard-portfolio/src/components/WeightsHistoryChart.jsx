import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { day, percent } from '../labels.js';
import { useNarrow, yearTicks } from './ReturnChart.jsx';

// Seven validated hues in fixed order; everything else is one neutral band, never an eighth hue.
const HUES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef'];
const REST = '#3a4d66';
const tick = { fill: '#8596ab', fontSize: 12 };

function Tip({ active, payload, label, bands }) {
  const row = active && payload?.[0]?.payload;
  if (!row) return null;
  return (
    <div className="wf-tip">
      <time>{day(label)}</time>
      <ul>
        {bands.filter(b => row[b.key] > 0).map(b => (
          <li key={b.key}><i className="wf-key" style={{ '--key': b.color }} /><b>{percent(row[b.key] / 100)}</b><span>{b.key}</span></li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Stacked history of a strategy's target weights across its rebalances.
 * @param {Array}    weightRows  [{ date, [ticker]: weight% }]
 * @param {string[]} order       tickers by average weight, largest first
 * @param {string}   end         the day up to which the last of them was held
 */
export default function WeightsHistoryChart({ weightRows, order, end }) {
  const narrow = useNarrow();
  const named = order.slice(0, HUES.length);
  const bands = [...named.map((key, i) => ({ key, color: HUES[i] })), { key: 'Others', color: REST }];
  const data = weightRows.map(row => {
    const out = { date: row.date };
    for (const t of named) out[t] = row[t] ?? 0;
    out.Others = Math.max(0, +(100 - named.reduce((s, t) => s + out[t], 0)).toFixed(2));
    return out;
  });
  // Each step starts at its rebalance, so without this the newest one would have no width.
  if (end > data[data.length - 1].date) data.push({ ...data[data.length - 1], date: end });
  const years = Date.parse(end) - Date.parse(data[0].date) > 550 * 86400000;
  return (
    <>
      <ul className="wf-legend">
        {bands.map(b => <li key={b.key}><i className="wf-key band" style={{ '--key': b.color, opacity: 1 }} />{b.key}</li>)}
      </ul>
      <figure aria-label="Target weights over time, stacked by stock">
        <ResponsiveContainer width="100%" height={narrow ? 240 : 300}>
          <AreaChart data={data} margin={{ top: 6, right: 20, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="#13233a" vertical={false} />
            <XAxis dataKey="date" ticks={years ? yearTicks(data.map(d => d.date), narrow) : undefined}
              tickFormatter={d => (years ? d.slice(0, 4) : day(d, false))} minTickGap={years ? 0 : 40} tick={tick} axisLine={false} tickLine={false} />
            <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={v => `${v}%`} tick={tick} axisLine={false} tickLine={false} width={46} />
            {bands.map(b => (
              <Area key={b.key} dataKey={b.key} stackId="w" type="stepAfter" stroke="#07111e" strokeWidth={1} fill={b.color} fillOpacity={1} isAnimationActive={false} />
            ))}
            <Tooltip content={<Tip bands={bands} />} cursor={{ stroke: '#e8eef6', strokeOpacity: 0.5 }} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </figure>
    </>
  );
}
