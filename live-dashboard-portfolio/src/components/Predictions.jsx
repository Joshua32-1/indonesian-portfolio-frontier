import Status from './Status.jsx';
import { verdictDate } from '../math/forwardTest.js';
import { REPO, day, percent, ratio } from '../labels.js';

function Claims({ intro, rows }) {
  return (
    <section className="wf-panel">
      <header><div><h2>What was predicted before the start</h2><p>{intro}</p></div></header>
      <ol className="wf-claims">
        {rows.map(({ claim, reading, status: [kind, word] }) => (
          <li key={claim}>
            <p>{claim}</p>
            <p style={{ color: 'var(--mid)' }}>{reading}</p>
            <span className="status"><Status kind={kind}>{word}</Status></span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The hypotheses committed before the first scored day, and where each one stands. */
export function FirstPredictions({ readings, start }) {
  const { H1, H2, H4 } = readings;
  const rows = [
    {
      claim: 'At least one setup has a better Sharpe ratio than IHSG after 12 months.',
      reading: `${H1.ahead} of ${H1.of} are ahead. The best is at ${ratio(H1.bestSharpe)}, IHSG at ${ratio(H1.market)}.`,
      status: H1.met ? ['good', 'Ahead'] : ['bad', 'Behind'],
    },
    {
      claim: 'When IHSG falls more than 5%, the two most cautious portfolios fall no more than 70% as far.',
      reading: H2
        ? `IHSG fell ${percent(-H2.market)} to ${day(H2.trough)}, which set a limit of ${percent(-H2.limit)}. The portfolios fell ${percent(-H2['tail-35'])} and ${percent(-H2['tail-50'])}.`
        : 'IHSG has not fallen that far yet.',
      status: !H2 ? ['open', 'Waiting'] : H2.met ? ['good', H2.recovered ? 'Passed' : 'Passing'] : ['bad', H2.recovered ? 'Failed' : 'Failing'],
    },
    {
      claim: 'Analyst price targets land within 15% of real prices a year later.',
      reading: `The targets were for 12 months out, so this waits for ${day(verdictDate(start))}.`,
      status: ['open', 'Waiting'],
    },
    {
      claim: 'At least one Black-Litterman setup beats the simpler PERT model on the same strategy.',
      reading: H4.of ? `${H4.ahead} of ${H4.of} are ahead. ${H4.ahead * 2 < H4.of ? 'PERT leads the rest.' : ''}` : 'Not tested in this group.',
      status: H4.met ? ['good', 'Ahead'] : ['bad', 'Behind'],
    },
  ];
  return (
    <Claims rows={rows} intro={(
      <>
        The first three were <a href={`${REPO}/commit/7eb585a`}>committed on 23 June 2026</a>, a week before
        the test began, and the fourth on 1 July, before the first day was scored.
      </>
    )} />
  );
}

/** The second test's hypotheses, which come from the backtest on past index members. */
export function SecondPredictions({ readings: { analyst, trailing1y, both } }) {
  const against = (claim, other, name) => ({
    claim,
    reading: `Max Sharpe has a Sharpe ratio of ${ratio(analyst)} on analyst targets and ${ratio(other)} on ${name}.`,
    status: analyst > other ? ['good', 'Ahead'] : ['bad', 'Behind'],
  });
  return (
    <Claims
      rows={[
        against('Analyst targets beat the 1-year return.', trailing1y, 'the 1-year return'),
        against('Analyst targets on their own beat the two together.', both, 'the two together'),
      ]}
      intro={(
        <>
          Both come from the backtest on past index members, and were
          {' '}<a href={`${REPO}/blob/main/FORWARD-TEST.md#second-test-where-should-expected-returns-come-from`}>written down</a>
          {' '}before this test began.
        </>
      )}
    />
  );
}
