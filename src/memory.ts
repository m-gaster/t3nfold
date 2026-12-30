import { localMemory } from './local-memory.js'
import type { History, HistorySearch, MemoryHit, MemoryResults } from './memory-types.js'
import { observes, type Store } from './store.js'
import { redact } from './t3.js'
import type { Task, Thread } from './types.js'

/** One search path for the workspace and for the supervisor of a single project. */
export class MemorySearch {
  constructor(
    private store: Store,
    private source: HistorySearch,
    private tasks: Map<string, Task>,
    private scope?: Task,
  ) {}

  private allowed() {
    const prefs = this.store.prefs()
    return [...this.tasks.values()].filter(
      (t) =>
        (!this.scope ||
          (t.projectId === this.scope.projectId && t.environmentId === this.scope.environmentId)) &&
        observes(prefs, t) &&
        ![t.parentId, t.rootId].some((id) => id && prefs.excludedThreads.includes(id)),
    )
  }

  async search(query: string): Promise<MemoryResults> {
    query = query.trim()
    let extra: MemoryHit[] = []
    let notice: string | undefined
    const projects = [...new Set(this.allowed().map((t) => t.projectId))]
    if (query && this.source.search && projects.length) {
      // These are the query lengths supported by T3's cross-thread search.
      if (query.length < 2 || query.length > 200)
        notice = 'T3 searches take 2–200 characters. Showing local records.'
      else
        try {
          extra = await this.source.search(query, projects)
        } catch {
          notice = 'T3 search is unavailable. Showing local records.'
        }
    }
    const tasks = this.allowed()
    const items = localMemory(this.store, query, tasks)
    for (const hit of extra) {
      const t = tasks.find((t) => t.id === hit.thread)
      if (!t || !hit.text || (hit.ref && items.some((i) => i.thread === t.id && i.ref === hit.ref))) continue
      const kind = hit.ref && this.store.get('automatic/' + hit.ref, false) ? 'Supervisor instruction' : hit.kind
      items.push({ ...hit, kind, title: redact(t.title), url: t.url, project: t.project })
    }
    return { items, notice }
  }

  async lookup(query: string) {
    const matches = query ? await this.search(query) : { items: [] }
    const anchor = matches.items.find((hit) => hit.thread)
    const context = await this.context(anchor ?? { thread: this.scope?.id })
    // Re-check all matches after the asynchronous context fetch, including non-anchor threads.
    const allowed = new Set(this.allowed().map((t) => t.id))
    matches.items = matches.items.filter((hit) => !hit.thread || allowed.has(hit.thread))
    for (const hit of matches.items) {
      if (hit.destination && !allowed.has(hit.destination)) delete hit.destination
    }
    return { query, matches, context }
  }

  async context({ thread, ref, at }: Pick<MemoryHit, 'thread' | 'ref' | 'at'>): Promise<MemoryResults> {
    const task = this.allowed().find((t) => t.id === thread)
    if (!task) return { items: [], notice: 'This thread is outside the current search.' }
    let history: History
    let notice: string | undefined
    try {
      if (!this.source.history) throw Error()
      history = await this.source.history(task)
    } catch {
      const cached = this.store.get<Thread | null>('source/' + task.id, null)
      history = { messages: cached?.messages ?? [], findings: [] }
      notice = 'T3 history is unavailable. Only locally saved messages are shown.'
    }
    // A user can exclude the parent or child while a history read is in flight.
    if (!this.allowed().some((t) => t.id === thread)) return { items: [] }
    const { messages, findings } = history
    const exact = messages.findIndex((m) => m.id === ref)
    const preceding = at && messages.findLastIndex((m) => m.at <= at)
    const index = exact >= 0 ? exact : typeof preceding === 'number' ? preceding : messages.length - 1
    const nearby = messages.slice(Math.max(0, index - 2), index + 3)
    const items: MemoryHit[] = nearby.map((m) => ({
      kind:
        m.role === 'assistant'
          ? 'Agent message'
          : m.role === 'system'
            ? 'T3 request'
            : this.store.get('automatic/' + m.id, false)
              ? 'Supervisor instruction'
              : 'User message',
      title: redact(task.title),
      thread,
      url: task.url,
      text: redact(m.text),
      ref: m.id,
      at: m.at,
    }))
    const prefs = this.store.prefs()
    for (const hit of findings) {
      if (!hit.thread?.startsWith(task.environmentId + '/') || prefs.excludedThreads.includes(hit.thread))
        continue
      const child = this.tasks.get(hit.thread)
      if (child && (child.projectId !== task.projectId || !observes(prefs, child))) continue
      items.push(hit)
    }
    if (!notice && exact < 0 && items.length)
      notice = at
        ? 'Showing nearby messages by time. No exact source message was recorded or found.'
        : 'No exact message reference. Showing the latest available context.'
    return { items, notice }
  }
}
