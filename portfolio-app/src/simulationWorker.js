/**
 * simulationWorker.js
 * Runs Regenerate away from the page's own thread, so the page keeps working meanwhile.
 *
 * The scenario bank stays here between runs. It is rebuilt when `bankKey` changes or when the
 * page asks for a fresh one, and it goes when the page ends the worker.
 */

import { buildScenarioBank, runMonteCarloSimulation } from './math/monteCarlo.js';

let bank = null, heldKey = null;

self.onmessage = ({ data: { bankKey, freshBank, bankInput, runInput } }) => {
  try {
    const rebuilt = freshBank || heldKey !== bankKey;
    if (rebuilt) {
      bank = buildScenarioBank(bankInput);
      heldKey = bankKey;
    }
    const onProgress = progress => self.postMessage({ progress });
    self.postMessage({ rebuilt, result: runMonteCarloSimulation({ ...runInput, prebuiltBank: bank, onProgress }) });
  } catch (err) {
    self.postMessage({ error: err?.message ?? String(err) });
  }
};
