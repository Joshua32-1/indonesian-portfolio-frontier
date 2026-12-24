/**
 * blackLitterman.js
 * Black-Litterman posterior returns with absolute views (P = I).
 */

import { isFactorModelActive } from './factorConfig.js';
import { computeDispersion } from './returns.js';
import { SIGNALS, trailingMeanReturns, averageViews } from './returnSignals.js';

/** In-place Gauss-Jordan inversion. Returns null if singular. */
function invertMatrix(matrix) {
  const n = matrix.length;
  const aug = matrix.map((row, i) => {
    const identity = Array(n).fill(0);
    identity[i] = 1;
    return [...row, ...identity];
  });

  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(aug[row][col]) > Math.abs(aug[pivot][col])) pivot = row;
    }
    if (Math.abs(aug[pivot][col]) < 1e-12) return null;

    [aug[col], aug[pivot]] = [aug[pivot], aug[col]];
    const div = aug[col][col];
    for (let j = 0; j < 2 * n; j++) aug[col][j] /= div;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = aug[row][col];
      if (Math.abs(factor) < 1e-15) continue;
      for (let j = 0; j < 2 * n; j++) aug[row][j] -= factor * aug[col][j];
    }
  }

  return aug.map(row => row.slice(n));
}

function matVecMul(matrix, vec) {
  return matrix.map(row => row.reduce((s, v, j) => s + v * vec[j], 0));
}

function scaleMatrix(matrix, scalar) {
  return matrix.map(row => row.map(v => v * scalar));
}

/** Default implied risk aversion from cap-weighted market excess return. */
export function defaultDelta(covMatrix, capWeights, riskFreeRate) {
  const n = covMatrix.length;
  const marketVar = capWeights.reduce(
    (s, wi, i) => s + wi * covMatrix[i].reduce((t, cov_ij, j) => t + cov_ij * capWeights[j], 0),
    0,
  );
  const marketReturn = 0.08 + riskFreeRate; // ~8% equity premium assumption
  const excess = marketReturn - riskFreeRate;
  return marketVar > 1e-12 ? excess / marketVar : 2.5;
}

/**
 * Equilibrium TOTAL returns π = r_f + δ Σ w_mkt.
 *
 * δΣw is the CAPM equilibrium EXCESS return; r_f is added so π lives in the
 * same total-return space as the analyst views Q ((target − px)/px + div) and
 * as every downstream consumer (the Sharpe objective subtracts r_f itself).
 * Blending total-π with total-Q in the posterior is exact: the BL blend
 * weights sum to the identity, so the r_f shift passes through unchanged.
 */
export function computeEquilibriumReturns(covMatrix, capWeights, { riskFreeRate = 0.0575, delta = null } = {}) {
  const d = delta ?? defaultDelta(covMatrix, capWeights, riskFreeRate);
  return matVecMul(covMatrix, capWeights).map(v => riskFreeRate + d * v);
}

/**
 * Equilibrium-prior reference weights under one of three modes. The ONLY thing that
 * varies the BL prior — everything downstream (π via r_f + δΣw, Ω, posterior) is unchanged.
 * Mirrors the backtester's buildStepContexts prior definitions exactly:
 *   'cap'    → the supplied cap-weight vector, returned UNCHANGED (byte-identical path)
 *   'equal'  → 1/n
 *   'shrunk' → 0.5·cap + 0.5·equal   (convex blend; still sums to 1 when cap does)
 *
 * @param {number[]} capWeights — the optimizer's cap-weight prior (sums to 1)
 * @param {'cap'|'shrunk'|'equal'} priorMode
 * @returns {number[]}
 */
export function applyPriorMode(capWeights, priorMode = 'cap') {
  if (priorMode === 'cap' || !priorMode) return capWeights; // unchanged ⇒ provably identical
  const n = capWeights.length;
  const eq = 1 / n;
  if (priorMode === 'equal') return Array(n).fill(eq);
  if (priorMode === 'shrunk') return capWeights.map(w => 0.5 * w + 0.5 * eq);
  throw new Error(`Unknown priorMode: ${priorMode}`);
}

/**
 * View uncertainty diagonal Ω — decoupled from τ so the τ slider actually moves μ_BL.
 *
 * ω_i = omegaScale · Σ_ii · (1 + dispersionOmega · dispersion_i)² · (maxAnalysts / analysts_i)^analystConfidence
 *
 * omegaScale is independent of τ. τ only enters blackLittermanPosterior via τΣ (the prior
 * precision side), so varying τ genuinely shifts the π-vs-Q blend without cancellation.
 *
 * IDX note: on average, analyst Q sits on the order of 1 annualised σ above (total-return) π.
 * omegaScale=0.05 combined with τ=0.03 shrinks views toward π by ~50% on average across the
 * universe (more for thin coverage, less for heavily-covered large-caps) — meaningful BL
 * shrinkage from structurally optimistic sell-side targets.
 */
export function computeViewUncertainty(assets, covMatrix, factorConfig, maxAnalysts) {
  const cfg = factorConfig ?? {};
  const omegaScale = cfg.omegaScale ?? 0.05;  // decoupled from τ
  const dispScale = cfg.dispersionOmega ?? 0;
  const analystConf = cfg.analystConfidence ?? 0;

  return assets.map((asset, i) => {
    const dispersion = computeDispersion(asset);
    const analysts = Math.max(1, asset.forwardEstimates?.totalAnalysts ?? 1);
    const base = omegaScale * Math.max(covMatrix[i][i], 1e-10);
    const dispTerm = 1 + dispScale * dispersion;
    const coverageTerm = Math.pow(maxAnalysts / analysts, analystConf);
    return base * dispTerm * dispTerm * coverageTerm;
  });
}

/**
 * Black-Litterman posterior for absolute views (P = I).
 * μ_BL = [(τΣ)⁻¹ + Ω⁻¹]⁻¹ [(τΣ)⁻¹ π + Ω⁻¹ Q]
 */
export function blackLittermanPosterior({ pi, Q, omega, covMatrix, tau }) {
  const n = covMatrix.length;
  const tauSigma = scaleMatrix(covMatrix, tau);
  const tauSigmaInv = invertMatrix(tauSigma);
  if (!tauSigmaInv) return [...pi];

  const omegaInv = omega.map(w => (w > 1e-12 ? 1 / w : 1e12));

  const left = tauSigmaInv.map((row, i) =>
    row.map((v, j) => v + (i === j ? omegaInv[i] : 0)),
  );

  const leftInv = invertMatrix(left);
  if (!leftInv) return [...pi];

  const rhs = pi.map((_p, i) => {
    const fromPrior = tauSigmaInv[i].reduce((s, v, j) => s + v * pi[j], 0);
    const fromView = omegaInv[i] * Q[i];
    return fromPrior + fromView;
  });

  return matVecMul(leftInv, rhs);
}

/**
 * Ω for a signal, and how to turn one draw of analyst returns into that signal's views.
 *
 *   'analyst'     the draw itself, with its coverage- and dispersion-based Ω (viewsFrom: null)
 *   'trailing1y'  each stock's past year. One source and no range, so ω = omegaScale·Σᵢᵢ. It is
 *                 a single number per stock, the same on every path.
 *   'both'        the average of the two, each trusted as much as the analyst view would be
 */
function signalViews(signal, assets, covMatrix, cfg, maxAnalysts) {
  if (!SIGNALS.includes(signal)) throw new Error(`Unknown signal "${signal}" (expected ${SIGNALS.join(' | ')}).`);
  const analystOmega = computeViewUncertainty(assets, covMatrix, cfg, maxAnalysts);
  if (signal === 'analyst') return { omega: analystOmega, viewsFrom: null };

  const pastYear = trailingMeanReturns(assets, covMatrix);
  if (signal === 'trailing1y') {
    const { Q, omega } = averageViews([pastYear], computeViewUncertainty(assets.map(() => ({})), covMatrix, cfg, 1));
    const views = Q.map(q => q ?? 0);   // no history ⇒ ω is NO_VIEW, so the value is ignored
    return { omega, viewsFrom: () => views };
  }
  // Which stocks have which views never changes, so neither does Ω. Only Q moves with the draw.
  const { omega } = averageViews([assets.map(() => 0), pastYear], analystOmega);
  return { omega, viewsFrom: draw => averageViews([draw, pastYear], analystOmega).Q };
}

/**
 * Build BL context for Monte Carlo: π, Ω, and precomputed posterior precision
 * so each path only applies the view-dependent Ω⁻¹Q term (no matrix inversion).
 *
 * @param {string} [args.signal='analyst'] one of SIGNALS (returnSignals.js)
 */
export function buildBlackLittermanContext({
  assets,
  covMatrix,
  capWeights,
  factorConfig,
  maxAnalysts,
  riskFreeRate,
  signal = 'analyst',
}) {
  const cfg = factorConfig ?? {};
  const pi = computeEquilibriumReturns(covMatrix, capWeights, { riskFreeRate });
  const { omega, viewsFrom } = signalViews(signal, assets, covMatrix, cfg, maxAnalysts);
  const tau = cfg.tau ?? 0.03; // matches DEFAULT_FACTOR_CONFIG.tau (IDX default)
  const useViews = cfg.useAnalystViews !== false;

  if (!useViews) {
    return { pi, omega, tau, useViews, viewsFrom, omegaInv: null, posteriorInv: null, priorPrecisionMu: null };
  }

  const tauSigma = scaleMatrix(covMatrix, tau);
  const tauSigmaInv = invertMatrix(tauSigma);
  if (!tauSigmaInv) {
    return { pi, omega, tau, useViews, viewsFrom, omegaInv: null, posteriorInv: null, priorPrecisionMu: null };
  }

  const omegaInv = omega.map(w => (w > 1e-12 ? 1 / w : 1e12));
  const precision = tauSigmaInv.map((row, i) =>
    row.map((v, j) => v + (i === j ? omegaInv[i] : 0)),
  );
  const posteriorInv = invertMatrix(precision);
  if (!posteriorInv) {
    return { pi, omega, tau, useViews, viewsFrom, omegaInv: null, posteriorInv: null, priorPrecisionMu: null };
  }

  const priorPrecisionMu = matVecMul(tauSigmaInv, pi);

  return { pi, omega, tau, useViews, viewsFrom, omegaInv, posteriorInv, priorPrecisionMu };
}

/**
 * Posterior μ for one draw of analyst returns (fast path when context is precomputed).
 * A context built for another signal turns the draw into that signal's views first.
 */
export function computePosteriorReturns(analystQ, covMatrix, blContext) {
  const { pi, omega, tau, useViews, viewsFrom, omegaInv, posteriorInv, priorPrecisionMu } = blContext;
  if (!useViews) return [...pi];
  const Q = viewsFrom ? viewsFrom(analystQ) : analystQ;

  if (posteriorInv && priorPrecisionMu && omegaInv) {
    const rhs = priorPrecisionMu.map((v, i) => v + omegaInv[i] * Q[i]);
    return matVecMul(posteriorInv, rhs);
  }

  return blackLittermanPosterior({ pi, Q, omega, covMatrix, tau });
}

/** Whether BL should be used for this config. */
export function shouldUseBlackLitterman(factorConfig) {
  return isFactorModelActive(factorConfig) && factorConfig.useBlackLitterman !== false;
}
