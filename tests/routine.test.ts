import assert from 'node:assert/strict'
import test from 'node:test'
import { routineLine, routineTurns, type Work } from '../src/routine.js'
import type { Message } from '../src/types.js'

const work: Work[] = [{ id: 1, kind: 'check', text: 'Passed' }]
let n = 0
const say = (role: Message['role'], text: string, run?: string): Message => ({ id: 'm' + n++, role, text, at: '', run })
/** Owner, an answer, then the turn under test, then the next automated message. */
const around = (turn: Message[], before = [say('user', 'Match the export.', 'r1'), say('assistant', 'I will.', 'r1')]) =>
  [...before, ...turn, say('user', 'AUTO next', 'r9')]
const grouped = (messages: Message[], records: Work[] | undefined = work) =>
  routineTurns(messages, (m) => m.text.startsWith('AUTO'), () => records).length
const auto = (...replies: string[]) => [say('user', 'AUTO', 'r2'), ...replies.map((text) => say('assistant', text, 'r2'))]

test('only a finished automated turn whose whole reply is the fixed line is grouped', () => {
  assert.equal(routineLine, 'Routine: update recorded.')
  assert.equal(grouped(around(auto(routineLine))), 1)
  for (const text of ['Routine update recorded.', 'routine: update recorded.', 'Routine: update recorded', routineLine + ' One check failed.',
    'Done. ' + routineLine, `"${routineLine}"`, routineLine + '\n' + routineLine, 'Update recorded.', ''])
    assert.equal(grouped(around(auto(text))), 0, text)
  assert.equal(grouped(around(auto('The check failed first.', routineLine))), 0, 'an earlier remark in the same turn')
  assert.equal(grouped(around([...auto(routineLine), say('system', 'Interrupted', 'r2')])), 0)
  assert.equal(grouped(around(auto())), 0, 'no reply')
  assert.equal(grouped(around(auto(routineLine)).slice(0, -1)), 0, 'the latest turn')
  assert.equal(grouped(around(auto(routineLine)), []), 0, 'nothing recorded')
  assert.equal(routineTurns(around(auto(routineLine)), (m) => m.text.startsWith('AUTO'), () => undefined).length, 0, 'unclear records')
})

test('an owner in or before the turn, or an unclear run, keeps it in full', () => {
  const owner = say('user', 'Stop that.', 'r2')
  assert.equal(grouped(around([...auto(), owner, say('assistant', routineLine, 'r2')])), 0, 'the owner joined the turn')
  assert.equal(grouped([...around(auto(routineLine)).slice(0, -1), say('user', 'Stop that.', 'r2')]), 0, 'and after the reply')
  assert.equal(grouped(around([say('user', 'Copied AUTO', 'r2'), say('assistant', routineLine, 'r2')])), 0, 'a start the service did not send')
  assert.equal(grouped(around(auto(routineLine), [say('user', 'Which range?', 'r1')])), 0, 'an owner still waits for an answer')
  assert.equal(grouped(around(auto(routineLine), [])), 0, 'no owner message to check')
  assert.equal(grouped(around([say('user', 'AUTO'), say('assistant', routineLine)])), 0, 'no run IDs')
  // Once answered, later turns can be grouped again.
  const later = [say('user', 'Which range?', 'r3'), say('assistant', 'Monthly.', 'r3'), say('user', 'AUTO', 'r4'), say('assistant', routineLine, 'r4')]
  assert.equal(grouped(around([...auto(routineLine), ...later])), 2)
})

test('progress alone cannot settle the owner’s question or serve as the routine reply', () => {
  const progress = { ...say('assistant', 'I’m checking.', 'r1'), interim: true }
  assert.equal(grouped(around(auto(routineLine), [say('user', 'Is it fixed?', 'r1'), progress])), 0)
  assert.equal(grouped(around([say('user', 'AUTO', 'r2'), { ...progress, run: 'r2', text: routineLine }])), 0)
})
