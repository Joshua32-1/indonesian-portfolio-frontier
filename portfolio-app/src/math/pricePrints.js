/**
 * pricePrints.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Repairs one-bar errors in a vendor's price series.
 *
 * Pure mathematics module — no React, no I/O.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** A move this large in one bar needs explaining: −39% or +65%, as a log return. */
const JUMP = 0.5;

/** Undone means less than this share of the move is still there one bar later. */
const STANDING = 0.35;

/**
 * Yahoo sometimes prints one bar at a tenth or a fifth of the real price and is right again on
 * the next (MAPI and TOWR in May 2018, ADRO in November 2024). Read as returns, that is a fall of
 * 80 to 90% and a rebound of several hundred. Such a bar takes the price before it. A crash or a
 * split is left alone, because nothing undoes it one bar later.
 *
 * @param {number[]} prices oldest first
 * @returns {number[]} a new array
 */
export function repairPrints(prices) {
  const out = prices.slice();
  for (let i = 1; i < out.length - 1; i++) {
    if (!(out[i - 1] > 0 && out[i] > 0 && out[i + 1] > 0)) continue;
    const jump = Math.abs(Math.log(out[i] / out[i - 1]));
    const left = Math.abs(Math.log(out[i + 1] / out[i - 1]));
    if (jump > JUMP && left < STANDING * jump) out[i] = out[i - 1];
  }
  return out;
}
