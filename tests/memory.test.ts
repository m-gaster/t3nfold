import test from 'node:test'
import assert from 'node:assert/strict'
import { MemorySearch } from '../src/memory.js'
import { historyFrom, normalize } from '../src/t3.js'
import { Observer } from '../src/sync.js'
import { Store } from '../src/store.js'
import type { Task } from '../src/types.js'

const thread = normalize(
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
const projection = {
  messages: [
    { id: 'u', role: 'user' as const, text: 'Use turquoise', createdAt: '2026-01-01', createdBy: 'user' },
  ],
  runtimeRequests: [],
  turnItems: [],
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
      ]
    },
  }
  const observer = new Observer(store, source)
  await observer.sync()
  return { store, source, observer, t: observer.tasks.get(thread.id)! }
}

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
