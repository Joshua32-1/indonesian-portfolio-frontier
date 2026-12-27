import study from '../survivorship.json';
import Intervals from '../../../live-dashboard-portfolio/src/components/Intervals.jsx';
import Status from '../../../live-dashboard-portfolio/src/components/Status.jsx';
import { pValue, percent } from '../../../live-dashboard-portfolio/src/labels.js';
import { signalOf, strategyOf } from '../settings.js';
import { PICKED, REAL } from './Hindsight.jsx';

const { maxSharpe, MinVar } = study.universes.dated;
const REAL_NAME = `${study.index} members at the time`;

const summary = ({ value, p }) => `${percent(value, { sign: true })}, ${pValue(p)}`;

function verdict({ value, p }) {
  if (p >= 0.05) return ['open', 'Not significant'];
  return value > 0 ? ['good', 'Significant at 5%'] : ['bad', 'Significantly behind'];
}

/**
 * Whether the lead over equal weight is more than luck, for the chosen setup and the ones beside it.
 * Under each is the same test on an index's real members, from the study that Hindsight explains.
 *
 * @param {object[]} props.rows  settings.js testRows() with `done` start weeks and, once all are in, `test`
 * @param {boolean} props.running  whether the tests that are missing are on their way
 * @param {Function|null} props.onRun  starts tests that are too slow to start by themselves
 */
export default function Evidence({ rows, setup, running, onRun }) {
  const own = rows.find(row => row.chosen);
  const starts = own.jobs.length;
  const waiting = new Set(rows.filter(row => row.test === undefined).flatMap(row => row.jobs.map(job => job.key))).size;
  const [kind, words] = own.test ? verdict(own.test) : [];
  const state = ({ test, done }) => {
    if (test) return summary(test);
    if (test === null) return 'Too short to test';
    return running ? `Testing${starts > 1 ? `, ${done} of ${starts}` : '…'}` : '–';
  };

  return (
    <section className="wf-panel">
      <header>
        <div>
          <h2>Does it beat equal weight?</h2>
          <p>
            The yearly lead over the same stocks at equal weight, {setup.net ? 'after' : 'before'} costs. Each bar is the
            range that fits the results, with 95% confidence. Where it crosses zero, luck alone could explain the lead.
          </p>
        </div>
        {own.test && <Status kind={kind}>{words}</Status>}
      </header>
      <ul className="wf-legend">
        <li><i className="bt-dot" style={{ '--key': PICKED }} />These stocks</li>
        <li><i className="bt-dot" style={{ '--key': REAL }} />{REAL_NAME}, default settings</li>
      </ul>
      <Intervals rows={rows.map(row => {
        const real = (row.signal ? maxSharpe[row.signal] : MinVar).lead;
        return {
          id: `${row.strategy} ${row.signal}`, chosen: row.chosen, figure: state(row), note: summary(real),
          name: <>{strategyOf(row.strategy).name}{row.signal && <span>{signalOf(row.signal).name}</span>}</>,
          bars: [...(row.test ? [{ ...row.test, color: PICKED, of: 'These stocks' }] : []), { ...real, color: REAL, of: REAL_NAME }],
        };
      })} />
      {onRun && waiting > 0 && (
        <p className="wf-after"><button type="button" className="bt-button" onClick={onRun}>Run the tests</button>{' '}
          <span className="wf-note">{waiting} runs, which take a while at this setting.</span></p>
      )}
      <p className="wf-note wf-after">
        {starts > 1 && `Each lead is the average over all ${starts} weeks the test could have started in; the result above is one of them. `}
        A p-value can't see that these stocks were picked with hindsight, or that the best of many setups was kept. The {study.index}
        {' '}test holds whatever that index of 45 large stocks held at each date, so nobody could pick the winners.
      </p>
    </section>
  );
}
