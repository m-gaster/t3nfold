import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
  return { verification, subject, source, database, check }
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
  const saved = new Verification(reopened)
  assert.deepEqual(saved.require(corrected, passed.id), passed)
  writeFileSync(source, 'changed after verification')
  assert.throws(() => saved.require(corrected, passed.id), /stale|changed/)
})
