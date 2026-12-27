# CLAUDE.md

Orientation for Claude (and other AI agents) working in this repository. Read this first, then the topic docs linked below.

## What this repo is

A **monorepo** for an Indonesia Stock Exchange (IDX) quantitative portfolio workflow. Three apps, one direction of data flow, and one public site that shows all three:

| App | Role | Runs where |
|-----|------|------------|
| [`portfolio-app/`](portfolio-app/) | **Optimizer** — Monte Carlo + Black-Litterman + tail-aware robust optimization. Research/construction tool. Produces candidate portfolio weights. | On the site; locally for research and headless in CI |
| [`backtest-portfolio/`](backtest-portfolio/) | **Backtester** — look-ahead-free, cost-aware walk-forward evaluation of the machinery (Max-Sharpe + tail-λ variants vs min-variance / equal-weight / IHSG), **net of IDX transaction costs**, on a choice of expected-return sources (prior only, dated analyst targets, past-year return, both). Window starts **2016-08-19** (the BI7DRR instrument switch). Its generated files are local — nothing in `public/` is committed, no CI. | On the site, one setup at a time; locally for full sweeps |
| [`live-dashboard-portfolio/`](live-dashboard-portfolio/) | **Tracker** — the live walk-forward test: every committed weight, daily prices, and the page that scores them vs. IHSG and equal weight. Consumes weights appended either by hand or by the automated weekly rebalance. | On the site, as its opening page |
| [`workbench/`](workbench/) + [`api/`](api/) | **The public site** — four pages: Walk-forward (opens first), Optimizer, Backtest, Universe. Composes the three apps in place (no fork). The optimizer and the backtester run over an **editable, live-fetched ticker universe** from `/api` serverless functions instead of static snapshots. | Vercel (production) |

The backtester and the `/api` functions import `portfolio-app/src/math/` directly, and the backtest page borrows the walk-forward page's charts, controls, `labels.js` and luck test (`src/math/inference.js`). `live-dashboard-portfolio/src/` imports from no other app, so it still builds from its own folder; keep it that way. The optimizer is the source of weights; the dashboard tracks them. Weights reach the dashboard either manually (analyst copies from the Analytics tab) or via the automated weekly rebalance ([`portfolio-app/scripts/optimize.mjs`](portfolio-app/scripts/optimize.mjs) + `.github/workflows/weekly-rebalance.yml`). See [ARCHITECTURE.md](ARCHITECTURE.md).

## Commands

**`portfolio-app/`** (`package.json` scripts):
```bash
npm run dev              # predev auto-runs fetch-snapshot, then Vite dev server (port 5173)
npm run build            # fetch-snapshot && vite build
npm run fetch-snapshot   # node data/fetch-snapshot.js — rebuild ~1MB snapshot from Yahoo + BI-Rate (research universe)
npm run fetch-snapshot:forward   # same, but the PINNED forward-test universe (required before optimize.mjs)
npm run refresh-sectors  # node data/refresh-sectors.js — update sector labels only (fast, no price refetch)
npm run refresh-bi-rate  # node data/refresh-bi-rate.js — update the BI-Rate ARCHIVE (data/bi-rate.json)
                         #   …--import f.{json,csv}  fold in an operator-supplied history file
npm run capture-targets  # node scripts/capture-targets.mjs — save today's Yahoo targets for every name in
                         #   TARGET_CAPTURE_JK → data/target-history/. Yahoo only shows today's, so a week
                         #   not saved is lost; refresh-views.yml does it every Sunday.
npm run refresh-analyst-views  # new dividends → import → validate: what refresh-views.yml runs after a capture
npm run import-analyst-views  # node scripts/import-analyst-views.mjs — rebuild data/analyst-views.json
                         #   (point-in-time 12-month price targets; feeds the backtester's VIEWS= axis).
                         #   Bloomberg first: EVERY analyst-views-raw/bloomberg-12m-targets*.csv, narrowest
                         #   tier first (core 25 → lq45 → broad → former LQ45 members). After a name's last
                         #   Bloomberg row (late August 2026), Yahoo's weekly captures (view-history/ ∪
                         #   target-history/), where at least 3 analysts stand behind the target. 128 names,
                         #   each tagged with its tier. Targets count for 120 days: if the weekly job
                         #   stops, the signal falls away.
npm run verify-bi-rate   # node scripts/verify-bi-rate-seed.mjs — reconcile the compiled seed vs BI (needs network)
node scripts/validate-factors.mjs   # math regression suite — RUN AFTER ANY src/math/ CHANGE
node scripts/validate-bi-rate.mjs   # BI-Rate parser, archive merge/precedence, seed integrity, rateAsOf look-ahead guard (no network)
node scripts/validate-analyst-views.mjs  # analyst-view archive integrity + EXHAUSTIVE as-of look-ahead
                                    #   guard + staleness/Q construction — RUN AFTER ANY analyst-views change (no network)
```

**`backtest-portfolio/`**:
```bash
npm run fetch            # node scripts/fetch-backtest-history.mjs — full daily+weekly history + liquidity + shares-out
npm run fetch-if-stale   # …but skips when the file already covers the last completed session
npm run backtest         # node scripts/run-strategy-backtest.mjs — precompute tail-aware variants × frequency × κ-sweep → public/backtest-results.json
UNIVERSE=BBCA,BBRI,… npm run backtest   # …over an EXPLICIT universe instead of the listing-cutoff default
WINDOW_START=none npm run backtest      # …over the full spliced history instead of from the 2016-08-19 switch
PRIOR=none npm run backtest             # …with NO Black-Litterman prior: plain Markowitz on a trailing
                                        #   sample-mean μ (also PRIOR=shrunk|equal; default cap). Per-prior outfile.
VIEWS=hybrid npm run backtest           # …with the ANALYST SIGNAL on: point-in-time 12-month consensus
                                        #   targets where the archive covers a name, trailing 1-year sample
                                        #   mean everywhere else, so μ always exists. Also VIEWS=analyst
                                        #   (uncovered names stay at the prior) | sample | both (the two
                                        #   with equal say) | off (default).
                                        #   Needs portfolio-app/data/analyst-views.json. Per-view outfile.
TAU=0.10 VIEWS=hybrid npm run backtest  # …BL knobs: TAU, OMEGA_SCALE, ANALYST_CONF, DISP_OMEGA, STALE_DAYS
npm run sweep            # node scripts/sweep-configs.mjs — CONFIG SEARCH for a stock selection.
UNIVERSE=BBCA,… npm run sweep           #   Sweeps PRIOR × VIEWS × TAU (λ/κ/frequency come free
                                        #   inside each run), ranks OUT-OF-SAMPLE (train on the
                                        #   first 60% of the walk, report the held-out rest), and
                                        #   prints the settings to carry back into optimizer-config
                                        #   .json / optimize.mjs. Σ is built once per frequency and
                                        #   shared across configs (riskCache) — roughly halves it.
npm run validate         # node scripts/validate-engine.mjs — look-ahead, costs, calendars, late listings, index
                         #   members, the test against equal weight, the page's settings guide. RUN AFTER ANY
                         #   src/{backtestEngine,evidence,settings,guide}.js or portfolio-app/src/math/ CHANGE (no network)
npm run survivorship     # node scripts/survivorship.mjs — the same walk on today's LQ45 members and on the
                         #   members as they were, each tested against equal weight, over all 13 start weeks
                         #   → src/survivorship.json (committed; the page shows it). About 2 minutes
npm run dev              # predev refreshes the BI-Rate archive + price history, then Vite (port 5174).
                         #   NOTHING in public/ is committed — the Regenerate button in the Reference
                         #   panel rebuilds the precompute over the current universe selection.
```

**`live-dashboard-portfolio/`**:
```bash
npm run dev              # Vite dev server
npm run build            # vite build → dist/
npm run fetch-snapshot   # node scripts/fetch-daily-snapshot.mjs — lean daily snapshot (incl. dollarVol; CI runs this)
node scripts/init-portfolios-matrix.mjs   # (re)init the EMPTY 300-stream matrix skeleton (refuses if seeded)
node scripts/add-kappa-streams.mjs        # additively add the κ>0 skeletons to a seeded portfolios.json
node scripts/backseed-kappa.mjs           # one-shot: seed κ>0 history for existing effective dates
node scripts/merge-rebalances.mjs <emit…> # assemble per-config emits → portfolios.json + κ-expand (cron merge step)
node scripts/sync-risk-free-rate.mjs      # push the cached BI-Rate into portfolios.json (weekday cron step)
node scripts/validate-tracker.mjs         # scoring, attribution, statistics, and the record itself — RUN AFTER ANY
                                          #   src/math/ or merge-step change (no network)
```

**Forward-test matrix (optimizer side):** `portfolio-app/scripts/optimize.mjs` is BL-capable per run via flags — `--methodology pert|bl`, `--prior-mode cap|shrunk|equal`, `--tau <n>`, `--emit <file>` — and tags emitted (κ=0) stream ids `<base>@<configTag>`. The config **default is still legacy PERT** (`optimizer-config.json → factorConfig.useFactorModel:false`). Two more flags, `--signal analyst|trailing1y|both` and `--max-weight <f>`, belong to the **second test** (54 streams, 9 configs, its own CI job, due to start 2026-12-27; [FORWARD-TEST.md](FORWARD-TEST.md#second-test-where-should-expected-returns-come-from)) and need a snapshot from `npm run fetch-snapshot:forward -- --monday-weeks`. Seed the full 10-config matrix locally with `portfolio-app/scripts/seed-forward-matrix.mjs` (sequential, resumable). The **κ axis** {0,0.1,0.25,0.5,0.75} is NOT an optimize.mjs flag — κ>0 streams (`-k<KK>`) are derived downstream by `merge-rebalances.mjs` as a post-hoc blend toward drift (mirrors the backtester's `blendTowardDrift`). See [FORWARD-TEST.md](FORWARD-TEST.md).

**`workbench/`** (the public site — needs no snapshot; prices come from `/api`, the live record from `/live-record.json`):
```bash
npm install && npm install --prefix workbench   # root holds /api deps + React/recharts (shared)
npm run dev --prefix workbench                  # Vite on :5176, /api served by dev middleware
npm run build --prefix workbench                # vite build → workbench/dist
npm run share-image --prefix workbench          # redraw public/og.png, the picture a shared link shows. Its numbers
                                                #   are frozen when drawn: rerun before sharing (needs Chrome)
```

**Automated (root `.github/workflows/`):** `refresh-dashboard.yml` (daily lean snapshot), `refresh-bi-rate.yml` (**weekday BI-Rate archive update** → `bi-rate.json` + `portfolios.json` — exists **for the live forward test only**; the optimizer and backtest read the archive at `npm run dev` and need no cron), `refresh-views.yml` (Sundays: the live test's analyst-view capture → `view-history/`, then Yahoo's targets for every backtest name → `target-history/`, `dividends.json`, `analyst-views.json`), `weekly-rebalance.yml` (weekly rebalance as a **parallel config matrix** over all 10 configs — `optimize.mjs --emit` per config → `merge-rebalances.mjs` appends κ=0 rows and κ-expands to 300 streams → **auto-commits to `main`**, no PR; a separate `second-test` job feeds the same merge and cannot block it). **The backtest has no workflow of its own** — it is a local research tool: `npm run dev` refetches prices and the Regenerate button rebuilds the precompute, so apart from the targets above nothing about it is committed or CI-built.

**Ticker universe — two lists, one file** ([`portfolio-app/data/universe.js`](portfolio-app/data/universe.js), `.JK` suffix):

| Export | Role | Read by | Takes effect |
|--------|------|---------|--------------|
| `UNIVERSE_JK` | **Research** universe — edit freely | optimizer app and backtester run on their own (not the public site) | Next `npm run dev` in either app — `portfolio-app`'s predev always refetches; `backtest-portfolio`'s `fetch-if-stale` refetches because the ticker set changed |
| `FORWARD_TEST_UNIVERSE_JK` | **Pinned production** universe (25 names, frozen) | `optimize.mjs`, dashboard fetch, `fetch-snapshot.js --forward-test`, and the public site as its default list | Only by deliberately editing the frozen list |

The same file also carries the **universe tiers** the analyst-view archive spans — `CORE_TIER_JK` (25, frozen; *not* `UNIVERSE_JK`, which is now the 36-name holdings book), `LQ45_ADDITIONS_JK` (25), `BROAD_ADDITIONS_JK` (36), their union `EXTENDED_UNIVERSE_JK` (86), `HISTORICAL_MEMBERS_JK` (40 former LQ45 members, for point-in-time backtests only), plus `tierOf()` / `tierAtMost()`. These are **labels, not fetch lists**: nothing prices them automatically. They exist so a backtest, a sweep, or the workbench can opt into a wider opportunity set (`UNIVERSE=… npm run backtest`) and so every archived name says where it came from. The exception is `TARGET_CAPTURE_JK` (130: all of the above plus `UNIVERSE_JK`), which *is* fetched: it is what the weekly Yahoo targets and the dividend record cover. See [API.md](API.md#3b-analyst-viewsjson--the-point-in-time-target-archive-backtest-μ-signal).

**Editing `UNIVERSE_JK` never moves the live forward test.** `optimize.mjs` drops snapshot names outside the pinned list and *aborts* if a pinned name is missing; the dashboard fetch prices the pinned list ∪ any ticker still held in `portfolios.json`. Changing the pinned list starts a new experiment — see [FORWARD-TEST.md](FORWARD-TEST.md#changing-the-pinned-universe). Use `npm run fetch-snapshot:forward` for any snapshot feeding the forward test (both CI workflows do). See the [`add-ticker`](.claude/skills/add-ticker/SKILL.md) skill.

## Golden rules

1. **Pure JavaScript, no TypeScript.** Files are `.js` / `.jsx` / `.mjs`. Don't introduce `.ts`.
2. **`src/math/` modules must stay pure** — no React, no I/O, no DOM. They take data, return data. This is what makes them testable by `validate-factors.mjs` and reusable across the apps (the backtester imports them directly from `portfolio-app/src/math/`).
3. **Run the validation suite after editing any `src/math/` file:** `cd portfolio-app && node scripts/validate-factors.mjs`. It exercises legacy vs. tail-aware modes, the factor model, shrinkage, and stress outputs.
4. **Never hand-edit `live-market-snapshot.json`** in either app — it is generated by a fetch script. To change it, change the fetch script or the ticker list and re-run.
4b. **The workbench's ticker edits are session-local and do NOT change the repo.** The workbench opens on `FORWARD_TEST_UNIVERSE_JK`, so its optimizer and backtest are about the stocks the live test holds. It only reads that list: edits live in `localStorage` and can't reach the live forward test or the weekly rebalance. To change either canonical list, use the [`add-ticker`](.claude/skills/add-ticker/SKILL.md) skill.
4c. **`api/_lib/yahoo.mjs` deliberately duplicates the two CLI fetch scripts' conventions** rather than being imported by them — those scripts feed the committed snapshot, the write-once `view-history/` captures, and four CI workflows. Change a convention in one place and mirror it in the others.
5. **`portfolios.json` is the one manually-maintained data file.** It is append-only: add new dated `rebalances[]` entries, never overwrite history. Weights are fractions that must sum to ~1.00. See [API.md](API.md#2-portfoliosjson).
6. **Don't trust a number without reading [ASSUMPTIONS.md](ASSUMPTIONS.md).** The model bakes in IDX-specific calibration (analyst optimism, BI-Rate, annualization conventions).

## Conventions

- **Annualization:** daily σ × √252, weekly σ × √52, 252 trading days/year (`SQRT_252` in `matrixEngine.js`).
- **Risk-free rate:** Bank Indonesia BI-Rate. The single source of truth is the **archive** [`portfolio-app/data/bi-rate.json`](portfolio-app/data/bi-rate.json) — assembled by `refresh-bi-rate.js` from [`bi-rate-seed.js`](portfolio-app/data/bi-rate-seed.js) (compiled history back to 2011) ∪ rows already archived ∪ a live scrape, with pure lookups in [`bi-rate.js`](portfolio-app/data/bi-rate.js). **Only `refresh-bi-rate.js` scrapes; everything else reads the archive** (→ `BI_RATE_FALLBACK` **5.75%**). Union, never replace; `bi.go.id` > `imported` > `compiled` on a shared date.
  - Optimizer reads **`current` only** (no time dimension). Backtest and live tracker read the **dated `history`** (`rateAsOf`) so each step is scored at the rate in effect then — never today's.
  - **Two caveats before citing a number:** rows tagged `source: "compiled"` were compiled from public record, not scraped — run `npm run verify-bi-rate` to reconcile. And the **2016-08-19** BI-Rate → BI7DRR switch puts a real ~125 bp step in the series that is an instrument change, not a policy move. See [ASSUMPTIONS.md](ASSUMPTIONS.md#risk-free-rate).
- **Ex-post Sharpe:** `mean(e_t)/sd(e_t) × √ppy` on per-period excess returns (`performance.js`), *not* `(annReturn − r_f)/annVol`. The displayed annualized return stays geometric, so Sharpe does not reconstruct from the displayed columns.
- **Tickers:** Yahoo is *queried* with the `.JK` suffix (`BBCA.JK`); both snapshots, `portfolios.json`, and the dashboard store the bare symbol (`BBCA`) — the fetch scripts strip the suffix.
- **Currency:** all monetary values are IDR.
- **Benchmark:** IHSG = Jakarta Composite Index, Yahoo ticker `^JKSE`.

## Where things live

| Topic | Doc |
|-------|-----|
| Data + module contracts (snapshot schema, `portfolios.json`, math API) | [API.md](API.md) |
| Modeling assumptions & limitations | [ASSUMPTIONS.md](ASSUMPTIONS.md) |
| Monorepo structure, data flow, deployment, CI | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Quant + IDX terminology | [GLOSSARY.md](GLOSSARY.md) |
| Forward-test protocol (methodology matrix, rebalance cron) | [FORWARD-TEST.md](FORWARD-TEST.md) |
| Dev setup & contribution rules | [CONTRIBUTING.md](CONTRIBUTING.md) |
| **Deep math walkthrough (authoritative)** | [portfolio-app/README.md](portfolio-app/README.md) |
| **Prescriptive tuning (what values to set)** | [portfolio-app/CALIBRATION.md](portfolio-app/CALIBRATION.md) |
| Dashboard deploy & rebalance workflow | [live-dashboard-portfolio/README.md](live-dashboard-portfolio/README.md) |
| Workbench (unified site) — API, universe editing, deploy | [workbench/README.md](workbench/README.md) |

## Agents & skills

This repo ships subagents and skills under [`.claude/`](.claude/). Reach for them at the matching point in a task rather than working from scratch.

**Agents** (`.claude/agents/`) — delegate a review to one of these:

| Agent | Use when |
|-------|----------|
| [`quant-math-reviewer`](.claude/agents/quant-math-reviewer.md) | You changed anything under `portfolio-app/src/math/`. It runs `validate-factors.mjs` and checks the math against [ASSUMPTIONS.md](ASSUMPTIONS.md). **Prefer this over `code-reviewer` for math.** |
| [`code-reviewer`](.claude/agents/code-reviewer.md) | You changed non-math app code (components, scripts, config) and want a correctness/idiom pass. |
| [`data-pipeline-checker`](.claude/agents/data-pipeline-checker.md) | You touched a fetch script, the snapshot shape, or `portfolios.json` — validates schema + the cross-app data contract. |
| [`docs-maintainer`](.claude/agents/docs-maintainer.md) | You changed a formula, a config default, a signature, or a script name — sweeps the root docs back into sync. |

**Skills** (`.claude/skills/`) — invoke for these recurring tasks:

| Skill | Use when |
|-------|----------|
| [`validate-quant-math`](.claude/skills/validate-quant-math/SKILL.md) | After editing `src/math/`: run and interpret the regression suite. |
| [`refresh-snapshot`](.claude/skills/refresh-snapshot/SKILL.md) | Prices/targets are stale, or you changed the ticker list — rebuild + validate the right snapshot. |
| [`rebalance-portfolio`](.claude/skills/rebalance-portfolio/SKILL.md) | Moving chosen weights from the optimizer into `portfolios.json` (the optimizer→dashboard handoff). |
| [`add-ticker`](.claude/skills/add-ticker/SKILL.md) | Adding/removing an IDX ticker across the fetch list, snapshot, and downstream caps. |
