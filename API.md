# API.md

"API" here means the three contracts that hold the system together. (The deployed site also has five read-only HTTP routes; see [workbench/README.md](workbench/README.md#the-api-api).)

1. The **runtime data contract** — the snapshot JSON each app fetches at load.
2. The **`portfolios.json` contract** — the hand-maintained weight history the dashboard reads.
3. The **public math-module API** — the exported functions in `portfolio-app/src/math/` that the UI, the dashboard, and the validation suite depend on.

Plus the **external APIs consumed at build time** (Yahoo Finance, Bank Indonesia).

---

## 1. Runtime data contract: `live-market-snapshot.json`

Served as a static asset. In `portfolio-app`, Vite's `publicDir: 'data'` exposes it at `GET /live-market-snapshot.json`; the app fetches it on mount. Two variants exist with the **same top-level shape** but different richness:

| Variant | Path | Size | Interval | Built by |
|---------|------|------|----------|----------|
| Rich (optimizer) | `portfolio-app/data/live-market-snapshot.json` | ~1 MB | weekly history (2011→) + 252-day daily returns | `data/fetch-snapshot.js` |
| Lean (dashboard) | `live-dashboard-portfolio/data/live-market-snapshot.json` | ~210 KB in December 2026, growing daily | daily adjusted closes since the tracker's inception (`portfolios.json → inception`, 2026-06-30) | `scripts/fetch-daily-snapshot.mjs` (CI) |

### Rich schema (optimizer)

```jsonc
{
  "generated": "2026-06-22T11:41:15.995Z",   // ISO timestamp of fetch
  "description": "IDX Large-Cap Live Snapshot — fetched from Yahoo Finance v3",
  "riskFreeRate": 0.0575,                      // BI-Rate (decimal); bi-rate.json archive → 0.0575
  "riskFreeRateEffective": "2026-06-18",       // BI decision date behind it; null if the literal fallback was used
  "historyRange": { "start": "2011-01-03", "end": "2026-06-19", "interval": "1wk" },
                                               // A Monday start makes every weekly bar cover the same days. The first
                                               // forward test keeps 2011-01-01: FORWARD-TEST.md, "Known fault"

  "benchmark": {
    "ticker": "IHSG",
    "yahooTicker": "^JKSE",
    "priceHistory": { "interval": "1wk", "dates": ["2011-01-07", ...], "adjClose": [3500.1, ...] }
  },

  "assets": [
    {
      "ticker": "BBCA",                        // bare symbol (the .JK suffix is used only for the Yahoo query)
      "name": "Bank Central Asia",
      "sector": "Banks",                       // Yahoo industry label (finer than GICS)
      "meta": {
        "currentPrice": 9200.0,
        "dividendYield": 0.035,                // decimal; default 0
        "marketCap": 1.2e13,                   // IDR
        "averageVolume": 5000000,
        "floatShares": 1000000000,
        "sharesOutstanding": 1200000000,
        "avgDailyTurnover": 4.6e13,            // IDR — drives liquidity caps/penalty
        "freeFloatPct": 0.68,
        "dailyReturns": [0.004, -0.002, ...],  // ~252 trading days; for vol recompute
        "recentDailyVol": 0.0132,              // theta-decayed σ at default half-life
        "volHalfLife": 63                      // trading days
      },
      "forwardEstimates": {                    // analyst 12-month targets
        "lowTarget": 9500.0,
        "meanTarget": 10800.0,
        "highTarget": 12000.0,
        "totalAnalysts": 24
      },
      "priceHistory": { "interval": "1wk", "dates": [...], "adjClose": [...] }
    }
    // ... one entry per ticker in the universe (portfolio-app/data/universe.js)
  ]
}
```

### Lean schema (dashboard)

Same top level (`generated`, `benchmark`, `assets[]`) but each asset carries only `ticker` + daily `priceHistory`; no `meta`/`forwardEstimates`. Tickers here are **bare** (`BBCA`), not `.JK`. `priceHistory` is `{ interval: "1d", dates, adjClose, close, dollarVol }`. **`close`** leaves dividends out, as IHSG does, so the page can show how much of a lead is dividends (snapshots from before December 2026 lack it, and the page then says so). **`dollarVol`** is the raw close × volume (IDR traded value), aligned 1:1 with `dates`/`adjClose` — it feeds the dashboard's liquidity-aware net-of-cost model (trailing-63 ADV → half-spread). It is `0` where Yahoo volume is missing; same field + semantics the backtester's history carries.

**Consumers must tolerate nulls:** the dashboard fetch drops bars where `adjClose` is null, and Yahoo lags 1–2 sessions before finalizing adjusted closes.

**The daily fetch is all or nothing.** It tries each series three times. If any stock or IHSG is still missing it writes nothing and the job fails, because the page would price a missing stock as idle cash and every published return would change.

---

## 2. `portfolios.json`

Path: `live-dashboard-portfolio/data/portfolios.json`. **Append-only**, written either by hand or automatically by the weekly rebalance Action. The dashboard reads it to build stitched index series.

It holds a **methodology matrix × κ**: **300 streams = 10 configs × 6 strategy variants × 5 κ**. A config is `pert` (legacy Beta-PERT consensus, BL off) or Black-Litterman × prior `{cap, shrunk, equal}` × τ `{0.01, 0.03, 0.10}`. κ ∈ `{0, 0.1, 0.25, 0.5, 0.75}` is a **post-hoc turnover penalty** (blend each stream's κ=0 target toward its own drifted prior — mirrors the backtester's `blendTowardDrift`; distinct from the optimizer's objective-integrated κ). The stream `id` is `<base>@<configTag>` for κ=0 (unchanged) or `<base>@<configTag>-k<KK>` for κ>0 (`KK = round(κ·100)`); configTag = `pert` or `bl-<prior>-t<NN>` (`NN = round(τ·100)`). The empty skeleton is regenerated by [`live-dashboard-portfolio/scripts/init-portfolios-matrix.mjs`](live-dashboard-portfolio/scripts/init-portfolios-matrix.mjs); κ streams are added to a seeded file additively via `add-kappa-streams.mjs` + `backseed-kappa.mjs`.

```jsonc
{
  "inception": "2026-06-30",     // index base date (value = 100 here)
  "updated":   "2026-06-30",     // bump to latest effective on every edit
  "riskFreeRate": 0.0575,        // BI-Rate used by the dashboard's Sharpe. NOT hand-maintained:
                                 // stamped by merge-rebalances.mjs with the rate the weights were
                                 // optimized at, and by sync-risk-free-rate.mjs when BI moves midweek
  "riskFreeRateEffective": "2026-06-18",  // BI decision date behind that rate
  "riskFreeRateSeries": [        // dated archive, newest-first — each daily row is scored at the
    { "effective": "2026-06-18", "rate": 0.0575 },   // rate in effect ON THAT DAY, so a future BI
    { "effective": "2025-09-17", "rate": 0.0475 }    // move never retroactively re-scores history.
  ],                             // null ⇒ fall back to the scalar riskFreeRate (pre-archive behaviour)
  "portfolios": [
    {
      "id":          "max-sharpe@bl-cap-t03", // unique <base>@<configTag>[-k<KK>]
      "base":        "max-sharpe",            // variant slug; name and colour in src/labels.js
      "methodology": "bl",                    // "pert" | "bl"
      "prior":       "cap",                   // "cap" | "shrunk" | "equal" | null (pert)
      "tau":         0.03,                     // BL τ, or null (pert)
      "kappa":       0,                        // turnover penalty {0,0.1,0.25,0.5,0.75}; absent ⇒ 0
      "label":       "Max Sharpe (Consensus)",
      // Second test only (id <base>@<signal>-<prior>-t03; see FORWARD-TEST.md):
      //   "signal":    "trailing1y"           "analyst" | "trailing1y" | "both"; absent ⇒ "analyst"
      //   "inception": "YYYY-MM-DD"           the stream's own start; absent ⇒ the file's inception
      //   "maxWeight": 0.2                    most any stock may hold; merge-rebalances.mjs enforces it
      "rebalances": [                          // sorted ascending by effective; NEVER overwrite past rows
        { "effective": "2026-06-30", "weights": { "BBCA": 0.09, "BBRI": 0.06, ... },
          "views": "view-history/views-2026-06-26.json" }   // optional; see §3a (κ-replay)
      ]
    }
    // 300 streams: bases {max-sharpe, min-var, tail-10/20/35/50}
    //            × configs {pert, bl-{cap,shrunk,equal}-t{01,03,10}}
    //            × κ {0, 0.1, 0.25, 0.5, 0.75}  (κ=0 keeps the bare id; κ>0 appends -k<KK>)
  ]
}
```

**Frequency (weekly/monthly/quarterly) and gross/net-of-cost are NOT stored** — the dashboard derives them in-browser from these daily streams (net-of-cost via `live-dashboard-portfolio/src/math/transactionCosts.js` using the snapshot's `dollarVol`).

**Rules** (enforced by convention + a red TOTAL row in the UI):
- Weights are **fractions** (0.09 = 9%) and must sum to ≈ 1.00 per rebalance entry.
- Tickers are **bare symbols** (`BBCA`), matching the lean snapshot — *not* `BBCA.JK`.
- A new `effective` row only changes the line's **future** slope; past index values are unchanged (stitched compounding — see [ARCHITECTURE.md](ARCHITECTURE.md)).
- Use the [`rebalance-portfolio`](.claude/skills/rebalance-portfolio/SKILL.md) skill to append entries safely, and the [`data-pipeline-checker`](.claude/agents/data-pipeline-checker.md) agent to validate this contract after edits.
- **`views`** (optional): a reference to the point-in-time analyst-view capture for that rebalance — see §3a.

---

## 3a. `view-history/` — point-in-time analyst views (for κ-replay)

Path: `portfolio-app/data/view-history/views-YYYY-MM-DD.json`. Written automatically by `fetch-snapshot` (locally on `npm run dev`, and weekly by the `Capture Analyst Views` GitHub Action), keyed by the snapshot's weekly-data end date — **one file per week, write-once**: if the file for that week already exists, `fetch-snapshot` keeps it and skips the write. A later fetch in the same week must not replace the earlier capture — that would silently pull in newer analyst targets and contaminate a future κ-replay with look-ahead.

**Why:** the optimizer's weights depend on inputs that, except for prices, are *not reconstructible after the fact* — chiefly the analyst price targets (`forwardEstimates`), plus slowly-varying caps / dividend yield / BI-rate. Prices for any past date come from [`backtest-portfolio/public/backtest-history.json`](backtest-portfolio/public/backtest-history.json), so we archive only the non-reconstructible bits. This is the data a future **κ-replay** (or λ-replay) of the *live, signal-driven* strategy needs — recompute Σ from prices, μ/views + caps + rf from the weekly capture, and re-run the optimizer (`optimizeTailAware`/`walkVariant`) at any turnover penalty.

> **Two κ mechanisms — don't conflate them.** The **live** forward-test κ-sweep already in `portfolios.json` (the `-k<KK>` streams) is the cheap **post-hoc blend** of stored κ=0 target weights toward drift (mirrors the backtester's `blendTowardDrift`; done in `merge-rebalances.mjs`). The **κ-replay** described here is a separate, higher-fidelity path: re-optimize from archived inputs at any κ. They don't conflict — the blend is what runs weekly; the replay is an audit/what-if capability that view-history keeps open.

**Trimmed schema (~5–10 KB):**
```jsonc
{
  "asOf": "2026-06-05",            // = the snapshot's weeklyEnd
  "generated": "2026-06-08T…Z",
  "riskFreeRate": 0.0575,          // BI-rate at capture
  "assets": [
    { "ticker": "BBCA",
      "currentPrice": 9800,
      "dividendYield": 0.038,
      "marketCap": 1.2e15,
      "sharesOutstanding": 1.23e11,
      "forwardEstimates": { "lowTarget": 9000, "meanTarget": 11500, "highTarget": 13000, "totalAnalysts": 32 } }
    // … one per ticker
  ]
}
```
Capturing **weekly** (not just at each rebalance) keeps the *finest* replay grid open even though trades happen monthly/quarterly. Inception rows in `portfolios.json` predate capture and have no `views` link.

---

## 3b. `analyst-views.json` — the point-in-time target ARCHIVE (backtest μ signal)

Path: `portfolio-app/data/analyst-views.json`. **Generated — never hand-edit.** Rebuild with `npm run import-analyst-views` (`portfolio-app/scripts/import-analyst-views.mjs`).

Where `view-history/` is a *forward* record that accumulates one week at a time, this archive also reaches *back*: a 15-year weekly history of analyst 12-month consensus targets across **128 IDX names** (86 in today's tiers, 40 former LQ45 members and 2 that only Yahoo covers), which is what makes a **view-driven backtest** possible at all. Bloomberg supplies it up to late August 2026, Yahoo Finance since. `refresh-views.yml` extends it every Sunday. Same shape of contract as `bi-rate.json`: a committed raw source, a generated archive, and a pure lookup module ([`analyst-views.js`](portfolio-app/data/analyst-views.js)).

| Input | Role |
|-------|------|
| `data/analyst-views-raw/bloomberg-12m-targets*.csv` | **Target spines.** Bloomberg exports in block layout (one `Date / 12M Tgt Px / Price / Spread` block per ticker). Committed for provenance and re-runnability. Every matching file is read, **narrowest tier first** — `…-targets.csv` (core 25) → `…-targets-lq45.csv` → `…-targets-broad.csv` → `…-targets-historical.csv` (former LQ45 members). A ticker belongs to the **first** file that carries it; a later file's block for the same name is *skipped, not merged* (the exports sit on different weekdays, and merging would interleave two cadences). |
| `data/analyst-views-raw/per-ticker/<TICKER>.csv` | **Per-ticker corrections.** Same column names as a block (`Date`, `12M Tgt Px`, `Price`), one ticker per file, named by the file. Supplements **win on a shared date**. A new file needs no code change — just re-run the importer. |
| `data/target-history/targets-*.json` | **Yahoo's targets**, saved every Sunday by `npm run capture-targets` for the 130 names in `TARGET_CAPTURE_JK`: `{ generated, targets: { BBCA: { mean, low, high, analysts, price } } }`. One file per Jakarta day; a saved row never changes. |
| `data/view-history/views-*.json` | **Yahoo's targets** for the 25 live-test names, plus **Ω enrichment** — dated target dispersion + analyst coverage. |
| `data/dividends.json` | **Dated dividends** (`npm run fetch-dividends`; only adds new ones), for the trailing-year yield in Q. |
| `data/live-market-snapshot.json` | **Static fallback** — dividend yield, analyst count, dispersion for names/dates no capture covers. |

```jsonc
{
  "generated": "2026-08-26T…Z",
  "horizonMonths": 12,
  "coverage": { "start": "2011-08-31", "end": "2026-12-24", "tickers": 128, "rows": 67093,
                "byTier": { "core": { "tickers": 25, "rows": 17246, "names": [ … ] }, "lq45": …, "broad": …, "historical": …, "yahoo": … },
                "perTicker": { "BBCA": { "tier": "core", "yahooFrom": "2026-08-30", "start": …, "end": …, "rows": 801, "maxGapDays": 8 } } },
  "sources": { … }, "notes": [ … ],       // documented approximations live here
  "tickers": {
    "BBCA": {
      "tier":    "core",                       // 'core' | 'lq45' | 'broad' | 'historical' — see universe.js — or 'yahoo'
      "source":  "bloomberg-12m-targets.csv",  // the spine file that owns this series; null if only Yahoo covers it
      "yahooFrom": "2026-08-30",             // rows from this day on are Yahoo's; absent if it has none
      "static":  { "dividendYield": 0.0577, "totalAnalysts": 25, "dispersion": 0.5003 },
      "targets": { "dates": ["2011-08-31", …],   // ASCENDING — lookups binary-search
                   "target": [8142.84, …],       // 12-month consensus mean
                   "price":  [6425, …] },        // the CONTEMPORANEOUS price from the same source
      "enrich":  [ { "d": "2026-06-19", "analysts": 24, "dispersion": 0.624 } ]
    }
  }
}
```

**Contract rules:**
- **As-of only.** A lookup at time *t* returns the newest row with `date <= t`, never after. This is what keeps a view-driven walk-forward look-ahead-free.
- **Bloomberg first, then Yahoo.** Yahoo's rows start after a name's last Bloomberg row (`yahooFrom`), are dated by the Jakarta day they were taken, sit at least 3 days apart, and need at least 3 analysts. In the 11 weeks both sources cover, their targets differ by a median 2.1%, 95% of them by less than 10%. Because that step is a change of source and not of opinion, the quality check doesn't count it as a jump. In December 2026, seven of the 86 current names have no such Yahoo target (BELI, BRPT, BUMI, CUAN, EMTK, ESSA, LPKR), and neither do CSIS and RAJA from the research list, so they run on the prior, or on their past-year return.
- **Upside uses the price that came with the target**, not the price series the backtest trades on. The two differ (adjusted vs raw close, plus a Wed-vs-Fri offset) and it is the *ratio* that carries the view; mixing sources would inject a spurious few percent into every step.
- **Q is a TOTAL return** — `(target − price)/price + dividendYield` — the same space as the equilibrium prior π.
- **The archive is WIDER than the traded universe.** Every ticker carries a `tier`: `core` (the 25 in `CORE_TIER_JK`, the same 25 the forward test trades), `lq45` (LQ45 constituents the archive was missing), `broad` (wider IHSG names), `historical` (40 names that have left LQ45, for point-in-time backtests only). The tiers are **disjoint** — a name is listed once, under the narrowest tier it belongs to — and the first three **nest** in meaning, which is what `tierAtMost('lq45')` in [`universe.js`](portfolio-app/data/universe.js) returns (25 / 50 / 86). Landing a name here does **not** add it to any fetch script or to the forward test; it makes the name available to `UNIVERSE=… npm run backtest`, a sweep, or the workbench.
- **Staleness cutoff** (`DEFAULT_MAX_STALENESS_DAYS = 120`): the series has genuine holes (BNGA ~448 days, MDKA ~763) where no consensus was published. A lookup older than the cutoff resolves to `null` and the caller falls back to its own estimator. Normal weekly gaps are ≤ 7 days; the largest legitimate publication gap is ~49 days. If the weekly job ever stops, the cutoff ends the signal 120 days later. `params.viewCoverage.unservedTail` counts the final rebalances that no target reached, and the backtest page says so.
- **Coverage is not uniform** — on the default weekly grid (from the 2016-08-19 window start) it runs **91.1% of ticker-steps over the 25 core names** (99.0% over the 22-name listing-cutoff backtest universe), **79.6%** over core ∪ LQ45 and **80.0%** over the 86 names of the three current tiers. The quality check, which drops targets that are frozen or jump, brings those to 88.1%, 71.6% and 71.4%. 20 of the 25 core names are complete, the rest being late listings (AADI, NCKL, CMRY) or genuine publication holes; the wider tiers carry many more late listings (EMAS 2025, MDIY 2024, CUAN 2025) and long vendor holes (INKP ~2282 days, EMTK ends 2026-02). `runStrategyBacktest` reports the realized coverage in `params.viewCoverage`, so a run can never silently read as "analyst-driven" when the archive only reached part of it.
- **Vendor exports can be silently truncated.** The original Bloomberg block for BBNI returned 105 weeks against 783 for its peers — enough to leave a major bank on the sample-mean fallback for 80% of the walk while every number still rendered perfectly. That is what `per-ticker/` exists for; after supplementing, BBNI went 19.9% → 100%. The broad export also arrived with **one block whose ticker label was lost** (its header row had slipped up a row); it was identified as BUKA by matching its price series against Yahoo (965/895/870 on 2021-08-12/19/26) and re-labelled when the CSV was written. **Check `coverage.perTicker` after every import**, not just the totals.

**Lookup API** (`portfolio-app/data/analyst-views.js`, pure):

| Function | Returns |
|----------|---------|
| `makeViewLookup(archive, { maxStalenessDays })` | `(ticker, asOfISO) → view \| null`; also `.has(ticker)`, `.tickers`, `.maxStalenessDays` |
| `viewAsOf(archive, ticker, asOf, opts)` | `{ date, ageDays, target, price, upside, totalReturn, dividendYield, analysts, dispersion }` |
| `coverageOver(archive, tickers, grid, opts)` | `{ steps, cells, covered, coverage, perTicker }` |
| `idxAsOf(dates, asOf)` / `daysBetweenISO(a, b)` | binary-search index / day delta |

---

## 3. External APIs (build-time only — never called at runtime)

| Source | Used by | What it provides |
|--------|---------|------------------|
| **Yahoo Finance v3** (`yahoo-finance2` npm) | both fetch scripts | weekly/daily `chart()` price history; `quoteSummary` modules: `financialData`, `summaryDetail`, `defaultKeyStatistics`, `assetProfile`, `summaryProfile` |
| **Bank Indonesia BI-Rate** page | `portfolio-app/data/refresh-bi-rate.js` **only** | the **full** policy-rate decision history, scraped from `https://www.bi.go.id/en/statistik/indikator/bi-rate.aspx`; each row validated to `[BI_RATE_MIN=0.01, BI_RATE_MAX=0.15]`. Everything else reads the `bi-rate.json` archive instead of scraping — resolution is `bi-rate.json` → `BI_RATE_FALLBACK=0.0575` |

### `portfolio-app/data/bi-rate.json` (generated archive)

**The single file `r_f` comes from, anywhere in the monorepo.** Written by `refresh-bi-rate.js`,
which unions three inputs in increasing order of trust:

1. `bi-rate-seed.js` — compiled history back to 2011 (the span BI no longer renders)
2. the rows already in `bi-rate.json` — **never dropped**
3. a live `bi.go.id` scrape — outranks the other two on a shared date

Plus an optional operator file: `node data/refresh-bi-rate.js --import rates.{json,csv}`.

**Never hand-edit**; re-run the script or use `--import`. Written **only when the rate or history
actually changes**, so it does not churn on no-op days.

```jsonc
{
  "generated": "2026-07-31T09:00:00.000Z",
  "source":    "https://www.bi.go.id/en/statistik/indikator/bi-rate.aspx",
  "seed":      { "kind": "compiled", "reviewFrom": "2025-01-01", "instrumentSwitch": "2016-08-19", "note": "…" },
  "coverage":  { "first": "2011-10-11", "last": "2026-06-18", "decisions": 50,
                 "bySource": { "compiled": 50 }, "maxGapDays": 551 },
  "current":   0.0575,              // = history[0].rate
  "effective": "2026-06-18",        // = history[0].effective
  "history": [                      // NEWEST-FIRST; unioned across runs, never truncated
    { "effective": "2026-06-18", "rate": 0.0575, "instrument": "BI7DRR",         "source": "bi.go.id" },
    { "effective": "2013-06-13", "rate": 0.06,   "instrument": "BI_RATE_LEGACY", "source": "compiled" }
  ]
}
```

- `instrument` — `BI_RATE_LEGACY` before `2016-08-19`, `BI7DRR` on/after. The ~125 bp step at that
  date is a **policy-instrument change, not an easing decision** (see [ASSUMPTIONS.md](ASSUMPTIONS.md#-the-19-august-2016-instrument-change)).
- `source` — `compiled` (from `bi-rate-seed.js`, **not** scraped) < `imported` < `bi.go.id`. Reconcile
  compiled rows with `npm run verify-bi-rate`.
- `coverage.maxGapDays` is the **longest hold**, not a defect: BI held 3.50% from Feb 2021 to Aug 2022.

Consumers split by what they need: the **optimizer** reads `current`; the **backtest** and the
**live tracker** read `history`.

| Export (`bi-rate.js`) | Returns |
|-----------------------|---------|
| `parseBIRateTable(html)` | all `{effective, rate, instrument, source}` rows, newest-first; `[]` if none parse |
| `fetchBIRateSeries()` | `{current, effective, history}`; **throws** on network/parse failure |
| `fetchBIRate()` | latest rate as a bare decimal; never throws (falls back) |
| `rateAsOf(history, isoDate)` | rate in effect **on or before** `isoDate` — never a later one (look-ahead guard). Flat-extends backwards before the series starts |
| `meanRateOver(history, startISO, endISO)` | time-weighted mean across a window (display only) |
| `makeRateLookup(history, constant)` | `(isoDate) => rate` with `.mode` of `'series'`/`'constant'`; no history ⇒ always `constant` |
| `perPeriodRate(annual, ppy)` | `(1+annual)^(1/ppy) − 1` |
| `mergeHistory(...lists)` | union of decision lists, newest-first. **Never drops rows.** Higher-ranked `source` wins a shared date: `bi.go.id` > `imported` > `compiled` |
| `buildArchive({cached, scraped, imported})` | the assembled archive: seed ∪ cached ∪ imported ∪ scraped |
| `archiveCoverage(history)` | `{count, first, last, current, bySource, maxGapDays, maxGapFrom, maxGapTo}` |
| `instrumentFor(isoDate)` | `BI_RATE_LEGACY` before `2016-08-19`, else `BI7DRR` |
| `BI_RATE_SEED`, `SEED_REVIEW_FROM`, `SEED_PROVENANCE` | re-exported from `bi-rate-seed.js` |

The dashboard's daily fetch uses Yahoo `chart()` (not `historical()`) to avoid errors on unsettled recent bars.

---

## 4. Public math-module API (`portfolio-app/src/math/`)

Pure functions; this is the contract the UI, the validation suite, and (for the shared helpers) the dashboard rely on. Signatures below are verified against source. For derivations and formulas see [portfolio-app/README.md](portfolio-app/README.md); for the assumptions behind the numbers see [ASSUMPTIONS.md](ASSUMPTIONS.md).

### `matrixEngine.js` — correlation, covariance, portfolio metrics

| Constant | Value |
|----------|-------|
| `SQRT_252` | √252 ≈ 15.874 |
| `VOL_LOOKBACK_DAYS` | 252 |
| `DEFAULT_VOL_HALF_LIFE` | 63 (trading days) |
| `FALLBACK_DAILY_VOL` | 0.015 |
| `MIN_CORR_OBS` | 20 (weekly obs; window auto-expands below this) |

| Function | Purpose |
|----------|---------|
| `canonicalWeeklyKey(isoDate)` | Normalize weekly bars to canonical week keys (handles odd anchors) |
| `commonPriceDates(histories)` | Intersection of canonical weeks across series |
| `alignPriceSeries(series)` | Aligned close-price rows on common weeks |
| `logReturnsFromPrices(prices)` | Log-returns, oldest → newest |
| `computeCorrelationFromDateRange(assets, startISO, endISO)` | Pearson ρ matrix → `{ matrix, labels, obs }` |
| `buildIndexedChartData(assets, benchmarkHistory, chartStartISO, chartEndISO)` | Rebased-to-100 chart rows |
| `availableHistoryRange(assets, benchmarkHistory)` / `alignedHistoryRange(assets, benchmarkHistory?)` | Union / intersection date ranges |
| `todayISO()` | Local date `YYYY-MM-DD` |
| `thetaDecayWeight(ageDays, halfLifeDays)` | `0.5^(age/halfLife)` |
| `computeThetaDecayedVol(dailyReturns, halfLifeDays?)` | Theta-decayed daily σ (default half-life 63; fallback 1.5%) |
| `resolveDailyVol(asset, halfLifeDays?)` | Computed vol, else snapshot value |
| `ledoitWolfShrinkage(S, nObs)` | Heuristic shrinkage toward scaled identity (data-driven intensity α ∈ [0,1]; not the formal Ledoit-Wolf estimator — see [ASSUMPTIONS.md](ASSUMPTIONS.md)) |
| `computeCovarianceMatrix(corrMatrix, assets, { volHalfLife, shrinkage, nObs })` | Σ from ρ and annualized σ → `{ covMatrix, ... }` |
| `augmentCovarianceMatrix(covMatrix, perAssetFactors, factorConfig)` | Adds liquidity penalty to Σ diagonal |
| `empiricalQuantile(sorted, p)` | Hyndman-Fan type 7 quantile |
| `portfolioReturn(weights, means)` / `portfolioVariance(weights, covMatrix)` | `w·μ` / `wᵀΣw` |
| `sharpeRatio(ret, risk, rf=0.0575)` / `reconcilePortfolioSharpe(portfolio, rf=0.0575)` | Sharpe |
| `computeRiskContributions(weights, covMatrix)` | Per-asset risk-contribution fractions (sum to 1) |
| `choleskyDecompose(covMatrix)` | Lower-triangular L for correlated shocks |

### `monteCarlo.js` — scenario generation & optimization

| Function | Purpose |
|----------|---------|
| `buildScenarioBank({ assets, iterations, factorConfig, covMatrix, riskFreeRate, priorMode='cap', signal='analyst', ... })` | N Monte Carlo analyst-return vectors; applies BL blend if enabled, with the equilibrium prior transformed by `applyPriorMode(priorMode)` and the views chosen by `signal` |
| `runMonteCarloSimulation({ assets, covMatrix, riskFreeRate, iterations, factorConfig, robustMode, tailPenalty, priorMode='cap', signal='analyst', onProgress=null, ... })` | **Main entry.** Returns the 4 labeled portfolios (robust ★, oracle ▲, min-var ◆, consensus ◎), efficient-frontier cloud, λ frontier, and stress results (`portfolios`, `frontierPoints`, `stressResults`, `meta`). Benchmark metrics come from `computeBenchmarkMetrics`, called separately by the UI. `priorMode` and `signal` forward to `buildScenarioBank`. `onProgress(share)` is called with the share done (0–1) after each slow solve |
| `evaluateStressScenarios(assets, weights)` | Stress tests on analyst extremes / shocks |

The page runs this in [`src/simulationWorker.js`](portfolio-app/src/simulationWorker.js), off its own thread. In: `{ bankKey, freshBank, bankInput, runInput }`. Out: `{ progress }` while it runs, then `{ rebuilt, result }` or `{ error }`. The worker keeps the scenario bank between runs and rebuilds it when `bankKey` changes.

### `blackLitterman.js` — posterior returns with analyst views

| Function | Purpose |
|----------|---------|
| `applyPriorMode(capWeights, priorMode='cap')` | Transforms the equilibrium prior weights: `cap` = identity (byte-identical), `equal` = 1/n, `shrunk` = 0.5·cap + 0.5·equal |
| `defaultDelta(covMatrix, capWeights, riskFreeRate)` | Implied risk aversion Δ from cap-weight equilibrium |
| `computeEquilibriumReturns(covMatrix, capWeights, { riskFreeRate=0.0575, delta=null })` | Prior π = r_f + Δ·Σ·w_cap (**total** returns, same space as views Q) |
| `computeViewUncertainty(assets, covMatrix, factorConfig, maxAnalysts)` | View uncertainty Ω diagonal |
| `blackLittermanPosterior({ pi, Q, omega, covMatrix, tau })` | Posterior μ_BL |
| `buildBlackLittermanContext({ ..., signal='analyst' })` | Pre-compute π, Ω for a run. `signal` picks the views: analyst targets, the past-year return, or both with equal say |
| `computePosteriorReturns(analystQ, covMatrix, blContext)` | μ_BL from one draw of analyst returns. A context built for another signal swaps in that signal's views |
| `shouldUseBlackLitterman(factorConfig)` | `isFactorModelActive(factorConfig) && factorConfig.useBlackLitterman !== false` (`useAnalystViews` is handled inside `buildBlackLittermanContext`) |

### `returnSignals.js`, `pricePrints.js` — past-year returns, vendor errors

| Export | Purpose |
|--------|---------|
| `SIGNALS` | `['analyst', 'trailing1y', 'both']`, the values `optimize.mjs --signal` takes |
| `trailingMeanReturns(assets, covMatrix)` | Each stock's past-year return as an expected annual total return; `null` under `MIN_TRAILING_OBS` = 60 daily returns. Used by the backtester and by the second live test |
| `averageViews(sources, omega)` | Merges equally trusted views: their average, with Ω divided by how many there are |
| `repairPrints(prices)` | Replaces a one-bar vendor error (a jump of more than 0.5 in log terms that the next bar undoes) with the price before it. Runs in `/api` and in the backtester's fetch |

### `qualityFactors.js` — factor scores & liquidity

| Constant | Value |
|----------|-------|
| `LIQ_PENALTY_CAP` | 0.9 (max diagonal inflation) |
| `LIQ_PENALTY_K` | 7.5 (ramp steepness) |

| Function | Purpose |
|----------|---------|
| `impliedReturnFromTarget(asset, targetPrice)` | `(target − current)/current + dividend` |
| `meanViewReturn(asset)` | Q_i from analyst mean target |
| `computeQualityFactors(assets, factorConfig)` | Per-asset factor scores, cap weights |
| `computeAutoLiquidityCaps(assets, portfolioSize, maxPositionCap=1)` | ADT-based position caps |
| `resolvePortfolioLiquidity(assets, factorConfig, maxPositionCap=1)` | Portfolio stress ratio |
| `computeFactorPreview(assets, covMatrix, factorConfig, maxPositionCap, riskFreeRate, userPositionCaps={})` | Test-run factors (used by validation) |

### `robustObjective.js` — tail-aware objective & turnover

| Constant | Value |
|----------|-------|
| `ROBUST_SUBSAMPLE_SIZE` | 1000 (paths fed to optimizer) |

| Function | Purpose |
|----------|---------|
| `makeRng(seed)` | Seeded mulberry32 RNG (used by the backtester for reproducible draws) |
| `drawCorrelatedShocks(choleskyL, nPaths, rng = Math.random)` | Cholesky-based correlated shocks (reused across λ sweep) |
| `pickEvenlySpacedIndices(total, count)` | Deterministic subsampling |
| `covDiag(covMatrix)` | Diagonal (per-asset variance) |
| `realizedSimpleReturn(mu, shock, varDiag)` | Lognormal 1-yr return with Ito correction |
| `computeRealizedPortfolioReturns(weights, scenarios, shockMatrix, sigDiag)` | Portfolio returns across paths |
| `computeTailMetrics(returns, riskFreeRate)` | CVaR₅%, tail gap, P(below r_f) |
| `buildObjectiveFn({ mode, subsampleScenarios, avgMeans, covMatrix, riskFreeRate, tailPenalty, sigmaRef, currentWeights, turnoverPenalty, realizationShocks })` | Objective for the optimizer: `(w, toBeat?) => score`. Given `toBeat`, it skips the tail work once the Sharpe ratio alone cannot beat that score |
| `computeTurnover(wTarget, wCurrent)` | One-way turnover |
| **`performance.js`** — `sharpeFromExcess(periodRets, rfPeriod, ppy)` | **Canonical ex-post Sharpe.** `mean(e)/sd(e)·√ppy` with `e_t = r_t − rf_t`. `rfPeriod` is a per-period array (dated) or scalar. Imported by the backtester; mirrored in the dashboard's `calcSharpe` |
| `excessReturns(periodRets, rfPeriod)` | `e_t = r_t − rf_t`; array or scalar `rfPeriod` |
| `buildRebalanceTrades(assets, targetWeights, currentWeights)` | Current vs. proposed trades |

### `benchmarkMetrics.js`, `returns.js`, `sectorCaps.js`, `assetSector.js`

| Function | Purpose |
|----------|---------|
| `computeBenchmarkMetrics(assets, weights, benchmarkHistory, startISO, endISO)` | IHSG beta, correlation, active risk (read-only diagnostics) |
| `dividendYield(asset)` / `hasDividend(asset)` | Dividend helpers |
| `priceUpsideDecimal(currentPrice, targetPrice)` / `totalUpsideDecimal(currentPrice, targetPrice, yieldDecimal=0)` | Upside |
| `consensusTotalUpside(asset)` / `fmtUpsidePct(decimal)` / `computeDispersion(asset)` | Consensus upside, formatting, analyst dispersion |
| `DEFAULT_SECTOR_CAP=0.80`, `MIN_SECTOR_CAP=0.05` | Sector limits |
| `resolveSectorCap`, `buildSectorCapsForSectors`, `hasBindingSectorCaps`, `computeSectorWeights`, `mergePositionCaps` | Sector/position cap logic |
| `resolveSectorFromQuoteSummary(summary)` | Industry label from Yahoo profile; fallback `'Other'` |

### Config: `factorConfig.js`, `simConfig.js`

`DEFAULT_FACTOR_CONFIG` (BL/factor model): `useFactorModel:false`, `useBlackLitterman:true`, `useCapPrior:true`, `useAnalystViews:true`, `tau:0.03`, `omegaScale:0.05`, `analystConfidence:0.7`, `dispersionOmega:0.8`, `largeCapBias:0.25`, `useLiquidityRisk:true`, `portfolioSize:0`. Helpers: `normalizeFactorConfig`, `isFactorModelActive`, `formatFactorConfigSummary`.

`DEFAULT_SIM_CONFIG`: `robustMode:'tailAware'`, `tailPenalty:0.10` (`DEFAULT_TAIL_PENALTY`), `turnoverPenalty:0`, `shrinkage:true`, `optimizerPaths:1000`, `deterministicStarts:true`.

### Tracker: `live-dashboard-portfolio/src/`

Every stream, the equal-weight basket and IHSG are priced from one table of simple daily returns, on the trading days they all share. Scoring options (`ScoringOptions` in `portfolioIndex.js`): `frequency` (`weekly` · `monthly` · `quarterly`), `net`, and `fill`: `next` fills at the first close on or after the effective date and is what the page opens on, `prior` is the original protocol and fills at the last close before it.

| Function | Purpose |
|----------|---------|
| `returnsPanel.js` · `buildReturnsPanel(assets, indexHistory, inception, tickers?)` | The shared table: dates, simple returns, index returns, trailing average daily value |
| `portfolioIndex.js` · `walkStream(portfolio, panel, inception, opts, onBar)` | Walks a stream bar by bar and reports what it held, earned and paid. The index series and the attribution both come from this one walk |
| `buildTrackerSeries(portfolio, panel, inception, opts)` | Stitched index series (base 100). Never resets on a rebalance |
| `buildIHSGSeries(panel, inception)` / `equalWeightStream(tickers, like)` | The two benchmarks |
| `seriesMetrics(series, benchmark, rfArchive, rfFallback)` | Every figure in the strategy table, from the functions below |
| `calcSharpe(dailyLogReturns, rfPeriod, dpy=252)` | `mean(e)/sd(e)·√dpy`, `e_t = (e^rp−1) − rf_t`. `rfPeriod` is a scalar or one rate per return. Mirror of `sharpeFromExcess` in `portfolio-app/src/math/performance.js`: **keep in sync** |
| `perPeriodRiskFree(dates, archive, fallbackAnnual, dpy=252)` / `rateAsOf(archive, isoDate)` | The BI-Rate in effect on each day, never a later decision. `rateAsOf` mirrors `portfolio-app/data/bi-rate.js`: **keep in sync** |
| `calcAnnualizedReturn`, `calcAnnualizedVol`, `calcMaxDrawdown`, `calcTrackingError`, `calcInfoRatio` | The other metrics |
| `forwardTest.js` · `openForwardTest(snapshot, portfolios)` → `scoreGroup(test, start, rules)` | Everything the page shows: all streams with the same start, scored under one set of rules, next to both benchmarks |
| `testsIn`, `choicesIn`, `moveToTest`, `findStream`, `verdictDate` | Which tests and setups the record holds |
| `hypothesisReadings`, `signalReadings`, `returnSteps`, `ownEvidence`, `averageEvidence` | Where each prediction stands, the index-to-result steps, and the evidence panel's numbers |
| `inference.js` · `testMean(active, opts)` / `testBest(columns, opts)` | Is it luck? Stationary bootstrap for one stream, and White's reality check for the best of many. Seeded, so a record always gives the same p-value. `opts.perYear` is the number of periods in a year: 252 days unless told otherwise |
| `attribution.js` · `buildLiveAttribution(portfolio, panel, inception, opts)` | What each stock added (Carino-linked, so it sums to the return) and its share of the risk |
| `transactionCosts.js` · `halfSpreadBps(advIDR)`, `trailingADV(…)`, `rebalanceCostVector(…)` | The backtester's cost model, copied so that this app builds from its own folder |
| `../liveRecord.js` · `packRecord` / `unpackRecord` | The two data files as one smaller file for the browser |

Check them with `node live-dashboard-portfolio/scripts/validate-tracker.mjs` (no network).

### Backtester: `backtest-portfolio/src/`

| Export | Purpose |
|--------|---------|
| `backtestEngine.js` · `runLiveStrategy(data, tickers, opts)` | One setup, for the page. Returns `{ ok, window, dates, curves, metrics, attribution, strategies, warnings }`; curves hold one value per weekly close. The walk starts once two stocks have traded for a year, and later listings join a year after they list |
| `runStrategyBacktest(data, tickers, opts)` | Every frequency, tail penalty and κ in one call, for `npm run backtest` and `npm run sweep` |
| `PRIOR_MODES`, `VIEW_MODES` | `cap · shrunk · equal · none`, and `off · analyst · sample · both · hybrid` |
| `settings.js` · `jobFor(setup, stocks, opts)` | The page's menus as one run: `options` for the engine, and a `key` two runs share exactly when their numbers would match |
| `settings.js` · `testRows(setup, stocks, hasViews)` | What the page tests against equal weight, with one run per start week in each row |
| `evidence.js` · `testLead(runs, key, side?)` | A strategy's yearly lead over equal weight, averaged over the start weeks in `runs`: `{ value, low, high, p }`, or null with too few weeks. Uses the live test's `testMean` |
| `guide.js` · `GUIDE` | Each setting's label, explanation and options, for the page's guide and tooltips |
| `backtestWorker.js` | In: `{ type: 'init', data, views }`, then `{ type: 'run', key, options, brief }`. Out: `{ key, type: 'progress' \| 'result' \| 'error', … }` |

Check the engine with `npm run validate` in `backtest-portfolio/` (made-up prices, no network).
