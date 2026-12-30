import test from 'node:test'
import assert from 'node:assert/strict'
import { heard, type Turn } from '../web/voice.js'

test('interleaved words stay with their speaker, and a finished turn stays finished', () => {
  const events = [
    { role: 'user', delta: 'Which' },
    { role: 'assistant', delta: 'npm ' },
    { role: 'user', delta: ' one?' },
    { role: 'assistant', delta: 'test' },
    { role: 'user', text: 'Which one?' },
    { role: 'user', delta: 'Why?' },
  ]
  assert.deepEqual(
    events.reduce<Turn[]>(heard, []).map((t) => t.role + ': ' + t.text),
    ['user: Which one?', 'assistant: npm test', 'user: Why?'],
  )
})
