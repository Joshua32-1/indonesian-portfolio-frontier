/**
 * run-strategy-backtest.mjs
 * ─────────────────────────────────────────────────────────────────────────────
 * Node ESM precompute (run via: npm run backtest).
 *
 * The strategy backtest optimizes the production objective per rebalance × per
 * tail-objective variant (Max-Sharpe + tail-λ levels) × per frequency, plus a κ-sweep
 * per frequency — far too heavy to recompute live on a universe toggle. So we compute
 * it ONCE here over the default universe and cache the result to
 * public/backtest-results.json (gross + net curves per variant), which the app renders.
 *
 * Reuses runStrategyBacktest from src/backtestEngine.js (the pure, look-ahead-free
 * walk-forward engine), so the offline result and any future live run share code.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { runStrategyBacktest, ANALYST_MODES, DEFAULT_WINDOW_START, PRIOR_MODES, VIEW_MODES } from '../src/backtestEngine.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = join(__dirname, '..', 'public');

function main() {
  const historyPath = join(publicDir, 'backtest-history.json');
  let data;
  try {
    data = JSON.parse(readFileSync(historyPath, 'utf8'));
  } catch (e) {
    console.error(`❌  Could not read ${historyPath} — run \`npm run fetch\` first.\n   ${e.message}`);
    process.exit(1);
  }

  // ── Window ──────────────────────────────────────────────────────────────────
  // The walk-forward starts no earlier than WINDOW_START, default 2016-08-19: the date Bank
  // Indonesia replaced the legacy BI Rate (~6.50%) with the 7-Day Reverse Repo Rate (~5.25%).
  // A window straddling it computes Sharpe against two different definitions of "risk-free"
  // spliced together, with a ~125 bp step that is an instrument change rather than a policy
  // move. WINDOW_START=none opts out and runs the full history.
  const windowStartEnv = process.env.WINDOW_START;
  const windowStart = windowStartEnv === 'none' ? null : (windowStartEnv || DEFAULT_WINDOW_START);

  // ── Universe ────────────────────────────────────────────────────────────────
  // Two ways in, because universe.js is not frozen — names get added and removed, and the
  // reference artifact has to be rebuildable over whatever the current selection is.
  //
  //   UNIVERSE=BBCA,BBRI,TLKM    explicit list (what the UI's Generate button sends)
  //   (default)                  every name listed on/before LISTING_CUTOFF
  //
  // The default exists because the window also starts at (newest listing + 1yr), so including a
  // recently-listed name (e.g. AADI 2024) truncates the whole backtest to a few months. An
  // explicit UNIVERSE is taken at face value — the caller chose it deliberately — but a short
  // window is still reported so a surprising result is traceable to the selection.
  //
  // The cutoff FOLLOWS the window (one year earlier, for the correlation lookback) rather than
  // being pinned independently: with a 2016 window start, a name listed in 2015 has all the
  // history it needs, and excluding it for being "too new" would be arbitrary.
  const LISTING_CUTOFF = process.env.LISTING_CUTOFF
    || (windowStart ? new Date(Date.parse(`${windowStart}T00:00:00Z`) - 365 * 86400000).toISOString().slice(0, 10) : '2012-01-01');
  const known = new Map(data.tickers.map(t => [t.ticker, t]));

  let universe, excluded, selectionLabel;
  if (process.env.UNIVERSE) {
    const requested = process.env.UNIVERSE.split(',').map(s => s.trim().replace(/\.JK$/i, '')).filter(Boolean);
    const unknown = requested.filter(t => !known.has(t));
    if (unknown.length) {
      console.error(`❌  Not in backtest-history.json: ${unknown.join(', ')}\n    Run \`npm run fetch\` if the universe changed.`);
      process.exit(1);
    }
    universe = [...new Set(requested)];
    excluded = data.tickers.filter(t => !universe.includes(t.ticker)).map(t => t.ticker);
    selectionLabel = `explicit UNIVERSE (${universe.length} name(s))`;
    const late = universe.filter(t => !(known.get(t).listing && known.get(t).listing <= LISTING_CUTOFF));
    if (late.length) {
      const newest = late.reduce((a, t) => (known.get(t).listing > a.listing ? known.get(t) : a), known.get(late[0]));
      console.warn(`⚠️   ${late.length} name(s) listed after ${LISTING_CUTOFF}: ${late.join(', ')}`);
      console.warn(`    The window starts one year after the newest listing (${newest.ticker} ${newest.listing}) — expect a short backtest.\n`);
    }
  } else {
    universe = data.tickers.filter(t => t.listing && t.listing <= LISTING_CUTOFF).map(t => t.ticker);
    excluded = data.tickers.filter(t => !(t.listing && t.listing <= LISTING_CUTOFF)).map(t => t.ticker);
    selectionLabel = `${universe.length} long-history names (listed ≤ ${LISTING_CUTOFF})`;
  }

  if (universe.length < 2) {
    console.error(`❌  Need at least 2 names; got ${universe.length}.`);
    process.exit(1);
  }

  console.log(`🚀  Strategy backtest — ${selectionLabel}, tail-aware machinery`);
  console.log(`    included: ${universe.join(', ')}`);
  console.log(`    excluded: ${excluded.join(', ') || '(none)'}\n`);

  // Defaults sized for a tractable offline run. Each frequency runs 4 variants + a
  // κ-sweep, so the full weekly+monthly+quarterly run is heavy (~40–60 min). Override
  // via env for a faster pass, e.g.:
  //   FREQS=monthly,quarterly PATHS=70 MAXITER=25 npm run backtest
  //   LAMBDAS=0,0.5 KAPPA=0.25 npm run backtest
  //   SEED=12345 PRIOR=shrunk npm run backtest   (fixed seed ⇒ reproducible; per-prior file)
  //   PRIOR=none npm run backtest                (no BL prior: plain Markowitz on sample μ)
  const num = (env, d) => (process.env[env] ? Number(process.env[env]) : d);
  const list = (env, d) => (process.env[env] ? process.env[env].split(',').map(Number) : d);
  const frequencies = process.env.FREQS ? process.env.FREQS.split(',') : ['weekly', 'monthly', 'quarterly'];
  const lambdas = list('LAMBDAS', null); // override the tail-λ variant set if provided
  const variants = lambdas
    ? [{ key: 'MaxSharpe', label: 'Max-Sharpe', mode: 'avgMuSharpe', tailPenalty: 0 },
       ...lambdas.map(l => ({ key: `Tail${String(l).replace('.', '')}`, label: `Tail λ=${l}`, mode: 'tailAware', tailPenalty: l }))]
    : undefined; // → engine default (Max-Sharpe + λ 0.25/0.5/1.0)
  const seed = process.env.SEED != null ? Number(process.env.SEED) : 12345; // fixed ⇒ reproducible
  // μ source: three BL equilibrium priors, or 'none' = no prior (trailing sample mean μ).
  // Validated, not defaulted — an unknown value used to run as 'cap' under its own filename.
  const priorMode = process.env.PRIOR || 'cap';
  if (!PRIOR_MODES.includes(priorMode)) {
    console.error(`PRIOR="${priorMode}" is not a valid prior (expected ${PRIOR_MODES.join(' | ')}).`);
    process.exit(1);
  }

  // ── μ SIGNAL (orthogonal to PRIOR) ──────────────────────────────────────────
  // VIEWS=off      no signal — μ is the prior itself. Max-Sharpe then reduces to the
  //                prior weights identically; this is the historical default.
  // VIEWS=analyst  point-in-time analyst 12-month targets where the archive covers a name.
  // VIEWS=hybrid   …and the trailing 1-year sample mean everywhere else, so μ always exists.
  // VIEWS=sample   trailing sample mean for every name (expressed as a view).
  // VIEWS=both     analyst targets and the trailing mean as two views with an equal say. A name
  //                without a target uses the trailing mean alone.
  const viewMode = process.env.VIEWS || 'off';
  if (!VIEW_MODES.includes(viewMode)) {
    console.error(`VIEWS="${viewMode}" is not a valid view mode (expected ${VIEW_MODES.join(' | ')}).`);
    process.exit(1);
  }
  let views = null;
  if (ANALYST_MODES.includes(viewMode)) {
    const viewsPath = process.env.VIEWS_FILE
      || join(__dirname, '..', '..', 'portfolio-app', 'data', 'analyst-views.json');
    try {
      views = JSON.parse(readFileSync(viewsPath, 'utf8'));
    } catch (e) {
      console.error(`❌  VIEWS=${viewMode} needs the analyst-target archive.\n    Missing/unreadable: ${viewsPath}\n    Build it with: node portfolio-app/scripts/import-analyst-views.mjs\n    ${e.message}`);
      process.exit(1);
    }
    const cov = views.coverage ?? {};
    console.log(`    views: ${cov.tickers ?? '?'} tickers · ${(cov.rows ?? 0).toLocaleString('en-US')} dated targets · ${cov.start} → ${cov.end}`);
  }

  // BL knobs (only meaningful when a prior anchors the views). Mirrors the optimizer's
  // factorConfig so a backtest config and a live run can be compared directly.
  const factorConfig = {
    tau: num('TAU', 0.03),
    omegaScale: num('OMEGA_SCALE', 0.05),
    analystConfidence: num('ANALYST_CONF', 0.7),
    dispersionOmega: num('DISP_OMEGA', 0.8),
  };

  // RISK_FREE_RATE re-scores at a flat rate without a 3 MB refetch — drops the dated series
  // so every step sees the same r_f (reproducing a pre-series result, or a sensitivity pass).
  if (process.env.RISK_FREE_RATE) {
    const rate = Number(process.env.RISK_FREE_RATE);
    if (!Number.isFinite(rate)) { console.error(`RISK_FREE_RATE="${process.env.RISK_FREE_RATE}" is not a number.`); process.exit(1); }
    data.riskFreeRate = rate;
    data.riskFreeRateSeries = null;
    console.log(`    r_f overridden \u2192 flat ${(rate * 100).toFixed(2)}% (dated series dropped)\n`);
  }
  const paths = num('PATHS', 100);

  const viewBanner = viewMode === 'off' ? 'off' : `${viewMode} (τ=${factorConfig.tau})`;
  console.log(`    seed=${seed} | paths=${paths} | prior=${priorMode} | views=${viewBanner} | freqs=${frequencies.join(',')} | windowStart=${windowStart ?? 'none (full spliced history)'}\n`);

  const t0 = Date.now();
  const result = runStrategyBacktest(data, universe, {
    ...(variants ? { variants } : {}),
    kappa: num('KAPPA', 0.25),
    kappaSweep: list('KAPPAS', [0, 0.05, 0.1, 0.25, 0.5]),
    frequencies,
    paths,
    tailPenalty: num('TAILPEN', 0.5),
    optimizeMaxIter: num('MAXITER', 35),
    seed,
    priorMode,
    viewMode,
    views,
    factorConfig,
    ...(process.env.STALE_DAYS ? { maxStalenessDays: Number(process.env.STALE_DAYS) } : {}),
    windowStart,
  });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);

  if (!result.ok) {
    console.error(`❌  Backtest did not run: ${(result.warnings || []).join('; ')}`);
    process.exit(1);
  }

  for (const w of result.warnings) console.log(`  ⚠️  ${w}`);
  console.log(`\n  cost model: ${result.params.costModel} | prior: ${result.params.priorMode} (capMode ${result.params.capMode}) | seed: ${result.params.seed} | fixed κ=${result.params.kappa}`);
  if (viewMode !== 'off') {
    const vc = result.params.viewCoverage ?? {};
    const parts = Object.entries(vc).map(([f, c]) => `${f} ${(c.coverage * 100).toFixed(1)}%`);
    console.log(`  views: ${viewMode} | τ=${result.params.factorConfig.tau} ωs=${result.params.factorConfig.omegaScale} | analyst-served ticker-steps: ${parts.join(', ') || 'n/a'}`);
  }
  console.log(`  window: ${result.window.start} → ${result.window.end} (bound by ${result.window.boundBy === 'windowStart' ? `windowStart ${result.window.windowStart}` : `newest listing ${result.window.newestListing} + 1yr`}) | variants: ${result.params.variants.map(v => v.label).join(', ')}`);
  const fmt = m => `S(net)=${m.sharpe.toFixed(2)} S(gr)=${m.grossSharpe.toFixed(2)} IR=${(m.infoRatio ?? 0).toFixed(2)} t=${(m.tStat ?? 0).toFixed(1)} MDD=${(m.maxDrawdown * 100).toFixed(0)}% turn=${m.annualTurnover.toFixed(1)}× drag=${(m.annualCostDrag * 100).toFixed(2)}%`;
  for (const [fk, fb] of Object.entries(result.byFrequency)) {
    console.log(`\n  ── ${fb.label} (${fb.nRebalances} rebalances) ──`);
    for (const v of result.params.variants) console.log(`    ${v.label.padEnd(12)}: ${fmt(fb.metrics[v.key])}`);
    console.log(`    ${'Min-Var'.padEnd(12)}: ${fmt(fb.metrics.MinVar)}`);
    console.log(`    ${'Equal-Wt'.padEnd(12)}: ${fmt(fb.metrics.EqualWeight)}`);
    console.log(`    ${'IHSG'.padEnd(12)}: S(net)=${fb.metrics.IHSG.sharpe.toFixed(2)}`);
  }

  // universeSelection lets the UI say WHY these names — an artifact regenerated from a UI
  // selection and one built from the listing cutoff are both legitimate but not comparable.
  const payload = {
    generated: new Date().toISOString(),
    universe,
    universeSelection: process.env.UNIVERSE
      ? { mode: 'explicit', count: universe.length }
      : { mode: 'listingCutoff', listingCutoff: LISTING_CUTOFF, count: universe.length },
    ...result,
  };
  // Per-prior filename so cap/shrunk/equal runs don't clobber each other. The cap run keeps
  // the canonical name the UI loads by default; others get a -<prior> suffix. OUTFILE overrides
  // it — used by the sharded generate-reference-artifacts.mjs orchestrator for per-(prior,freq) shards.
  const viewSuffix = viewMode === 'off' ? '' : `-views-${viewMode}`;
  const outName = process.env.OUTFILE
    || (priorMode === 'cap' && !viewSuffix
      ? 'backtest-results.json'
      : `backtest-results-${priorMode}${viewSuffix}.json`);
  const outPath = join(publicDir, outName);
  writeFileSync(outPath, JSON.stringify(payload));
  console.log(`\n📦  Written → ${outPath}  (${secs}s)\n`);
}

main();
