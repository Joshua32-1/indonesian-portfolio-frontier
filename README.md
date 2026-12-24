# Indonesian Portfolio Monorepo

**Live site: [indonesian-portfolio-frontier.vercel.app](https://indonesian-portfolio-frontier.vercel.app)**

Can an optimizer beat the Indonesian stock market? A weekly job builds portfolios of Jakarta-listed stocks and commits the weights to this repo, and a daily one brings in prices to score them against the IHSG index, after trading costs. One site shows all of it:

| Page | What it answers |
|------|-----------------|
| **Walk-forward** (opening page) | How has the live test done since 30 June 2026, and could the result be luck? |
| **Optimizer** | What would the model hold today, and why? |
| **Backtest** | How would it have done since 2016, and how much of that is hindsight? |
| **Universe** | Which stocks do the two tools run on? Editable, live from Yahoo Finance, and kept in your browser. |

| Directory | Purpose |
|-----------|---------|
| [`workbench/`](workbench/) + [`api/`](api/) | The site: the three apps below behind one nav, plus the functions that fetch prices. Deploy to **Vercel** with Root Directory = **repository root**. |
| [`live-dashboard-portfolio/`](live-dashboard-portfolio/) | The live test: its weights, its daily prices, and the walk-forward page. |
| [`portfolio-app/`](portfolio-app/) | The optimizer (Monte Carlo, Black-Litterman, tail-aware), in the browser and headless for the weekly run. |
| [`backtest-portfolio/`](backtest-portfolio/) | The backtester: look-ahead-free, net of Indonesian trading costs, on a choice of expected-return sources. Nothing it generates is committed. |

## Quick start

**The whole site (local, :5176):**
```bash
npm install && npm install --prefix workbench && npm run dev --prefix workbench
```
Needs no snapshot: the tools fetch prices through `/api`, which Vite serves in dev from the same handlers Vercel runs in production.

Each app also runs on its own:

```bash
cd portfolio-app && npm install && npm run dev            # optimizer, :5173
cd backtest-portfolio && npm install && npm run dev       # backtester, :5174
cd live-dashboard-portfolio && npm install && npm run dev # walk-forward page
```

**Refresh optimizer data:** `cd portfolio-app && npm run fetch-snapshot` (rebuilds the rich snapshot from Yahoo Finance + BI-Rate).

**Refresh dashboard data:** the dashboard maintains its own lean daily snapshot via `cd live-dashboard-portfolio && npm run fetch-snapshot`. This runs automatically on weekdays via CI ([`.github/workflows/refresh-dashboard.yml`](.github/workflows/refresh-dashboard.yml)) — you rarely need to run it by hand.

Weights reach the dashboard's `portfolios.json` either **by hand** (copy from the optimizer's Analytics tab) or **automatically** via the weekly rebalance Action ([`.github/workflows/weekly-rebalance.yml`](.github/workflows/weekly-rebalance.yml) → `portfolio-app/scripts/optimize.mjs`). See [`live-dashboard-portfolio/README.md`](live-dashboard-portfolio/README.md) for the rebalance workflow and [`workbench/README.md`](workbench/README.md) for deploying.

## Documentation

| Doc | What it covers |
|-----|----------------|
| [CLAUDE.md](CLAUDE.md) | Start here — repo map, commands, golden rules (for humans and AI agents). |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Monorepo structure, data flow across the apps (optimizer · backtester · dashboard), deployment & CI. |
| [API.md](API.md) | Data contracts (snapshot schema, `portfolios.json`) and the `src/math/` public API. |
| [ASSUMPTIONS.md](ASSUMPTIONS.md) | Modeling assumptions and limitations baked into every result. |
| [GLOSSARY.md](GLOSSARY.md) | Quant + IDX terminology. |
| [FORWARD-TEST.md](FORWARD-TEST.md) | Out-of-sample protocol — the methodology matrix, rebalance cron, hypotheses. |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Dev setup, math-purity rules, validation, rebalance procedure. |
| [portfolio-app/README.md](portfolio-app/README.md) | Deep math walkthrough (authoritative). |
| [portfolio-app/CALIBRATION.md](portfolio-app/CALIBRATION.md) | Prescriptive tuning — what values to set for a given universe. |

This repo also ships Claude Code agents and skills under [`.claude/`](.claude/) (e.g. a `quant-math-reviewer` agent and a `rebalance-portfolio` skill) — see [CLAUDE.md](CLAUDE.md#agents--skills).
