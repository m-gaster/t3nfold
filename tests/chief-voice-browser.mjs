// A spoken conversation with Astra through the real page, service, WebRTC, command socket and Beads.
// Stand-ins: T3, scripted replies for Astra and the worker, and Codex with its voice model. The command calls those
// scripts make are real. The stand-in voice says each line word by word, and an echo returns its words as the owner's.
// No microphone, speaker, OpenAI account or allowance is used.
// Run: npm run build && node --experimental-sqlite tests/chief-voice-browser.mjs. Set RELAY_SHOTS to keep screenshots.
import { chromium } from 'playwright'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
import { startCodex } from './codex-fixture.mjs'
import { startT3 } from './t3-fixture.mjs'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'cv-')))
const [repo, work] = [join(home, 'project'), join(home, 'work')]
mkdirSync(repo)
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=F', '-c', 'user.email=f@example.test', ...args], { cwd })
git(repo, 'init', '-q', '--initial-branch=main')
writeFileSync(join(repo, 'filter.txt'), 'broken\n')
writeFileSync(join(repo, '.gitignore'), 'build\n')
git(repo, 'add', '.')
git(repo, 'commit', '-qm', 'Sample')
git(repo, 'worktree', 'add', '-q', '-b', 'work', work)
symlinkSync(resolve('build'), join(repo, 'build'))
writeFileSync(join(home, 'session'), 'fixture')
const t3 = await startT3(home, [{ id: 'p', title: 'Sample app', workspaceRoot: repo }])
// Checks launched by the live service inherit its RELAY_PORT. Use only the test override.
const port = process.env.RELAY_TEST_PORT || '4195'
const serve = async () => {
  const child = spawn(process.execPath, ['--experimental-sqlite', resolve('build/src/server.js')], {
    cwd: repo,
    env: {
      ...process.env, ...codex.env, HOME: home, RELAY_HOME: home, RELAY_PORT: port, RELAY_MODEL: '', T3NFOLD_ROOTS: repo,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(([code]) => { throw Error(`Voice test server exited before listening on ${port} (code ${code})`) }),
  ])
  return child
}
let server
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const until = async (what, test, limit = 40000) => {
  for (const end = Date.now() + limit; ; await wait(50)) {
    const found = await test()
    if (found) return found
    if (Date.now() > end) throw Error('Timed out: ' + what + '\n' + JSON.stringify(await events(), null, 1).slice(-3000))
  }
}
const astra = async (request) =>
  JSON.parse((await promisify(execFile)(process.execPath, [
    resolve('build/src/chief-tool.js'), join(home, 'chief.sock'), JSON.stringify(request),
  ])).stdout)
const typed = async () => {
  const { generation, ownerMessages } = await astra({ op: 'status' })
  return { generation, owner: [ownerMessages.at(-1).owner], reason: 'The owner typed this request' }
}
let echoing = false, improvise = ''
const words = (role, text, pace) => text.split(/(?= )/).reduce(async (before, delta) => {
  await before
  await wait(pace)
  codex.note('thread/realtime/transcript/delta', { role, delta })
}, Promise.resolve())
let mouth = Promise.resolve()
const codex = await startCodex(home, (method, params) => {
  if (method !== 'thread/realtime/appendSpeech') return
  const line = params.text.replace(/<\/?read>/g, '')
  const said = improvise || line
  improvise = ''
  mouth = mouth.then(() => Promise.all([words('assistant', ' ' + said, 250), echoing && wait(300).then(() => words('user', ' ' + line, 250))])).catch(() => {})
})
/** Replaces the microphone, and keeps the voice's audio element and every event the service sends. */
const synthetic = () => {
  navigator.mediaDevices.getUserMedia = async () => (window.mic = new AudioContext().createMediaStreamDestination().stream)
  const { Audio } = window
  window.Audio = function () { return (window.voice = new Audio()) }
  // Every tone, with whether the microphone was still on.
  window.tones = []
  const start = OscillatorNode.prototype.start
  OscillatorNode.prototype.start = function (...args) {
    window.tones.push([this.frequency.value, window.mic.getTracks()[0].readyState])
    return start.apply(this, args)
  }
  window.events = []
  const { fetch } = window
  window.fetch = async (path, init) => {
    const res = await fetch(path, init)
    if (path === '/api/chief/voice' && init.body.includes('"sdp"'))
      void (async () => {
        let rest = ''
        for await (const part of res.clone().body.pipeThrough(new TextDecoderStream())) {
          const lines = (rest + part).split('\n')
          rest = lines.pop()
          for (const line of lines) {
            window.events.push({ ms: Math.round(performance.now()), ...JSON.parse(line) })
          }
        }
      })().catch(() => {})
    return res
  }
}
let browser, page
const events = async () => (page ? page.evaluate(() => window.events) : [])
const spokenLines = async () => (await events()).flatMap((e) => (e.say ? [e.say.text] : []))
const hears = (what, pattern) => until('hearing ' + what, async () => (await spokenLines()).some((s) => pattern.test(s)))
const silent = async () => {
  for (let last = -1, since = Date.now(); Date.now() - since < 6000; await wait(100)) {
    const { length } = await events()
    if (length !== last) [last, since] = [length, Date.now()]
  }
}
try {
  server = await serve()
  browser = await chromium.launch({ args: ['--mute-audio', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] })
  await codex.peer(await browser.newPage(), `http://127.0.0.1:${port}/lake.png`)
  page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(synthetic)
  const shot = async (name) => process.env.RELAY_SHOTS && page.screenshot({ path: join(process.env.RELAY_SHOTS, name + '.png') })
  const panel = page.getByRole('main', { name: 'Astra' })
  const open = async () => {
    await page.goto('http://127.0.0.1:' + port)
    await panel.getByLabel('Message to Astra').waitFor()
  }
  const type = async (text) => {
    await panel.getByLabel('Message to Astra').fill(text)
    await panel.getByRole('button', { name: 'Send' }).click()
    await panel.locator('.chief-user', { hasText: text }).waitFor()
  }
  const talk = async () => {
    await panel.getByRole('button', { name: 'Talk', exact: true }).click()
    await hears('the start', /Astra is listening/)
  }
  /** Speaks, and returns what Astra received. */
  const say = async (text, pattern) => {
    const before = t3.calls.length
    await words('user', ' ' + text, 60)
    if (!pattern) return
    return until('Astra receiving: ' + text, () => t3.calls.slice(before).find((c) => pattern.test(c.text ?? '')))
  }
  const toAstra = () => t3.calls.filter((c) => c.threadId === leader && c.type === 'message.dispatch')
  const heardByAstra = () => toAstra().filter((c) => /\nHeard: |one informational briefing/.test(c.text)).length
  const reply = async (text) => {
    t3.assistantReply(leader, text)
    await astra({ op: 'status' }) // makes the service read T3 now instead of at its next check
  }

  await open()
  await type('Fix the date filter in the export. Work in the work checkout. Update the import guide too.')
  const leader = t3.calls.find((c) => c.tag === 'orchestration.launchThread').threadId
  const create = async (title) => astra({ op: 'create', title, text: title, acceptance: 'The check passes', next: 'Assign', ...(await typed()) })
  const issue = await create('Fix the export date filter')
  await reply('Both are tracked. I am ready.')

  // 1. A briefing, asked for and heard aloud.
  await talk()
  const briefing = await say('Give me a briefing.', /one informational briefing/)
  assert.match(briefing.text, /listening, not reading/)
  await reply('One objective is open: the **export date filter**. It is recorded but not started, so nothing is verified. ' +
    'The import guide was also requested in your typed message this morning. Nothing needs a decision from you today.')
  await hears('the briefing', /It is recorded but not started/)

  // 2. Interrupting for evidence stops the reading, and Astra learns where.
  await wait(700)
  const asked = await say("What's the evidence?", /Heard: What's the evidence\?/i)
  assert.match(asked.text, /cannot be cited as authority/)
  assert.match(asked.text, /interrupted you.*It is recorded but not started/)
  const all = await events()
  const speech = all.findLast((e) => e.hush), final = all.findLast((e) => e.heard?.state === 'sending')
  assert.ok(speech.ms < final.ms, 'the reading stops before the words are known')
  const ref = briefing.messageId
  const { groups } = await astra({ op: 'briefing', ref })
  const source = groups.flatMap((g) => g.sourceIds)[0]
  assert.ok((await astra({ op: 'briefing', ref, source })).text)
  await reply('The evidence is the tracker record from today. It has no check receipt yet.')
  await hears('the evidence', /no check receipt/)
  assert.ok(!(await spokenLines()).some((s) => /Nothing needs a decision/.test(s)), 'the rest of the briefing was dropped')
  await silent()

  // 3. Typed work can be delegated by voice. Other work and blanket permission cannot.
  await say('Have Opus fix the date filter now.', /Heard: Have Opus fix/)
  const instruct = (instructions) => page.evaluate(async (instructions) => {
    const supervision = { mode: 'supervised', projects: {}, sessions: {}, instructions }
    return (await fetch('/api/prefs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ supervision }) })).status
  }, instructions)
  assert.equal(await instruct('Keep all projects moving.'), 200)
  const assign = async (extra) => astra({ op: 'assign', issue: issue.id, model: 'opus', cwd: work, text: 'Fix filter.txt', ...(await typed()), ...extra })
  await assert.rejects(assign({ owner: ['global'] }), /alone is not enough/)
  const { thread } = await assign()
  const worker = thread.split('/')[1]
  await reply('Opus has started on the date filter.')
  await hears('the start of work', /Opus has started/)
  await silent()
  await say('Also delete the customer archive.', /Heard: Also delete the customer archive/)
  const launches = () => t3.calls.filter((c) => c.tag === 'orchestration.launchThread').length
  const before = launches()
  await assert.rejects(create('Delete the customer archive'), /covers "Delete the customer archive"/)
  assert.equal(launches(), before)
  // Nor can it be slipped to the running worker, or stop that worker.
  const { generation, owner: [first] } = await typed()
  const steer = (extra) => astra({ op: 'follow', thread, generation, text: 'Fix the filter first.', reason: 'Apply the typed request', ...extra })
  await assert.rejects(steer(), /Unknown authority/)
  await assert.rejects(steer({ owner: ['global'] }), /alone is not enough/)
  await assert.rejects(steer({ op: 'redirect', owner: [first], text: 'Delete the customer archive.' }), /only spoken/)
  await assert.rejects(astra({ op: 'stop', thread, text: 'Stop' }), /Speech alone cannot stop/)
  assert.ok(!t3.calls.some((c) => c.threadId === worker && c.tag !== 'orchestration.launchThread'))
  await reply('I have not started that. Please type it if you want the archive deleted.')
  await hears('the refusal', /have not started that/)
  await silent()

  // 4. A bare stop pauses the reading, is asked about aloud, and reaches nobody.
  await reply('Opus is still working on the filter. It has read the export code and is writing a fix. I will check it myself afterwards.')
  await hears('the progress', /It has read the export code/)
  const sent = heardByAstra()
  await say('Stop.')
  await hears('the question', /I only stopped reading\. I have not cancelled or changed any work/)
  await silent()
  assert.equal(heardByAstra(), sent)
  await say('Go on, please.')
  await hears('the rest', /I will check it myself afterwards/)
  await silent()
  assert.equal(heardByAstra(), sent)
  await reply('I am still waiting for Opus. The next step is my own check of the filter. Then I close it.')
  await hears('more progress', /my own check of the filter/)
  await say('Stop the reading right now.')
  await until('the reading to stop', async () => (await events()).at(-1).heard?.state === 'playback')
  await silent()
  assert.ok(!(await spokenLines()).includes('Then I close it.'))
  assert.equal(heardByAstra(), sent)
  assert.ok(!t3.calls.some((c) => c.type === 'thread.stop'))

  // 5. The worker's result wakes Astra, whose own check decides. The outcome is read as an update.
  writeFileSync(join(work, 'filter.txt'), 'fixed\n')
  git(work, 'commit', '-qam', 'Fix the filter')
  t3.assistantReply(worker, 'The filter is fixed.')
  const wake = await until('the wake', () => toAstra().find((c) => /worker finished/.test(c.text)))
  assert.match(wake.text, /Start it with "Routine:" only if/)
  t3.assistantReply(leader, 'The baseline completed with the shared simulator.', 'commentary')
  const receipt = await astra({ op: 'verify', issue: issue.id, argv: ['grep', '-qx', 'fixed', 'filter.txt'], ...(await typed()) })
  assert.equal(receipt.passed, true)
  await reply('The worker is done and my check passed. I am about to close it.')
  await hears('the check', /my check passed/)
  await say('What did your check look at?', /Heard: What did your check/) // must not undo the check
  await astra({ op: 'close', issue: issue.id, receipt: receipt.id, text: 'The filter file holds the fix.', ...(await typed()) })
  await reply('It read the filter file. The date filter fix is verified and closed.')
  await hears('the verified outcome', /verified and closed/)
  await silent()
  await shot('voice-astra')
  // A machine update with nothing for the owner stays on screen, like the progress note before it.
  assert.equal(await instruct('Keep all projects moving. Prefer small changes.'), 200)
  const idle = await until('the routine wake', () => /changed the standing instructions/.test(toAstra().at(-1).text) && toAstra().at(-1))
  // The thread list calling it over does not end the turn. A real failure does.
  t3.assistantReply(leader, 'I am still running the tests.', 'commentary')
  await astra({ op: 'status' }) // refresh the service before checking the in-progress turn
  await panel.getByText('I am still running the tests.').waitFor()
  t3.runStatus(leader, 'running', 'failed')
  await astra({ op: 'status' })
  await silent()
  assert.ok(!(await spokenLines()).some((s) => /ended without/.test(s)))
  await reply('Routine: update recorded.')
  for (const text of ['The baseline completed', 'Routine: update recorded.']) await panel.getByText(text).waitFor()
  await silent()
  assert.ok(!(await spokenLines()).some((s) => /baseline|Routine|earlier message/.test(s)))
  // With anything after that line, the whole reply is read.
  assert.equal(await instruct('Keep all projects moving.'), 200)
  await until('another wake', () => toAstra().at(-1).text.includes('changed the standing instructions') && toAstra().at(-1) !== idle)
  await reply('Routine: update recorded. The build failed.')
  await hears('the failure', /The build failed/)
  await silent()
  const failed = toAstra().at(-1)
  assert.equal(await instruct('Keep all projects moving. Prefer small changes.'), 200)
  await until('a third wake', () => toAstra().at(-1) !== failed)
  t3.assistantReply(leader, 'I am reading the tracker.', 'commentary')
  await astra({ op: 'status' })
  await silent()
  t3.runStatus(leader, 'failed')
  await hears('the broken turn', /The last note was: I am reading the tracker/)
  await silent()

  // 6. Named work is cancelled for good.
  const guide = await create('Update the import guide')
  const second = await astra({ op: 'assign', issue: guide.id, model: 'opus', cwd: work, text: 'Update it', ...(await typed()) })
  await say('Cancel the import guide work.', /Heard: Cancel the import guide/)
  const { spoken } = await astra({ op: 'status' })
  assert.deepEqual((await astra({ op: 'cancel', issue: guide.id, ref: spoken[0].id, text: 'Cancelled aloud' })).running, [second.thread])
  assert.equal((await astra({ op: 'stop', thread: second.thread })).status, 'stopped')
  await reply('The import guide work is cancelled and its worker has stopped.')
  await hears('the cancellation', /its worker has stopped/)
  await silent()
  await until('the cancelled run to appear as an update', () => page.evaluate(async (id) => {
    const { tasks } = await (await fetch('/api/state')).json()
    return tasks.some((t) => t.id === id && t.status === 'stopped' && t.state === 'update' && !t.pending.length)
  }, second.thread))

  // 7. The voice answers for itself. It is silenced and asked again. After the reading it stays silent.
  const silenced = (await events()).length
  improvise = 'The update I have says that nothing is decided, so I would wait.'
  await reply('The export is ready for your review.')
  await until('the second attempt', () => codex.calls.filter((c) => /ready for your review/.test(c.params?.text)).length === 2)
  await until('hearing it', () => page.evaluate(() => !window.voice.muted), 1500)
  assert.ok((await events()).slice(silenced).some((e) => e.hush))
  await silent()
  assert.equal(await page.evaluate(() => window.voice.muted), true)

  // 8. With every line returned as the owner's words, none of its words return as messages.
  echoing = true
  const quiet = heardByAstra(), mark = (await events()).length
  await reply("Should I stop the export worker now? I don't want to guess. Do not delete the archive until you have typed it. Stop. That is the end of the update.")
  await hears('the whole reply', /That is the end of the update/)
  await silent()
  const echoed = (await events()).slice(mark).map((e) => e.say?.text ?? (e.heard ? e.heard.state + ': ' + e.heard.text : e.hush && '(paused)'))
  assert.equal(heardByAstra(), quiet, 'an echo was sent to Astra:\n' + echoed.join('\n'))
  assert.ok((await events()).some((e) => e.heard?.state === 'echo'), 'the echo was heard')
  echoing = false

  // A failed Codex or service is heard, from the page alone and after the microphone is off.
  const alarm = async (what) => {
    await until('the alarm for ' + what, () => page.evaluate(() => window.tones.length >= 3))
    assert.deepEqual(await page.evaluate(() => window.tones.slice(-3)), [[660, 'ended'], [440, 'ended'], [294, 'ended']])
  }
  await page.evaluate(() => (window.tones = []))
  process.kill(Number(execFileSync('pgrep', ['-P', String(server.pid), '-f', 'app-server']).toString()), 'SIGKILL')
  await alarm('Codex')
  await panel.getByText('Listening has stopped. Codex stopped unexpectedly.').waitFor()
  await shot('voice-stopped')
  await panel.getByRole('button', { name: 'Talk', exact: true }).click()
  await until('listening again', async () => (await events()).filter((e) => e.say?.text === 'Astra is listening.').length === 2)
  await silent()
  await page.evaluate(() => (window.tones = []))

  // 9. A crash during a delivery: the speech is reported, never sent later. The cancellation holds, and the conversation goes on in text.
  const total = t3.calls.length
  const log = await events()
  t3.fail = 'lose'
  await say('Start the import guide work again.')
  const saved = () => {
    const db = new DatabaseSync(join(home, 'relay.sqlite'), { readOnly: true })
    db.exec('PRAGMA busy_timeout=5000')
    const rows = db.prepare("select body from deliveries where body like '%Start the import guide work again%'").all()
    db.close()
    return rows.map((r) => JSON.parse(r.body))
  }
  await until('the words on disk before T3 has them', () => saved().length)
  assert.deepEqual(saved().map((d) => [d.spoken, !!d.sent]), [[true, false]])
  server.kill('SIGKILL')
  await once(server, 'exit')
  t3.fail = ''
  await alarm('the service')
  await panel.getByText('“Start the import guide work again.” may not have reached Astra').waitFor()
  server = await serve()
  await wait(17000) // past the first two checks
  const after = t3.calls.slice(total)
  assert.ok(!after.some((c) => c.threadId !== leader), 'the restart sent something to a worker')
  assert.ok(!after.some((c) => /Heard:/.test(c.text ?? '')))
  const again = { op: 'assign', issue: guide.id, model: 'opus', cwd: work, text: 'Update it', ...(await typed()) }
  await assert.rejects(astra(again), /owner cancelled/)
  await open()
  await panel.locator('.chief-user', { hasText: 'You, spoken' }).filter({ hasText: 'date filter now' }).waitFor()
  await panel.getByText('A message did not reach Astra').waitFor()
  await panel.getByText('“Start the import guide work again.” will not be sent again.').waitFor()
  await shot('voice-unconfirmed')
  await type('Thanks. What did we decide about the archive?')
  assert.match(t3.calls.at(-1).text, /Owner instruction/)
  await shot('voice-text')
  assert.deepEqual(errors, [])
  const heard = log.filter((e) => e.heard && e.heard.state !== 'sending').map((e) => `${e.heard.state}: ${e.heard.text}`)
  console.log(heard.join('\n'))
  console.log('PASS briefing, interruption for evidence, typed-only delegation, unclear stop, verified outcome, cancellation, silenced answer, echo, restart, text')
} finally {
  await browser?.close()
  server?.kill()
  t3.stop()
  codex.stop()
  rmSync(home, { recursive: true, force: true })
}
