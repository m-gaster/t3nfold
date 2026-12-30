import assert from 'node:assert/strict'
import test from 'node:test'
import { admission } from '../src/admission.js'
import { brief } from '../src/briefing.js'
import { analyze } from '../src/intelligence.js'
import { preferences } from '../src/store.js'
import type { Preferences, Task, Thread } from '../src/types.js'

const rules = { delegate: false, review: true, always: [], reviewer: '' }
const prefs = preferences({
  supervision: { mode: 'supervised', projects: {}, sessions: {}, instructions: '' }, selected: '', reviewed: {},
  excludedProjects: [], excludedThreads: [], priority: [], later: {}, rules,
} as Preferences, {})
const at = '2026-01-01T00:00:00Z'
const stakes = 'Old exports stop opening for every customer who has not upgraded.'
const choice = 'Should exports drop the old format or keep both?'
const make = (text: string, change: Partial<Thread> = {}) => {
  const thread = {
    id: 'env/a', projectId: 'p', project: 'Atlas', title: 'Export format', status: 'idle', revision: 'r', updated: at,
    settled: false, pending: [], model: 'm',
    messages: [{ id: 'u', role: 'user', text: 'Rework the exports.', at }, { id: 'm', role: 'assistant', text, at: at.replace('00Z', '01Z') }],
    ...change,
  } as unknown as Thread
  const { messages: _, ...rest } = thread
  return { source: thread, task: { ...rest, ...analyze(thread, rules), since: at } as Task }
}
async function read(text: string, focus: object | null | undefined, item: object = {}, change: Partial<Thread> = {}) {
  const row = make(text, change)
  const model = { name: 'test', generate: async () => JSON.stringify({ items: [{
    id: 'env/a', objective: 'Exports', state: 'decision', priority: 50, headline: 'Choose the export format', brief: 'Formats differ.',
    next: '', why: 'Owner', related: [], focus, ...item,
  }] }) }
  return (await brief(model, [row], prefs))[0]
}
const admit = async (...args: Parameters<typeof read>) => admission(await read(...args))

test('a quoted owner choice with specific stakes is admitted', async () => {
  assert.deepEqual(await admit(`Both work. ${choice} I prefer both.`, { quote: choice, stakes }), {
    kind: 'decision', key: '["env/a","m"]', title: 'Choose the export format', why: stakes, quote: choice,
  })
  assert.equal((await admit('I cannot continue without the archive location.',
    { quote: 'I cannot continue without the archive location.', stakes }, { state: 'blocked' }))?.kind, 'question')
  // A partial quote becomes the whole sentence.
  assert.equal((await admit(`Done.\n- ${choice}\nBye.`, { quote: 'drop the old format', stakes }))?.quote, choice)
  assert.equal((await admit('Should I delete the production archive?', { quote: 'Should I delete the production archive?', stakes }))?.kind, 'decision')
})

test('the quote must be in the current unanswered exchange, and the stakes must be specific', async () => {
  const ask = { quote: choice, stakes }
  const waiting = await admit('', ask, {}, { messages: [
    { id: 'm', role: 'assistant', text: choice, at },
    { id: 'n', role: 'assistant', text: 'Standing by.', at: at.replace('00Z', '02Z') },
  ] })
  assert.equal(waiting?.quote, choice)
  for (const [name, args] of Object.entries<Parameters<typeof read>>({
    none: [choice, undefined], null: [choice, null], malformed: [choice, { quote: 3, stakes }],
    altered: [choice, { quote: 'Should exports drop the old format?', stakes }],
    empty: [choice, { quote: ' ', stakes }],
    code: ['```\n' + choice + '\n```', ask], quoted: ['> ' + choice, ask],
    repeated: [choice, { quote: choice, stakes: choice }],
    generic: [choice, { quote: choice, stakes: 'The agent needs your input.' }],
    'invented number': [choice, { quote: choice, stakes: 'This breaks exports for 412 customers.' }],
    answered: ['x', ask, {}, { messages: [{ id: 'm', role: 'assistant', text: choice, at }, { id: 'v', role: 'user', text: 'Keep both.', at: at.replace('00Z', '02Z') }] }],
    interim: ['x', ask, {}, { messages: [{ id: 'm', role: 'assistant', text: choice, at, interim: true }] }],
  }))
    assert.equal(await admit(...args), undefined, name)
})

test('offers, reports and work for agents are not admitted', async () => {
  for (const [quote, state] of [
    ['Should I proceed with the already approved deployment?', 'decision'], ['Should I continue?', 'decision'], ['Would you like me to add more tests?', 'decision'],
    ['If you’d like, I can also tidy the docs.', 'review'], ['Shall I continue or stop here?', 'decision'],
    ['Continue with the next phase?', 'decision'], ['Let me know if you want changes.', 'decision'],
    ['The importer now reads both formats.', 'decision'], ['All 40 tests pass.', 'review'],
    ['I’ve updated the importer.', 'review'], [choice, 'update'], [choice, 'completed'], [choice, 'uncertain'], [choice, 'agent'],
  ])
    assert.equal(await admit(quote, { quote, stakes }, { state }), undefined, quote + ' ' + state)
})

test('later overrides and new messages remove a choice', async () => {
  const task = await read(choice, { quote: choice, stakes })
  assert.ok(admission({ ...task, revision: 'other', headline: 'Reworded' }))
  assert.equal(admission({ ...task, revision: 'other' })?.key, admission(task)?.key)
  for (const change of [
    { state: 'completed' }, { state: 'update' }, { suggestion: 'Do it' }, { analysis: 'pending' }, { settled: true },
    { status: 'running' }, { status: 'stopped' }, { judgment: undefined },
    { memory: { ...task.memory, evidence: [...task.memory.evidence, { id: 'n', role: 'user', text: 'Both', at }] } },
  ] as Partial<Task>[])
    assert.equal(admission({ ...task, ...change }), undefined, JSON.stringify(change).slice(0, 60))
})

test('a consequential finding is admitted, and an unusable title falls back to the subject', async () => {
  const quote = 'The importer lost 12 records when two runs overlapped.'
  const finding = await admit(quote, { quote, stakes }, { state: 'review', headline: 'Importer lost records' })
  assert.deepEqual([finding?.kind, finding?.title], ['finding', 'Importer lost records'])
  for (const headline of [quote, 'lost records', 'Lost 99 records', 'x'.repeat(101)])
    assert.equal((await admit(quote, { quote, stakes }, { state: 'review', headline }))?.title, 'Finding about Export format')
  assert.equal((await admit(quote, { quote, stakes }, { state: 'review', headline: quote }, { title: 'New thread' }))?.title, 'Finding in Atlas')
})

test('live requests and plans do not depend on the model', () => {
  const { task } = make('Working on it.')
  const approval = { id: 'a', request: 'a', kind: 'approval' as const, text: 'Let the agent push commits?', detail: 'git push', warning: 'This is public.' }
  const asks = ['One?', 'Two?'].map((text, i) => ({ id: 'q/' + i, request: 'q', kind: 'question' as const, text }))
  const running = { ...task, status: 'running' as const, state: 'update' as const }
  assert.deepEqual(admission({ ...running, pending: [...asks, approval] }), {
    kind: 'approval', key: '["env/a","a"]', title: 'Let the agent push commits?', why: 'This is public.', quote: 'git push',
  })
  assert.deepEqual(admission({ ...running, pending: asks }), {
    kind: 'question', key: '["env/a","q"]', title: 'Question about Export format', why: 'The agent is waiting for your answer.', quote: 'One?\n\nTwo?',
  })
  const plan = { ...task, planReady: true, state: 'uncertain' as const, analysis: 'failed' as const }
  assert.deepEqual([admission(plan)?.kind, admission(plan)?.key, admission(plan)?.quote], ['plan', '["env/a","m"]', 'Working on it.'])
  assert.equal(admission({ ...plan, state: 'completed' }), undefined)
})

test('measurements and images come only from the message', async () => {
  const quote = 'The cache made exports slower.'
  const media = async (body: string, measurements?: unknown) => {
    const a = await admit(quote + '\n' + body, { quote, stakes, measurements }, { state: 'review' })
    assert.ok(a)
    return a
  }
  const items = (a: number, b: number, unit = 'ms') => [{ label: 'Cached', value: a, unit }, { label: 'Direct', value: b, unit }]
  const table = '| Variant | Runs | Latency (ms) |\n|---|---:|---:|\n| **Cached** | 5 | 1,200 |\n| Direct | 7 | 80.5 |'
  assert.deepEqual((await media('Cached: 120 ms, Direct: 80 ms.', items(120, 80))).measurements, items(120, 80))
  assert.deepEqual((await media(table, items(1200, 80.5))).measurements, items(1200, 80.5))
  assert.deepEqual((await media('- Cached: 0.32\n- Direct: 0.41', items(0.32, 0.41, ''))).measurements, items(0.32, 0.41, ''))
  for (const [body, m] of [
    ['Cached: 120 ms, Direct: 80 ms.', items(80, 120)], ['Cached: 120 ms, Direct: 80 ms.', items(120, 80, 's')],
    ['Cached: 120 ms, Direct: 80 ms.', items(120, 80, '')], ['Cached: 120 ms, Direct: 80 ms.', items(120, 80).slice(1)],
    ['Cached target 120 ms, Direct: 80 ms.', items(120, 80)], ['Cached: 120–140 ms, Direct: 80 ms.', items(120, 80)],
    [table, items(5, 7)], [table, items(1200, 7)], ['No numbers.', items(120, 80)], ['x', 'bad'], ['x', [null, null]],
  ] as [string, unknown][])
    assert.equal((await media(body, m)).measurements, undefined, body + JSON.stringify(m))

  assert.deepEqual((await media('![Latency](https://example.test/a_(1).png "t") ![x](http://example.test/b.png) [y](https://example.test/c.png)\n```\n![z](https://example.test/d.png)\n```')).images,
    [{ label: 'Latency', url: 'https://example.test/a_(1).png' }])
})
