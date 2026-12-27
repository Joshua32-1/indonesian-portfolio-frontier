# ASSUMPTIONS.md

> Read this before trusting any number the optimizer or dashboard produces. The output reflects a chain of modeling choices and IDX-specific calibration. None of it is investment advice.

## Market data

- **Single source:** all prices come from Yahoo Finance v3 (`yahoo-finance2`). No reconciliation against a second vendor.
- **Weekly bars since 2011** for correlation/history; **daily bars (~last 252 trading days)** for volatility. The start date has to be a **Monday** (`2011-01-03`), because Yahoo starts every weekly bar on the start date's weekday. The first live test still fetches from Saturday `2011-01-01`, which pairs six of its 25 stocks with the rest one week apart. What that costs is measured in [FORWARD-TEST.md](FORWARD-TEST.md#known-fault-mismatched-weeks).
- **Last completed bar only:** the fetch drops the in-progress week/day and any bar with a null adjusted close. Yahoo lags 1–2 sessions before adjusted closes finalize.
- **Canonical week keys:** weekly bars are normalized so assets with odd anchoring (e.g. a Sunday-dated bar) align to the same week as the rest (`canonicalWeeklyKey` in `matrixEngine.js`). This relabels bars; it cannot repair bars that cover different days.
- **One-bar vendor errors are repaired** in `/api` and in the backtester's fetch. Yahoo printed MAPI and TOWR (April and May 2018), ELTY (2018) and ADRO (November 2024) at a fraction of the real price for one bar. `repairPrints` replaces a bar that moves more than 0.5 in log terms when the next bar undoes it. The live snapshots hold no such bars and are not touched.
- **IHSG (`^JKSE`) is a price index.** It leaves out dividends, while stock prices here are dividend-adjusted, so any comparison with it flatters the portfolios by their dividend yield: about 2 points between June and December 2026. The walk-forward page shows this as its own step. Equal weight over the same stocks has no such edge.
- **Weeks the exchange was shut** have no IHSG bar but do have stock bars. The backtest carries the last index close through them.
- **Fixed ticker lists** in `portfolio-app/data/universe.js`: `UNIVERSE_JK` (36 names, research — the optimizer app and the backtester run on their own) and `FORWARD_TEST_UNIVERSE_JK` (25 IDX large-caps, pinned — the live forward test, frozen at launch, and the list the public site opens with). This introduces **survivorship bias** — delisted/merged names are not represented, and neither list is point-in-time. [Backtest](#backtest) measures how much that is worth. The pin means the forward test's opportunity set is fixed by construction: editing `UNIVERSE_JK` changes what the optimizer app and backtester see, never what the 300 live streams trade. (The dashboard fetch additionally unions in any ticker still held in `portfolios.json`, so a removed name keeps being tracked.)
- **Minimum observations:** correlation needs ≥ `MIN_CORR_OBS = 20` weekly observations; the window auto-expands if too short.

## Risk-free rate

- `r_f` = **Bank Indonesia BI-Rate**. Single source of truth: the archive [`portfolio-app/data/bi-rate.json`](portfolio-app/data/bi-rate.json), assembled by `refresh-bi-rate.js` from [`bi-rate-seed.js`](portfolio-app/data/bi-rate-seed.js) (compiled history) + rows already archived + a live bi.go.id scrape, with the pure lookups in [`bi-rate.js`](portfolio-app/data/bi-rate.js).
- **Every app READS the archive**; nothing else scrapes. Resolution wherever a rate is needed: `bi-rate.json` → `BI_RATE_FALLBACK = 5.75%`. Parsed values are validated to `[1%, 15%]`.
- **Union, never replace.** BI renders only a rolling window of decisions, so a scrape that drops old rows must never shorten the archive. On a shared effective date the higher-ranked source wins: `bi.go.id` > `imported` > `compiled`, which is what lets a live scrape correct a compiled seed row.
- The same `r_f` is used for Sharpe, the BL equilibrium, and the "probability below risk-free" tail metric.

### ⚠️ The 19 August 2016 instrument change

On **2016-08-19** Bank Indonesia replaced the old **BI Rate** (a 12-month reference rate, then 6.50%) with the **BI 7-Day Reverse Repo Rate** (BI7DRR, introduced at 5.25%) as its policy instrument. BI7DRR was renamed back to "BI-Rate" in 2024 — same instrument.

The ~125 bp drop on that date is **an instrument change, not an easing decision**. The archive splices them — as BI, the BIS and the commercial vendors all do — and every row carries `instrument` (`BI_RATE_LEGACY` / `BI7DRR`) so the join is visible.

**The backtest does not span the splice.** `DEFAULT_WINDOW_START = 2016-08-19` floors the walk-forward at the switch, so every step in a run is scored against the same instrument. Otherwise a Sharpe computed over 2012→today divides by two different definitions of "risk-free" glued together. Measured cost: the window shortens from ~14.5y to ~10y, and the r_f range narrows from 3.50–7.75% to **3.50–6.25%**.

The listing cutoff **follows** the window start (one year earlier, for the correlation lookback) rather than being pinned independently — with a 2016 start, a name listed in 2015 has all the history it needs, so excluding it would be arbitrary. Override with `WINDOW_START=none npm run backtest` for the full spliced history, or `WINDOW_START=YYYY-MM-DD`.

### ⚠️ Provenance of the pre-scrape history

Rows tagged `source: "compiled"` come from [`bi-rate-seed.js`](portfolio-app/data/bi-rate-seed.js) and were **compiled from public record, not scraped from Bank Indonesia**. They exist because BI's table does not reach back to the 2012 backtest cutoff. They are the lowest-precedence input, so any scraped row for the same date overwrites them.

**Reconcile before citing:** `cd portfolio-app && npm run verify-bi-rate` scrapes BI and prints a row-by-row agree/disagree/seed-only diff (needs network). `refresh-bi-rate.js` also warns whenever a scraped row contradicts the seed. Rows on/after `SEED_REVIEW_FROM = 2025-01-01` are the least certain.

**Per app:**

| App | What it uses | How it stays current |
|-----|--------------|----------------------|
| Optimizer | The **latest rate only** (`current`), written into the snapshot as `riskFreeRate` (+ `riskFreeRateEffective`). Seeds the UI slider, which the analyst may override. It has no time dimension — scenario returns are one-year-ahead draws — so there is no historical step to date a rate to. | `predev`/`build` refresh the archive, then read it. **No cron needed.** |
| Backtest | The **whole dated series** — each rebalance is scored at the rate in effect on that date (`rateAsOf`), never today's. | `predev` refreshes the archive; the dev server also serves it live at `/bi-rate.json` so a running app picks up a move without a 3 MB refetch. **No cron needed.** |
| Live tracker | `portfolios.json → riskFreeRate` **and `riskFreeRateSeries`**, so each daily row is scored at the rate in effect on its own date rather than being retroactively re-scored the next time BI moves. | It is deployed and builds from committed data, so it is the one consumer that must be **pushed** to: `sync-risk-free-rate.mjs`, called by the weekday `refresh-bi-rate.yml` cron. |

- **Backtest coverage caveat:** if the archive starts after the backtest window does, `rateAsOf` flat-extends the oldest known rate backwards and the engine pushes a warning naming the uncovered span. Set `RISK_FREE_RATE=<decimal>` to force a flat rate instead.

## Annualization

- Daily volatility → annual: `× √252`. Weekly → annual: `× √52`. **252 trading days/year.**
- Covariance is built from annualized σ and the correlation matrix: `Σ_ij = ρ_ij · σ_i,ann · σ_j,ann`.

## Expected-returns model

- Analyst 12-month price targets (`low / mean / high`) drive expected return.
- **Beta-PERT sampling** over `[low, mean, high]`: mean `(low + 4·mode + high)/6`. Each Monte Carlo path draws a target, converts to return `(sampled − current)/current + dividendYield`.
- One-year **realized** returns are **lognormal with an Ito correction** (`realizedSimpleReturn` in `robustObjective.js`), not simple normal returns.
- Dividends added as a flat simple yield from `meta.dividendYield` (default 0). No dividend growth, no reinvestment timing.

## Black-Litterman & IDX calibration

The factor model (`useFactorModel`) is **off by default** (the optimizer-config default is still legacy PERT); when on, BL blends an equilibrium prior with analyst views. The forward-test matrix turns it on per-run via `optimize.mjs --methodology bl`. Key calibration, from `factorConfig.js`:

- **Structural sell-side optimism:** IDX analyst 12-month targets average **~50 percentage points above** the cap-weight equilibrium π (gap on the order of 1× annualized σ). The model is tuned to discount this, not take it at face value. π is a **total** return: `π = r_f + δ·Σ·w` (`computeEquilibriumReturns`), the same space as the views Q.
  - ⚠️ **That ~50pp figure is a 2026 reading, not a historical constant.** Measured on the 15-year archive over the 25 core names ([`analyst-views.json`](API.md#3b-analyst-viewsjson--the-point-in-time-target-archive-backtest-μ-signal)), the cross-sectional **mean** 12-month total-return view ran **17–29%** from 2016 through 2024 and only stepped up to **34% (2025) → 41% (2026)**. The historical average gap over π (≈9%) is therefore closer to **~15pp** than 50pp. Anything calibrated against the current snapshot — τ in particular — is being tuned on the most optimistic year in the sample, so a τ chosen today over-discounts the historical record. Sweep τ against the archive rather than inheriting the snapshot-era default.
  - The **cross-sectional dispersion** of the views is the part that actually tilts weights, and it is far more stable: sd(Q) ran **11–21%** across every year, against sd(π) ≈ **3.7%**. The analyst signal carries roughly **3–5× the cross-sectional spread** of the equilibrium prior it perturbs.
- **`tau = 0.03`** (conservative default): low τ anchors the posterior toward the equilibrium prior π; higher τ would trust analyst targets more. τ is **no longer a fixed constant** for the forward test — `optimize.mjs --tau` overrides it (the matrix sweeps τ ∈ {0.01, 0.03, 0.10}).
- **Equilibrium prior is selectable** (`applyPriorMode`, default `cap`): `cap` = market-cap equilibrium (identity, unchanged), `equal` = 1/n, `shrunk` = 0.5·cap + 0.5·equal. The matrix sweeps all three (`--prior-mode`).
- **`omegaScale = 0.05`** is **hardcoded, not a UI slider.** The academic RMSE-implied value (~0.61) would effectively ignore analyst views entirely; 0.05 is the practical BL convention that keeps meaningful per-stock signal. Measured on the 2026-07 snapshot it yields ~50% average shrinkage toward π across the universe, with a strong coverage gradient — ~65–85% for thinly-covered names, roughly 0–40% for heavily-covered large-caps. The most heavily-covered names can even overshoot Q slightly (shrinkage ≈ 0 or mildly negative): in the joint posterior, correlated optimistic views reinforce each other. Exact per-name numbers drift with the snapshot and covariance window.
- **Ω is deliberately *not* `τPΣPᵀ`.** With absolute views (`P = I`) the canonical He–Litterman choice `Ω = diag(τPΣPᵀ)` reduces to `ω_i = τ·Σ_ii`, and τ then **cancels exactly** out of the posterior mean — writing `D = diag(Σ)`, `[(τΣ)⁻¹+(τD)⁻¹]⁻¹[(τΣ)⁻¹π+(τD)⁻¹Q] = [Σ⁻¹+D⁻¹]⁻¹[Σ⁻¹π+D⁻¹Q]`. (The full `Ω = τΣ` degenerates further, to a fixed `½(π+Q)`.) That would make the UI τ slider and the forward test's τ axis no-ops — the 9 BL configs would collapse into 3 identical triplets. τ survives only in the posterior *covariance* `[(τΣ)⁻¹+Ω⁻¹]⁻¹`, which this codebase never uses (risk always comes from the prior Σ / `simCov`), so there would be no residual τ dependence anywhere in the output. `computeViewUncertainty` therefore keeps the `∝ Σ_ii` scaling and substitutes the free scalar `omegaScale` for τ. See [portfolio-app/README.md](portfolio-app/README.md#why-ω-is-not-τpσpᵀ) for the derivation.
- **Only the ratio `omegaScale / τ` is identified** for μ_BL: scaling both by the same factor leaves the posterior bit-identical. Sweeping τ ∈ {0.01, 0.03, 0.10} at a fixed `omegaScale = 0.05` is thus exactly equivalent to sweeping `omegaScale/τ` ∈ {5, 1.67, 0.5} — hardcoding `omegaScale` costs no generality as long as τ is free, and freeing both would only add an unidentified direction to the config matrix.
- Per-stock differentiation comes from `analystConfidence` (0.7) and `dispersionOmega` (0.8), not from `omegaScale`.
- `largeCapBias = 0.25` sets the cap-weight exponent `1 − 2·bias` (0.5 at the default) — **raising it flattens** the equilibrium away from mega-caps toward smaller names (0 = pure cap-weight, 0.5 = equal-weight).

## Volatility

- **Theta-decayed** daily volatility: exponential weighting with **half-life 63 trading days** (~1 quarter), recomputed from `meta.dailyReturns`. UI exposes the half-life as a slider.
- **Fallback 1.5% daily** when history is too short (`FALLBACK_DAILY_VOL`).
- **Covariance shrinkage** is **on by default** — Σ is shrunk toward a scaled identity with a **heuristic data-driven intensity** α ∈ [0,1] (≈0.2 on the live universe). The function is named `ledoitWolfShrinkage` for historical reasons but is *not* the formal Ledoit-Wolf estimator; it is a convex combination, so the shrunk Σ stays symmetric PSD.

## Robust objective

- Default mode **`tailAware`** with **`λ = 0.10`** (light tail penalty, near max-Sharpe). Objective:

  `maximize  Sharpe(avg μ) − λ · (tailGap / σ_ref) − κ · turnover`

  where `tailGap = E[r] − CVaR₅%`, `σ_ref` normalizes λ across universes (equal-weight portfolio standard deviation), and `κ = turnoverPenalty` (default 0, off). **κ applies to BOTH objective modes** — `tailAware` and `avgMuSharpe`. It used to sit only in the `tailAware` branch, which left κ silently **inert for Max-Sharpe**: a run accepted a turnover penalty, echoed it back in its params, and optimized as though it were zero. Fixed; κ = 0 is byte-identical to the old behavior, so nothing that ran at the default moved. **This objective-integrated κ is distinct from the forward test's κ axis** — the latter is applied *post-hoc* (a blend of the κ=0 target toward the drifted prior, mirroring the backtester's `blendTowardDrift`), not inside this objective. See [FORWARD-TEST.md](FORWARD-TEST.md).
- **CVaR at the 5% level.**
- **Anti-overfit:** the optimizer hill-climbs on a **subsample of 1000 paths** (`ROBUST_SUBSAMPLE_SIZE`) drawn from the full 100k-path Monte Carlo bank; the full set is used only for reporting (the efficient-frontier cloud).
- **Deterministic starts:** cap-corner + sector-corner + analytical seeds (no Dirichlet randoms), so re-running gives stable results.
- Legacy mode `avgMuSharpe` (max-Sharpe on average scenario returns, no tail penalty) is available for comparison.

## Liquidity

- **Continuous penalty ramp:** diagonal inflation `0.9 · (1 − e^(−7.5·stress))` (`LIQ_PENALTY_CAP=0.9`, `LIQ_PENALTY_K=7.5`), where stress is an ADT-based ratio. Anchors: stress 0.05→0.28, 0.10→0.48, 0.20→0.70, 0.50→0.88.
- Position caps derive from average daily turnover (`meta.avgDailyTurnover`).
- **`portfolioSize = 0` ⇒ liquidity is ignored** (no penalty, no ADT caps). Set AUM in IDR to activate.

## Constraints

- **Long-only**, weights **sum to 1**.
- Default **sector cap 80%** (`DEFAULT_SECTOR_CAP`), minimum sector cap 5% (`MIN_SECTOR_CAP`).
- **No per-stock cap by default** (effective per-asset cap = min of global cap, liquidity cap, user override).

## Backtest

- **Expected returns are a choice:** the prior alone, dated analyst targets, each stock's past-year return, both with equal say, or analyst targets with the past-year return where there are none. On the prior alone, Max Sharpe reproduces the prior's own weights.
- **It is not the live model in two ways.** Its market-cap prior is straight market cap with today's share counts; the live `cap` prior is the square root of market cap (`largeCapBias = 0.25`). And it trusts every analyst target equally, because analyst counts are only archived from 2026; the live Ω depends on them.
- **Most of a good result can be hindsight.** [`survivorship.mjs`](backtest-portfolio/scripts/survivorship.mjs) runs the same quarterly Max Sharpe walk on today's 45 LQ45 members and on the members as they were at each date (late August 2016 to December 2026, after costs, average of all 13 start weeks):

  | Expected return | Today's members | Members as they were |
  |---|---|---|
  | Analyst targets | +12.2% a year | −1.3% |
  | Past-year return | +26.6% | −10.1% |
  | Both | +26.9% | −8.7% |
  | *Equal weight* | +15.7% | −1.6% |
  | *IHSG* | +0.2% | +0.2% |

  The signals that look best on today's stocks are the worst on the real ones.
- **No setup tested so far beats equal weight by more than luck could explain.** The Backtest page tests the lead over the same stocks at equal weight with the live test's bootstrap, on weekly log returns averaged over every start week ([`evidence.js`](backtest-portfolio/src/evidence.js)). On the live test's 25 stocks, Max Sharpe on analyst targets leads by 2.2 points a year (p = 0.33). On the LQ45 members as they were, with the same settings:

  | Against equal weight | Lead a year | 95% interval | p |
  |---|---|---|---|
  | Max Sharpe, analyst targets | +0.3 points | −3.0 to +3.7 | 0.88 |
  | Max Sharpe, past-year return | −8.6 | −17.2 to +1.0 | 0.07 |
  | Max Sharpe, both | −7.1 | −14.1 to +0.6 | 0.07 |
  | Min variance | −0.9 | −4.7 to +3.1 | 0.67 |

  Two things a p-value can't see: the 25 stocks were chosen in 2026, and whoever tries many setups will find a good one.
- **The analyst targets change source.** They come from Bloomberg up to late August 2026 and from Yahoo Finance since, saved every Sunday. In the 11 weeks both cover, for the 25 live-test stocks, Yahoo's were 1.9% higher on average; the median gap was 2.1% and the largest 27%. Yahoo's targets need at least three analysts, because otherwise one opinion decides them: CUAN's only analyst implied a gain of 690%. A target counts for 120 days. A stock without one falls back on the prior, or on its past-year return, and the page says how often that happened.
- **The start week matters.** A quarterly walk can start in any of 13 weeks. On the page's default setup they run from +8.7% to +12.8% a year. The page shows one start and says what the others made.
- **The walk starts once two stocks have traded for a year**, and later listings join a year after they list.
- **The worst fall is measured on weekly closes**, so anything that recovered within a week is missed. The live page uses daily closes.
- **Tail-aware weights are approximate.** The page searches over 60 simulated paths per rebalance so that a run takes seconds; a longer search can move the result by a point or so a year.
- **Trades fill at the same Friday close** the weights are computed from.

## Known limitations

- **Not investment advice.** A research/teaching tool.
- The browser optimizer is a **heuristic hill-climber**, not a guaranteed global optimum. The **Oracle Sharpe** portfolio is a hindsight ceiling (best Sharpe across scenario optima) — **not investable**; use Robust / Consensus for implementable allocations.
- **Survivorship bias** in the fixed ticker lists, measured under [Backtest](#backtest).
- **The optimizer itself has no transaction-cost model** beyond the optional turnover penalty κ; it does not net out taxes, slippage, or borrow costs when constructing weights. The companion **backtest app** (`backtest-portfolio/`) *does* apply a liquidity-aware IDX cost model when evaluating realized performance: per-asset half-spread from trailing dollar-volume (5–50 bps, `halfSpreadK/floor/ceil`) plus asymmetric brokerage (buy ≈ 0.15%, sell ≈ 0.25% incl. levy/tax), charged on drift-adjusted turnover, with a flat per-side fallback when liquidity data is absent. See `backtest-portfolio/src/backtestEngine.js` (`COST`).
- Sector labels come from Yahoo's **industry** field (finer than GICS) and can drift; `refresh-sectors` updates them.
- Analyst targets are a **12-month** horizon mapped onto a 1-year return — coverage and target staleness vary by name.

For prescriptive guidance on which knobs to change for a given universe/risk posture, see [portfolio-app/CALIBRATION.md](portfolio-app/CALIBRATION.md). For formula derivations see [portfolio-app/README.md](portfolio-app/README.md).
