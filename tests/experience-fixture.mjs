// Mocked responses for returning to Astra: 150 new records, reviewed background and 40 automated turns.
const project = 'Sample app'
const url = 'https://app.t3.codes/threads/fixture/'
export const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString()

const kinds = [
  ['objective', 'Recorded objective'], ['direction', 'Recorded work direction'], ['report', 'Worker outcome report'],
  ['failed', 'Independent check failed'], ['direction', 'Recorded work direction'], ['report', 'Worker outcome report'],
  ['passed', 'Independent check passed'], ['note', 'Recorded note'], ['note', 'Recorded note'], ['note', 'Recorded note'],
]
export const setup = 'The first success claim was scripted by the test harness. ' + 'The harness replaced only the worker’s reply. '.repeat(12) + 'It does not cover the failed check or the correction.'
const states = ['closed', 'unverified', 'unavailable', 'passed', 'failed']
/** 15 objectives with 10 new records each, and 2 reviewed records in the first. */
export function briefing(change = {}) {
  const evidence = []
  const groups = Array.from({ length: 15 }, (_, g) => {
    const sources = kinds.map(([kind, label], i) => {
      const id = g * 10 + i + 1
      evidence.push({
        id, at: ago(20000 - id * 60), project, issue: 'app-' + g, thread: 'fixture/w' + g, url: url + 'w' + g,
        text: `${label} for objective ${g}. ` + 'Mechanical detail. '.repeat(20), label, kind, reviewed: false, context: false,
      })
      return id
    })
    // Background from before the last review: a claim, and the setup that says it was staged.
    if (!g) for (const [id, label, kind, text] of [[901, 'Experiment setup', 'note', setup], [902, 'Worker outcome report', 'report', 'Worker finished\nExport passes.']]) {
      evidence.push({ id, at: ago(90000), project, issue: 'app-0', thread: 'fixture/w0', url: url + 'w0', text, label, kind, reviewed: true, context: true })
      sources.unshift(id)
    }
    // Two objectives share a title, so only the issue ID tells them apart.
    return { id: JSON.stringify(['p', ['issue', 'app-' + g]]), project, objective: 'app-' + g, isObjective: true, title: g < 2 ? 'Export range' : 'Fixture objective ' + g, sources, asks: [], verification: { state: states[g % 5] } }
  })
  return { id: '11111111-1111-4111-8111-111111111111', at: ago(1200), projects: [project], evidence, groups, partial: false, scopeChanged: false, ...change }
}

/** The owner's exchange, then 40 automated turns from before any grouping existed. */
export function history() {
  const at = (n) => ago(9000 - n * 60)
  return [
    { id: 'owner-last', role: 'user', text: 'Match the export to the documented range.', at: at(0) },
    { id: 'owner-reply', role: 'assistant', text: 'I will match it, then check it on its own.', at: at(1) },
    ...Array.from({ length: 40 }, (_, i) => [
      { id: 's' + i, role: 'system', text: `Worker activity received ${i}`, at: at(2 + i * 2) },
      { id: 'a' + i, role: 'assistant', text: `Update ${i}. The worker finished and its check passed. I recorded the result and gave out the next piece of work.`, at: at(3 + i * 2) },
    ]).flat(),
  ]
}

/** The same exchange, then 40 turns from after grouping existed. Of every five, three closed
 * their worker's report and are routine, one left it open, and one told the owner something. */
export function grouped() {
  const messages = history()
  const routine = []
  for (let i = 0; i < 40; i++) {
    const [start, reply] = messages.slice(2 + i * 2, 4 + i * 2)
    if (i % 5 === 4) { reply.text = `Check ${i} failed. I sent the worker a correction.`; continue }
    reply.text = 'Routine: update recorded.'
    const at = { issue: 'app-' + i, url: url + 'w' + i }
    if (i % 5 === 3) { start.reports = [{ id: 3 * i, text: `app-${i} worker finished. Report only, verify independently.\n${'Compared one more month. '.repeat(12)}BLOCKED: the schema for ${i} is missing.`, ...at }]; continue }
    routine.push({ messages: [start.id, reply.id], records: [
      { id: 3 * i, kind: 'report', text: `app-${i} worker finished. Report only, verify independently.`, ...at },
      { id: 3 * i + 1, kind: 'check', text: 'Range check passed for app-' + i, ...at },
      { id: 3 * i + 2, kind: 'closure', text: 'Closed app-' + i, ...at },
    ] })
  }
  return { messages, routine }
}

export const task = (id, change = {}) => ({
  id: 'fixture/' + id, environmentId: 'fixture', projectId: 'p', project, title: 'Worker ' + id, url: url + id, repo: '/r', branch: 'b', cwd: '/r',
  agent: 'fixture', model: 'm', updated: ago(60), revision: 'r1', status: 'idle', settled: false,
  pending: [{ id: 'req-' + id, request: 'req-' + id, kind: 'approval', text: 'Run the export check?', detail: 'npm run export-check' }],
  state: 'approval', headline: 'Run the export check?', brief: 'The worker is ready to check the export.', action: '', tradeoff: '',
  memory: { original: '', current: '', progress: '', decisions: [], constraints: [], risks: [], evidence: [] },
  route: 'Requires explicit approval', reason: '', since: ago(60), ...change,
})
export const ask = (change = {}) => ({
  id: 'a1', issue: 'app-3', text: 'Should the export keep the old column order for existing customers?',
  reason: 'Both orders are documented.', evidence: ['docs/export.md'], urgent: false, late: false, ...change,
})
export const late = (change = {}) => ask({ by: ago(3600), late: true, cost: 'Exports stay paused.', ...change })
export const calm = () => ({
  online: true, status: 'idle', url: url + 'astra', hasConversation: true, pending: [], summary: 'Keep the 30-day default.',
  messages: history(), asks: [], information: [], instructions: [], decisions: [], held: [], sends: [], unconfirmed: [], workers: {},
  projects: [project], feedback: 'Did Astra miss a moment to ask you? How confident or tired did you feel?', briefing: briefing(),
})
export const check = (change = {}) => ({ at: ago(4), gaps: [], incomplete: false, ...change })
export const snapshot = (tasks = []) => ({
  history: [], supervisor: 'fixture', tasks, projects: [{ id: 'p', name: project }], threads: [], online: true, canAct: true, lastSync: ago(2), model: '',
  prefs: {
    supervision: { mode: 'manual', projects: {}, sessions: {}, instructions: '' }, selected: '', excludedProjects: [], excludedThreads: [],
    priority: [], later: {}, rules: { delegate: false, review: false, always: [], reviewer: '' },
  },
})
