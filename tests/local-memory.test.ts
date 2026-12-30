import test from 'node:test'
import assert from 'node:assert/strict'
import { localMemory } from '../src/local-memory.js'
import type { MemoryHit } from '../src/memory-types.js'
import { Store } from '../src/store.js'
import type { Message, Task, Thread } from '../src/types.js'

const user = (id: string, text: string, day: number): Message => ({
  id,
  role: 'user',
  text,
  at: `2026-01-0${day}T00:00:00.000Z`,
})
function setup() {
  const store = new Store(':memory:')
  const task = (id: string, messages: Message[], memory = {}) => {
    const t = {
      id,
      title: 'Fix parser ' + id,
      project: 'Example',
      url: 'https://t3.test/' + id,
      memory: { decisions: [], constraints: [], evidence: [], ...memory },
    } as unknown as Task
    store.set('task/' + id, t)
    store.set('source/' + id, { messages } as unknown as Thread)
    return t
  }
  const action = (hit: MemoryHit) =>
    store.db
      .prepare('insert into memory_actions(id,entry) values(?,?)')
      .run(crypto.randomUUID(), JSON.stringify(hit))
  return { store, task, action }
}
const texts = (hits: MemoryHit[]) => hits.map((h) => h.text)

test('labels agent evidence as neither yours nor the supervisor\'s', () => {
  const { store, task } = setup()
  store.set('automatic/m1', true)
  store.set('agent/m1', 'Export report')
  const hits = localMemory(store, 'export', [task('env:a', [user('m1', 'Export report', 1)])])
  assert.deepEqual(hits.map((h) => h.kind), ['Agent evidence'])
})

test('searches every saved kind and tells supervisor instructions from yours', () => {
  const { store, task, action } = setup()
  store.set('automatic/m2', true)
  const t = task(
    'env:a',
    [
      user('m1', 'Never use tabs', 1),
      user('m2', 'Run the lint', 2),
      { ...user('m3', 'Working. Chose spaces.', 3), role: 'assistant' },
    ],
    { constraints: ['Never use tabs'], decisions: ['Agent: Chose spaces.'] },
  )
  const d = { id: t.id, title: t.title, mode: 'supervised' as const }
  const key = JSON.stringify([t.id, 'req-1'])
  store.record(key, { ...d, at: '2026-01-04', action: 'Approved', reason: 'Routine check.' })
  store.record(JSON.stringify([3, JSON.stringify([t.id, 'req-2']), 'supervised']), {
    ...d,
    at: '2026-01-05',
    action: 'Needs you',
    reason: 'Unrequested.',
    suggestion: 'Investigate flaky test',
  })
  action({ kind: 'Your action', title: t.title, text: 'Stopped', thread: t.id, at: '2026-01-06' })
  action({ kind: 'Your action', title: t.title, text: 'Never use tabs', thread: t.id, ref: 'm1' })
  store.set('prefs', {
    supervision: { mode: 'supervised', projects: {}, sessions: {}, instructions: 'Keep changes small' },
    rules: { delegate: false, review: true, always: ['pricing'], reviewer: '' },
  })
  assert.deepEqual(
    localMemory(store, '', [t]).map((h) => [h.kind, h.text, h.ref]),
    [
      ['Your action', 'Stopped', undefined],
      ['Supervisor decision', 'Needs you\nUnrequested.\nInvestigate flaky test', 'req-2'],
      ['Supervisor decision', 'Approved\nRoutine check.', 'req-1'],
      ['Decision', 'Agent: Chose spaces.', 'm3'],
      ['Supervisor instruction', 'Run the lint', 'm2'],
      ['Your instruction', 'Never use tabs', 'm1'],
      ['Standing instruction', 'Keep changes small', undefined],
      ['Always-ask rule', 'pricing', undefined],
    ],
  )
  assert.deepEqual(localMemory(store, 'TABS never', [t]), [
    {
      kind: 'Your instruction',
      title: t.title,
      text: 'Never use tabs',
      at: '2026-01-01T00:00:00.000Z',
      project: 'Example',
      thread: 'env:a',
      url: t.url,
      ref: 'm1',
    },
  ])
  assert.deepEqual(texts(localMemory(store, 'req-1', [t])), ['Approved\nRoutine check.'])
  assert.equal(localMemory(store, 't3.test/env:a lint', [t]).length, 1)
  assert.deepEqual(localMemory(store, 'tabs missing', [t]), [])
})

test('never returns other threads, private chats or credentials', () => {
  const { store, task, action } = setup()
  const t = task('env:a', [user('m1', 'password: hunter2', 1)])
  const other = task('env:b', [user('m2', 'outside', 1)], { decisions: ['outside decision'] })
  store.record(JSON.stringify([other.id, 'r']), {
    id: other.id,
    title: 'outside',
    at: '2026-01-01',
    mode: 'supervised',
    action: 'Approved',
    reason: 'outside',
  })
  action({ kind: 'Your action', title: 'outside', text: 'outside', thread: other.id })
  action({ kind: 'Your action', title: 'outside', text: 'outside, no thread', project: 'Example' })
  store.set('chat/' + t.id, {
    draft: 'outside draft',
    entries: [{ question: 'outside', answer: 'outside', at: '' }],
  })
  assert.deepEqual(localMemory(store, 'outside', [t]), [])
  assert.deepEqual(localMemory(store, 'hunter2', [t]), [])
  assert.deepEqual(texts(localMemory(store, '', [t])), ['password: [hidden]'])
})

test('ranks content over ids, then newest first, and keeps repeated instructions', () => {
  const { store, task } = setup()
  const t = task('env:a', [
    user('m1', 'continue', 1),
    user('lint-3', 'something else', 3),
    user('m2', 'continue', 2),
    user('m4', 'run lint', 1),
  ])
  assert.deepEqual(
    localMemory(store, 'continue', [t]).map((h) => h.ref),
    ['m2', 'm1'],
  )
  assert.deepEqual(
    localMemory(store, 'lint', [t]).map((h) => h.ref),
    ['m4', 'lint-3'],
  )
})

test('instructions outside the current snapshot remain searchable through saved evidence and objectives', () => {
  const { store, task } = setup()
  const t = task('env:a', [], {
    original: 'Use the standard palette',
    evidence: [user('early', 'Use lavender', 2)],
  })
  assert.equal(localMemory(store, 'lavender', [t])[0].ref, 'early')
  assert.equal(localMemory(store, 'standard palette', [t])[0].kind, 'Saved objective')
})

test('a saved question and answer can be followed to its exact answer message', () => {
  const { store, task } = setup()
  const t = task(
    'env:a',
    [{ ...user('question', 'Which color?', 1), role: 'assistant' }, user('answer', 'Teal', 2)],
    { decisions: ['Which color? → Teal'] },
  )
  assert.equal(localMemory(store, 'color teal', [t])[0].ref, 'answer')
})
