import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { startT3 } from './t3-fixture.mjs'

// Set RELAY_SHOTS to a folder to keep screenshots.
const home = mkdtempSync(join(tmpdir(), 'relay-qa-'))
writeFileSync(join(home, 'session'), 'fixture')
const shots = process.env.RELAY_SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const base = 'http://127.0.0.1:4197'
const t3 = await startT3(home)
let server, browser
async function start() {
  // HOME points at the fixture, so this Relay cannot find the real T3.
  server = spawn(process.execPath, ['--experimental-sqlite', 'build/src/server.js'], {
    env: { ...process.env, HOME: home, RELAY_MODEL: '', RELAY_HOME: home, RELAY_PORT: '4197' },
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
  browser = await chromium.launch()
  const p = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(6000)
  await p.goto(base)
  const state = async () => await (await p.request.get(base + '/api/state')).json()
  for (let n = 0; n < 60 && !(await state()).online; n++) await p.waitForTimeout(200)
  const s = await state()
  assert.ok(s.online && s.canAct)
  assert.ok(s.tasks.every((t) => t.environmentId === 'fixture'))
  const post = (path, data, headers = { origin: base }) => p.request.post(base + path, { data, headers })
  for (const path of ['/api/prefs', '/api/act'])
    assert.equal((await post(path, {}, { origin: 'https://example.org' })).status(), 403)
  const command = '00000000-0000-4000-8000-000000000000'
  const stale = { id: 'fixture/approve', command, action: { type: 'decide', request: 'old', approve: true } }
  assert.equal((await post('/api/act', stale)).status(), 502)
  assert.equal((await post('/api/act', { ...stale, id: 'fixture/none' })).status(), 404)
  assert.equal(t3.calls.length, 0)
  await p.reload()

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
  const settle = () => p.waitForTimeout(700) // new requests ignore clicks for 600 ms
  const key = async (k) => {
    await p.keyboard.press(k)
    if (k === 'Escape') await p.locator('dialog').waitFor({ state: 'detached' })
  }
  const shows = (text) => p.locator('main h1', { hasText: text }).waitFor()

  // Navigation, private discussion and deferral send nothing.
  await shows('Let the agent push commits and run checks?')
  assert.equal(await p.locator('main .exact').innerText(), 'npm test && git push origin csv-export')
  assert.equal(await p.locator('main a.link').getAttribute('target'), '_blank')
  await shot('approve')
  await p.setViewportSize({ width: 390, height: 844 })
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('approve-mobile')
  await p.setViewportSize({ width: 1360, height: 850 })
  await key('i')
  await p.locator('.row').nth(1).hover()
  await p.waitForTimeout(250)
  assert.equal(await p.locator('.row').nth(1).getAttribute('aria-current'), 'true')
  await key('Escape')
  await shows('push commits')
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
  await key('v')
  await p.getByLabel('Type a voice command').fill('approve')
  await key('Enter')
  await p.getByText('I haven’t taken any action').waitFor()
  await key('Escape')
  await p.waitForTimeout(500)
  await stop()
  await start()
  await p.reload()
  await shows('delete files')
  await key('k')
  await key('c')
  await p.waitForFunction(() => document.querySelector('textarea')?.value === 'kept draft')
  await key('Escape')
  assert.equal(t3.calls.length, 0)

  // Approve and reject. A double click must not decide the request that takes its place.
  await settle()
  await p.getByRole('button', { name: 'Approve', exact: true }).dblclick()
  await said('Approved')
  await shows('delete files')
  await p.waitForTimeout(300)
  assert.deepEqual(
    t3.calls.map((c) => [c.threadId, c.requestId, c.decision]),
    [['approve', 'r1', 'accept']],
  )
  await settle()
  await press('Reject')
  await said('Rejected')
  assert.equal(t3.calls.at(-1).requestId, 'r2')
  assert.equal(t3.calls.at(-1).decision, 'decline')

  // Answer
  await shows('Which date range')
  await press('Answer')
  await press('Send answer')
  await p.getByText('Answer each question before sending.').waitFor()
  await p.getByLabel('Last 30 days').check()
  await shot('answer')
  await press('Send answer')
  await said('Answer sent')
  assert.deepEqual(t3.calls.at(-1).answers, { range: 'Last 30 days' })

  // Reply. A lost confirmation retries with the same id, and a refusal keeps the text.
  await shows('Preferences or Settings')
  await key('r')
  await p.getByLabel('Message to the agent').fill('Call it Settings.')
  t3.fail = 'reject'
  await press('Send')
  await p.getByText('This thread cannot take that right now.').waitFor()
  t3.fail = 'drop'
  await press('Send')
  await p.getByText('will not be sent twice').waitFor()
  await shot('unconfirmed')
  t3.fail = ''
  await press('Send')
  await said('Sent to the agent')
  const [refused, lost, sent] = t3.calls.slice(-3)
  assert.equal(sent.text, 'Call it Settings.')
  assert.equal(lost.commandId, sent.commandId)
  assert.notEqual(refused.commandId, sent.commandId)

  // Redirect, delegate and stop running work
  await head.filter({ hasText: 'inbox is clear' }).waitFor()
  await key('i')
  await press('Running')
  await p.locator('.row', { hasText: 'Update the import guide' }).first().click()
  await shows('Update the import guide')
  await shot('running')
  await press('Redirect')
  await p.getByLabel('Message to the agent').fill('Cover Excel files too.')
  await p.getByLabel('After it finishes').check()
  await press('Send')
  await said('Sent to the agent')
  assert.equal(t3.calls.at(-1).dispatchMode.type, 'queue_after_active')
  await press('Delegate')
  await p.getByLabel('Task for the new agent').fill('Check every link in the guide.')
  await shot('delegate')
  await press('Start new agent')
  await said('A new agent has started')
  assert.equal(t3.calls.at(-1).tag, 'orchestration.launchThread')
  assert.deepEqual(t3.calls.at(-1).workspaceStrategy, { type: 'root' })
  await settle()
  await press('Stop')
  await said('Stopped')
  await shows('Stopped: Update the import guide')
  assert.equal(t3.calls.at(-1).type, 'thread.stop')
  await press('Reply')
  await p.getByLabel('Message to the agent').fill('Start again with section one.')
  await press('Send')
  await said('Sent to the agent')
  await p.getByRole('button', { name: 'Stop', exact: true }).waitFor()

  // A read-only grant hides every action.
  t3.scopes = ['orchestration:read']
  await stop()
  await start()
  await p.reload()
  await shows('inbox is clear')
  await key('i')
  await press('Running')
  await p.locator('.row', { hasText: 'Update the import guide' }).first().click()
  await p.locator('main a.primary').waitFor()
  for (const name of ['Reply', 'Redirect', 'Stop', 'Delegate'])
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
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log(
    'PASS navigation, origin checks, private chat, approve, reject, answer, reply, safe retry, redirect, delegate, stop, restart, read-only grant, mobile',
  )
} finally {
  await browser?.close()
  await stop()
  t3.stop()
  rmSync(home, { recursive: true })
}
