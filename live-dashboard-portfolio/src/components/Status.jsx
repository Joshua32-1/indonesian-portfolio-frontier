const ICONS = {
  good: { color: '#0aac23', path: 'M3 7.5 6 10.5 11.5 4' },
  open: { color: '#fbb315', path: 'M7 3.5V7l2.5 1.8' },
  bad: { color: '#dc3c3d', path: 'M4 4l6 6M10 4l-6 6' },
};

/** A state shown as icon + words, so it never rests on colour alone. */
export default function Status({ kind = 'open', children }) {
  const { color, path } = ICONS[kind];
  return (
    <span className="wf-status">
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke={color} strokeWidth="1.6"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {kind === 'open' && <circle cx="7" cy="7" r="5.8" />}
        <path d={path} />
      </svg>
      {children}
    </span>
  );
}
