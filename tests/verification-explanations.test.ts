import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Beads, type Issue } from '../src/beads.js'
import type { VerificationAtCapture } from '../src/chief-briefing.js'
import { Chief } from '../src/chief.js'
import type { Fleet } from '../src/fleet.js'
import { Store } from '../src/store.js'
import type { Action, Target, Thread } from '../src/types.js'
import { verificationLabel } from '../web/verification-label.js'

const project = 'fixture-project'
const generic = { state: 'unavailable' }
const tracker = { state: 'unavailable', reason: 'tracker' }
const closure = { state: 'unavailable', reason: 'closure' }

/** The installed bd with a private tracker in a temporary home. Only T3 is simulated. */
async function fixture(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'explanations-')))
  const repo = join(dir, 'project')
  const home = join(dir, 'home')
  const bin = join(dir, 'bin')
  for (const path of [repo, home, bin]) mkdirSync(path)
  execFileSync('git', ['init', '-q'], { cwd: repo })
  const path = process.env.PATH
  let store = new Store(join(home, 'chief.sqlite'))
  t.after(() => {
    process.env.PATH = path
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const remote = new Map<string, Thread>()
  const sent: Action[] = []
  const start = { id: '', environmentId: 'fixture', projectId: project, repo, cwd: repo, branch: 'main' }
  const fleet = {
    projects: [{ id: project, name: 'Fixture', start }],
    threads: [] as Thread[],
    canAct: true,
    async refresh() { this.threads = structuredClone([...remote.values()]) },
    async read(id: string) { return structuredClone(remote.get(id)!) },
    target: (_: string, cwd: string, model: string) =>
      ({ ...start, cwd, launch: { modelSelection: { model }, runtimeMode: 'auto' } }) as unknown as Target,
    assertTarget() {},
    async send(target: Target, action: Action, id: string) {
      sent.push(action)
      if (action.type === 'delegate') remote.set(target.id, {
        ...target, project: 'Fixture', title: target.id, url: 'https://example.invalid/' + target.id, agent: 'fixture',
        model: 'fixture', updated: new Date().toISOString(), revision: randomUUID(), status: 'idle', runId: randomUUID(),
        settled: false, pending: [], messages: [{ id, role: 'user', text: action.text, at: new Date().toISOString() }],
      } as unknown as Thread)
    },
  }
  const open = () => new Chief(store, fleet as unknown as Fleet, home, repo)
  let chief = open()
  await chief.owner('Track the export.', randomUUID())
  const authority = async () => {
    const { generation, ownerMessages } = await chief.tool({ op: 'status' }) as
      { generation: number; ownerMessages: { owner: string }[] }
    return { generation, owner: [ownerMessages[0].owner], reason: 'The owner asked for this outcome' }
  }
  const issue = await chief.tool({
    ...await authority(), op: 'create', title: 'Match the export', text: 'Fix the export',
    acceptance: 'The check passes', next: 'Inspect it',
  }) as Issue
  const { generation, ...rest } = await authority()
  const { thread } = await chief.tool({
    ...rest, generation, op: 'assign', readOnly: true, issue: issue.id, model: 'opus', text: 'Investigate',
  }) as { thread: string }
  await chief.tool({ op: 'verify', issue: issue.id, generation, argv: [process.execPath, '-e', ''] })
  const tracked = join(home, 'beads', readdirSync(join(home, 'beads')).find((name) => !name.startsWith('.'))!, '.beads')
  assert.ok(existsSync(tracked))
  const status = (id = issue.id) => chief.view().briefing!.groups.find((group) => group.objective === id)?.verification
  return {
    issue, thread, fleet, remote, sent, tracked, generation, status, authority,
    get chief() { return chief },
    get db() { return store.db },
    async capture() {
      const id = randomUUID()
      await chief.requestBriefing(id)
      return { id, status: status() }
    },
    async reopen(id: string) {
      const { groups } = await chief.tool({ op: 'briefing', ref: id }) as
        { groups: { objective: string; verification: VerificationAtCapture }[] }
      return groups.find((group) => group.objective === issue.id)?.verification
    },
    restart() {
      store.db.close()
      store = new Store(join(home, 'chief.sqlite'))
      chief = open()
    },
    exclude(...excludedThreads: string[]) { store.set('prefs', { ...store.prefs(), excludedThreads }) },
    /** Puts a failing bd ahead of the installed one. */
    breakTracker(script = 'echo "fixture-secret /private/tracker" >&2; exit 1') {
      writeFileSync(join(bin, 'bd'), '#!/bin/sh\n' + script + '\n')
      chmodSync(join(bin, 'bd'), 0o755)
      process.env.PATH = bin + delimiter + path
    },
    repairTracker() { process.env.PATH = path },
    /** The tracker accepts the closure, but the service stops before recording it. */
    async closeUnrecorded() {
      const { actor } = store.db.prepare('select actor from links where issue = ?').get(issue.id)!
      await new Beads(repo, home).close(issue.id, String(actor), 'Checked elsewhere')
    },
  }
}

test('a tracker that cannot be read is named without its error and stays frozen across recovery and restart', async (t) => {
  const f = await fixture(t)
  assert.equal((await f.capture()).status?.state, 'passed')

  f.breakTracker()
  const failed = await f.capture()
  assert.deepEqual(failed.status, tracker)
  const prompt = f.sent.at(-1) as { text: string }
  assert.match(prompt.text, /"verification":\{"state":"unavailable","reason":"tracker"\}/)
  const stored = f.db.prepare('select value from kv where k = ?').get('chief/briefing/' + failed.id)
  assert.doesNotMatch(prompt.text + JSON.stringify([stored, f.chief.view()]), /fixture-secret|private\/tracker/)
  assert.doesNotMatch(JSON.stringify(f.chief.view()), /proofs/)

  f.breakTracker('echo "not json"')
  assert.deepEqual((await f.capture()).status, tracker)
  f.repairTracker()
  renameSync(f.tracked, f.tracked + '-moved')
  assert.deepEqual((await f.capture()).status, tracker)
  renameSync(f.tracked + '-moved', f.tracked)

  f.restart()
  assert.equal((await f.capture()).status?.state, 'passed')
  assert.deepEqual(await f.reopen(failed.id), tracker)
})

test('a tracker closure that was never recorded is reported as missing its closure record, and stays frozen', async (t) => {
  const f = await fixture(t)
  await f.closeUnrecorded()
  const closed = await f.capture()
  assert.deepEqual(closed.status, closure)

  // Later records, even hidden ones, cannot rewrite the capture.
  const other = 'fixture/later'
  f.remote.set(other, { ...f.remote.get(f.thread)!, id: other })
  f.chief.memory.record({ project, issue: f.issue.id, thread: other, kind: 'verified', text: 'Later claim' })
  f.exclude(other)
  f.restart()
  assert.deepEqual(await f.reopen(closed.id), closure)
  assert.deepEqual((await f.capture()).status, generic)
})

test('a recorded closure stays closed while visible and generic once reviewed or hidden', async (t) => {
  const f = await fixture(t)
  const receipt = await f.chief.tool({
    op: 'verify', issue: f.issue.id, generation: f.generation, argv: [process.execPath, '-e', ''],
  }) as { id: string }
  await f.chief.tool({ op: 'close', issue: f.issue.id, generation: f.generation, receipt: receipt.id, text: 'Done' })
  const closed = await f.capture()
  assert.equal(closed.status?.state, 'closed')
  f.exclude(f.thread)
  assert.deepEqual(await f.reopen(closed.id), generic)
  assert.deepEqual((await f.capture()).status, generic)
  f.exclude()
  await f.chief.reviewBriefing(closed.id, [closed.status!.source])
  assert.deepEqual((await f.capture()).status, generic)
})

for (const [name, expected] of [['tracker', tracker], ['closure', closure]] as const) {
  test(`narrowing the scope removes a ${name} reason even when the hidden source was not captured`, async (t) => {
    const f = await fixture(t)
    f.db.exec('update chief_memory set reviewed = 1')
    f.chief.memory.record({ project, issue: f.issue.id, kind: 'note', text: 'Only new record' })
    if (name === 'tracker') f.breakTracker()
    else await f.closeUnrecorded()
    // An earlier worker that left no evidence is absent from the captured sources.
    const earlier = 'fixture/earlier'
    f.remote.set(earlier, { ...f.remote.get(f.thread)!, id: earlier })
    f.db.prepare('insert into deliveries values (?, ?)').run(randomUUID(), JSON.stringify({
      target: { id: earlier, projectId: project }, issue: f.issue.id, origin: 'worker', action: { type: 'delegate' }, rejected: 'fixture',
    }))
    const { id, status } = await f.capture()
    assert.deepEqual(status, expected)
    for (const hidden of [earlier, f.thread]) {
      f.exclude(hidden)
      assert.deepEqual(await f.reopen(id), generic)
    }
    f.exclude()
    assert.deepEqual(await f.reopen(id), expected)
    f.remote.delete(f.thread)
    f.restart()
    await f.chief.tick()
    assert.deepEqual(await f.reopen(id), generic)
  })

  test(`hidden, pending, legacy or missing records never receive a ${name} reason`, async (t) => {
    const f = await fixture(t)
    f.chief.memory.record({ project, issue: f.issue.id, kind: 'note', text: 'Visible even while offline' })
    if (name === 'tracker') f.breakTracker()
    else await f.closeUnrecorded()
    assert.deepEqual((await f.capture()).status, expected)
    const isGeneric = async (label: string) => {
      const { id, status } = await f.capture()
      assert.deepEqual(status, generic, label)
      return id
    }
    const { id: issue } = f.issue

    f.exclude(f.thread)
    const hidden = await isGeneric('excluded worker')
    f.exclude()
    assert.deepEqual(await f.reopen(hidden), generic, 'restored scope does not upgrade a frozen status')

    const worker = f.remote.get(f.thread)!
    f.remote.set(f.thread, { ...worker, parentId: 'fixture/parent' })
    f.exclude('fixture/parent')
    await isGeneric('excluded parent')
    f.exclude()
    f.remote.delete(f.thread)
    await isGeneric('missing worker')
    f.remote.set(f.thread, worker)

    const run = f.db.prepare('insert into verification_runs(id, project, issue) values (?, ?, ?)')
    run.run('pending', project, issue)
    assert.ok(!JSON.stringify(f.chief.view().briefing).includes('"pending"'))
    await isGeneric('pending check')
    f.db.exec("delete from verification_runs where id = 'pending'")

    const { thread } = f.db.prepare('select thread from verification_sources').get()!
    f.db.exec("pragma foreign_keys = off; update verification_sources set id = 'detached'")
    await isGeneric('legacy check without a source')
    f.db.prepare('update verification_sources set id = (select id from verification_runs), thread = ?').run(thread)
    f.db.exec('create table saved as select * from chief_memory where kind = \'check\'; delete from chief_memory where kind = \'check\'')
    await isGeneric('check whose record is missing')
    f.db.exec('insert into chief_memory select * from saved')

    f.db.exec('create table saved_links as select * from links; delete from links')
    if (name === 'tracker') await isGeneric('work that is not enrolled')
    f.db.exec('insert into links select * from saved_links')

    if (name === 'closure') {
      f.db.exec("update verification_sources set closure = 'Closure text'")
      await isGeneric('closure whose record is missing')
      f.db.exec('update verification_sources set closure = null')
    }

    f.fleet.canAct = false
    await isGeneric('offline')
    f.fleet.canAct = true
    assert.deepEqual((await f.capture()).status, expected, 'every record is visible again')

    if (name === 'closure') {
      f.chief.memory.record({ project, issue, kind: 'verified', text: 'Unbound closure claim' })
      await isGeneric('unbound closure record')
    }
  })
}

test('an abandoned review is not reported as missing its closure record', async (t) => {
  const f = await fixture(t)
  const review = await f.chief.tool({
    ...await f.authority(), op: 'create', review: f.issue.id, text: 'Check the export', evidence: ['export.csv'],
  }) as Issue
  await f.chief.tool({ op: 'close', abandon: true, issue: review.id, text: 'No longer needed', generation: f.generation })
  await f.capture()
  assert.deepEqual(f.status(review.id), generic)

  // Either record alone is enough: the review is saved before the tracker closes, the memory after.
  f.db.exec("create table saved as select * from chief_memory where kind = 'review abandoned'")
  assert.equal(f.db.prepare('select count(*) n from saved').get()!.n, 1)
  f.db.exec("delete from chief_memory where kind = 'review abandoned'")
  await f.capture()
  assert.deepEqual(f.status(review.id), generic)
  f.db.exec("insert into chief_memory select * from saved; update reviews set body = json_remove(body, '$.abandoned')")
  await f.capture()
  assert.deepEqual(f.status(review.id), generic)
  f.db.exec("delete from chief_memory where kind = 'review abandoned'")
  await f.capture()
  assert.deepEqual(f.status(review.id), closure)
})

test('the app never shows raw tracker errors, and still shows other failures', async (t) => {
  const f = await fixture(t)
  const outage = 'The task tracker could not be read or updated. Check that it is available.'
  const view = () => {
    const seen = f.chief.view()
    assert.doesNotMatch(JSON.stringify(seen), /SECRET_QA|fixture-secret|private\/tracker/)
    return seen
  }
  const snapshot = t.mock.method(Beads.prototype, 'snapshot', async () => { throw Error('SECRET_QA') })
  await f.chief.tick()
  assert.equal(view().error, outage)
  assert.deepEqual((await f.capture()).status, tracker)
  f.restart()
  await f.chief.tick()
  assert.equal(view().error, outage)
  assert.deepEqual(view().briefing!.groups.find((group) => group.objective === f.issue.id)?.verification, tracker)
  f.restart()
  assert.equal(view().error, '')
  await f.chief.tool({ op: 'status' })
  assert.equal(view().error, outage, 'reading status records the same failure')

  // Another failure in the same check keeps its own message.
  f.chief.policy()
  const { send } = f.fleet
  f.fleet.send = async () => { throw Error('T3 refused the update') }
  await f.chief.tick()
  assert.deepEqual(view().error.split('\n'), [outage, 'T3 refused the update'])
  f.fleet.send = send

  const { projects } = f.fleet
  f.fleet.projects = []
  f.chief.store.set('prefs', { ...f.chief.store.prefs(), excludedProjects: [project] })
  await f.chief.tick()
  assert.match(view().error, /Project unavailable or excluded/)
  assert.ok(!view().error.includes(outage))
  assert.ok(!JSON.stringify(view()).includes(f.issue.id))
  f.fleet.projects = projects
  f.chief.store.set('prefs', { ...f.chief.store.prefs(), excludedProjects: [] })
  snapshot.mock.restore()

  // The installed bd fails while the owner answers a question about tracked work.
  await f.chief.tool({
    ...await f.authority(), op: 'decide', route: 'ask', issue: f.issue.id, decision: 'locale', text: 'Which locale?',
  })
  f.breakTracker()
  await f.chief.tick()
  assert.equal(view().error, outage)
  await assert.rejects(f.chief.owner('Use French.', randomUUID(), { ask: view().asks[0].id }), { message: outage })
  await assert.rejects(f.chief.tool({ op: 'close', issue: f.issue.id, generation: f.generation, receipt: 'x', text: 'Done' }),
    /fixture-secret/, 'Astra still gets the original error')

  f.repairTracker()
  await f.chief.tick()
  assert.equal(view().error, '')
  f.fleet.refresh = async () => { throw Error('T3 is unreachable') }
  await f.chief.tick()
  assert.equal(view().error, 'T3 is unreachable')
})

test('a missing issue is reported apart from an outage and names nothing once its project is excluded', async (t) => {
  const f = await fixture(t)
  const missing = 'A tracked issue is missing from its task tracker. Ask Astra to check enrolled work.'
  const snapshot = t.mock.method(Beads.prototype, 'snapshot', async () => new Map())
  f.chief.policy()
  const { send } = f.fleet
  f.fleet.send = async () => { throw Error('T3 refused the update') }
  await f.chief.tick()
  assert.deepEqual(f.chief.view().error.split('\n'), [missing, 'T3 refused the update'])

  // Read before the next check replaces the message.
  f.chief.store.set('prefs', { ...f.chief.store.prefs(), excludedProjects: [project] })
  const seen = JSON.stringify(f.chief.view())
  for (const hidden of [f.issue.id, f.issue.title, project]) assert.ok(!seen.includes(hidden), hidden)

  f.chief.store.set('prefs', { ...f.chief.store.prefs(), excludedProjects: [] })
  f.fleet.send = send
  snapshot.mock.restore()
  await f.chief.tick()
  assert.equal(f.chief.view().error, '')
})

test('an issue missing from a readable tracker and packets without proof stay generic', async (t) => {
  const f = await fixture(t)
  f.breakTracker('echo "[]"')
  assert.deepEqual((await f.capture()).status, generic)
  f.breakTracker()
  const { id, status } = await f.capture()
  assert.deepEqual(status, tracker)
  f.db.prepare("update kv set value = json_remove(value, '$.proofs') where k = ?").run('chief/briefing/' + id)
  assert.deepEqual(await f.reopen(id), generic)
})

test('labels keep the existing wording and explain only known reasons', () => {
  const labels = {
    unavailable: 'Unavailable', unverified: 'Open work unverified', passed: 'Matching check passed',
    failed: 'Matching check failed', closed: 'Closure recorded at the receipt revision',
  }
  for (const [state, label] of Object.entries(labels) as [VerificationAtCapture['state'], string][]) {
    assert.equal(verificationLabel({ state }), label)
    if (state !== 'unavailable') assert.equal(verificationLabel({ state, reason: 'tracker' }), label)
  }
  assert.equal(verificationLabel({ state: 'unavailable', reason: 'tracker' }), 'Unavailable · Task tracker could not be read')
  assert.equal(verificationLabel({ state: 'unavailable', reason: 'closure' }),
    'Unavailable · Closed in the tracker without an Astra closure record')
  assert.equal(verificationLabel({ state: 'unavailable', reason: 'toString' as 'tracker' }), 'Unavailable')
})
