/**
 * inference.js
 * How likely is it that a live track record is luck?
 *
 * Every test here works on ACTIVE returns: a stream's daily return minus its benchmark's
 * on the same day. The null is that their true average is zero.
 *
 * Daily active returns are neither normal nor independent, so p-values come from the
 * stationary bootstrap (Politis & Romano 1994), which resamples runs of consecutive days
 * instead of single ones, with a small-sample correction (below). On simulated luck shaped
 * like this record (121 days, fat tails, mild autocorrelation) the tests come out
 * "significant at 5%" 4–6% of the time, as they should.
 *
 * The draws are seeded: a given record always prints the same p-value, on every device
 * and every reload.
 *
 * Pure JS — no React, no I/O.
 */

const TRADING_DAYS = 252;
const DEFAULTS = { draws: 4000, seed: 20260630 };

const average = x => x.reduce((s, v) => s + v, 0) / x.length;

/** mulberry32: small, fast, and identical in every JS engine. */
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Average run length for the bootstrap: the usual n^(1/3) rule, fixed before looking at results. */
export const blockLength = n => Math.max(1, Math.round(Math.cbrt(n)));

/**
 * One stationary-bootstrap resample, as how many times each day was drawn. Working with
 * counts rather than indices is what makes testing hundreds of streams at once affordable.
 */
function resampleCounts(n, block, random, counts) {
  counts.fill(0);
  let i = Math.floor(random() * n);
  for (let t = 0; t < n; t++) {
    if (t > 0) i = random() < 1 / block ? Math.floor(random() * n) : (i + 1) % n;
    counts[i]++;
  }
  return counts;
}

/**
 * How much to widen the resampled spread of a mean in a short record. Left alone, the
 * bootstrap calls luck significant about 7% of the time at n = 121. Two textbook terms:
 *   bias   it leans on sample autocovariances, which are each too low by about 1/n
 *   width  a variance measured from few independent pieces is itself uncertain, so the
 *          5% point sits at Student's t for that many pieces, not at the normal's 1.96
 */
function smallSampleFactor(n, block) {
  const q = 1 - 1 / block;
  const bias = 1 / Math.sqrt(1 - (2 * block - 1) / n);
  const pieces = n / (1 + (2 * q * q) / (1 - q * q));
  return bias * (1 + (1.96 ** 2 + 1) / (4 * pieces));
}

/**
 * Daily active returns, in simple-return terms.
 * @param {{ rp: number }[]} series     from buildTrackerSeries
 * @param {{ rp: number }[]} benchmark  same dates as `series`
 * @returns {number[]}
 */
export function activeReturns(series, benchmark) {
  if (series.length !== benchmark.length) {
    throw new Error(`activeReturns: series cover different days (${series.length} vs ${benchmark.length})`);
  }
  return series.slice(1).map((row, i) => Math.exp(row.rp) - Math.exp(benchmark[i + 1].rp));
}

/**
 * Is the average active return different from zero? Two-sided.
 *
 * The interval is built from the same resamples as the p-value, so it excludes zero
 * exactly when p < 0.05 and the two can never contradict each other on screen.
 *
 * @param {number[]} active  daily active returns, or one per any other period
 * @param {{ block?: number, draws?: number, seed?: number, perYear?: number }} [opts]
 *   `perYear` is how many of those periods make a year: 252 days, or 52 weeks
 * @returns {{ days: number, annual: number, low: number, high: number, p: number, block: number }|null}
 *   `annual`, `low` and `high` are the mean and its 95% interval × `perYear`; null under 20 periods
 */
export function testMean(active, {
  block = blockLength(active.length), draws = DEFAULTS.draws, seed = DEFAULTS.seed, perYear = TRADING_DAYS,
} = {}) {
  const n = active.length;
  if (n < 20) return null;
  const m = average(active);
  const scale = smallSampleFactor(n, block) / n;
  const random = seededRandom(seed);
  const counts = new Float64Array(n);
  const distance = new Float64Array(draws);
  for (let d = 0; d < draws; d++) {
    resampleCounts(n, block, random, counts);
    let s = 0;
    for (let i = 0; i < n; i++) s += counts[i] * (active[i] - m);
    distance[d] = Math.abs(s * scale);
  }
  let beyond = 0;
  for (const v of distance) if (v >= Math.abs(m)) beyond++;
  distance.sort();
  const half = distance[Math.ceil(0.95 * (draws + 1)) - 1];
  return {
    days: n,
    annual: m * perYear,
    low: (m - half) * perYear,
    high: (m + half) * perYear,
    p: (beyond + 1) / (draws + 1),
    block,
  };
}

/**
 * White's reality check: is the BEST of many streams better than its benchmark, once you
 * allow for having picked it from the whole set? One-sided. Each stream is put on a common
 * scale by its plain standard deviation. (Scaling by an autocorrelation-robust error looks
 * more careful but is so noisy at this length that it doubles the false-positive rate.)
 *
 * @param {number[][]} columns  active returns, one array per stream, all over the same days
 * @returns {{ p: number, index: number, streams: number }|null}  `index` is the stream picked
 */
export function testBest(columns, { block, draws = 1500, seed = DEFAULTS.seed } = {}) {
  const n = columns[0]?.length ?? 0;
  if (n < 20) return null;
  const b = block ?? blockLength(n);
  const scaled = columns.map(x => {
    const m = average(x);
    const sd = Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1)) || Infinity;
    return { score: m / sd, z: Float64Array.from(x, v => (v - m) / sd) };
  });
  const top = Math.max(...scaled.map(c => c.score));

  const scale = smallSampleFactor(n, b) / n;
  const random = seededRandom(seed);
  const counts = new Float64Array(n);
  let beyond = 0;
  for (let d = 0; d < draws; d++) {
    resampleCounts(n, b, random, counts);
    for (const { z } of scaled) {
      let s = 0;
      for (let i = 0; i < n; i++) s += counts[i] * z[i];
      if (s * scale >= top) { beyond++; break; }
    }
  }
  return { p: (beyond + 1) / (draws + 1), index: scaled.findIndex(c => c.score === top), streams: columns.length };
}

/**
 * Average correlation between every pair of streams. Near 1 means they are one bet
 * wearing many labels, and "all of them are ahead" counts for little more than one.
 */
export function averageCorrelation(columns) {
  const k = columns.length, n = columns[0]?.length ?? 0;
  if (k < 2 || n < 2) return null;
  const sum = new Float64Array(n);
  for (const x of columns) {
    const m = average(x);
    const norm = Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0));
    if (norm > 0) for (let i = 0; i < n; i++) sum[i] += (x[i] - m) / norm;
  }
  // ‖Σz‖² = k + k(k−1)·ρ̄ for unit-length z.
  return (sum.reduce((s, v) => s + v * v, 0) - k) / (k * (k - 1));
}
