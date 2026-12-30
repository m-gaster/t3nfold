// A stand-in for T3's local server, so tests that press Approve or Send never reach a real agent.
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Node's client sends one masked text frame per command. A TCP read can contain part of it, or several.
export function receiveCommands(socket, handle, head = Buffer.alloc(0)) {
  let pending = Buffer.alloc(0)
  const receive = (chunk) => {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk
    while (pending.length >= 2) {
      if ((pending[0] & 15) !== 1) return socket.end()
      const short = pending[1] & 127
      const start = short === 127 ? 10 : short === 126 ? 4 : 2
      if (pending.length < start + 4) return
      const size = short === 127 ? Number(pending.readBigUInt64BE(2)) : short === 126 ? pending.readUInt16BE(2) : short
      const end = start + 4 + size
      if (pending.length < end) return
      const mask = pending.subarray(start, start + 4)
      const data = pending.subarray(start + 4, end).map((b, i) => b ^ mask[i % 4])
      pending = pending.subarray(end)
      handle(JSON.parse(data.toString()))
    }
  }
  socket.on('data', receive)
  if (head.length) receive(head)
}

const at = (n) => new Date(Date.now() - n * 60000).toISOString()
const live = { status: 'pending', responseCapability: { type: 'live' } }
const thread = (id, title, status, text, extra = {}) => ({
  row: {
    id,
    projectId: extra.projectId ?? 'p',
    title,
    status,
    updatedAt: at(extra.age ?? 5),
    latestUserAuthoredMessageAt: at(30),
    modelSelection: { instanceId: 'fixture', model: 'fixture-model' },
    runtimeMode: 'approval-required',
    providerInstanceId: 'fixture',
    latestRunId: 'run-' + id,
    itemCount: 2,
    pendingRuntimeRequest: extra.request && { id: extra.request.id, kind: extra.request.kind },
  },
  projection: {
    runs: [{ id: 'run-' + id, status }],
    messages: [
      { id: id + '1', role: 'user', createdBy: 'user', text: title, createdAt: at(30) },
      { id: id + '2', role: 'assistant', createdBy: 'agent', text, createdAt: at(5) },
    ],
    runtimeRequests: extra.request ? [{ ...extra.request, ...live }] : [],
    turnItems: extra.item ? [{ requestId: extra.request.id, ...extra.item }] : [],
  },
})
export async function startT3(home, projects = [
  { id: 'p', title: 'Sample app', workspaceRoot: '/sample' },
  { id: 'docs', title: 'Documentation', workspaceRoot: '/docs' },
]) {
  const threads = [
    thread('approve', 'Ship the CSV export', 'waiting', 'The export is ready and tests passed.', {
      age: 40,
      request: { id: 'r1', kind: 'command' },
      item: {
        prompt: 'npm test && git push origin csv-export',
        reason: 'Publishes the finished branch so it can be reviewed.',
      },
    }),
    thread('reject', 'Clean up old builds', 'waiting', 'Old builds take 4 GB.', {
      age: 30,
      request: { id: 'r2', kind: 'command' },
      item: { prompt: 'rm -rf ./old-builds' },
    }),
    thread('ask', 'Add date filters', 'waiting', 'I have one question first.', {
      age: 20,
      request: { id: 'r3', kind: 'user_input' },
      item: {
        questions: [
          {
            id: 'range',
            question: 'Which date range should open by default?',
            options: [
              { label: 'Last 30 days', description: 'Matches the monthly report' },
              { label: 'All time', description: 'Slower on large accounts' },
            ],
          },
        ],
      },
    }),
    thread('text', 'Rename the settings page', 'completed', 'Should I call it Preferences or Settings?'),
    thread('run', 'Update the import guide', 'running', 'Rewriting the second section.'),
  ]
  const history = {
    ...threads[2].projection,
    messages: [
      { id: 'early', role: 'user', createdBy: 'user', text: 'Use the monthly report as the default.', createdAt: at(60) },
      ...threads[2].projection.messages,
    ],
    turnItems: [{type: 'subagent', status: 'completed', childThreadId: 'review', title: 'Review the report',
      result: 'The monthly report covers the last 30 days.', completedAt: at(25)}],
  }
  const calls = []
  const fixture = { calls, scopes: ['orchestration:read', 'orchestration:operate'], fail: '', absent: new Set() }
  fixture.clearPending = (id) => {
    const t = threads.find((t) => t.row.id === id)
    t.row.pendingRuntimeRequest = undefined
    t.row.status = 'completed'
    t.row.updatedAt = at(0)
  }
  fixture.running = (id) => threads.find((t) => t.row.id === id).row.status === 'running'
  /** `listed` is what the thread list shows, if that differs from the turn itself. */
  fixture.runStatus = (id, status, listed = status) => {
    const { row, projection } = threads.find((t) => t.row.id === id)
    projection.runs.at(-1).status = status
    row.status = listed
    row.itemCount++
  }
  fixture.assistantReply = (id, text, phase = 'final_answer') => {
    const t = threads.find((t) => t.row.id === id)
    const messageId = id + '/answer/' + t.row.itemCount
    t.projection.messages.push({ id: messageId, role: 'assistant', createdBy: 'agent', text, createdAt: at(0), runId: t.row.latestRunId })
    t.projection.turnItems.push({ type: 'assistant_message', messageId, phase })
    fixture.runStatus(id, phase === 'commentary' ? 'running' : 'completed')
    t.row.updatedAt = at(0)
  }
  // A message that reached the thread through T3 itself, not through t3nfold.
  fixture.userMessage = (id, text, createdBy) => {
    const t = threads.find((t) => t.row.id === id)
    const message = { id: id + '/direct/' + t.row.itemCount, role: 'user', createdBy, text, createdAt: at(0) }
    t.projection.messages.push(message)
    t.row.itemCount++
    t.row.updatedAt = at(0)
    return message.id
  }
  // Sample app has the latest update, but Documentation has the latest user message.
  fixture.conflictingOrder = () => {
    for (const { row } of threads) {
      if (row.projectId === 'p') row.latestUserAuthoredMessageAt = at(60)
      else {
        row.latestUserAuthoredMessageAt = at(15)
        row.updatedAt = at(10)
      }
    }
    threads.push(thread('old', 'Tidy the sample data', 'running', 'Tidying.', { age: 25 }))
  }
  const apply = ({ tag, payload: c }) => {
    calls.push({ tag, ...c })
    if (fixture.fail === 'reject') return { message: 'This thread cannot take that right now.' }
    if (tag === 'orchestration.launchThread') {
      const t = thread(c.threadId, c.title, 'running', 'Starting.', { projectId: c.projectId })
      if (c.modelSelection) Object.assign(t.row, { modelSelection: c.modelSelection, providerInstanceId: c.modelSelection.instanceId, runtimeMode: c.runtimeMode })
      Object.assign(t.row, { worktreePath: c.workspaceStrategy?.worktreePath, branch: c.workspaceStrategy?.branch })
      if (c.initialMessage) t.projection.messages = [{
        id: c.initialMessage.messageId, role: 'user', createdBy: 'user', text: c.initialMessage.text, createdAt: at(0), runId: t.row.latestRunId,
      }]
      threads.push(t)
      return
    }
    const t = threads.find((t) => t.row.id === c.threadId)
    if (!t) return { message: 'Unknown thread' }
    if (c.type === 'thread.settle') {
      if (c.expectedLatestRunId && c.expectedLatestRunId !== t.row.latestRunId)
        return { message: 'The thread received another run before settlement.' }
      if (t.row.pendingRuntimeRequest)
        return { message: 'Thread ' + c.threadId + ' is waiting on an approval or question. Answer it before settling.' }
      if (t.row.status === 'running')
        return { message: 'Thread ' + c.threadId + ' is still running. Stop it before settling.' }
      t.row.settledOverride = 'settled'
      t.row.updatedAt = at(0)
      return
    }
    if (c.type === 'message.dispatch') {
      t.row.settledOverride = undefined
      if (t.row.status !== 'running') {
        t.row.latestRunId = 'run-' + c.messageId
        t.projection.runs.push({ id: t.row.latestRunId })
      }
      t.projection.messages.push({
        id: c.messageId,
        role: 'user',
        createdBy: 'user',
        text: c.text,
        createdAt: at(0),
        runId: t.row.latestRunId,
      })
    }
    if (c.type === 'runtime-request.respond') {
      if (t.row.pendingRuntimeRequest?.id !== c.requestId) return { message: 'Not pending' }
      t.row.pendingRuntimeRequest = undefined
      t.projection.runtimeRequests = []
    }
    t.row.status = t.projection.runs.at(-1).status = c.type === 'thread.stop' ? 'interrupted' : 'running'
    t.row.updatedAt = at(0)
    t.row.itemCount++
  }
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname
    const id = path.match(/threads\/([^/]+)(?:\/bounded)?$/)?.[1]
    const body = {
      '/.well-known/t3/environment': { orchestrationProtocolVersion: 2, environmentId: 'fixture' },
      '/api/auth/session': { scopes: fixture.scopes },
      '/api/auth/websocket-ticket': { ticket: 'fixture' },
      '/api/orchestration/shell': {
        snapshotSequence: 1,
        projects,
        threads: threads.map((t) => t.row).filter((row) => !fixture.absent.has(row.id)),
      },
    }[path] ?? (path.endsWith('/threads/ask') ? {projection: history} : id && { projection: threads.find((t) => t.row.id === id).projection })
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body ?? null))
  })
  const sockets = new Set()
  server.on('upgrade', (req, socket, head) => {
    sockets.add(socket)
    socket.on('error', () => {}).on('close', () => sockets.delete(socket))
    const accept = createHash('sha1')
      .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64')
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    )
    const send = (value) => {
      const data = Buffer.from(JSON.stringify(value)) // every reply here is under 64 KB
      const head = data.length < 126 ? [0x81, data.length] : [0x81, 126, data.length >> 8, data.length & 255]
      socket.write(Buffer.concat([Buffer.from(head), data]))
    }
    receiveCommands(socket, (request) => {
      if (request._tag !== 'Request' || request.tag === 'orchestration.subscribeShell') return
      if (request.tag === 'orchestration.searchThreads') {
        const matches = history.messages.filter((m) => m.text.toLowerCase().includes(request.payload.query.toLowerCase()))
          .map((m) => ({threadId:'ask', projectId:'p', messageId:m.id, messageCreatedAt:m.createdAt, source:m.role, snippet:m.text}))
        return send({_tag:'Exit', requestId:request.id, exit:{_tag:'Success', value:{matches}}})
      }
      if (request.tag === 'server.getConfig')
        return send({ _tag: 'Exit', requestId: request.id, exit: { _tag: 'Success', value: { providers: [
          { instanceId: 'fixture', displayName: 'Fixture', enabled: true, status: 'ready', models: [
            { slug: 'fixture-model', name: 'Fixture One' }, { slug: 'fixture-two', name: 'Fixture Two' }] },
          { instanceId: 'off', displayName: 'Off', enabled: false, status: 'disabled', models: [{ slug: 'off', name: 'Off' }] },
        ] } } })
      if (fixture.fail === 'lose') return socket.destroy() // before it takes effect
      const error = apply(request)
      if (fixture.fail === 'drop') return socket.destroy()
      send({
        _tag: 'Exit',
        requestId: request.id,
        exit: error
          ? { _tag: 'Failure', cause: [{ _tag: 'Fail', error }] }
          : { _tag: 'Success', value: { sequence: 2 } },
      })
    }, head)
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  mkdirSync(join(home, '.t3/userdata'), { recursive: true })
  writeFileSync(
    join(home, '.t3/userdata/server-runtime.json'),
    JSON.stringify({ origin: 'http://127.0.0.1:' + server.address().port }),
  )
  fixture.stop = () => {
    for (const s of sockets) s.destroy()
    server.close()
  }
  return fixture
}
