# Vercel setup — live-dashboard-portfolio

> The public site is now all four pages in one project, built from the **repo root**: see [workbench/README.md](../workbench/README.md#deploying). This guide is for hosting the walk-forward page alone.

Repo: `Joshua32-1/indonesian-portfolio-frontier`.

---

## Option A — GitHub import (recommended)

### 1. Sign in to Vercel

1. Open [https://vercel.com](https://vercel.com) and sign in (GitHub login is easiest).

### 2. Import the repo

1. Click **Add New…** → **Project**.
2. Find **indonesian-portfolio-frontier** → **Import**.

### 3. Monorepo root directory (required)

On the **Configure Project** screen:

| Setting | Value |
|---------|--------|
| **Root Directory** | Click **Edit** → select or type `live-dashboard-portfolio` |
| **Framework Preset** | Vite (auto-detected after root is set) |
| **Build Command** | `npm run build` |
| **Output Directory** | `dist` |
| **Install Command** | `npm ci` |

Leave **Environment Variables** empty.

### 4. Deploy

1. Click **Deploy**.
2. Wait ~1–2 minutes. You get a URL like `https://indonesian-portfolio-frontier-xxx.vercel.app`.

### 5. Verify the live site

Open the URL. You should see:

- The heading **Can an optimizer beat the Indonesian stock market?**
- The return so far next to IHSG and equal weight, then the chart

If you see “The live record could not be loaded”, check the browser Network tab for `live-market-snapshot.json` and `portfolios.json` (both should return 200).

### 6. Auto-deploy on push

Default: every push to `main` that touches the project triggers a new deploy.

Price-only updates: GitHub Action `.github/workflows/refresh-dashboard.yml` runs `npm run fetch-snapshot` inside `live-dashboard-portfolio` at 18:00 WIB on weekdays, commits the updated snapshot, and Vercel rebuilds automatically.

Weight updates: commit `data/portfolios.json` yourself → Vercel rebuilds.

### 7. Enable GitHub Actions (for daily prices)

1. GitHub repo → **Settings** → **Actions** → **General**.
2. Allow actions and workflow read/write.
3. **Actions** tab → run **Refresh Dashboard Snapshot** once manually to test.
4. The fetch script is self-contained in `live-dashboard-portfolio` — it no longer copies from `portfolio-app`.

---

## Option B — Vercel CLI

```bash
cd live-dashboard-portfolio
npx vercel login          # browser login once
npx vercel link           # link to your Vercel team/account
npx vercel --prod         # production deploy
```

For a monorepo, when linking, set the project root to this folder (not the repo root).

---

## Custom domain (optional)

1. Vercel project → **Settings** → **Domains**.
2. Add your domain and follow DNS instructions.

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| Builds from repo root, 404 on site | Set **Root Directory** = `live-dashboard-portfolio` |
| `npm run build` fails | Run `npm ci && npm run build` locally in `live-dashboard-portfolio` |
| Chart empty / short history | Set earlier `inception` in `data/portfolios.json` |
| All portfolio lines identical | Replace placeholder equal weights with optimizer weights |
| No new prices | Check GitHub Action runs; or run `npm run fetch-snapshot` locally in `live-dashboard-portfolio` and push |
| Chart empty near inception | Yahoo lags 1–2 sessions on adj close; wait for next nightly run or fetch manually |

---

## What not to deploy

Do **not** point Vercel at `portfolio-app/` or `backtest-portfolio/`: on their own they need files that are generated locally. The repo root is fine, and deploys all four pages.
