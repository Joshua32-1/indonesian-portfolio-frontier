import { day } from '../../../live-dashboard-portfolio/src/labels.js';
import { COST, DEFAULT_WINDOW_START } from '../backtestEngine.js';

/** How a run works, and what it leaves out. */
export default function Limits({ result, hasViews }) {
  return (
    <section className="wf-panel">
      <header><h2>How it works, and what it can't tell you</h2></header>
      <div className="wf-method">
        <div>
          <h3>Each rebalance</h3>
          <ul>
            <li>Uses prices up to that Friday's close and analyst targets published by then. Nothing later.</li>
            <li>
              Measures risk from daily volatility and a year of weekly correlations. To temper noise, volatilities are
              pulled toward their average and correlations toward zero.
            </li>
            <li>
              Blends the chosen expected return with the prior, using Black-Litterman. The prior is the return at which
              the fallback portfolio would already be the best one.
            </li>
            <li>
              Pays {COST.feeBuyBps / 100}% to buy, {COST.feeSellBps / 100}% to sell, and a spread
              of {COST.halfSpreadFloorBps / 100}% to {COST.halfSpreadCeilBps / 100}% that widens for less traded stocks.
            </li>
            <li>Measures Sharpe against the BI-Rate in force that week.</li>
          </ul>
        </div>
        <div>
          <h3>Limits</h3>
          <ul>
            <li>The stocks were chosen today. The hindsight chart above shows how much that is worth.</li>
            <li>It trades at the same Friday close it computes weights from. A real order would fill later.</li>
            <li>The market cap prior uses today's share counts. The live test uses the square root of market cap.</li>
            {hasViews && (
              <li>
                Every analyst target gets the same trust, because how many analysts stood behind it is only on record from
                2026. The live test trusts well-covered stocks more.
              </li>
            )}
            {result.params.lambda != null && (
              <li>
                Tail-aware weights come from a short search over simulated returns, so that a run takes seconds. A longer
                search can move the result by a point or so a year.
              </li>
            )}
            <li>Limits per stock and sector are applied after optimizing, which is not quite the best portfolio under them.</li>
            <li>
              It starts no earlier than {day(DEFAULT_WINDOW_START)}, when Bank Indonesia moved to a new policy rate about 1.25 points
              lower.
            </li>
          </ul>
        </div>
      </div>
      {result.warnings.length > 0 && (
        <ul className="wf-note wf-after bt-warnings">{result.warnings.map(w => <li key={w}>{w}</li>)}</ul>
      )}
    </section>
  );
}
