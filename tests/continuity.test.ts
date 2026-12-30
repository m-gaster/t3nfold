import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Beads } from '../src/beads.js'
import { briefingOverview } from '../src/chief-briefing-synthesis.js'
import { Chief } from '../src/chief.js'
import { Fleet } from '../src/fleet.js'
import { Store } from '../src/store.js'
import type { T3 } from '../src/t3.js'
import type { Action, Message, Preferences, Target, Thread } from '../src/types.js'

/** The real Chief and Fleet over a T3 source held in memory. No tracker or network is used. */
async function setup(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'continuity-')))
  const repo = join(home, 'repo')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
  const tracker = t.mock.method(Beads.prototype, 'ready', async () => [])
  t.mock.method(Beads.prototype, 'snapshot', async () => new Map())
  const t3 = {
    threads: new Map<string, Thread>(), sent: [] as string[], lists: 0, reads: 0, canAct: true,
    /** Runs before each answer and can throw. `n` counts lists. */
    onList: (_n: number): unknown => undefined,
    onRead: (): unknown => undefined,
    async list() {
      await t3.onList(++t3.lists)
      const start = { id: '', environmentId: 'env', projectId: 'p', repo, cwd: repo, branch: 'main' }
      return structuredClone({ projects: [{ id: 'p', name: 'App', start }], threads: [...t3.threads.values()], canAct: t3.canAct })
    },
    async detail(thread: Thread) { return thread },
    async history(thread: Thread) {
      t3.reads++
      await t3.onRead()
      return { messages: structuredClone(t3.threads.get(thread.id)!.messages), findings: [] }
    },
    async act(target: Target, action: Action, id: string) {
      t3.sent.push(id)
      const message = { id, role: 'user', text: 'text' in action ? action.text : '', at: new Date().toISOString() } as Message
      if (action.type !== 'delegate') return void t3.threads.get(target.id)!.messages.push(message)
      t3.threads.set(target.id, {
        ...target, project: 'App', title: 'Talk with Astra', url: 'https://example.invalid/' + target.id, agent: 'codex',
        model: 'gpt-6.3-astra', updated: message.at, revision: randomUUID(), status: 'idle', runId: 'run', settled: false,
        pending: [], messages: [message],
      })
    },
  }
  const path = join(home, 'chief.sqlite')
  let store = new Store(path)
  t.after(() => { store.db.close(); rmSync(home, { recursive: true, force: true }) })
  const f = {
    t3, tracker, chief: undefined! as Chief, fleet: undefined! as Fleet, session: '',
    start() {
      f.fleet = new Fleet(t3 as unknown as T3, store, [repo])
      f.chief = new Chief(store, f.fleet, home, repo)
    },
    restart() { store.db.close(); store = new Store(path); f.start() },
    async talk() {
      const id = randomUUID()
      await f.chief.owner('Keep the export correct.', id)
      f.session = 'env/' + id
    },
    /** Runs one check with a hook that sees list calls counted from its first. */
    async tick(hook?: (n: number) => unknown) {
      const before = t3.lists
      if (hook) t3.onList = (n) => hook(n - before)
      await f.chief.tick()
      t3.onList = () => undefined
    },
    prefs(change: Partial<Preferences>) { store.set('prefs', { ...store.prefs(), ...change }) },
    rows: () => store.db.prepare("select * from chief_memory where kind like 'coverage%' order by id").all(),
    /** A for access, C for conversation, and + when confirmed. */
    seen: () => f.rows().map((r) => (r.thread === null ? 'A' : 'C') + (r.kind === 'coverage confirmed' ? '+' : '')).join(' '),
    async brief() { return (await f.chief.requestBriefing(randomUUID())).briefing! },
    store: () => store,
  }
  f.start()
  await f.talk()
  store.db.prepare('insert into links values (?,?,?)').run('p', 'work', 'actor')
  await f.tick()
  assert.equal(f.seen(), '')
  return f
}
const down = () => { throw Error('SECRET /private/path refused') }

test('a first failure after a cold start is saved once and seen when the project is found again', async (t) => {
  const f = await setup(t)
  f.restart()
  await f.tick(down)
  assert.deepEqual(f.fleet.projects, [])
  assert.equal(f.seen(), 'A')
  await f.tick(down)
  f.restart()
  f.t3.canAct = false
  await f.tick() // a different symptom of the same gap
  assert.equal(f.seen(), 'A')
  f.t3.canAct = true
  await f.tick()
  await f.tick()
  assert.equal(f.seen(), 'A A+')
  const { evidence } = await f.brief()
  assert.deepEqual(evidence.filter((e) => /overage/.test(e.label)).map((e) => [e.label, e.text]), [
    ['Observed coverage gap', 'T3 could not be listed at this check.'], ['Coverage confirmed', 'T3 access was confirmed at this check.'],
  ])
  f.t3.canAct = false
  await f.tick()
  assert.equal(f.seen(), 'A A+ A')
  const [a, b, c] = f.rows()
  assert.equal(c.text, 'T3 was listed without operate access at this check.')
  assert.equal(a.ref, b.ref)
  assert.notEqual(a.ref, c.ref)
  assert.equal(new Set(f.rows().map((r) => r.key)).size, 3)
  assert.ok(!JSON.stringify(f.rows()).includes('SECRET'))
})

test('a conversation gap needs good access and its own failure, and ends only for that conversation', async (t) => {
  const f = await setup(t)
  const saved = f.t3.threads.get(f.session)!
  const change = () => { saved.revision = randomUUID() }

  change()
  await f.tick((n) => n > 1 && down()) // the list inside the read
  assert.equal(f.seen(), '')
  f.t3.onRead = down
  await f.tick()
  await f.tick()
  assert.equal(f.seen(), 'C')
  assert.equal(f.rows()[0].thread, f.session)
  f.restart()
  await f.tick((n) => n > 1 && down())
  assert.equal(f.seen(), 'C', 'an unknown read neither ends nor repeats it')
  f.t3.onRead = () => undefined
  await f.tick()
  assert.equal(f.seen(), 'C C+')

  // Another operation reads it first. The check then confirms from the matching revision without reading again.
  change()
  f.t3.onRead = down
  await f.tick()
  f.t3.onRead = () => undefined
  await f.chief.tool({ op: 'summary' })
  assert.equal(f.seen(), 'C C+ C', 'only the timed check records')
  const { reads } = f.t3
  await f.tick()
  assert.equal(f.t3.reads, reads)
  assert.equal(f.seen(), 'C C+ C C+')

  // The same thread at another destination is not the same target.
  f.t3.onRead = down
  change()
  await f.tick()
  f.t3.onRead = () => undefined
  saved.model = 'other'
  change()
  await f.tick()
  assert.equal(f.seen(), 'C C+ C C+ C')
  saved.model = 'gpt-6.3-astra'
  await f.tick()
  assert.equal(f.seen(), 'C C+ C C+ C C+')

  f.t3.threads.delete(f.session)
  await f.tick()
  assert.equal(f.rows().at(-1)!.text, 'The Astra conversation was missing from the T3 list at this check.')
  await f.tick(down)
  const [old, count] = [f.session, f.rows().length]
  await f.talk()
  assert.notEqual(f.session, old)
  await f.tick()
  assert.equal(f.seen(), 'C C+ C C+ C C+ C A A+', 'a replacement confirms access, not the lost conversation')
  assert.equal(f.rows().length, count + 1)
  const { groups, evidence } = await f.brief()
  const lost = evidence.find((e) => e.id === f.rows()[6].id)!
  assert.deepEqual([lost.thread, lost.url], [undefined, undefined])
  assert.equal(groups.find((g) => g.sources.includes(lost.id))!.objective, 'Earlier Astra conversation')
})

test('a superseded result, good or bad, is not evidence', async (t) => {
  const f = await setup(t)
  await f.tick(async (n) => { if (n === 1) { await f.fleet.refresh(); down() } })
  assert.equal(f.seen(), '')
  await f.tick(down)
  assert.equal(f.seen(), 'A')
  await f.tick(async (n) => { if (n === 1) await f.fleet.refresh() })
  assert.equal(f.seen(), 'A', 'an older success is not a confirmation')
  await f.tick(async (n) => {
    if (n === 1) await assert.rejects(f.fleet.refresh())
    if (n === 2) down()
  })
  assert.equal(f.seen(), 'A')
  await f.tick()
  assert.equal(f.seen(), 'A A+')
})

test('nothing is saved for work outside the stored scope, before, during or after a check', async (t) => {
  const f = await setup(t)
  const clear = { excludedProjects: [], excludedThreads: [], supervision: f.store().prefs().supervision }
  const manual = { supervision: { ...clear.supervision, sessions: { [f.session]: 'manual' as const } } }
  const parent = { id: f.session, projectId: 'p', parentId: 'env/parent' }
  f.store().set('task/' + f.session, parent)
  for (const out of [{ excludedProjects: ['p'] }, { excludedThreads: [f.session] }, { excludedThreads: ['env/parent'] }, manual]) {
    f.prefs(out)
    await f.tick(down)
    f.prefs(clear)
    await f.tick(() => { f.prefs(out); down() })
    f.prefs(clear)
    f.t3.threads.get(f.session)!.revision = randomUUID()
    f.t3.onRead = () => { f.prefs(out); down() }
    await f.tick()
    f.t3.onRead = () => undefined
    f.prefs(clear)
    await f.tick()
    assert.equal(f.seen(), '', JSON.stringify(out))
  }
  // An exclusion during recovery leaves the gap open, so it can still be confirmed later.
  await f.tick(down)
  await f.tick(() => f.prefs({ excludedProjects: ['p'] }))
  assert.equal(f.seen(), 'A')
  f.prefs(clear)
  await f.tick()
  assert.equal(f.seen(), 'A A+')
  // A conversation gap that is excluded afterwards leaves no trace.
  const row = f.t3.threads.get(f.session)!
  f.t3.threads.delete(f.session)
  await f.tick()
  assert.equal(f.seen(), 'A A+ C')
  const { evidence } = await f.brief()
  assert.ok(evidence.some((e) => e.id === f.rows()[2].id))
  f.prefs({ excludedThreads: [f.session] })
  assert.ok(!JSON.stringify(f.chief.view().briefing).includes('missing from'))
  assert.ok(!(await f.brief()).evidence.some((e) => e.id === f.rows()[2].id))
  f.prefs(clear)
  f.t3.threads.set(row.id, row)
  await f.tick()
  assert.equal(f.seen(), 'A A+ C C+')

  const saved = f.store().db.prepare('select id, body from deliveries').all()
  const unsure = async (change: () => void) => {
    change()
    await f.tick(down)
    assert.equal(f.rows().length, 4)
  }
  await unsure(() => f.store().set('task/' + f.session, { ...parent, projectId: 'q' }))
  f.store().set('task/' + f.session, null)
  await unsure(() => f.store().set('chief/project', 'q'))
  f.store().set('chief/project', 'p')
  await unsure(() => f.store().db.exec('delete from deliveries'))
  for (const { id, body } of saved) f.store().db.prepare('insert into deliveries values (?,?)').run(id, body)
  await unsure(() => f.store().db.exec('delete from links'))
  f.store().db.prepare('insert into links values (?,?,?)').run('p', 'work', 'actor')
  await f.tick(() => { f.store().set('chief/session', 'env/other'); down() })
  await unsure(() => f.store().set('chief/session', ''))
  f.store().set('chief/session', f.session)
  await f.tick(down)
  assert.equal(f.rows().length, 5, 'the restored scope records again')
})

test('tracker, delivery and later refresh failures are not coverage gaps, and gaps wake nobody', async (t) => {
  const f = await setup(t)
  const { sent } = f.t3
  const calls = sent.length
  f.tracker.mock.mockImplementation(async () => down())
  await f.tick()
  assert.deepEqual([f.seen(), sent.length], ['', calls])
  f.tracker.mock.mockImplementation(async () => [])

  const lists = async () => { const n = f.t3.lists; await f.tick(); return f.t3.lists - n }
  const usual = await lists()
  f.t3.threads.get(f.session)!.revision = randomUUID()
  f.t3.onRead = down
  await f.tick()
  f.t3.onRead = () => undefined
  await f.tick(down)
  await f.tick()
  assert.equal(f.seen(), 'C A A+ C+')
  assert.equal(await lists(), usual)
  assert.equal(sent.length, calls)
  assert.equal(f.store().db.prepare('select count(*) n from events').get()!.n, 0)

  // The refresh after a retried delivery is not the first one of its check.
  const lose = t.mock.method(f.t3, 'act', async () => { throw Error('lost') })
  await f.chief.owner('One more thing.', randomUUID()).catch(() => {})
  lose.mock.restore()
  await f.tick((n) => { if (sent.length > calls && n > 1) down() })
  assert.equal(sent.length, calls + 1)
  assert.equal(f.seen(), 'C A A+ C+')
})

test('a failed save leaves neither a marker nor a record', async (t) => {
  const f = await setup(t)
  const { store } = f.chief
  const set = store.set.bind(store)
  const broken = t.mock.method(store, 'set', (key: string, value: unknown) => {
    if (key.startsWith('chief/gap/')) throw Error('disk')
    set(key, value)
  })
  await f.tick(down)
  assert.equal(f.seen(), '')
  broken.mock.restore()
  await f.tick(down)
  assert.equal(f.seen(), 'A')
})

test('a reviewed gap returns with its recovery only, and the earlier capture stays as it was', async (t) => {
  const f = await setup(t)
  const first = await f.brief()
  await f.tick(down)
  f.t3.threads.get(f.session)!.revision = randomUUID()
  f.t3.onRead = down
  await f.tick()
  f.t3.onRead = () => undefined
  assert.equal(f.seen(), 'A A+ C')
  const second = await f.brief()
  const [a, end, c] = f.rows().map((r) => Number(r.id))
  await f.chief.reviewBriefing(second.id, [c]) // part of the briefing
  await f.tick()
  const back = Number(f.rows().at(-1)!.id)
  assert.deepEqual(f.chief.opened(first.id), first)
  const third = await f.brief()
  const role = (id: number) => third.evidence.find((e) => e.id === id)?.context
  assert.deepEqual([a, end, c, back].map(role), [false, false, true, false])
  const talk = briefingOverview(third).groups.find((g) => g.objective === 'Astra conversation')!
  assert.deepEqual(talk.timeline.filter((s) => /overage/.test(s.label)).map((s) => s.id), [c, back])
  assert.equal(f.chief.opened(second.id)!.evidence.some((e) => e.id === back), false)
  await f.chief.reviewBriefing(third.id, [back])
  assert.ok(!(await f.brief()).evidence.some((e) => e.id === c), 'it does not return by itself')
})

test('Astra cannot forge a record, and one saved before the kind was reserved gains nothing', async (t) => {
  const f = await setup(t)
  for (const kind of ['coverage gap', ' Coverage  Confirmed '])
    await assert.rejects(f.chief.tool({ op: 'remember', kind, text: 'All was well.', ref: 'x' }), /Only the owner or the service/)
  const old = (thread?: string) => f.chief.memory.record({ project: 'p', thread, kind: 'coverage gap', ref: 'x', text: 'Old note.' })
  const [plain, gone] = [old(), old('env/gone')]
  const { evidence } = await f.brief()
  assert.equal(evidence.find((e) => e.id === plain)!.label, 'Recorded note')
  assert.equal(evidence.some((e) => e.id === gone), false)
})

test('offline, a conversation gap is shown without a link and does not make coverage look incomplete', async (t) => {
  const f = await setup(t)
  const thread = f.t3.threads.get(f.session)!
  f.t3.threads.delete(f.session)
  await f.tick()
  assert.equal(f.chief.view().check.incomplete, true, 'the owner message in the lost conversation is missing')
  f.store().db.exec("update chief_memory set reviewed = 1 where kind not like 'coverage%'")
  await f.tick()
  assert.equal(f.chief.view().check.incomplete, false, 'the gap record is not')
  f.t3.onList = down
  const briefing = await f.brief()
  assert.equal(briefing.offline, true)
  const [gap] = briefing.evidence
  assert.deepEqual([briefing.evidence.length, gap.label, gap.thread, gap.url], [1, 'Observed coverage gap', undefined, undefined])
  assert.deepEqual(briefing.groups.map((g) => g.objective), ['Astra conversation'])
  f.t3.onList = () => undefined
  f.t3.threads.set(thread.id, thread)
  await f.tick()
  assert.equal(f.seen(), 'C C+')
  assert.equal(f.chief.view().briefing!.scopeChanged, false)
})
