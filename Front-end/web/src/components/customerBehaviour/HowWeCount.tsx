const RULES: [string, string][] = [
  ['Visit', 'One person using the website until 30 minutes pass with no activity. Several tabs are one visit.'],
  ['Visitor', 'Someone who said OK to being remembered is one visitor however often they come. Someone who did not is counted again on each visit, so the real number of people is a little lower.'],
  ['Returning visitor', 'Said OK, and had visited before in the last 90 days.'],
  ['Left (drop-off)', 'Reached a step and never reached a later one in the dates you chose.'],
  ['Exit page', 'The last page of a visit.'],
  ['Reason for leaving', 'Recorded: the last thing the website saw, such as a declined payment. Clue: only what they were doing, such as looking at the cart. Otherwise it is not known: a website cannot see why somebody leaves.'],
  ['Time on a page', 'Only while the page was open in front. Where the browser did not tell us it closed, it can be too short.'],
  ['Steps and routes', 'Kept for visits from 2 January 2027 onwards. Reloading a page, or coming back from Google or Facebook login, can start a new visit when somebody did not accept.'],
  ['Left with a cart', 'Added a product, or started checkout, and did not pay.'],
  ['Paid order', 'Our own order book says it is paid. An order counts for a visit if it was started there and paid within 3 hours; a bank transfer confirmed later is in the order total but not in the steps.'],
  ['Problem or pattern', 'A problem was recorded by the website. A pattern shows only where people left. We do not guess why.'],
  ['Days', 'Midnight to midnight, Indian time.'],
  ['Privacy', 'No passwords, payment details or form entries are recorded. Phone numbers and emails typed in the search box are removed. Visits are deleted after 90 days.'],
];

export default function HowWeCount() {
  return (
    <details className="rounded-lg border border-gray-200 bg-white p-4 sm:p-5">
      <summary className="cursor-pointer text-base font-semibold text-gray-900">How we count</summary>
      <dl className="mt-3 grid gap-x-8 gap-y-3 text-sm md:grid-cols-2">
        {RULES.map(([term, meaning]) => (
          <div key={term}><dt className="font-semibold text-gray-900">{term}</dt><dd className="mt-0.5 text-gray-700">{meaning}</dd></div>
        ))}
      </dl>
    </details>
  );
}
