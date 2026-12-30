import { analyze } from '../src/intelligence.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import type { Message, Rules, Thread } from '../src/types.js'

const rules: Rules = { delegate: true, review: true, always: [], reviewer: 'Astra' }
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
