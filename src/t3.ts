import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { Action, ModelGroup, Thread, Message, Pending, Question, Target, Task } from './types.js'
import { summarize } from './intelligence.js'
import type { History, MemoryHit } from './memory-types.js'
import type { Source } from './sync.js'

type Project = {
  id: string
  title: string
  workspaceRoot: string
  createdAt?: string
  updatedAt?: string
  archivedAt?: string
  defaultModelSelection?: { model: string } | null
}
type Request = { id: string; kind: string; userOnly?: boolean }
type Row = {
  id: string
  projectId: string
  title: string
  createdAt?: string
  updatedAt: string
  latestUserAuthoredMessageAt?: string | null
  latestUserMessageAt?: string | null
  status: string
  settledOverride?: string
  pinnedAt?: string | null
  autoSettleDisabledAt?: string | null
  archivedAt?: string
  deletedAt?: string
  branch?: string
  worktreePath?: string
  modelSelection: { model: string }
  runtimeMode?: string
  providerInstanceId: string
  latestRunId: string
  itemCount: number
  pendingRuntimeRequest?: Request
  blockedOnThreadWait?: boolean
  hasActionableProposedPlan?: boolean
  lineage?: { relationshipToParent?: string; rootThreadId?: string; parentThreadId?: string }
  activityRunStatus?: string
  latestRunCompletedAt?: string
}

export function canonical(path: string) {
  try {
    return realpathSync.native(path)
  } catch {
    return path // A missing folder has no other name.
  }
}
/** Every checkout registered with the repository at `cwd`. Git lists the main one first. */
export function worktrees(cwd: string) {
  return execFileSync('git', ['worktree', 'list', '--porcelain', '-z'], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  })
    .split('\0\0')
    .filter(Boolean)
    .map((record) => {
      const fields = record.split('\0')
      return {
        path: canonical(fields[0].slice('worktree '.length)),
        branch: fields.find((f) => f.startsWith('branch '))?.slice('branch refs/heads/'.length) ?? '',
      }
    })
}

// T3's “Last user message” sidebar order ignores agent updates and settling.
function sidebarProjects(projects: Project[], threads: Row[]) {
  const latest = new Map<string, number>()
  for (const t of threads) {
    if (t.archivedAt || t.deletedAt || t.lineage?.relationshipToParent === 'subagent') continue
    const at = t.latestUserAuthoredMessageAt === undefined
      ? t.latestUserMessageAt ?? t.updatedAt
      : t.latestUserAuthoredMessageAt ?? t.createdAt ?? t.updatedAt
    latest.set(t.projectId, Math.max(latest.get(t.projectId) ?? -Infinity, Date.parse(at)))
  }
  const time = (p: Project) => {
    const at = p.updatedAt ?? p.createdAt
    return latest.get(p.id) ?? (at ? Date.parse(at) : -Infinity)
  }
  return projects.filter((p) => !p.archivedAt).sort(
    (a, b) => time(b) - time(a) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id),
  )
}

type Projection = {
  messages: { id: string; role: Message['role']; createdBy: string; text: string; createdAt: string; runId?: string | null }[]
  runtimeRequests: (Request & {
    status: string
    resolvedAt?: string
    responseCapability?: { type: string }
  })[]
  runs?: {
    id: string
    status: string
    restartContinuationOfRunId?: string
    manualContinuationOfRunId?: string
    usageLimitContinuationOfRunId?: string
  }[]
  turnItems: {
    type?: string
    phase?: string
    messageId?: string
    id?: string
    childThreadId?: string
    status?: string
    result?: string
    completedAt?: string
    requestId?: string
    title?: string
    prompt?: string
    reason?: string
    appName?: string
    options?: { decision: string; warning?: string }[]
    questions?: (Question & { question: string })[]
  }[]
}
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
function pending(r: Projection['runtimeRequests'][number] | Request, projection?: Projection): Pending[] {
  if (r.kind === 'dynamic_tool_call') return []
  const item = projection?.turnItems.find((i) => i.requestId === r.id)
  const offers = (decision: string) => !item?.options || item.options.some((o) => o.decision === decision)
  const capability = 'responseCapability' in r ? r.responseCapability?.type : undefined
  const open = !r.userOnly && (capability === 'live' || capability === 'message')
  const approval = ['command', 'file-read', 'file-change', 'permission', 'mcp-elicitation'].includes(r.kind)
  if (item?.questions?.length && !r.userOnly)
    return item.questions.map(({ question, ...q }, i) => ({
      id: r.id + '/' + i,
      kind: 'question',
      text: question,
      ...(open && { request: r.id, question: q }),
    }))
  if (approval && item?.prompt && !r.userOnly)
    return [
      {
        id: r.id,
        kind: 'approval',
        text: summarize(r.kind, item.prompt, item.appName),
        permission: r.kind,
        detail: item.prompt,
        reason: item.reason,
        warning: item.options?.find((o) => o.decision === 'accept')?.warning,
        ...(open && offers('accept') && offers('decline') && { request: r.id }),
      },
    ]
  return [
    {
      id: r.id,
      kind: approval ? 'approval' : 'question',
      text:
        r.userOnly || r.kind === 'auth_refresh'
          ? 'Complete the private request in T3'
          : item?.title ||
            (approval ? 'Review the requested permission in T3' : 'Answer the pending question in T3'),
    },
  ]
}
/** T3 answered and refused, so the command did not run. */
export class Rejected extends Error {}
export function normalize(r: Row, p: Project, environmentId: string): Thread {
  if (
    !environmentId ||
    !r.id ||
    [environmentId, r.id].some((x) => /^\.{1,2}$/.test(x) || x.includes('/')) ||
    p.id !== r.projectId
  )
    throw Error('Invalid thread identity')
  const status =
    ['running', 'starting', 'preparing', 'queued'].includes(r.status) || r.blockedOnThreadWait
      ? 'running'
      : r.status === 'failed'
        ? 'error'
        : ['idle', 'completed'].includes(r.status)
          ? 'idle'
          : ['interrupted', 'cancelled'].includes(r.status)
            ? 'stopped'
            : 'unknown'
  const request = r.pendingRuntimeRequest
  const keep = !!(r.pinnedAt || r.autoSettleDisabledAt)
  const revision = hash([
    6,
    process.env.RELAY_MODEL,
    p.title,
    p.workspaceRoot,
    r.title,
    r.status,
    r.latestRunId,
    r.latestRunCompletedAt,
    r.itemCount,
    r.updatedAt,
    r.settledOverride,
    request,
    r.hasActionableProposedPlan,
    r.branch,
    r.worktreePath,
    r.modelSelection,
    r.runtimeMode,
    r.providerInstanceId,
    r.blockedOnThreadWait,
    ...(keep ? ['keep'] : []),
    ...(r.lineage?.relationshipToParent === 'subagent' ? [r.lineage] : []),
  ])
  return {
    id: environmentId + '/' + r.id,
    environmentId,
    projectId: p.id,
    project: p.title,
    title: r.title,
    url: 'https://app.t3.codes/threads/' + encodeURIComponent(environmentId) + '/' + encodeURIComponent(r.id),
    repo: p.workspaceRoot,
    branch: r.branch || '',
    cwd: r.worktreePath || p.workspaceRoot,
    agent: r.providerInstanceId,
    model: r.modelSelection.model,
    updated: r.updatedAt,
    revision,
    status,
    settled: r.settledOverride === 'settled',
    ...(keep && { keep }),
    runId: r.latestRunId,
    ...(r.lineage?.relationshipToParent === 'subagent' && {
      parentId: r.lineage.parentThreadId && environmentId + '/' + r.lineage.parentThreadId,
      rootId: r.lineage.rootThreadId && environmentId + '/' + r.lineage.rootThreadId,
    }),
    planReady: !!r.hasActionableProposedPlan,
    launch: r.runtimeMode ? { modelSelection: r.modelSelection, runtimeMode: r.runtimeMode } : undefined,
    pending: request ? pending(request) : [],
    messages: [],
  }
}
// Keep credential-shaped values out of the evidence store and rendered text.
export function redact(text: string) {
  return text
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,
      '[private key hidden]',
    )
    .replace(
      /\b(?:sk-[\w-]{15,}|gh[pousr]_[\w-]{15,}|github_pat_[\w-]+|Bearer\s+\S+)/gi,
      '[credential hidden]',
    )
    .replace(
      /((?:password|passphrase|api[ _-]?key|secret|access[ _-]?token|auth[ _-]?token|private[ _-]?key)\b[\x60*"' ]*(?:[:=]| is )\s*)[^\n]+/gi,
      '$1[hidden]',
    )
}
export function hydrate(t: Thread, p: Projection): Thread {
  // T3 labels progress notes. No label means the provider did not say, which T3 also reads as an answer.
  const interim = new Set(p.turnItems?.flatMap((i) => (i.type === 'assistant_message' && i.phase === 'commentary' ? [i.messageId] : [])))
  // A turn that T3 cut off and carried on in another one has not ended for the reader.
  const continued = new Set(p.runs?.flatMap((r) => [r.restartContinuationOfRunId, r.manualContinuationOfRunId, r.usageLimitContinuationOfRunId]))
  const ended = new Map(p.runs?.map((r) => [
    r.id, ['completed', 'interrupted', 'failed', 'cancelled'].includes(r.status) && !continued.has(r.id),
  ]))
  const messages: Message[] = p.messages
    .filter((m) => m.text && m.createdBy !== 'system' && !(m.role === 'user' && m.createdBy === 'agent'))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((m) => ({
      id: m.id, role: m.role, at: m.createdAt, text: redact(m.text), ...(m.runId && { run: m.runId }),
      ...(interim.has(m.id) && { interim: true }),
      ...(m.role === 'assistant' && m.runId && ended.has(m.runId) && { ended: ended.get(m.runId) }),
    }))
  const requests = p.runtimeRequests
    .filter((r) => !r.resolvedAt && r.status === 'pending')
    .flatMap((r) => pending(r, p))
  return {
    ...t,
    pending: requests.length ? requests.map((q) => ({ ...q, text: redact(q.text), detail: q.detail && redact(q.detail), reason: q.reason && redact(q.reason) })) : t.pending,
    messages,
  }
}
export function historyFrom(task: Task, p: Projection): History {
  const { messages } = hydrate({ ...task, messages: [] }, p)
  const findings: MemoryHit[] = []
  for (const i of p.turnItems) {
    if (i.type !== 'subagent' || i.status !== 'completed' || !i.result) continue
    const id = i.childThreadId
    findings.push({
      kind: 'Subagent finding',
      thread: id ? task.environmentId + '/' + id : task.id,
      title: redact(i.title || 'Completed subagent'),
      url: id ? 'https://app.t3.codes/threads/' + encodeURIComponent(task.environmentId) + '/' + encodeURIComponent(id) : task.url,
      text: redact(i.result), at: i.completedAt, ref: i.id,
    })
  }
  // Resolved requests may have no corresponding message. Omit private prompts.
  for (const r of p.runtimeRequests) {
    if (!r.resolvedAt || r.userOnly || r.kind === 'auth_refresh') continue
    const prompts = pending(r, p).map((q) => q.detail || q.text)
    if (prompts.length) messages.push({ id: r.id, role: 'system', at: r.resolvedAt, text: redact(prompts.join('\n')) })
  }
  messages.sort((a, b) => a.at.localeCompare(b.at))
  return { messages, findings }
}

/** The same commands T3's own client sends, at protocol 2. `id` makes a retry safe: T3 runs it once. */
export function command(t: Target, a: Action, id: string) {
  const base = { commandId: id, threadId: t.id.slice(t.environmentId.length + 1) }
  const dispatch = (payload: object) => ({
    tag: 'orchestration.dispatchCommand',
    payload: { ...base, ...payload },
  })
  switch (a.type) {
    case 'reply':
      return dispatch({
        type: 'message.dispatch',
        createdBy: 'user',
        creationSource: 'web',
        messageId: id,
        text: a.text,
        attachments: [],
        ...(a.when === 'now' && { deliveryIntent: 'steer' }),
        dispatchMode: { type: a.when === 'now' ? 'start_immediately' : 'queue_after_active' },
      })
    case 'answer':
      return dispatch({ type: 'runtime-request.respond', requestId: a.request, answers: a.answers })
    case 'decide':
      return dispatch({
        type: 'runtime-request.respond',
        requestId: a.request,
        decision: a.approve ? 'accept' : 'decline',
      })
    case 'stop':
      return dispatch({ type: 'thread.stop' })
    case 'settle':
      // T3 refuses if the thread is busy, or has a newer run than the one Relay last read.
      return dispatch({ type: 'thread.settle', ...(t.runId && { expectedLatestRunId: t.runId }) })
    case 'delegate':
      return {
        tag: 'orchestration.launchThread',
        payload: {
          commandId: id,
          threadId: id,
          creationSource: 'web',
          projectId: t.projectId,
          title: a.text.trim().split('\n')[0].slice(0, 80),
          generateTitle: true,
          ...t.launch,
          interactionMode: 'default',
          workspaceStrategy: {
            ...(t.cwd === t.repo
              ? { type: 'root' }
              : { type: 'existing_worktree', worktreePath: t.cwd, ...(t.branch && { branch: t.branch }) }),
          },
          initialMessage: { messageId: id, text: a.text, attachments: [] },
        },
      }
  }
}
/** A new chat follows its project's latest thread. A project without one borrows only the model and asks before acting. */
function start(p: Project, rows: Row[], environmentId: string): Target | undefined {
  const latest = rows.find((r) => r.projectId === p.id)
  const modelSelection = p.defaultModelSelection ?? (latest ?? rows[0])?.modelSelection
  return (
    modelSelection && {
      id: '',
      environmentId,
      projectId: p.id,
      repo: p.workspaceRoot,
      cwd: p.workspaceRoot,
      branch: '',
      launch: { modelSelection, runtimeMode: latest?.runtimeMode ?? 'approval-required' },
    }
  )
}
export class T3 implements Source {
  private origin = ''
  private environmentId = ''
  private socket?: WebSocket
  private refresh?: NodeJS.Timeout
  private sequence = 0
  changed = () => {}
  private roots?: string[]
  /** `roots` limits the list to the projects that own these checkouts. */
  constructor(private home: string, roots?: string[]) {
    this.roots = roots?.map((root) => worktrees(root)[0].path)
  }
  private async get(path: string) {
    const token = readFileSync(join(this.home, 'session'), 'utf8').trim()
    const r = await fetch(this.origin + path, {
      method: path === '/api/auth/websocket-ticket' ? 'POST' : 'GET',
      headers: { 'x-t3-orchestration-protocol': '2', authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    })
    if (!r.ok) throw Error('T3 returned ' + r.status)
    return r.json()
  }
  private async connect() {
    const { ticket } = await this.get('/api/auth/websocket-ticket')
    return new WebSocket(
      this.origin.replace('http:', 'ws:') +
        '/ws?orchestrationProtocol=2&wsTicket=' +
        encodeURIComponent(ticket),
    )
  }
  async act(t: Target, action: Action, id: string) {
    await this.call(command(t, action, id))
  }
  private async call<T>(request: {tag: string; payload: object}): Promise<T> {
    const ws = await this.connect()
    try {
      return await new Promise<T>((resolve, reject) => {
        const lost = () => reject(Error('T3 did not confirm this. Try again; it will not be sent twice.'))
        setTimeout(lost, 15000).unref()
        ws.onerror = ws.onclose = lost
        ws.onopen = () => ws.send(JSON.stringify({ _tag: 'Request', id: '1', ...request, headers: [] }))
        ws.onmessage = (e) => {
          const frame = JSON.parse(String(e.data))
          if (frame._tag !== 'Exit') return
          if (frame.exit._tag === 'Success') return resolve(frame.exit.value)
          const why = [frame.exit.cause].flat().find((c) => c?.error)?.error
          reject(new Rejected(why?.detail || why?.message || 'T3 could not do this.'))
        }
      })
    } finally {
      ws.close()
    }
  }
  /** The models T3 can start a chat with now. */
  async models(): Promise<ModelGroup[]> {
    const { providers } = await this.call<{ providers: {
      instanceId: string; displayName: string; enabled: boolean; status: string; models: { slug: string; name: string }[]
    }[] }>({ tag: 'server.getConfig', payload: {} })
    return providers
      .filter((p) => p.enabled && p.status !== 'error' && p.models.length)
      .map((p) => ({ id: p.instanceId, name: p.displayName, models: p.models.map((m) => ({ id: m.slug, name: m.name })) }))
  }
  async search(query: string, projectIds: string[]): Promise<MemoryHit[]> {
    const { matches } = await this.call<{matches: {
      threadId: string; messageId?: string; messageCreatedAt?: string; snippet: string; source: string
    }[]}>({ tag: 'orchestration.searchThreads', payload: { query, projectIds } })
    return matches.map((m) => ({
      thread: this.environmentId + '/' + m.threadId,
      kind: m.source === 'assistant' ? 'Agent message' : 'T3 message',
      title: '', text: redact(m.snippet), ref: m.messageId, at: m.messageCreatedAt,
    }))
  }
  async history(task: Task): Promise<History> {
    if (task.environmentId !== this.environmentId) throw Error('T3 environment changed.')
    const id = task.id.slice(task.environmentId.length + 1)
    // The full projection includes earlier turns and completed children missing from the active list.
    const { projection: p }: {projection: Projection} = await this.get(
      '/api/orchestration/threads/' + encodeURIComponent(id),
    )
    return historyFrom(task, p)
  }
  private async subscribe() {
    if (this.socket) return
    const ws = (this.socket = await this.connect())
    ws.onopen = () =>
      ws.send(
        JSON.stringify({
          _tag: 'Request',
          id: '1',
          tag: 'orchestration.subscribeShell',
          payload: {
            afterSequence: this.sequence,
            requestCompletionMarker: true,
            httpSnapshotFallback: true,
          },
          headers: [],
        }),
      )
    ws.onmessage = (e) => {
      try {
        const frame = JSON.parse(String(e.data))
        if (frame._tag === 'Exit') {
          ws.close()
          return
        }
        if (frame._tag !== 'Chunk') return
        ws.send(JSON.stringify({ _tag: 'Ack', requestId: '1' }))
        // Events invalidate the projection. Never apply partial patches or duplicate a decision.
        if (
          frame.values.some((x: { kind: string }) => !['cursor', 'synchronized'].includes(x.kind)) &&
          !this.refresh
        )
          this.refresh = setTimeout(() => {
            this.refresh = undefined
            this.changed()
          }, 1200)
      } catch {
        ws.close()
      }
    }
    ws.onerror = () => ws.close()
    ws.onclose = () => {
      if (this.socket === ws) {
        this.socket = undefined
        setTimeout(() => this.changed(), 2000)
      }
    }
  }
  async list() {
    const runtime = JSON.parse(readFileSync(join(homedir(), '.t3/userdata/server-runtime.json'), 'utf8'))
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(runtime.origin)) throw Error('Expected local T3')
    if (this.origin !== runtime.origin) {
      this.socket?.close()
      this.socket = undefined
      this.origin = runtime.origin
    }
    const env = await this.get('/.well-known/t3/environment')
    if (env.orchestrationProtocolVersion !== 2) throw Error('Unsupported T3 protocol')
    const { scopes } = await this.get('/api/auth/session')
    const shell = (await this.get('/api/orchestration/shell?omitIdleSubagents=1')) as {
      projects: Project[]
      threads: Row[]
      snapshotSequence: number
    }
    this.sequence = shell.snapshotSequence
    this.environmentId = env.environmentId
    const projects = sidebarProjects(shell.projects, shell.threads).filter(
      (p) => !this.roots || this.roots.includes(canonical(p.workspaceRoot)),
    )
    const index = new Map(projects.map((p) => [p.id, p]))
    const threads = shell.threads
      .filter(
        (t) =>
          !t.archivedAt &&
          !t.deletedAt &&
          index.has(t.projectId) &&
          (t.lineage?.relationshipToParent !== 'subagent' ||
            t.pendingRuntimeRequest ||
            t.status === 'running'),
      )
      .map((t) => normalize(t, index.get(t.projectId)!, env.environmentId))
      .sort((a, b) => b.updated.localeCompare(a.updated))
    const recent = shell.threads
      .filter((t) => !t.deletedAt && t.lineage?.relationshipToParent !== 'subagent')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    void this.subscribe().catch(() => {}) // A periodic snapshot also recovers a lost stream.
    return {
      projects: projects.map((p) => ({ id: p.id, name: p.title, start: start(p, recent, env.environmentId) })),
      threads,
      canAct: !!scopes?.includes('orchestration:operate'),
    }
  }
  async detail(t: Thread) {
    const id = t.id.slice(t.environmentId.length + 1)
    const { projection } = await this.get(
      '/api/orchestration/threads/' +
        encodeURIComponent(id) +
        '/bounded?deferWork=1&pruneOffWindowMessages=1',
    )
    return hydrate(t, projection)
  }
}
