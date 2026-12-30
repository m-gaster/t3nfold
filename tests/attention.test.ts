import assert from 'node:assert/strict'
import test from 'node:test'
import type { Task } from '../src/types.js'
import { attention, incomplete, type Requests, type Supervision } from '../web/attention.js'

const now = '2026-01-05T12:00:00.000Z'
const ago = (s: number) => new Date(Date.parse(now) - s * 1000).toISOString()
const check = { at: ago(5), gaps: [], incomplete: false }
const calm: Supervision = { online: true, status: 'idle', hasConversation: true, url: 'astra', now, inbox: ago(20), check }
const empty: Requests = { online: true, open: [], later: [], agents: 0, reading: 0, failed: false, unclear: 0 }
const ask = (id: string, x = {}) => ({ id, text: id, reason: '', evidence: [], ...x })
const task = (id: string, x = {}) => ({ id, url: id, pending: [], ...x }) as unknown as Task
const at = (c: Partial<Supervision> = {}, i: Partial<Requests> = {}) => attention({ ...calm, ...c }, { ...empty, ...i })

test('only a complete and recent reading with nothing waiting is quiet', () => {
  assert.deepEqual(at(), { state: 'quiet', heading: 'No requests in visible work', items: [], beside: [], first: undefined, astra: undefined, more: 0, outages: [], notes: [] })
  // Work that is only worth reading does not block it.
  assert.equal(at({ information: [ask('i')] }, { later: [task('a')], agents: 2 }).state, 'quiet')
  assert.equal(at({ hasConversation: false, status: 'idle' }).state, 'quiet')

  const unknown: [string, Partial<Supervision>, Partial<Requests>?][] = [
    ['page', { down: true }], ['T3', { online: false }], ['error', { status: 'error' }], ['stopped', { status: 'stopped' }],
    ['unknown', { status: 'unknown' }], ['connecting', { status: 'connecting' }], ['never checked', { check: { ...check, at: undefined } }],
    ['stale check', { check: { ...check, at: ago(61) } }], ['stale Inbox', { inbox: ago(91) }],
    ...(['tracker', 'issue', 'worker', 'conversation', 'updates', 'delivery'] as const).map((g) =>
      [g, { check: { ...check, gaps: [g] } }] as [string, Partial<Supervision>]),
    ['typed, unconfirmed', { sends: [{ text: 'Go', refused: false }] }], ['spoken, unconfirmed', { unconfirmed: [{ text: 'Go' }] }],
    ['Inbox page', {}, { down: true }], ['Inbox offline', {}, { online: false }], ['reading', {}, { reading: 1 }],
    ['failed', {}, { failed: true }], ['unclear', {}, { unclear: 1 }],
  ]
  for (const [name, c, i] of unknown) {
    const result = at(c, i)
    assert.equal(result.state, 'unknown', name)
    assert.equal(result.outages.length, 1, name + ': ' + result.outages)
  }
  assert.equal(attention(undefined, empty).state, 'unknown')
  assert.equal(attention(calm, undefined).state, 'unknown')
  assert.equal(at({ check: { ...check, at: ago(60) }, inbox: ago(90) }).state, 'quiet')

  const held: [Partial<Supervision>, Partial<Requests>?][] = [
    ...['paused', 'answered', 'review'].map((why) => [{ held: [{ id: 'h', text: 'h', why }] }] as [Partial<Supervision>]),
    [{}, { later: [task('a', { pending: [{}] })] }],
  ]
  for (const [c, i] of held) assert.equal(at(c, i).state, 'held')
})

test('outages are listed separately and leave one at a time', () => {
  const both = at({ check: { ...check, gaps: ['tracker', 'worker'] } }, { failed: true })
  assert.equal(both.outages.length, 3)
  assert.equal(at({ check: { ...check, gaps: ['worker'] } }).outages.length, 1)
})

test('lost history qualifies every calm heading and does not hide a request or an outage', () => {
  const lost = { check: { ...check, incomplete: true } }
  assert.equal(at(lost).heading, 'No requests in visible work, but its history is incomplete')
  assert.ok(at(lost).notes.includes(incomplete))
  assert.equal(at({ ...lost, online: false }).state, 'unknown')
  assert.ok(at({ ...lost, asks: [ask('a')] }).notes.includes(incomplete))
})

test('requests come before outages, in order of urgency, and one thread counts once', () => {
  const asks = [ask('plain'), ask('late', { late: true }), ask('urgent', { urgent: true })]
  const all = at({
    asks, pending: ['Allow push?'], sends: [{ text: 'Lost', refused: true }], workers: { w: 'app-7' }, online: false,
  }, { open: [task('astra'), task('w')] })
  assert.equal(all.state, 'needs')
  assert.equal(all.more, 5)
  assert.deepEqual(all.items.map((x) => x.kind), ['ask', 'ask', 'astra', 'unsent', 'task', 'ask'])
  assert.deepEqual(all.outages, ['Astra cannot reach T3.'])
  assert.deepEqual(at({ online: false }, { online: false }).outages, ['T3 is offline.'])
  const order = (c: Partial<Supervision>) => at(c, { open: [task('w')] }).first
  assert.deepEqual(all.first, { kind: 'ask', ask: asks[2] })
  assert.deepEqual(order({ asks: asks.slice(0, 2), pending: ['x'] }), { kind: 'ask', ask: asks[1] })
  assert.deepEqual(order({ asks: [asks[0]], pending: ['x'] }), { kind: 'astra', text: 'x' })
  assert.deepEqual(order({ asks: [asks[0]], unconfirmed: [{ text: 'y', sent: false }] }), { kind: 'unsent', text: 'y' })
  assert.deepEqual(order({ asks: [asks[0]], workers: { w: 'app-7' } }), { kind: 'task', task: task('w'), issue: 'app-7' })
})

test('the one line names an unconfirmed message first, then outages, lost history and holds', () => {
  const { state, beside } = at({
    asks: [ask('plain')], sends: [{ text: 'Go on', refused: false }], online: false, check: { gaps: [], incomplete: true },
    held: [{ id: 'h', text: 'Name?', why: 'paused' }],
  })
  assert.equal(state, 'needs')
  assert.deepEqual(beside, [
    'Your message “Go on” is not confirmed yet. t3nfold is retrying it.', 'Astra cannot reach T3.', 'Some recorded activity is unavailable.', 'On hold: 1 question on paused work.',
  ])
})
