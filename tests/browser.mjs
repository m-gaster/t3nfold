import { Store } from '../build/src/store.js'
import { requestKey } from '../build/src/supervisor.js'
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { startT3 } from './t3-fixture.mjs'
import { startCodex } from './codex-fixture.mjs'

// Set RELAY_SHOTS to a folder to keep screenshots.
const home = mkdtempSync(join(tmpdir(), 'relay-qa-'))
writeFileSync(join(home, 'session'), 'fixture')
const shots = process.env.RELAY_SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const port = process.env.RELAY_TEST_PORT || '4197' // another checkout may be testing on 4197
const base = 'http://127.0.0.1:' + port
const t3 = await startT3(home)
const codex = await startCodex(home)
let server, browser
async function start() {
  // HOME points at the fixture, so this Relay cannot find the real T3.
  server = spawn(process.execPath, ['--experimental-sqlite', 'build/src/server.js'], {
    env: { ...process.env, ...codex.env, T3NFOLD_ROOTS: undefined, HOME: home, RELAY_MODEL: '', RELAY_SUPERVISOR: '', RELAY_HOME: home, RELAY_PORT: port },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Relay exited')
    }),
  ])
}
async function stop() {
  if (server?.exitCode === null && server.signalCode === null) {
    server.kill()
    await once(server, 'exit')
  }
}
try {
  await start()
  assert.equal((await fetch(base + '/api/state')).status, 401)
  assert.equal((await fetch(base + '/api/state', { headers: { origin: 'https://example.org' } })).status, 403)
  browser = await chromium.launch({
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--disable-features=WebRtcHideLocalIpsWithMdns', // lets two test pages connect without network name lookup
    ],
  })
  const p = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(6000)
  // Opens Focus afresh. The address keeps the page, so a plain reload would stay in the Inbox.
  // Drafts also outlast a reload.
  const focus = async () => {
    await p.goto(base + '/#focus')
    await p.evaluate(() => sessionStorage.clear())
    await p.reload()
  }
  await focus()
  const state = async () => await (await p.request.get(base + '/api/state')).json()
  for (let n = 0; n < 60 && !(await state()).online; n++) await p.waitForTimeout(200)
  const s = await state()
  assert.ok(s.online && s.canAct)
  assert.ok(s.tasks.every((t) => t.environmentId === 'fixture'))
  const history = await p.request.get(base + '/api/history?id=fixture%2Fask')
  assert.equal(history.status(), 200)
  assert.equal((await history.json()).messages[0].text, 'Use the monthly report as the default.')
  assert.equal((await p.request.get(base + '/api/history?id=fixture%2Funknown')).status(), 404)
  const post = (path, data, headers = { origin: base }) => p.request.post(base + path, { data, headers })
  for (const path of ['/api/prefs', '/api/act'])
    assert.equal((await post(path, {}, { origin: 'https://example.org' })).status(), 403)
  const command = '00000000-0000-4000-8000-000000000000'
  const stale = { id: 'fixture/approve', command, action: { type: 'decide', request: 'old', approve: true } }
  assert.equal((await post('/api/act', stale)).status(), 502)
  assert.equal((await post('/api/act', { ...stale, id: 'fixture/none' })).status(), 404)
  assert.equal(t3.calls.length, 0)
  await focus()

  const head = p.locator('main h1')
  const press = (name) => p.getByRole('button', { name, exact: true }).click()
  const shot = async (name) => {
    if (!shots) return
    await p.waitForTimeout(500) // let the entrance animation finish
    await p.screenshot({ path: join(shots, name + '.png') })
  }
  const said = async (text) => {
    await p.locator('dialog').waitFor({ state: 'detached' }) // the last note can still be showing
    await p.locator('.syncNote', { hasText: text }).waitFor()
  }
  const key = async (k) => {
    await p.keyboard.press(k)
    if (k === 'Escape') await p.locator('dialog').waitFor({ state: 'detached' })
  }
  const inbox = p.locator('.inboxPanel')
  const preview = inbox.locator('.read')
  const actInInbox = (name) => preview.getByRole('button', { name, exact: true }).click()
  const backInInbox = async () => {
    await p.locator('dialog:not(.inboxPanel)').waitFor({ state: 'detached' })
    await inbox.waitFor()
  }
  const composer = p.getByLabel('Message to the agent')
  const composerClosed = async () => {
    await composer.waitFor({ state: 'detached' })
    assert.equal(await p.locator('dialog:not(.inboxPanel)').count(), 0)
  }
  const cook = p.getByRole('button', { name: 'Let agent cook', exact: true })
  const cooked = async (where) => {
    await where.getByRole('button', { name: 'Redirect', exact: true }).waitFor()
    const { threadId, type, text, deliveryIntent } = t3.calls.at(-1)
    assert.deepEqual([type, deliveryIntent], ['message.dispatch', 'steer'])
    assert.match(text, /^Continue the work already agreed .* current scope/)
    return threadId
  }
  const shows = (text) => p.locator('main h1', { hasText: text }).waitFor()

  // Navigation, private discussion and deferral send nothing.
  await shows('Run tests, then push csv-export if they pass?')
  assert.equal(await p.locator('main .exact').innerText(), 'npm test && git push origin csv-export')
  assert.equal(await p.locator('main a.link').getAttribute('target'), '_blank')
  assert.equal(await cook.count(), 0) // a formal approval keeps its own buttons
  await shot('approve')
  await p.setViewportSize({ width: 390, height: 844 })
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('approve-mobile')
  await p.setViewportSize({ width: 1360, height: 850 })
  // Priority first, then the most recently active.
  const recent = ['Rename the settings page', 'Add date filters', 'Clean up old builds']
  await post('/api/prefs', { priority: ['fixture/approve'] })
  await focus()
  await shows('push csv-export')
  await key('i')
  assert.deepEqual(await p.locator('.row .fact').allInnerTexts(), ['Ship the CSV export', ...recent])
  await post('/api/prefs', { priority: [] })
  await focus()
  await shows('push csv-export')
  await key('i')
  assert.deepEqual(await p.locator('.row .fact').allInnerTexts(), [...recent, 'Ship the CSV export'])
  const fills = () =>
    p.locator('.inboxPanel').evaluate((d) => d.offsetWidth === innerWidth && d.offsetHeight === innerHeight)
  assert.ok(await fills())
  await shot('inbox')
  await inbox.getByRole('button', { name: 'New chat' }).click()
  await p.getByRole('combobox', { name: 'Project' }).waitFor()
  await p.keyboard.press('Escape')
  await backInInbox()
  await inbox.getByRole('button', { name: 'Settings and activity' }).click()
  await press('Keyboard shortcuts')
  await p.getByRole('dialog', { name: 'Shortcuts' }).waitFor()
  await p.keyboard.press('Escape')
  await backInInbox()
  await key('d')
  await p.getByRole('dialog', { name: 'Rename the settings page' }).waitFor()
  await press('Discuss')
  await p.getByLabel('Ask t3nfold about this task').waitFor()
  await p.keyboard.press('Escape')
  await backInInbox()
  await key('Escape')
  await p.setViewportSize({ width: 390, height: 844 })
  await key('i')
  assert.ok(await fills())
  await p.locator('.row').first().click()
  await shot('inbox-mobile')
  assert.ok(await inbox.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await actInInbox('Answer')
  await preview.getByLabel('Message to the agent').fill('Use the short name.')
  assert.equal(await p.locator('dialog:not(.inboxPanel)').count(), 0)
  assert.ok(await inbox.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await shot('inbox-reply-mobile')
  await p.keyboard.press('Escape')
  await composerClosed()
  assert.ok(await inbox.isVisible())
  await actInInbox('Answer')
  assert.equal(await composer.inputValue(), 'Use the short name.')
  await actInInbox('Answer') // the same button closes it
  await composerClosed()
  await actInInbox('Later (4h)')
  await inbox.locator('.row', { hasText: 'Rename the settings page' }).waitFor({ state: 'detached' })
  await press('Later')
  const deferred = inbox.locator('.row', { hasText: 'Rename the settings page' })
  if ((await deferred.getAttribute('aria-expanded')) !== 'true') await deferred.click()
  await actInInbox('Bring back')
  await press('Open')
  await p.setViewportSize({ width: 1360, height: 850 })
  await p.locator('.row').nth(1).hover()
  await p.waitForTimeout(250)
  assert.equal(await p.locator('.row').nth(1).getAttribute('aria-current'), 'true')
  // The shortcut replies to the preview. Typing and a stray pointer keep that target.
  await p.locator('.row').first().focus()
  await key('r')
  await p.keyboard.type(' jk')
  await p.keyboard.press('ArrowDown')
  await p.locator('.row').nth(2).hover()
  await p.waitForTimeout(250)
  assert.equal(await composer.inputValue(), 'Use the short name. jk')
  assert.equal(await p.locator('.row').first().getAttribute('aria-current'), 'true')
  await composer.press('Escape')
  await composerClosed()
  assert.ok(await inbox.isVisible())
  // Moving to another row closes the reply.
  await key('r')
  await composer.waitFor()
  await p.locator('.row').nth(1).focus()
  await composerClosed()
  await key('Escape')
  await shows('push csv-export')
  await key('c')
  await p.waitForFunction(() => !document.querySelector('textarea').disabled)
  await p.locator('textarea').fill('approve this')
  await key('Enter')
  await p.getByText('nothing was sent').waitFor()
  await p.locator('textarea').fill('kept draft')
  await key('Escape')
  await key('j')
  await shows('delete files')
  await key('l')
  await press('Undo')
  await shows('delete files')
  await key('c')
  await press('Talk with Codex')
  await p.getByLabel('Type a voice command').fill('approve')
  await key('Enter')
  await p.getByText('I haven’t taken any action').waitFor()
  // Talking: a real WebRTC call to a stand-in Codex. It knows this task, cannot act, and ends with the dialog.
  const asked = (method) => codex.calls.filter((c) => c.method === method)
  const over = async (count) => {
    for (let n = 0; n < 50 && codex.exits < count; n++) await p.waitForTimeout(100)
    assert.equal(codex.exits, count)
  }
  await codex.peer(await browser.newPage(), base)
  await shot('voice')
  await press('Talk with Codex')
  await p.getByText('Codex is listening').waitFor()
  await p.locator('#vSaid', { hasText: 'You What is waiting?' }).waitFor()
  await p.locator('#vSaid', { hasText: 'Codex Deleting old builds.' }).waitFor()
  await shot('voice-live')
  const { config, sandbox, approvalPolicy } = asked('thread/start')[0].params
  assert.deepEqual([sandbox, approvalPolicy], ['read-only', 'never'])
  assert.deepEqual(config.mcp_servers, { mail: { enabled: false } })
  assert.equal(config.features.apps, false)
  const [rules, notes] = asked('thread/realtime/start')[0].params.initialItems
  assert.match(rules.text, /cannot approve/)
  assert.match(notes.text, /rm -rf \.\/old-builds/)
  assert.ok(!notes.text.includes('csv-export'))
  // The stand-in also tried to hand the request to a full agent, which must be stopped.
  assert.equal(asked('turn/interrupt')[0].params.turnId, 'handoff')
  assert.match(asked('thread/realtime/appendSpeech')[0].params.text, /Nothing was done/)
  await p.getByLabel('Mute').click()
  await p.getByText('Codex can still hear you').waitFor()
  await p.getByLabel('Mute').click()
  await p.getByLabel('Type a voice command').fill('risks')
  await key('Enter')
  await p.getByText('Codex is listening').waitFor()
  await p.setViewportSize({ width: 390, height: 844 })
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('voice-mobile')
  await p.setViewportSize({ width: 1360, height: 850 })
  await press('End conversation')
  await p.getByText('Conversation ended').waitFor()
  await over(1)
  await press('Talk with Codex')
  await p.getByText('Codex is listening').waitFor()
  await press('Next task')
  for (let i = 0; i < 50 && !asked('thread/realtime/appendText').length; i++) await p.waitForTimeout(100)
  assert.match(asked('thread/realtime/appendText')[0].params.text, /Selected task changed/)
  assert.equal(asked('thread/realtime/start').length, 2)
  await p.getByText('Codex is listening').waitFor()
  await press('End conversation')
  await over(2)
  codex.fail = 'Sign in first.'
  await press('Talk with Codex')
  await p.locator('#voiceStatus', { hasText: 'Codex voice: Sign in first.' }).waitFor()
  await over(3)
  codex.fail = ''
  await press('Talk with Codex')
  await p.getByText('Codex is listening').waitFor()
  await key('Escape')
  await over(4)
  await key('c')
  await press('Talk with Codex')
  await press('Read aloud')
  await p.getByText('Playback only · microphone off').waitFor()
  await press('Stop playback')
  await over(5)
  await key('Escape')
  assert.ok(asked('thread/realtime/stop').length >= 3)
  assert.equal((await post('/api/voice', { id: 'fixture/none', sdp: 'x' })).status(), 404)
  assert.equal((await post('/api/voice', { id: 'fixture/reject' })).status(), 400)
  await key('c')
  await press('Talk with Codex')
  await key('Escape')
  await p.waitForTimeout(500)
  await stop()
  await start()
  await focus()
  await shows('delete files')
  await key('k')
  await key('c')
  await p.waitForFunction(() => document.querySelector('textarea')?.value === 'kept draft')
  await key('Escape')
  await key('j')
  // Supervision: the default, project and thread overrides, reset, and rules survive a restart. Nothing is sent.
  const nav = p.locator('.autonomyNav')
  const supervision = async () => (await state()).prefs.supervision
  const openAutonomy = async (tab) => {
    await nav.click()
    if (tab) await press(tab)
  }
  const save = async () => {
    const saved = p.waitForResponse((r) => r.url().endsWith('/api/prefs'))
    await press('Save')
    assert.equal((await saved).status(), 200)
  }
  assert.equal(await nav.innerText(), 'Supervised (paused)')
  await openAutonomy()
  assert.ok(await p.getByRole('radio', { name: /^Supervised/ }).isChecked())
  await p.locator('.pauseNotice', { hasText: 'No supervisor model is set up' }).waitFor()
  await shot('autonomy-paused')
  await p.getByRole('radio', { name: /^Manual/ }).check()
  await p.getByLabel('Standing instructions').fill('Keep changes small.')
  await p.getByLabel('Always ask me about').fill('pricing\n\n migration ')
  await press('Projects and threads')
  const project = p.getByLabel('Mode for project Sample app')
  const thread = p.getByLabel('Mode for thread Update the import guide')
  assert.equal(await thread.locator('option:checked').innerText(), 'Default: Manual')
  await project.selectOption('autonomous')
  assert.equal(await thread.locator('option:checked').innerText(), 'Project: Autonomous')
  await thread.selectOption('supervised')
  await shot('autonomy-overrides')
  await save()
  assert.equal(await nav.innerText(), 'Manual')
  await stop()
  await start()
  await focus()
  await shows('delete files')
  assert.deepEqual(await supervision(), {
    mode: 'manual',
    projects: { p: 'autonomous' },
    sessions: { 'fixture/run': 'supervised' },
    instructions: 'Keep changes small.',
  })
  assert.deepEqual((await state()).prefs.rules.always, ['pricing', 'migration'])
  await key('d')
  const own = p.getByLabel('Mode for this thread')
  assert.equal(await own.locator('option:checked').innerText(), 'Project: Autonomous')
  await own.selectOption('manual')
  await p.waitForTimeout(300)
  assert.equal((await supervision()).sessions['fixture/reject'], 'manual')
  await key('Escape')
  // A change Relay refuses is undone on screen.
  await p.route('**/api/prefs', (r) => r.fulfill({ status: 400, json: null }))
  await openAutonomy()
  await key('Meta+3')
  assert.ok(await p.getByRole('radio', { name: /^Autonomous/ }).isChecked())
  await press('Save')
  await said('not saved')
  await nav.filter({ hasText: 'Manual' }).waitFor()
  await p.unroute('**/api/prefs')
  await openAutonomy('Projects and threads')
  await project.selectOption('')
  await thread.selectOption('')
  await p.getByLabel('Mode for thread Clean up old builds').selectOption('')
  await press('Mode')
  await p.getByRole('radio', { name: /^Supervised/ }).check()
  await save()
  const reset = await supervision()
  assert.deepEqual([reset.mode, reset.projects, reset.sessions], ['supervised', {}, {}])
  // An active supervisor and its history, shown from sample data without running a model.
  await p.route('**/api/state*', async (r) =>
    r.fulfill({
      json: {
        ...(await state()),
        supervisor: 'sample-model',
        history: [
          {
            at: new Date().toISOString(),
            id: 'fixture/reject',
            title: 'Clean up old builds',
            mode: 'supervised',
            action: 'Needs you',
            reason: 'This may affect production, private information or existing data.',
          },
          {
            at: new Date(Date.now() - 3600000).toISOString(),
            id: 'fixture/run',
            title: 'Update the import guide',
            mode: 'autonomous',
            action: 'Replied',
            reason: 'The guide’s existing section order already answers the question.',
          },
        ],
      },
    }),
  )
  await focus()
  await shows('delete files')
  assert.equal(await nav.innerText(), 'Supervised')
  await key('d')
  await p.locator('.decision', { hasText: 'Needs you' }).waitFor()
  await shot('thread-mode')
  await key('Escape')
  await press('Context')
  await p.locator('.miniReview', { hasText: 'Last decision: Needs you.' }).waitFor()
  await shot('focus-context')
  await key('Escape')
  await openAutonomy()
  await p.getByText('Supervisor model: sample-model').waitFor()
  await shot('autonomy')
  await p.setViewportSize({ width: 390, height: 844 })
  await shot('autonomy-mobile')
  await press('Projects and threads')
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('autonomy-overrides-mobile')
  await p.setViewportSize({ width: 1360, height: 850 })
  await press('History')
  assert.equal(await p.locator('.decision').count(), 2)
  await shot('autonomy-history')
  await key('Escape')
  await p.unroute('**/api/state*')
  await focus()
  await shows('delete files')
  assert.equal(t3.calls.length, 0)

  // The Inbox preview targets a different agent from the one in Focus.
  // Approve and reject. A double click must not decide the request that takes its place.
  await key('i')
  await inbox.locator('.row', { hasText: 'Ship the CSV export' }).hover()
  await preview.locator('.exact', { hasText: 'npm test && git push origin csv-export' }).waitFor()
  assert.ok(await preview.getByRole('button', { name: 'Settle chat' }).isDisabled())
  await shot('inbox-approval')
  await preview.getByRole('button', { name: 'Approve once', exact: true }).dblclick()
  await inbox.getByText('Approved. The agent can continue.').waitFor()
  await inbox.locator('.row', { hasText: 'Ship the CSV export' }).waitFor({ state: 'detached' })
  await key('Escape')
  await shows('delete files')
  await p.waitForTimeout(300)
  assert.deepEqual(
    t3.calls.map((c) => [c.threadId, c.requestId, c.decision]),
    [['approve', 'r1', 'accept']],
  )
  await press('Reject')
  await said('Rejected')
  assert.equal(t3.calls.at(-1).requestId, 'r2')
  assert.equal(t3.calls.at(-1).decision, 'decline')

  // Answer
  await shows('Which date range')
  await key('d')
  const summary = p.getByRole('button', { name: 'Summary', exact: true })
  assert.equal(await summary.getAttribute('aria-pressed'), 'true')
  await shot('thread-summary')
  await press('Full history')
  const transcript = p.getByRole('region', { name: 'Full history' })
  await transcript.getByText('Use the monthly report as the default.').waitFor()
  await shot('thread-history')
  await summary.click()
  assert.equal(await transcript.count(), 0)
  await key('Escape')
  await key('i')
  await inbox.locator('.row', { hasText: 'Add date filters' }).focus()
  await preview.getByRole('button', { name: 'Answer', exact: true }).waitFor()
  assert.equal(await cook.count(), 0)
  await key('r')
  await press('Send answer')
  await p.getByText('Answer each question before sending.').waitFor()
  const beforeChoice = t3.calls.length
  await key('Meta+2')
  assert.ok(await p.getByLabel('All time').isChecked())
  await key('Meta+1')
  assert.ok(await p.getByLabel('Last 30 days').isChecked())
  assert.equal(t3.calls.length, beforeChoice)
  await shot('answer')
  await press('Send answer')
  await backInInbox()
  await inbox.getByText('Answer sent.').waitFor()
  await key('Escape')
  assert.deepEqual(t3.calls.at(-1).answers, { range: 'Last 30 days' })

  // A suggestion requires an explicit launch. Closing it leaves the original thread untouched.
  await shows('Preferences or Settings')
  const original = (await state()).tasks.find((t) => t.id === 'fixture/text')
  const db = new Store(join(home, 'relay.sqlite'))
  const suggestion = 'Investigate the voice test failure separately.'
  db.record(requestKey(original), {
    at: new Date().toISOString(), id: original.id, title: original.title, mode: 'supervised',
    action: 'Needs you', reason: 'Outside the requested rename.', suggestion,
  })
  db.db.close()
  await focus()
  const beforeReview = t3.calls.length
  assert.equal(await cook.count(), 0)
  await press('Review suggested chat')
  assert.equal(await p.getByLabel('Task for the new agent').inputValue(), suggestion)
  await shot('suggested-chat')
  await key('Escape')
  assert.equal(t3.calls.length, beforeReview)
  await press('Review suggested chat')
  await press('Start new agent')
  await said('A new agent has started')
  assert.equal(t3.calls.length, beforeReview + 1)
  assert.equal(t3.calls.at(-1).tag, 'orchestration.launchThread')
  assert.equal(t3.calls.at(-1).initialMessage.text, suggestion)
  assert.equal((await state()).tasks.find((t) => t.id === original.id).suggestion, undefined)

  // Reply. A lost confirmation retries with the same id, and a refusal keeps the text.
  await shows('Preferences or Settings')
  assert.equal(await cook.count(), 0)
  const beforeAnswer = t3.calls.length
  await shot('plain-question')
  await press('Answer')
  await composer.waitFor()
  assert.equal(t3.calls.length, beforeAnswer)
  await key('Escape')
  await key('r')
  await p.keyboard.type('jl')
  assert.equal(await p.locator('main').getByLabel('Message to the agent').inputValue(), 'jl')
  assert.equal(await p.locator('dialog').count(), 0)
  await shot('focus-reply')
  // The task stays on screen while you write, even once it no longer needs you.
  await post('/api/prefs', { later: { 'fixture/text': new Date(Date.now() + 3600000).toISOString() } })
  await p.getByRole('button', { name: 'Bring back' }).waitFor()
  assert.equal(await composer.inputValue(), 'jl')
  await post('/api/prefs', { later: {} })
  await p.getByRole('button', { name: 'Later (4h)' }).waitFor()
  await composer.press('Escape')
  await composerClosed()
  await shows('Preferences or Settings')
  await key('Meta+k')
  await p.locator('#query').fill('Rename the settings page')
  await actInInbox('Answer')
  assert.equal(await preview.getByRole('button', { name: 'Let agent cook' }).count(), 0)
  await composer.fill('Call it Settings.')
  await shot('inbox-reply')
  t3.fail = 'reject'
  await press('Send')
  await p.getByText('This thread cannot take that right now.').waitFor()
  t3.fail = 'drop'
  await press('Send')
  await p.getByText('will not be sent twice').waitFor()
  await shot('unconfirmed')
  t3.fail = ''
  await press('Send')
  await composerClosed()
  assert.equal(await p.locator('#query').inputValue(), 'Rename the settings page')
  await preview.getByRole('button', { name: 'Redirect' }).waitFor()
  await key('Escape')
  const [refused, lost, sent] = t3.calls.slice(-3)
  assert.equal(sent.threadId, 'text')
  assert.equal(sent.text, 'Call it Settings.')
  assert.equal(lost.commandId, sent.commandId)
  assert.notEqual(refused.commandId, sent.commandId)

  // Redirect, delegate and stop running work
  await head.filter({ hasText: 'No requests in visible work' }).waitFor()
  await key('i')
  await press('Running')
  await inbox.locator('.row', { hasText: 'Update the import guide' }).first().focus()
  await key('c')
  await press('Talk with Codex')
  await p.locator('#vQuestion', { hasText: 'Update the import guide' }).waitFor()
  await p.keyboard.press('Escape')
  await backInInbox()
  await actInInbox('Redirect')
  await key('Meta+2')
  assert.ok(await p.getByLabel('After it finishes').isChecked())
  await p.keyboard.press('Escape')
  await composerClosed()
  await actInInbox('Delegate')
  await p.getByLabel('Task for the new agent').waitFor()
  await p.keyboard.press('Escape')
  await backInInbox()
  await actInInbox('Open task')
  await shows('Update the import guide')
  assert.ok(await p.getByRole('button', { name: 'Settle chat' }).isDisabled())
  await shot('running')
  await press('Redirect')
  await composer.fill('Cover Excel files too.')
  await key('Meta+2')
  assert.ok(await p.getByLabel('After it finishes').isChecked())
  await press('Send')
  await composerClosed()
  await said('Sent to the agent')
  assert.equal(t3.calls.at(-1).dispatchMode.type, 'queue_after_active')
  await press('Delegate')
  await p.getByLabel('Task for the new agent').fill('Check every link in the guide.')
  await shot('delegate')
  await press('Start new agent')
  await said('A new agent has started')
  assert.equal(t3.calls.at(-1).tag, 'orchestration.launchThread')
  assert.deepEqual(t3.calls.at(-1).workspaceStrategy, { type: 'root' })
  await press('Stop')
  await said('Stopped')
  await shows('Stopped: Update the import guide')
  assert.equal(t3.calls.at(-1).type, 'thread.stop')
  // Let agent cook: one click sends one visible instruction, from Focus and from the Inbox.
  assert.match(await cook.getAttribute('title'), /Continue the work already agreed/)
  await p.getByRole('button', { name: 'Reply', exact: true }).waitFor()
  await p.setViewportSize({ width: 390, height: 844 })
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('cook-mobile')
  await p.setViewportSize({ width: 1360, height: 850 })
  await shot('cook-focus')
  const beforeCook = t3.calls.length
  await cook.dblclick()
  await said('Sent to the agent')
  assert.equal(await cooked(p.locator('main')), 'run')
  assert.equal(t3.calls.length, beforeCook + 1)
  await press('Stop')
  await said('Stopped')
  await cook.waitFor()
  await key('i')
  await press('All') // stopping work yourself does not put it in the Inbox list
  await inbox.locator('.row', { hasText: 'Update the import guide' }).first().focus()
  await preview.getByRole('button', { name: 'Reply', exact: true }).waitFor()
  await shot('cook-inbox')
  await actInInbox('Let agent cook')
  assert.equal(await cooked(preview), 'run')
  await actInInbox('Stop')
  await preview.getByRole('button', { name: 'Let agent cook' }).waitFor()
  await key('Escape')
  await shows('Stopped: Update the import guide')
  await shot('settle-chat')
  await p.context().clearCookies() // server restarts expire the session before an action
  await press('Settle chat')
  await said('Chat settled in T3')
  assert.equal(t3.calls.at(-1).type, 'thread.settle')
  assert.equal(t3.calls.at(-1).threadId, 'run')
  assert.equal((await state()).tasks.find((t) => t.id === 'fixture/run').settled, true)
  await shows('No requests in visible work')
  await key('Meta+k')
  await p.locator('#query').fill('Update the import guide')
  await p.locator('.row', { hasText: 'Settled:' }).waitFor()
  await key('Meta+1')
  await shows('Settled: Update the import guide')
  assert.equal(await p.getByRole('button', { name: 'Settle chat' }).count(), 0)
  await press('Reply')
  await composer.fill('Start again with section one.')
  await composer.press('Enter')
  await said('Sent to the agent')
  await composerClosed()
  assert.deepEqual([t3.calls.at(-1).threadId, t3.calls.at(-1).text], ['run', 'Start again with section one.'])
  await p.getByRole('button', { name: 'Stop', exact: true }).waitFor()

  assert.equal((await state()).tasks.find((t) => t.id === 'fixture/run').settled, false)
  await press('New chat')
  const picker = p.getByRole('combobox', { name: 'Project' })
  await picker.click()
  await shot('project-picker')
  await key('Meta+2')
  assert.equal(await picker.inputValue(), 'Documentation')
  assert.ok(await p.getByLabel('First message').evaluate((el) => el === document.activeElement))
  await picker.fill('sample')
  await key('Meta+1')
  assert.equal(await picker.inputValue(), 'Sample app')
  await picker.fill('no such project')
  await p.getByText('No matching projects').waitFor()
  await picker.press('Escape')
  assert.equal(await picker.inputValue(), 'Sample app')
  await picker.fill('DocU')
  await p.getByRole('option', { name: 'Documentation' }).waitFor()
  await picker.press('ArrowDown')
  await picker.press('Enter')
  assert.equal(await picker.inputValue(), 'Documentation')
  await p.getByLabel('First message').fill('Review the setup guide')
  const models = p.getByLabel('Model')
  await models.locator('option', { hasText: 'Fixture One (project default)' }).waitFor({ state: 'attached' })
  assert.deepEqual(await models.locator('option').allTextContents(), ['Fixture One (project default)', 'Fixture One', 'Fixture Two'])
  await models.selectOption({ label: 'Fixture Two' })
  await shot('new-chat')
  const message = p.getByLabel('First message')
  const before = t3.calls.length
  await message.fill(' ')
  await message.press('Enter')
  await message.fill('Review the setup guide')
  await message.press('Shift+Enter')
  assert.equal(await message.inputValue(), 'Review the setup guide\n')
  assert.equal(t3.calls.length, before)
  await message.fill('Review the setup guide')
  await message.press('Enter')
  await said('Your chat has started')
  const launched = t3.calls.at(-1)
  assert.equal(launched.projectId, 'docs')
  assert.deepEqual(launched.modelSelection, { instanceId: 'fixture', model: 'fixture-two' })
  assert.equal(launched.initialMessage.text, 'Review the setup guide')
  assert.equal(launched.threadId, launched.commandId)
  assert.equal(launched.tag, 'orchestration.launchThread')
  await p.locator('main', { hasText: 'Review the setup guide' }).waitFor()

  // Exercise the real development proxy with both loopback addresses and the isolated T3.
  process.env.RELAY_PORT = port
  const dev = await createServer({ server: { port: 0, hmr: false } })
  try {
    await dev.listen()
    const port = dev.httpServer.address().port
    for (const host of ['127.0.0.1', 'localhost']) {
      const origin = 'http://' + host + ':' + port
      await p.request.get(origin + '/')
      const action = { id: 'fixture/' + launched.threadId, command: crypto.randomUUID(),
        action: { type: host === 'localhost' ? 'settle' : 'stop' } }
      const send = (from) => p.request.post(origin + '/api/act', { data: action, headers: { origin: from } })
      assert.equal((await send('https://example.org')).status(), 403)
      assert.equal((await send(origin)).status(), 200)
    }
    assert.equal(t3.calls.at(-1).type, 'thread.settle')
    assert.equal(t3.calls.at(-1).threadId, launched.threadId)
  } finally {
    await dev.close()
  }

  // Project order wins over both thread updates and a priority pin.
  t3.conflictingOrder()
  await stop()
  await start()
  await focus()
  await post('/api/prefs', { priority: ['fixture/old'] })
  await p.waitForFunction(async () =>
    (await (await fetch('/api/state')).json()).tasks.some((t) => t.id === 'fixture/old'))

  await focus()
  await press('New chat')
  await picker.click()
  await p.getByRole('option').first().filter({ hasText: 'Documentation' }).waitFor()
  await shot('sidebar-projects')
  await key('Meta+1')
  assert.equal(await picker.inputValue(), 'Documentation')
  await key('Escape')

  await key('i')
  await press('All')
  const rows = await p.locator('.row .fact').allInnerTexts()
  assert.deepEqual(rows.slice(0, 2), [launched.title, 'Tidy the sample data'])
  await shot('sidebar-inbox')
  await key('Escape')

  // A read-only grant hides every action.
  t3.scopes = ['orchestration:read']
  await stop()
  await start()
  await focus()
  await shows('Cannot confirm requests in visible work') // Astra needs operate access
  await p.locator('main', { hasText: 'Astra cannot reach T3.' }).waitFor()
  await key('i')
  await press('Running')
  await p.locator('.row', { hasText: 'Update the import guide' }).first().click()
  await p.locator('main a.primary').waitFor()
  for (const name of ['Let agent cook', 'Reply', 'Redirect', 'Stop', 'Delegate', 'New chat', 'Settle chat'])
    assert.equal(await p.getByRole('button', { name, exact: true }).count(), 0)
  const count = t3.calls.length
  const id = 'fixture/run'
  assert.equal((await post('/api/act', { id, command, action: { type: 'stop' } })).status(), 502)
  assert.equal(t3.calls.length, count)

  await p.setViewportSize({ width: 390, height: 844 })
  await key('i')
  await press('All')
  await p.locator('.row').first().click()
  await p.locator('.mobilePreview .read').waitFor()
  await preview.getByRole('link', { name: 'Open in T3' }).waitFor()
  assert.equal(await preview.getByRole('button', { name: /^(Let agent cook|Reply|Redirect|Stop|Delegate|Settle chat|Approve once|Reject|Answer)$/ }).count(), 0)
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log(
    'PASS navigation, inbox actions, origin checks, private chat, spoken conversation, supervision settings and history, approve, reject, answer, reply, let agent cook, safe retry, redirect, delegate, stop, restart, read-only grant, mobile',
  )
} finally {
  await browser?.close()
  await stop()
  t3.stop()
  codex.stop()
  rmSync(home, { recursive: true })
}
