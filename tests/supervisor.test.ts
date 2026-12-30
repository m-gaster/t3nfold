import test from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../src/store.js'
import { Observer } from '../src/sync.js'
import { decide } from '../src/supervisor.js'
import { normalize } from '../src/t3.js'
import type { Action, Mode, Thread } from '../src/types.js'

const base = normalize(
  {
    id: 'a',
    projectId: 'p',
    title: 'Fix parser',
    updatedAt: '2026-01-01',
    status: 'idle',
    modelSelection: { model: 'test' },
    providerInstanceId: 'test',
    itemCount: 1,
    latestRunId: 'run',
  },
  { id: 'p', title: 'Example', workspaceRoot: '/example' },
  'env',
)
const asked = { id: 'u', role: 'user' as const, at: base.updated, text: 'Fix the parser and run the tests.' }
function setup() {
  const store = new Store(':memory:')
  const thread: Thread = {
    ...base,
    pending: [
      {
        id: 'a',
        request: 'a',
        kind: 'approval',
        permission: 'command',
        text: 'Run checks?',
        detail: 'npm test',
      },
    ],
  }
  const sent: Action[] = []
  const source = {
    async list() {
      return { projects: [], threads: [thread], canAct: true }
    },
    async detail(t: Thread) {
      return t
    },
    async act(t: Thread, a: Action) {
      sent.push(a)
    },
  }
  const model = {
    name: 'fixture',
    async generate(_prompt: { system: string }) {
      return JSON.stringify({ scope: 'routine', action: 'approve', reason: 'Verify parser.' })
    },
  }
  const observer = new Observer(store, source, model)
  const run = async () => {
    await observer.sync()
    await observer.supervise()
  }
  return { store, thread, sent, source, model, observer, run, s: store.prefs().supervision }
}
test('one automatic approval across reconciliation and restart with a recorded explanation', async () => {
  const { observer, store, source, model, run, sent } = setup()
  await run()
  await run()
  const restarted = new Observer(store, source, model)
  await restarted.sync()
  await restarted.supervise()
  assert.deepEqual(sent, [{ type: 'decide', request: 'a', approve: true }])
  assert.equal(observer.snapshot().history[0].reason, 'Verify parser.')
})

test('human-only requests never reach the model even in Autonomous', async () => {
  for (const detail of ['git push origin live', 'rm -rf data', 'npm test && deploy', 'npm test', 'sudo ls']) {
    const { observer, model, thread, s, store, run, sent } = setup()
    thread.pending[0].detail = detail
    let calls = 0
    model.generate = async () => {
      calls++
      return ''
    }
    observer.configure({
      supervision: { ...s, mode: 'autonomous' },
      rules: { ...store.prefs().rules, always: ['npm test'] },
    })
    await run()
    assert.equal(calls, 0)
    assert.equal(sent.length, 0)
    assert.equal(store.history()[0].action, 'Needs you')
  }
})

test('manual switch, newer revision, missing permission and invalid model output prevent delivery', async () => {
  for (const scenario of ['manual', 'new', 'permission', 'invalid']) {
    const { observer, model, source, s, run, sent, thread } = setup()
    const original = model.generate
    model.generate = async (p) => {
      if (scenario === 'manual') observer.configure({ supervision: { ...s, mode: 'manual' } })
      if (scenario === 'new') thread.revision = 'changed'
      if (scenario === 'permission')
        source.list = async () => ({ projects: [], threads: [thread], canAct: false })
      return scenario === 'invalid' ? 'bad' : original(p)
    }
    await run()
    assert.equal(sent.length, 0)
  }
})

async function route(mode: Mode, decision: object) {
  const { thread, store, model, observer } = setup()
  thread.pending = []
  thread.launch = { modelSelection: { model: 'test' }, runtimeMode: 'default' }
  thread.messages = [
    { ...asked, text: 'Sort the inbox by recent activity. Separately, find out why startup is slow.' },
    { id: 'm', role: 'assistant', at: thread.updated, text: 'The inbox is sorted. The voice test failed. Should I fix it?' },
  ]
  await observer.sync()
  const prefs = store.prefs()
  prefs.supervision.mode = mode
  model.generate = async () => JSON.stringify({ scope: 'routine', reason: 'Useful.', text: 'Do it.', ...decision })
  const { reason, ...result } = await decide(model, prefs, observer.tasks.get(thread.id)!, thread)
  return result
}
const sort = { message: 'u', quote: 'Sort the inbox' }
const slow = { message: 'u', quote: 'find out why startup is slow' }
const reply = { action: { type: 'reply', text: 'Do it.', when: 'next' } }
const delegate = { action: { type: 'delegate', text: 'Do it.' } }

test('requested work continues in its thread and independent requests get a new one', async () => {
  for (const mode of ['supervised', 'autonomous'] as const) {
    assert.deepEqual(await route(mode, { action: 'reply', origin: 'continuation', evidence: sort }), reply)
    assert.deepEqual(await route(mode, { action: 'delegate', origin: 'independent', evidence: slow }), delegate)
  }
})
