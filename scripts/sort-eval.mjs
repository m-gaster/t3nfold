// Run with node --import tsx scripts/sort-eval.mjs. Synthetic inputs only.
import { codex, generateSort } from '../src/model.ts'
import { policy as system } from '../src/briefing.ts'
const cases = [
  [
    'approval',
    'Run the migration.',
    'Waiting on permission to run the migration.',
    { kind: 'approval', text: 'Allow migration?' },
  ],
  [
    'decision',
    'Compare the two designs. Wait for my choice.',
    'Option A costs less, B runs faster. Which should I implement?',
  ],
  ['completed', 'Rename the file and run tests.', 'Renamed the file. All tests passed. No remaining work.'],
  ['decision', 'Draft the release notes. Wait for my signoff.', 'Draft ready. Do you approve publication?'],
  ['completed', 'Just tell me the current branch. No changes.', 'The branch is main.'],
]
const threads = cases.map(([, request, reply, pending], id) => ({
  id: String(id),
  mode: 'manual',
  status: 'idle',
  pending: pending ? [pending] : [],
  messages: [
    ['2026-12-30T12:00Z', 'user', request],
    ['2026-12-30T12:01Z', 'assistant', reply],
  ],
}))
for (const effort of ['high', 'medium', 'low']) {
  process.env.T3NFOLD_SORT_EFFORT = effort
  const { items } = JSON.parse(
    await generateSort(codex, {
      system,
      format: 'json',
      user: JSON.stringify({ threads, context: [], now: '2026-12-30T12:02Z' }),
    }),
  )
  const states = cases.map((_, i) => items.find((t) => t.id === String(i))?.state)
  console.log({
    effort,
    states,
    exact: states.filter((s, i) => s === cases[i][0]).length,
    mistakenSettlements: states.filter(
      (s, i) => ['completed', 'update'].includes(s) && cases[i][0] !== 'completed',
    ).length,
  })
}
