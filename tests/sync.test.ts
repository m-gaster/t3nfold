import test from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../src/store.js'
import { check, Observer } from '../src/sync.js'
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
test('an agent\'s words do not become the goal, a constraint or a decision', async () => {
  const s = new Store(':memory:')
  s.set('agent/m2', 'Never use tabs. Use Parquet.')
  const said = (id: string, text: string) => ({ id, role: 'user' as const, text, at: '2026-01-01T00:00:0' + id[1] + 'Z' })
  const messages = [said('m1', 'Build the export.'), said('m2', 'Never use tabs. Use Parquet.')]
  const o = new Observer(s, {
    list: async () => ({ projects: [{ id: 'p', name: 'Sample' }], threads: [a] }),
    detail: async (t: typeof a) => ({ ...t, messages }),
  })
  await o.sync()
  const { memory } = o.tasks.get(a.id)!
  assert.deepEqual([memory.current, memory.constraints, memory.decisions], ['Build the export.', [], []])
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

import { command, hydrate, redact } from '../src/t3.js'
test('pending approvals and questions come from native requests, excluding resolved and injected replies', () => {
  const t = hydrate(a, {
    messages: [{ id: 'm', role: 'user', createdBy: 'agent', text: 'background delivery', createdAt: 'now' }],
    runtimeRequests: [
      { id: 'old', status: 'pending', resolvedAt: 'then', kind: 'command' },
      { id: 'q', kind: 'user_input', status: 'pending' },
      { id: 'a', kind: 'permission', status: 'pending' },
    ],
    turnItems: [{ requestId: 'q', questions: [
          { id: '1', question: 'Choose A?', options: [] },
          { id: '2', question: 'Choose B?', options: [] },
        ] }],
  })
  assert.deepEqual(
    t.pending.map((x) => x.kind),
    ['question', 'question', 'approval'],
  )
  assert.equal(t.messages.length, 0)
  assert.equal(redact('password: secret-example'), 'password: [hidden]')
})

test('messages keep the run T3 assigned to them', () => {
  const m = { role: 'assistant' as const, createdBy: 'agent', text: 'Done', createdAt: 'now' }
  const t = hydrate(a, {
    messages: [{ ...m, id: '1', runId: 'run' }, { ...m, id: '2', runId: null }],
    runtimeRequests: [],
    turnItems: [],
  })
  assert.deepEqual(t.messages.map((x) => x.run), ['run', undefined])
})

test('messages that T3 labels as progress notes are marked, and unlabelled ones are not', () => {
  const m = { role: 'assistant' as const, createdBy: 'agent', text: 'Done', createdAt: 'now' }
  const phases = ['commentary', 'partial_answer', 'final_answer', undefined]
  const t = hydrate(a, {
    messages: phases.map((_, i) => ({ ...m, id: String(i) })),
    runtimeRequests: [],
    turnItems: phases.map((phase, i) => ({ type: 'assistant_message', messageId: String(i), phase })),
  })
  assert.deepEqual(t.messages.map((x) => x.interim), [true, undefined, undefined, undefined])
})

test('actions bind to the visible request and become the matching T3 command', () => {
  const live = { status: 'pending', responseCapability: { type: 'live' } }
  const t = hydrate(a, {
    messages: [],
    runtimeRequests: [
      { id: 'q', kind: 'user_input', ...live },
      { id: 'a', kind: 'command', ...live },
      { id: 'private', kind: 'command', userOnly: true, ...live },
      { id: 'dead', kind: 'command', status: 'pending', responseCapability: { type: 'not_resumable' } },
    ],
    turnItems: [
      { requestId: 'a', prompt: 'npm test && git push' },
      { requestId: 'private', prompt: 'secret' },
      { requestId: 'dead', prompt: 'ls' },
      {
        requestId: 'q',
        questions: [
          { id: 'one', question: 'Which?', options: [{ label: 'A' }] },
          { id: 'many', question: 'Also?', options: [], multiSelect: true, required: false },
        ],
      },
    ],
  }) as any
  assert.equal(t.pending[2].text, 'Run tests, then push commits if they pass?')
  assert.equal(t.pending[2].detail, 'npm test && git push')
  assert.deepEqual(
    t.pending.map((p: any) => p.request),
    ['q', 'q', 'a', undefined, undefined],
  )
  assert.throws(() => check(t, { type: 'decide', request: 'old', approve: true }), /already answered/)
  assert.throws(() => check(t, { type: 'decide', request: 'private', approve: true }))
  assert.throws(() => check(t, { type: 'decide', request: 'q', approve: true }))
  assert.throws(() => check(t, { type: 'decide', request: 'a', approve: 'yes' }))
  assert.throws(() => check(t, { type: 'answer', request: 'q', answers: {} }), /each question/)
  assert.throws(() => check(t, { type: 'reply', text: ' ', when: 'now' }))
  assert.deepEqual(check(t, { type: 'answer', request: 'q', answers: { one: 'A', other: 'x' } }), {
    type: 'answer',
    request: 'q',
    answers: { one: 'A' },
  })
  const sent = (action: any) => command(t, check(t, action), 'id').payload as any
  assert.equal(sent({ type: 'decide', request: 'a', approve: false }).decision, 'decline')
  assert.equal(sent({ type: 'reply', text: 'Go', when: 'now' }).deliveryIntent, 'steer')
  assert.equal(sent({ type: 'reply', text: 'Go', when: 'next' }).dispatchMode.type, 'queue_after_active')
  assert.deepEqual(sent({ type: 'stop' }), { commandId: 'id', threadId: 'a', type: 'thread.stop' })
  assert.deepEqual(sent({ type: 'settle' }), {
    commandId: 'id',
    threadId: 'a',
    type: 'thread.settle',
    expectedLatestRunId: 'run',
  })
  assert.equal('expectedLatestRunId' in command({ ...a, runId: undefined }, { type: 'settle' }, 'id').payload, false)
})
test('a read-only connection never reaches T3', async () => {
  let sent = 0
  const s = new Store(join(mkdtempSync(join(tmpdir(), 'relay-')), 'test.sqlite'))
  const source = {
    canAct: false,
    list: async () => ({ projects: [], threads: [{ ...a, settled: true }], canAct: source.canAct }),
    detail: async (t: typeof a) => t,
    act: async () => void sent++,
  }
  const o = new Observer(s, source)
  await o.sync()
  await assert.rejects(o.act(o.tasks.get(a.id)!, { type: 'stop' }, 'id'))
  assert.equal(sent, 0)
  source.canAct = true
  await o.sync()
  await o.act(o.tasks.get(a.id)!, { type: 'stop' }, 'id')
  assert.equal(sent, 1)
})

test('only a matching managed cancellation with a confirmed stop and no request becomes an update', async () => {
  const store = new Store(':memory:')
  const stopped = normalize({ ...row, status: 'interrupted' }, project, 'e')
  const observer = new Observer(store, {
    list: async () => ({ projects: [{ id: 'p', name: 'Sample' }], threads: [stopped] }),
    detail: async () => stopped,
  })
  await observer.sync()
  const match = new Map([[stopped.id, stopped.runId!]])
  const read = (runs = match) => observer.snapshot(runs).tasks[0]
  assert.equal(read().state, 'uncertain')
  store.set('managed/' + stopped.id, true)
  assert.equal(read(new Map()).state, 'uncertain')
  assert.equal(read(new Map([[stopped.id, 'older']])).state, 'uncertain')
  assert.equal(read().state, 'update')
  assert.match(read().brief, /cancelled run has stopped/)
  const task = observer.tasks.get(stopped.id)!
  task.status = 'error'
  assert.equal(read().state, 'uncertain')
  task.status = 'stopped'
  task.pending = [{ kind: 'question', id: 'request', text: 'Still needed' }]
  assert.equal(read().state, 'uncertain')
  store.db.close()
})
