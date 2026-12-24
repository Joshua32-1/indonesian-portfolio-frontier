# Walk-forward test — the live record and its page

The opening page of the [public site](../workbench/), which also runs on its own from this folder. It shows the **indexed performance** of a **methodology matrix × κ** (300 streams = 10 configs × 6 variants × 5 κ) against IHSG and an equal-weight basket, whether the lead could be luck, what was predicted before the start, where the return came from, and what each strategy holds. The 6 variants are Max Sharpe, Min Variance, Tail λ=0.10/0.20/0.35/0.50; the 10 configs are `pert` (legacy PERT) + Black-Litterman × prior{cap,shrunk,equal} × τ{0.01,0.03,0.10}; κ ∈ {0,0.1,0.25,0.5,0.75} is a post-hoc turnover penalty. A [second test](../FORWARD-TEST.md#second-test-where-should-expected-returns-come-from) of 54 streams joins them on its first complete weekly run, and the page then gets a **Test** selector.

**Strategy / Model / Prior / τ / κ** pick one stream. **Rebalance / Returns / Trades fill at** set how every stream is scored; they are **derived in-browser** (not stored). Trades fill at the next close by default, which someone could really have traded; the original protocol, the last close before the effective date, is one click away. Returns after costs use a liquidity-aware trailing-63 ADV model (`src/math/transactionCosts.js`) fed by the snapshot's `dollarVol`.

## Stack

- Vite + React (static SPA — no backend)
- Recharts for charting
- Data: `data/live-market-snapshot.json` (auto-refreshed by CI) + `data/portfolios.json` (you maintain)

---

## Vercel deploy

The public site is the whole repo in one project; see [workbench/README.md](../workbench/README.md#deploying). To host this page alone:

1. Push this repo to GitHub.
2. Create a new Vercel project → **Import** → select this repo.
3. Set **Root Directory** to `live-dashboard-portfolio`.
4. **Build command:** `npm run build`  **Output directory:** `dist`  **Install:** `npm ci`
5. Deploy — done. No environment variables needed.

---

## Weekly workflow

Rebalances are normally **automated** — the weekly `weekly-rebalance.yml` Action runs the optimizer per config (all 10, `optimize.mjs --emit`), then `merge-rebalances.mjs` assembles the κ=0 streams **and synthesizes the κ>0 (`-k<KK>`) variants** (post-hoc blend toward drift), and **commits directly to `main`** — the push auto-redeploys this dashboard (no PR gate; the merge script fails the job rather than pushing malformed weights). See [FORWARD-TEST.md](../FORWARD-TEST.md).

### Manual append (per stream)

Manual appends target the **κ=0** streams only; κ>0 rows are derived by `merge-rebalances.mjs`. To append by hand, add a rebalance row to the matching κ=0 **stream** (`<base>@<configTag>`) — do NOT overwrite old rows:

```json
{
  "effective": "2026-07-01",
  "weights": { "BBCA": 0.15, "BBRI": 0.12, "...": 0.0 }
}
```

Then update `"updated"` at the top of `portfolios.json`, commit, and push → Vercel auto-redeploys.

> Weights are **fractions** (0.15 = 15%). All weights in a rebalance entry must sum to approximately 1.00. The TOTAL row in the dashboard turns red if the sum is off.

---

## Price refresh (automatic)

A GitHub Action (`.github/workflows/refresh-dashboard.yml`) runs on weekdays at 11:00 UTC (18:00 WIB — after IDX close) to:

1. Run `npm run fetch-snapshot` inside `live-dashboard-portfolio`.
2. Commit and push the updated snapshot if changed → Vercel redeploys.

The fetch script is self-contained in this folder. It uses `yahoo-finance2` `chart()` (not `historical()`) to avoid errors on unsettled recent bars, and drops any bar where `adjclose` is null. Yahoo typically lags 1–2 trading sessions before finalized adj closes are available. Each bar also carries **`dollarVol`** (raw close × volume, IDR) for the trading-cost model and **`close`** (without dividends) for the step that shows how much of the lead is dividends.

**It is all or nothing.** Every series gets three tries; if any is still missing, nothing is written and the job fails. A file without one stock would price it as idle cash and change every published return.

To run locally:

```bash
cd live-dashboard-portfolio
npm run fetch-snapshot
npm run dev
```

After any change under `src/math/` or to the merge step, run the checks (no network):

```bash
node scripts/validate-tracker.mjs
```

---

## Stitched history

The chart **never resets** when you add a new rebalance. The index compounds continuously from `inception`:

- Each daily bar: `index_t = index_{t-1} × (1 + Σ w_i(t) · r_i,t − cost_t)`, with **simple** daily returns
- `w_i(t)` = what the stream holds going into the bar. Under the default fill it takes a new row's weights at the first close on or after `effective`, then drifts with prices
- Weekends and IDX holidays have no bar — the next trading day's return spans the full gap
- Adding a new `effective` row only changes the **future slope** of the line; past values are identical

---

## Matrix skeleton

The 300-stream skeleton (10 configs × 6 variants × 5 κ) is generated by [`scripts/init-portfolios-matrix.mjs`](scripts/init-portfolios-matrix.mjs) (it refuses to run once any stream has rebalance rows, so it never wipes seeded weights). The axes live in [`scripts/lib/kappaExpand.mjs`](scripts/lib/kappaExpand.mjs). To add the κ>0 streams to an **already-seeded** file without wiping history, use [`scripts/add-kappa-streams.mjs`](scripts/add-kappa-streams.mjs) (additive) then [`scripts/backseed-kappa.mjs`](scripts/backseed-kappa.mjs) (one-shot history seed). Don't add/remove streams by hand mid-test. Names and colours are keyed by the stream **base** id in `src/labels.js` (priors and κ variants share a base colour).

---

## `portfolios.json` format

```json
{
  "inception": "2026-06-30",
  "updated": "2026-06-30",
  "riskFreeRate": 0.0575,
  "portfolios": [
    {
      "id": "max-sharpe@bl-cap-t03",
      "base": "max-sharpe",
      "methodology": "bl",
      "prior": "cap",
      "tau": 0.03,
      "kappa": 0,
      "label": "Max Sharpe (Consensus)",
      "rebalances": [
        { "effective": "2026-06-30", "weights": { "BBCA": 0.14, "...": 0.0 } },
        { "effective": "2026-07-07", "weights": { "BBCA": 0.12, "...": 0.0 } }
      ]
    }
  ]
}
```

Stream `id` is `<base>@<configTag>` for κ=0 (unchanged) or `<base>@<configTag>-k<KK>` for κ>0 (`KK = round(κ·100)`); configTag = `pert` or `bl-<prior>-t<NN>` (`NN = round(τ·100)`). For `pert`, `prior` and `tau` are `null`; `kappa` ∈ {0,0.1,0.25,0.5,0.75} (absent ⇒ 0 on the pre-κ streams). Tickers must match exactly those in `live-market-snapshot.json` assets (e.g. `BBCA`, not `BBCA.JK`). See [API.md](../API.md#2-portfoliosjson) for the full contract.
