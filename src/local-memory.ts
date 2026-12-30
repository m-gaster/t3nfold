import type { MemoryHit } from './memory-types.js'
import type { Store } from './store.js'
import { redact } from './t3.js'
import type { Action, Decision, Task, Thread } from './types.js'

// Older decision keys may embed the request key in a policy tuple. Never expose the policy itself.
function legacyRef(key: string, thread: string): string | undefined {
  try {
    let parts = JSON.parse(key)
    if (typeof parts[0] === 'number') parts = JSON.parse(parts[1])
    if (parts[0] === thread && typeof parts[1] === 'string') return parts[1]
  } catch {
    // A legacy entry without a usable request key still has a thread and date.
  }
}

/** Searches what is already saved on this computer. Only `tasks` are in scope. Private chats are never read. */
export function localMemory(store: Store, query: string, tasks: Task[]): MemoryHit[] {
  const scope = new Map(tasks.map((t) => [t.id, t]))
  const hits: MemoryHit[] = []
  const seen = new Map<string, (string | undefined)[]>()
  const add = (hit: MemoryHit, eventId?: string) => {
    if (!hit.text.trim()) return
    const clean = { ...hit, title: redact(hit.title), text: redact(hit.text) }
    // The same words sent twice are two instructions, but an extract or record of one message is a repeat.
    const key = JSON.stringify([hit.thread, clean.text.trim().toLowerCase(), eventId])
    const refs = seen.get(key) ?? []
    if (refs.some((ref) => !ref || !hit.ref || ref === hit.ref)) return
    seen.set(key, [...refs, hit.ref])
    hits.push(clean)
  }
  const from = (t: Task) => ({ title: t.title, project: t.project, thread: t.id, url: t.url })

  for (const t of tasks) {
    const saved = store.get<Thread | null>('source/' + t.id, null)?.messages ?? []
    const messages = [...saved, ...t.memory.evidence.filter((e) => !saved.some((m) => m.id === e.id))]
    for (const m of messages)
      if (m.role === 'user')
        add({
          ...from(t),
          kind: store.get('automatic/' + m.id, false) ? 'Supervisor instruction' : 'Your instruction',
          text: m.text,
          at: m.at,
          ref: m.id,
        })
    if (
      t.memory.original &&
      t.memory.original !== t.title &&
      !messages.some((m) => m.role === 'user' && m.text.includes(t.memory.original))
    )
      add({ ...from(t), kind: 'Saved objective', text: t.memory.original })
    const extracts = [
      ...t.memory.decisions.map((text) => ({ kind: 'Decision', text })),
      ...t.memory.constraints.map((text) => ({ kind: 'Constraint', text })),
    ]
    for (const e of extracts) {
      const [question, answer] = e.text.split(' → ')
      const source = messages.findLast((m, n) =>
        answer
          ? m.role === 'user' && m.text.trim() === answer && messages[n - 1]?.text.includes(question)
          : m.text.includes(e.text.replace(/^Agent: /, '')),
      )
      add({ ...from(t), ...e, at: source?.at, ref: source?.id })
    }
  }

  for (const row of store.db.prepare('select k, entry from decisions').all()) {
    const d: Decision = JSON.parse(String(row.entry))
    const t = scope.get(d.id)
    if (!t) continue
    const ref = d.ref ?? legacyRef(String(row.k), d.id)
    add({
      ...from(t),
      title: d.title || t.title,
      kind: 'Supervisor decision',
      text: [d.action, d.reason, d.suggestion].filter(Boolean).join('\n'),
      at: d.at,
      ref,
    }, d.at)
  }

  for (const row of store.db.prepare('select entry from memory_actions').all()) {
    const hit: MemoryHit = JSON.parse(String(row.entry))
    if (!hit.thread || !scope.has(hit.thread)) continue
    if (hit.destination && !scope.has(hit.destination)) delete hit.destination
    add(hit, hit.command && hit.command !== hit.ref ? hit.command : undefined)
  }

  const prefs = store.prefs()
  add({ kind: 'Standing instruction', title: 'Standing instructions', text: prefs.supervision.instructions })
  for (const text of prefs.rules.always) add({ kind: 'Always-ask rule', title: 'Always ask me', text })

  const phrase = query.trim().toLowerCase()
  const words = phrase.split(/\s+/).filter(Boolean)
  return hits
    .flatMap((hit) => {
      const all = Object.values(hit).join('\n').toLowerCase()
      if (!words.every((w) => all.includes(w))) return []
      // Matches in the content rank above matches in a project name, link or id.
      const content = (hit.title + '\n' + hit.text).toLowerCase()
      const score = words.filter((w) => content.includes(w)).length + (content.includes(phrase) ? 1 : 0)
      return [{ hit, score }]
    })
    .sort(
      (a, b) => b.score - a.score || (Date.parse(b.hit.at ?? '') || 0) - (Date.parse(a.hit.at ?? '') || 0),
    )
    .map(({ hit }) => hit)
}

// Keep the request alongside its response before the next sync removes it from pending.
export function actionRecord(t: Task, action: Action, command: string, automatic: boolean): MemoryHit {
  const request = 'request' in action ? action.request : undefined
  const lines = request
    ? t.pending
        .filter((p) => p.request === request)
        .map((p) => {
          const prompt = p.detail || p.text
          if (action.type !== 'answer' || !p.question) return prompt
          const values = [action.answers[p.question.id] ?? []].flat()
          return [
            prompt,
            values.map((v) => p.question!.options.find((o) => o.value === v)?.label ?? v).join(', '),
          ].join('\n')
        })
    : []
  const label = action.type === 'decide' ? (action.approve ? 'Approved' : 'Rejected')
    : { answer: 'Answered', delegate: 'Delegated', reply: 'Replied', settle: 'Settled', stop: 'Stop requested' }[action.type]
  return {
    thread: t.id,
    command,
    project: t.project,
    title: redact(t.title),
    url: t.url,
    ref: request ?? (action.type === 'reply' ? command : t.memory.evidence.at(-1)?.id),
    at: new Date().toISOString(),
    kind: (automatic ? 'Supervisor' : 'You') + ' · ' + label,
    text: redact('text' in action ? action.text : lines.join('\n') || label),
    ...(action.type === 'delegate' && { destination: t.environmentId + '/' + command }),
  }
}
