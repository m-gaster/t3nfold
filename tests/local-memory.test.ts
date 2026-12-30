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
