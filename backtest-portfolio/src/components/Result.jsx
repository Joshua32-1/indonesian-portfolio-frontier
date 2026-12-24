import { Tile } from '../../../live-dashboard-portfolio/src/components/Headline.jsx';
import { day, percent, points, ratio } from '../../../live-dashboard-portfolio/src/labels.js';
import { resultKey, signalOf, strategyOf } from '../settings.js';

/** The numbers for one side of the costs switch. */
export const scores = (metrics, net) => ({
  annual: net ? metrics.annReturn : metrics.grossAnnReturn,
  sharpe: net ? metrics.sharpe : metrics.grossSharpe,
  fall: net ? metrics.maxDrawdown : metrics.grossMaxDrawdown,
});

/**
 * The result in one glance. `starts` are the same rules on other rebalance calendars, of which
 * there are `checks` to wait for: how far they spread is how much of the headline is timing.
 */
export default function Result({ result, setup, starts, checks }) {
  const { net } = setup;
  const key = resultKey(setup.strategy);
  const [own, equal, ihsg] = [key, 'EqualWeight', 'IHSG'].map(k => scores(result.metrics[k], net));
  const range = [own.annual, ...starts.map(r => scores(r.metrics[key], net).annual)];
  const yearly = value => percent(value, { sign: true });
  const { name } = strategyOf(setup.strategy);
  const { start, end, nTickers, nAtStart } = result.window;

  return (
    <div className="wf-hero">
      <div className="wf-lead">
        <div className="wf-label">
          {name}{setup.strategy !== 'MinVar' && ` ${signalOf(setup.signal).phrase}`}, {net ? 'after' : 'before'} costs
        </div>
        <div className="value">{yearly(own.annual)}</div>
        <div className="wf-label">a year on {nTickers} stocks, {day(start)} to {day(end)}</div>
        {nAtStart < nTickers && (
          <p className="wf-note">{nTickers - nAtStart} of them listed along the way. Nobody could have picked those at the start.</p>
        )}
        {checks > 0 && (
          <p className="wf-note">
            {starts.length < checks ? 'The start week matters. Checking the others…'
              : `The same rules started in other weeks made ${yearly(Math.min(...range))} to ${yearly(Math.max(...range))} a year.`}
          </p>
        )}
      </div>
      <div className="wf-tiles">
        <Tile label="Against IHSG, a year" value={points(own.annual - ihsg.annual)} unit="points"
          note={`The index made ${yearly(ihsg.annual)}, leaving out dividends`} />
        <Tile label="Against equal weight" value={points(own.annual - equal.annual)} unit="points"
          note={`The same stocks with no optimizer made ${yearly(equal.annual)}`} />
        <Tile label="Worst fall" value={percent(-own.fall)} note={`IHSG ${percent(-ihsg.fall)}, equal weight ${percent(-equal.fall)}`} />
        <Tile label="Sharpe" value={ratio(own.sharpe)} note={`IHSG ${ratio(ihsg.sharpe)}, equal weight ${ratio(equal.sharpe)}`} />
      </div>
    </div>
  );
}
