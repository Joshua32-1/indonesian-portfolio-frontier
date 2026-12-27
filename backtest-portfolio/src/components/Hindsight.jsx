import study from '../survivorship.json';
import { day, percent } from '../../../live-dashboard-portfolio/src/labels.js';
import { SIGNALS } from '../settings.js';

const { today, dated } = study.universes;
const ROWS = [
  ...SIGNALS.map(s => ({ id: s.id, name: s.name, picked: today.maxSharpe[s.id], real: dated.maxSharpe[s.id] })),
  { id: 'equal', name: 'Equal weight', picked: today.EqualWeight, real: dated.EqualWeight },
];
const index = dated.IHSG.annReturn;
const behind = ROWS.every(r => r.real.annReturn < index);

const STEP = 10;
const values = ROWS.flatMap(r => [r.picked.annReturn, r.real.annReturn]).map(v => v * 100);
const low = Math.floor(Math.min(...values) / STEP) * STEP, high = Math.ceil(Math.max(...values) / STEP) * STEP;
const at = v => `${((v * 100 - low) / (high - low)) * 100}%`;
const yearly = v => percent(v, { sign: true });

/** Stocks chosen with hindsight, and an index's members as they were at each date. */
export const PICKED = '#338ced', REAL = '#00a888';

/**
 * How much of a backtest is hindsight about which stocks to run it on: one study, run offline by
 * scripts/survivorship.mjs because it needs every stock that has ever been in the index.
 */
export default function Hindsight({ signal }) {
  return (
    <section className="wf-panel">
      <header>
        <div>
          <h2>Most of that return is hindsight</h2>
          <p>
            The stocks above were chosen recently, by someone who could see how they had done. To measure what that is worth,
            the same optimizer ran on the {study.index} index twice: with today's members at every past date, and with the
            members as they really were.
            {behind && ' With the real members, no source of expected return beat the market.'}
          </p>
        </div>
      </header>
      <ul className="wf-legend">
        <li><i className="bt-dot" style={{ '--key': REAL }} />Members at the time</li>
        <li><i className="bt-dot" style={{ '--key': PICKED }} />Today's members</li>
        <li><i className="bt-rule" />IHSG, {yearly(index)} a year</li>
      </ul>
      <div className="wf-rows bt-gap">
        {ROWS.map(({ id, name, picked, real }) => {
          const [from, to] = [real.annReturn, picked.annReturn];
          return (
            <div className={`wf-ci${id === signal ? ' on' : ''}`} key={id}>
              <div>{name}</div>
              <div className="wf-track" role="img" title={`${name}: ${yearly(from)} a year with the members at the time, ${yearly(to)} with today's`}
                aria-label={`${yearly(from)} a year with the members at the time, ${yearly(to)} with today's members`}>
                <i className="zero" style={{ left: at(index) }} />
                <i className="range" style={{ left: at(Math.min(from, to)), right: `calc(100% - ${at(Math.max(from, to))})` }} />
                <i className="dot" style={{ left: at(from), '--key': REAL }} />
                <i className="dot" style={{ left: at(to), '--key': PICKED }} />
              </div>
              <div className="p">{yearly(from)}<span>{yearly(to)} with today's</span></div>
            </div>
          );
        })}
        <div className="wf-ci wf-ci-axis" aria-hidden="true">
          <span />
          <div className="wf-track">
            {Array.from({ length: (high - low) / STEP + 1 }, (_, i) => low + i * STEP).map(t => (
              <span className="tick" key={t} style={{ left: at(t / 100) }}>{percent(t / 100, { sign: true, digits: 0 })}</span>
            ))}
          </div>
          <span />
        </div>
      </div>
      <p className="wf-note wf-after">
        Return a year from quarterly Max Sharpe after costs, market cap prior, {day(study.window.start)} to {day(study.window.end)}.
        {' '}Each figure is the average of all {study.starts} start weeks.
      </p>
    </section>
  );
}
