import { GUIDE } from '../guide.js';
import { resultKey } from '../settings.js';

/** Every setting above it explained, with the choices now in use marked. */
export default function SettingsGuide({ setup }) {
  const minVar = setup.strategy === 'MinVar';
  const current = { strategy: resultKey(setup.strategy), net: setup.net, ...(!minVar && { signal: setup.signal, prior: setup.prior }) };
  return (
    <details className="bt-fold">
      <summary><b>What do these settings do?</b></summary>
      <dl className="bt-guide">
        {Object.entries(GUIDE).map(([key, { label, text, choices }]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>
              {text}
              {choices && (
                <ul>
                  {choices.map(({ id, name, note }) => (
                    <li key={id} aria-current={id === current[key] || undefined}><b>{name}:</b> {note}</li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
