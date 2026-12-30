import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Beads } from '../src/beads.js'

test('one of several competing workers wins a claim and may repeat it', async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'beads-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = join(dir, 'home')
  const repo = join(dir, 'repo')
  mkdirSync(repo)
  const beads = new Beads(repo, home)
  const { id } = await beads.create({ title: 'Contested', description: 'Race', acceptance: 'One winner', next: 'Claim' })
  const workers = ['a', 'b']
  const results = await Promise.allSettled(workers.map((w) => new Beads(repo, home).claim(id, w)))
  const winners = workers.filter((_, i) => results[i].status === 'fulfilled')
  assert.equal(winners.length, 1)
  assert.equal((await beads.show(id)).assignee, winners[0])
  assert.equal((await beads.claim(id, winners[0])).assignee, winners[0])
  const loser = workers.find((w) => w !== winners[0])!
  await assert.rejects(beads.claim(id, loser), /already claimed/)
})
