import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Beads } from '../src/beads.js'

const run = (cwd: string, command: string, ...args: string[]) =>
  execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, BEADS_DIR: '', BD_JSON_ENVELOPE: '0', GIT_CEILING_DIRECTORIES: dirname(cwd) },
  })
const init = (dir: string, prefix: string) =>
  run(dir, 'bd', 'init', `--prefix=${prefix}`, '--non-interactive', '--quiet', '--skip-agents', '--skip-hooks')
const git = (dir: string) => {
  mkdirSync(dir, { recursive: true })
  run(dir, 'git', 'init', '-q')
  run(dir, 'git', '-c', 'user.name=t', '-c', 'user.email=t@t.test', 'commit', '-q', '--allow-empty', '-m', 'a')
  return dir
}
function temp(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'beads-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return { dir, home: join(dir, 'home') }
}
const work = (title: string, blockedBy?: string[]) => ({
  title,
  description: '--describe',
  acceptance: 'Tests pass',
  next: 'Reproduce it',
  blockedBy,
})
const ids = (issues: { id: string }[]) => issues.map((i) => i.id).sort()

test('a dependent fix becomes ready only after its investigation is closed by its owner', async (t) => {
  const { dir, home } = temp(t)
  const beads = new Beads(git(join(dir, 'My repo')), home)
  const investigation = await beads.create(work('Investigate'))
  assert.equal(investigation.description, '--describe')
  assert.equal(investigation.acceptance_criteria, 'Tests pass')
  assert.equal(investigation.notes, 'Next: Reproduce it')
  const fix = await beads.create(work('Fix', [investigation.id]))
  assert.deepEqual(ids(await beads.ready()), [investigation.id])
  await assert.rejects(beads.claim(fix.id, 'a'), /not ready/)

  // Unclaimed work cannot be closed.
  await assert.rejects(beads.close(investigation.id, 'a', 'done'), { code: 13 })
  const claimed = await beads.claim(investigation.id, 'a')
  assert.deepEqual([claimed.status, claimed.assignee], ['in_progress', 'a'])
  assert.deepEqual(ids(await beads.claimed()), [investigation.id])
  await assert.rejects(beads.close(investigation.id, 'b', 'stolen'), { code: 13 })
  await assert.rejects(beads.close(investigation.id, 'a', ' '), /evidence is required/)
  await assert.rejects(beads.close(investigation.id, '', 'done'), /actor is required/)
  assert.equal((await beads.show(investigation.id)).notes, 'Next: Reproduce it')
  assert.deepEqual(await beads.ready(), [])

  await beads.note(investigation.id, 'Found the cause')
  await beads.close(investigation.id, 'a', 'npm test exited 0')
  const closed = await beads.show(investigation.id)
  assert.equal(closed.status, 'closed')
  assert.equal(closed.notes, 'Next: Reproduce it\nFound the cause\nEvidence: npm test exited 0')
  assert.deepEqual(ids(await beads.ready()), [fix.id])
  assert.deepEqual(await beads.claimed(), [])
  await assert.rejects(beads.claim(investigation.id, 'a'), /not claimable/)
  assert.equal((await beads.claim(fix.id, 'b')).assignee, 'b')
})

test('one of several competing workers wins a claim and may repeat it', async (t) => {
  const { dir, home } = temp(t)
  const repo = git(join(dir, 'repo'))
  const { id } = await new Beads(repo, home).create(work('Contested'))
  const workers = ['a', 'b', 'c', 'd']
  const results = await Promise.allSettled(workers.map((w) => new Beads(repo, home).claim(id, w)))
  const winners = workers.filter((_, i) => results[i].status === 'fulfilled')
  assert.equal(winners.length, 1)
  const beads = new Beads(repo, home)
  assert.equal((await beads.show(id)).assignee, winners[0])
  assert.equal((await beads.claim(id, winners[0])).assignee, winners[0])
  const loser = workers.find((w) => w !== winners[0])!
  await assert.rejects(beads.claim(id, loser), /already claimed/)
})

test('reads and rejected work create no issue or tracker', async (t) => {
  const { dir, home } = temp(t)
  const repo = git(join(dir, 'repo'))
  const beads = new Beads(repo, home)
  assert.deepEqual([await beads.ready(), await beads.claimed()], [[], []])
  await assert.rejects(beads.show('repo-1'), /No Beads tracker/)
  await assert.rejects(beads.claim('repo-1', 'a'), /No Beads tracker/)
  await assert.rejects(beads.create({ ...work('x'), acceptance: '' }), /acceptance is required/)
  await assert.rejects(beads.create(work('x', ['repo-1'])), /No Beads tracker/)
  assert.equal(existsSync(home), false)
  assert.deepEqual(readdirSync(repo), ['.git'])

  const { id } = await beads.create(work('Real'))
  await beads.ready()
  await beads.claimed()
  await beads.show(id)
  await assert.rejects(beads.create(work('x', [id + 'x'])))
  // bd itself would resolve this partial ID.
  const partial = id.split('-').at(-1)!
  await assert.rejects(beads.show(partial), /exact ID/)
  await assert.rejects(beads.note(partial, 'x'), /exact ID/)
  assert.deepEqual(ids(await beads.ready()), [id])
})

test('worktrees share the existing project tracker', async (t) => {
  const { dir, home } = temp(t)
  const repo = git(join(dir, 'repo'))
  init(repo, 'shared')
  run(repo, 'git', 'worktree', 'add', '-q', '../linked')
  const main = new Beads(repo, home)
  const linked = new Beads(join(dir, 'linked'), home)
  const { id } = await linked.create(work('Shared'))
  assert.match(id, /^shared-/)
  await main.claim(id, 'a')
  await assert.rejects(linked.claim(id, 'b'), /already claimed/)
  assert.deepEqual(ids(await linked.claimed()), [id])
  assert.equal(JSON.parse(run(repo, 'bd', 'show', id, '--json'))[0].assignee, 'a')
  assert.equal(existsSync(home), false)
})

test('worktrees share one private tracker, separate from other projects and any parent', async (t) => {
  const { dir } = temp(t)
  const parent = git(join(dir, 'parent'))
  init(parent, 'parent')
  const config = readFileSync(join(parent, '.git/config'), 'utf8')
  const home = join(parent, 'home')
  const repo = git(join(parent, 'one/app'))
  run(repo, 'git', 'worktree', 'add', '-q', '../linked')
  const plain = join(parent, 'two/app')
  mkdirSync(plain, { recursive: true })

  // Concurrent first commitments converge on one tracker.
  const app = new Beads(repo, home)
  const linked = new Beads(join(parent, 'one/linked'), home)
  const both = await Promise.all([app.create(work('A')), linked.create(work('B'))])
  assert.deepEqual(ids(await app.ready()), ids(both))
  assert.deepEqual(ids(await linked.ready()), ids(both))

  const other = new Beads(plain, home)
  assert.deepEqual(await other.ready(), [])
  const { id } = await other.create(work('C'))
  assert.deepEqual(ids(await other.ready()), [id])
  assert.equal(readdirSync(join(home, 'beads')).length, 2)
  assert.deepEqual(JSON.parse(run(parent, 'bd', 'list', '--all', '--flat', '--json')), [])
  assert.equal(readFileSync(join(parent, '.git/config'), 'utf8'), config)
  assert.deepEqual(readdirSync(repo), ['.git'])
})
