import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, statSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { packRecord } from '../live-dashboard-portfolio/src/liveRecord.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const API_DIR = join(__dirname, '..', 'api');
const LIVE_DATA_DIR = join(__dirname, '..', 'live-dashboard-portfolio', 'data');

/** Link previews need absolute addresses. Vercel names the production domain at build time. */
const SITE_URL = `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL ?? 'indonesian-portfolio-frontier.vercel.app'}`;

/**
 * Mounts the real ../api/*.mjs handlers on the Vite dev server so `npm run dev`
 * exercises production code paths without the Vercel CLI. Vercel Node functions use
 * the Node (req, res) signature, so this is a thin Connect adapter.
 *
 * Files starting with `_` are libraries, not routes — the same rule Vercel applies.
 * Handlers are re-imported when their mtime changes, so edits take effect without a
 * dev-server restart.
 */
function devApiPlugin() {
  const cache = new Map(); // route → { mtimeMs, handler }
  return {
    name: 'workbench-dev-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url || '').split('?')[0];
        if (!path.startsWith('/api/')) return next();

        const route = path.slice('/api/'.length);
        if (!/^[a-z0-9-]+$/i.test(route)) return next();

        const file = join(API_DIR, `${route}.mjs`);
        let stat;
        try {
          stat = statSync(file);
        } catch {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json');
          return res.end(JSON.stringify({ error: 'no_such_route', message: `No handler api/${route}.mjs` }));
        }

        try {
          const hit = cache.get(route);
          let handler = hit && hit.mtimeMs === stat.mtimeMs ? hit.handler : null;
          if (!handler) {
            // Cache-busting query forces a fresh module instance after an edit.
            const mod = await import(`${file}?t=${stat.mtimeMs}`);
            handler = mod.default;
            cache.set(route, { mtimeMs: stat.mtimeMs, handler });
          }
          await handler(req, res);
        } catch (err) {
          server.config.logger.error(`[dev-api] ${route} — ${err.stack || err.message}`);
          if (res.writableEnded) return;
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'handler_threw', message: err?.message ?? String(err) }));
        }
      });
    },
  };
}

/**
 * Serves the live forward test's two data files as one packed /live-record.json. The dev
 * server reads them on every request; a build writes the file into dist/. The daily and
 * weekly data commits to main each trigger a deploy, which is what keeps the site current.
 */
function liveRecordPlugin() {
  const read = name => JSON.parse(readFileSync(join(LIVE_DATA_DIR, name), 'utf8'));
  const record = () => JSON.stringify(packRecord({
    snapshot: read('live-market-snapshot.json'),
    portfolios: read('portfolios.json'),
  }));
  return {
    name: 'workbench-live-record',
    configureServer(server) {
      server.middlewares.use('/live-record.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(record());
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'live-record.json', source: record() });
    },
  };
}

const siteUrlPlugin = () => ({
  name: 'workbench-site-url',
  // 'pre': the build decodes every address in the page, and '%SI' is not a valid escape.
  transformIndexHtml: { order: 'pre', handler: html => html.replaceAll('%SITE_URL%', SITE_URL) },
});

export default defineConfig({
  plugins: [react(), devApiPlugin(), liveRecordPlugin(), siteUrlPlugin()],
  resolve: {
    // This app bundles source from the three sibling apps, which have no node_modules of
    // their own on a clean checkout — their bare imports (react, recharts) resolve by
    // walking UP to the repo root, where those deps are declared.
    //
    // dedupe pins them to exactly one copy. Without it, a machine that happens to have
    // portfolio-app/node_modules installed (as a dev box will) resolves React twice — once
    // from the root for workbench files, once from portfolio-app for its own — and two
    // Reacts in one bundle means "Invalid hook call" the moment a hook runs.
    dedupe: ['react', 'react-dom', 'recharts'],
  },
  server: {
    port: 5176, // 5173 optimizer, 5174 backtest, 5175 dashboard
    open: true,
    // This app composes components from the three sibling app directories, and the
    // backtest engine imports portfolio-app/src/math/* — widen fs access to the
    // monorepo root, exactly as backtest-portfolio/vite.config.js does.
    fs: { allow: ['..'] },
  },
});
