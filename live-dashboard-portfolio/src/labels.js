/** Names, options and number formats shared by the walk-forward page. */

export const REPO = 'https://github.com/Joshua32-1/indonesian-portfolio-frontier';

export const STRATEGIES = [
  { id: 'max-sharpe', name: 'Max Sharpe', color: '#338ced' },
  { id: 'min-var', name: 'Min variance', color: '#e76624' },
  { id: 'tail-10', name: 'Tail-aware 0.10', color: '#00a888' },
  { id: 'tail-20', name: 'Tail-aware 0.20', color: '#d28e05' },
  { id: 'tail-35', name: 'Tail-aware 0.35', color: '#e24d8b' },
  { id: 'tail-50', name: 'Tail-aware 0.50', color: '#0aac23' },
];
export const strategyOf = base => STRATEGIES.find(s => s.id === base) ?? { id: base, name: base, color: '#338ced' };

export const SIGNALS = [
  { id: 'analyst', name: 'Analyst targets' },
  { id: 'trailing1y', name: '1-year return' },
  { id: 'both', name: 'Analysts + 1-year' },
];
export const METHODS = [
  { id: 'bl', name: 'Black-Litterman' },
  { id: 'pert', name: 'PERT' },
];
export const PRIORS = [
  { id: 'cap', name: 'Market cap' },
  { id: 'shrunk', name: 'Half and half' },
  { id: 'equal', name: 'Equal weight' },
];
export const FREQUENCIES = [
  { id: 'weekly', name: 'Weekly' },
  { id: 'monthly', name: 'Monthly' },
  { id: 'quarterly', name: 'Quarterly' },
];

const nameIn = (list, id) => list.find(o => o.id === id)?.name ?? id;

/** "Market cap, τ 0.03", "PERT" or, in the second test, "1-year return, market cap" */
export function modelName({ start, inception, signal, methodology, prior, tau }) {
  if (start ?? inception) return `${nameIn(SIGNALS, signal)}, ${nameIn(PRIORS, prior).toLowerCase()}`;
  return methodology === 'pert' ? 'PERT' : `${nameIn(PRIORS, prior)}, τ ${tau.toFixed(2)}`;
}

const MINUS = '\u2212';
/** −0.0801 → "−8.0%"; pass sign to print "+" on gains. */
export function percent(value, { sign = false, digits = 1 } = {}) {
  if (value == null || !Number.isFinite(value)) return '–';
  const text = Math.abs(value * 100).toFixed(digits);
  const zero = Number(text) === 0;
  return `${zero ? '' : value < 0 ? MINUS : sign ? '+' : ''}${text}%`;
}

/** A difference between two percentages, in percentage points. */
export const points = value => percent(value, { sign: true }).replace('%', '');

export function ratio(value) {
  if (value == null || !Number.isFinite(value)) return '–';
  const text = Math.abs(value).toFixed(2);
  return `${value < 0 && Number(text) !== 0 ? MINUS : ''}${text}`;
}

export const pValue = p => (p < 0.001 ? 'p < 0.001' : `p = ${p.toFixed(2)}`);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '2026-11-03' → "3 Nov 2026" (or "3 Nov" without the year) */
export function day(iso, year = true) {
  if (!iso) return '–';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}${year ? ` ${y}` : ''}`;
}
export const monthName = iso => MONTHS[Number(iso.slice(5, 7)) - 1];
