# The public site

All three apps on **one deployed site**, in four pages: **Walk-forward** (the live test, and the
opening page), **Optimizer**, **Backtest** and **Universe**. The last three work on an **editable
ticker universe** fetched live from Yahoo Finance.

```bash
npm install && npm install --prefix workbench
npm run dev --prefix workbench                  # :5176
```

**Where the dependencies live.** `react`, `react-dom` and `recharts` are declared in the
**repo-root** `package.json`, not here. This app bundles source from `portfolio-app/`,
`backtest-portfolio/` and `live-dashboard-portfolio/`, which have no `node_modules` on a clean checkout — their bare
imports resolve by walking up to the root. Declaring the same packages in
`workbench/package.json` would give workbench files a second copy that sibling files don't
see: two Reacts in one bundle, i.e. `Invalid hook call` at runtime. `resolve.dedupe` in
`vite.config.js` pins them to one copy even on a dev box that has all four `node_modules`
installed.

No snapshot needed — the app fetches whatever universe you give it through `/api`, which
the Vite dev server mounts from the same handler files Vercel runs in production.

## What it is (and isn't)

This app **composes** the three existing apps; it does not fork them.
[`src/Shell.jsx`](src/Shell.jsx) imports each app's `src/App.jsx` in place and passes it its
data as props. All three still run standalone against their own files:

| | Standalone | On this site |
|---|---|---|
| Walk-forward | fetches `/live-market-snapshot.json` and `/portfolios.json` | receives `snapshot` and `portfolios` from `/live-record.json` |
| Optimizer (`:5173`) | fetches `/live-market-snapshot.json` | receives a `snapshot` prop |
| Backtester (`:5174`) | fetches `/backtest-history.json` | receives a `history` prop, and dated analyst targets from `/api/views` |

The opening page needs only `/live-record.json`: the live test's two data files, packed into one by
`vite.config.js` at build time (served fresh in dev). The other pages' code and data load when one
of them is first opened. Pages live in the address (`#walk-forward`, `#optimizer`, `#backtest`,
`#universe`), so each can be linked to.

Because [`src/universe/marketDataClient.js`](src/universe/marketDataClient.js) rebuilds
those **exact JSON contracts** from the API payloads, no engine's math changed.

## Editing the universe

The Universe page edits the ticker list the optimizer and the backtest run on. The live test keeps
its own. Edits are **local to the browser**
(`localStorage`) and never touch the repo.

The default comes from `UNIVERSE_JK` in
[`portfolio-app/data/universe.js`](../portfolio-app/data/universe.js) — the **research**
list, which that file says to "edit freely". The workbench never reads or writes
`FORWARD_TEST_UNIVERSE_JK`, the pinned list the live forward test and the weekly rebalance
run on: changing the opportunity set mid-flight would confound all 300 tracked streams at
once. To change either canonical list, use the
[`add-ticker`](../.claude/skills/add-ticker/SKILL.md) skill.

Adding a name calls `/api/resolve` to validate it, then `/api/ticker` for its history.
Payloads are memoised per symbol, so **removing a ticker costs zero requests and adding
one costs exactly one** — the rest of the universe is reused.

The backtester's Reference panel is **left out on this site**. It shows results precomputed on
one machine for one stock list, and here the list is editable. Run `backtest-portfolio/` on its
own to use it.

## The API (`../api/`)

| Route | Returns |
|---|---|
| `GET /api/ticker?symbol=BBCA.JK` | One name: weekly + full daily bars (with `dollarVol`), θ-decay vol, analyst targets, sector, shares out |
| `GET /api/benchmark` | IHSG (`^JKSE`) weekly |
| `GET /api/rf` | The BI-Rate archive — `current` **and** the dated `history` |
| `GET /api/views?tickers=BBCA,TLKM&from=2015-08-01` | Dated 12-month analyst targets for the backtest, for those names, from `from` on (plus the 26 before it, which the quality check reads) |
| `GET /api/resolve?symbol=VKTR` | Cheap existence/name/sector check for the Add-ticker input |

One name is ~800 ms and ~130 KB, so a 25-name universe loads in ~5 s at concurrency 5.
Responses carry `s-maxage=3600, stale-while-revalidate=3600`: on a **public** deployment
the edge cache — not Yahoo — serves repeat visits, and nobody is ever handed data more
than two hours old. Every page says how far its data goes.

**On "why is this not today's price?"** Yahoo publishes only *settled* bars, so the newest
daily close is normally the **previous** IDX session.

The backtest window tracks the data automatically: the rebalance grid is anchored at the
**newest bar** and steps backwards, so every frequency ends on the most recent week all
included names have a price for. (It used to anchor at the first bar and step forward,
which silently dropped up to 12 weeks off the end at quarterly.) The cost is that the grid
shifts by a bar each week, so two runs a week apart are not directly comparable — see
`rebalanceGrid()` in `backtest-portfolio/src/backtestEngine.js`.

`/api/rf` **reads `portfolio-app/data/bi-rate.json`; it does not scrape BI.** That archive
is the single file every app resolves r_f from, and `refresh-bi-rate.js` is the only thing
that talks to bi.go.id. It returns the whole `history` because the backtest engine scores
each rebalance at the rate in effect on that date — drop the series and it silently
degrades to a constant r_f.

`api/_lib/yahoo.mjs` intentionally **duplicates** the conventions of
`portfolio-app/data/fetch-snapshot.js` and
`backtest-portfolio/scripts/fetch-backtest-history.mjs` rather than being imported by
them: those scripts feed the committed snapshot, the write-once `view-history/` captures,
and four CI workflows. Change a convention in one and mirror it in the others.

## Deploying

New Vercel project on this repo with **Root Directory = repository root** (not a
subdirectory — `workbench/` imports from both sibling app directories, and `/api` must sit
at the root for Vercel to discover it). Everything else is in
[`../vercel.json`](../vercel.json).

Every push to `main` redeploys, including the automated ones: daily prices and weekly weights
reach the opening page because the build packs them into `/live-record.json`.

**Before sharing the link**, redraw the preview picture that LinkedIn and others show. It is a
static file with its date on it, and does not update itself:

```bash
npm run share-image --prefix workbench          # writes public/og.png; needs Google Chrome
```

`live-dashboard-portfolio/` can still be deployed as a project of its own, with the walk-forward
page alone.
