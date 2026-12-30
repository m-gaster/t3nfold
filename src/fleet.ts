import type { MemoryHit } from './memory-types.js'
import { observes, type Store } from './store.js'
import { canonical, redact, worktrees, type T3 } from './t3.js'
import type { Action, Preferences, Project, Target, Task, Thread } from './types.js'

type Selection = { instanceId: string; model: string }
const models = new Map<string, Selection>([
  ['astra', { instanceId: 'codex', model: 'gpt-6.3-astra' }],
  ['sol', { instanceId: 'codex', model: 'gpt-6.2-sol' }],
  ['opus', { instanceId: 'claudeAgent', model: 'claude-opus-5-6' }],
  ['fable', { instanceId: 'claudeAgent', model: 'claude-fable-5-2' }],
])

// Excluding a thread also hides the subagents it started.
const visible = (p: Preferences, t: Thread) =>
  observes(p, t) && ![t.parentId, t.rootId].some((id) => id && p.excludedThreads.includes(id))

function checkout(repo: string, cwd: string) {
  const path = canonical(cwd)
  let trees: ReturnType<typeof worktrees> = []
  try {
    // Ask from inside the folder, so one that was removed or replaced does not pass.
    trees = worktrees(path)
  } catch {
    // Not a checkout. Rejected below.
  }
  const tree = trees.find((t) => t.path === path)
  if (!tree || trees[0].path !== canonical(repo)) throw Error('Choose a registered worktree of this project.')
  // T3 recognizes the project root by its exact path.
  return { cwd: tree === trees[0] ? repo : path, branch: tree.branch }
}

/** T3 threads and projects the supervisor may see and direct. */
export class Fleet {
  projects: Project[] = []
  threads: Thread[] = []
  canAct = false
  private roots: string[]
  private started = 0
  private applied = 0
  private finished = 0
  constructor(private source: T3, private store: Store, roots: string[]) {
    this.roots = roots.map((root) => worktrees(root)[0].path)
  }
  private async list() {
    const { projects, threads, canAct } = await this.source.list()
    const prefs = this.store.prefs()
    const allowed = projects.filter(
      (p) => p.start && this.roots.includes(canonical(p.start.repo)) && !prefs.excludedProjects.includes(p.id),
    )
    const ids = new Set(allowed.map((p) => p.id))
    return { projects: allowed, threads: threads.filter((t) => ids.has(t.projectId) && visible(prefs, t)), canAct }
  }
  /** `observe` learns whether T3 was listed, unless a later refresh already finished either way. */
  async refresh(observe?: (listed: boolean) => void) {
    const order = ++this.started
    const report = (listed: boolean) => {
      if (order < this.finished) return
      this.finished = order
      observe?.(listed)
    }
    let latest
    try {
      latest = await this.list()
    } catch (e) {
      report(false)
      throw e
    }
    if (order < this.applied) return // A later refresh already finished.
    this.applied = order
    Object.assign(this, latest)
    report(true)
  }
  /** `unreadable` runs only when this thread's own detail or history fails, not when T3 cannot be listed. */
  async read(id: string, unreadable?: () => void): Promise<Thread> {
    const thread = (await this.list()).threads.find((t) => t.id === id)
    if (!thread) throw Error('This thread is outside the allowed scope.')
    // The list only says that a request exists. The detail holds what it asks.
    let pending, messages
    try {
      ;({ pending } = thread.pending.length ? await this.source.detail(thread) : thread)
      // T3 history needs only the thread's identity, not the analysis a Task adds.
      ;({ messages } = await this.source.history(thread as Thread & Task))
    } catch (e) {
      unreadable?.()
      throw e
    }
    if (!visible(this.store.prefs(), thread)) throw Error('This thread is outside the allowed scope.')
    return { ...thread, pending, messages }
  }
  async search(query: string): Promise<MemoryHit[]> {
    const { projects, threads } = await this.list()
    if (!projects.length) return []
    const hits = await this.source.search(query.trim(), projects.map((p) => p.id))
    const prefs = this.store.prefs() // Exclusions can change while T3 searches.
    return hits.flatMap((hit) => {
      const t = threads.find((t) => t.id === hit.thread)
      if (!t || !visible(prefs, t)) return []
      const kind = (hit.ref && this.store.sender(hit.ref)) || hit.kind
      return [{ ...hit, kind, title: redact(t.title), url: t.url, project: t.project }]
    })
  }
  /** Where to start a worker, from the last refresh. */
  target(projectId: string, cwd: string, model: string): Target {
    const start = this.projects.find((p) => p.id === projectId)?.start
    if (!start || this.store.prefs().excludedProjects.includes(projectId))
      throw Error('This project is outside the allowed scope.')
    const modelSelection = models.get(model)
    if (!modelSelection) throw Error('Choose one of these models: ' + [...models.keys()].join(', '))
    return { ...start, ...checkout(start.repo, cwd), launch: { modelSelection, runtimeMode: 'auto' } }
  }
  /** Checks that T3 ran the thread where, and with what, it was asked to. */
  assertTarget(t: Thread, target: Target) {
    const selection = target.launch?.modelSelection as Selection | undefined
    const observed = [t.environmentId, t.projectId, canonical(t.cwd), t.agent, t.model].join(' · ')
    const expected = [
      target.environmentId, target.projectId, canonical(target.cwd), selection?.instanceId, selection?.model,
    ].join(' · ')
    if (observed !== expected) throw Error(`T3 used ${observed}. Expected ${expected}.`)
  }
  async send(target: Target, action: Action, id: string) {
    const { projects, threads, canAct } = await this.list()
    if (!canAct) throw Error('T3 does not allow actions right now.')
    const current = action.type === 'delegate'
      ? projects.find((p) => p.id === target.projectId)?.start
      : threads.find((t) => t.id === target.id)
    if (!current || current.environmentId !== target.environmentId || current.repo !== target.repo)
      throw Error('This destination is outside the allowed scope.')
    if (action.type === 'stop' && target.runId && current.runId !== target.runId)
      throw Error('The worker run changed before stop.')
    if (action.type === 'delegate') {
      if (!target.launch) throw Error('Choose a model for this work.')
      checkout(target.repo, target.cwd)
    }
    // Send the caller's target, so T3 can refuse to settle a run the caller has not seen.
    await this.source.act(target, action, id)
  }
}
