import { randomUUID } from 'node:crypto'
import { analyze, enrich, modelName } from './intelligence.js'
import { Store, observes, preferences, rank, type Index } from './store.js'
import type { Action, Preferences, Thread, Task, Snapshot } from './types.js'

export interface Source {
  list(): Promise<{ projects: Index['projects']; threads: Thread[]; canAct?: boolean }>
  detail(thread: Thread): Promise<Thread>
  act?(thread: Thread, action: Action, id: string): Promise<void>
}
/** Checks a browser request against what T3 currently shows, so a stale screen cannot answer a newer request. */
export function check(task: Task, a: any): Action {
  const text = typeof a?.text === 'string' && a.text.trim()
  if (a?.type === 'reply' && text && ['now', 'next'].includes(a.when)) return { type: 'reply', text, when: a.when }
  if (a?.type === 'delegate' && text && task.launch) return { type: 'delegate', text }
  if (a?.type === 'stop') return { type: 'stop' }
  const asked = task.pending.filter((p) => p.request && p.request === a?.request)
  if ((a?.type === 'decide' || a?.type === 'answer') && !asked.length)
    throw Error('This request was already answered or has changed.')
  if (a?.type === 'decide' && typeof a.approve === 'boolean' && asked[0].kind === 'approval')
    return { type: 'decide', request: a.request, approve: a.approve }
  if (a?.type === 'answer' && asked[0].kind === 'question') {
    const answers: Record<string, string | string[]> = {}
    for (const { question } of asked) {
      const given = a.answers?.[question!.id]
      const list = [given].flat().filter((x) => typeof x === 'string' && x.trim())
      if (list.length) answers[question!.id] = question!.multiSelect ? list : list[0]
      else if (question!.required !== false) throw Error('Answer each question before sending.')
    }
    return { type: 'answer', request: a.request, answers }
  }
  throw Error('Relay did not understand that action.')
}
export class Observer {
  version = randomUUID()
  online = false
  index: Index
  tasks = new Map<string, Task>()
  busy = false
  private again = false
  private queue = new Set<string>()
  private inferring = false
  constructor(
    public store: Store,
    public source: Source,
  ) {
    this.index = store.get('index', { projects: [], threads: [], lastSync: '' })
    for (const task of store.tasks()) if (observes(store.prefs(), task)) this.tasks.set(task.id, task)
  }
  snapshot(): Snapshot {
    const prefs = this.store.prefs()
    const tasks = [...this.tasks.values()].sort(
      (a, b) =>
        rank(prefs, a) - rank(prefs, b) ||
        (a.state === 'completed' || a.state === 'update'
          ? b.updated.localeCompare(a.updated)
          : a.since.localeCompare(b.since)),
    )
    return { ...this.index, prefs, online: this.online, tasks, model: modelName }
  }
  configure(change: Partial<Preferences>) {
    const p = preferences(this.store.prefs(), change)
    this.version = randomUUID()
    this.store.set('prefs', p)
    for (const t of this.tasks.values()) {
      if (!observes(p, t)) {
        this.tasks.delete(t.id)
        this.store.forget(t.id)
      } else if (change.rules) {
        const source = this.store.get<Thread>('source/' + t.id, null!)
        const { route, reason } = analyze(source, p.rules, t.memory)
        const task = { ...t, route, reason }
        this.store.save(task, source)
        this.tasks.set(t.id, task)
      }
    }
  }
  async expand(id: string) {
    const t = this.tasks.get(id)
    if (!t || !t.settled || t.memory.evidence.length) return
    const source = this.store.get<Thread>('source/' + id, null!)
    const full = await this.source.detail(source)
    if (this.tasks.get(id) === t) this.apply(full)
  }
  /** Sends one explicit user action. Nothing in Relay calls this on its own. */
  async act(task: Task, action: Action, id: string) {
    if (!this.source.act || !this.online || !this.index.canAct) throw Error('Relay cannot act in T3 right now.')
    await this.source.act(this.store.get<Thread>('source/' + task.id, null!), action, id)
    await this.sync()
  }
  private async infer() {
    if (this.inferring || !modelName) return
    this.inferring = true
    try {
      for (const id of this.queue) {
        this.queue.delete(id)
        const before = this.tasks.get(id)
        if (!before) continue
        const result = await enrich(before)
        if (this.tasks.get(id) === before) {
          this.store.save(result, this.store.get<Thread>('source/' + id, null!))
          this.version = randomUUID()
          this.tasks.set(id, result)
        }
      }
    } catch {
      /* Keep the grounded local summary when a model is unavailable. */
    } finally {
      this.inferring = false
    }
  }
  private apply(thread: Thread) {
    const prefs = this.store.prefs()
    if (!observes(prefs, thread)) return
    const previous = this.tasks.get(thread.id)
    const insight = analyze(thread, prefs.rules, previous?.memory)
    const { messages, ...metadata } = thread
    const same =
      previous?.state === insight.state &&
      previous.pending[0]?.id === thread.pending[0]?.id &&
      (insight.state !== 'decision' || previous.headline === insight.headline)
    const task = { ...metadata, ...insight, since: same ? previous.since : thread.updated }
    if (previous && !same && prefs.later[thread.id]) {
      delete prefs.later[thread.id]
      this.store.set('prefs', prefs)
    }
    this.version = randomUUID()
    this.store.save(task, thread)
    this.tasks.set(thread.id, task)
    if (
      modelName &&
      !thread.settled &&
      !['working', 'completed', 'update'].includes(task.state) &&
      messages.length
    )
      this.queue.add(thread.id)
  }
  async sync() {
    if (this.busy) {
      this.again = true
      return
    }
    this.busy = true
    try {
      const { projects, threads, canAct } = await this.source.list()
      const current = new Set(threads.map((t) => t.id))
      for (const id of this.tasks.keys())
        if (!current.has(id)) {
          this.version = randomUUID()
          this.tasks.delete(id)
          this.store.forget(id)
        }
      const before = this.index
      this.index = {
        projects,
        threads: threads.map(({ id, title, projectId }) => ({ id, title, projectId })),
        lastSync: this.index.lastSync,
        canAct,
      }
      let failed = false
      const prefs = this.store.prefs()
      for (const t of threads) {
        if (!observes(prefs, t) || this.tasks.get(t.id)?.revision === t.revision) continue
        if (t.settled && !t.pending.length) {
          this.apply(t)
          continue
        }
        try {
          this.apply(await this.source.detail(t))
        } catch {
          failed = true
          this.apply({ ...t, revision: 'retry' })
        }
      }
      if (this.online === failed || JSON.stringify(before) !== JSON.stringify(this.index))
        this.version = randomUUID()
      this.online = !failed
      if (!failed) this.index.lastSync = new Date().toISOString()
      this.store.set('index', this.index)
      void this.infer()
    } catch {
      if (this.online) this.version = randomUUID()
      this.online = false
    } finally {
      this.busy = false
      if (this.again) {
        this.again = false
        void this.sync()
      }
    }
  }
}
