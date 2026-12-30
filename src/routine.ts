// Which automated turns the page may group. Anything unclear stays in full.
import type { Message } from './types.js'

/** Astra's whole reply when an automated update leaves nothing to tell the owner. */
export const routineLine = 'Routine: update recorded.'
export type Work = { id: number; kind: 'assignment' | 'follow-up' | 'report' | 'check' | 'closure'; issue?: string; text: string; url?: string }
export type RoutineTurn = { messages: string[]; records: Work[] }

/**
 * `automated` tells whether the service sent this exact message. `work` returns what was recorded between two messages,
 * or undefined if any of it is not routine or cannot be checked.
 */
export function routineTurns(
  messages: Message[],
  automated: (start: Message) => boolean,
  work: (start: Message, next: Message) => Work[] | undefined,
) {
  const starts = messages.flatMap((m, i) => (m.role === 'user' ? [i] : []))
  // shortcut: with no owner message in the loaded history nothing is grouped, until the ledger records which were answered.
  let waiting = true
  return starts.flatMap((at, n): RoutineTurn[] => {
    const start = messages[at]
    const next = messages[starts[n + 1]]
    const replies = messages.slice(at + 1, starts[n + 1])
    // Without run IDs on both sides, a later message may have joined the same turn.
    const finished = !!next && !!start.run && !!next.run && next.run !== start.run && replies.length > 0 &&
      replies.every((m) => m.role === 'assistant' && m.run === start.run)
    if (!automated(start)) {
      waiting = !finished || !replies.some((m) => !m.interim && m.text.trim())
      return []
    }
    if (waiting || !finished || replies.length !== 1 || replies[0].interim || replies[0].text.trim() !== routineLine) return []
    const records = work(start, next)
    return records?.length ? [{ messages: [start.id, replies[0].id], records }] : []
  })
}
