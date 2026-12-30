import test from 'node:test'
import assert from 'node:assert/strict'
import { Store, preferences } from '../src/store.js'
import { Observer } from '../src/sync.js'
import { decide, modeFor } from '../src/supervisor.js'
import { normalize } from '../src/t3.js'
import { brief } from '../src/briefing.js'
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
const continuation = { origin: 'continuation', evidence: { message: 'u', quote: 'Fix the parser' } }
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
      asked,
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
        ...continuation,
        ...(action === 'delegate' && { origin: 'independent' }),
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
    asked,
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
    messages: [asked, { ...thread.messages[1], text: 'Should I run the tests?' }],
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
    JSON.stringify({ scope: 'routine', action: 'reply', ...continuation, text: 'Run tests', reason: 'In scope' })
  const o = new Observer(store, source, model, analyst)
  await o.sync()
  await o.infer()
  await o.supervise()
  // The chat with work left gets a reply. The finished one is settled.
  assert.deepEqual(sent, [{ type: 'reply', text: 'Run tests', when: 'next' }, { type: 'settle' }])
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
  assert.equal(sent.length, 2)
})

test('finished chats are settled once per run, and never while you want them open', async () => {
  const { thread, store, source, sent, s } = setup()
  thread.pending = []
  let state = 'completed'
  const analyst = {
    name: 'test',
    generate: async () => JSON.stringify({ items: [{
      id: thread.id, state, objective: '', headline: 'Parser', brief: 'Done.', next: '', why: '', priority: 1, related: [],
    }] }),
  }
  const o = new Observer(store, source, undefined, analyst)
  const settled = async (change: Partial<Thread> = {}) => {
    Object.assign(thread, change, { revision: thread.revision + '+' })
    await o.sync()
    await o.infer()
    await o.sync()
    return sent.splice(0).length
  }
  o.configure({ supervision: { ...s, mode: 'manual' } })
  assert.equal(await settled({ runId: 'one' }), 0)
  o.configure({ supervision: { ...s, mode: 'supervised' } })
  assert.equal(await settled({ keep: true }), 0)
  assert.equal(await settled({ keep: false, status: 'running' }), 0)
  state = 'decision'
  assert.equal(await settled({ status: 'idle' }), 0)
  state = 'completed'
  o.configure({ later: { [thread.id]: '2099-01-01' } })
  assert.equal(await settled(), 0)
  o.configure({ later: {} })
  source.act = async () => { throw Error('T3 did not confirm this.') }
  assert.equal(await settled(), 0)
  source.act = async (_, a) => void sent.push(a)
  assert.equal(await settled(), 1)
  assert.equal(o.snapshot().history[0].action, 'Settled')
  assert.equal(await settled(), 0) // reopened by hand after the same run
  assert.equal(await settled({ runId: 'two' }), 1)
  state = 'review'
  assert.equal(await settled({ runId: 'three' }), 0)
  o.configure({ reviewed: { [thread.id]: thread.revision } })
  await o.sync()
  assert.deepEqual(sent, [{ type: 'settle' }])
})

test('a previous merge in a report does not prevent routine follow-up verification', async () => {
  const { thread, store, model, observer } = setup()
  thread.pending = []
  thread.messages = [asked, {role:'assistant', text:'The parser was merged. Verify the results?', at:thread.updated,id:'msg'}]
  await observer.sync()
  const task = {...observer.tasks.get(thread.id)!, judgment:{agent:true,priority:10,related:[]},action:'Check existing logs'}
  model.generate=async()=>JSON.stringify({...continuation,action:'reply',scope:'routine',text:'Check existing logs',reason:'Check results.'})
  assert.equal((await decide(model,store.prefs(),task,thread)).action?.type,'reply')
  task.action='Delete logs'
  assert.equal((await decide(model,store.prefs(),task,thread)).action,undefined)
})

async function route(mode: Mode, decision: object, automated?: Set<string>) {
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
  const { reason, ...result } = await decide(model, prefs, observer.tasks.get(thread.id)!, thread, automated)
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

test('an incidental voice failure is suggested in Supervised and delegated in Autonomous, never replied', async () => {
  const fix = { action: 'delegate', origin: 'unsolicited' }
  for (const scope of ['routine', 'product']) {
    assert.deepEqual(await route('supervised', { ...fix, scope }), { suggestion: 'Do it.' })
    assert.deepEqual(await route('autonomous', { ...fix, scope }), delegate)
  }
  for (const mode of ['supervised', 'autonomous'] as const) {
    assert.deepEqual(await route(mode, { ...fix, action: 'reply', evidence: sort }), {})
    assert.deepEqual(await route(mode, { ...fix, scope: 'human' }), {})
    assert.deepEqual(await route(mode, { ...fix, text: 'Deploy the voice fix.' }), {})
  }
})

test('work without a classification or a real user request is never sent', async () => {
  for (const mode of ['supervised', 'autonomous'] as const) {
    for (const bad of [
      { evidence: sort },
      { origin: 'other', evidence: sort },
      { origin: 'continuation' },
      { origin: 'independent' },
      { origin: 'continuation', evidence: { message: 'u', quote: ' ' } },
      { origin: 'continuation', evidence: { message: 'u', quote: 'Fix the voice test' } },
      { origin: 'continuation', evidence: { message: 'x', quote: 'Sort the inbox' } },
      { origin: 'continuation', evidence: { message: 'm', quote: 'The voice test failed' } },
    ])
      for (const action of ['reply', 'delegate'])
        assert.deepEqual(await route(mode, { action, ...bad }), {}, JSON.stringify([action, bad]))
    assert.deepEqual(await route(mode, { action: 'delegate', origin: 'continuation', evidence: sort }), {})
    assert.deepEqual(await route(mode, { action: 'reply', origin: 'independent', evidence: slow }), {})
    // The supervisor's own earlier reply is stored by T3 as a user message.
    assert.deepEqual(
      await route(mode, { action: 'reply', origin: 'continuation', evidence: sort }, new Set(['u'])),
      {},
    )
  }
})

test('briefing receives the effective mode of each thread', async () => {
  const { thread, store, observer } = setup()
  await observer.sync()
  const prefs = store.prefs()
  prefs.supervision.projects.p = 'autonomous'
  let mode
  const model = {
    name: 'test',
    async generate({ user }: { user: string }) {
      mode = JSON.parse(user).threads[0].mode
      return '{"items":[]}'
    },
  }
  await assert.rejects(brief(model, [{ task: observer.tasks.get(thread.id)!, source: thread }], prefs))
  assert.equal(mode, 'autonomous')
})
