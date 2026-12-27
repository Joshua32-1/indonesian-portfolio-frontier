import { Tile } from '../../../live-dashboard-portfolio/src/components/Headline.jsx';
import { day, pValue, percent, points, ratio } from '../../../live-dashboard-portfolio/src/labels.js';
import { resultKey, signalOf, strategyOf } from '../settings.js';

/** The numbers for one side of the costs switch. */
export const scores = (metrics, net) => ({
  annual: net ? metrics.annReturn : metrics.grossAnnReturn,
  sharpe: net ? metrics.sharpe : metrics.grossSharpe,
  fall: net ? metrics.maxDrawdown : metrics.grossMaxDrawdown,
});

/**
 * The result in one glance. `tested` is the same setup from every week it could have started in: how
 * far those spread is how much of the headline is timing, and their average lead over equal weight
 * is the one to believe. Null while the shown result is out of date.
 */
export default function Result({ result, setup, tested, checking }) {
  const { net } = setup;
  const key = resultKey(setup.strategy);
  const [own, equal, ihsg] = [key, 'EqualWeight', 'IHSG'].map(k => scores(result.metrics[k], net));
  const yearly = value => percent(value, { sign: true });
  const complete = tested?.done === tested?.jobs.length ? tested : null;
  const range = [own, ...(complete?.runs ?? []).map(r => scores(r.metrics[key], net))].map(s => s.annual);
  const lead = complete?.test && (complete.runs.length > 1
    ? `Over every start week the lead averages ${points(complete.test.value)}, ${pValue(complete.test.p)}`
    : `The lead has ${pValue(complete.test.p)}`);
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
        {(complete ? complete.runs.length > 1 : checking) && (
          <p className="wf-note">
            {!complete ? 'The start week matters. Checking the others…'
              : `The same rules started in other weeks made ${yearly(Math.min(...range))} to ${yearly(Math.max(...range))} a year.`}
          </p>
        )}
      </div>
      <div className="wf-tiles">
        <Tile label="Against IHSG, a year" value={points(own.annual - ihsg.annual)} unit="points"
          note={`The index made ${yearly(ihsg.annual)}, leaving out dividends`} />
        <Tile label="Against equal weight" value={points(own.annual - equal.annual)} unit="points"
          note={`The same stocks with no optimizer made ${yearly(equal.annual)}${lead ? `. ${lead}` : ''}`} />
        <Tile label="Worst fall" value={percent(-own.fall)} note={`IHSG ${percent(-ihsg.fall)}, equal weight ${percent(-equal.fall)}`} />
        <Tile label="Sharpe" value={ratio(own.sharpe)} note={`IHSG ${ratio(ihsg.sharpe)}, equal weight ${ratio(equal.sharpe)}`} />
      </div>
    </div>
  );
}
