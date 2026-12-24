/**
 * make-share-image.mjs
 * Draws workbench/public/og.png, the picture LinkedIn and others show next to a link to the
 * site: the default walk-forward setup against IHSG and equal weight, with its dates on it.
 *
 * The picture does not update by itself. Run this again shortly before sharing the link:
 *   npm run share-image --prefix workbench
 *
 * Needs Google Chrome. CHROME=/path/to/chrome overrides where it is looked for.
 */

import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import {
  DEFAULT_RULES, DEFAULT_SETUP, findStream, openForwardTest, scoreGroup,
} from '../../live-dashboard-portfolio/src/math/forwardTest.js';
import { day, percent, strategyOf } from '../../live-dashboard-portfolio/src/labels.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = name => JSON.parse(readFileSync(join(here, '../../live-dashboard-portfolio/data', name), 'utf8'));
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = join(here, '../public/og.png');

const test = openForwardTest(read('live-market-snapshot.json'), read('portfolios.json'));
const stream = findStream(test.streams, DEFAULT_SETUP);
const group = scoreGroup(test, test.startOf(stream), DEFAULT_RULES);
const row = group.rows.find(r => r.stream === stream);

const lines = [
  { name: strategyOf(stream.base).name, color: '#338ced', width: 5, ...row },
  { name: 'Equal weight', color: '#7288a3', width: 3.5, ...group.equal },
  { name: 'IHSG index', color: '#d5dee9', width: 3.5, ...group.ihsg },
].map(({ series, metrics, ...line }) => ({ ...line, values: series.map(p => p.value / series[0].value - 1), end: metrics.totalReturn }));

// ── Chart ─────────────────────────────────────────────────────────────────────
const plot = { left: 64, right: 838, top: 262, bottom: 532 };
const all = lines.flatMap(l => l.values), low = Math.min(...all), high = Math.max(...all);
const x = (i, n) => plot.left + (i / (n - 1)) * (plot.right - plot.left);
const y = v => plot.bottom - ((v - low) / (high - low)) * (plot.bottom - plot.top);
const path = values => values.map((v, i) => `${i ? 'L' : 'M'}${x(i, values.length).toFixed(1)} ${y(v).toFixed(1)}`).join('');

// End labels sit at their line's height, pushed down where two would touch.
const labels = lines.map(l => ({ ...l, at: y(l.end) })).sort((a, b) => a.at - b.at);
labels.forEach((l, i) => { if (i) l.at = Math.max(l.at, labels[i - 1].at + 42); });

const first = row.series[0].date, last = row.series.at(-1).date;
const html = `<!doctype html><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..600&display=block" rel="stylesheet">
<style>
  * { margin: 0 } body { width: 1200px; height: 630px; background: #030a14; color: #f2f6fb; font-family: Inter, system-ui, sans-serif; position: relative; overflow: hidden }
  .brand { position: absolute; left: 64px; top: 48px; font-size: 24px; font-weight: 500; color: #a9b8ca }
  h1 { position: absolute; left: 64px; top: 88px; width: 1072px; font-size: 60px; line-height: 1.12; font-weight: 600; letter-spacing: -0.025em }
  .foot { position: absolute; left: 64px; right: 64px; bottom: 36px; font-size: 23px; color: #a9b8ca }
  svg { position: absolute; inset: 0 } text { font-size: 27px; fill: #d5dee9 } text .n { font-weight: 600; fill: #fff }
</style>
<div class="brand">IDX Portfolio Frontier</div>
<h1>Can an optimizer beat the<br>Indonesian stock market?</h1>
<svg viewBox="0 0 1200 630">
  <line x1="${plot.left}" x2="${plot.right}" y1="${y(0)}" y2="${y(0)}" stroke="#2a3b52" stroke-width="2"/>
  ${[...lines].reverse().map(l => `<path d="${path(l.values)}" fill="none" stroke="${l.color}" stroke-width="${l.width}" stroke-linejoin="round" stroke-linecap="round"/>`).join('')}
  ${labels.map(l => `<circle cx="${plot.right + 24}" cy="${l.at}" r="7" fill="${l.color}"/><text x="${plot.right + 42}" y="${l.at + 9.5}"><tspan class="n">${percent(l.end, { sign: true })}</tspan> ${l.name}</text>`).join('')}
</svg>
<div class="foot">A live test on ${test.tickers.length} stocks, ${day(first)} to ${day(last)}, after trading costs</div>`;

const scratch = mkdtempSync(join(tmpdir(), 'share-image-'));
try {
  writeFileSync(join(scratch, 'card.html'), html);
  execFileSync(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', `--user-data-dir=${join(scratch, 'profile')}`,
    '--window-size=1200,630', '--force-device-scale-factor=1', '--virtual-time-budget=8000',
    `--screenshot=${OUT}`, `file://${join(scratch, 'card.html')}`,
  ], { stdio: 'ignore', timeout: 60000 });
} finally {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(`Wrote ${OUT}: ${lines.map(l => `${l.name} ${percent(l.end, { sign: true })}`).join(', ')}, to ${day(last)}.`);
