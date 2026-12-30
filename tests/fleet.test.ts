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
  const t3 = {
    calls: [] as any[],
    scopes: ['orchestration:operate'],
    threads: [
      row('a', 'p', { worktreePath: tree }),
      row('b', 'q'),
    ],
  }
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const { pathname } = new URL(url)
    return Response.json({
      '/.well-known/t3/environment': { orchestrationProtocolVersion: 2, environmentId: 'env' },
      '/api/auth/session': { scopes: t3.scopes },
      '/api/auth/websocket-ticket': { ticket: 'fixture' },
      '/api/orchestration/shell': {
        snapshotSequence: 1,
        projects: [{ id: 'p', title: 'App', workspaceRoot: repo }, { id: 'q', title: 'Other', workspaceRoot: other }],
        threads: t3.threads,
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
      this.onmessage({ data: JSON.stringify({ _tag: 'Exit', exit: { _tag: 'Success', value: {} } }) })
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
  return { t3, store, repo, tree, fleet: new Fleet(new T3(home), store, [tree]) }
}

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
