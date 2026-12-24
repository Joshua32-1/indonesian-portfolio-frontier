#!/usr/bin/env node
/**
 * merge-rebalances.mjs — assemble per-config emit artifacts into portfolios.json.
 * ─────────────────────────────────────────────────────────────────────────────
 * Used by the weekly-rebalance matrix workflow: each parallel job runs
 * `optimize.mjs --emit weights-<tag>.json` (writes its config's streams WITHOUT
 * touching the shared portfolios.json), then this merge step appends every
 * stream's dated rebalance row in one shot → one auto-commit to main (no PR).
 *
 * Emit-artifact shape (the contract with optimize.mjs --emit):
 *   { "effective": "YYYY-MM-DD",
 *     "riskFreeRate": <decimal>, "riskFreeRateEffective": "YYYY-MM-DD",
 *     "streams": { "<base>@<configTag>": { "TICKER": <fraction>, ... }, ... } }
 *
 * riskFreeRate is stamped onto portfolios.json so the dashboard scores Sharpe against
 * the rate the weights were actually optimized at, not a hand-set constant.
 *
 * The emit files carry only the κ=0 target streams. For each appended κ=0 stream this
 * step SYNTHESIZES the 4 κ>0 variant rows (`<base>@<configTag>-k<KK>`) for the same
 * effective date by blending the κ=0 target toward each variant's own drifted prior
 * weights — a post-hoc turnover penalty that mirrors the backtester's blendTowardDrift.
 *
 * The SECOND TEST (FORWARD-TEST.md) has no κ variants. Its streams are created here in the first
 * week that brings all nine of its configs, so every arm starts on the same day. Until then its
 * emits are left out, and after that a config that did not arrive keeps its previous weights.
 * Nothing about it can stop the original test: an emit with unsound weights is left out as well.
 *
 * Append-only + idempotent: a stream that already has a row for `effective` is skipped.
 * Validates each weight map sums to ~1.00 and the stream id exists in portfolios.json.
 *
 * Run: node scripts/merge-rebalances.mjs <emit1.json> [<emit2.json> …]
 *      node scripts/merge-rebalances.mjs artifacts/*.json
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  KAPPAS, SECOND_TEST_CONFIGS, SECOND_TEST_MAX_WEIGHT, blendedWeightMap, buildSecondTest, kappaTag, priceMapFromSnapshot,
} from './lib/kappaExpand.mjs';

const __dirname  = dirname(fileURLToPath(import.meta.url));
const PORTFOLIOS = join(__dirname, '../data/portfolios.json');
const SNAPSHOT   = join(__dirname, '../data/live-market-snapshot.json');

const files = process.argv.slice(2);
if (!files.length) { console.error('Usage: node scripts/merge-rebalances.mjs <emit.json> [more…]'); process.exit(1); }
if (!existsSync(PORTFOLIOS)) { console.error(`Missing ${PORTFOLIOS}`); process.exit(1); }

const portfolios = JSON.parse(readFileSync(PORTFOLIOS, 'utf8'));

// Lean snapshot → per-ticker priceHistory for the κ-blend drift (rVec). If unavailable,
// κ>0 falls back to holding the prior (drift = 0) — still a valid, if less faithful, blend.
let priceByTicker = new Map();
try { priceByTicker = priceMapFromSnapshot(JSON.parse(readFileSync(SNAPSHOT, 'utf8'))); }
catch { console.warn('  WARN  lean snapshot unavailable — κ>0 drift falls back to hold.'); }

const KAPPAS_POS = KAPPAS.filter(k => k > 0); // [0.1, 0.25, 0.5, 0.75]

/** Most-recent stored rebalance row strictly before `effective` (or null). */
function priorRow(entry, effective) {
  const before = (entry.rebalances ?? []).filter(r => r.effective < effective);
  if (!before.length) return null;
  return before.reduce((a, b) => (a.effective > b.effective ? a : b));
}

let added = 0, skipped = 0, problems = 0;
let latestEffective = portfolios.updated;

let emits = [];
for (const f of files) {
  try { emits.push({ f, ...JSON.parse(readFileSync(f, 'utf8')) }); }
  catch (e) { console.error(`  FAIL  ${f} — unreadable: ${e.message}`); problems++; }
}

// ── Second test: never stops the first, and starts once every arm is there ───
const total = weights => Object.values(weights).reduce((s, w) => s + w, 0);
const sound = weights => Math.abs(total(weights) - 1) <= 0.005 && Math.max(...Object.values(weights)) <= SECOND_TEST_MAX_WEIGHT + 0.0005;
const secondTags = new Set(SECOND_TEST_CONFIGS.map(c => c.tag));
const isSecond = emit => secondTags.has(emit.configTag);
for (const { configTag } of emits.filter(e => isSecond(e) && !Object.values(e.streams ?? {}).every(sound))) {
  console.warn(`  WARN  ${configTag} — weights break the ${SECOND_TEST_MAX_WEIGHT * 100}% limit or do not sum to 1. Left out this week.`);
  emits = emits.filter(e => e.configTag !== configTag);
}
const arrived = emits.filter(isSecond);
if (arrived.length && !portfolios.portfolios.some(p => p.signal)) {
  if (new Set(arrived.map(e => e.configTag)).size === secondTags.size) {
    const inception = arrived.map(e => e.effective).sort().at(-1);
    portfolios.portfolios.push(...buildSecondTest(inception));
    console.log(`  Second test starts: ${secondTags.size} configs, inception ${inception}.`);
  } else {
    console.warn(`  WARN  the second test needs all ${secondTags.size} configs to start and ${arrived.length} arrived. Trying again next week.`);
    emits = emits.filter(e => !isSecond(e));
  }
}
const byId = new Map(portfolios.portfolios.map(p => [p.id, p]));

// Each of the 10 matrix jobs scrapes BI independently, so they CAN disagree — one job
// hitting the BI fallback while nine read live is the realistic case. Collect every
// reported rate and take the mode rather than trusting whichever file sorts first.
const rfVotes = [];

for (const { f, effective, streams, riskFreeRate, riskFreeRateEffective } of emits) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effective || '')) { console.error(`  FAIL  ${f} — bad effective`); problems++; continue; }
  if (effective > latestEffective) latestEffective = effective;
  if (Number.isFinite(riskFreeRate)) rfVotes.push({ rate: riskFreeRate, eff: riskFreeRateEffective ?? null });

  for (const [id, weights] of Object.entries(streams ?? {})) {
    const entry = byId.get(id);
    if (!entry) { console.error(`  FAIL  ${id} — not in portfolios.json`); problems++; continue; }
    const sum = Object.values(weights).reduce((s, w) => s + w, 0);
    if (Math.abs(sum - 1) > 0.005) { console.error(`  FAIL  ${id} — weights sum ${sum.toFixed(4)} (must be ≈1)`); problems++; continue; }
    if (entry.rebalances.some(r => r.effective === effective)) { console.warn(`  SKIP  ${id} — ${effective} already present`); skipped++; continue; }
    entry.rebalances.push({ effective, weights });
    added++;
    if (entry.signal) continue; // the second test runs at κ=0 only

    // ── κ-expansion: synthesize the κ>0 variant rows for this base@config ──
    for (const kappa of KAPPAS_POS) {
      const kid = `${id}-${kappaTag(kappa)}`;
      const kEntry = byId.get(kid);
      if (!kEntry) { console.error(`  FAIL  ${kid} — κ-variant not in portfolios.json (run add-kappa-streams.mjs)`); problems++; continue; }
      if (kEntry.rebalances.some(r => r.effective === effective)) { console.warn(`  SKIP  ${kid} — ${effective} already present`); skipped++; continue; }
      const prior = priorRow(kEntry, effective);
      const kWeights = blendedWeightMap(weights, prior?.weights ?? null, kappa, priceByTicker, prior?.effective, effective);
      const ksum = Object.values(kWeights).reduce((s, w) => s + w, 0);
      if (Math.abs(ksum - 1) > 0.005) { console.error(`  FAIL  ${kid} — blended sum ${ksum.toFixed(4)} (must be ≈1)`); problems++; continue; }
      kEntry.rebalances.push({ effective, weights: kWeights });
      added++;
    }
  }
}

if (problems > 0) { console.error(`\n${problems} problem(s) — aborting without writing.`); process.exit(1); }

// ── r_f stamp: modal rate across the config emits ────────────────────────────
// Absent on older artifacts (pre-BI-Rate-plumbing) — leave the stored value alone in
// that case rather than clobbering it with a guess.
if (rfVotes.length) {
  const tally = new Map();
  for (const v of rfVotes) tally.set(v.rate, (tally.get(v.rate) ?? 0) + 1);
  const [modalRate, votes] = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
  if (tally.size > 1) {
    const spread = [...tally.entries()].map(([r, n]) => `${(r * 100).toFixed(2)}%\u00d7${n}`).join(', ');
    console.warn(`  WARN  configs disagree on r_f (${spread}) — using the mode ${(modalRate * 100).toFixed(2)}%.`);
  }
  const modalEff = rfVotes.find(v => v.rate === modalRate)?.eff ?? null;
  const prior = portfolios.riskFreeRate;
  portfolios.riskFreeRate = modalRate;
  if (modalEff) portfolios.riskFreeRateEffective = modalEff;
  const note = prior === modalRate ? 'unchanged' : `was ${(prior * 100).toFixed(2)}%`;
  console.log(`  r_f    ${(modalRate * 100).toFixed(2)}%${modalEff ? ` (eff. ${modalEff})` : ''} from ${votes}/${rfVotes.length} config(s) — ${note}`);
} else {
  console.warn('  WARN  no emit carried riskFreeRate — leaving the stored value untouched.');
}

portfolios.updated = latestEffective;
writeFileSync(PORTFOLIOS, JSON.stringify(portfolios, null, 2) + '\n');
console.log(`\nMerged: +${added} rebalance row(s), ${skipped} skipped (already present). updated=${latestEffective}.`);
