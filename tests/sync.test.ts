import test from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../src/store.js'
import { Observer } from '../src/sync.js'
import { normalize } from '../src/t3.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const row = {
  id: 'a',
  projectId: 'p',
  title: 'Same title',
  link: 'https://app.t3.codes/threads/e/a',
  updatedAt: '2026-01-01T00:00:00Z',
  status: 'completed',
  settled: false,
  archived: false,
  modelSelection: { model: 'fixture' },
  providerInstanceId: 'test',
  latestRunId: 'run',
  itemCount: 2,
}
const project = { id: 'p', title: 'Sample', workspaceRoot: '/example' }
const a = normalize(row, project, 'e')
const b = { ...a, id: 'e/b', url: 'https://app.t3.codes/threads/e/b' }
test('only canonical links can open and a finished turn is not settlement', () => {
  assert.equal(a.status, 'idle')
  assert.equal(a.settled, false)
  assert.throws(() => normalize({ ...row, id: '..' }, project, 'e'))
  assert.throws(() => normalize({ ...row, id: 'a/b' }, project, 'e'))
})
test('reconciliation, exclusions, stale recovery, drafts and shadow decisions survive restart', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'relay-')), 'test.sqlite')
  let reads = 0,
    down = false,
    threads = [a, b]
  const source = {
    async list() {
      if (down) throw Error()
      return { projects: [{ id: 'p', name: 'Sample' }], threads }
    },
    async detail(t: typeof a) {
      reads++
      return {
        ...t,
        messages: [
          { id: 'm', role: 'assistant' as const, text: 'Which branch should I use?', at: t.updated },
        ],
      }
    },
  }
  let s = new Store(path),
    o = new Observer(s, source)
  await o.sync()
  await o.sync()
  assert.equal(reads, 2)
  assert.equal(o.tasks.get(a.id)?.state, 'decision')
  o.configure({ selected: b.id, later: { [a.id]: '2030-01-01' } })
  s.set('chat/' + b.id, { draft: 'saved', entries: [] })
  s.db.close()
  s = new Store(path)
  o = new Observer(s, source)
  down = true
  await o.sync()
  assert.equal(o.online, false)
  assert.equal(o.tasks.size, 2)
  assert.equal(s.prefs().selected, b.id)
  assert.equal(s.chat(b.id).draft, 'saved')
  assert.equal(s.chat(a.id).draft, '')
  down = false
  threads = [{ ...a, revision: '2', title: 'New', settled: true }, b]
  await o.sync()
  assert.equal(o.online, true)
  assert.equal(reads, 2)
  assert.equal(o.tasks.get(a.id)?.state, 'completed')
  assert.equal(s.prefs().later[a.id], undefined)
  o.configure({ excludedThreads: [b.id] })
  await o.sync()
  assert.equal(o.tasks.has(b.id), false)
  assert.equal(s.tasks().length, 1)
  threads = []
  await o.sync()
  assert.equal(o.tasks.size, 0)
  assert.throws(() => o.configure({ priority: [42 as any] }))
  s.db.close()
})

import { hydrate, redact } from '../src/t3.js'
test('pending approvals and questions come from native requests, excluding resolved and injected replies', () => {
  const t = hydrate(a, {
    messages: [{ id: 'm', role: 'user', createdBy: 'agent', text: 'background delivery', createdAt: 'now' }],
    runtimeRequests: [
      { id: 'old', status: 'pending', resolvedAt: 'then', kind: 'command' },
      { id: 'q', kind: 'user_input', status: 'pending' },
      { id: 'a', kind: 'permission', status: 'pending' },
    ],
    turnItems: [{ requestId: 'q', questions: [{ question: 'Choose A?' }, { question: 'Choose B?' }] }],
  })
  assert.deepEqual(
    t.pending.map((x) => x.kind),
    ['question', 'question', 'approval'],
  )
  assert.equal(t.messages.length, 0)
  assert.equal(redact('password: secret-example'), 'password: [hidden]')
})
