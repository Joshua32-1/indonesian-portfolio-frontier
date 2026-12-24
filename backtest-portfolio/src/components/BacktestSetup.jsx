import { Field, SetupPanel } from '../../../live-dashboard-portfolio/src/components/Controls.jsx';
import { day } from '../../../live-dashboard-portfolio/src/labels.js';
import { ANALYST_MODES } from '../backtestEngine.js';
import {
  DEFAULTS, FREQUENCIES, KAPPAS, LONG_HISTORY, PRIORS, SECTOR_CAPS, SIGNALS, STOCK_CAPS, STRATEGIES, TAUS,
  WITHOUT_PRIOR, signalOf, strategyOf, tauCounts,
} from '../settings.js';

const numbers = values => values.map(v => ({ id: v, name: v.toFixed(2) }));
const caps = values => values.map(v => ({ id: v, name: v === 1 ? 'No limit' : `${v * 100}%` }));

export default function BacktestSetup({ setup, onChange, onReset, tickers, stocks, onStocks, hasViews }) {
  const set = key => value => onChange({ [key]: value });
  const minVar = setup.strategy === 'MinVar';
  const signals = SIGNALS.map(s => {
    const missing = !hasViews && ANALYST_MODES.includes(s.id);
    const same = setup.prior === 'none' && WITHOUT_PRIOR[s.id];
    return { ...s, disabled: missing || Boolean(same), name: missing ? `${s.name} (not available)` : s.name };
  });
  const changed = Object.keys(DEFAULTS).some(key => setup[key] !== DEFAULTS[key]
    && !(key === 'signal' && !hasViews));

  return (
    <>
      <SetupPanel summary={`${strategyOf(setup.strategy).name} · ${signalOf(setup.signal).name}`} onReset={changed ? onReset : null}>
        <Field label="Strategy" hint="What the optimizer aims for. Tail-aware versions give up some return for smaller worst cases, and take longer to run."
          value={setup.strategy} options={STRATEGIES} onChange={set('strategy')} />
        <Field label="Expected return" hint="Where the optimizer gets its view of each stock's return. Min variance ignores it."
          value={setup.signal} options={signals} onChange={set('signal')} disabled={minVar} />
        <Field label="Prior" hint="The portfolio the model falls back on where it has no view. Without one, the views are used as they are."
          value={setup.prior} options={PRIORS} onChange={set('prior')} disabled={minVar} />
        <Field label="τ, view strength" hint="Higher moves the result further from the prior. It needs both a prior and a view."
          value={setup.tau} options={numbers(TAUS)} onChange={set('tau')} disabled={minVar || !tauCounts(setup)} />
        <Field label="κ, turnover brake" hint="0 trades all the way to the new weights; 0.75 goes a quarter of the way."
          value={setup.kappa} options={numbers(KAPPAS)} onChange={set('kappa')} />
        <Field label="Rebalance" value={setup.frequency} options={FREQUENCIES} onChange={set('frequency')} />
        <Field label="Limit per stock" value={setup.stockCap} options={caps(STOCK_CAPS)} onChange={set('stockCap')} />
        <Field label="Limit per sector" value={setup.sectorCap} options={caps(SECTOR_CAPS)} onChange={set('sectorCap')} />
        <Field label="Returns" hint="Costs are brokerage, sales tax and a spread that depends on liquidity."
          value={setup.net} options={[{ id: true, name: 'After costs' }, { id: false, name: 'Before costs' }]} onChange={set('net')} />
      </SetupPanel>
      <StockPicker tickers={tickers} stocks={stocks} onStocks={onStocks} />
    </>
  );
}

function StockPicker({ tickers, stocks, onStocks }) {
  const on = new Set(stocks);
  const all = tickers.map(t => t.ticker);
  const old = tickers.filter(t => t.listing <= LONG_HISTORY).map(t => t.ticker);
  const toggle = ticker => onStocks(on.has(ticker) ? stocks.filter(t => t !== ticker) : [...stocks, ticker]);
  const is = list => list.length === stocks.length && list.every(t => on.has(t));
  const late = stocks.filter(t => !old.includes(t)).length;

  return (
    <details className="bt-stocks">
      <summary>
        <b>{stocks.length} of {tickers.length} stocks</b>
        <span>
          {late === 0 ? 'All of them had traded for a year by the start'
            : stocks.length - late < 2 ? 'The test starts once two of them have traded for a year'
              : `${late} of them join later, each a year after it listed`}
        </span>
      </summary>
      <div className="bt-picks">
        <div className="wf-switch">
          <button type="button" aria-pressed={is(old)} onClick={() => onStocks(old)} disabled={old.length < 2}>Listed by {day(LONG_HISTORY)}</button>
          <button type="button" aria-pressed={is(all)} onClick={() => onStocks(all)}>All {all.length}</button>
          <button type="button" aria-pressed={stocks.length === 0} onClick={() => onStocks([])}>None</button>
        </div>
        <div className="bt-chips">
          {[...tickers].sort((a, b) => a.ticker.localeCompare(b.ticker)).map(({ ticker, listing }) => (
            <button type="button" key={ticker} aria-pressed={on.has(ticker)} title={`Prices from ${day(listing)}`} onClick={() => toggle(ticker)}>
              {ticker}
            </button>
          ))}
        </div>
      </div>
    </details>
  );
}
