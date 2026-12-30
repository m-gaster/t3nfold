// What the page may say about requests for the owner. Astra, Focus and Inbox all use this one answer.
import type { Gap } from '../src/chief.js'
import type { Task } from '../src/types.js'

export type ChiefAsk = {
  id: string
  issue?: string
  text: string
  reason: string
  evidence: string[]
  by?: string
  cost?: string
  rule?: string
  urgent?: boolean
  late?: boolean
}
/** The part of Astra's view that this reads. `down` means the page has no fresh answer. */
export type Supervision = {
  down?: boolean
  online: boolean
  status: string
  hasConversation?: boolean
  url?: string
  pending?: string[]
  asks?: ChiefAsk[]
  held?: { id: string; issue?: string; text: string; why: string }[]
  information?: ChiefAsk[]
  sends?: { text: string; refused: boolean }[]
  unconfirmed?: { text: string; sent?: boolean }[]
  workers?: Record<string, string>
  check?: { at?: string; gaps: Gap[]; incomplete: boolean; newer?: { briefing: string; count: number; at: string } }
  now?: string
  inbox?: string
}
/** The Inbox, already limited to what the owner can see. */
export type Requests = { down?: boolean; online: boolean; open: Task[]; later: Task[]; agents: number; reading: number; failed: boolean; unclear: number }

export type First =
  | { kind: 'ask'; ask: ChiefAsk }
  | { kind: 'astra'; text: string }
  | { kind: 'unsent'; text: string }
  | { kind: 'task'; task: Task; issue?: string }
export type Attention = {
  state: 'needs' | 'unknown' | 'held' | 'quiet'
  heading: string
  /** Everything that waits, in order. */
  items: First[]
  first?: First
  more: number
  /** What stands beside the heading in one line: an unconfirmed message first, then what cannot be confirmed, lost history and holds. */
  beside: string[]
  /** Each thing that cannot be confirmed now. It leaves when that thing is read again. */
  outages: string[]
  notes: string[]
  /** Astra's own line for the Inbox, when something of its own waits or is unsettled. */
  astra?: string
}

const gaps: Record<Gap, string> = {
  tracker: 'A task tracker could not be read.',
  issue: 'A tracked issue is missing from its task tracker.',
  worker: 'The state of some active work could not be confirmed.',
  conversation: 'Astra’s conversation could not be found.',
  updates: 'Astra could not be sent its latest updates.',
  delivery: 'T3 hasn’t confirmed a message or chat settlement yet. t3nfold will try again.',
}
const statuses: Record<string, string> = {
  error: 'Astra was stopped by an error.',
  stopped: 'Astra is stopped.',
  unknown: 'Astra’s status is unknown.',
  connecting: 'Astra’s conversation is still connecting.',
}
export const incomplete = 'Some recorded activity is unavailable.'
const count = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
const older = (then: string | undefined, now: string | undefined, seconds: number) =>
  !then || !now || Date.parse(now) - Date.parse(then) > seconds * 1000

export function attention(chief: Supervision | undefined, inbox: Requests | undefined): Attention {
  const items: First[] = []
  const outages: string[] = []
  const notes: string[] = []
  const held: string[] = []
  const unsettled: string[] = []
  if (chief) {
    const { check, asks = [], sends = [], unconfirmed = [], workers = {} } = chief
    items.push(...asks.filter((a) => a.urgent).map((ask) => ({ kind: 'ask' as const, ask })))
    items.push(...asks.filter((a) => a.late).map((ask) => ({ kind: 'ask' as const, ask })))
    items.push(...(chief.pending ?? []).map((text) => ({ kind: 'astra' as const, text })))
    items.push(...unconfirmed.filter((u) => u.sent === false).map(({ text }) => ({ kind: 'unsent' as const, text })))
    items.push(...sends.filter((s) => s.refused).map(({ text }) => ({ kind: 'unsent' as const, text })))
    // Astra's own request is also in the Inbox.
    items.push(...(inbox?.open ?? []).filter((t) => !(chief.pending?.length && t.url === chief.url))
      .map((task) => ({ kind: 'task' as const, task, issue: workers[task.id] })))
    items.push(...asks.filter((a) => !a.urgent && !a.late).map((ask) => ({ kind: 'ask' as const, ask })))
    if (chief.down) outages.push('t3nfold is not responding.')
    if (!chief.online) outages.push(inbox?.online ? 'Astra cannot reach T3.' : 'T3 is offline.')
    else if (chief.hasConversation && statuses[chief.status] && !check?.gaps.includes('conversation'))
      outages.push(statuses[chief.status])
    outages.push(...(check?.gaps ?? []).map((g) => gaps[g]))
    if (chief.online && older(check?.at, chief.now, 60)) outages.push('Astra’s work has not been checked in the last minute.')
    if (older(chief.inbox, chief.now, 90)) outages.push('The Inbox has not been read in the last 90 seconds.')
    for (const s of sends) if (!s.refused) unsettled.push(`Your message “${s.text}” is not confirmed yet. t3nfold is retrying it.`)
    for (const u of unconfirmed)
      if (u.sent !== false) unsettled.push(`You said “${u.text}”. It may not have reached Astra and will not be sent again.`)
    outages.push(...unsettled)
    const why = (x: string) => chief.held?.filter((h) => h.why === x).length ?? 0
    if (why('paused')) held.push(count(why('paused'), 'question') + ' on paused work')
    if (why('answered')) held.push(count(why('answered'), 'answer') + ' Astra has not recorded yet')
    if (why('review')) held.push(count(why('review'), 'choice') + ' waiting for an independent review')
    if (chief.information?.length) notes.push(count(chief.information.length, 'finding') + ' to read')
  } else outages.push('Astra’s work has not been read yet.')
  if (inbox) {
    if (!chief) items.push(...inbox.open.map((task) => ({ kind: 'task' as const, task })))
    if (inbox.down && !chief?.down) outages.push('The Inbox is not responding.')
    if (!inbox.online && chief?.online) outages.push('The Inbox could not be read.')
    if (inbox.failed) outages.push('Some conversations could not be read.')
    else if (inbox.reading) outages.push(count(inbox.reading, 'conversation') + ' still being read.')
    if (inbox.unclear) outages.push(count(inbox.unclear, 'conversation is', 'conversations are') + ' unclear. See Updates in the Inbox.')
    const waiting = inbox.later.filter((t) => t.pending.length).length
    if (waiting) held.push(count(waiting, 'request') + ' you saved for later')
    if (inbox.later.length > waiting) notes.push(count(inbox.later.length - waiting, 'conversation') + ' saved for later')
    if (inbox.agents) notes.push(count(inbox.agents, 'suggestion') + ' for agent work')
  } else outages.push('The Inbox has not been read yet.')
  const hold = held.length ? ['On hold: ' + held.join(', ') + '.'] : []
  notes.unshift(...hold)
  // Lost history is not an outage. It stays, and no heading may read as complete beside it.
  const lost = !!chief?.check?.incomplete
  if (lost) notes.unshift(incomplete)
  const state = items.length ? 'needs' : outages.length ? 'unknown' : held.length ? 'held' : 'quiet'
  const [first] = items
  const own = items.filter((x) => x.kind !== 'task')
  const open = !!chief?.held?.length || !!chief?.sends?.length || !!chief?.unconfirmed?.length
  return {
    state, items, first, astra: own.length ? count(own.length, 'request') + ' for you' : open ? 'Something is on hold or not confirmed' : undefined,
    more: Math.max(0, items.length - 1), outages, notes,
    beside: [...new Set([...unsettled, ...outages, ...(lost ? [incomplete] : []), ...hold])],
    heading: {
      needs: first?.kind === 'unsent' ? 'A message did not reach Astra' : 'Needs you',
      unknown: 'Cannot confirm requests in visible work',
      held: 'No requests to answer in visible work',
      quiet: 'No requests in visible work',
    }[state] + (lost && (state === 'held' || state === 'quiet') ? ', but its history is incomplete' : ''),
  }
}
