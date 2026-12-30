import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ChiefMemory } from '../src/chief-memory.js'
import { Store } from '../src/store.js'

test('recovers an objective change and its original evidence after reopening the store', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'chief-memory-'))
  const path = join(dir, 'memory.sqlite')
  let store = new Store(path)
  t.after(() => store.db.close())
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let memory = new ChiefMemory(store)
  const objective = { project: 'relay', issue: 'relay-42', thread: 'local/objective' }
  const original = memory.record({ ...objective, kind: 'decision', text: 'Use hourly refresh.' })
  const other = memory.record({
    project: 'client', kind: 'decision', text: 'Use refresh on demand for the client cache.',
  })
  const correction = {
    ...objective,
    ref: 'https://t3.test/thread/objective#owner-message',
    kind: 'correction',
    text: 'Change the objective to refresh on demand.',
    key: 'objective-correction',
  }
  const changed = memory.record(correction)
  memory.review(changed, ['relay'])
  const verification = memory.record({
    ...objective,
    ref: 'https://t3.test/thread/objective#verification-run',
    kind: 'evidence',
    text: 'The refresh test passed on demand and stayed idle between requests.',
  })
  assert.equal(memory.summary('relay'), '')
  memory.summary('relay', 'Refresh on demand.')
  store.db.close()

  store = new Store(path)
  memory = new ChiefMemory(store)
  assert.equal(memory.summary('relay'), 'Refresh on demand.')
  assert.equal(memory.summary('client'), '')
  assert.deepEqual(memory.search('RELAY-42 refresh', ['relay']).map(({ id, reviewed }) => [id, reviewed]), [
    [verification, false], [changed, true], [original, true],
  ])
  const [savedCorrection] = memory.search('owner-message', ['relay'])
  assert.deepEqual(savedCorrection, { ...correction, id: changed, at: savedCorrection.at, reviewed: true })
  assert.ok(Number.isFinite(Date.parse(savedCorrection.at)))
  assert.equal(memory.search('verification-run local/objective', ['relay'])[0].id, verification)
  assert.equal(memory.record({ ...correction, text: 'Retry with different text.' }), changed)
  assert.equal(memory.search('owner-message', ['relay'])[0].text, correction.text)
  assert.equal(memory.recent(['client'])[0].reviewed, false)
  assert.deepEqual(memory.search('client cache', ['relay']), [])
  assert.equal(memory.search('client cache', ['relay', 'client'])[0].id, other)
  assert.deepEqual(memory.search('refresh', []), [])
  assert.deepEqual(memory.recent(['relay', 'client'], 2).map(({ id }) => id), [verification, changed])
})

test('keeps review and retry keys scoped to their projects', (t) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const memory = new ChiefMemory(store)
  const preference = memory.record({ project: 'relay', kind: 'preference', text: 'Prefer short updates.', key: 'turn-1' })
  const commitment = memory.record({ project: 'client', kind: 'commitment', text: 'Recheck the client cache.', key: 'turn-1' })
  const link = memory.record({
    project: 'relay', kind: 'link', text: 'Investigation for relay-42.', issue: 'relay-42', thread: 'local/check',
  })
  memory.review(link, [])
  memory.review(commitment, ['relay'])
  assert.deepEqual(memory.recent(['relay', 'client']).map(({ id, reviewed }) => [id, reviewed]), [
    [link, false], [commitment, false], [preference, true],
  ])
  memory.review(link, ['relay'])
  memory.review(preference, ['relay'])
  assert.equal(memory.recent(['relay'])[0].reviewed, true)
  assert.equal(memory.search('relay-42 local/check', ['relay'])[0].id, link)
  assert.equal(memory.search('preference short', ['relay'])[0].id, preference)
})

test('honors current project and thread exclusions and redacts saved content', (t) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const memory = new ChiefMemory(store)
  store.set('task/local/child', { id: 'local/child', projectId: 'relay', rootId: 'local/parent' })
  const input = { project: 'relay', kind: 'evidence', text: 'The proof used a test fixture.' }
  const child = memory.record({ ...input, thread: 'local/child' })
  const other = memory.record({ ...input, project: 'client' })
  const visible = memory.record({
    ...input, text: 'The proof.\npassword: fixture-secret', ref: 'proof/receipt', key: 'secret: first-key',
  })
  const distinct = memory.record({ ...input, key: 'secret: second-key' })
  assert.notEqual(visible, distinct)
  assert.equal(memory.summary('relay', 'Keep the proof.\npassword: summary-secret'), 'Keep the proof.\npassword: [hidden]')
  memory.summary('client', 'Client notes')
  store.set('prefs', { excludedProjects: ['client'], excludedThreads: ['local/parent'] })

  assert.equal(memory.record({ ...input, thread: 'local/child' }), 0)
  assert.equal(memory.record({ ...input, project: 'client' }), 0)
  assert.deepEqual(memory.search('proof', ['relay', 'client']).map(({ id }) => id), [distinct, visible])
  assert.equal(memory.search('proof/receipt', ['relay'])[0].text, 'The proof.\npassword: [hidden]')
  assert.deepEqual(memory.search('fixture-secret', ['relay']), [])
  assert.deepEqual(memory.search('first-key', ['relay']), [])
  assert.equal(memory.summary('client', 'Changes from outside scope'), '')
  memory.review(distinct, ['relay', 'client'])
  store.set('prefs', {})
  assert.equal(memory.summary('client'), 'Client notes')
  assert.equal(memory.summary('relay', ''), '')
  assert.equal(memory.summary('relay'), '')
  assert.deepEqual(memory.recent(['relay', 'client']).map(({ id, reviewed }) => [id, reviewed]), [
    [distinct, true], [visible, true], [other, false], [child, false],
  ])
})
