import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import StrategyBacktest from './StrategyBacktest.jsx';
import { PRIORS as PRIOR_OPTIONS, signalOf } from '../settings.js';

const PRIORS = PRIOR_OPTIONS.map(p => ({ value: p.id, label: p.name }));
const PRIOR_LABEL = Object.fromEntries(PRIOR_OPTIONS.map(p => [p.id, p.name]));

// "Reference backtest" precompute artifacts (npm run backtest / the Regenerate button), one
// file per prior. The cap run keeps the canonical filename; shrunk/equal get a -<prior> suffix.
// LOCAL AND GITIGNORED — not committed, and not built by CI. A fresh clone has none until you
// generate one, which is the point: it always reflects a universe you chose.
const REF_FILE = { cap: '/backtest-results.json', shrunk: '/backtest-results-shrunk.json', equal: '/backtest-results-equal.json', none: '/backtest-results-none.json' };

/**
 * The high-fidelity precompute from `npm run backtest`: every frequency, every tail λ and the full
 * κ-sweep, from a fixed seed. Only for the app running on its own; the workbench has no such files.
 */
export default function ReferencePanel({ tickers, stocks }) {
  const included = useMemo(() => new Set(stocks), [stocks]);
  const [refPrior, setRefPrior] = useState('cap');
  const refCacheRef = useRef({});            // prior → parsed JSON | null (missing) | 'loading'
  const [, setRefTick] = useState(0);        // bump to re-render when a lazy fetch lands

  // Rebuild of the artifact, driven by the dev server (vite.config.js spawns
  // run-strategy-backtest.mjs so a UI rebuild and `npm run backtest` stay one code path).
  // null until the first attempt; `unavailable` when not running under `npm run dev`.
  const [gen, setGen] = useState(null); // { running, log[], exitCode, error, unavailable }
  const genPollRef = useRef(null);

  // Lazy-load the selected prior's frozen reference artifact (cap eagerly on mount). A missing
  // file (shrunk/equal not yet generated) resolves to null → StrategyBacktest shows its own notice.
  useEffect(() => {
    if (refCacheRef.current[refPrior] !== undefined) return; // loaded or in-flight
    refCacheRef.current[refPrior] = 'loading';
    fetch(REF_FILE[refPrior])
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null)
      .then(j => { refCacheRef.current[refPrior] = j; setRefTick(t => t + 1); });
  }, [refPrior]);

  // Drop the cached artifact for a prior and re-read it from disk. Cache-busted because the
  // file was just overwritten at the same URL and the dev server will happily serve a 304.
  const reloadReference = useCallback((prior) => {
    refCacheRef.current[prior] = 'loading';
    setRefTick(t => t + 1);
    fetch(`${REF_FILE[prior]}?t=${Date.now()}`)
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null)
      .then(j => { refCacheRef.current[prior] = j; setRefTick(t => t + 1); });
  }, []);

  // Poll the generator while a rebuild is in flight. The sweep runs for minutes, so this is
  // a status poll rather than a stream; on a clean exit the fresh artifact is pulled in.
  useEffect(() => {
    if (!gen?.running) return undefined;
    let stop = false;
    const tick = async () => {
      try {
        const s = await (await fetch('/__reference/status')).json();
        if (stop) return;
        setGen(g => ({ ...g, running: s.running, log: s.log ?? g.log, exitCode: s.exitCode }));
        if (!s.running && s.exitCode === 0) reloadReference(refPrior);
      } catch {
        if (!stop) setGen(g => ({ ...g, running: false, error: 'Lost contact with the dev server.' }));
      }
    };
    genPollRef.current = setInterval(tick, 1500);
    tick();
    return () => { stop = true; clearInterval(genPollRef.current); };
  }, [gen?.running, refPrior, reloadReference]);

  // Rebuild the reference artifact over the CURRENT universe selection, at the currently
  // selected prior. Everything else (seed, paths, iterations, full κ-sweep, all three
  // frequencies) stays at the script's defaults so the artifact keeps its citable fidelity.
  const generateReference = async () => {
    const universe = [...stocks];
    if (universe.length < 2) return;
    setGen({ running: true, log: ['Starting…'], exitCode: null, error: null });
    try {
      const res = await fetch('/__reference/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ universe, prior: refPrior }),
      });
      if (res.status === 404 || res.status === 405) {
        // Not running under the dev server — the endpoint only exists in configureServer.
        setGen({ running: false, log: [], exitCode: null, unavailable: true });
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setGen({ running: false, log: [], exitCode: null, error: body.error || `HTTP ${res.status}` });
      }
    } catch (e) {
      setGen({ running: false, log: [], exitCode: null, error: e.message });
    }
  };

  const cancelReference = async () => {
    try { await fetch('/__reference/cancel', { method: 'POST' }); } catch { /* the poll will notice */ }
  };

  const refCurrent = refCacheRef.current[refPrior]; // undefined | 'loading' | null | parsed JSON
  const refLoading = refCurrent === undefined || refCurrent === 'loading';
  const refProv = refCurrent && refCurrent.ok ? { gen: refCurrent.generated, ...refCurrent.params, ...refCurrent.window } : null;

  // Is the reference artifact still about the names you are looking at?
  //
  // It carries the universe it was built over, but nothing used to check it. That was
  // survivable while a weekly cron rebuilt it; now that it only changes when you press
  // Regenerate, an artifact can sit for months describing a universe that no longer exists —
  // silently, because every number in it still renders perfectly.
  //
  // Two different problems, and the second is the serious one:
  //   drifted  — built over a different selection than you have toggled (often deliberate)
  //   orphaned — cites names that are no longer in backtest-history.json at all, i.e.
  //              universe.js changed underneath it. Those weights can never be reproduced.
  const refUniverseDiff = useMemo(() => {
    const built = refCurrent?.ok && Array.isArray(refCurrent.universe) ? refCurrent.universe : null;
    if (!built) return null;
    const builtSet = new Set(built);
    const known = new Set(tickers.map(t => t.ticker));
    const orphaned = built.filter(t => !known.has(t));
    const missing = [...included].filter(t => !builtSet.has(t)); // selected but not in the artifact
    const extra = built.filter(t => !included.has(t));           // in the artifact but not selected
    if (!orphaned.length && !missing.length && !extra.length) return null;
    return { orphaned, missing, extra };
  }, [refCurrent, tickers, included]);

  return (
    <div style={{ ...panel, marginTop: 16, borderColor: '#2A2150', background: '#120E26' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <SectionTitle>REFERENCE BACKTEST — high-fidelity precompute (local, seeded, full κ-sweep)</SectionTitle>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Toggle label="Prior" value={refPrior} setValue={setRefPrior} options={PRIORS} />
          <button
            onClick={gen?.running ? cancelReference : generateReference}
            disabled={!gen?.running && included.size < 2}
            title={gen?.running ? 'Stop the run; the artifact on disk is left alone' : `Rebuild this artifact over the ${included.size} selected names`}
            style={{
              ...runBtn, marginLeft: 0,
              background: gen?.running ? '#7F1D1D' : '#7C3AED',
              color: '#E2E8F0',
              cursor: !gen?.running && included.size < 2 ? 'default' : 'pointer',
              opacity: !gen?.running && included.size < 2 ? 0.5 : 1,
            }}
          >
            {gen?.running ? 'Cancel' : `Regenerate (${included.size})`}
          </button>
        </div>
      </div>
      <div style={{ fontSize: 10, color: '#5B7A95', marginTop: 4, lineHeight: 1.6 }}>
        The auditable tearsheet — <b>byte-reproducible</b> (fixed RNG seed), full κ-sweep across all three
        frequencies, higher-fidelity than the live explorer above. It does <b>not</b> react to the universe toggle
        as you click; it changes only when you rebuild it. Use the explorer for live "what-if"; cite this.
        {' '}<b>Regenerate</b> rebuilds it over your current selection — the dev server runs the same{' '}
        <code style={refCode}>npm run backtest</code> script, so a rebuild here and one from a terminal are
        identical at the same seed. Written to <code style={refCode}>public/{REF_FILE[refPrior].replace('/', '')}</code>,
        which is <b>gitignored and local</b> — nothing regenerates it behind your back.
      </div>
      {refProv && (
        <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'baseline', marginTop: 10 }}>
          <Stat label="GENERATED" value={(refProv.gen || '').slice(0, 10) || '—'} />
          <Stat label="SEED" value={refProv.seed != null ? String(refProv.seed) : '—'} sub="fixed ⇒ reproducible" />
          <Stat label="PATHS" value={refProv.paths != null ? String(refProv.paths) : '—'} sub="MC tail scenarios" />
          <Stat label="PRIOR" value={PRIOR_LABEL[refProv.priorMode] || refProv.priorMode || '—'} />
          <Stat
            label="SIGNAL"
            value={signalOf(refProv.viewMode)?.name ?? 'Prior only'}
            sub={refProv.viewMode && refProv.viewMode !== 'off'
              ? (() => {
                // Realized analyst coverage for the frequency actually charted — an artifact
                // must not read as "analyst-driven" when the archive reached part of it.
                const cov = Object.values(refProv.viewCoverage || {})[0];
                return cov ? `${(cov.coverage * 100).toFixed(0)}% analyst-served` : 'μ from views';
              })()
              : 'μ = prior ⇒ Max-Sharpe is the prior book'}
          />
          <Stat
            label="UNIVERSE"
            value={refProv.nTickers != null ? `${refProv.nTickers} names` : '—'}
            sub={refCurrent?.universeSelection?.mode === 'explicit'
              ? 'chosen selection'
              : refCurrent?.universeSelection?.listingCutoff
                ? `listed ≤ ${refCurrent.universeSelection.listingCutoff}`
                : (refProv.start ? `${refProv.start} → ${refProv.end}` : undefined)}
          />
          {refProv.start && <Stat label="WINDOW" value={`${refProv.start} → ${refProv.end}`} />}
        </div>
      )}

      {refUniverseDiff && (
        <div style={{
          marginTop: 10, fontSize: 11, lineHeight: 1.7, padding: '8px 11px', borderRadius: 6,
          border: `1px solid ${refUniverseDiff.orphaned.length ? '#7F1D1D' : '#3B2E5A'}`,
          background: refUniverseDiff.orphaned.length ? '#1A0B0B' : '#150F2E',
          color: refUniverseDiff.orphaned.length ? '#FCA5A5' : '#C4B5FD',
        }}>
          {refUniverseDiff.orphaned.length > 0 && (
            <div style={{ marginBottom: refUniverseDiff.missing.length || refUniverseDiff.extra.length ? 6 : 0 }}>
              <b>⚠️ This artifact predates a universe change.</b> It was built over{' '}
              <b>{refUniverseDiff.orphaned.join(', ')}</b>, which {refUniverseDiff.orphaned.length === 1 ? 'is' : 'are'} no
              longer in <code style={refCode}>universe.js</code>. Its weights cannot be reproduced from the current
              history — <b>regenerate before citing it</b>.
            </div>
          )}
          {(refUniverseDiff.missing.length > 0 || refUniverseDiff.extra.length > 0) && (
            <div>
              Built over a different set than you have selected
              {refUniverseDiff.missing.length > 0 && <> · selected but <b>not</b> in it: {refUniverseDiff.missing.join(', ')}</>}
              {refUniverseDiff.extra.length > 0 && <> · in it but not selected: {refUniverseDiff.extra.join(', ')}</>}
              . Hit <b>Regenerate</b> to rebuild over your selection.
            </div>
          )}
        </div>
      )}

      {gen?.unavailable && (
        <div style={{ marginTop: 10, fontSize: 11, color: '#F59E0B' }}>
          ⚠️ The generator endpoint only exists under <code style={refCode}>npm run dev</code> (it spawns a Node
          process and writes into <code style={refCode}>public/</code>). From a built bundle, rebuild from a terminal:{' '}
          <code style={refCode}>UNIVERSE={[...included].join(',')} PRIOR={refPrior} npm run backtest</code>
        </div>
      )}
      {gen?.error && <div style={{ marginTop: 10, fontSize: 11, color: '#F87171' }}>⚠️ {gen.error}</div>}
      {gen && !gen.unavailable && !gen.error && (gen.running || gen.exitCode != null) && (
        <div style={{ marginTop: 10 }}>
          <div style={{ fontSize: 10, color: gen.running ? '#A78BFA' : gen.exitCode === 0 ? '#10B981' : '#F87171', fontWeight: 700, marginBottom: 4 }}>
            {gen.running
              ? `Rebuilding over ${included.size} names — full sweep, minutes not seconds. Leaving this page does not stop it.`
              : gen.exitCode === 0 ? 'Rebuilt — the panel below is the new artifact.' : `Generator exited ${gen.exitCode}.`}
          </div>
          <pre style={genLog}>{(gen.log || []).join('\n').trimEnd() || '…'}</pre>
        </div>
      )}
      <div style={{ marginTop: 12 }}>
        {refLoading
          ? <div style={{ fontSize: 12, color: '#5B7A95' }}>Loading reference backtest…</div>
          : refCurrent
            ? <StrategyBacktest results={refCurrent} />
            : (
              <div style={{ fontSize: 11, color: '#F59E0B', lineHeight: 1.7 }}>
                No reference artifact for <b>{PRIOR_LABEL[refPrior]}</b> yet — these are local and gitignored, so a
                fresh clone starts without one. Pick your stocks above, then hit{' '}
                <b>Regenerate ({included.size})</b> above. The full sweep takes minutes; from a terminal it is{' '}
                <code style={refCode}>PRIOR={refPrior} npm run backtest</code>.
              </div>
            )}
      </div>
    </div>
  );
}

function Toggle({ label, value, setValue, options, disabled = false, title }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, opacity: disabled ? 0.4 : 1 }} title={title}>
      {label && <span style={{ fontSize: 10, letterSpacing: 1, color: '#5B7A95', fontWeight: 700 }}>{label}</span>}
      <span style={{ display: 'inline-flex', border: '1px solid #1E3A5F', borderRadius: 6, overflow: 'hidden' }}>
        {options.map(o => (
          <button key={String(o.value)} onClick={() => !disabled && setValue(o.value)} disabled={disabled} style={{
            border: 'none', cursor: disabled ? 'not-allowed' : 'pointer', padding: '4px 11px', fontSize: 11, fontWeight: 700,
            background: value === o.value ? (disabled ? '#3A2E5C' : '#8B5CF6') : 'transparent',
            color: value === o.value ? (disabled ? '#7DA8C7' : '#0E0820') : '#7DA8C7',
          }}>{o.label}</button>
        ))}
      </span>
    </div>
  );
}

function Stat({ label, value, sub }) {
  return (
    <div>
      <div style={{ fontSize: 9, letterSpacing: 1, color: '#5B7A95', fontWeight: 700 }}>{label}</div>
      <div style={{ fontSize: 14, color: '#E2E8F0', fontFamily: 'monospace' }}>{value}</div>
      {sub && <div style={{ fontSize: 9, color: '#3E5A75' }}>{sub}</div>}
    </div>
  );
}

const SectionTitle = ({ children }) => (
  <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1, color: '#7DA8C7', marginBottom: 8 }}>{children}</div>
);


const panel = { background: '#0E1F35', border: '1px solid #16304D', borderRadius: 10, padding: 14 };
const refCode = { background: '#0A1628', border: '1px solid #2A2150', borderRadius: 4, padding: '1px 5px', margin: '0 2px', fontSize: 10, fontFamily: 'monospace' };
const runBtn = { border: 'none', borderRadius: 6, fontSize: 12, fontWeight: 800, padding: '6px 16px', marginLeft: 'auto' };
const genLog = {
  background: '#08050F', border: '1px solid #2A2150', borderRadius: 6, padding: '8px 10px', margin: 0,
  fontSize: 10, lineHeight: 1.5, color: '#9FB8CC', fontFamily: 'ui-monospace, monospace',
  maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap',
};
