import type { ChiefMemory, Entry } from './chief-memory.js'
import type { Fleet } from './fleet.js'
import type { Store } from './store.js'
import { observes } from './store.js'
import { redact } from './t3.js'
import type { Pending } from './types.js'
import type { Receipt, Verification } from './verification.js'

type Scope = Pick<Fleet, 'projects' | 'threads'>
type Packet = {
  id: string
  session: string
  at: string
  projects: string[]
  changes: number[]
  context: number[]
  asks?: CapturedAsk[]
  more?: boolean // Earlier captures could cover a partial period.
}

type CapturedAsk = Pick<Pending, 'id' | 'kind' | 'text'> & { project: string; thread: string; issue?: string }
type BriefingAsk = Pick<Pending, 'id' | 'kind' | 'text'> & { thread: string; url: string }
type EvidenceKind = 'objective' | 'direction' | 'report' | 'failed' | 'passed' | 'closure' | 'note'
export type BriefingEvidence = {
  id: number
  at: string
  project: string
  issue?: string
  thread?: string
  ref?: string
  url?: string
  text: string
  explanation?: string
  label: string
  kind: EvidenceKind
  reviewed: boolean
  context: boolean
}

type BriefingGroup = {
  id: string
  project: string
  objective: string
  sources: number[]
  asks: BriefingAsk[]
}

export type ChiefBriefingView = {
  id: string
  at: string
  projects: string[]
  evidence: BriefingEvidence[]
  groups: BriefingGroup[]
  partial: boolean
  scopeChanged: boolean
}

function objectiveKey(project: string, issue?: string, thread?: string) {
  return JSON.stringify([project, issue ? ['issue', issue] : thread ? ['thread', thread] : ['project']])
}

export class ChiefBriefings {
  constructor(
    private store: Store, private memory: ChiefMemory, private verification: Verification,
    private fleet: Scope, private online: () => boolean,
  ) {}

  private scope() {
    const prefs = this.store.prefs()
    const projects = this.fleet.projects.filter((p) => !prefs.excludedProjects.includes(p.id))
    const byId = new Map(projects.map((p) => [p.id, redact(p.name)]))
    const threads = (this.online() ? this.fleet.threads : []).filter((t) =>
      byId.has(t.projectId) && observes(prefs, t) &&
      ![t.parentId, t.rootId].some((id) => id && prefs.excludedThreads.includes(id)),
    )
    return {
      projects: byId,
      threads: new Map(threads.map((t) => [t.id, t])),
      threadProjects: Object.fromEntries(threads.map((t) => [t.id, t.projectId])),
      excludedThreads: new Set(prefs.excludedThreads),
    }
  }

  capture(id: string, session: string) {
    const scope = this.scope()
    const projects = [...scope.projects.keys()]
    const sources = this.sources(scope, projects)
    const changes = sources.filter(({ row }) => !row.reviewed)
    const objectives = new Set(changes.filter(({ row }) => row.issue || (row.thread && row.thread !== session))
      .map(({ row }) => objectiveKey(row.project, row.issue, row.thread)))
    const background = new Map<string, { goal?: number; latest?: number }>()
    const knownThreads = new Map<string, Entry>()
    for (const { row, kind } of sources) {
      if (row.thread && (row.issue || !knownThreads.has(row.thread))) knownThreads.set(row.thread, row)
      if (!row.reviewed) continue
      const key = objectiveKey(row.project, row.issue, row.thread)
      if (!objectives.has(key)) continue
      const context = background.get(key) ?? {}
      if (kind === 'objective') context.goal = row.id
      else context.latest = row.id
      background.set(key, context)
    }
    const asks: CapturedAsk[] = []
    for (const thread of scope.threads.values()) {
      if (thread.id !== session && !knownThreads.has(thread.id)) continue
      for (const { id, kind, text } of thread.pending) {
        asks.push({ id, kind, text: redact(text), project: thread.projectId, thread: thread.id,
          issue: thread.id === session ? undefined : knownThreads.get(thread.id)?.issue })
      }
    }
    const packet: Packet = {
      id, session, at: new Date().toISOString(), projects, changes: changes.map(({ row }) => row.id),
      context: [...background.values()].flatMap((context) => Object.values(context)), asks,
    }
    this.store.set('chief/briefing/' + id, packet)
    this.store.set('chief/latest-briefing/' + session, id)
    return this.project(packet)
  }

  private saved(id: string, session: string) {
    if (!/^[a-f0-9-]{36}$/i.test(id) || !session) return undefined
    const packet = this.store.get<Packet | null>('chief/briefing/' + id, null)
    if (packet?.session === session) return packet
  }

  exists(id: string, session: string) {
    return !!this.saved(id, session)
  }

  open(id: string, session: string) {
    const packet = this.saved(id, session)
    if (!packet) throw Error('Briefing unavailable in this conversation')
    return this.project(packet)
  }

  latest(session: string) {
    const id = this.store.get('chief/latest-briefing/' + session, '')
    const packet = this.saved(id, session)
    if (packet) return this.project(packet)
  }

  private project(packet: Packet): ChiefBriefingView {
    const scope = this.scope()
    const projects = packet.projects.filter((id) => scope.projects.has(id))
    const sources = this.sources(scope, projects, [...packet.changes, ...packet.context])
    const groups = new Map<string, BriefingGroup>()
    const groupFor = (project: string, issue?: string, thread?: string) => {
      const id = objectiveKey(project, issue, thread)
      let group = groups.get(id)
      if (!group) {
        const title = thread && scope.threads.get(thread)?.title
        group = { id, project: scope.projects.get(project)!,
          objective: issue ?? (thread === packet.session ? 'Astra conversation' : title ? redact(title) : 'Project activity'),
          sources: [], asks: [] }
        groups.set(id, group)
      }
      return group
    }
    const context = new Set(packet.context)
    const evidence = sources.map(({ row, url, text, explanation, label, kind }) => {
      groupFor(row.project, row.issue, row.thread).sources.push(row.id)
      return {
        id: row.id, at: row.at, project: scope.projects.get(row.project)!, issue: row.issue,
        thread: url ? row.thread : undefined, ref: row.ref, url, text, explanation, label, kind, reviewed: row.reviewed,
        context: context.has(row.id),
      }
    })
    let hiddenAsks = false
    for (const { project, thread, issue, ...ask } of packet.asks ?? []) {
      const original = scope.threads.get(thread)
      if (original?.projectId !== project) {
        hiddenAsks = true
        continue
      }
      groupFor(project, issue, thread).asks.push({ ...ask, thread, url: original.url })
    }
    return {
      id: packet.id, at: packet.at, projects: projects.map((id) => scope.projects.get(id)!),
      evidence,
      groups: [...groups.values()].sort((a, b) => a.project.localeCompare(b.project) ||
        Number(!!b.asks.length) - Number(!!a.asks.length) || (b.sources.at(-1) ?? 0) - (a.sources.at(-1) ?? 0)),
      partial: packet.more === true,
      scopeChanged: hiddenAsks || projects.length !== packet.projects.length ||
        sources.length !== packet.changes.length + packet.context.length,
    }
  }

  private sources(scope: ReturnType<ChiefBriefings['scope']>, projects: string[], ids?: number[]) {
    return this.memory.briefingEntries(projects, scope.threadProjects, ids).flatMap((row): Array<{
      row: Entry; url?: string; text: string; explanation?: string; label: string; kind: EvidenceKind
    }> => {
      const url = row.thread && scope.threadProjects[row.thread] === row.project ? scope.threads.get(row.thread)?.url : undefined
      const checked = this.receipt(row)
      if (checked?.closed) {
        const details = checked.details
        if (details?.ancestors.some((id) => scope.excludedThreads.has(id)) || (!url && !details?.ancestryComplete)) return []
        const suffix = url ? row.text.lastIndexOf('\n' + url + '\n') : -1
        return [{
          row, url,
          text: redact(checked.receipt.text),
          explanation: url ? details?.explanation ?? (suffix >= 0 ? row.text.slice(0, suffix) : undefined) : undefined,
          label: url ? 'Verified outcome and closure' : 'Verified outcome and closure · Local receipt only',
          kind: 'closure',
        }]
      }
      if (row.thread && !url) return []
      const record = checked
        ? (checked.receipt.passed ? { kind: 'passed' as const, label: 'Independent check passed' }
          : { kind: 'failed' as const, label: 'Independent check failed' })
        : this.noteKind(row)
      return [{ row, url, text: row.text, ...record }]
    })
  }

  private receipt(row: Entry) {
    if (!['check', 'verified'].includes(row.kind) || !row.ref || !row.issue || !row.thread) return
    const source = this.verification.source(row.ref, row.project, row.issue)
    if (!source) return
    const { receipt, closure } = source
    const thread = source.thread ?? this.legacyReceiptThread(receipt)
    if (thread !== row.thread) return
    if (row.kind === 'check' && row.text === redact(receipt.text)) return { receipt, closed: false as const }
    if (row.kind === 'verified' && receipt.passed && closure === row.text && row.key === 'verification-closed/' + receipt.id)
      return { receipt, closed: true as const, details: source.closureDetails }
  }

  private legacyReceiptThread(receipt: Receipt) {
    const launch = this.store.db.prepare(`
      select json_extract(body, '$.target.id') as thread from deliveries
      where id = ? and json_extract(body, '$.origin') = 'worker' and json_extract(body, '$.sent') = 1
        and json_extract(body, '$.action.type') = 'delegate' and json_extract(body, '$.issue') = ?
        and json_extract(body, '$.target.projectId') = ? and json_extract(body, '$.target.cwd') = ?
    `).get(receipt.attempt.split('/')[0], receipt.issue, receipt.project, receipt.cwd)
    return launch?.thread
  }

  private noteKind(row: Entry): { kind: EvidenceKind; label: string } {
    if (row.kind === 'event' && row.key?.startsWith(row.project + '/' + row.issue + '/result/')) {
      return { kind: 'report', label: 'Worker outcome report' }
    }
    if (row.kind === 'instruction' && row.key && row.key === row.ref && this.store.get('seen/' + row.key, false))
      return { kind: 'direction', label: 'Owner instruction' }
    if (row.kind === 'commitment' && row.key === 'commit/' + row.issue)
      return { kind: 'objective', label: 'Recorded objective' }
    if (['assignment', 'redirect', 'follow'].includes(row.kind))
      return { kind: 'direction', label: 'Recorded work direction' }
    return { kind: 'note', label: 'Recorded note' }
  }

  forDelivery(id: string, session: string) {
    const visible = this.open(id, session)
    if (visible.scopeChanged || visible.partial) throw Error('Briefing coverage changed. Request a fresh briefing.')
    return visible
  }

  review(id: string, session: string, ids: unknown) {
    const packet = this.saved(id, session)
    const captured = new Set(packet?.changes)
    if (!packet || !Array.isArray(ids) || ids.some((entry) => !captured.has(entry)))
      throw Error('Choose the new sources displayed in this briefing')
    const visible = this.project(packet).evidence
    const shown = new Set(ids)
    this.memory.reviewEntries(visible.filter((row) => !row.context && !row.reviewed && shown.has(row.id)).map((row) => row.id))
  }
}
