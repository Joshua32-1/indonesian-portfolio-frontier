# Forward-Test Protocol — IDX Portfolio Tracker

Out-of-sample validation of the `portfolio-app` quant engine using live IDX price data, starting 2026-06-30.

## What is being tested

The forward test is a **methodology matrix**, not a single strategy set. **300 live streams = 10 configs × 6 strategy variants × 5 κ** are tracked against IHSG from a fixed inception date:

- **Variants (6):** Max Sharpe, Min Variance, Tail λ=0.10/0.20/0.35/0.50.
- **Configs (10):** `pert` (legacy Beta-PERT consensus, BL off) **plus** Black-Litterman × prior `{cap, shrunk, equal}` × τ `{0.01, 0.03, 0.10}` (= 9 BL configs).
- **Turnover κ (5):** `{0, 0.1, 0.25, 0.5, 0.75}` — a **post-hoc** turnover penalty applied by blending each stream's κ=0 target toward its own drifted prior weights, mirroring the backtester's `blendTowardDrift`. κ=0 is the full-rebalance target; higher κ trades partway (less churn). This is distinct from the *optimizer's* objective-integrated turnover penalty — see [ASSUMPTIONS.md](ASSUMPTIONS.md).
- **Stream id:** `<base>@<configTag>` for κ=0 (unchanged), `<base>@<configTag>-k<KK>` for κ>0 where `KK = round(κ·100)` — e.g. `tail-20@pert`, `max-sharpe@bl-cap-t03`, `min-var@bl-cap-t03-k25`. The configTag is `pert` or `bl-<prior>-t<NN>` where `NN = round(τ·100)`.

Each stream carries the fields `{ id, base, methodology, prior, tau, kappa, label, rebalances }` in `portfolios.json`. The optimizer is re-run weekly (per config) producing the κ=0 targets; the merge step then κ-expands each into the 5-κ axis and appends a dated rebalance row per stream. The live dashboard (`live-dashboard-portfolio`) tracks realized compounded returns continuously and computes the forward-test metrics described below.

**Frequency (weekly/monthly/quarterly) and gross/net-of-cost are NOT stored** — they are **derived in the dashboard** from the stored daily streams (frequency by sub-sampling the rebalance schedule; net-of-cost via a liquidity-aware trailing-63 ADV model in `live-dashboard-portfolio/src/math/transactionCosts.js`, fed by the snapshot's `dollarVol` field). So is the close trades are assumed to fill at. The page picks a stream by Strategy / Model / Prior / τ / κ and scores it by Rebalance / Returns / Trades fill at.

This is a genuine **out-of-sample** test — the optimizer was built and calibrated before 2026-06-30, and no in-sample data after that date is used to tune it.

### The universe is pinned

All 300 streams run on **`FORWARD_TEST_UNIVERSE_JK`** — the 25 names the test launched on, frozen in [`portfolio-app/data/universe.js`](portfolio-app/data/universe.js). The research list `UNIVERSE_JK` (optimizer app + backtester) is a **separate export** and editing it does not touch the forward test:

- [`optimize.mjs`](portfolio-app/scripts/optimize.mjs) filters the rich snapshot to the pinned list, logs any names it dropped, and **aborts** if a pinned name is missing rather than quietly optimizing over a smaller opportunity set.
- [`fetch-daily-snapshot.mjs`](live-dashboard-portfolio/scripts/fetch-daily-snapshot.mjs) prices the pinned list ∪ every ticker still held in `portfolios.json`.
- `weekly-rebalance.yml` and `refresh-views.yml` build their snapshot with `npm run fetch-snapshot:forward`. The point-in-time view archive is written **only** in that mode, so a research fetch can't claim a week's write-once slot with the wrong ticker set.

Because the streams differ only in methodology and κ, a mid-flight universe change would confound all 300 simultaneously — the cross-sectional comparison would stay valid at any instant, but a since-inception ranking would splice two experiments.

### Changing the pinned universe

Editing `FORWARD_TEST_UNIVERSE_JK` **starts a new experiment**. If you do it anyway:

1. **Check price history first.** Every name must have bars back to `portfolios.json → inception`. The dashboard aligns prices by **date intersection** ([`priceAlign.js`](live-dashboard-portfolio/src/math/priceAlign.js)), and `optimize.mjs` emits every pinned ticker including **zero** weights — so one name whose history starts late silently truncates and **rebases every stream's index to 100** at its first bar. A name with full history is a no-op.
2. **Refresh the lean snapshot before the next Sunday.** `optimize.mjs` validates weight-map keys against the *committed* `live-dashboard-portfolio/data/live-market-snapshot.json`; the rebalance workflow does not rebuild it. If a pinned name is missing there, all 10 matrix jobs fail and the merge job is skipped — no rebalance that week, no visible error. Dispatch `refresh-dashboard.yml`, or run `cd live-dashboard-portfolio && npm run fetch-snapshot` and commit.
3. **Removals stay tracked but can freeze a stream.** The held-ticker union keeps pricing a removed name, and κ>0 streams keep holding it for weeks (the blend decays it at (1−κ)/week). If it is later delisted or suspended, its date gaps truncate **every stream that ever held it**; if it vanishes from the snapshot entirely, its weight silently contributes zero return at a <100% invested base.
4. Record the change and its date here, and treat pre/post segments as separate windows.

---

## Hypotheses and success criteria

| # | Hypothesis | Success criterion | Verdict date |
|---|-----------|------------------|-------------|
| **H1** | Risk-adjusted outperformance: the optimizer produces at least one stream with higher Sharpe than IHSG | Any stream Sharpe > IHSG Sharpe after 12 months of live data | 2027-06-30 |
| **H2** | Tail protection: higher-λ portfolios show shallower drawdowns during IDX sell-offs | During any IHSG drawdown > 5%, both tail-35 and tail-50 max DD ≤ 70% of IHSG max DD | Rolling — first qualifying event |
| **H3** | Forecast calibration: analyst price targets (consensus-weighted by the max-sharpe portfolio) land within 15% of realized prices | \|realized_price / analyst_target − 1\| < 0.15 for the consensus-weighted basket | 2027-06-30 |
| **H4** | Methodology edge: at least one BL config beats legacy PERT on the same variant | BL `<variant>@bl-…` Sharpe > matching `<variant>@pert` Sharpe after 12 months | 2027-06-30 |

**Primary metric: H1 (Sharpe ratio)**. The dashboard's Sharpe column is the main verdict signal.

> **Estimator change (2026-07).** Sharpe was previously `(ann. return − r_f)/ann. vol`, which structurally cannot express a BI-Rate that moves mid-window. It is now the standard per-period excess-return form (see the metrics table below). The dashboard recomputes Sharpe from the stored index series on **every load** and stores no Sharpe time series, so the entire history re-derives under the new construction at once — past and present readings stay directly comparable, with no mixed-methodology splice across the inception date.

---

## Rebalance protocol — automated, every Sunday

Rebalances run **automatically** — no local optimizer run needed.

[`.github/workflows/weekly-rebalance.yml`](.github/workflows/weekly-rebalance.yml)
runs Sundays at 12:00 UTC (19:00 WIB) — the new weights become effective on Monday's
first trading bar — as a **parallel config matrix**:

1. Fetches a fresh optimizer snapshot (Yahoo prices, analyst targets, BI-Rate) with
   `npm run fetch-snapshot:forward` — the **pinned** universe, not the research list.
2. Runs [`portfolio-app/scripts/optimize.mjs`](portfolio-app/scripts/optimize.mjs)
   once per **config** — all 10 (`pert` + BL × prior`{cap,shrunk,equal}` × τ`{0.01,0.03,0.10}`) —
   each with `--emit`, writing **only its own 6 κ=0 streams** to a per-config artifact (so
   parallel jobs never clobber the shared file).
3. A **merge** job runs
   [`live-dashboard-portfolio/scripts/merge-rebalances.mjs`](live-dashboard-portfolio/scripts/merge-rebalances.mjs)
   to append every emitted κ=0 stream's dated rebalance row into `portfolios.json`, **and to
   synthesize the κ>0 variant rows** (post-hoc blend toward drift) — 300 streams in one shot.
4. **Commits `portfolios.json` directly to `main`** (no PR). The push auto-redeploys Vercel.

A separate `second-test` job runs the nine configurations of the [second test](#second-test-where-should-expected-returns-come-from). The merge waits for it, but if any of its configurations fails, the original 300 streams still get their weights. If one of the original 10 fails, nothing is merged and every stream keeps its previous weights. That happened once, on 25 October 2026, when GitHub shut down one of the machines.

The **full 10-config matrix runs every week** (κ-expanded to 300 streams in the merge step).
For a local recompute, re-seed via [`portfolio-app/scripts/seed-forward-matrix.mjs`](portfolio-app/scripts/seed-forward-matrix.mjs)
(sequential, resumable).

There is **no human review gate** — the push redeploys production automatically. The guardrail
is `merge-rebalances.mjs`, which **fails the job (no push)** if any weight map doesn't sum to
~1 (±0.005), references an unknown stream id, or has a malformed effective date, so malformed
weights never reach production (tickers themselves are *not* validated against the universe). Past
index values never change — only the slope from the new `effective` date forward.

### Reviewing an auto-committed rebalance

Review lands **after the fact** — inspect the auto-commit on `main`:
- Read the weight diff per stream (ids `<base>@<configTag>[-k<KK>]`). Large unexplained
  swings warrant a look at the snapshot (a data glitch or a stale analyst target). To roll
  back, revert the commit (Vercel redeploys the prior weights).
- The merge step enforces each stream's weights sum to ≈1.00 and that its id exists
  in `portfolios.json`, failing the job otherwise — so a green run is already validated.
- To skip a week, revert the auto-commit before market open. History stays append-only
  either way (a skipped week simply carries the prior weights forward).

### Tuning methodology

The config **default** is still legacy PERT — `optimizer-config.json` keeps
`factorConfig.useFactorModel: false`. Per-run methodology is selected by CLI flag, so
the same optimizer produces every config in the matrix. Shared knobs (MC iterations,
correlation window, sector caps, tail penalty) live in
[`portfolio-app/optimizer-config.json`](portfolio-app/optimizer-config.json); editing
them changes **all future** automated runs. Per the guardrails below, changing
methodology mid-test is deliberate: note it in this doc when you do.

### Manual / local run

Trigger from the GitHub Actions UI (*Run workflow* → optional `effective` date), or
locally to preview:

```bash
cd portfolio-app
npm run fetch-snapshot:forward   # the pinned stocks; the research list lacks some of them
node scripts/optimize.mjs --dry-run                          # legacy-PERT preview, no write
node scripts/optimize.mjs --methodology bl --prior-mode cap --tau 0.03 --dry-run
node scripts/optimize.mjs --dry-run --iterations 2000 --paths 100   # fast smoke test
```

`optimize.mjs` flags:
- `--methodology pert|bl` — `bl` overrides `useFactorModel → true` (default: config = `pert`).
- `--prior-mode cap|shrunk|equal` — BL equilibrium prior (`bl` only); `cap` is identity
  (byte-identical to no flag), `equal` = 1/n, `shrunk` = 0.5·cap + 0.5·equal.
- `--tau <n>` — overrides `factorConfig.tau` for the BL posterior (`bl` only).
- `--signal analyst|trailing1y|both` — where expected returns come from (`bl` only). Marks the run as part of the second test; needs a `--monday-weeks` snapshot.
- `--max-weight <fraction>` — limit per stock, over `optimizer-config.json`. The second test uses 0.20.
- `--emit <file>` — write this config's streams to an artifact (for the cron's merge
  step) instead of appending `portfolios.json`. Emitted ids are the κ=0 targets tagged
  `<base>@<configTag>`; the merge step derives the κ>0 (`-k<KK>`) variants.
- `--effective YYYY-MM-DD`, `--dry-run`, `--iterations N`, `--paths N` (the last two
  override config for CI tuning / fast tests).

---

## Weekly snapshot refresh (automated)

The lean price snapshot (`live-dashboard-portfolio/data/live-market-snapshot.json`) is refreshed automatically by GitHub Actions on weekdays at 11:00 UTC (18:00 WIB, after IDX close). No manual action needed unless CI is broken.

To force a manual refresh:
```bash
cd live-dashboard-portfolio
npm run fetch-snapshot
git add data/live-market-snapshot.json
git commit -m "chore: manual snapshot refresh $(date +%Y-%m-%d)"
git push
```

---

## How to read the dashboard metrics

Open the site; the walk-forward page comes first. **Strategy / Model / Prior / τ / κ** at the top choose a stream, and the **Six strategies, same model** table shows one row per **variant** for that model (PERT ignores Prior/τ; BL slices by prior + τ; both slice by κ). **Rebalance / Returns / Trades fill at** set how everything on the page is scored.

The page also says whether the lead could be luck (stationary bootstrap, and a test that allows for picking the best of 300), where each hypothesis stands, and how much of the lead is dividends, the choice of stocks and the optimizer's weights. It gives no verdict before 2027-06-30.

| Column | What it measures | How to interpret |
|--------|----------------|-----------------|
| **Return** | Cumulative compounded return since 2026-06-30, indexed from 100 | Simple comparison; not risk-adjusted |
| **Per year** | CAGR over the observation window | Comparable across strategies; meaningful after ~63 trading days |
| **Volatility** | Daily std dev × √252 | Lower is not always better — read alongside Sharpe |
| **Sharpe** | `mean(e_t)/sd(e_t) × √252`, where `e_t` = daily return − daily BI-Rate | **Primary H1 metric.** > 1.0 is strong for IDX equities; > IHSG Sharpe = outperformance. **Not** reconstructible from the Per year and Volatility columns — those stay geometric while this is a moment ratio of the excess series |
| **Worst fall** | Largest peak-to-trough decline | **H2 metric.** Compare tail-10/20/35/50 values during IDX drawdowns |
| **Tracking error** | Annualized std dev of (portfolio daily return − IHSG daily return) | Active-bet sizing; high TE = large active bets vs the index |
| **Information ratio** | (Portfolio ann. return − IHSG ann. return) / Tracking Error | Active-bet efficiency; > 0.5 after 12 months is a reasonable target |

**Note on short-horizon noise**: Annualized metrics amplify daily noise when fewer than ~63 trading days have elapsed. A 2% move over 10 trading days annualizes to ≈ 68%. The numbers are mathematically correct but should not be read as stable estimates until ~September 2026.

---

## Checkpoint schedule

| Date | Type | Actions |
|------|------|---------|
| **2026-09-30** | 3-month diagnostic | Review the metrics table across a few slices. Check for gross failures: any stream tracking error > 40%, Sharpe below −2, or obvious data gaps. Not a verdict — just an early warning check. |
| **2027-06-30** | 12-month verdict | Evaluate H1–H4 against the success criteria above. Document findings in CALIBRATION.md. |

---

## Guardrails

These rules protect the integrity of the out-of-sample test:

- **Never backfill** — do not add `rebalances[]` entries with past `effective` dates after the fact.
- **Never edit past rebalances** — the `rebalances[]` array is append-only. The dashboard's stitched index depends on this invariant.
- **Don't change the inception date** — `portfolios.json → inception: 2026-06-30` is fixed for the life of this test.
- **Don't change the matrix axes mid-test** — the 6 variants (max-sharpe, min-var, tail-10/20/35/50), the 10 configs (pert + BL × prior{cap,shrunk,equal} × τ{0.01,0.03,0.10}), and the 5 κ values ({0,0.1,0.25,0.5,0.75}) must remain fixed so the comparison is clean. (Re-init the skeleton only via `init-portfolios-matrix.mjs` before any weights are seeded; add κ streams to an already-seeded file only via `add-kappa-streams.mjs` + `backseed-kappa.mjs`, run once before those streams go live.)
- **Don't retrain the model on post-inception data** — calibration (CALIBRATION.md) is frozen at inception. Shared-knob changes go through `optimizer-config.json` and must be recorded here.

---

## Second test: where should expected returns come from?

**Status: due to start with the weekly run of 27 December 2026.** All 300 streams above take their expected returns from analyst price targets. The second test asks whether that was the right choice. It runs next to the first test and changes nothing in it.

| Signal | Expected return comes from |
|---|---|
| `analyst` | 12-month analyst price targets from Yahoo Finance, as in the first test. This is the control: the same inputs, on aligned weeks |
| `trailing1y` | Each stock's average return over the past year |
| `both` | The two as separate views with equal say |

There are 54 streams: 3 signals × 3 priors (cap, shrunk, equal) × the 6 variants, all at τ = 0.03 and κ = 0. Their ids are `<base>@<signal>-<prior>-t03`. Two more things differ from the first test, and they are the same for all three signals:

- **At most 20% in one stock.** Without a limit, the 1-year signal put 80% in AADI and 20% in LSIP.
- **Aligned weekly bars** (`npm run fetch-snapshot:forward -- --monday-weeks`). See [the fault below](#known-fault-mismatched-weeks).

**Start.** The first weekly run on `main` in which all nine configurations arrive with valid weights creates the streams, and its date is their inception. Nothing is backfilled. Merging the `second-test` job into `main` therefore starts the test at the next weekly run. After that, a configuration that does not arrive keeps its weights until the next run.

**Predictions**, fixed on 24 December 2026, before the start. For Max Sharpe with the market-cap prior, judged on the Sharpe ratio 12 months after inception, after costs, with fills at the next close:

- **S1:** analyst targets beat the 1-year return.
- **S2:** analyst targets on their own beat the two together.

Both come from the quarterly backtest that uses the LQ45 members as they were at the time (September 2016 to December 2026, after costs, on Bloomberg's targets until August 2026 and Yahoo's since). There, Max Sharpe returned −0.7% a year on analyst targets, −9.0% on both and −10.5% on the 1-year return.

## Known fault: mismatched weeks

Yahoo starts weekly bars on the weekday of the first date requested. The first test's fetch asks from Saturday 2011-01-01. For 19 of the 25 stocks and IHSG that gives bars stamped Friday, and for BIRD, SIDO, CMRY, NCKL, MDKA and AADI bars stamped Sunday. The two groups are then paired one week apart, so the optimizer sees almost no correlation between them (0.00 on 2026-06-30, where daily prices say 0.20).

Replaying the record shows what this changed, from 2026-06-30 to 2026-12-18, after costs, with fills at the next close:

| | Mismatched weeks | Aligned weeks |
|---|---|---|
| Max Sharpe (cap prior, τ 0.03) | +3.9% | +4.8% |
| Min variance | +2.8% | +1.3% |

The fault was found in December 2026. The first test keeps its mismatched weeks, so that its rules stay the same from inception to verdict. The second test uses aligned weeks.

## Scoring log

Changes in how the page scores the record. The weights in `portfolios.json` are not affected.

- **December 2026, returns.** The page now adds up weighted simple returns, which is what a portfolio earns. It used weighted log returns before, which put results about 2 points too low.
- **December 2026, fills.** The page now opens on fills at the first close on or after the effective date. The original rule, the last close before it, is still there to choose. To 21 December, Max Sharpe is at +4.1% under the new rule and +5.6% under the original.

## Migration log — deliberate history replacements

The append-only guardrails above hold for routine operation. On rare occasions a **correctness fix in the optimizer math** invalidates already-seeded weights; when that happens the *entire* matrix is re-seeded from archived inputs as a single documented migration (not a backfill of new dates). Each such event is logged here.

### 2026-07-09 — BL total-return + PERT-parameterization fix

A whole-repo quant audit found two return-biasing bugs (fixed in commit `ae42d0b`): the Black-Litterman equilibrium prior π was in **excess**-return space while the views Q and the Sharpe objective were **total**-return (π is now `r_f + δΣw`), and the Beta-PERT sampler derived its shape parameters from the distribution **mean** instead of the **mode**, biasing every scenario mean toward the range midpoint. Both bugs shifted the seeded weights of every BL stream (and, via the PERT fix, the `pert` streams too), so all 300 streams were re-seeded for both existing effective dates (2026-06-30, 2026-07-05).

- **Pre-migration matrix preserved** on branch `pre-math-fix-matrix` (and it also fixed a prior gap — the old 2026-07-05 rows covered only 120 of 300 streams; the re-seed is a full 300/300).
- **Inputs used (faithful replay):**
  - **2026-06-30** — the exact archived snapshot from commit `cc6e81c` (weekly history → 2026-06-19), i.e. the same input the original inception seed saw.
  - **2026-07-05** — a fresh Yahoo price fetch (weekly history → 2026-07-03, the same weekly end the original CI run used) with the point-in-time analyst views / caps / dividend yield / BI-Rate overlaid from `view-history/views-2026-07-03.json`. **Caveat:** the theta-decayed daily vol saw a few extra daily bars vs. the original run, so 2026-07-05 is a near-exact (not byte-exact) replay; 2026-06-30 is exact.
- **Determinism:** the optimizer uses `deterministicStarts` (no Dirichlet randoms); scenario draws still use `Math.random`, so re-runs vary at the &lt;0.01% weight level — immaterial next to the fix's ~0.16–0.20 average L1 weight shift.
- **Verified** by the `data-pipeline-checker` agent (full contract + κ-blend invariants clean) and `validate-factors.mjs` (27/27, incl. new BL-units and PERT-mean regression checks).

---

## Quick reference

```
Inception:      2026-06-30
Matrix:         300 streams = 10 configs × 6 variants × 5 κ  (id = <base>@<configTag>[-k<KK>])
Second test:    54 streams = 3 signals × 3 priors × 6 variants  (id = <base>@<signal>-<prior>-t03), due to start 2026-12-27
Variants:       max-sharpe, min-var, tail-10, tail-20, tail-35, tail-50
Configs:        pert + BL × prior{cap,shrunk,equal} × τ{0.01,0.03,0.10}
Kappa:          {0, 0.1, 0.25, 0.5, 0.75} — post-hoc turnover blend (κ=0 = full rebalance)
Derived:        frequency {weekly,monthly,quarterly}, gross/net, fill {next,prior} close — computed in the page
BI-Rate (rf):   dated series in portfolios.json (riskFreeRateSeries); 6.25% since 2026-12-16
Rebalance:      Automated weekly auto-commit to main, Sundays 12:00 UTC — parallel config
                matrix (optimize.mjs --emit per config → merge-rebalances.mjs → push to main)
CI snapshot:    Weekdays 11:00 UTC (18:00 WIB) via .github/workflows/refresh-dashboard.yml
Skeleton:       live-dashboard-portfolio/scripts/init-portfolios-matrix.mjs
Full re-seed:   portfolio-app/scripts/seed-forward-matrix.mjs (sequential, resumable)
Optimizer cfg:  portfolio-app/optimizer-config.json · scripts/optimize.mjs
3-month check:  2026-09-30
12-month verdict: 2027-06-30
Primary metric: Sharpe ratio (H1)
```

Related docs: [ARCHITECTURE.md](ARCHITECTURE.md) · [ASSUMPTIONS.md](ASSUMPTIONS.md) · [CALIBRATION.md](portfolio-app/CALIBRATION.md) · [live-dashboard-portfolio/README.md](live-dashboard-portfolio/README.md)
