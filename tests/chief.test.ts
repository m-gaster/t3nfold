import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Beads, type Issue, type NewIssue } from '../src/beads.js'
import { Chief } from '../src/chief.js'
import type { Fleet } from '../src/fleet.js'
import { Store } from '../src/store.js'
import type { Action, Message, Project, Target, Thread } from '../src/types.js'

const project = 'fixture-project'
const environment = 'fixture-environment'
type Command = { target: Target; action: Action; id: string }

// The remote state outlives Chief. Only refresh updates the Fleet listing, as in production.
class SimulatedFleet implements Pick<
  Fleet,
  'projects' | 'threads' | 'canAct' | 'refresh' | 'read' | 'target' | 'assertTarget' | 'send'
> {
  readonly projects: Project[]
  readonly remote = new Map<string, Thread>()
  readonly calls: Command[] = []
  readonly applied = new Map<string, Command>()
  threads: Thread[] = []
  canAct = true
  loseNext?: 'before dispatch' | 'after dispatch'

  constructor(repo: string) {
    this.projects = [
      {
        id: project,
        name: 'Fixture',
        start: {
          id: '',
          environmentId: environment,
          projectId: project,
          repo,
          cwd: repo,
          branch: 'main',
        },
      },
    ]
  }

  async refresh() {
    this.threads = structuredClone([...this.remote.values()])
  }

  async read(id: string) {
    return structuredClone(this.thread(id))
  }

  target(projectId: string, cwd: string, model: string): Target {
    assert.equal(projectId, project)
    return { ...this.projects[0].start!, cwd, launch: { modelSelection: { model }, runtimeMode: 'auto' } }
  }

  assertTarget(thread: Thread, target: Target) {
    assert.deepEqual(
      [thread.id, thread.environmentId, thread.projectId, thread.cwd, thread.model],
      [target.id, target.environmentId, target.projectId, target.cwd, target.launch?.modelSelection.model],
    )
  }

  async send(target: Target, action: Action, id: string) {
    const command = structuredClone({ target, action, id })
    this.calls.push(command)
    const loss = this.loseNext
    this.loseNext = undefined
    if (loss === 'before dispatch') throw Error('Connection lost before dispatch')
    if (this.applied.has(id)) return
    if (action.type === 'delegate') {
      assert.equal(this.remote.has(target.id), false, 'duplicate launch for the same thread')
      this.remote.set(target.id, {
        ...target,
        project: 'Fixture',
        title: target.id,
        url: 'https://example.invalid/threads/' + target.id,
        agent: 'fixture',
        model: target.launch!.modelSelection.model,
        updated: new Date().toISOString(),
        revision: randomUUID(),
        status: 'running',
        runId: randomUUID(),
        settled: false,
        pending: [],
        messages: [],
      })
    }
    const thread = this.thread(target.id)
    if (action.type === 'delegate' || action.type === 'reply') {
      if (thread.status !== 'running') thread.runId = randomUUID()
      thread.status = 'running'
      this.message(target.id, 'user', action.text, id)
    } else if (action.type === 'stop') {
      this.finish(target.id, 'stopped')
    } else {
      assert.fail('Unexpected action ' + action.type)
    }
    this.applied.set(id, command)
    if (loss === 'after dispatch') throw Error('Acknowledgement lost after dispatch')
  }

  thread(id: string) {
    const thread = this.remote.get(id)
    assert.ok(thread, 'expected remote thread ' + id)
    return thread
  }

  message(threadId: string, role: Message['role'], text: string, id: string = randomUUID()) {
    const thread = this.thread(threadId)
    thread.messages.push({ id, role, text, at: new Date().toISOString() })
    thread.revision = randomUUID()
    return id
  }

  finish(id: string, status: 'idle' | 'stopped' = 'idle') {
    const thread = this.thread(id)
    thread.status = status
    thread.revision = randomUUID()
  }
}

// The tracker state survives Chief restarts and owns dependency and claim state.
function simulateTracker(t: TestContext) {
  const issues = new Map<string, Issue>()
  const dependencies = new Map<string, string[]>()
  const show = async (id: string) => {
    const issue = issues.get(id)
    assert.ok(issue, 'expected tracker issue ' + id)
    return { ...issue }
  }
  const ready = async () =>
    [...issues.values()]
      .filter(
        (issue) =>
          issue.status === 'open' &&
          dependencies.get(issue.id)!.every((id) => issues.get(id)?.status === 'closed'),
      )
      .map((issue) => ({ ...issue }))
  const claimed = async () =>
    [...issues.values()].filter((issue) => issue.status === 'in_progress').map((issue) => ({ ...issue }))
  const owned = async (id: string, actor: string) => {
    const issue = await show(id)
    assert.equal(issue.status, 'in_progress')
    assert.equal(issue.assignee, actor)
    return issue
  }

  t.mock.method(
    Beads.prototype,
    'create',
    async ({ title, description, acceptance, next, blockedBy = [] }: NewIssue) => {
      const id = 'fixture-' + (issues.size + 1)
      const issue = {
        id,
        title,
        description,
        acceptance_criteria: acceptance,
        status: 'open',
        notes: 'Next: ' + next,
        updated_at: new Date().toISOString(),
      }
      issues.set(id, issue)
      dependencies.set(id, blockedBy)
      return { ...issue }
    },
  )
  t.mock.method(Beads.prototype, 'show', show)
  t.mock.method(Beads.prototype, 'snapshot', async () => new Map(issues))
  t.mock.method(Beads.prototype, 'ready', ready)
  t.mock.method(Beads.prototype, 'claimed', claimed)
  t.mock.method(Beads.prototype, 'claim', async (id: string, actor: string) => {
    const issue = await show(id)
    if (issue.status === 'in_progress') return owned(id, actor)
    assert.ok(
      (await ready()).some((item) => item.id === id),
      'claim must be ready',
    )
    const claim = { ...issue, status: 'in_progress', assignee: actor, updated_at: new Date().toISOString() }
    issues.set(id, claim)
    return { ...claim }
  })
  t.mock.method(Beads.prototype, 'heartbeat', async (id: string, actor: string) => {
    await owned(id, actor)
  })
  t.mock.method(Beads.prototype, 'close', async (id: string, actor: string, evidence: string) => {
    const issue = await owned(id, actor)
    issues.set(id, { ...issue, status: 'closed', notes: issue.notes + '\nEvidence: ' + evidence })
  })
  return { show, ready, claimed }
}

function fixture(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'chief-')))
  const repo = join(dir, 'project')
  mkdirSync(repo)
  const home = join(dir, 'home')
  mkdirSync(home)
  let store = new Store(join(home, 'chief.sqlite'))
  t.after(() => {
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  execFileSync('git', ['init', '-q', '--initial-branch=main'], { cwd: repo })
  const fleet = new SimulatedFleet(repo)
  const tracker = simulateTracker(t)
  const start = () => new Chief(store, fleet as unknown as Fleet, home, repo)
  return {
    chief: start(),
    fleet,
    tracker,
    restart() {
      store.db.close()
      store = new Store(join(home, 'chief.sqlite'))
      return start()
    },
  }
}

async function create(chief: Chief, title: string, blockedBy?: string[]) {
  return (await chief.tool({
    op: 'create',
    title,
    text: 'Investigate ' + title,
    acceptance: 'The independent check succeeds',
    next: 'Inspect the evidence',
    blockedBy,
  })) as Issue
}

async function generation(chief: Chief) {
  return ((await chief.tool({ op: 'status' })) as { generation: number }).generation
}

const assign = (chief: Chief, issue: Issue, generation: number) =>
  chief.tool({
    op: 'assign',
    readOnly: true,
    issue: issue.id,
    model: 'opus',
    text: 'Investigate and report evidence',
    generation,
  }) as Promise<{ thread: string }>

async function supervisor(chief: Chief) {
  const id = randomUUID()
  await chief.owner('Investigate the fixture and verify any fix.', id)
  return environment + '/' + id
}

const workerLaunches = (fleet: SimulatedFleet, supervisorId: string) =>
  [...fleet.applied.values()].filter(
    ({ target, action }) => target.id !== supervisorId && action.type === 'delegate',
  )

test('restart retries an undispatched supervisor launch with the original command identity', async (t) => {
  const f = fixture(t)
  const id = randomUUID()
  const text = 'Track the investigation.'
  const thread = environment + '/' + id
  f.fleet.loseNext = 'before dispatch'
  await assert.rejects(f.chief.owner(text, id), /before dispatch/)
  assert.equal(f.fleet.remote.has(thread), false)

  const chief = f.restart()
  await chief.tick()
  assert.deepEqual(
    f.fleet.calls.map((call) => [call.id, call.target.id]),
    [
      [id, thread],
      [id, thread],
    ],
  )
  assert.equal(chief.view().error, '')
  assert.equal(chief.view().url, f.fleet.thread(thread).url)
  await chief.owner(text, id)
  assert.equal(f.fleet.calls.length, 2)
  assert.equal(f.fleet.thread(thread).messages.filter((message) => message.id === id).length, 1)
})

test('a whole-period briefing prioritizes a verified correction across intervening work', async (t) => {
  const f = fixture(t)
  const { chief, fleet } = f
  const session = await supervisor(chief)
  const issue = await create(chief, 'Match the documented date range')
  const current = await generation(chief)
  const { thread } = await assign(chief, issue, current)
  const target = fleet.thread(thread)
  const report = chief.memory.record({
    project, issue: issue.id, thread, kind: 'event', key: project + '/' + issue.id + '/result/first',
    text: 'The worker claimed all date range tests were green.',
  })
  const otherProject = 'docs-project'
  fleet.projects.push({ id: otherProject, name: 'Documentation' })
  const docsThread = environment + '/docs'
  fleet.remote.set(docsThread, {
    ...target, id: docsThread, projectId: otherProject, title: 'Documentation format', messages: [],
    pending: [{ id: 'locale', text: 'Which locale should the examples use?', kind: 'question' }],
  })
  const notes = Array.from({ length: 120 }, (_, index) => chief.memory.record({
    project: otherProject, issue: 'docs-format', thread: docsThread, kind: 'note',
    text: 'Intervening revision ' + index + ' ' + 'Routine formatting details. '.repeat(80),
  }))
  const note = chief.memory.record({
    project, issue: 'cache', kind: 'note', text: 'Unrelated cache migration reached staging.',
  })
  const fixtureFile = join(chief.cwd, 'date-range.txt')
  const verify = () => chief.tool({
    op: 'verify', issue: issue.id, generation: current,
    argv: [process.execPath, '-e',
      'const range = require("node:fs").readFileSync("date-range.txt", "utf8"); console.log(range); if (range !== "monthly") process.exitCode = 1'],
  }) as Promise<{ id: string; passed: boolean }>
  writeFileSync(fixtureFile, 'wrong range')
  fleet.finish(thread)
  const failed = await verify()
  assert.equal(failed.passed, false)
  const correction = chief.memory.record({
    project, issue: issue.id, thread, kind: 'note', text: 'Correction restores the monthly range.',
  })
  writeFileSync(fixtureFile, 'monthly')
  const passed = await verify()
  assert.equal(passed.passed, true)
  await chief.tool({
    op: 'close', issue: issue.id, generation: current, receipt: passed.id,
    text: 'The corrected range now matches the documented contract.',
  })

  const id = randomUUID()
  fleet.loseNext = 'after dispatch'
  await assert.rejects(chief.requestBriefing(id), /Acknowledgement lost/)
  const first = chief.view().briefing!
  assert.equal(first.id, id)
  assert.equal(first.partial, false)
  assert.ok(first.evidence.every((source) => !source.reviewed))
  const shown = first.evidence.map((source) => source.id)
  assert.ok([...notes, note, correction, report].every((source) => shown.includes(source)))
  const call = fleet.calls.find((command) => command.id === id)!
  assert.equal(call.action.type, 'reply')
  const synthesis = JSON.parse(call.action.text.split('Grouped briefing evidence:\n')[1])
  const csv = synthesis.groups.find((group: { objective: string }) => group.objective === issue.id)
  const closure = first.evidence.find((source) => source.kind === 'closure')!
  const failedSource = first.evidence.find((source) => source.ref === failed.id)!
  assert.deepEqual(
    csv.timeline.filter((source: { id: number }) => [report, failedSource.id, correction, closure.id].includes(source.id))
      .map((source: { id: number }) => source.id),
    [report, failedSource.id, correction, closure.id],
  )
  assert.equal(csv.timeline.at(-1).ref, passed.id)
  assert.match(csv.timeline.at(-1).excerpt, /Verification passed/)
  assert.match(csv.timeline.at(-1).closureExplanation, /documented contract/)
  const documentation = synthesis.groups.find((group: { objective: string }) => group.objective === 'docs-format')
  assert.equal(documentation.sourceCount, notes.length)
  assert.equal(documentation.asksAtCapture[0].text, 'Which locale should the examples use?')
  assert.ok(synthesis.groups.some((group: { objective: string }) => group.objective === 'cache'))
  assert.doesNotMatch(call.action.text, /Intervening revision 40/)
  assert.ok(call.action.text.length < 12000)

  const late = chief.memory.record({
    project, issue: issue.id, kind: 'note', text: 'A new export fixture arrived after capture.',
  })
  const restarted = f.restart()
  await restarted.requestBriefing(id)
  assert.equal(fleet.calls.filter((command) => command.id === id).length, 1)
  assert.equal(fleet.thread(session).messages.find((message) => message.id === id)?.role, 'user')
  assert.deepEqual(restarted.view().briefing, first)
  await assert.rejects(restarted.reviewBriefing(id, [...shown, late]), /displayed/)
  await restarted.reviewBriefing(id, [closure.id])
  assert.ok(restarted.view().briefing!.evidence.find((source) => source.id === closure.id)?.reviewed)
  assert.ok(restarted.view().briefing!.evidence.some((source) => !source.reviewed))
  await restarted.reviewBriefing(id, shown)
  assert.ok(restarted.view().briefing!.evidence.every((source) => source.reviewed))

  const second = (await restarted.requestBriefing(randomUUID())).briefing!
  assert.deepEqual(second.evidence.filter((source) => !source.context).map((source) => source.id), [late])
  assert.ok(second.evidence.some((source) => source.context && source.reviewed))
})

test('briefings distinguish worker interruptions, refusals and blockers from notes', async (t) => {
  const { chief } = fixture(t)
  await supervisor(chief)
  const issue = 'fixture-events'
  const records = [
    { kind: 'event', key: project + '/' + issue + '/result/stopped', text: issue + ' worker stopped. Inspect the interruption and respect owner stops.' },
    { kind: 'delivery refused', text: 'New owner instructions superseded this update' },
    { kind: 'event', key: project + '/' + issue + '/request', text: issue + ' Blocked on T3 request fixture-request' },
    { kind: 'note', text: 'Routine progress' },
  ].map((entry) => chief.memory.record({ project, issue, ...entry }))
  const { briefing } = await chief.requestBriefing(randomUUID())
  assert.deepEqual(records.map((id) => briefing!.evidence.find((source) => source.id === id)?.label),
    ['Worker interruption', 'Delivery refusal', 'Recorded blocker', 'Recorded note'])
})

test('a matching failed check at capture does not verify a new attempt or new owner instructions', async (t) => {
  const { chief, fleet } = fixture(t)
  await supervisor(chief)
  const issue = await create(chief, 'Check current attempts')
  const current = await generation(chief)
  const { thread } = await assign(chief, issue, current)
  fleet.finish(thread)
  const originalRun = fleet.thread(thread).runId
  await chief.tool({ op: 'verify', issue: issue.id, generation: current, argv: [process.execPath, '-e', 'process.exit(1)'] })
  const capture = async () => (await chief.requestBriefing(randomUUID())).briefing!.groups
    .find((group) => group.objective === issue.id)!.verification
  const failure = await capture()
  assert.equal(failure.state, 'failed')
  assert.ok(failure.source)

  fleet.thread(thread).runId = randomUUID()
  assert.deepEqual(await capture(), { state: 'unverified' })

  fleet.thread(thread).runId = originalRun
  assert.deepEqual(await capture(), failure)
  await chief.owner('Use the updated instructions.', randomUUID())
  assert.deepEqual(await capture(), { state: 'unverified' })
})

test('legacy correction receipts require the sent reply and its matching worker launch', async (t) => {
  const { chief, fleet } = fixture(t)
  await supervisor(chief)
  const issue = await create(chief, 'Verify the corrected export')
  const current = await generation(chief)
  const { thread } = await assign(chief, issue, current)
  fleet.finish(thread)
  await chief.tool({ op: 'verify', issue: issue.id, generation: current, argv: [process.execPath, '-e', 'process.exit(1)'] })
  const first = (await chief.requestBriefing(randomUUID())).briefing!
  await chief.tool({ op: 'follow', issue: issue.id, thread, text: 'Correct the failed case', generation: current })
  fleet.finish(thread)
  const reply = chief.deliveries.findLast((delivery) => delivery.issue === issue.id && delivery.action.type === 'reply')!
  const run = (delivery: string, generation = current) => chief.verification.run({
    project, issue: issue.id, criteria: reply.criteria!, generation, cwd: reply.target.cwd,
    attempt: delivery + '/' + fleet.thread(thread).runId,
  }, [process.execPath, '-e', 'console.log("seven checks passed")'])
  const receipt = await run(reply.id)
  const record = (ref: string, text: string, sourceThread = thread) =>
    chief.memory.record({ project, issue: issue.id, thread: sourceThread, kind: 'check', ref, text })
  const correction = record(receipt.id, receipt.text)
  const setReply = chief.store.db.prepare('update deliveries set body = ? where id = ?')
  setReply.run(JSON.stringify({ ...reply, sent: false }), reply.id)
  const beforeProvenance = (await chief.requestBriefing(randomUUID())).briefing!
  assert.equal(beforeProvenance.evidence.find((source) => source.id === correction)?.label, 'Recorded note')
  setReply.run(JSON.stringify(reply), reply.id)
  const positive = (await chief.requestBriefing(randomUUID())).briefing!
  assert.equal(positive.evidence.find((source) => source.id === correction)?.label, 'Independent check passed')
  assert.deepEqual(positive.groups.find((group) => group.objective === issue.id)?.verification,
    { state: 'passed', source: correction })
  assert.equal(positive.groups.find((group) => group.objective === issue.id)?.title, issue.title)
  const original = await chief.tool({ op: 'briefing', ref: beforeProvenance.id, source: correction }) as { label: string }
  assert.equal(original.label, 'Recorded note')

  const negatives = [record(receipt.id, 'Forged receipt text')]
  negatives.push(chief.memory.record({
    project, issue: issue.id, thread, kind: 'verified', ref: receipt.id, text: receipt.text,
    key: 'verification-closed/' + receipt.id,
  }))
  const other = fleet.thread(thread)
  const wrongThread = environment + '/other-worker'
  fleet.remote.set(wrongThread, { ...other, id: wrongThread })
  negatives.push(record(receipt.id, receipt.text, wrongThread))
  for (const change of [
    { sent: false }, { rejected: 'fixture refusal' }, { origin: 'event' }, { action: { type: 'stop' } },
    { issue: 'other-issue' }, { criteria: 'wrong criteria' }, { generation: current + 1 },
    { target: { ...reply.target, id: wrongThread } }, { target: { ...reply.target, cwd: '/elsewhere' } },
    { target: { ...reply.target, projectId: 'other-project' } },
  ]) {
    const id = randomUUID()
    chief.store.db.prepare('insert into deliveries values (?, ?)').run(id, JSON.stringify({ ...reply, ...change, id }))
    const unmatched = await run(id)
    negatives.push(record(unmatched.id, unmatched.text))
  }
  const latest = (await chief.requestBriefing(randomUUID())).briefing!
  assert.ok(negatives.every((id) => latest.evidence.find((source) => source.id === id)?.label === 'Recorded note'))
  assert.ok(!latest.evidence.some((source) => source.kind === 'closure'))
  const frozen = await chief.tool({ op: 'briefing', ref: first.id }) as { groups: Array<{ checks: { passed: number } }> }
  assert.ok(frozen.groups.every((group) => group.checks.passed === 0))
})

test('only a scoped, bound receipt supports a verified outcome after its thread disappears', async (t) => {
  const f = fixture(t)
  const { chief, fleet } = f
  const session = await supervisor(chief)
  const issue = await create(chief, 'Keep the verified outcome')
  const current = await generation(chief)
  const { thread } = await assign(chief, issue, current)
  fleet.finish(thread)
  const receipt = await chief.tool({
    op: 'verify', issue: issue.id, generation: current,
    argv: [process.execPath, '-e', 'console.log("Actual CLI test result")'],
  }) as { id: string; passed: boolean }
  assert.equal(receipt.passed, true)
  const actual = chief.memory.search('Actual CLI test result', [project])[0]
  const forged = chief.memory.record({ ...actual, key: undefined, thread: session })
  const parent = environment + '/parent'
  const grandparent = environment + '/grandparent'
  const root = environment + '/root'
  const worker = fleet.thread(thread)
  fleet.remote.set(parent, { ...worker, id: parent, parentId: grandparent, rootId: root })
  fleet.remote.set(grandparent, { ...worker, id: grandparent, parentId: root, rootId: root })
  worker.parentId = parent
  worker.rootId = root
  await chief.tool({ op: 'close', issue: issue.id, generation: current, receipt: receipt.id, text: 'Closure narrative' })
  const first = (await chief.requestBriefing(randomUUID())).briefing!
  const closed = first.evidence.find((source) => source.label === 'Verified outcome and closure')!
  assert.deepEqual(first.groups.find((group) => group.objective === issue.id)?.verification,
    { state: 'closed', source: closed.id })
  assert.equal(closed.url, fleet.thread(thread).url)
  assert.equal(closed.explanation, 'Closure narrative')
  assert.doesNotMatch(closed.text, /Closure narrative/)
  assert.equal(first.evidence.find((source) => source.id === forged)?.label, 'Recorded note')

  fleet.remote.delete(thread)
  fleet.remote.delete(parent)
  fleet.remote.delete(grandparent)
  await chief.tool({ op: 'briefing', ref: first.id })
  const recovered = chief.view().briefing!
  const local = recovered.evidence.find((source) => source.id === closed.id)!
  assert.equal(local.label, 'Verified outcome and closure · Local receipt only')
  assert.match(local.text, /Actual CLI test result/)
  assert.doesNotMatch(local.text, /Closure narrative/)
  assert.equal(local.thread, undefined)
  assert.equal(local.url, undefined)
  assert.equal(local.explanation, undefined)
  assert.equal(recovered.evidence.some((source) => source.id === actual.id), false)

  chief.store.set('prefs', { ...chief.store.prefs(), excludedThreads: [grandparent] })
  await assert.rejects(chief.tool({ op: 'briefing', ref: first.id, source: closed.id }), /unavailable/)
  const filtered = chief.view().briefing!
  assert.equal(filtered.scopeChanged, true)
  assert.equal(filtered.evidence.some((source) => source.id === closed.id), false)
  await chief.reviewBriefing(first.id, [closed.id])
  const untouched = chief.store.db.prepare('select reviewed from chief_memory where id = ?').get(closed.id)
  assert.equal(untouched?.reviewed, 0)
})

for (const loss of ['before dispatch', 'after dispatch'] as const) {
  test('restart recovers a worker launch interrupted ' + loss, async (t) => {
    const f = fixture(t)
    const chiefId = await supervisor(f.chief)
    const issue = await create(f.chief, 'Recover dispatch')
    const current = await generation(f.chief)
    f.fleet.loseNext = loss
    await assert.rejects(assign(f.chief, issue, current), new RegExp(loss))
    const original = f.fleet.calls.at(-1)!
    const claim = await f.tracker.show(issue.id)
    assert.ok(claim.assignee)
    assert.equal(claim.status, 'in_progress')
    assert.equal(f.fleet.remote.has(original.target.id), loss === 'after dispatch')

    let chief = f.restart()
    await chief.tick()
    assert.equal(chief.view().error, '')
    const calls = f.fleet.calls.filter((call) => call.target.id !== chiefId)
    assert.deepEqual(calls, loss === 'before dispatch' ? [original, original] : [original])
    assert.deepEqual(workerLaunches(f.fleet, chiefId), [original])
    assert.deepEqual(chief.memory.search('worker is missing', [project]), [])

    const running = f.fleet.thread(original.target.id)
    assert.equal(running.status, 'running')
    chief = f.restart()
    await chief.tick()
    await assert.rejects(assign(chief, issue, current), /Already assigned/)
    assert.equal((await f.tracker.show(issue.id)).assignee, claim.assignee)
    assert.deepEqual(workerLaunches(f.fleet, chiefId), [original])
  })
}

test('recovery wakes the supervisor once for a completed run and a newly ready dependent issue', async (t) => {
  const f = fixture(t)
  const chiefId = await supervisor(f.chief)
  const first = await create(f.chief, 'Investigate original issue')
  const dependent = await create(f.chief, 'Implement dependent fix', [first.id])
  const current = await generation(f.chief)
  await assert.rejects(assign(f.chief, dependent, current), /Dependencies or blockers remain/)
  const { thread } = await assign(f.chief, first, current)
  const report = 'The fixture passed its independent probe.'
  const reportId = f.fleet.message(thread, 'assistant', report)
  f.fleet.finish(thread)
  f.fleet.finish(chiefId)

  let chief = f.restart()
  f.fleet.loseNext = 'after dispatch'
  await chief.tick()
  assert.match(chief.view().error, /Acknowledgement lost/)
  const wake = f.fleet.calls.at(-1)!
  assert.equal(wake.target.id, chiefId)
  assert.equal(wake.action.type, 'reply')
  assert.ok(wake.action.text.includes(report))
  assert.equal((await f.tracker.show(first.id)).status, 'in_progress')

  f.fleet.finish(chiefId)
  chief = f.restart()
  await chief.tick()
  await chief.tick()
  assert.equal(chief.view().error, '')
  const evidence = chief.memory.search('worker finished', [project])
  assert.deepEqual(
    evidence.map(({ issue, thread, ref }) => [issue, thread, ref]),
    [[first.id, thread, reportId]],
  )
  assert.deepEqual(
    f.fleet.calls.filter(({ action }) => action.type === 'reply'),
    [wake],
  )

  const receipt = (await chief.tool({
    op: 'verify',
    issue: first.id,
    generation: current,
    argv: [process.execPath, '-e', 'console.log("Independent check succeeded")'],
  })) as { id: string; passed: boolean; output: string }
  assert.equal(receipt.passed, true)
  assert.match(receipt.output, /Independent check succeeded/)
  await chief.tool({
    op: 'close',
    issue: first.id,
    generation: current,
    receipt: receipt.id,
    text: 'Verified independently.',
  })
  assert.deepEqual(
    (await f.tracker.ready()).map(({ id }) => id),
    [dependent.id],
  )

  chief = f.restart()
  await chief.tick()
  const ready = f.fleet.calls.at(-1)!
  assert.equal(ready.target.id, chiefId)
  assert.equal(ready.action.type, 'reply')
  assert.ok(ready.action.text.includes(dependent.id + ' is ready'))
  f.fleet.finish(chiefId)
  await chief.tick()
  assert.deepEqual(
    f.fleet.calls.filter(({ action }) => action.type === 'reply'),
    [wake, ready],
  )
  assert.equal(workerLaunches(f.fleet, chiefId).length, 1)
  await assign(chief, dependent, current)
  assert.equal(workerLaunches(f.fleet, chiefId).length, 2)
})

test('recovery surfaces missing and stopped workers without launching replacements', async (t) => {
  const f = fixture(t)
  const chiefId = await supervisor(f.chief)
  const missing = await create(f.chief, 'Missing worker')
  const stopped = await create(f.chief, 'Stopped worker')
  const current = await generation(f.chief)
  const missingWorker = await assign(f.chief, missing, current)
  const stoppedWorker = await assign(f.chief, stopped, current)
  f.fleet.remote.delete(missingWorker.thread)
  f.fleet.finish(stoppedWorker.thread, 'stopped')
  f.fleet.finish(chiefId)

  const chief = f.restart()
  await chief.tick()
  const wake = f.fleet.calls.at(-1)!
  assert.equal(wake.target.id, chiefId)
  assert.equal(wake.action.type, 'reply')
  assert.ok(wake.action.text.includes(missing.id + ' worker is missing'))
  assert.ok(wake.action.text.includes(stopped.id + ' worker stopped'))
  f.fleet.finish(chiefId)
  await f.restart().tick()
  assert.deepEqual(
    f.fleet.calls.filter(({ action }) => action.type === 'reply'),
    [wake],
  )
  assert.equal(workerLaunches(f.fleet, chiefId).length, 2)
  assert.deepEqual((await f.tracker.claimed()).map(({ id }) => id).sort(), [missing.id, stopped.id].sort())
})

test('owner intervention in a worker thread supersedes an undispatched redirect across restart', async (t) => {
  const f = fixture(t)
  const chiefId = await supervisor(f.chief)
  const issue = await create(f.chief, 'Respect intervention')
  const previous = await generation(f.chief)
  const { thread } = await assign(f.chief, issue, previous)
  const redirect = { op: 'redirect', thread, text: 'Continue with the original plan.', generation: previous }
  f.fleet.loseNext = 'before dispatch'
  await assert.rejects(f.chief.tool(redirect), /before dispatch/)
  const interrupted = f.fleet.calls.at(-1)!
  const ownerId = f.fleet.message(thread, 'user', 'Pause. Hold work until I confirm the scope.')
  f.fleet.finish(chiefId)

  const chief = f.restart()
  await chief.tick()
  assert.equal(
    f.fleet.applied.has(interrupted.id),
    false,
    'stale work reached the worker after the owner intervened',
  )
  const current = await generation(chief)
  assert.equal(current, previous + 1)
  const interventions = chief.memory.search('owner intervened', [project])
  assert.deepEqual(
    interventions.map(({ issue, thread, ref }) => [issue, thread, ref]),
    [[issue.id, thread, ownerId]],
  )
  await assert.rejects(chief.tool(redirect), /latest owner instruction/)

  await chief.tool({ ...redirect, text: 'Pause and report what has changed.', generation: current })
  assert.equal(f.fleet.calls.at(-1)!.target.id, thread)
  assert.equal(workerLaunches(f.fleet, chiefId).length, 1)
})

test('a refused wake returns its events for delivery without duplicating the worker', async (t) => {
  const f = fixture(t)
  const leader = await supervisor(f.chief)
  const issue = await create(f.chief, 'Recover notification')
  const { thread } = await assign(f.chief, issue, await generation(f.chief))
  f.fleet.finish(leader)
  f.fleet.finish(thread)
  const send = f.fleet.send.bind(f.fleet)
  const { Rejected } = await import('../src/t3.js')
  f.fleet.send = async () => {
    throw new Rejected('Refused')
  }
  await f.chief.tick()
  assert.match(f.chief.view().error, /Refused/)
  f.fleet.send = send
  const chief = f.restart()
  await chief.tick()
  assert.equal(f.fleet.calls.at(-1)?.target.id, leader)
  assert.equal(f.fleet.calls.at(-1)?.action.type, 'reply')
  f.fleet.finish(leader)
  await chief.tick()
  assert.equal(f.fleet.calls.filter((c) => c.action.type === 'reply').length, 1)
})

test('stop remains available after switching to manual, limited to managed workers', async (t) => {
  const f = fixture(t)
  const leader = await supervisor(f.chief)
  const issue = await create(f.chief, 'Cancel worker')
  const { thread } = await assign(f.chief, issue, await generation(f.chief))
  const prefs = f.chief.store.prefs()
  prefs.supervision.mode = 'manual'
  f.chief.store.set('prefs', prefs)
  await assert.rejects(f.chief.tool({ op: 'stop', thread: leader }), /assigned worker/)
  await f.chief.tool({ op: 'stop', thread })
  assert.equal(f.fleet.thread(thread).status, 'stopped')
})

test('an owner can replace a mismatched supervisor and recover the editable summary', async (t) => {
  const f = fixture(t)
  const leader = await supervisor(f.chief)
  await f.chief.editSummary('Check the export')
  f.fleet.thread(leader).model = 'another-model'
  await f.chief.tick()
  assert.match(f.chief.view().error, /missing/)
  const view = await f.chief.owner('Resume the export.', randomUUID())
  assert.equal(view.summary, 'Check the export')
  assert.notEqual(view.url, f.fleet.thread(leader).url)
  assert.match(f.fleet.thread(f.fleet.calls.at(-1)!.target.id).messages[0].text, /Check the export/)
})

test('a model change allows stopping a managed worker, but a lost stop cannot kill a later run', async (t) => {
  const f = fixture(t)
  await supervisor(f.chief)
  const i = await create(f.chief, 'Handle changed worker')
  const current = await generation(f.chief)
  const { thread } = await assign(f.chief, i, current)
  const worker = f.fleet.thread(thread)
  worker.model = 'different'
  await f.chief.tick()
  assert.equal(f.chief.memory.search('worker destination changed', [project]).length, 1)
  await f.chief.tool({ op: 'stop', thread })
  assert.equal(worker.status, 'stopped')
  const next = await assign(f.chief, i, current)
  f.fleet.loseNext = 'before dispatch'
  await assert.rejects(f.chief.tool({ op: 'stop', thread: next.thread }), /before dispatch/)
  f.fleet.thread(next.thread).runId = randomUUID()
  await f.restart().tick()
  assert.equal(f.fleet.thread(next.thread).status, 'running')
})
