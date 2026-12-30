import { summarize } from '../src/intelligence.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, answer, enrich, modelName } from '../src/intelligence.js'
import { metrics, ollama, type Provider } from '../src/model.js'
import type { Message, Rules, Task, Thread } from '../src/types.js'

const rules: Rules = { delegate: true, review: true, always: [], reviewer: 'Astra' }
const chat = { draft: '', entries: [] }
const say = (n: number, role: Message['role'], text: string): Message => ({
  id: `m${n}`,
  role,
  text,
  at: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(),
})
const thread = (messages: Message[], extra: Partial<Thread> = {}): Thread => ({
  id: 't',
  environmentId: 'e',
  projectId: 'p',
  project: 'Demo',
  title: 'Build parser',
  url: 'http://localhost/t',
  repo: '',
  branch: 'main',
  cwd: '',
  agent: '',
  model: '',
  updated: '',
  revision: '',
  status: 'idle',
  settled: false,
  pending: [],
  messages,
  ...extra,
})
const agent = (text: string, extra: Partial<Thread> = {}, r = rules) =>
  analyze(thread([say(1, 'user', 'Build the parser.'), say(2, 'assistant', text)], extra), r)
const task = (text: string): Task => {
  const { messages, ...rest } = thread([])
  return { ...rest, ...agent(text), since: '' }
}
const fake = (text: string): Provider => ({ name: 'fake', generate: async () => text })

test('covers every state from idle text or native status', () => {
  const states = [
    agent('Reading files.', { status: 'running' }),
    agent('Which date format do you prefer?'),
    agent('The branch is clean. Should I deploy to production?'),
    agent('The parser is ready for review.'),
    agent("I'm blocked by a missing API key."),
    agent('Implemented the parser.', { status: 'error' }),
    agent('Implemented the parser. All 12 tests passed.'),
    agent('Implemented the lexer. Next, I will write the parser.'),
    agent('Implemented it.', { status: 'unknown' }),
  ].map((i) => i.state)
  assert.deepEqual(states, [
    'working',
    'decision',
    'approval',
    'review',
    'blocked',
    'error',
    'completed',
    'update',
    'uncertain',
  ])
  assert.equal(analyze(thread([]), rules).state, 'uncertain')
  assert.equal(analyze(thread([say(1, 'user', 'Build it.')]), rules).state, 'uncertain')
})

test('native state wins over text', () => {
  const pending = [
    { id: 'q', kind: 'question' as const, text: 'Use tabs?' },
    { id: 'a', kind: 'approval' as const, text: 'Run npm install' },
  ]
  assert.equal(
    agent('Everything is done.', { pending, status: 'running' }).headline,
    'Approve: Run npm install',
  )
  assert.equal(agent('Everything is done.', { pending: [pending[0]] }).state, 'decision')
  assert.equal(agent('Which one do you prefer?', { status: 'running' }).state, 'working')
  assert.equal(agent('Which one do you prefer?', { settled: true }).state, 'completed')
})

test('does not misread code, quotes, negation or failed checks', () => {
  assert.equal(
    agent('Implemented the parser.\n```\nShould I deploy?\n```\n> Which one do you prefer?').state,
    'completed',
  )
  assert.notEqual(agent('The parser is not done.').state, 'completed')
  const failing = agent('Implemented the parser. 3 tests failed.')
  assert.equal(failing.state, 'update')
  assert.match(failing.memory.risks.join(), /3 tests failed/)
  assert.match(agent('Implemented the parser.').brief, /No test or check result was reported/)
  assert.match(
    agent('Implemented the parser. Tests passed.').brief,
    /Agent reports.*Not independently checked/,
  )
})

test('keeps memory across windows and applies superseding instructions', () => {
  const first = analyze(
    thread([
      say(1, 'user', 'Build storage. Use Postgres for storage. Never push to main.'),
      say(2, 'assistant', 'Which driver do you prefer?'),
    ]),
    rules,
  )
  const copy = structuredClone(first.memory)
  const next = thread([
    say(2, 'assistant', 'Which driver do you prefer?'),
    say(3, 'user', 'Use SQLite instead of Postgres.'),
    say(4, 'assistant', 'Risk: the migration is untested.'),
  ])
  const second = analyze(next, rules, first.memory)
  assert.deepEqual(first.memory, copy)
  assert.match(second.memory.original, /^Build storage/)
  assert.equal(second.memory.current, 'Use SQLite instead of Postgres.')
  assert.ok(!second.memory.decisions.includes('Use Postgres for storage.'))
  assert.deepEqual(second.memory.constraints, ['Never push to main.'])
  assert.deepEqual(second.memory.risks, ['Risk: the migration is untested.'])
  assert.equal(second.memory.evidence.at(-1)?.id, 'm4')
  assert.deepEqual(analyze(next, rules, second.memory), second)
  const lifted = analyze(thread([say(5, 'user', 'You can push to main now.')]), rules, second.memory)
  assert.deepEqual(lifted.memory.constraints, [])
})

test('acknowledgements keep the instruction, answers become decisions, reverts drop facts', () => {
  const base = [say(1, 'user', 'Build the parser.'), say(2, 'assistant', 'Should I support YAML?')]
  const yes = analyze(thread([...base, say(3, 'user', 'yes')]), rules)
  assert.equal(yes.memory.current, 'Build the parser.')
  assert.deepEqual(yes.memory.decisions, ['Should I support YAML? → yes'])
  assert.deepEqual(analyze(thread(base), rules, yes.memory).memory.decisions, [])
})

test('does not store half-written facts while running', () => {
  const partial = agent('Risk: the mig', { status: 'running' })
  assert.deepEqual(partial.memory.risks, [])
  const full = analyze(
    thread([say(1, 'user', 'Build the parser.'), say(2, 'assistant', 'Risk: the migration is untested.')]),
    rules,
    partial.memory,
  )
  assert.deepEqual(full.memory.risks, ['Risk: the migration is untested.'])
})

test('routes with reasons and never claims to have acted', () => {
  assert.equal(agent('Which date format do you prefer?').route, 'Potentially delegatable')
  assert.equal(
    agent('The trade-off is speed against size. Which do you prefer?').route,
    'Would request a second opinion',
  )
  assert.match(agent('The parser is ready for review.').reason, /Astra\. Nothing was sent/)
  assert.equal(agent('Should I deploy to production?').route, 'Requires explicit approval')
  assert.equal(agent('Which password should we store?').route, 'Requires explicit approval')
  assert.equal(
    agent('Which date format do you prefer?', {}, { ...rules, delegate: false }).route,
    'Requires me',
  )
  const always = agent('Which color palette do you prefer?', {}, { ...rules, always: ['Visual colors'] })
  assert.equal(always.route, 'Requires me')
  assert.match(always.reason, /Visual colors/)
})

test('answers from evidence and refuses to act', async () => {
  const t = task('Implemented the parser in src/parse.ts. The tokenizer handles nested brackets.')
  assert.match(
    await answer(t, 'Does the tokenizer handle brackets?', chat, [], undefined),
    /The agent wrote: “The tokenizer handles nested brackets/,
  )
  assert.match(await answer(t, 'Did the tests pass?', chat, []), /No test or check result/)
  assert.match(await answer(t, 'What is the launch budget?', chat, []), /does not answer that/)
  assert.match(await answer(t, 'Tell the agent to continue', chat, [], fake('Sent.')), /nothing was sent/)
  assert.match(
    await answer(t, 'What about the other tasks?', chat, [{ ...t, id: 'x', title: 'Fix login' }]),
    /Fix login/,
  )
})

test('model text is used only when grounded, with fallback and metrics', async () => {
  const t = task('Implemented the parser in src/parse.ts.')
  const good = await enrich(t, fake('<think>hm</think>The agent wrote the parser in src/parse.ts.'))
  assert.deepEqual(good, { ...t, brief: 'The agent wrote the parser in src/parse.ts.' })
  const rejected = metrics.rejected
  assert.equal(await enrich(t, fake('All tests passed.')), t)
  assert.equal(await enrich(t, fake('It changed 47 files.')), t)
  assert.match(
    await answer(t, 'Did all 50 tests pass?', chat, [], fake('Yes, 50 tests passed.')),
    /No test or check result/,
  )
  assert.equal(metrics.rejected, rejected + 3)
  const failures = metrics.failures
  assert.equal(
    await enrich(t, {
      name: 'down',
      generate: async () => {
        throw new Error('offline')
      },
    }),
    t,
  )
  assert.equal(metrics.failures, failures + 1)
})

test('network is off by default, loopback only, and refuses remote models', async (t) => {
  const urls: string[] = []
  let remote = false
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(url)
    return Response.json(
      url.endsWith('show')
        ? remote
          ? { remote_host: 'https://example.com' }
          : {}
        : { message: { content: 'ok' }, eval_count: 10, eval_duration: 1e9 },
    )
  })
  if (!process.env.RELAY_MODEL) {
    assert.equal(modelName, '')
    await enrich(task('Implemented it.'))
    assert.deepEqual(urls, [])
  }
  assert.equal(await ollama('local').generate({ system: '', user: '' }), 'ok')
  assert.deepEqual(urls, ['http://127.0.0.1:11434/api/show', 'http://127.0.0.1:11434/api/chat'])
  assert.equal(metrics.tokensPerSecond, 10)
  await assert.rejects(ollama('big:120b-cloud').generate({ system: '', user: '' }), /not allowed/)
  assert.equal(urls.length, 2)
  remote = true
  await assert.rejects(ollama('alias').generate({ system: '', user: '' }), /not allowed/)
  assert.equal(urls.length, 3)
})

test('indirect choices and incomplete delivery', async () => {
  assert.equal(agent('Tell me if you want this committed separately or together.').state, 'decision')
  assert.notEqual(agent('I added the API. The frontend is not built yet.').state, 'completed')
  assert.match(await answer(task('Implemented the parser.'), 'What changed?', chat, []), /Implemented/)
})

test('focus keeps the choice and the context separate', () => {
  const t = agent('Some edits share a file, so tell me if you want separate commits or one.')
  assert.equal(t.headline, 'Do you want separate commits or one?')
  assert.equal(t.brief, 'Some edits share a file.')
  assert.equal(agent('Ready.', { planReady: true }).state, 'review')
})

test('separates a recommendation from an agent report', () => {
  const t = agent(
    'Several files contain unrelated edits, so tell me if you want this fix committed separately or together with it.',
  )
  assert.match(t.headline, /with the other changes/)
  assert.match(t.brief, /Relay suggests/)
  assert.match(t.tradeoff, /undo/)
})

test('conditional push summaries preserve force warnings', () => {
  assert.match(summarize('command', 'npm test && git push --force origin'), /force-push/)
})
