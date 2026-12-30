// Feasibility study: spoken conversation tested only with audio files. No microphone, speaker or sign-in.
//
// Run from the repository root, with a small fixed environment:
//   npm run build
//   env -i PATH="$PATH" HOME="$HOME" USER="$USER" TMPDIR=/private/tmp LANG=en_US.UTF-8 \
//     node --experimental-sqlite studies/voice-files.mjs /private/tmp/voice-files-out
// Needs macOS, ffmpeg, Playwright's Chromium, and T3 Code (Beta) with its English speech model downloaded.
//
// Real: Chrome's microphone path fed from a file, web/voice.ts, /api/voice, src/voice.ts, WebRTC audio both ways,
//       speech recognition (Parakeet), speech detection (Silero) and macOS speech written by `say -o`.
// Stand-ins: the `codex` command, Astra, T3, and the step that hands final words to Astra, which t3nfold lacks.
//
// What a pass does not show:
// - Interruption in the product. The far-end stand-in detects speech and calls its own hush(). src/voice.ts leaves
//   interruption to OpenAI's voice service, which is not used here.
// - Echo. The reply never feeds back into the microphone file, so a reply interrupting itself is untested.
// - Delivery to Astra. Nothing calls the real /api/chief. A small local server copies only its repeated-ID rule.
// - Repeated final words. Each final event gets a new UUID. Sending one request twice is accepted once, but the same
//   final event arriving twice would get two UUIDs and be accepted twice. No run produces that case.
// - A stable setup. Recognition uses private files inside the T3 Code app and its data folder, with no supported
//   interface. An app update can break this script.
import { chromium } from 'playwright'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as createSocket } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { startT3 } from '../tests/t3-fixture.mjs'

const RATE = 16000, FRAME = 512 // Silero scores 32 ms frames
const home = mkdtempSync(join(tmpdir(), 't3nfold-voice-files-'))
const out = resolve(process.argv[2] ?? join(home, 'out'))
mkdirSync(out, { recursive: true })
const t0 = performance.now()
const ms = () => Math.round(performance.now() - t0)
const log = []
const note = (event, extra = {}) => log.push({ ms: ms(), event, ...extra })
const listen = async (server) => (await once(server.listen(0, '127.0.0.1'), 'listening'), server.address().port)
const wait = (n) => new Promise((done) => setTimeout(done, n))
const until = async (what, test, limit = 60000) => {
  for (const end = Date.now() + limit; !test(); await wait(20)) if (Date.now() > end) throw Error('Timed out: ' + what)
}

// --- Offline recognition: private files of the installed T3 Code, only read. An app update can move or change them.
async function recognizer() {
  const app = process.env.T3_RESOURCES ?? '/Applications/T3 Code (Beta).app/Contents/Resources'
  const models = join(homedir(), '.t3/userdata/speech/models')
  const file = openSync(join(app, 'app.asar'), 'r')
  const read = (size, at) => { const b = Buffer.alloc(size); readSync(file, b, 0, size, at); return b }
  const head = read(16, 0)
  const root = JSON.parse(read(head.readUInt32LE(12), 16)).files.node_modules.files
  const unpack = (node, to) => {
    for (const [name, v] of Object.entries(node.files)) {
      if (v.files) unpack(v, join(to, name))
      else if (v.offset) {
        mkdirSync(to, { recursive: true })
        writeFileSync(join(to, name), read(v.size, 8 + head.readUInt32LE(4) + Number(v.offset)))
      }
    }
  }
  const modules = join(home, 'asr/node_modules')
  for (const name of ['transcribe-cpp', 'koffi']) unpack(root[name], join(modules, name))
  for (const name of ['@transcribe-cpp', '@koromix']) symlinkSync(join(app, 'app.asar.unpacked/node_modules', name), join(modules, name))
  closeSync(file)
  const { TranscribeModel } = await import(pathToFileURL(join(modules, 'transcribe-cpp/dist/index.js')))
  const speech = await TranscribeModel.load(join(models, 'parakeet-unified-en-0.6b-Q8_0.gguf'))
  const vad = await TranscribeModel.load(join(models, 'silero-vad-v6.2-F32.gguf'), { backend: 'cpu' })
  return { session: speech.createSession({ nThreads: 4 }), vad: vad.createVadSession({ nThreads: 1 }) }
}

// --- Audio files
const samples = (path, channel = 0) => {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-af', `pan=mono|c0=c${channel}`, '-ar', String(RATE), '-f', 'f32le', '-'], { maxBuffer: 1 << 28 })
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length))
}
let spoken = 0
const say = (words, voice) => {
  const path = join(out, `say-${++spoken}.wav`)
  execFileSync('say', ['-v', voice, '-o', path, '--data-format=LEI16@48000', words]) // -o writes the file and plays nothing
  return path
}
const wav = (path, data) => {
  const b = Buffer.alloc(44 + data.length * 2)
  b.write('RIFF'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28)
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(data.length * 2, 40)
  data.forEach((x, i) => b.writeInt16LE(Math.max(-1, Math.min(1, x)) * 32767, 44 + i * 2))
  writeFileSync(path, b)
}
/** Sounding stretches in seconds. Pauses up to `gap` seconds stay inside one stretch. */
const stretches = (data, gap) => {
  const found = []
  for (let i = 0; i + 160 <= data.length; i += 160) {
    if (Math.sqrt(data.subarray(i, i + 160).reduce((sum, x) => sum + x * x, 0) / 160) < 0.004) continue
    const at = i / RATE, last = found.at(-1)
    if (last && at - last[1] <= gap) last[1] = at + 0.01
    else found.push([at, at + 0.01])
  }
  return found
}

// --- The conversation. All of it is invented.
const QUESTIONS = ['What is waiting for my decision?', 'Stop. What is the risk?']
const REPLIES = [
  'One decision is waiting. The sample build wants to delete an old folder called blue harbor. It is paused until you answer. ' +
    'The folder holds three invented files. Nothing else needs you today. The closing word is pineapple.',
  'The risk is losing three invented files. The closing word is marmalade.',
]
const plain = (s) => s.toLowerCase().replace(/[^a-z ]/g, '')
const [first, second] = QUESTIONS.map((q) => samples(say(q, 'Samantha')))
const silence = (seconds) => new Float32Array(seconds * RATE)
const parts = [silence(3), first, silence(6), second, silence(12)]
const mic = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
parts.reduce((at, p) => (mic.set(p, at), at + p.length), 0)
wav(join(out, 'microphone.wav'), mic)

const { session, vad } = await recognizer()
note('models ready')

// --- Astra stand-in. It is not /api/chief. It copies one rule: a repeated command UUID is accepted once.
const astra = { requests: [], accepted: new Map() }
const astraServer = createServer(async (req, res) => {
  if (req.method === 'GET') return res.setHeader('content-type', 'text/html').end('<title>Voice stand-in</title>') // a local page for the far end
  let body = ''
  for await (const part of req) body += part
  const { text, command } = JSON.parse(body)
  astra.requests.push({ text, command })
  if (!astra.accepted.has(command)) {
    astra.accepted.set(command, text)
    note('Astra received', { text })
    void reply(astra.accepted.size - 1)
  }
  res.end('{}')
})
const astraUrl = 'http://127.0.0.1:' + (await listen(astraServer))

// --- Codex stand-in. A command on PATH joins src/voice.ts to this process, so events can arrive at any time.
let codex, peer, product
const calls = []
const emit = (method, params) => codex.write(JSON.stringify({ method, params: { threadId: 'voice', ...params } }) + '\n')
const codexServer = createSocket((socket) => {
  codex = socket.on('error', () => {})
  let rest = ''
  socket.on('data', async (data) => {
    const lines = (rest + data).split('\n')
    rest = lines.pop()
    for (const line of lines) {
      const { id, method, params } = JSON.parse(line)
      calls.push(method)
      if (id === undefined) continue
      const result = { 'config/read': { config: {} }, 'thread/start': { thread: { id: 'voice' } } }[method] ?? {}
      socket.write(JSON.stringify({ id, result }) + '\n')
      if (method === 'thread/realtime/start')
        emit('thread/realtime/sdp', { sdp: await peer.evaluate((sdp) => answer(sdp), params.transport.sdp) })
    }
  })
})
const bin = join(home, 'bin')
mkdirSync(bin)
writeFileSync(join(bin, 'codex'), `#!${process.execPath}
const s = require('node:net').connect(${await listen(codexServer)}, '127.0.0.1')
process.stdin.pipe(s); s.pipe(process.stdout)\n`, { mode: 0o755 })
// Beads must stay untouched, so any call fails and leaves a trace.
writeFileSync(join(bin, 'bd'), `#!/bin/sh\necho "$@" >> '${home}/bd-calls'\nexit 1\n`, { mode: 0o755 })

let playing = false
async function reply(n) {
  const path = say(REPLIES[n], 'Daniel')
  playing = true
  note('reply starts', { n })
  await peer.evaluate((data) => play(data), readFileSync(path).toString('base64'))
  playing = false
  note('reply source ended', { n })
}

// --- Recognition of what arrived over WebRTC. Partial words go to the page. Only final words reach Astra.
let turn, recent = [], over = 0, under = 0, queue = Promise.resolve(), partials = 0
const hear = (data) => (queue = queue.then(() => frame(new Float32Array(new Uint8Array(Buffer.from(data, 'base64')).buffer))))
async function frame(pcm) {
  const { probs: [speech] } = await vad.streamFeed(pcm)
  over = speech > 0.5 ? over + 1 : 0
  under = speech < 0.35 ? under + 1 : 0
  recent = [...recent, pcm].slice(-12)
  if (!turn) {
    if (over < 3) return // 96 ms of speech starts a turn
    note('speech detected', { whileReplying: playing })
    if (playing) await peer.evaluate(() => hush()) // the stand-in interrupts itself; the product has no such step
    turn = { stream: await session.stream({ timestamps: 'none' }), shown: '' }
    for (const p of recent) await turn.stream.feed(p)
    return
  }
  await turn.stream.feed(pcm)
  const { committed } = turn.stream.text
  if (committed.length > turn.shown.length) {
    partials++
    emit('thread/realtime/transcript/delta', { role: 'user', delta: committed.slice(turn.shown.length) })
    turn.shown = committed
  }
  if (under < 22) return // 704 ms of quiet ends it
  await turn.stream.finalize()
  const text = turn.stream.text.full.trim()
  turn.stream.reset()
  turn = undefined
  note('final words', { text })
  if (text) emit('thread/realtime/transcript/done', { role: 'user', text })
}

// --- Browser pages
const peerPage = () => {
  const audio = new AudioContext({ sampleRate: 16000 })
  const voice = new AudioContext()
  const line = voice.createMediaStreamDestination()
  let source
  window.answer = async (sdp) => {
    await audio.audioWorklet.addModule(URL.createObjectURL(new Blob([`registerProcessor('tap', class extends AudioWorkletProcessor {
      all = new Float32Array(512); n = 0
      process([[input]]) {
        if (input) { this.all.set(input, this.n); this.n += input.length }
        if (this.n === 512) { this.port.postMessage(this.all); this.n = 0 }
        return true
      }
    })`], { type: 'text/javascript' })))
    const link = (window.link = new RTCPeerConnection())
    link.ontrack = (e) => {
      const sink = (window.sink = new Audio()) // Chrome feeds Web Audio only when an element also holds the stream
      sink.muted = true
      sink.srcObject = e.streams[0]
      const tap = new AudioWorkletNode(audio, 'tap')
      tap.port.onmessage = ({ data }) => window.hear(btoa(String.fromCharCode(...new Uint8Array(data.buffer))))
      audio.createMediaStreamSource(e.streams[0]).connect(tap)
    }
    await link.setRemoteDescription({ type: 'offer', sdp })
    link.addTrack(line.stream.getTracks()[0], line.stream)
    await link.setLocalDescription()
    while (link.iceGatheringState !== 'complete') await new Promise((done) => setTimeout(done, 20))
    return link.localDescription.sdp.replace(/(?<=^a=candidate:(\S+ ){4})\S+/gm, '127.0.0.1')
  }
  window.play = async (data) => {
    source = voice.createBufferSource()
    source.buffer = await voice.decodeAudioData(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer)
    source.connect(line)
    source.start()
    await new Promise((done) => (source.onended = done))
  }
  window.hush = () => source.stop()
}
/** Records the page's microphone and the reply it receives, on one clock, and passes final words to Astra. */
const productPage = () => {
  const media = navigator.mediaDevices, open = media.getUserMedia.bind(media)
  let audio, merge, recorder
  const chunks = []
  const add = (stream, channel) => audio.createMediaStreamSource(stream).connect(merge, 0, channel)
  media.getUserMedia = async (want) => {
    const stream = await open(want)
    audio = new AudioContext()
    merge = audio.createChannelMerger(2)
    const both = audio.createMediaStreamDestination()
    merge.connect(both)
    add(stream, 0)
    recorder = new MediaRecorder(both.stream, { audioBitsPerSecond: 256000 })
    recorder.ondataavailable = (e) => chunks.push(e.data)
    recorder.start()
    window.device = stream.getTracks()[0].label
    return stream
  }
  window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(...args) {
      super(...args)
      this.addEventListener('track', (e) => add(e.streams[0], 1))
    }
  }
  window.recording = async () => {
    const ended = new Promise((done) => (recorder.onstop = done))
    recorder.stop()
    await ended
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer())
    let text = ''
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return btoa(text)
  }
  const get = window.fetch
  window.fetch = async (...args) => {
    const res = await get(...args)
    if (args[0] !== '/api/voice') return res
    const [mine, theirs] = res.body.tee()
    void (async () => {
      let rest = ''
      for await (const part of mine.pipeThrough(new TextDecoderStream())) {
        const lines = (rest + part).split('\n')
        rest = lines.pop()
        for (const line of lines.map((l) => JSON.parse(l))) if (line.role === 'user' && 'text' in line) window.final(line.text)
      }
    })().catch(() => {}) // ending the conversation aborts this copy too
    return new Response(theirs, res)
  }
}
// The missing delivery step. The UUID belongs to this call, so its two requests count once.
// Two final events with the same words would count twice.
const final = async (text) => {
  const body = JSON.stringify({ text, command: randomUUID() })
  for (let n = 0; n < 2; n++) await fetch(astraUrl, { method: 'POST', body })
}

let server, browser, t3
try {
  writeFileSync(join(home, 'session'), 'fixture')
  t3 = await startT3(home)
  const spare = createServer()
  const port = String(await listen(spare)) // other sessions run tests on fixed ports
  spare.close()
  server = spawn(process.execPath, ['--experimental-sqlite', 'build/src/server.js'], {
    // Nothing else is inherited: a T3NFOLD_ROOTS from the caller would hide the sample tasks.
    env: { PATH: bin + ':' + process.env.PATH, TMPDIR: tmpdir(), LANG: 'en_US.UTF-8', HOME: home, RELAY_HOME: home, RELAY_PORT: port, RELAY_MODEL: '', RELAY_SUPERVISOR: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw Error('t3nfold exited') })])
  browser = await chromium.launch({
    args: [
      '--mute-audio',
      '--disable-audio-output', // muting alone still opens the output device
      '--autoplay-policy=no-user-gesture-required',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${join(out, 'microphone.wav')}%noloop`,
      '--disable-features=WebRtcHideLocalIpsWithMdns',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  peer = await browser.newPage()
  await peer.goto(astraUrl)
  await peer.exposeFunction('hear', hear)
  await peer.evaluate(peerPage)
  product = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  const errors = [], hosts = new Set()
  product.on('pageerror', (e) => errors.push(e.message))
  product.on('request', (r) => hosts.add(new URL(r.url()).hostname))
  await product.exposeFunction('final', final)
  await product.addInitScript(productPage)
  await product.goto('http://127.0.0.1:' + port)
  await product.locator('main h1', { hasText: 'push csv-export' }).waitFor()
  await product.keyboard.press('v')
  await product.getByRole('button', { name: 'Talk with Codex' }).click()
  await product.getByText('Codex is listening').waitFor({ timeout: 20000 })
  note('connected')
  await until('the second reply', () => log.some((l) => l.event === 'reply source ended' && l.n === 1))
  await wait(2000) // room for a late or repeated final
  await queue
  const transcript = await product.locator('#vSaid').innerText()
  await product.screenshot({ path: join(out, 'page.png') })
  const device = await product.evaluate(() => window.device)
  writeFileSync(join(out, 'both.webm'), Buffer.from(await product.evaluate(() => recording()), 'base64'))
  await product.getByRole('button', { name: 'End conversation' }).click()
  await product.getByText('Conversation ended').waitFor()
  await until('Codex to close', () => codex.destroyed || codex.readableEnded, 5000)

  // --- Measurement, from the recording rather than from event times
  const user = stretches(samples(join(out, 'both.webm'), 0), 0.8)
  const answerAudio = samples(join(out, 'both.webm'), 1)
  const answers = stretches(answerAudio, 1.2)
  assert.equal(user.length, 2, 'microphone turns: ' + JSON.stringify(user))
  assert.equal(answers.length, 2, 'spoken replies: ' + JSON.stringify(answers))
  const heardBack = []
  for (const [n, [a, b]] of answers.entries()) {
    const clip = answerAudio.slice(Math.max(0, a - 0.2) * RATE, (b + 0.3) * RATE)
    wav(join(out, `reply-${n + 1}-received.wav`), clip)
    heardBack.push((await session.run(clip, { timestamps: 'none' })).text.trim())
  }
  const seconds = (x) => Math.round(x * 100) / 100
  const full = REPLIES.map((_, n) => { const s = stretches(samples(join(out, `say-${n + 3}.wav`)), 1.2); return s.at(-1)[1] - s[0][0] })
  const result = {
    microphone: device,
    recognized: [...astra.accepted.values()],
    partialUpdates: partials,
    requestsToAstra: astra.requests.length,
    acceptedByAstra: astra.accepted.size,
    replyDelaySeconds: answers.map(([a], n) => seconds(a - user[n][1])),
    interruptionToSilenceSeconds: seconds(answers[0][1] - user[1][0]),
    replySecondsHeardOfFull: answers.map(([a, b], n) => `${seconds(b - a)} of ${seconds(full[n])}`),
    repliesHeardBack: heardBack,
    pageHosts: [...hosts],
    trackerCalls: existsSync(join(home, 'bd-calls')) ? readFileSync(join(home, 'bd-calls'), 'utf8').trim().split('\n').length : 0,
    t3Commands: t3.calls.length,
  }
  writeFileSync(join(out, 'result.json'), JSON.stringify({ result, log, transcript }, null, 2))
  console.log(JSON.stringify(result, null, 2))

  assert.deepEqual(result.recognized.map(plain), QUESTIONS.map(plain))
  assert.equal(astra.requests.length, 4)
  assert.ok(answers[0][1] > user[1][0] && result.interruptionToSilenceSeconds < 1, 'the reply did not stop promptly')
  assert.ok(!/pineapple/i.test(heardBack[0]) && /one decision is waiting/i.test(heardBack[0]))
  assert.equal(plain(heardBack[1]), plain(REPLIES[1]))
  assert.deepEqual([...hosts], ['127.0.0.1'])
  assert.equal(t3.calls.length, 0)
  assert.deepEqual(errors, [])
  console.log('PASS')
} catch (e) {
  console.error(JSON.stringify(log, null, 1))
  throw e
} finally {
  await browser?.close()
  server?.kill()
  t3?.stop()
  codexServer.close()
  astraServer.close()
  if (!out.startsWith(home)) rmSync(home, { recursive: true, force: true })
  else console.log('Files: ' + out)
}
process.exit() // the speech engine keeps threads open
