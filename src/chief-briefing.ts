import { isCoverage, type ChiefMemory, type Entry } from './chief-memory.js'
import type { Fleet } from './fleet.js'
import type { Store } from './store.js'
import { observes } from './store.js'
import { redact } from './t3.js'
import type { Pending } from './types.js'
import type { Receipt, Verification } from './verification.js'

type Scope = Pick<Fleet, 'projects' | 'threads'>
type OpenDecision = 'ask' | 'review' | 'information'
type Packet = {
  id: string
  session: string
  at: string
  projects: string[]
  changes: number[]
  context: number[]
  asks?: CapturedAsk[]
  decisions?: Record<number, OpenDecision>
  more?: boolean // Earlier captures could cover a partial period.
  proofs?: Record<string, Proof>
  frozen?: ChiefBriefingView
}

/** Every record and conversation of an objective at capture. A reason holds only while all of them are visible. */
type Proof = { entries: number[]; threads: string[] }

type CapturedAsk = Pick<Pending, 'id' | 'kind' | 'text'> & { project: string; thread: string; issue?: string }
type BriefingAsk = Pick<Pending, 'id' | 'kind' | 'text'> & { thread: string; url: string }
type EvidenceKind = 'objective' | 'direction' | 'report' | 'failed' | 'passed' | 'closure' | 'note' |
  'interruption' | 'refusal' | 'blocker'
export type VerificationAtCapture = {
  state: 'unverified' | 'unavailable' | 'passed' | 'failed' | 'closed'
  source?: number
  /** Why the status is unavailable. Set only when nothing about the objective is hidden, pending or ambiguous. */
  reason?: 'tracker' | 'closure'
}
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
  openDecision?: OpenDecision
}

type BriefingGroup = {
  id: string
  project: string
  objective: string
  isObjective: boolean
  title?: string
  titleSource?: number
  sources: number[]
  asks: BriefingAsk[]
  verification: VerificationAtCapture
}

export type ChiefBriefingView = {
  indexed?: number
  id: string
  at: string
  projects: string[]
  evidence: BriefingEvidence[]
  groups: BriefingGroup[]
  partial: boolean
  offline?: boolean
  scopeChanged: boolean
}

export function objectiveKey(project: string, issue?: string, thread?: string) {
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

  capture(
    id: string,
    session: string,
    verify: (project: string, issue: string, evidence: Map<string, number>) => VerificationAtCapture,
    open: { entry: number; route: string }[] = [],
  ) {
    const scope = this.scope()
    const projects = [...scope.projects.keys()]
    const sources = this.sources(scope, projects)
    const changes = sources.filter(({ row }) => !row.reviewed)
    const objectives = new Set(changes.filter(({ row }) => row.issue || (row.thread && row.thread !== session))
      .map(({ row }) => objectiveKey(row.project, row.issue, row.thread)))
    const background = new Map<string, { goal?: number; check?: number; latest?: number }>()
    const checksByGroup = new Map<string, Map<string, number>>()
    const knownThreads = new Map<string, Entry>()
    for (const { row, kind } of sources) {
      if (row.thread && (row.issue || !knownThreads.has(row.thread))) knownThreads.set(row.thread, row)
      const key = objectiveKey(row.project, row.issue, row.thread)
      if (row.ref && (kind === 'failed' || kind === 'passed')) {
        const checks = checksByGroup.get(key) ?? new Map<string, number>()
        checks.set(row.ref, row.id)
        checksByGroup.set(key, checks)
      }
      if (!row.reviewed) continue
      if (!objectives.has(key)) continue
      const context = background.get(key) ?? {}
      if (kind === 'objective') context.goal = row.id
      else if (kind === 'failed' || kind === 'passed') context.check = row.id
      else context.latest = row.id
      background.set(key, context)
    }
    // Reviewing a test setup does not make the staged report spontaneous, so it returns with new work on the same issue.
    const setups = sources.filter(({ row }) => row.reviewed && row.issue && row.kind === 'experiment' &&
      objectives.has(objectiveKey(row.project, row.issue))).map(({ row }) => row.id)
    // A new recovery means little without the gap it ended, even one that was already reviewed.
    const ended = changes.filter(({ row }) => row.kind === 'coverage confirmed' && isCoverage(row)).map(({ row }) => row)
    const openings = sources.filter(({ row }) => row.reviewed && row.kind === 'coverage gap' && isCoverage(row) &&
      ended.some((end) => end.ref === row.ref && end.project === row.project && end.thread === row.thread)).map(({ row }) => row.id)
    const asks: CapturedAsk[] = []
    for (const thread of scope.threads.values()) {
      if (thread.id !== session && !knownThreads.has(thread.id)) continue
      for (const { id, kind, text } of thread.pending) {
        asks.push({ id, kind, text: redact(text), project: thread.projectId, thread: thread.id,
          issue: thread.id === session ? undefined : knownThreads.get(thread.id)?.issue })
      }
    }
    // Acknowledging a source never answers a question. Keep outstanding asks in
    // the frozen account even when no other work has changed since review.
    const decisions: Record<number, OpenDecision> = {}
    const visible = new Map(sources.map(({ row }) => [row.id, row]))
    const context = new Set([...setups, ...openings, ...[...background.values()].flatMap((item) => Object.values(item))])
    for (const { entry, route } of open) {
      const row = visible.get(entry)
      if (!row || (route !== 'ask' && route !== 'information' && route !== 'review')) continue
      if (route === 'ask' && row.reviewed) context.add(entry)
      if (!row.reviewed || context.has(entry)) decisions[entry] = route
    }
    const packet: Packet = {
      id, session, at: new Date().toISOString(), projects, changes: changes.map(({ row }) => row.id),
      context: [...context], asks, decisions,
    }
    const statuses = new Map<string, VerificationAtCapture>()
    const proofs: Record<string, Proof> = {}
    const captured = new Set([...packet.changes, ...packet.context])
    const closures = new Map(changes.filter(({ kind }) => kind === 'closure')
      .map(({ row }) => [objectiveKey(row.project, row.issue, row.thread), row.id]))
    for (const group of this.project(packet).groups) {
      const [project, [kind, issue]] = JSON.parse(group.id) as [string, [string, string]]
      if (kind !== 'issue') continue
      const result = verify(project, issue, checksByGroup.get(group.id) ?? new Map())
      if (result.source !== undefined && !captured.has(result.source)) packet.context.push(result.source)
      const closure = closures.get(group.id)
      const status: VerificationAtCapture = result.state !== 'closed' ? result :
        closure === undefined ? { state: 'unavailable', reason: 'closure' } : { state: 'closed', source: closure }
      if (status.reason) {
        const proof = this.proof(project, issue, checksByGroup.get(group.id), status.reason)
        if (this.proven(scope, project, proof)) proofs[group.id] = proof!
        else delete status.reason
      }
      statuses.set(group.id, status)
    }
    const view = this.project(packet)
    view.offline = !this.online()
    view.partial = view.offline || this.missing(scope, projects, packet.changes)
    for (const group of view.groups) group.verification = statuses.get(group.id) ?? group.verification
    packet.proofs = proofs
    packet.frozen = view
    this.store.set('chief/briefing/' + id, packet)
    this.store.set('chief/latest-briefing/' + session, id)
    return view
  }

  /** Visible records with the labels that Evidence gives them. */
  records(ids: number[]) {
    const scope = this.scope()
    return this.sources(scope, [...scope.projects.keys()], ids)
  }

  /** Records that cannot be opened for a reason other than the owner's exclusions. */
  private missing(scope: ReturnType<ChiefBriefings['scope']>, projects: string[], found: number[]) {
    const excluded = this.memory.briefingEntries(projects, scope.threadProjects)
      .filter((row) => this.closedElsewhere(scope, row)).map((row) => row.id)
    return this.memory.hasUncapturedBriefingEntries(projects, [...found, ...excluded])
  }

  /** A closure is hidden with the conversation that started its worker. */
  private closedElsewhere(scope: ReturnType<ChiefBriefings['scope']>, row: Entry) {
    const checked = row.kind === 'verified' ? this.receipt(row) : undefined
    return !!checked?.closed && !!checked.details?.ancestors.some((id) => scope.excludedThreads.has(id))
  }

  /** What the page says about records without capturing a briefing. `newer` was recorded after the latest capture. */
  survey(session: string) {
    const scope = this.scope()
    const projects = [...scope.projects.keys()]
    const found = this.sources(scope, projects).filter(({ row }) => !row.reviewed).map(({ row }) => row)
    const packet = this.saved(this.store.get('chief/latest-briefing/' + session, ''), session)
    // Each record and capture has its own time. The totals of two readings can differ for other reasons.
    const newer = packet ? found.filter((row) => row.at > packet.at) : []
    return {
      newer: newer.length ? { briefing: packet!.id, count: newer.length, at: newer.at(-1)!.at } : undefined,
      // Every conversation is missing while T3 is offline, which the page reports by itself.
      incomplete: this.online() && this.missing(scope, projects, found.map((row) => row.id)),
    }
  }

  /** Undefined when a stored record leaves the reason open to doubt. */
  private proof(project: string, issue: string, checks: Map<string, number> | undefined, reason: string): Proof | undefined {
    const { db } = this.store
    const runs = db.prepare(`
      select id, receipt, thread, closure from verification_runs left join verification_sources using (id)
      where project = ? and issue = ?
    `).all(project, issue)
    if (runs.some((run) => run.receipt === null || run.thread === null || !checks?.has(String(run.id)))) return
    const rows = db.prepare('select id, thread, kind from chief_memory where project = ? and issue = ?').all(project, issue)
    if (reason === 'closure') {
      if (runs.some((run) => run.closure !== null)) return
      if (rows.some((row) => row.kind === 'verified' || row.kind === 'review abandoned')) return
      // Saved before the tracker closes, so it survives an interruption that loses the memory record.
      if (db.prepare("select 1 from reviews where project = ? and issue = ? and json_extract(body, '$.abandoned') is not null")
        .get(project, issue)) return
    }
    const targets = db.prepare(`
      select json_extract(body, '$.target.id') thread from deliveries
      where json_extract(body, '$.issue') = ? and json_extract(body, '$.target.projectId') = ?
    `).all(issue, project)
    return {
      entries: rows.filter((row) => row.kind !== 'response' && row.kind !== 'feedback').map((row) => Number(row.id)),
      threads: [...new Set([...runs, ...rows, ...targets].flatMap(({ thread }) => thread === null ? [] : [String(thread)]))],
    }
  }

  private proven(scope: ReturnType<ChiefBriefings['scope']>, project: string, proof?: Proof) {
    return !!proof && proof.threads.every((id) => scope.threadProjects[id] === project) &&
      this.sources(scope, [project], proof.entries).length === proof.entries.length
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
        group = { id, project: scope.projects.get(project)!, isObjective: !!issue,
          objective: issue ?? (thread === packet.session ? 'Astra conversation' : title ? redact(title)
            : thread && !scope.threads.has(thread) ? 'Earlier Astra conversation' : 'Project activity'),
          sources: [], asks: [], verification: { state: 'unavailable' } }
        groups.set(id, group)
      }
      return group
    }
    const context = new Set(packet.context)
    const evidence = sources.map(({ row, url, text, explanation, label, kind }) => {
      const group = groupFor(row.project, row.issue, row.thread)
      group.sources.push(row.id)
      if (row.issue && (kind === 'objective' || !group.title)) {
        const thread = row.thread && url ? scope.threads.get(row.thread) : undefined
        const title = (kind === 'objective' ? text.split('\n')[0] : thread?.title)?.trim()
        if (title && title !== row.issue) {
          group.title = redact(title)
          group.titleSource = row.id
        }
      }
      return {
        id: row.id, at: row.at, project: scope.projects.get(row.project)!, issue: row.issue,
        thread: url ? row.thread : undefined, ref: row.ref, url, text, explanation, label, kind, reviewed: row.reviewed,
        context: context.has(row.id), openDecision: packet.decisions?.[row.id],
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
    const visible: ChiefBriefingView = {
      id: packet.id, at: packet.at, projects: projects.map((id) => scope.projects.get(id)!),
      evidence,
      groups: [...groups.values()].sort((a, b) => a.project.localeCompare(b.project) ||
        Number(!!b.asks.length) - Number(!!a.asks.length) || (b.sources.at(-1) ?? 0) - (a.sources.at(-1) ?? 0)),
      partial: packet.more === true,
      scopeChanged: hiddenAsks || projects.length !== packet.projects.length ||
        sources.length !== packet.changes.length + packet.context.length,
    }
    if (!packet.frozen) return visible
    const allowed = new Map(evidence.map((entry) => [entry.id, entry]))
    const groupsNow = new Map(visible.groups.map((group) => [group.id, group]))
    return {
      ...packet.frozen, projects: packet.frozen.projects.filter((_, index) => scope.projects.has(packet.projects[index])),
      scopeChanged: visible.scopeChanged ||
        packet.frozen.evidence.some((entry) => entry.url && !allowed.get(entry.id)?.url),
      evidence: packet.frozen.evidence.flatMap((entry) => {
        const current = allowed.get(entry.id)
        if (!current) return []
        return [{ ...entry, reviewed: current.reviewed, explanation: current.url ? entry.explanation : undefined,
          thread: current.url ? entry.thread : undefined, url: current.url ? entry.url : undefined,
          label: entry.kind === 'closure' && (!entry.url || !current.url) ? current.url ? entry.label : current.label : entry.label }]
      }),
      groups: packet.frozen.groups.flatMap((group) => {
        const current = groupsNow.get(group.id)
        if (!current) return []
        const { source, reason } = group.verification
        const verification = (source !== undefined && !allowed.has(source)) ||
          (reason && !this.proven(scope, JSON.parse(group.id)[0], packet.proofs?.[group.id]))
          ? { state: 'unavailable' as const } : group.verification
        const titleSource = group.titleSource === undefined ? undefined : allowed.get(group.titleSource)
        return [{ ...group, title: titleSource && (titleSource.kind === 'objective' || titleSource.url) ? group.title : undefined,
          isObjective: current.isObjective, sources: current.sources, asks: group.asks.filter((ask) =>
          current.asks.some((item) => item.id === ask.id && item.thread === ask.thread)), verification }]
      }),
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
      if (row.thread && !url && !isCoverage(row)) return []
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
    const thread = this.receiptThread(source)
    if (thread !== row.thread) return
    if (row.kind === 'check' && row.text === redact(receipt.text)) return { receipt, closed: false as const }
    if (row.kind === 'verified' && source.thread && receipt.passed && closure === row.text && row.key === 'verification-closed/' + receipt.id)
      return { receipt, closed: true as const, details: source.closureDetails }
  }

  receiptThread(source: NonNullable<ReturnType<Verification['source']>>) {
    return source.thread ?? this.legacyReceiptThread(source.receipt)
  }

  private legacyReceiptThread(receipt: Receipt) {
    const [delivery, run] = receipt.attempt.split('/', 2)
    if (!delivery || !run) return
    const local = this.store.db.prepare(`
      select rowid, body from deliveries where id = ? and json_extract(body, '$.origin') = 'worker'
        and json_extract(body, '$.sent') = 1 and json_extract(body, '$.rejected') is null
        and json_extract(body, '$.issue') = ? and json_extract(body, '$.target.projectId') = ?
        and json_extract(body, '$.target.cwd') = ?
    `).get(delivery, receipt.issue, receipt.project, receipt.cwd)
    if (typeof local?.body !== 'string') return
    const { id, target, action, generation, criteria } = JSON.parse(local.body)
    if (id !== delivery) return
    if (action.type === 'delegate') return target.id
    if (action.type !== 'reply' || generation !== receipt.generation || criteria !== receipt.criteria) return
    const launch = this.store.db.prepare(`
      select 1 from deliveries where rowid < ? and json_extract(body, '$.origin') = 'worker'
        and json_extract(body, '$.sent') = 1 and json_extract(body, '$.rejected') is null
        and json_extract(body, '$.action.type') = 'delegate' and json_extract(body, '$.issue') = ?
        and json_extract(body, '$.target.projectId') = ? and json_extract(body, '$.target.cwd') = ?
        and json_extract(body, '$.target.id') = ? and json_extract(body, '$.target.environmentId') = ?
        and json_extract(body, '$.target.repo') = ? limit 1
    `).get(local.rowid, receipt.issue, receipt.project, receipt.cwd, target.id, target.environmentId, target.repo)
    if (launch) return target.id
  }

  private noteKind(row: Entry): { kind: EvidenceKind; label: string } {
    if (isCoverage(row)) return { kind: 'note', label: row.kind === 'coverage gap' ? 'Observed coverage gap' : 'Coverage confirmed' }
    if (row.kind === 'decision') return { kind: 'note', label: 'Decision record' }
    if (row.kind === 'delivery refused') return { kind: 'refusal', label: 'Delivery refusal' }
    if (row.kind === 'event' && row.key?.startsWith(row.project + '/' + row.issue + '/result/')) {
      if (/^\S+ worker (stopped|error)\./.test(row.text))
        return { kind: 'interruption', label: 'Worker interruption' }
      return { kind: 'report', label: 'Worker outcome report' }
    }
    if (row.kind === 'event' && row.key && /\b(Blocked on T3 request|worker is missing|has a claim without a recorded dispatch|worker destination changed|has no confirmed run)\b/.test(row.text))
      return { kind: 'blocker', label: 'Recorded blocker' }
    if (row.kind === 'instruction' && row.key && row.key === row.ref && this.store.get('seen/' + row.key, false))
      return { kind: 'direction', label: 'Owner instruction' }
    if (row.kind === 'spoken') return { kind: 'note', label: 'Spoken owner message' }
    if (row.kind === 'commitment' && row.key === 'commit/' + row.issue)
      return { kind: 'objective', label: 'Recorded objective' }
    if (row.kind === 'experiment') return { kind: 'note', label: 'Experiment setup' }
    if (['assignment', 'redirect', 'follow'].includes(row.kind))
      return { kind: 'direction', label: 'Recorded work direction' }
    return { kind: 'note', label: 'Recorded note' }
  }

  forDelivery(id: string, session: string) {
    const visible = this.open(id, session)
    if (visible.scopeChanged || !this.saved(id, session)?.frozen) throw Error('This briefing is out of date. Request a fresh briefing.')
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
