import { useMemo } from 'react';
import { DEFAULT_RULES, DEFAULT_SETUP, choicesIn, moveToTest, testsIn } from '../math/forwardTest.js';
import { Field, SetupPanel } from './Controls.jsx';
import { FREQUENCIES, METHODS, PRIORS, SIGNALS, STRATEGIES, modelName, monthName, strategyOf } from '../labels.js';

const numbers = values => [...values].sort((a, b) => a - b).map(v => ({ id: v, name: v.toFixed(2) }));
const ORDER = ['First', 'Second', 'Third'];

/** One row of choices that scopes everything below it. A choice with one possible answer is left out. */
export default function SetupBar({ streams, inception, setup, rules, onSetup, onRules }) {
  const tests = useMemo(() => testsIn(streams), [streams]);
  const offered = useMemo(() => choicesIn(streams, setup.start), [streams, setup.start]);
  const set = key => value => onSetup({ ...setup, [key]: value });
  const rule = key => value => onRules({ ...rules, [key]: value });
  const only = (list, key) => list.filter(o => offered[key].includes(o.id));
  const open = key => offered[key].length > 1;
  const pert = setup.methodology === 'pert';
  const changed = JSON.stringify([setup, rules]) !== JSON.stringify([DEFAULT_SETUP, DEFAULT_RULES]);

  return (
    <SetupPanel
      summary={`${strategyOf(setup.base).name} · ${modelName(setup)}`}
      onReset={changed ? () => { onSetup(DEFAULT_SETUP); onRules(DEFAULT_RULES); } : null}
    >
      {tests.length > 1 && (
        <Field label="Test" hint="The first test compares models. The second compares sources of expected return, on the same stocks."
          value={setup.start} onChange={start => onSetup(moveToTest(streams, setup, start))}
          options={tests.map((start, i) => {
            const date = start ?? inception;
            return { id: start, name: `${ORDER[i]}, ${monthName(date)} ${date.slice(0, 4)}` };
          })} />
      )}
      <Field label="Strategy" hint="What the optimizer aims for. Tail-aware versions give up some return for smaller worst cases."
        value={setup.base} options={STRATEGIES} onChange={set('base')} />
      {open('signal') && (
        <Field label="Expected return" hint="Where the optimizer gets its view of each stock's return. Min variance ignores it."
          value={setup.signal} options={only(SIGNALS, 'signal')} onChange={set('signal')} />
      )}
      {open('methodology') && (
        <Field label="Model" hint="Black-Litterman blends analyst targets with a market prior. PERT samples them directly."
          value={setup.methodology} options={only(METHODS, 'methodology')} onChange={set('methodology')} />
      )}
      <Field label="Prior" hint="The portfolio the model falls back on when it has no view."
        value={setup.prior} options={only(PRIORS, 'prior')} onChange={set('prior')} disabled={pert} />
      {open('tau') && (
        <Field label="τ, view strength" hint="Higher moves the result further from the prior."
          value={setup.tau} options={numbers(offered.tau)} onChange={set('tau')} disabled={pert} />
      )}
      {open('kappa') && (
        <Field label="κ, turnover brake" hint="0 trades all the way to the new weights each week; 0.75 goes a quarter of the way."
          value={setup.kappa} options={numbers(offered.kappa)} onChange={set('kappa')} />
      )}
      <Field label="Rebalance" value={rules.frequency} options={FREQUENCIES} onChange={rule('frequency')} />
      <Field label="Returns" hint="Costs are brokerage, sales tax and a spread that depends on liquidity."
        value={rules.net} options={[{ id: true, name: 'After costs' }, { id: false, name: 'Before costs' }]} onChange={rule('net')} />
      <Field label="Trades fill at" hint="Next close is what someone could really have traded. Last close is the rule the first test started with, and is kinder."
        value={rules.fill} options={[{ id: 'next', name: 'Next close' }, { id: 'prior', name: 'Last close' }]} onChange={rule('fill')} />
    </SetupPanel>
  );
}
