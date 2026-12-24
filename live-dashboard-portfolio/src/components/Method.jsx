import { COST } from '../math/transactionCosts.js';
import { REPO } from '../labels.js';

/** How the numbers are made, and everything that has gone wrong with the record. */
export default function Method({ stocks, second }) {
  return (
    <section className="wf-panel">
      <header><h2>{second ? 'How it works' : 'How it works, and what has gone wrong'}</h2></header>
      <div className="wf-method">
        <div>
          <h3>Every week</h3>
          <ul>
            <li>
              The optimizer runs on the same {stocks} stocks and commits its weights to GitHub. The{' '}
              <a href={`${REPO}/commits/main/live-dashboard-portfolio/data/portfolios.json`}>commit history</a> shows when.
            </li>
            <li>
              Expected returns blend {second ? 'the chosen source' : 'analyst price targets'} with a prior: the returns at
              which a plain fallback portfolio would already be the best one. The market cap fallback uses the square root
              of each company's value, so a few giants don't fill it.
            </li>
            <li>
              Risk comes from daily volatility and about two years of weekly correlations, as far back as the newest stock
              allows. To temper noise, volatilities are pulled toward their average and correlations toward zero.
            </li>
            <li>Trades fill at the next market close. Holdings then drift with prices until the following rebalance.</li>
            <li>
              Costs are {COST.feeBuyBps / 100}% to buy and {COST.feeSellBps / 100}% to sell, plus a spread
              of {COST.halfSpreadFloorBps / 100}% to {COST.halfSpreadCeilBps / 100}% that widens for less traded stocks.
            </li>
            <li>Returns include dividends. IHSG does not, because it is a price index.</li>
          </ul>
        </div>
        {second ? <Differences /> : <Flaws />}
      </div>
    </section>
  );
}

function Differences() {
  return (
    <div>
      <h3>What differs from the first test</h3>
      <ul>
        <li>Only the source of expected return changes between its setups: analyst targets, each stock's past year, or both.</li>
        <li>No stock can go above 20%. Without that limit the 1-year return would have started with 80% in one stock.</li>
        <li>Weekly prices are lined up correctly, which the first test got wrong. Analyst targets are in both tests, so the two can be compared.</li>
      </ul>
    </div>
  );
}

function Flaws() {
  return (
    <div>
      <h3>Flaws in the record</h3>
      <ul>
        <li>
          Six stocks have their weekly prices paired with the wrong week, so the optimizer sees too little correlation
          between them and the rest. It stays that way because changing a model during its test would break the
          comparison. To 18 December, the right weeks would have given Max Sharpe about 1 point more and min variance
          about 1.4 points less.
        </li>
        <li>
          The weights for 30 June and 5 July were recomputed on 10 July after a maths fix, using the inputs of those
          dates. No row has been edited since.
        </li>
        <li>
          The turnover-brake versions of each setup were added on 7 July and filled in from the start by a fixed
          formula. An earlier six-strategy trial from 8 June was dropped when this test replaced it.
        </li>
        <li>There was no rebalance on 25 October: a server shut down mid-run, so that week kept its old weights.</li>
        <li>
          The weights due on 13 December were committed the next day, during Monday's session. That is still before
          the close they trade at.
        </li>
        <li>
          Until late December 2026 this page averaged log returns, which understated every portfolio by about 2
          points, and assumed trades at the previous close, which flattered most of them. Both are fixed.
        </li>
      </ul>
    </div>
  );
}
