import assert from 'node:assert/strict'
import { once } from 'node:events'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Store } from '../src/store.js'
import { Verification, type Subject } from '../src/verification.js'

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'verification-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const cwd = join(dir, 'worktree')
  const git = (...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
  execFileSync('git', ['init', '-q', cwd], { stdio: 'pipe' })
  git('config', 'user.email', 'fixture@example.test')
  git('config', 'user.name', 'Verification Fixture')
  const source = join(cwd, 'answer.txt')
  writeFileSync(source, 'wrong')
  git('add', 'answer.txt')
  git('commit', '-qm', 'Add failing fixture')
  const database = join(dir, 'memory.sqlite')
  const store = new Store(database)
  t.after(() => store.db.close())
  const subject: Subject = {
    project: 'project', issue: 'issue', criteria: 'The answer is correct',
    generation: 1, attempt: 'worker', cwd,
  }
  const verification = new Verification(store)
  const check = [
    process.execPath, '-e',
    "const answer = require('node:fs').readFileSync('answer.txt', 'utf8'); if (answer !== 'correct') { console.error('Wrong answer:', answer); process.exitCode = 1 } else console.log('Correct answer')",
  ]
  return { verification, subject, source, database, git, check }
}

test('rejects a false worker success and persists independent evidence after correction', async (t) => {
  const { verification, subject, source, database, check } = fixture(t)
  const workerClaim = 'Success: the answer is correct'
  assert.throws(() => verification.require(subject, workerClaim), /missing/)

  const failed = await verification.run(subject, check)
  assert.equal(failed.passed, false)
  assert.equal(failed.exit, 1)
  assert.match(failed.output, /Wrong answer: wrong/)
  assert.throws(() => verification.require(subject, failed.id), /failed/)

  writeFileSync(source, 'correct')
  const corrected = { ...subject, attempt: 'correction' }
  const passed = await verification.run(corrected, check)
  assert.equal(passed.passed, true)
  assert.equal(passed.exit, 0)
  assert.deepEqual(passed.cmd, check)
  assert.notEqual(passed.revision, failed.revision)
  assert.match(passed.text, /The answer is correct/)
  assert.match(passed.text, /Correct answer/)
  assert.throws(() => verification.require(corrected, failed.id), /superseded/)

  const reopened = new Store(database)
  t.after(() => reopened.db.close())
  assert.deepEqual(new Verification(reopened).require(corrected, passed.id), passed)
})

test('binds evidence to the current intervention, issue, attempt and workspace', async (t) => {
  const { verification, subject } = fixture(t)
  const passed = await verification.run(subject, [process.execPath, '-e', ''])
  for (const update of [
    { criteria: 'Expanded criteria' }, { generation: 2 }, { attempt: 'new attempt' }, { cwd: '/' },
  ]) {
    assert.throws(() => verification.require({ ...subject, ...update }, passed.id), /stale/)
  }
  for (const update of [{ project: 'different project' }, { issue: 'different issue' }]) {
    assert.throws(() => verification.require({ ...subject, ...update }, passed.id), /missing/)
  }
})

test('supersedes an earlier pass with a later pending or failed check', async (t) => {
  const { verification, subject, check } = fixture(t)
  const passed = await verification.run(subject, [process.execPath, '-e', ''])
  const later = verification.run(subject, check)
  assert.throws(() => verification.require(subject, passed.id), /superseded/)
  const failed = await later
  assert.equal(failed.revision, passed.revision)
  assert.throws(() => verification.require(subject, failed.id), /failed/)
  assert.throws(() => verification.require(subject, passed.id), /superseded/)
})

test('detects changed tracked, staged and untracked contents in the worktree', async (t) => {
  const { verification, subject, source, git } = fixture(t)
  const check = [process.execPath, '-e', '']
  const initial = await verification.run(subject, check)
  writeFileSync(source, 'other')
  assert.throws(() => verification.require(subject, initial.id), /Git contents changed/)
  const edited = await verification.run(subject, check)
  git('add', 'answer.txt')
  assert.throws(() => verification.require(subject, edited.id), /Git contents changed/)
  const staged = await verification.run(subject, check)
  git('commit', '-qm', 'Stage a new answer')
  assert.throws(() => verification.require(subject, staged.id), /Git contents changed/)
  const committed = await verification.run(subject, check)
  const extra = join(subject.cwd, 'new\nfile.txt')
  writeFileSync(extra, 'new')
  assert.throws(() => verification.require(subject, committed.id), /Git contents changed/)
  const added = await verification.run(subject, check)
  writeFileSync(extra, 'now')
  assert.throws(() => verification.require(subject, added.id), /Git contents changed/)
  const updated = await verification.run(subject, check)
  unlinkSync(extra)
  assert.throws(() => verification.require(subject, updated.id), /Git contents changed/)
})

test('preserves literal arguments and rejects a passing command that changes the worktree', async (t) => {
  const { verification, subject } = fixture(t)
  const argument = 'literal argument; echo expanded'
  const receipt = await verification.run(subject, [
    process.execPath, '-e',
    "console.log(process.argv[1]); require('node:fs').writeFileSync('evidence.txt', 'changed')",
    argument,
  ])
  assert.equal(receipt.output, argument + '\n')
  assert.equal(receipt.exit, 0)
  assert.equal(receipt.passed, false)
  assert.match(receipt.text, /Git contents changed during verification/)
  assert.throws(() => verification.require(subject, receipt.id), /failed/)
})

test('a competing writer delays verification without losing its receipt or thread', async (t) => {
  const { database, subject, verification, check } = fixture(t)
  const writer = spawn(process.execPath, ['--experimental-sqlite', '-e', `
    const db = new (require('node:sqlite').DatabaseSync)(process.argv[1])
    db.exec('BEGIN IMMEDIATE')
    console.log('locked')
    setTimeout(() => { db.exec('COMMIT'); db.close() }, 300)
  `, database])
  const ready = await Promise.race([once(writer.stdout, 'data'), once(writer, 'exit')])
  assert.equal(String(ready[0]).trim(), 'locked')
  const result = await verification.run(subject, check, 'worker-thread')
  assert.equal(verification.source(result.id, subject.project, subject.issue)?.thread, 'worker-thread')
  assert.throws(() => verification.require(subject, result.id), /Verification failed/)
})

test('a failed receipt write leaves no orphaned thread evidence', async (t) => {
  const { database, subject, verification, check } = fixture(t)
  const other = new Store(database)
  t.after(() => other.db.close())
  other.db.exec(`create trigger abort_receipt before update of receipt on verification_runs
    begin select raise(abort, 'fixture write failure'); end`)
  await assert.rejects(verification.run(subject, check, 'worker-thread'), /fixture write failure/)
  assert.equal(other.db.prepare('select count(*) n from verification_sources').get()?.n, 0)
  assert.equal(verification.latest(subject.project, subject.issue)?.receipt, null)
})
