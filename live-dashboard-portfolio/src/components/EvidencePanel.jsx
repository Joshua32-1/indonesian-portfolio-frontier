import Status from './Status.jsx';
import { verdictDate } from '../math/forwardTest.js';
import { day, pValue, percent, strategyOf } from '../labels.js';

function axisFor(rows) {
  const reach = Math.max(...rows.flatMap(r => [Math.abs(r.test.low), Math.abs(r.test.high)])) * 100;
  const step = [5, 10, 20, 25, 50, 100, 200].find(s => reach / s <= 3) ?? 500;
  const low = Math.floor(Math.min(...rows.map(r => r.test.low * 100), 0) / step) * step;
  const high = Math.ceil(Math.max(...rows.map(r => r.test.high * 100), 0) / step) * step;
  const at = v => `${((v - low) / (high - low)) * 100}%`;
  return { at, ticks: Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => low + i * step) };
}

/** Yearly outperformance with its 95% interval, for this strategy and for the average of all of them. */
export default function EvidencePanel({ group, row, own, overall }) {
  const name = strategyOf(row.stream.base).name;
  const n = group.rows.length;
  if (!own?.ihsg || !overall) {
    return (
      <section className="wf-panel">
        <header><h2>Could this be luck?</h2></header>
        <p className="wf-note">{row.series.length < 21 ? 'There is too little record to test yet.' : 'Running the tests…'}</p>
      </section>
    );
  }

  const rows = [
    { label: `${name} against IHSG`, test: own.ihsg, color: 'var(--accent)' },
    { label: `${name} against equal weight`, test: own.equal, color: 'var(--accent)' },
    { label: `Average of ${n} against IHSG`, test: overall.ihsg.average, color: 'var(--equal)' },
    { label: `Average of ${n} against equal weight`, test: overall.equal.average, color: 'var(--equal)' },
  ];
  const axis = axisFor(rows);
  const proven = rows.slice(0, 2).every(r => r.test.p < 0.05 && r.test.annual > 0);
  const verdict = verdictDate(group.start);
  const final = row.series.at(-1).date >= verdict;

  return (
    <section className="wf-panel">
      <header>
        <div>
          <h2>Could this be luck?</h2>
          <p>
            Each bar is the range of yearly outperformance that fits the record so far, with 95% confidence.
            {' '}Where a bar crosses zero, luck alone could explain the result.
          </p>
        </div>
        <Status kind={proven ? 'good' : 'open'}>
          {proven ? 'Significant at 5%' : 'Not significant yet'}{!final && ' (interim)'}
        </Status>
      </header>

      <div className="wf-rows">
        {rows.map(({ label, test, color }) => (
          <div className="wf-ci" key={label}>
            <div>{label}</div>
            <div className="wf-track" style={{ '--key': color }} role="img"
              aria-label={`${percent(test.annual, { sign: true })} a year, between ${percent(test.low, { sign: true })} and ${percent(test.high, { sign: true })}`}
              title={`${percent(test.annual, { sign: true })} a year, 95% interval ${percent(test.low, { sign: true })} to ${percent(test.high, { sign: true })}`}>
              <i className="zero" style={{ left: axis.at(0) }} />
              <i className="range" style={{ left: axis.at(test.low * 100), right: `calc(100% - ${axis.at(test.high * 100)})` }} />
              <i className="dot" style={{ left: axis.at(test.annual * 100) }} />
            </div>
            <div className="p">{percent(test.annual, { sign: true, digits: 0 })} a year<span>{pValue(test.p)}</span></div>
          </div>
        ))}
        <div className="wf-ci wf-ci-axis" aria-hidden="true">
          <span />
          <div className="wf-track">
            {axis.ticks.map(t => <span className="tick" key={t} style={{ left: axis.at(t) }}>{percent(t / 100, { sign: true, digits: 0 })}</span>)}
          </div>
          <span />
        </div>
      </div>

      <p className="wf-note wf-after">
        {final
          ? `This is the final reading: the test was set to be judged on ${day(verdict)}.`
          : `The test is judged once, on ${day(verdict)}, a date fixed before it began. Checking daily and stopping on a good day would make luck look like skill.`}
        {' '}Picking the best of the {n} setups and correcting for the choice gives {pValue(overall.ihsg.best.p)} against
        IHSG and {pValue(overall.equal.best.p)} against equal weight.
      </p>
    </section>
  );
}
