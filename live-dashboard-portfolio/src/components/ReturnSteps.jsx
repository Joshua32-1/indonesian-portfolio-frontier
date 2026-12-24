import { percent, points, strategyOf } from '../labels.js';

const NAMES = {
  dividends: 'Dividends, which IHSG leaves out',
  weights: 'How the optimizer weights them',
};

/** A walk from the index's return to the strategy's, one cause at a time. */
export default function ReturnSteps({ steps, row, stocks }) {
  const own = strategyOf(row.stream.base).name;
  let level = steps.from;
  const bars = [
    { name: 'IHSG', from: 0, to: steps.from, text: percent(steps.from, { sign: true }), color: 'var(--ihsg)' },
    ...steps.steps.map(({ id, value }) => {
      const bar = {
        name: NAMES[id] ?? `Choosing these ${stocks} stocks`, from: level, to: level + value, text: points(value),
        color: id === 'weights' ? 'var(--accent)' : 'var(--equal)',
      };
      level += value;
      return bar;
    }),
    { name: own, from: 0, to: steps.to, text: percent(steps.to, { sign: true }), color: 'var(--accent)' },
  ];
  const low = Math.min(0, ...bars.flatMap(b => [b.from, b.to])), high = Math.max(0, ...bars.flatMap(b => [b.from, b.to]));
  const at = v => ((v - low) / (high - low || 1)) * 100;

  return (
    <section className="wf-panel">
      <header>
        <div>
          <h2>Where the return came from</h2>
          <p>From the index to this strategy, in percentage points.</p>
        </div>
      </header>
      <ul className="wf-steps">
        {bars.map(b => {
          const left = Math.min(at(b.from), at(b.to)), right = Math.max(at(b.from), at(b.to));
          const down = b.to < b.from;
          return (
            <li key={b.name}>
              <span>{b.name}</span>
              <div className="track" style={{ '--key': b.color }}>
                <span className="zero" style={{ left: `${at(0)}%` }} />
                <i style={{ left: `${left}%`, width: `max(2px, ${right - left}%)` }} />
                <b style={down ? { right: `${100 - left}%` } : { left: `${right}%` }}>{b.text}</b>
              </div>
            </li>
          );
        })}
      </ul>
      {!steps.steps.some(s => s.id === 'dividends') && (
        <p className="wf-note wf-after">
          IHSG is a price index, so it leaves out dividends. The portfolio's returns include them, which makes the
          middle step look larger than stock selection alone.
        </p>
      )}
    </section>
  );
}
