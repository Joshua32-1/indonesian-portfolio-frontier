import Intervals from './Intervals.jsx';
import Status from './Status.jsx';
import { verdictDate } from '../math/forwardTest.js';
import { day, pValue, percent, strategyOf } from '../labels.js';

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

      <Intervals rows={rows.map(({ label, test, color }) => ({
        id: label, name: label, bars: [{ value: test.annual, low: test.low, high: test.high, color }],
        figure: `${percent(test.annual, { sign: true, digits: 0 })} a year`, note: pValue(test.p),
      }))} />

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
