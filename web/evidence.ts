// What a briefing's rows say. Records count as new only if they were not reviewed before.
import type { BriefingEvidence, ChiefBriefingView } from '../src/chief-briefing.js'

type Group = ChiefBriefingView['groups'][number]
type Cell = { latest: BriefingEvidence; more: number } | undefined
export const isNew = (r: BriefingEvidence) => !r.context && !r.reviewed
export const isSetup = (r: BriefingEvidence) => r.label === 'Experiment setup'
/** Collapsed inside an open row, because it holds no check, claim, direction, setup or question. */
export const isRoutine = (r: BriefingEvidence) => r.label === 'Recorded note' && !r.openDecision

const kinds: [string, (r: BriefingEvidence) => boolean, optional?: boolean][] = [
  ['Worker’s claim', (r) => r.kind === 'report'],
  ['Independent check', (r) => r.kind === 'failed' || r.kind === 'passed'],
  ['Astra’s direction', (r) => r.label === 'Recorded work direction'],
  ['Blocker or refusal', (r) => ['blocker', 'refusal', 'interruption'].includes(r.kind), true],
  ['Closure', (r) => r.kind === 'closure'],
  ['Test setup', isSetup, true],
]
export function compare(records: BriefingEvidence[]) {
  return kinds.flatMap(([label, match, optional]) => {
    const found = records.filter(match)
    if (optional && !found.length) return []
    const cell = (some: BriefingEvidence[]): Cell => some.length ? { latest: some.at(-1)!, more: some.length - 1 } : undefined
    return [{ label, before: cell(found.filter((r) => !isNew(r))), now: cell(found.filter(isNew)) }]
  })
}
/** The record in a few words. The full text is one click away. */
export function brief(r: BriefingEvidence) {
  if (r.kind === 'failed') return 'Failed'
  if (r.kind === 'passed') {
    const revision = /, revision ([0-9a-f]{7})/.exec(r.text)?.[1]
    return 'Passed' + (revision ? ' at ' + revision : '')
  }
  const lines = r.text.split('\n').map((x) => x.trim()).filter(Boolean)
  // A finished worker's report starts with t3nfold's own line and a link.
  return (r.kind === 'closure' ? 'Recorded' : r.kind === 'report' && lines[1]) || lines[0] || r.label
}
const count = (records: BriefingEvidence[]) => (['failed', 'passed', 'closure'] as const).flatMap((kind) => {
  const n = records.filter((r) => r.kind === kind).length
  return n ? [`${n} ${kind === 'closure' && n > 1 ? 'closures' : kind}`] : []
}).join(', ')
export function checks(records: BriefingEvidence[]) {
  const [now, before] = [count(records.filter(isNew)), count(records.filter((r) => !isNew(r)))]
  return [now && `New: ${now}.`, before && `Reviewed before: ${before}.`].filter(Boolean).join(' ') || 'None in this briefing.'
}
const order = ['failed', 'unavailable', 'unverified']
/** Questions first, then work whose state is in doubt. */
export const arrange = (groups: Group[]) => {
  const rank = (g: Group) => g.asks.length ? -1 : g.isObjective && order.includes(g.verification.state) ? order.indexOf(g.verification.state) : 9
  return groups.toSorted((a, b) => rank(a) - rank(b))
}
