import { useMemo } from 'react';
import ReturnChart, { useLegend, useNarrow, yearTicks } from '../../../live-dashboard-portfolio/src/components/ReturnChart.jsx';
import { percent } from '../../../live-dashboard-portfolio/src/labels.js';
import { STRATEGIES, resultKey, strategyOf } from '../settings.js';

/** Every book in a run as { key, name, color }, the chosen strategy first. */
export function booksIn(result, setup) {
  const chosen = resultKey(setup.strategy);
  const books = STRATEGIES.filter(s => (s.lambda ? s.lambda === result.params.lambda : true))
    .map(s => ({ key: resultKey(s.id), id: s.id, name: s.name, color: s.color }));
  return [
    ...books.sort((a, b) => (b.key === chosen) - (a.key === chosen)),
    { key: 'IHSG', name: 'IHSG', color: '#b1bece' },
    { key: 'EqualWeight', name: 'Equal weight', color: '#71839a' },
  ];
}

const falls = values => {
  let peak = -Infinity;
  return values.map(v => { peak = Math.max(peak, v); return (v / peak - 1) * 100; });
};

export default function GrowthPanel({ result, setup }) {
  const narrow = useNarrow();
  const side = setup.net ? 'net' : 'gross';
  const books = useMemo(() => booksIn(result, setup), [result, setup]);
  const [own] = books;
  const { shown, items } = useLegend(books);

  const data = useMemo(() => {
    const [ownFall, ihsgFall] = [own.key, 'IHSG'].map(key => falls(result.curves[key][side]));
    return result.dates.map((date, t) => ({
      date, ownFall: ownFall[t], ihsgFall: ihsgFall[t],
      ...Object.fromEntries(books.map(b => [b.key, result.curves[b.key][side][t]])),
    }));
  }, [result, books, own, side]);

  const axis = { data, ticks: yearTicks(result.dates, narrow), tickText: d => d.slice(0, 4), syncId: 'bt', right: narrow ? 44 : 158 };
  const last = data[data.length - 1];

  return (
    <section className="wf-panel">
      <header>
        <div>
          <h2>What 100 became</h2>
          <p>Every weekly close, {setup.net ? 'after' : 'before'} trading costs. The scale is logarithmic: equal heights are equal percentage moves.</p>
        </div>
      </header>
      <ul className="wf-legend">{items}</ul>
      <ReturnChart {...axis} growth named lines={shown} height={narrow ? 300 : 380}
        label={books.map(b => `${b.name} turned 100 into ${Math.round(last[b.key])}`).join(', ')} />
      <h3 className="wf-after">Fall from the previous high</h3>
      <ReturnChart {...axis} sign={false} steps={3} height={140}
        lines={[{ key: 'ownFall', name: strategyOf(setup.strategy).name, color: own.color }, { key: 'ihsgFall', name: 'IHSG', color: '#b1bece' }]}
        label={`Deepest fall: ${own.name} ${percent(Math.min(...data.map(d => d.ownFall)) / 100)}, IHSG ${percent(Math.min(...data.map(d => d.ihsgFall)) / 100)}`} />
    </section>
  );
}
