/** One labelled choice. `options` are { id, name, disabled? }. */
export function Field({ label, hint, value, options, onChange, disabled }) {
  return (
    <label className="wf-field" title={hint}>
      {label}
      <select
        value={String(value)}
        disabled={disabled}
        onChange={e => onChange(options.find(o => String(o.id) === e.target.value).id)}
      >
        {options.map(o => <option key={o.id} value={String(o.id)} disabled={o.disabled}>{o.name}</option>)}
      </select>
    </label>
  );
}

/** A row of choices that scopes everything below it, folded into its summary on phones. */
export function SetupPanel({ summary, onReset, children }) {
  return (
    <details className="wf-setup" ref={openOnWideScreens}>
      <summary>{summary}<span>Change</span></summary>
      <div className="wf-fields">
        {children}
        {onReset && <button type="button" className="wf-reset" onClick={onReset}>Back to the default setup</button>}
      </div>
    </details>
  );
}

/** The summary is hidden on wide screens, so there the row must start open. */
function openOnWideScreens(element) {
  if (element && !element.dataset.ready) {
    element.dataset.ready = 'yes';
    element.open = !window.matchMedia('(max-width: 720px)').matches;
  }
}
