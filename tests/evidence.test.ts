import assert from 'node:assert/strict'
import test from 'node:test'
import type { BriefingEvidence, ChiefBriefingView } from '../src/chief-briefing.js'
import { briefingOverview } from '../src/chief-briefing-synthesis.js'
import { arrange, brief, checks, compare } from '../web/evidence.js'

const record = (id: number, kind: string, label: string, x = {}) =>
  ({ id, kind, label, text: label + ' ' + id, reviewed: false, context: false, ...x }) as unknown as BriefingEvidence
const old = { reviewed: true, context: true }

test('a comparison keeps reviewed records apart from new ones and points at the latest of each', () => {
  const records = [
    record(1, 'report', 'Worker outcome report', old), record(2, 'failed', 'Independent check failed', { context: true }),
    record(3, 'note', 'Experiment setup', old), record(4, 'failed', 'Independent check failed'),
    record(5, 'direction', 'Recorded work direction'), record(6, 'direction', 'Owner instruction'),
    record(7, 'passed', 'Independent check passed', { text: 'Verification passed\nWorkspace /r, revision 3d767b7aa' }),
  ]
  const ids = compare(records).map(({ label, before, now }) => [label, before?.latest.id, now?.latest.id, now?.more])
  assert.deepEqual(ids, [
    ['Worker’s claim', 1, undefined, undefined], ['Independent check', 2, 7, 1], ['Astra’s direction', undefined, 5, 0],
    ['Closure', undefined, undefined, undefined], ['Test setup', 3, undefined, undefined],
  ])
  assert.equal(brief(records[6]), 'Passed at 3d767b7')
  assert.equal(checks(records), 'New: 1 failed, 1 passed. Reviewed before: 1 failed.')
  assert.equal(checks([]), 'None in this briefing.')
})

test('rows with a question or doubt come first', () => {
  const row = (id: string, state: string, x = {}) => ({ id, isObjective: true, asks: [], verification: { state }, ...x })
  const rows = [row('passed', 'passed'), row('conversation', 'unavailable', { isObjective: false }), row('open', 'unverified'),
    row('gone', 'unavailable'), row('failed', 'failed'), row('ask', 'closed', { asks: [{}] })] as unknown as ChiefBriefingView['groups']
  assert.deepEqual(arrange(rows).map((g) => g.id), ['ask', 'failed', 'gone', 'open', 'passed', 'conversation'])
})

test('Astra receives a test setup whole, while a long note is cut', () => {
  const long = 'Staged. ' + 'x'.repeat(2000) + ' It does not cover the correction.'
  const evidence = [record(1, 'note', 'Experiment setup', { text: long }), record(2, 'note', 'Recorded note', { text: long })]
  const view = { evidence, projects: [], groups: [{ id: 'g', objective: 'app-1', sources: [1, 2], asks: [], verification: { state: 'unavailable' } }] }
  const [setup, note] = briefingOverview(view as unknown as ChiefBriefingView).groups[0].timeline
  assert.equal(setup.excerpt, long)
  assert.ok(note.excerpt.length < 420)
})
