import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../src/store.js'
import { Observer } from '../src/sync.js'
import { metrics } from '../src/model.js'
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

/** A project with two chats, whose sorter records every prompt. Time moves only when a test moves it. */
function sorter(clock: TestContext['mock']) {
  clock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-02') })
  const { thread, store, source, sent } = setup()
  thread.pending = []
  thread.messages = [asked]
  const other: Thread = { ...thread, id: 'env/b', title: 'Write docs', messages: [{ ...asked, id: 'v', text: 'Write the docs.' }] }
  source.list = async () => ({ projects: [], threads: [{ ...thread }, { ...other }], canAct: true })
  const prompts: any[] = []
  const states: Record<string, string> = {}
  const item = (id: string) => ({
    id, state: states[id] ?? 'review', objective: 'Goal ' + id, headline: 'Headline', brief: 'Brief ' + id,
    next: '', why: '', priority: 1, related: [],
  })
  const analyst = {
    name: 'test',
    async generate({ user }: { user: string }) {
      const prompt = JSON.parse(user)
      prompts.push(prompt)
      assert.equal(Object.keys(prompt).at(-1), 'now')
      return JSON.stringify({ items: prompt.threads.filter((t: any) => t.messages || states[t.id]).map((t: any) => item(t.id)) })
    },
  }
  const o = new Observer(store, source, undefined, analyst)
  /** What the server does every 30 seconds. */
  const sync = async (seconds = 0) => {
    clock.timers.tick(seconds * 1000)
    await o.sync()
    await new Promise((done) => setImmediate(done))
  }
  return { thread, other, o, prompts, states, analyst, sync, sent }
}

test('managed activity stays visible without triggering or entering project analysis', async (t) => {
  const { thread, other, o, prompts, sync } = sorter(t.mock)
  o.store.set('managed/' + thread.id, true)
  await sync()
  assert.deepEqual(prompts[0].threads.map((row: Thread) => row.id), [other.id])
  thread.status = 'running'
  thread.revision = 'working'
  await sync()
  other.revision = 'edited'
  await sync()
  await sync(60)
  assert.equal(prompts.length, 2)
  assert.ok(!JSON.stringify(prompts[1]).includes(thread.id))
  thread.status = 'idle'
  thread.revision = 'finished'
  thread.messages.push({ ...asked, role: 'assistant', id: 'result', text: 'Completed the parser checks.' })
  await sync()
  await sync(600)
  const result = o.snapshot().tasks.find((row) => row.id === thread.id)!
  assert.equal(result.state, 'update')
  assert.equal(result.memory.evidence.at(-1)?.id, 'result')
  thread.pending = [{ id: 'a', request: 'a', kind: 'approval', text: 'Run checks?' }]
  thread.revision = 'asking'
  await sync()
  await sync(600)
  assert.equal(o.snapshot().tasks.find((row) => row.id === thread.id)?.pending[0].id, 'a')
  assert.equal(prompts.length, 2)
})

test('routine changes are sorted together after a quiet minute, sending unchanged threads as summaries', async (t) => {
  const { thread, other, o, prompts, sync } = sorter(t.mock)
  await sync()
  assert.equal(prompts.length, 1) // A project that was never sorted does not wait.
  thread.revision = '2'
  await sync(30)
  thread.revision = '3'
  await sync(30)
  await sync(30)
  assert.equal(prompts.length, 1)
  assert.equal(o.snapshot().tasks.find((x) => x.id === other.id)!.brief, 'Brief env/b') // Still shown while waiting.
  await sync(30)
  assert.equal(prompts.length, 2)
  const [unchanged, changed] = prompts[1].threads
  assert.deepEqual([unchanged.id, unchanged.messages, unchanged.summary.brief], [other.id, undefined, 'Brief env/b'])
  assert.deepEqual([changed.id, changed.messages.length, changed.summary.brief], [thread.id, 1, 'Brief ' + thread.id])
  // The sorter left the unchanged thread out, so its judgment stands.
  assert.equal(o.tasks.get(other.id)!.judgment!.priority, 1)
  await sync(600)
  assert.equal(prompts.length, 2)
})

test('a busy project is sorted within five minutes and a live approval at once', async (t) => {
  const { thread, prompts, sync } = sorter(t.mock)
  await sync()
  for (let i = 0; i < 11; i++) {
    thread.revision = 'busy' + i
    await sync(30)
  }
  assert.equal(prompts.length, 2)
  thread.revision = 'asks'
  thread.pending = [{ id: 'a', request: 'a', kind: 'approval', text: 'Run checks?' }]
  await sync()
  assert.equal(prompts.length, 3)
  assert.equal(prompts[2].threads.at(-1).pending[0].request, 'a')
})

test('an outdated sort is counted, discarded and grouped with the change, and a failed one waits to retry', async (t) => {
  const { thread, o, analyst, prompts, sync } = sorter(t.mock)
  await sync()
  const discarded = metrics.sortDiscarded
  const { generate } = analyst
  analyst.generate = async (p) => {
    const result = await generate(p)
    thread.revision = 'newer'
    await o.sync()
    return result
  }
  thread.revision = '2'
  await sync()
  await sync(60)
  await sync()
  assert.equal(metrics.sortDiscarded, discarded + 1)
  assert.equal(prompts.length, 2)
  assert.equal(o.tasks.get(thread.id)!.judgment, undefined)
  analyst.generate = async (p) => (await generate(p), '{bad')
  await sync(60)
  assert.equal(prompts.length, 3)
  assert.equal(o.tasks.get(thread.id)!.analysis, 'failed')
  await sync(30)
  await sync(30)
  assert.equal(prompts.length, 3)
  analyst.generate = generate
  await sync(30)
  assert.equal(prompts.length, 4)
  assert.ok(o.tasks.get(thread.id)!.judgment)
})

test('changed rules are applied at once, and a summary is read in full before its chat can be settled', async (t) => {
  const { other, o, prompts, states, sync, sent } = sorter(t.mock)
  await sync()
  states[other.id] = 'completed'
  o.configure({ rules: { delegate: false, review: true, always: ['deploy'], reviewer: '' } })
  await o.infer()
  assert.equal(prompts.length, 3)
  assert.ok(prompts[1].threads.every((x: any) => !x.messages && x.summary))
  assert.deepEqual(prompts[2].threads.map((x: any) => [x.id, x.messages.length]), [[other.id, 1]])
  await sync()
  assert.deepEqual(sent, [{ type: 'settle' }])
})

test('a long thread keeps its request, newer instructions and latest messages, and is read in full before settling', async (t) => {
  const { thread, o, prompts, states, sync } = sorter(t.mock)
  const long = Array.from({ length: 60 }, (_, i) => ({
    id: 'm' + i, role: 'assistant' as const, at: '2026-01-01T00:' + String(i).padStart(2, '0'), text: `Report ${i}. ` + 'x'.repeat(4000),
  }))
  thread.messages = [asked, ...long.slice(0, 20), { ...asked, id: 'u2', at: '2026-01-01T00:19:30', text: 'Never touch the lexer.' }, ...long.slice(20)]
  await sync()
  const [sentThread] = prompts[0].threads.filter((x: any) => x.id === thread.id)
  const texts: string[] = sentThread.messages.map((m: string[]) => m[2])
  assert.equal(sentThread.partial, true)
  assert.ok(texts.join('').length <= 24_000)
  assert.equal(texts[0], asked.text)
  assert.ok(texts.includes('Never touch the lexer.'))
  assert.match(texts.at(-1)!, /^Report 59\./)
  assert.equal(prompts.length, 1)
  states[thread.id] = 'completed'
  thread.revision = '2'
  await sync()
  await sync(60)
  assert.equal(prompts.length, 3)
  assert.deepEqual(prompts[2].threads.map((x: any) => [x.id, x.messages.length, x.partial]), [[thread.id, 62, undefined]])
  assert.equal(o.tasks.get(thread.id)!.state, 'completed')
})

test('a restart can reuse judgments saved by the previous sorter', async (t) => {
  const { other, o, sync } = sorter(t.mock)
  await sync()
  const saved = { ...o.tasks.get(other.id)! }
  delete saved.summary
  o.store.save(saved, other)
  const reopened = new Observer(o.store, o.source)
  assert.equal(reopened.tasks.get(other.id)?.summary?.brief, saved.brief)
})
