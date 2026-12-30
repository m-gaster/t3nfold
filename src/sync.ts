import { MemorySearch } from './memory.js'
import type { HistorySearch } from './memory-types.js'
import { actionRecord } from './local-memory.js'
import { decide, modeFor, requestKey } from './supervisor.js'
import type { Provider } from './model.js'
import { randomUUID } from 'node:crypto'
import { analyze } from './intelligence.js'
import { metrics, provider } from './model.js'
import { brief, type Sorted } from './briefing.js'
import { createHash } from 'node:crypto'
import { Store, observes, preferences, rank, type Index } from './store.js'
import type { Action, Preferences, Target, Thread, Task, Snapshot } from './types.js'

export interface Source extends HistorySearch {
  list(): Promise<{ projects: Index['projects']; threads: Thread[]; canAct?: boolean }>
  detail(thread: Thread): Promise<Thread>
  act?(thread: Target, action: Action, id: string): Promise<void>
}
/** Checks a browser request against what T3 currently shows, so a stale screen cannot answer a newer request. */
export function check(task: Task, a: any): Action {
  const text = typeof a?.text === 'string' && a.text.trim()
  if (a?.type === 'reply' && text && ['now', 'next'].includes(a.when))
    return { type: 'reply', text, when: a.when }
  if (a?.type === 'delegate' && text && task.launch) {
    if (a.proposal !== undefined) {
      if (a.proposal !== task.revision) throw Error('This suggestion has changed.')
      return { type: 'delegate', text, proposal: a.proposal }
    }
    return { type: 'delegate', text }
  }
  if (a?.type === 'stop') return { type: 'stop' }
  if (a?.type === 'settle') return { type: 'settle' }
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
// A project's routine changes are sorted together after a quiet minute, or after five minutes if it stays busy.
const QUIET = 60_000, LONGEST = 300_000
const settledKey = (t: Task) => JSON.stringify(['settled', t.id, t.runId])
export class Observer {
  version = randomUUID()
  online = false
  index: Index
  tasks = new Map<string, Sorted>()
  busy = false
  private again = false
  private analysis?: Promise<void>
  private dirty = new Set<string>()
  constructor(
    public store: Store,
    public source: Source,
    private lead: Provider | undefined = undefined,
    private analyst: Provider | undefined = provider,
  ) {
    this.index = store.get('index', { projects: [], threads: [], lastSync: '' })
    for (const task of store.tasks() as Sorted[]) {
      if (!observes(store.prefs(), task)) continue
      // Replace saved model judgments and pending placeholders from older versions.
      if (this.managed(task.id) && (task.judgment || task.analysis || task.state === 'uncertain')) {
        const source = store.get<Thread | null>('source/' + task.id, null)
        if (source) {
          this.tasks.set(task.id, task)
          this.apply(source)
          continue
        }
      }
      // Reuse judgments saved before the sorter stored a separate summary.
      if (task.judgment && !task.summary) {
        task.summary = {
          objective: task.memory.current,
          state: task.judgment.agent ? 'agent' : task.state,
          headline: task.headline,
          brief: task.brief,
          next: task.action,
          why: task.reason,
        }
      }
      this.tasks.set(task.id, task)
    }
  }
  // Astra and its workers already have a coordinator. Keep local history and
  // request controls, but never send their activity to a second model.
  private managed(id: string) {
    return this.store.get('managed/' + id, false)
  }
  snapshot(cancelled?: ReadonlyMap<string, string>): Snapshot {
    const prefs = this.store.prefs()
    const tasks = [...this.tasks.values()].sort(
      (a, b) =>
        rank(prefs, a) - rank(prefs, b) ||
        (a.state === 'completed' || a.state === 'update'
          ? b.updated.localeCompare(a.updated)
          : a.since.localeCompare(b.since)),
    )
    const history = this.store.history()
    const visible = tasks.map((t) => {
      if (this.managed(t.id) && !t.pending.length) {
        const stopped = t.status === 'stopped' && t.runId && cancelled?.get(t.id) === t.runId
        if (t.status === 'idle' || stopped)
          return { ...t, state: 'update' as const, judgment: undefined, analysis: undefined,
            brief: stopped ? 'The cancelled run has stopped.' : t.brief }
      }
      if (
        this.analyst && !this.managed(t.id) &&
        (t.analysis || (!t.judgment && !t.settled && t.status !== 'running')) &&
        !t.pending.length
      )
        return {
          ...t,
          state: 'uncertain' as const,
          headline: t.title,
          brief:
            t.analysis === 'failed'
              ? 'Analysis unavailable. Relay will retry.'
              : 'Reading the project history…',
          action: '',
          judgment: undefined,
        }
      const entry = this.store.decision(requestKey(t))
      if (entry?.action === 'Reviewed') return { ...t, state: 'completed' as const, brief: entry.reason }
      if (entry?.suggestion && t.launch && !t.pending.length)
        return {
          ...t, state: 'decision' as const, suggestion: entry.suggestion, reason: entry.reason,
          action: entry.suggestion, judgment: t.judgment && { ...t.judgment, agent: false },
        }
      const last = history.find((d) => d.id === t.id && d.at >= t.updated)
      if (t.judgment?.agent && last && ['Needs you', 'Check T3'].includes(last.action))
        return { ...t, reason: last.reason, judgment: { ...t.judgment, agent: false } }
      return t
    })
    return {
      ...this.index,
      prefs,
      online: this.online,
      tasks: visible,
      model: this.analyst?.name ?? '',
      supervisor: this.lead?.name ?? (this.store.get('chief/session', '') ? 'Astra in T3' : ''),
      history,
    }
  }
  configure(change: Partial<Preferences>) {
    const p = preferences(this.store.prefs(), change)
    this.version = randomUUID()
    this.store.set('prefs', p)
    if (change.supervision || change.rules || change.later) this.generation++
    for (const t of this.tasks.values()) {
      if (!observes(p, t)) {
        this.tasks.delete(t.id)
        this.store.forget(t.id)
      } else if (change.rules && !this.analyst) {
        const source = this.store.get<Thread>('source/' + t.id, null!)
        const { route, reason } = analyze(source, p.rules, t.memory)
        const task = { ...t, route, reason }
        this.store.save(task, source)
        this.tasks.set(t.id, task)
      }
    }
    if (
      this.analyst &&
      (change.supervision || change.rules || change.excludedThreads || change.excludedProjects)
    )
      void this.infer()
    if (change.supervision || change.rules || change.later) void this.supervise()
  }
  private pending = new Set<string>()
  private active = new Set<string>()
  private worker?: Promise<void>
  private generation = 0

  supervise() {
    if (!this.lead || !this.online || !this.index.canAct || !this.source.act) return
    for (const id of this.tasks.keys()) this.pending.add(id)
    if (!this.worker)
      this.worker = this.drain(this.lead)
        .catch(() => {
          this.pending.clear()
          this.online = false
          this.version = randomUUID()
        })
        .finally(() => {
          this.worker = undefined
          if (this.pending.size) void this.supervise()
        })
    return this.worker
  }
  private async drain(lead: Provider) {
    for (const id of this.pending) {
      this.pending.delete(id)
      const task = this.tasks.get(id)
      if (
        !task || this.managed(id) ||
        (this.analyst &&
          (!task.judgment || task.analysis || this.unsorted(task.projectId) || (!task.judgment.agent && !task.pending.length))) ||
        task.settled ||
        task.status === 'stopped' ||
        (!task.pending.length && task.status === 'running') ||
        !['decision', 'approval', 'review', 'blocked', 'error'].includes(task.state) ||
        !this.online ||
        !this.index.canAct ||
        this.active.has(id)
      )
        continue
      const prefs = this.store.prefs()
      if (Date.parse(prefs.later[id]) > Date.now()) continue
      const mode = modeFor(prefs.supervision, task)
      if (mode === 'manual') continue
      const key = requestKey(task)
      const policy = JSON.stringify([
        3,
        key,
        mode,
        prefs.supervision.instructions,
        prefs.rules.always,
        lead.name,
        this.analyst ? this.key(task.projectId) : null,
      ])
      if (this.store.decision(key) || this.store.decision(policy)) continue
      const generation = this.generation
      const current = () =>
        this.online &&
        this.index.canAct &&
        this.generation === generation &&
        this.tasks.get(id) === task &&
        !this.active.has(id)
      const record = (action: string, reason: string, final = true, suggestion?: string) => {
        this.store.record(final ? key : policy, {
          id,
          title: task.title,
          ref: (task.pending.find((p) => p.kind === 'approval') ?? task.pending[0])?.request
            ?? task.memory.evidence.at(-1)?.id,
          at: new Date().toISOString(),
          mode,
          action,
          reason,
          suggestion,
        })
        this.version = randomUUID()
      }
      const thread = this.store.get<Thread>('source/' + id, null!)
      const automated = new Set(thread.messages
        .filter((m) => m.role === 'user' && this.store.get('automatic/' + m.id, false))
        .map((m) => m.id))
      const memory = new MemorySearch(this.store, this.source, this.tasks, task)
      const result = await decide(lead, prefs, task, thread, automated, memory)
      if (!current()) continue
      if (!result.action && !result.complete) {
        record('Needs you', result.reason, !!result.suggestion, result.suggestion)
        continue
      }
      // A person may have answered directly in T3 during inference.
      const fresh = await this.source.list()
      if (
        !current() ||
        !fresh.canAct ||
        !fresh.threads.some((t) => t.id === id && t.revision === task.revision) ||
        (this.analyst && this.key(task.projectId, fresh.threads) !== this.key(task.projectId))
      )
        continue
      if (result.complete) {
        record('Reviewed', result.reason)
        continue
      }
      const action = result.action!
      const label = {
        decide: 'Approved',
        answer: 'Answered',
        reply: 'Replied',
        delegate: 'Delegated',
        stop: 'Stopped',
      }[action.type]
      record('Sending', result.reason)
      try {
        await this.act(task, check(task, action), randomUUID(), true)
        record(label, result.reason)
      } catch {
        record('Check T3', 'Delivery was not confirmed. Check the original thread before retrying.')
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
  async act(task: Task, action: Action, id: string, automatic = false) {
    if (!this.source.act || !this.online || !this.index.canAct)
      throw Error('Relay cannot act in T3 right now.')
    if (this.active.has(task.id)) throw Error('A response is already being sent.')
    if (!automatic) this.generation++
    this.active.add(task.id)
    try {
      const proposal = action.type === 'delegate' && action.proposal !== undefined
        ? this.store.decision(requestKey(task)) : undefined
      if (action.type === 'delegate' && action.proposal !== undefined && !proposal?.suggestion)
        throw Error('This suggestion is no longer available.')
      // T3 represents instructions as user messages, including ones sent automatically.
      if (automatic && (action.type === 'reply' || action.type === 'delegate'))
        this.store.set('automatic/' + id, true)
      await this.source.act(this.store.get<Thread>('source/' + task.id, null!), action, id)
      if (observes(this.store.prefs(), task))
        this.store.rememberAction(id, actionRecord(task, action, id, automatic))
      if (proposal) {
        this.store.record(requestKey(task), {
          ...proposal, suggestion: undefined, action: 'Delegated', at: new Date().toISOString(),
          reason: 'You started the suggested work in a separate chat.',
        })
        this.version = randomUUID()
      }
      await this.sync()
    } finally {
      this.active.delete(task.id)
    }
  }
  /** Settles finished chats in T3, once per run, so one you reopen stays open. T3 refuses if there is a newer run. */
  private async tidy() {
    if (!this.index.canAct || !this.source.act) return
    const prefs = this.store.prefs()
    // Choose before sending: each settlement makes the project's analysis out of date.
    const finished = [...this.tasks.values()].filter(
      (t) =>
        !t.settled &&
        !t.keep &&
        t.status === 'idle' &&
        !t.pending.length &&
        !this.active.has(t.id) &&
        t.id !== this.store.get('chief/session', '') &&
        !this.managed(t.id) && // Astra settles its workers when it closes their issue.
        !(Date.parse(prefs.later[t.id]) > Date.now()) &&
        !this.store.decision(settledKey(t)) &&
        (prefs.reviewed?.[t.id] === t.revision ||
          (modeFor(prefs.supervision, t) !== 'manual' &&
            (this.store.decision(requestKey(t))?.action === 'Reviewed' ||
              (t.judgment &&
                !t.analysis &&
                ['completed', 'update'].includes(t.state) &&
                this.store.get('analysis/' + t.projectId, '') === this.key(t.projectId))))),
    )
    let settled = false
    for (const t of finished) {
      try {
        await this.source.act(t, { type: 'settle' }, randomUUID())
      } catch {
        continue // T3 refused or did not confirm. The next check decides again.
      }
      settled = true
      this.store.record(settledKey(t), {
        id: t.id,
        title: t.title,
        at: new Date().toISOString(),
        mode: modeFor(prefs.supervision, t),
        action: 'Settled',
        reason: prefs.reviewed?.[t.id] === t.revision ? 'You marked it reviewed.' : 'Finished, with nothing waiting for you.',
      })
    }
    return settled
  }
  /** Starts an independent thread. `id` becomes the thread's own id. */
  async launch(projectId: string, text: string, id: string, model?: { instanceId: string; model: string }) {
    const start = this.index.projects.find((p) => p.id === projectId)?.start
    if (!start || !this.source.act || !this.online || !this.index.canAct)
      throw Error('t3nfold cannot start a chat in this project right now.')
    if (model && ![model.instanceId, model.model].every((x) => typeof x === 'string' && x)) throw Error('Choose a model again.')
    const target = model
      ? { ...start, launch: { ...start.launch!, modelSelection: { instanceId: model.instanceId, model: model.model } } }
      : start
    await this.source.act(target, { type: 'delegate', text }, id)
    await this.sync()
  }
  private key(project: string, all: Omit<Thread, 'messages'>[] = [...this.tasks.values()]) {
    const prefs = this.store.prefs()
    const inputs = all
      .filter((t) => t.projectId === project && !this.managed(t.id) && observes(prefs, t))
      .map((t) => [t.id, modeFor(prefs.supervision, t), t.status === 'running' && !t.pending.length ? 'active/' + t.runId : t.revision])
      .sort()
    return createHash('sha256')
      .update(
        JSON.stringify([
          5, // Re-read cached judgments with source evidence for Inbox admission.
          !!this.index.canAct,
          this.lead?.name,
          this.analyst?.name,
          prefs.supervision.instructions,
          prefs.rules.always,
          inputs,
        ]),
      )
      .digest('hex')
  }
  private projects() {
    return new Set([...this.tasks.values()].map((t) => t.projectId))
  }
  private open(project: string) {
    return [...this.tasks.values()].filter(
      (t) => t.projectId === project && !this.managed(t.id) && (t.pending.length || (!t.settled && t.status !== 'running')),
    )
  }
  private unsorted(project: string) {
    const open = this.open(project)
    return (
      open.some((t) => !t.judgment || t.analysis) ||
      (!!open.length && this.store.get('analysis/' + project, '') !== this.key(project))
    )
  }
  private waiting = new Map<string, { key: string; first: number; last: number }>()
  /** Called on every sync. A new request or a project that was never sorted does not wait. */
  private refresh() {
    if (!this.analyst || !this.online) return
    const now = Date.now()
    const due = [...this.projects()].filter((project) => {
      if (!this.unsorted(project)) {
        this.waiting.delete(project)
        return false
      }
      const key = this.key(project)
      const wait = this.waiting.get(project) ?? { key, first: now, last: now }
      if (wait.key !== key) Object.assign(wait, { key, last: now })
      this.waiting.set(project, wait)
      const open = this.open(project)
      return (
        open.some((t) => t.pending.length && !t.judgment && !t.analysis) ||
        (!this.store.get('analysis/' + project, '') && open.every((t) => !t.analysis)) ||
        now - wait.last >= QUIET ||
        now - wait.first >= LONGEST
      )
    })
    if (due.length) void this.infer(due)
  }
  /** Sorts changed projects now. */
  infer(projects: Iterable<string> = this.projects()) {
    if (!this.analyst || !this.online) return
    const model = this.analyst
    for (const project of projects) if (this.unsorted(project)) this.dirty.add(project)
    if (!this.analysis && this.dirty.size) {
      this.analysis = Promise.all([this.reviewProjects(model), this.reviewProjects(model)])
        .then(() => {})
        .finally(() => {
          this.analysis = undefined
          if (this.dirty.size) void this.infer([])
        })
    }
    return this.analysis
  }
  private reviewing = new Set<string>()
  private async reviewProjects(model: Provider) {
    for (const project of this.dirty) {
      if (this.reviewing.has(project)) continue
      this.dirty.delete(project) // Added again if someone asks for a newer sort during this one.
      if (!this.unsorted(project)) continue
      this.reviewing.add(project)
      this.waiting.delete(project)
      const key = this.key(project)
      const rows = this.open(project).map((t) => {
        const task = { ...t, analysis: 'pending' as const }
        this.tasks.set(t.id, task)
        return { task, source: this.store.get<Thread>('source/' + t.id, null!) }
      })
      this.version = randomUUID()
      try {
        const context = [...this.tasks.values()].filter(
          (t) =>
            t.projectId === project && !this.managed(t.id) &&
            !t.pending.length &&
            (t.status === 'running' || (t.settled && t.memory.evidence.length)),
        )
        const results = await brief(model, rows, this.store.prefs(), context, {
          canOperate: !!this.index.canAct,
          supervisor: this.lead?.name ?? '',
        }, () => key === this.key(project))
        if (key !== this.key(project)) {
          metrics.sortDiscarded++
          continue
        }
        for (const [n, t] of results.entries()) {
          delete t.analysis
          this.store.save(t, rows[n].source)
          this.tasks.set(t.id, t)
        }
        this.store.set('analysis/' + project, key)
        void this.supervise()
      } catch {
        if (key === this.key(project)) {
          this.waiting.delete(project) // Retry after a quiet minute, however long this took.
          for (const { task } of rows) this.tasks.set(task.id, { ...task, analysis: 'failed' })
        }
      } finally {
        this.reviewing.delete(project)
        this.version = randomUUID()
        // Out of date: show the last judgments again until the next sort.
        if (key !== this.key(project))
          for (const { task } of rows)
            if (this.tasks.get(task.id) === task) this.tasks.set(task.id, { ...task, analysis: undefined })
      }
    }
  }
  private apply(thread: Thread) {
    const prefs = this.store.prefs()
    if (!observes(prefs, thread)) return
    const previous = this.tasks.get(thread.id)
    // An agent's words must not become the owner's goal, decision or constraint.
    const messages = thread.messages.filter((m) => this.store.sender(m.id) !== 'Agent evidence')
    const insight = analyze({ ...thread, messages }, prefs.rules, previous?.memory)
    const useModel = this.analyst && !this.managed(thread.id)
    if (useModel && !thread.pending.length && !thread.settled && thread.status !== 'running') {
      Object.assign(insight, {
        state: 'uncertain',
        headline: thread.title,
        brief: 'Reading project history…',
        action: '',
        tradeoff: '',
        reason: '',
      })
    }
    if (useModel && previous?.judgment) insight.memory.current = previous.memory.current
    // A summary that covers reverted messages is no longer true.
    const seen = previous?.memory.evidence.at(-1)?.id
    const reverted = seen && thread.messages.length && !thread.messages.some((m) => m.id === seen)
    const { messages: _, ...metadata } = thread
    const same = useModel
      ? previous?.pending[0]?.id === thread.pending[0]?.id
      : previous?.state === insight.state &&
        previous.pending[0]?.id === thread.pending[0]?.id &&
        (insight.state !== 'decision' || previous.headline === insight.headline)
    const task = {
      ...metadata,
      ...insight,
      ...(useModel && previous?.summary && !reverted && { summary: previous.summary }),
      since: same ? (previous?.since ?? thread.updated) : thread.updated,
    }
    if (previous && !same && prefs.later[thread.id]) {
      delete prefs.later[thread.id]
      this.store.set('prefs', prefs)
    }
    this.version = randomUUID()
    this.store.save(task, thread)
    this.tasks.set(thread.id, task)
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
          const beforeProject=this.tasks.get(id)?.projectId
          this.tasks.delete(id)
          // A scoped session can omit whole projects. Keep their history for the next session.
          if (!process.env.T3NFOLD_ROOTS || projects.some(p=>p.id===beforeProject)) this.store.forget(id)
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
        if (
          t.settled &&
          !t.pending.length &&
          (!this.analyst || !this.tasks.get(t.id)?.memory.evidence.length)
        ) {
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
      if (!failed && (await this.tidy())) this.again = true
      this.refresh()
      void this.supervise()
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
