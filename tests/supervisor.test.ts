import test from 'node:test'
import assert from 'node:assert/strict'
import { Store, preferences } from '../src/store.js'
import { Observer } from '../src/sync.js'
import { modeFor } from '../src/supervisor.js'
import { normalize } from '../src/t3.js'
import type { Action, Thread } from '../src/types.js'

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
test('legacy settings inherit Supervised, session overrides project, reset restores inheritance', () => {
  const { store, thread, s } = setup()
  store.set('prefs', { selected: 'saved' })
  assert.equal(store.prefs().selected, 'saved')
  assert.equal(modeFor(store.prefs().supervision, thread), 'supervised')
  s.mode = 'manual'
  s.projects.p = 'autonomous'
  s.sessions[thread.id] = 'supervised'
  assert.equal(modeFor(s, thread), 'supervised')
  delete s.sessions[thread.id]
  assert.equal(modeFor(s, thread), 'autonomous')
  delete s.projects.p
  assert.equal(modeFor(s, thread), 'manual')
  assert.throws(() => preferences(store.prefs(), { supervision: { ...s, projects: { p: 'bad' as any } } }))
})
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
test('project Manual suppresses inference, session Autonomous can resolve product questions', async () => {
  const { observer, model, thread, s, run, sent } = setup()
  thread.pending = [
    {
      kind: 'question',
      text: 'Which color?',
      request: 'r',
      id: 'r/0',
      question: { id: 'q', options: [{ label: 'Blue', value: 'blue' }] },
    },
  ]
  let calls = 0
  model.generate = async ({ system }) => {
    calls++
    assert.ok(system.includes('Prefer blue'))
    return JSON.stringify({
      scope: 'product',
      action: 'answer',
      answers: { q: 'Blue' },
      reason: 'Matches preference.',
    })
  }
  observer.configure({ supervision: { ...s, projects: { p: 'manual' } } })
  await run()
  assert.equal(calls, 0)
  observer.configure({ supervision: { ...s, instructions: 'Prefer blue' } })
  await observer.supervise()
  assert.equal(sent.length, 0)
  observer.configure({
    supervision: {
      ...s,
      instructions: 'Prefer blue',
      projects: { p: 'manual' },
      sessions: { [thread.id]: 'autonomous' },
    },
  })
  await observer.supervise()
  assert.deepEqual(sent, [{ type: 'answer', request: 'r', answers: { q: 'blue' } }])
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
test('text decisions can receive instructions or delegate, and a reviewed result leaves the inbox', async () => {
  for (const action of ['reply', 'delegate', 'complete']) {
    const { observer, thread, model, sent, run } = setup()
    thread.pending = []
    thread.launch = { modelSelection: { model: 'test' }, runtimeMode: 'default' }
    thread.messages = [
      {
        id: 'm',
        role: 'assistant',
        at: thread.updated,
        text: action === 'complete' ? 'The parser is ready for review.' : 'Which parser should I use?',
      },
    ]
    model.generate = async () =>
      JSON.stringify({
        scope: 'routine',
        action,
        text: 'Use the existing parser.',
        reason: 'Matches the brief.',
      })
    await run()
    if (action === 'complete') assert.equal(observer.snapshot().tasks[0].state, 'completed')
    else assert.equal(sent[0]?.type, action)
  }
})

test('AI reconciles threads before sending, caches results, and never acts on failed analysis', async () => {
  const { thread, source, store, model, sent } = setup()
  thread.pending = []
  thread.messages = [
    {
      role: 'assistant',
      text: 'Production releases require explicit approval.',
      id: 'm',
      at: thread.updated,
    },
  ]
  const other = {
    ...thread,
    id: 'env/b',
    title: 'Run tests',
    messages: [{ ...thread.messages[0], text: 'Should I run the tests?' }],
  }
  source.list = async () => ({ projects: [], threads: [thread, other], canAct: true })
  let calls = 0
  const analyst = {
    name: 'test',
    async generate({ user }: { user: string }) {
      calls++
      const { threads } = JSON.parse(user)
      assert.equal(threads.length, 2)
      return JSON.stringify({
        items: threads.map((t: Thread) => ({
          id: t.id,
          state: t.id === other.id ? 'agent' : 'completed',
          objective: 'Check parser',
          headline: 'Parser checks',
          brief: 'The tests remain.',
          next: 'Run tests',
          why: 'In scope',
          priority: 20,
          related: [other.id],
        })),
      })
    },
  }
  model.generate = async () =>
    JSON.stringify({ scope: 'routine', action: 'reply', text: 'Run tests', reason: 'In scope' })
  const o = new Observer(store, source, model, analyst)
  await o.sync()
  await o.infer()
  await o.supervise()
  assert.deepEqual(sent, [{ type: 'reply', text: 'Run tests', when: 'next' }])
  assert.equal(o.tasks.get(thread.id)?.state, 'completed')
  assert.deepEqual(o.tasks.get(thread.id)?.judgment?.related, [other.id])
  await o.sync()
  await o.infer()
  assert.equal(calls, 1)
  analyst.generate = async () => '{bad'
  other.revision = 'changed'
  await o.sync()
  await o.infer()
  await o.supervise()
  assert.equal(o.snapshot().tasks.filter((t) => t.analysis === 'failed').length, 2)
  assert.equal(sent.length, 1)
})

test('a previous merge in a report does not prevent routine follow-up verification', async () => {
  const { thread, store, model, observer } = setup()
  thread.pending = []
  thread.messages = [{role:'assistant', text:'The parser was merged. Verify the results?', at:thread.updated,id:'msg'}]
  await observer.sync()
  const task = {...observer.tasks.get(thread.id)!, judgment:{agent:true,priority:10,related:[]},action:'Check existing logs'}
  const {decide} = await import('../src/supervisor.js')
  model.generate=async()=>JSON.stringify({action:'reply',scope:'routine',text:'Check existing logs',reason:'Check results.'})
  assert.equal((await decide(model,store.prefs(),task,thread)).action?.type,'reply')
  task.action='Delete logs'
  assert.equal((await decide(model,store.prefs(),task,thread)).action,undefined)
})
