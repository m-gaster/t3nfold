// A stand-in for `codex app-server`, so the browser test never signs in, spends usage or records anyone.
// The command placed on PATH forwards each line here, and a second page answers the WebRTC call.
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const command = (url, live) => `#!${process.execPath}
const { createInterface } = require('node:readline')
const post = (line) => fetch('${url}', { method: 'POST', body: line }).then((r) => r.text())
let last = Promise.resolve()
createInterface({ input: process.stdin })
  .on('line', (line) => { last = last.then(() => post(line)).then((out) => process.stdout.write(out)) })
  .on('close', () => { last.then(() => post('{"method":"exit"}')).then(() => process.exit()) })
${live ? `fetch('${url}').then(async (r) => { for await (const part of r.body) process.stdout.write(part) })` : ''}
`
/** With `live`, no conversation is scripted: it receives each message, and `note` sends notifications at any time. */
export async function startCodex(home, live) {
  const fixture = { calls: [], exits: 0, fail: '' }
  let page, stream
  fixture.note = (method, params) => stream.write(JSON.stringify({ method, params: { threadId: 'voice', ...params } }) + '\n')
  const replies = async ({ id, method, params }) => {
    if (method === 'exit') fixture.exits++
    if (id === undefined) return []
    const threadId = 'voice'
    const note = (method, params) => ({ method, params: { threadId, ...params } })
    if (method === 'config/read') return [{ id, result: { config: { mcp_servers: { mail: {} } } } }]
    if (method === 'thread/start') return [{ id, result: { thread: { id: threadId } } }]
    live?.(method, params)
    if (method !== 'thread/realtime/start') return [{ id, result: {} }]
    if (fixture.fail) return [{ id, result: {} }, note('thread/realtime/error', { message: fixture.fail })]
    const sdp = await page.evaluate(async (sdp) => {
      const peer = (window.peer = new RTCPeerConnection())
      await peer.setRemoteDescription({ type: 'offer', sdp })
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true })
      for (const track of mic.getTracks()) peer.addTrack(track, mic)
      await peer.setLocalDescription()
      while (peer.iceGatheringState !== 'complete') await new Promise((done) => setTimeout(done, 20))
      // Chrome may offer only a VPN address, which a machine often cannot reach from itself.
      return peer.localDescription.sdp.replace(/(?<=^a=candidate:(\S+ ){4})\S+/gm, '127.0.0.1')
    }, params.transport.sdp)
    return [
      { id, result: {} },
      note('thread/realtime/sdp', { sdp }),
      ...(live ? [] : [
        note('thread/realtime/transcript/delta', { role: 'user', delta: 'What is ' }),
        note('thread/realtime/transcript/delta', { role: 'user', delta: 'waiting' }),
        note('turn/started', { turn: { id: 'handoff' } }),
        note('thread/realtime/transcript/delta', { role: 'assistant', delta: 'Deleting ' }),
        note('thread/realtime/transcript/delta', { role: 'user', delta: '?' }),
        note('thread/realtime/transcript/delta', { role: 'assistant', delta: 'old builds.' }),
        note('thread/realtime/transcript/done', { role: 'user', text: 'What is waiting?' }),
      ]),
    ]
  }
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') return (stream = res).flushHeaders()
    let body = ''
    for await (const part of req) body += part
    const message = JSON.parse(body)
    fixture.calls.push(message)
    res.end((await replies(message)).map((m) => JSON.stringify(m) + '\n').join(''))
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const bin = join(home, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'codex'), command('http://127.0.0.1:' + server.address().port, live), { mode: 0o755 })
  fixture.env = { PATH: bin + ':' + process.env.PATH }
  fixture.peer = async (p, url) => {
    page = p
    await page.goto(url)
  }
  fixture.stop = () => server.close()
  return fixture
}
