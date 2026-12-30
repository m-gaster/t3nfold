import test from 'node:test'
import assert from 'node:assert/strict'
import { briefingLookup, briefingPrompt } from '../src/chief-briefing-synthesis.js'
import type { ChiefBriefingView } from '../src/chief-briefing.js'

function capture(count: number): ChiefBriefingView {
  const at = '2026-12-30T10:24:00Z'
  const group = (id: number) => ({
    id: 'group-' + id, project: 'Example', objective: 'Work ' + id, isObjective: true,
    sources: [id], verification: { state: 'failed' as const, source: id },
    asks: [{ id: 'ask-' + id, kind: 'question' as const, thread: 'worker', url: 'https://example.test/' + id, text: 'Question ' + id }],
  })
  return {
    id: 'day', at, projects: ['Example'], partial: true, scopeChanged: false,
    groups: Array.from({ length: count }, (_, i) => group(i + 1)),
    evidence: Array.from({ length: count }, (_, i) => ({
      id: i + 1, at, project: 'Example', text: 'Failure ' + i + ' ' + '🥁'.repeat(500),
      label: 'Check', kind: 'failed', reviewed: false, context: false,
    })),
  }
}

test('large captures fit T3 including speech, with every question and check recoverable from the directory', () => {
  const packet = capture(400)
  const prompt = briefingPrompt(packet, ' Please speak.')
  assert.ok(prompt.length <= 120_000)
  assert.ok(prompt.endsWith(' Please speak.'))
  let page = JSON.parse(prompt.split('Grouped briefing evidence:\n')[1].slice(0, -' Please speak.'.length))
  assert.ok(page.nextOffset)
  let seen = 0
  for (;;) {
    assert.equal(page.partial, true)
    assert.equal(page.id, packet.id)
    for (const item of page.groups) {
      assert.equal(item.group, ++seen)
      assert.equal(item.asks, 1)
      assert.deepEqual(item.verification, { state: 'failed', source: seen })
    }
    if (page.nextOffset === undefined) break
    page = briefingLookup(packet, undefined, page.nextOffset)
    assert.ok(Buffer.byteLength(JSON.stringify(page, null, 2)) <= 12_000)
  }
  assert.equal(seen, packet.groups.length)
  const final = briefingLookup(packet, seen)
  assert.ok('sourceIds' in final)
  assert.deepEqual(final.sourceIds, [seen])
  assert.equal(final.asksAtCapture[0].url, 'https://example.test/400')
  assert.equal(final.timeline[0].id, seen)
  assert.throws(() => briefingLookup(packet, 0), /No such briefing group/)
  assert.throws(() => briefingLookup(packet, undefined, -1), /No such briefing offset/)
})

test('one objective with many experiments has a bounded preview and complete timeline', () => {
  const packet = capture(420)
  const group = packet.groups[0]
  packet.groups = [group]
  for (const record of packet.evidence) record.label = 'Experiment setup'
  group.sources = packet.evidence.map((r) => r.id)
  const prompt = briefingPrompt(packet)
  assert.ok(prompt.length <= 120_000)
  const [{ highlights, moreHighlights }] = JSON.parse(prompt.split('Grouped briefing evidence:\n')[1]).groups
  assert.ok(moreHighlights)
  assert.match(highlights[0].roles.join(' '), /staged/)
  const ids: number[] = []
  for (let offset: number | undefined = 0; offset !== undefined;) {
    const part = briefingLookup(packet, 1, offset)
    assert.ok('timeline' in part)
    assert.ok(Buffer.byteLength(JSON.stringify(part, null, 2)) <= 12_000)
    ids.push(...part.timeline.map((s) => s.id))
    offset = part.nextOffset
  }
  assert.deepEqual(ids, group.sources)
})

test('the directory shows failed checks without questions and refuses stale positions after scope changes', () => {
  const packet = capture(180)
  packet.groups[0].asks = []
  const index = briefingLookup(packet)
  assert.ok('totalGroups' in index)
  assert.equal(index.groups[0].asks, 0)
  assert.equal(index.failedObjectives, 180)
  assert.equal(index.pendingRequests, 179)
  assert.equal(index.openOwnerQuestions, 0)
  assert.match(index.groups[0].highlights[0].excerpt, /Failure 0/)
  assert.ok(Buffer.byteLength(JSON.stringify(index, null, 2)) <= 12_000)
  packet.scopeChanged = true
  packet.groups.shift()
  assert.throws(() => briefingLookup(packet, 1), /coverage changed/)
  assert.throws(() => briefingLookup(packet, undefined, 0), /coverage changed/)
})

test('an oversized setup is referred to intact instead of dropping its qualifications or overflowing one lookup', () => {
  const packet = capture(2)
  const setup = packet.evidence[0]
  setup.label = 'Experiment setup'
  setup.text = 'We staged ' + '🌙'.repeat(35_000) + ' only on the first run.'
  packet.groups[0].sources.push(2)
  packet.groups.pop()
  const prompt = briefingPrompt(packet)
  assert.ok(Buffer.byteLength(prompt) <= 120_000)
  assert.match(prompt, /Read experiment setup in full/)
  assert.doesNotMatch(prompt, /We staged/)
  const page = briefingLookup(packet, 1)
  assert.ok('timeline' in page)
  assert.ok(Buffer.byteLength(JSON.stringify(page, null, 2)) <= 12_000)
  assert.match(page.timeline[0].excerpt, /"source":1/)
  assert.deepEqual(page.sourceIds, [1])
  assert.equal(page.nextOffset, 1)
  const next = briefingLookup(packet, 1, page.nextOffset)
  assert.ok('timeline' in next)
  assert.equal(next.timeline[0].id, 2)
  assert.ok(packet.evidence[0].text.endsWith('only on the first run.'))
})
