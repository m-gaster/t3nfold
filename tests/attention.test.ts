import assert from 'node:assert/strict'
import test from 'node:test'
import { attention } from '../web/attention.js'

test('one overdue urgent question occupies one place in both Astra and Inbox', () => {
  const ask = { id: 'choice', text: 'Which edition?', reason: 'The editions cannot be combined.', evidence: [], urgent: true, late: true }
  const view = attention({ online: true, status: 'idle', asks: [ask], pending: ['Grant access'] }, undefined)
  assert.deepEqual(view.items, [{ kind: 'ask', ask }, { kind: 'astra', text: 'Grant access' }])
  assert.equal(view.more, 1)
})
