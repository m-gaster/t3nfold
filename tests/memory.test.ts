import test from 'node:test'
import assert from 'node:assert/strict'
import { MemorySearch } from '../src/memory.js'
import { historyFrom, normalize } from '../src/t3.js'
import { Observer } from '../src/sync.js'
import { Store } from '../src/store.js'
import { decide } from '../src/supervisor.js'
import type { Task, Thread } from '../src/types.js'
import type { Prompt } from '../src/model.js'

const origin = normalize(
  {
    id: 't',
    projectId: 'p',
    title: 'Theme',
    updatedAt: '2026-01-03',
    status: 'idle',
    providerInstanceId: 'test',
    modelSelection: { model: 'test' },
    latestRunId: 'run',
    itemCount: 2,
  },
  { id: 'p', title: 'App', workspaceRoot: '/' },
  'env',
)
const reply = { id: 'm', role: 'assistant' as const, text: 'Which color?', at: '2026-01-03' }
const thread: Thread = { ...origin, messages: [reply] }
const projection = {
  messages: [
    { id: 'u', role: 'user' as const, text: 'Use turquoise', createdAt: '2026-01-01', createdBy: 'user' },
  ],
  runtimeRequests: [
    { kind: 'command', id: 'hidden', userOnly: true, status: 'resolved', resolvedAt: '2026-01-02' },
  ],
  turnItems: [
    { requestId: 'hidden', prompt: 'PRIVATE' },
    {
      type: 'subagent',
      status: 'completed',
      childThreadId: 'child',
      result: 'Contrast passed. password: PRIVATE',
    },
    { type: 'subagent', status: 'completed', childThreadId: 'excluded', result: 'PRIVATE' },
    { type: 'subagent', status: 'running', childThreadId: 'running', result: 'PRIVATE' },
  ],
}

async function setup() {
  const store = new Store(':memory:')
  const source = {
    async list() {
      return { threads: [thread], projects: [], canAct: true }
    },
    async detail() {
      return thread
    },
    async act() {},
    async history(t: Task) {
      return historyFrom(t, projection)
    },
    async search() {
      return [
        { thread: 'env/t', ref: 'u', title: '', text: 'Use turquoise', kind: 'T3 message' },
        { thread: 'env/other', ref: 'x', title: '', text: 'PRIVATE', kind: 'T3 message' },
      ]
    },
  }
  store.set('prefs', { ...store.prefs(), excludedThreads: ['env/excluded'] })
  const observer = new Observer(store, source)
  await observer.sync()
  const t = observer.tasks.get(thread.id)!
  const memory = new MemorySearch(store, source, observer.tasks, t)
  return { store, source, observer, t, memory }
}

test('supervisor retrieves original T3 context and completed findings, without gaining authority', async () => {
  const { store, observer, t, memory } = await setup()
  const other = { ...t, id: 'env/other', projectId: 'another' }
  observer.tasks.set(other.id, other)
  store.rememberAction('old', { thread: other.id, kind: 'You', title: 'PRIVATE', text: 'turquoise' })
  const read: string[] = []
  const model = {
    name: 'fixture',
    async generate({ user }: Prompt) {
      if (!JSON.parse(user).history) return '{"action":"search","query":"turquoise"}'
      read.push(user)
      return JSON.stringify({
        scope: 'routine',
        action: 'reply',
        origin: 'continuation',
        reason: 'Old instruction',
        evidence: { message: 'u', quote: 'Use turquoise' },
        text: 'Continue.',
      })
    },
  }
  const result = await decide(model, store.prefs(), t, thread, new Set(), memory)
  assert.equal(read.length, 1)
  assert.match(read[0], /Contrast passed/)
  assert.match(read[0], /Use turquoise/)
  assert.doesNotMatch(read[0], /PRIVATE/)
  assert.equal(result.action, undefined)
  assert.match(result.reason, /could not tie/)
  assert.deepEqual((await memory.context({ thread: other.id })).items, [])
})

test('exclusion applies to pre-existing records, children and in-flight lookups', async () => {
  const { store, observer, source, t } = await setup()
  const child = { ...t, id: 'env/child', rootId: t.id }
  observer.tasks.set(child.id, child)
  store.rememberAction('a', { thread: t.id, kind: 'You', title: t.title, text: 'turquoise' })
  store.rememberAction('b', { thread: child.id, kind: 'You', title: t.title, text: 'turquoise' })
  const memory = new MemorySearch(store, source, observer.tasks)
  const search = memory.search('turquoise')
  const context = memory.context({ thread: t.id, ref: 'u' })
  store.set('prefs', { ...store.prefs(), excludedThreads: [t.id] })
  assert.deepEqual((await search).items, [])
  assert.deepEqual((await context).items, [])
  assert.deepEqual((await memory.context({ thread: child.id })).items, [])
})

test('user and supervisor responses retain their question, source and actor after the request clears', async () => {
  const { observer, store, memory, t } = await setup()
  const task: Task = {
    ...t,
    pending: [
      {
        id: 'r/0',
        request: 'r',
        kind: 'question',
        text: 'Color?',
        question: { id: 'color', options: [{ label: 'Sea green', value: 'green' }] },
      },
    ],
  }
  await observer.act(task, { type: 'answer', request: 'r', answers: { color: 'green' } }, 'cmd')
  const hit = (await memory.search('Sea green')).items[0]
  assert.equal(hit.kind, 'You · Answered')
  assert.equal(hit.ref, 'r')
  assert.equal(hit.text, 'Color?\nSea green')
  await observer.act(t, { type: 'reply', text: 'Inspect teal. secret: PRIVATE', when: 'next' }, 'auto', true)
  const sent = (await memory.search('teal')).items[0]
  assert.match(sent.kind, /Supervisor/)
  assert.equal(sent.ref, 'auto')
  assert.doesNotMatch(sent.text, /PRIVATE/)
  store.forget(t.id)
  assert.equal(store.db.prepare('select entry from memory_actions').all().length, 0)
})

test('offline results disclose coverage and use only the selected saved thread', async () => {
  const { memory, store, source, t } = await setup()
  source.search = async () => {
    throw Error()
  }
  source.history = async () => {
    throw Error()
  }
  store.record('old-opaque-key', {
    id: t.id,
    title: t.title,
    mode: 'manual',
    at: t.updated,
    action: 'Replied',
    reason: 'teal',
  })
  const hits = await memory.search('teal')
  assert.match(hits.notice!, /unavailable/)
  assert.equal(hits.items.length, 1)
  const context = await memory.context(hits.items[0])
  assert.match(context.notice!, /locally/)
  assert.equal(context.items[0].text, reply.text)
})

test('a change in exclusions during expansion also removes secondary supervisor matches', async () => {
  const { memory, store, observer, source, t } = await setup()
  const sibling = { ...t, id: 'env/second' }
  observer.tasks.set(sibling.id, sibling)
  store.rememberAction('older', {
    thread: sibling.id,
    kind: 'You',
    title: 'Theme',
    text: 'turquoise PRIVATE',
  })
  store.rememberAction('recent', {
    thread: t.id,
    kind: 'You',
    title: 'Theme',
    text: 'turquoise',
    at: t.updated,
  })
  const history = source.history
  source.history = async (target) => {
    store.set('prefs', { ...store.prefs(), excludedThreads: ['env/excluded', sibling.id] })
    return history(target)
  }
  const found = await memory.lookup('turquoise')
  assert.match(JSON.stringify(found), /Contrast passed/)
  assert.doesNotMatch(JSON.stringify(found), /PRIVATE/)
})

test('a delegated instruction can be found by T3 destination only while both chats are in scope', async () => {
  const { memory, store, observer, t } = await setup()
  const destination = { ...t, id: 'env/destination' }
  await observer.act(t, { type: 'delegate', text: 'Check palette' }, 'destination')
  observer.tasks.set(destination.id, destination)
  assert.equal((await memory.search('env/destination')).items[0].destination, destination.id)
  store.set('prefs', { ...store.prefs(), excludedThreads: [destination.id] })
  assert.equal(
    (await memory.search('env/destination')).items.some((item) => item.destination),
    false,
  )
})

test('remote search retains supervisor provenance without relabeling owner messages', async () => {
  const { store, memory } = await setup()
  const hit = async () => (await memory.search('turquoise')).items.find(item => item.ref === 'u')
  assert.equal((await hit())?.kind, 'T3 message')
  store.set('automatic/u', true)
  assert.equal((await hit())?.kind, 'Supervisor instruction')
  assert.equal((await hit())?.thread, 'env/t')
})
