/**
 * What each setting on the Backtest page does, in plain words and in the order the page shows them.
 * `text` is also the setting's tooltip. `choices` explains the options one by one where they differ
 * in kind; where they are only more or less of the same thing, `text` covers them.
 */

import { PRIORS, SIGNALS } from './settings.js';

const explain = (options, notes) => options.map(({ id, name }) => ({ id, name, note: notes[id] }));

export const GUIDE = {
  strategy: {
    label: 'Strategy',
    text: 'What the optimizer looks for in a portfolio.',
    choices: [
      { id: 'MaxSharpe', name: 'Max Sharpe', note: 'the highest expected return for the risk taken.' },
      { id: 'MinVar', name: 'Min variance', note: 'the smallest swings in value. It uses no forecast, so expected return, prior and τ don\'t apply.' },
      { id: 'Tail', name: 'Tail-aware', note: 'Max Sharpe with a penalty for big losses in the worst 5% of simulated outcomes. A higher number is a bigger penalty. Takes longer to run.' },
    ],
  },
  signal: {
    label: 'Expected return',
    text: 'Where the forecast for each stock comes from.',
    choices: explain(SIGNALS, {
      analyst: 'analysts\' 12-month price targets, as published at the time. A stock without one stays at the prior.',
      sample: 'each stock\'s return over the past year, as if it would continue.',
      both: 'the two together, with equal say.',
      hybrid: 'the target where there is one, the past year where there isn\'t.',
      off: 'no forecast. Max Sharpe then holds the prior itself.',
    }),
  },
  prior: {
    label: 'Prior',
    text: 'The portfolio to hold if there were no forecasts. Forecasts pull it away from there.',
    choices: explain(PRIORS, {
      cap: 'bigger companies get bigger weights, as in an index.',
      shrunk: 'halfway between market cap and equal weight.',
      equal: 'the same amount in every stock.',
      none: 'forecasts are used as they are, which usually puts more money in fewer stocks.',
    }),
  },
  tau: {
    label: 'τ, view strength',
    text: 'How strongly the forecasts pull the portfolio away from the prior. 0.01 stays closer to the prior, 0.10 follows the forecasts more. It needs both a forecast and a prior.',
  },
  kappa: {
    label: 'κ, turnover brake',
    text: 'How much of each trade to skip, which saves costs. 0 trades all the way to the new weights, 0.50 goes halfway, 0.90 a tenth of the way.',
  },
  frequency: {
    label: 'Rebalance',
    text: 'How often it trades: every week, every 4 weeks, or every 13 (quarterly). Trading more often keeps up with new forecasts but costs more. Weekly takes longer to run.',
  },
  stockCap: {
    label: 'Limit per stock',
    text: 'The most that one stock may take up. Whatever is over the limit goes to the other stocks.',
  },
  sectorCap: {
    label: 'Limit per sector',
    text: 'The same for all stocks of one sector together, such as financials or energy.',
  },
  net: {
    label: 'Returns',
    text: 'Whether the results include what trading costs.',
    choices: [
      { id: true, name: 'After costs', note: 'takes off brokerage, sales tax and the gap between buying and selling prices.' },
      { id: false, name: 'Before costs', note: 'leaves them out, so it looks better than anyone could really have done.' },
    ],
  },
};
