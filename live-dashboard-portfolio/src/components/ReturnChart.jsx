import { useEffect, useState } from 'react';
import {
  Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { day, percent } from '../labels.js';

const GRID = '#13233a', AXIS = '#8596ab', ZERO = '#3b5474';
const tick = { fill: AXIS, fontSize: 12 };
const TOP = 10, BOTTOM = 26;

export function useNarrow() {
  const query = '(max-width: 720px)';
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setNarrow(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return narrow;
}

/** The first of `dates` in each new year, or every other one where there is little room. */
export function yearTicks(dates, narrow) {
  const firsts = dates.filter((d, i) => i > 0 && d.slice(0, 4) !== dates[i - 1].slice(0, 4));
  return narrow ? firsts.filter((_, i) => i % 2 === firsts.length % 2) : firsts;
}

/**
 * An axis that hugs the data, with ticks only at round steps. `place` maps a value to its distance
 * from the top of the plot, from 0 to 1.
 */
function percentAxis(values, count) {
  const low = Math.min(...values, 0), high = Math.max(...values, 0);
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find(s => (high - low) / s <= count) ?? 1000;
  const pad = (high - low) * 0.03;
  const domain = [low < 0 ? low - pad : 0, high > 0 ? high + pad : 0];
  const ticks = [];
  for (let t = Math.ceil(domain[0] / step) * step; t <= domain[1]; t += step) ticks.push(t);
  return { domain, ticks, base: 0, scale: 'linear', place: v => (domain[1] - v) / (domain[1] - domain[0]) };
}

/** The value of 100 invested at the start, on a log axis: equal heights are equal percentage moves. */
function growthAxis(values, count) {
  const domain = [Math.min(...values) * 0.97, Math.max(...values) * 1.03];
  const ladders = [[1], [1, 3], [1, 2, 5], [1, 1.5, 2, 3, 4, 6, 8], [1, 1.2, 1.4, 1.6, 1.8, 2, 2.4, 2.8, 3.2, 4, 5, 6, 7, 8, 9]];
  const ticksOf = steps => [1, 10, 100, 1000, 10000, 100000].flatMap(ten => steps.map(s => s * ten))
    .filter(t => t >= domain[0] && t <= domain[1]);
  const ticks = ladders.map(ticksOf).find(t => t.length >= count) ?? ticksOf(ladders.at(-1));
  const [bottom, top] = domain.map(Math.log);
  return { domain, ticks, base: 100, scale: 'log', place: v => (top - Math.log(v)) / (top - bottom) };
}

function Tip({ active, payload, label, lines, band, show }) {
  const row = active && payload?.[0]?.payload;
  if (!row) return null;
  return (
    <div className="wf-tip">
      <time>{day(label)}</time>
      <ul>
        {[...lines].sort((a, b) => row[b.key] - row[a.key]).map(l => (
          <li key={l.key}>
            <i className="wf-key" style={{ '--key': l.color }} />
            <b>{show(row[l.key])}</b>
            <span>{l.name}</span>
          </li>
        ))}
        {band && (
          <li>
            <i className="wf-key band" style={{ '--key': band.color }} />
            <b>{show(row[band.key][0])}</b>
            <span>to {show(row[band.key][1])}, {band.name}</span>
          </li>
        )}
      </ul>
    </div>
  );
}

/**
 * Names each line at its right end. A label that would touch a more important one is left
 * to the legend, because nudging it aside would detach it from its line.
 */
function endLabels(lines, rows, { place, show, plotHeight, narrow }) {
  const last = rows[rows.length - 1];
  const y = key => TOP + place(last[key]) * plotHeight;
  const placed = [];
  return Object.fromEntries(lines.map(line => {
    const at = y(line.key);
    const clear = placed.every(other => Math.abs(other - at) >= 17);
    if (clear) placed.push(at);
    const text = show(last[line.key]);
    return [line.key, clear && (({ x, y: lineY, index }) => (index !== rows.length - 1 ? null : (
      <text x={x + 9} y={lineY + 4} fill="#e8eef6" fontSize={13} fontWeight={600}>
        {text}{!narrow && <tspan dx={6} fill="#b1bece" fontWeight={400}>{line.name}</tspan>}
      </text>
    )))];
  }));
}

/**
 * Returns over time, in percent, or as the growth of 100.
 *
 * @param {object[]} data    [{ date, [key]: percent, or the value of 100 }]
 * @param {object[]} lines   [{ key, name, color }], most important first
 * @param {object}   [band]  { key, name, color } for a shaded [low, high] range
 * @param {string[]} ticks   dates to mark on the x axis, formatted by `tickText`
 * @param {boolean}  [named] write each line's name and last value at its end
 * @param {boolean}  [sign]  print "+" on gains
 * @param {boolean}  [growth] the values are what 100 has become, drawn on a log axis
 * @param {string}   label   what the chart shows, for screen readers
 */
export default function ReturnChart({
  data, lines, band, ticks, tickText, height, label, named = false, sign = true, growth = false, steps = 5, right, syncId,
}) {
  const narrow = useNarrow();
  const values = data.flatMap(d => [...lines.map(l => d[l.key]), ...(band ? d[band.key] : [])]);
  const axis = growth ? growthAxis(values, Math.min(steps, 4)) : percentAxis(values, steps);
  const show = growth ? v => Math.round(v).toLocaleString('en') : v => percent(v / 100, { sign });
  const labels = named ? endLabels(lines, data, { place: axis.place, show, plotHeight: height - TOP - BOTTOM, narrow }) : {};
  return (
    <figure aria-label={label}>
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart data={data} syncId={syncId} margin={{ top: TOP, right: right ?? (named ? (narrow ? 58 : 158) : 8), bottom: 0, left: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} syncWithTicks />
          <XAxis dataKey="date" ticks={ticks} tickFormatter={tickText} tick={tick} axisLine={false} tickLine={false} height={BOTTOM} />
          <YAxis domain={axis.domain} ticks={axis.ticks} scale={axis.scale}
            tickFormatter={growth ? show : v => percent(v / 100, { sign, digits: 0 })}
            tick={tick} axisLine={false} tickLine={false} width={narrow ? 46 : 54} />
          <ReferenceLine y={axis.base} stroke={ZERO} />
          {band && <Area dataKey={band.key} type="linear" stroke="none" fill={band.color} fillOpacity={0.16} isAnimationActive={false} activeDot={false} />}
          {[...lines].reverse().map(l => (
            <Line key={l.key} dataKey={l.key} name={l.name} type="linear" stroke={l.color} strokeWidth={2} strokeLinecap="round"
              strokeLinejoin="round" dot={false} activeDot={{ r: 4, stroke: '#07111e', strokeWidth: 2 }}
              label={labels[l.key] || false} isAnimationActive={false} />
          ))}
          <Tooltip content={<Tip lines={lines} band={band} show={show} />} cursor={{ stroke: ZERO }} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </figure>
  );
}

/** Which lines are showing, and the legend that switches them. The last one can't be hidden. */
export function useLegend(lines) {
  const [hidden, setHidden] = useState(() => new Set());
  const shown = lines.filter(l => !hidden.has(l.key));
  const toggle = key => setHidden(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key);
    else if (shown.length > 1) next.add(key);
    return next;
  });
  const items = lines.map(l => (
    <li key={l.key}>
      <button type="button" aria-pressed={!hidden.has(l.key)} onClick={() => toggle(l.key)}>
        <i className="wf-key" style={{ '--key': l.color }} />{l.name}
      </button>
    </li>
  ));
  return { shown, items };
}
