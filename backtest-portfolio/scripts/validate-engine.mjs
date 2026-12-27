#!/usr/bin/env node
/**
 * validate-engine.mjs — does the backtest cheat, and does it add up?
 *
 * Runs on made-up prices from a fixed seed, so it needs no data files and no network. Run it after
 * any change to src/backtestEngine.js, src/evidence.js, src/settings.js or src/guide.js.
 *
 *   npm run validate
 */
import { FREQUENCIES, SECTOR_MAP, VIEW_MODES, runLiveStrategy } from '../src/backtestEngine.js';
import { testLead } from '../src/evidence.js';
import { GUIDE } from '../src/guide.js';
import { DEFAULTS, PRIORS, SIGNALS, STRATEGIES, normalise, resultKey, testRows } from '../src/settings.js';
import { EXTENDED_UNIVERSE_JK, UNIVERSE_JK, toBare } from '../../portfolio-app/data/universe.js';

let passed = 0, failed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++; else failed++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${!ok && detail ? `\n      ${detail}` : ''}`);
}

// ── A market of eight stocks, 2015 to 2020, and one that lists in 2017 ──────
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const DAY = 86400000, NAMES = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF', 'GGG', 'HHH'];
const LATE = 'NEW', LISTED = '2017-03-01', EVERYONE = [...NAMES, LATE];

function makeMarket() {
  let state = 7;
  const random = () => { state = (state * 16807) % 2147483647; return state / 2147483647; };
  const normal = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());

  const sessions = [];
  for (let t = Date.parse('2015-01-05'); t <= Date.parse('2020-06-26'); t += DAY) {
    if (![0, 6].includes(new Date(t).getUTCDay())) sessions.push(iso(t));
  }
  const market = sessions.map(() => 0.0002 + 0.008 * normal());
  // Weekly bars as Yahoo stamps them: dated the Sunday, holding that week's Friday close.
  const weekly = (days, closes) => {
    const byWeek = new Map();
    days.forEach((d, i) => byWeek.set(iso(Date.parse(d) - new Date(d).getUTCDay() * DAY), closes[i]));
    return { dates: [...byWeek.keys()], adjClose: [...byWeek.values()] };
  };
  const path = (drift, beta, own) => {
    let price = 1000;
    return sessions.map((_, i) => (price *= Math.exp(drift + beta * market[i] + own * normal())));
  };

  const tickers = {}, prices = EVERYONE.map((ticker, k) => {
    const from = ticker === LATE ? sessions.indexOf(LISTED) : 0;
    const days = sessions.slice(from);
    const closes = path((k - 3) * 0.0002, 0.6 + 0.1 * k, 0.01 + 0.002 * k).slice(from);
    const wednesdays = days.flatMap((d, i) => (new Date(d).getUTCDay() === 3 ? [i] : []));
    tickers[ticker] = { targets: {
      dates: wednesdays.map(i => days[i]), price: wednesdays.map(i => closes[i]),
      target: wednesdays.map((i, week) => closes[i] * (1.1 + 0.05 * Math.sin(week / 9 + k))),
    } };
    return {
      ticker, listing: days[0], sharesOut: 1e9 * (1 + k),
      weekly: weekly(days, closes),
      daily: { dates: days, adjClose: closes, dollarVol: days.map(() => 5e10) },
    };
  });
  const index = path(0.0001, 1, 0.001);
  return {
    data: {
      riskFreeRate: 0.05, riskFreeRateSeries: [{ effective: '2014-01-01', rate: 0.06 }, { effective: '2018-01-01', rate: 0.05 }],
      tickers: prices, benchmark: { ticker: 'IHSG', weekly: weekly(sessions, index) },
    },
    views: { tickers },
  };
}

const { data, views } = makeMarket();
const run = (options = {}, from = { data, views }, names = NAMES) => {
  const result = runLiveStrategy(from.data, names, { views: from.views, viewMode: 'analyst', ...options });
  if (!result.ok) throw new Error(result.warnings.join(' '));
  return result;
};
const books = result => Object.fromEntries(Object.entries(result.attribution).map(([k, a]) => [k, a.weightRows]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, tolerance = 1e-9) => Math.abs(a - b) < tolerance;

// ── No look-ahead ───────────────────────────────────────────────────────────
console.log('\n── Nothing from the future ──');
{
  // Rewrite everything after a Friday. Every book chosen by then has to stay as it was.
  const cut = '2018-06-29';
  const scramble = (dates, values, k) => values.map((v, i) => (dates[i] > cut ? v * (1.7 + Math.sin(i * (k + 3))) : v));
  const future = {
    data: {
      ...data,
      tickers: data.tickers.map((t, k) => ({
        ...t,
        // A weekly bar is dated the Sunday before its close.
        weekly: { ...t.weekly, adjClose: scramble(t.weekly.dates.map(d => iso(Date.parse(d) + 5 * DAY)), t.weekly.adjClose, k) },
        daily: { ...t.daily, adjClose: scramble(t.daily.dates, t.daily.adjClose, k), dollarVol: scramble(t.daily.dates, t.daily.dollarVol, k) },
      })),
      riskFreeRateSeries: [...data.riskFreeRateSeries, { effective: '2018-07-02', rate: 0.2 }],
    },
    views: { tickers: Object.fromEntries(Object.entries(views.tickers).map(([name, { targets }], k) => [name,
      { targets: { ...targets, target: scramble(targets.dates, targets.target, k), price: scramble(targets.dates, targets.price, k + 9) } }])) },
  };
  for (const viewMode of VIEW_MODES) {
    const options = { viewMode, frequency: 'monthly', kappa: 0.1 };
    const outcome = [NAMES, EVERYONE].map(names => {
      const [before, after] = [books(run(options, undefined, names)), books(run(options, future, names))];
      return {
        differ: Object.keys(before).filter(key => before[key].some((row, i) => row.date <= cut && !same(row, after[key][i]))),
        moved: before.MaxSharpe.some((row, i) => row.date > cut && !same(row, after.MaxSharpe[i])),
      };
    });
    check(`'${viewMode}': rewriting the future changes no earlier book, and does change later ones`,
      outcome.every(o => !o.differ.length && o.moved), `changed: ${outcome.map(o => o.differ)}`);
  }
}

// ── Listings during the walk ────────────────────────────────────────────────
console.log('\n── Stocks that list later ──');
{
  const joins = iso(Date.parse(LISTED) + 365 * DAY);
  const [without, together] = [NAMES, EVERYONE].map(names => run({ viewMode: 'both', maxPositionCap: 0.3 }, undefined, names));
  const [a, b] = [books(without), books(together)];
  const early = b.MaxSharpe.filter(row => row.date < joins).length;
  check('until it joins, every book is the one chosen without it',
    early > 3 && Object.keys(a).every(key => a[key].slice(0, early).every((row, i) => same({ ...row, [LATE]: 0 }, b[key][i]))));
  check('it joins at the first rebalance a year after it listed',
    b.EqualWeight.every(row => (row.date < joins ? row[LATE] === 0 : near(row[LATE], 100 / 9, 0.01))));
  check('the run counts both', together.window.nAtStart === 8 && together.window.nTickers === 9 && without.window.nAtStart === 8);
  check('with one older stock, the test starts when the late one joins',
    run({ viewMode: 'off' }, undefined, ['AAA', LATE]).window.start >= joins);
}

// ── The members of an index, as they were ───────────────────────────────────
console.log('\n── Index members at the time ──');
{
  const before = ['AAA', 'BBB', 'CCC', 'DDD'], after = ['CCC', 'DDD', 'EEE', 'FFF'], review = '2018-01-01';
  const members = ({ date }) => (date < review ? before : after);
  // One list a month, like the real archive.
  const dates = Array.from({ length: 72 }, (_, month) => iso(Date.UTC(2015, month, 1)));
  const snapshots = dates.map(date => ({ date, members: members({ date }).map(ticker => ({ ticker, weight: 25, shares: 1000 })) }));
  const held = books(run({ membership: { dates, snapshots }, viewMode: 'both' }));
  check('a stock is held only while it is a member', Object.values(held).every(rows => rows.length > 10
    && rows.every(row => EVERYONE.every(name => members(row).includes(name) || !row[name]))));
  check('equal weight spreads the money over the members of the day', held.EqualWeight.every(row => members(row).every(name => near(row[name], 25, 0.01))));
}

// ── It adds up ──────────────────────────────────────────────────────────────
console.log('\n── The numbers agree with each other ──');
{
  const result = run({ lambda: 0.25, paths: 10, optimizeMaxIter: 4 });
  const years = result.window.nRebalances / 4;
  for (const key of result.strategies) {
    const yearly = side => (result.curves[key][side].at(-1) / 100) ** (1 / years) - 1;
    check(`${key}: the weekly curve ends where the yearly return says`,
      near(yearly('net'), result.metrics[key].annReturn, 1e-4) && near(yearly('gross'), result.metrics[key].grossAnnReturn, 1e-4));
  }
  check('every rebalance is a point on the curve',
    result.attribution.MaxSharpe.weightRows.every(row => result.dates.includes(row.date)) && result.dates.length === result.curves.IHSG.net.length);
  check('the curve is dated by its Fridays', result.dates.every(d => new Date(d).getUTCDay() === 5));
  check('stock contributions add up to the return before costs',
    Object.values(result.attribution).every(a => near(a.rows.reduce((s, r) => s + r.returnContrib, 0), a.totalReturn, 1e-6)));
  check('weights add up to 100%', Object.values(books(result)).flat().every(row => near(NAMES.reduce((s, n) => s + row[n], 0), 100, 0.05)));

  // A quarter with a crash and a full recovery inside it: rebalance dates alone would miss it.
  const dip = { data: { ...data, tickers: data.tickers.map(t => {
    const lastWeek = result.attribution.MaxSharpe.weightRows[5].date;
    return { ...t, weekly: { ...t.weekly, adjClose: t.weekly.adjClose.map((p, i) => {
      const week = Math.round((Date.parse(t.weekly.dates[i]) + 5 * DAY - Date.parse(lastWeek)) / (7 * DAY));
      return week === 6 ? p * 0.5 : p;
    }) } };
  }) }, views };
  check('a crash between two rebalances counts in the worst fall', run({ viewMode: 'off' }, dip).metrics.EqualWeight.maxDrawdown > 0.45);
}

console.log('\n── Weeks the exchange was shut ──');
{
  // Yahoo skips the index bar for such a week. Take out one that a rebalance falls on.
  const whole = run();
  const friday = whole.attribution.MaxSharpe.weightRows[6].date;
  const { dates, adjClose } = data.benchmark.weekly;
  const gone = dates.findIndex(d => iso(Date.parse(d) + 5 * DAY) === friday);
  const keep = (_, i) => i !== gone;
  const holiday = run({}, { data: { ...data, benchmark: { ...data.benchmark, weekly: { dates: dates.filter(keep), adjClose: adjClose.filter(keep) } } }, views });
  check('a missing index bar on a rebalance does not change what the index returned',
    gone > 0 && near(holiday.metrics.IHSG.annReturn, whole.metrics.IHSG.annReturn));

  const shifted = { ...data, tickers: data.tickers.map((t, k) => (k ? t : { ...t, weekly: { ...t.weekly, dates: t.weekly.dates.map(d => iso(Date.parse(d) - 2 * DAY)) } })) };
  check('weeks that start on different days raise a warning',
    run({}, { data: shifted, views }).warnings.some(w => w.includes('different days')) && !whole.warnings.some(w => w.includes('different days')));
}

// ── The settings do what they say ───────────────────────────────────────────
console.log('\n── Settings ──');
{
  const weights = options => books(run(options)).MaxSharpe;
  check('with no view, Max Sharpe holds the prior', weights({ viewMode: 'off', priorMode: 'equal' }).every(row => NAMES.every(n => near(row[n], 12.5, 0.05))));
  const [off, sample, analyst, hybrid] = ['off', 'sample', 'analyst', 'hybrid'].map(viewMode => weights({ viewMode, priorMode: 'none' }));
  check('without a prior, "prior only" is the 1-year return and "analyst" is "analysts, else 1-year"', same(off, sample) && same(analyst, hybrid));
  const signals = ['analyst', 'sample', 'both'].map(viewMode => JSON.stringify(weights({ viewMode })));
  check('analyst targets, 1-year return and both give three different books', new Set(signals).size === 3);

  // The analyst archive is exported by hand. Stop it in June 2019, a year before the prices end.
  const until = '2019-06-26', monthly = { frequency: 'monthly' };
  const stopped = run(monthly, { data, views: { tickers: Object.fromEntries(Object.entries(views.tickers).map(([name, { targets }]) => {
    const kept = targets.dates.filter(d => d <= until).length;
    return [name, { targets: Object.fromEntries(Object.entries(targets).map(([field, values]) => [field, values.slice(0, kept)])) }];
  })) } });
  const lacking = stopped.attribution.MaxSharpe.weightRows.filter(row => Date.parse(row.date) - Date.parse(until) > 124 * DAY);
  const says = result => result.warnings.find(w => w.includes('no analyst target from the past 120 days'));
  check('a run says how many of its last rebalances had no analyst target left',
    lacking.length > 3 && says(stopped)?.startsWith(`The last ${lacking.length} rebalances`) && !says(run(monthly)), says(stopped));
  const priors = weights({ ...monthly, viewMode: 'off' });
  check('and those hold the prior', stopped.attribution.MaxSharpe.weightRows.every((row, i) =>
    (Date.parse(row.date) >= Date.parse(lacking[0].date)) === NAMES.every(n => near(row[n], priors[i][n], 0.05))));

  const cache = new Map();
  run({ riskCache: cache });
  check('covariances kept from an earlier run change nothing', same(books(run({ viewMode: 'both', riskCache: cache })), books(run({ viewMode: 'both' }))));
  check('Max Sharpe does not depend on the number of draws', same(weights({ paths: 1 }), weights({ paths: 80 })));

  const [free, braked] = [0, 0.75].map(kappa => run({ kappa }).metrics.MaxSharpe.annualTurnover);
  check('the turnover brake lowers turnover', braked < free / 2, `${free} → ${braked}`);
  check('the limit per stock holds', books(run({ maxPositionCap: 0.2 })).MaxSharpe.every(row => NAMES.every(n => row[n] <= 20.01)));

  const [now, earlier] = [0, 3].map(shift => run({ shift }).attribution.MaxSharpe.weightRows.map(r => r.date));
  check('another start week shares no rebalance date', earlier.length >= now.length - 1 && !earlier.some(d => now.includes(d)));

  const missing = [...new Set([...UNIVERSE_JK, ...EXTENDED_UNIVERSE_JK].map(toBare))].filter(t => !SECTOR_MAP[t]);
  check('every stock on the research lists has a sector', missing.length === 0, missing.join(', '));

  // The page explains its settings in words. Hold the words that make a claim to it.
  check('every setting and every option is explained', same(Object.keys(GUIDE), ['strategy', 'signal', 'prior', 'tau', 'kappa', 'frequency', 'stockCap', 'sectorCap', 'net'])
    && Object.keys(DEFAULTS).every(key => GUIDE[key]?.label && GUIDE[key].text)
    && [[STRATEGIES.map(s => ({ id: resultKey(s.id) })), 'strategy'], [SIGNALS, 'signal'], [PRIORS, 'prior']].every(([options, key]) => (
      options.every(({ id }) => GUIDE[key].choices.find(choice => choice.id === id)?.note))));
  const [cap, half, equal] = ['cap', 'shrunk', 'equal'].map(priorMode => weights({ viewMode: 'off', priorMode }));
  check('"half and half" is halfway between market cap and equal weight',
    half.every((row, i) => NAMES.every(n => near(row[n], (cap[i][n] + equal[i][n]) / 2, 0.1))));
  const away = [0.01, 0.03, 0.1].map(tau => weights({ factorConfig: { tau } })
    .reduce((sum, row, i) => sum + NAMES.reduce((s, n) => s + Math.abs(row[n] - cap[i][n]), 0), 0));
  check('a higher τ moves further from the prior', away[0] < away[1] && away[1] < away[2], away.join(' '));
}

// ── The test against equal weight ───────────────────────────────────────────
console.log('\n── Against equal weight ──');
{
  const starts = Array.from({ length: FREQUENCIES.quarterly.step }, (_, shift) => run({ shift }));
  const gap = figure => starts.reduce((sum, { metrics: m }) => sum + m.MaxSharpe[figure] - m.EqualWeight[figure], 0) / starts.length;
  const [net, gross] = ['net', 'gross'].map(side => testLead(starts, 'MaxSharpe', side));
  check('the lead tested is the average gap between the yearly returns',
    near(net.value, gap('annReturn'), 0.001) && near(gross.value, gap('grossAnnReturn'), 0.001) && gross.value > net.value,
    `${net.value} vs ${gap('annReturn')}, ${gross.value} vs ${gap('grossAnnReturn')}`);
  check('equal weight has no lead over itself', same(testLead(starts, 'EqualWeight'), { value: 0, low: 0, high: 0, p: 1 }));

  // Runs made of nothing but the weekly leads given, against an equal weight that stands still.
  const start = Date.parse('2016-08-26');
  const made = (leads, from = 0) => ({
    dates: [0, ...leads].map((_, i) => iso(start + (from + i) * 7 * DAY)),
    curves: { EqualWeight: { net: [0, ...leads].map(() => 100) }, MaxSharpe: { net: leads.reduce((path, x) => [...path, path.at(-1) * Math.exp(x)], [100]) } },
    metrics: { EqualWeight: { annReturn: 0 } },
  });
  const steady = (weeks, lead) => Array(weeks).fill(lead);
  check('every start week counts the same, however long its run',
    near(testLead([made(steady(120, 0)), made(steady(60, 0.002), 30)], 'MaxSharpe').value, Math.expm1(0.001 * 52)));
  check('too few weeks to test gives no answer', testLead([made(steady(15, 0.002))], 'MaxSharpe') === null);

  let state = 11;
  const random = () => { state = (state * 16807) % 2147483647; return state / 2147483647; };
  const normal = () => 0.01 * Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  // Ten years of luck from four start weeks, which mostly hold the same stocks and so move together.
  const luck = Array.from({ length: 400 }, () => {
    const shared = Array.from({ length: 520 }, normal);
    return testLead([0, 3, 6, 9].map(from => made(shared.slice(from).map(x => x + normal() / 2), from)), 'MaxSharpe');
  });
  const rate = luck.filter(t => t.p < 0.05).length / luck.length;
  check('pure luck is called significant about 5% of the time', rate > 0.025 && rate < 0.075, `rate ${rate}`);
  check('the interval excludes zero exactly when p < 0.05', luck.every(t => (t.p < 0.05) === (t.low > 0 || t.high < 0)));

  const every = STRATEGIES.flatMap(({ id: strategy }) => PRIORS.flatMap(({ id: prior }) => SIGNALS.flatMap(({ id: signal }) => [true, false].map(hasViews => (
    { hasViews, setup: normalise({ ...DEFAULTS, strategy, prior, signal }, hasViews) })))));
  check('whatever is chosen, exactly one row is the reader\'s own', every.every(({ setup, hasViews }) => {
    const own = testRows(setup, NAMES, hasViews).filter(row => row.chosen);
    return own.length === 1 && own[0].strategy === setup.strategy && (own[0].signal ?? setup.signal) === setup.signal;
  }));
  const rows = testRows(DEFAULTS, NAMES, true);
  check('each row holds one run per start week, and min variance needs none of its own',
    same(rows.map(row => row.signal), ['analyst', 'sample', 'both', null]) && rows.every(row => new Set(row.jobs.map(job => job.options.shift)).size === 13)
    && new Set(rows.flatMap(row => row.jobs.map(job => job.key))).size === 39);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
