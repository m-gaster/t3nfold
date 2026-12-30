import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Fleet } from '../src/fleet.js'
import { Store } from '../src/store.js'
import { T3 } from '../src/t3.js'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'pipe' })

/** The real T3 client with its network replaced, so nothing reaches a running T3. */
function setup(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'fleet-')))
  const [repo, tree, other] = ['repo', 'tree', 'other'].map((name) => join(home, name))
  for (const path of [repo, other]) {
    mkdirSync(path)
    git(path, 'init', '-b', 'main')
    git(path, 'commit', '--allow-empty', '-m', 'start')
  }
  git(repo, 'worktree', 'add', '-b', 'feature/work', tree)
  mkdirSync(join(home, '.t3/userdata'), { recursive: true })
  writeFileSync(join(home, '.t3/userdata/server-runtime.json'), '{"origin":"http://127.0.0.1:1"}')
  writeFileSync(join(home, 'session'), 'fixture')

  const row = (id: string, projectId: string, extra = {}) => ({
    id, projectId, title: 'Thread ' + id, updatedAt: '2026-01-01', status: 'idle', runtimeMode: 'full-access',
    modelSelection: { instanceId: 'codex', model: 'gpt-6.3-astra' }, providerInstanceId: 'codex',
    latestRunId: 'run-' + id, itemCount: 1, ...extra,
  })
  const request = { id: 'r', kind: 'command' }
  const t3 = {
    calls: [] as any[],
    scopes: ['orchestration:operate'],
    during: (_path: string): unknown => undefined,
    threads: [
      row('a', 'p', { worktreePath: tree, pendingRuntimeRequest: request }),
      row('child', 'p', {
        status: 'running', lineage: { relationshipToParent: 'subagent', parentThreadId: 'a', rootThreadId: 'a' },
      }),
      row('b', 'q'),
    ],
  }
  const message = (id: string, text: string) =>
    ({ id, role: 'user', createdBy: 'user', text, createdAt: '2026-01-0' + id })
  const recent = {
    messages: [message('2', 'Latest')],
    runtimeRequests: [{ ...request, status: 'pending', responseCapability: { type: 'live' } }],
    turnItems: [{ requestId: 'r', prompt: 'npm test' }],
  }
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const { pathname } = new URL(url)
    await t3.during(pathname)
    return Response.json({
      '/.well-known/t3/environment': { orchestrationProtocolVersion: 2, environmentId: 'env' },
      '/api/auth/session': { scopes: t3.scopes },
      '/api/auth/websocket-ticket': { ticket: 'fixture' },
      '/api/orchestration/shell': {
        snapshotSequence: 1,
        projects: [{ id: 'p', title: 'App', workspaceRoot: repo }, { id: 'q', title: 'Other', workspaceRoot: other }],
        threads: t3.threads,
      },
      '/api/orchestration/threads/a/bounded': { projection: recent },
      '/api/orchestration/threads/a': {
        projection: { ...recent, messages: [message('1', 'First'), ...recent.messages] },
      },
    }[pathname])
  })
  const Socket = globalThis.WebSocket
  globalThis.WebSocket = class {
    onopen = () => {}
    onclose = () => {}
    onmessage = (_: { data: string }) => {}
    constructor() {
      setTimeout(() => this.onopen())
    }
    send(data: string) {
      const { tag, payload } = JSON.parse(data)
      if (tag === 'orchestration.subscribeShell') return
      t3.calls.push({ tag, ...payload })
      const matches = ['a', 'child', 'b'].map((threadId) => ({
        threadId, messageId: 'm-' + threadId, snippet: 'Match', source: 'user',
      }))
      this.onmessage({ data: JSON.stringify({ _tag: 'Exit', exit: { _tag: 'Success', value: { matches } } }) })
    }
    close() {}
  } as any
  const HOME = process.env.HOME
  process.env.HOME = home
  const store = new Store(':memory:')
  t.after(() => {
    process.env.HOME = HOME
    globalThis.WebSocket = Socket
    store.db.close()
    rmSync(home, { recursive: true, force: true })
  })
  return { t3, store, home, repo, tree, other, fleet: new Fleet(new T3(home), store, [tree]) }
}

test('T3 lists every project unless a checkout limits it', async (t) => {
  const { home, tree } = setup(t)
  const ids = async (roots?: string[]) => {
    const { projects, threads } = await new T3(home, roots).list()
    return [projects.map((p) => p.id).sort(), threads.map((t) => t.id).sort()]
  }
  assert.deepEqual(await ids(), [['p', 'q'], ['env/a', 'env/b', 'env/child']])
  assert.deepEqual(await ids([tree]), [['p'], ['env/a', 'env/child']])
  assert.deepEqual(await ids([]), [[], []])
  assert.throws(() => new T3(home, [home]), /not a git repository/)
})

test('lists, reads and searches only allowed threads', async (t) => {
  const { t3, store, fleet } = setup(t)
  await fleet.refresh()
  assert.equal(fleet.canAct, true)
  assert.deepEqual(fleet.projects.map((p) => p.id), ['p'])
  assert.deepEqual(fleet.threads.map((t) => t.id).sort(), ['env/a', 'env/child'])

  const thread = await fleet.read('env/a')
  assert.deepEqual(thread.messages.map((m) => m.text), ['First', 'Latest'])
  assert.deepEqual([thread.pending[0].detail, thread.pending[0].request], ['npm test', 'r'])
  await assert.rejects(fleet.read('env/b'), /outside/)

  store.set('automatic/m-child', true)
  const hits = await fleet.search(' match ')
  assert.deepEqual([t3.calls[0].query, t3.calls[0].projectIds], ['match', ['p']])
  assert.deepEqual(hits.map((h) => [h.thread, h.kind, h.title]), [
    ['env/a', 'T3 message', 'Thread a'], ['env/child', 'Supervisor instruction', 'Thread child'],
  ])

  // The owner excludes the thread while its history loads.
  const exclude = () => store.set('prefs', { excludedThreads: ['env/a'] })
  t3.during = (path) => path.endsWith('/threads/a') && exclude()
  await assert.rejects(fleet.read('env/a'), /outside/)
  await fleet.refresh()
  assert.deepEqual(fleet.threads, [])

  store.set('prefs', { excludedProjects: ['p'] })
  await fleet.refresh()
  assert.deepEqual(fleet.projects, [])
  assert.deepEqual(await fleet.search('match'), [])
  assert.equal(t3.calls.length, 1)
})

test('keeps the newest list when refreshes finish out of order', async (t) => {
  const { t3, fleet } = setup(t)
  const [old, latest] = [[t3.threads[0]], t3.threads]
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  const list = T3.prototype.list
  let calls = 0
  t.mock.method(T3.prototype, 'list', async function (this: T3) {
    if (calls++) return list.call(this)
    t3.threads = old
    const result = await list.call(this)
    t3.threads = latest
    await held
    return result
  })
  const first = fleet.refresh()
  while (t3.threads === old || !calls) await new Promise((done) => setTimeout(done))
  await fleet.refresh()
  release()
  await first
  assert.equal(fleet.threads.length, 2)
})

test('resolves a model and a registered checkout', async (t) => {
  const { store, home, repo, tree, other, fleet } = setup(t)
  assert.throws(() => fleet.target('p', repo, 'opus'), /outside/)
  await fleet.refresh()
  const target = fleet.target('p', tree, 'opus')
  assert.deepEqual(target, {
    id: '', environmentId: 'env', projectId: 'p', repo, cwd: tree, branch: 'feature/work',
    launch: { modelSelection: { instanceId: 'claudeAgent', model: 'claude-opus-5-6' }, runtimeMode: 'auto' },
  })
  assert.equal(fleet.target('p', repo + '/', 'sol').cwd, repo)
  assert.deepEqual(['astra', 'sol', 'fable'].map((m) => fleet.target('p', repo, m).launch?.modelSelection), [
    { instanceId: 'codex', model: 'gpt-6.3-astra' },
    { instanceId: 'codex', model: 'gpt-6.2-sol' },
    { instanceId: 'claudeAgent', model: 'claude-fable-5-2' },
  ])
  assert.throws(() => fleet.target('p', repo, 'constructor'), /models/)
  assert.throws(() => fleet.target('q', other, 'opus'), /outside/)
  mkdirSync(join(tree, 'src'))
  for (const path of [other, home, join(tree, 'src'), join(home, 'missing')])
    assert.throws(() => fleet.target('p', path, 'opus'), /registered worktree/)

  const worker = { ...fleet.threads[0], cwd: tree, agent: 'claudeAgent', model: 'claude-opus-5-6' }
  fleet.assertTarget(worker, target)
  for (const change of [{ environmentId: 'x' }, { projectId: 'q' }, { cwd: repo }, { agent: 'codex' }, { model: 'x' }])
    assert.throws(() => fleet.assertTarget({ ...worker, ...change }, target), /Expected env/)

  store.set('prefs', { excludedProjects: ['p'] })
  assert.throws(() => fleet.target('p', tree, 'opus'), /outside/)
})

test('sends only to destinations T3 still lists in scope', async (t) => {
  const { t3, store, tree, repo, fleet } = setup(t)
  await fleet.refresh()
  const target = fleet.target('p', tree, 'fable')
  const work = { type: 'delegate', text: 'Investigate' } as const
  await fleet.send(target, work, 'new')
  const { tag, threadId, modelSelection, runtimeMode, workspaceStrategy } = t3.calls[0]
  assert.deepEqual({ tag, threadId, modelSelection, runtimeMode, workspaceStrategy }, {
    tag: 'orchestration.launchThread', threadId: 'new', runtimeMode: 'auto',
    modelSelection: { instanceId: 'claudeAgent', model: 'claude-fable-5-2' },
    workspaceStrategy: { type: 'existing_worktree', worktreePath: tree, branch: 'feature/work' },
  })
  const thread = fleet.threads.find((t) => t.id === 'env/a')!
  await fleet.send(thread, { type: 'reply', text: 'Check the test', when: 'now' }, 'reply')
  assert.deepEqual([t3.calls[1].threadId, t3.calls[1].messageId], ['a', 'reply'])
  // T3 must compare against the run the caller saw, even after a newer one starts.
  t3.threads[0] = { ...t3.threads[0], latestRunId: 'newer' }
  await fleet.send(thread, { type: 'settle' }, 'settle')
  assert.equal(t3.calls[2].expectedLatestRunId, 'run-a')

  const stop = { type: 'stop' } as const
  await assert.rejects(fleet.send({ ...thread, id: 'env/b' }, stop, 'x'), /outside/)
  await assert.rejects(fleet.send({ ...thread, environmentId: 'e' }, stop, 'x'), /outside/)
  await assert.rejects(fleet.send({ ...target, projectId: 'q' }, work, 'x'), /outside/)
  await assert.rejects(fleet.send({ ...target, launch: undefined }, work, 'x'), /model/)
  t3.scopes = []
  await assert.rejects(fleet.send(thread, stop, 'x'), /not allow/)
  t3.scopes = ['orchestration:operate']
  git(repo, 'worktree', 'remove', '--force', tree)
  await assert.rejects(fleet.send(target, work, 'x'), /registered worktree/)
  store.set('prefs', { excludedThreads: ['env/a'] })
  await assert.rejects(fleet.send(thread, stop, 'x'), /outside/)
  assert.equal(t3.calls.length, 3)
})
