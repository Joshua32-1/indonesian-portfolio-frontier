import WeightsHistoryChart from '../../../live-dashboard-portfolio/src/components/WeightsHistoryChart.jsx';
import AttributionTable from '../../../live-dashboard-portfolio/src/components/AttributionTable.jsx';
import { percent } from '../../../live-dashboard-portfolio/src/labels.js';
import { resultKey, strategyOf } from '../settings.js';

/** What the chosen strategy held, and what each holding contributed. */
export default function Book({ result, setup }) {
  const key = resultKey(setup.strategy);
  const { rows, weightRows, totalReturn } = result.attribution[key];
  const { name } = strategyOf(setup.strategy);
  const order = [...rows].sort((a, b) => b.avgWeight - a.avgWeight).map(r => r.ticker);
  const total = setup.net ? result.curves[key].net.at(-1) / 100 - 1 : totalReturn;
  return (
    <>
      <section className="wf-panel">
        <header>
          <div>
            <h2>What {name} held</h2>
            <p>Target weight at each of its {weightRows.length} rebalances. The largest seven stocks are named.</p>
          </div>
        </header>
        <WeightsHistoryChart weightRows={weightRows} order={order} end={result.window.end} />
      </section>
      <section className="wf-panel">
        <header>
          <div>
            <h2>What each stock added</h2>
            <p>
              Contributions add up to the {percent(total, { sign: true, digits: 0 })} total return. Share of risk is how much of the
              portfolio's movement came from that stock.
            </p>
          </div>
        </header>
        <AttributionTable rows={rows} costContrib={total - totalReturn} />
      </section>
    </>
  );
}
