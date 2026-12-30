// Browser and service with an isolated T3 stand-in. The model reply is scripted.
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve, delimiter } from 'node:path'
import { promisify } from 'node:util'
import { chromium } from 'playwright'
import { ChiefMemory } from '../build/src/chief-memory.js'
import { Store } from '../build/src/store.js'
import { Verification } from '../build/src/verification.js'
import { startT3 } from './t3-fixture.mjs'

const artifacts = resolve('artifacts')
mkdirSync(artifacts, { recursive: true })
const sandbox = mkdtempSync(join(artifacts, 'briefing-'))
const home = join(sandbox, 'home')
const repo = join(sandbox, 'app')
const docs = join(sandbox, 'docs')
for (const dir of [home, repo, docs]) mkdirSync(dir)
for (const cwd of [repo, docs]) execFileSync('git', ['init', '-q'], { cwd })
symlinkSync(resolve('build'), join(repo, 'build'), 'dir')
writeFileSync(join(home, 'session'), 'fixture')
const port = process.env.RELAY_BRIEFING_PORT || '4198'
const base = 'http://127.0.0.1:' + port
const fixture = await startT3(home, [
  { id: 'p', title: 'Sample app', workspaceRoot: repo },
  { id: 'docs', title: 'Documentation', workspaceRoot: docs },
])
const store = new Store(join(home, 'relay.sqlite'))
const memory = new ChiefMemory(store)
const verification = new Verification(store)
let server, browser

async function start() {
  server = spawn(process.execPath, ['--experimental-sqlite', resolve('build/src/server.js')], {
    cwd: repo,
    env: { ...process.env, HOME: home, RELAY_HOME: home, RELAY_PORT: port,
      RELAY_MODEL: '', T3NFOLD_ROOTS: [repo, docs].join(delimiter) },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw Error('Service exited') })])
}
async function stop() {
  if (server?.exitCode === null && server.signalCode === null) {
    server.kill()
    await once(server, 'exit')
  }
}

try {
  await start()
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(base)
  await page.getByRole('button', { name: 'Talk to Astra' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Astra' })
  const composer = dialog.getByLabel('Message to Astra')
  await composer.fill('Make the CSV export match the documented filter.')
  await composer.press('Enter')
  await dialog.getByRole('link', { name: 'Open in T3' }).waitFor()
  const session = fixture.calls.find((call) => call.tag === 'orchestration.launchThread').threadId
  const get = async () => (await page.request.get(base + '/api/chief')).json()
  const post = (data) => page.request.post(base + '/api/chief', { data, headers: { origin: base } })
  const getBriefing = async () => {
    const response = page.waitForResponse((r) => r.url() === base + '/api/chief' && r.request().method() === 'POST')
    await dialog.getByRole('button', { name: 'Get briefing' }).click()
    const result = await response
    assert.equal(result.status(), 200)
    return (await result.json()).briefing
  }

  const prior = memory.record({ project: 'p', issue: 'csv', thread: 'fixture/approve', kind: 'note', text: 'Keep the documented date range.' })
  const unrelated = memory.record({ project: 'p', thread: 'fixture/run', kind: 'note', text: 'Unrelated onboarding work.' })
  memory.review(unrelated, ['p'])
  const report = memory.record({
    project: 'p', issue: 'csv', thread: 'fixture/approve', kind: 'event',
    key: 'p/csv/result/fixture/approve/run', ref: 'approve2', text: 'Worker reports the export passed.',
  })
  const receipt = await verification.run({
    project: 'p', issue: 'csv', criteria: 'CSV matches the documented date range', generation: 1,
    attempt: 'fixture/approve/run', cwd: repo,
  }, [process.execPath, '-e', 'console.log("Date range assertion failed"); process.exitCode = 1'], 'fixture/approve')
  const checked = memory.record({
    project: 'p', issue: 'csv', thread: 'fixture/approve', kind: 'check', ref: receipt.id, text: receipt.text,
  })
  const docsNote = memory.record({ project: 'docs', kind: 'note', text: 'Documentation still promises the monthly range.' })

  const generation = store.get('chief/generation', 0)
  const first = await getBriefing()
  await dialog.getByText('Captured', { exact: false }).waitFor()
  const pushed = fixture.calls.find((call) => call.messageId === first.id)
  assert.equal(pushed.threadId, session)
  assert.equal(pushed.dispatchMode.type, 'queue_after_active')
  assert.equal(store.get('chief/generation', 0), generation)
  assert.ok(!pushed.text.includes('Unrelated onboarding work.'))
  assert.match(pushed.text, /Sample app.*Documentation/)
  assert.ok(first.evidence.some((source) => source.id === prior && source.context))
  assert.ok(first.evidence.some((source) => source.id === docsNote && !source.reviewed))
  assert.ok(first.evidence.some((source) => source.id === report && source.label === 'Worker outcome report'))
  assert.ok(first.evidence.some((source) => source.id === checked && source.label === 'Independent check failed'))
  assert.equal((await post({ briefing: first.id })).status(), 200)
  assert.equal(fixture.calls.filter((call) => call.messageId === first.id).length, 1)

  const markdown = [
    'The goal is to make CSV exports match the documented range.',
    `The worker [reported success](https://app.t3.codes/threads/fixture/approve) (Source ${report}). The independent date-range assertion failed (Source ${checked}).`,
    'Documentation still promises the monthly range. Correct the export and rerun the assertion. No owner input needed.',
  ].join('\n\n')
  fixture.assistantReply(session, markdown)
  const lookup = await promisify(execFile)(process.execPath, [
    resolve('build/src/chief-tool.js'), join(home, 'chief.sock'), JSON.stringify({ op: 'briefing', ref: first.id }),
  ], { encoding: 'utf8' })
  const packet = JSON.parse(lookup.stdout)
  assert.equal(packet.id, first.id)
  assert.ok(packet.evidence.some((source) => source.id === checked && !source.reviewed))
  await dialog.getByText('No owner input needed.', { exact: false }).waitFor()

  const reportSource = dialog.getByText(`Source ${report} · Worker outcome report`)
  await reportSource.click()
  const receiptSource = dialog.getByText(`Source ${checked} · Independent check failed`)
  await receiptSource.click()
  await dialog.getByText('Date range assertion failed', { exact: false }).last().waitFor()
  const original = 'https://app.t3.codes/threads/fixture/approve'
  assert.equal(await reportSource.locator('..').getByRole('link', { name: 'Open original in T3' }).getAttribute('href'), original)
  if (process.env.RELAY_SHOTS) {
    mkdirSync(process.env.RELAY_SHOTS, { recursive: true })
    await receiptSource.click()
    await dialog.getByRole('log').evaluate((log) => { log.scrollTop = log.scrollHeight })
    await page.screenshot({ path: join(process.env.RELAY_SHOTS, 'astra-briefing.png') })
  }

  await dialog.getByRole('button', { name: 'Discuss this briefing' }).click()
  assert.equal(await composer.inputValue(), `About briefing ${first.id}: `)
  await composer.fill((await composer.inputValue()) + 'Keep the monthly range and rerun the assertion.')
  const sent = page.waitForResponse((response) => response.url() === base + '/api/chief' &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.text?.startsWith('About briefing '))
  await composer.press('Enter')
  assert.equal((await sent).status(), 200)
  await dialog.locator('.chief-user', { hasText: 'Keep the monthly range and rerun the assertion.' }).waitFor()
  const redirect = fixture.calls.find((call) => call.text?.includes('Keep the monthly range and rerun the assertion.'))
  assert.equal(redirect.threadId, session)
  assert.equal(redirect.deliveryIntent, 'steer')
  assert.ok(redirect.text.includes(first.id))

  const late = memory.record({ project: 'p', issue: 'csv', kind: 'note', text: 'Later fixture showed the filter skips the final day.' })
  const hideDocs = await page.request.post(base + '/api/prefs', {
    data: { excludedProjects: ['docs'] }, headers: { origin: base },
  })
  assert.equal(hideDocs.status(), 200)
  // A tab can still hold a now-excluded source. Its stale review must leave that source unreviewed.
  const ids = first.evidence.filter((source) => !source.context).map((source) => source.id)
  assert.equal((await post({ reviewBriefing: first.id, sources: [late] })).status(), 502)
  await dialog.getByRole('button', { name: 'Mark sources reviewed' }).click()
  await dialog.getByRole('button', { name: 'Mark sources reviewed' }).waitFor({ state: 'detached' })
  assert.equal((await post({ reviewBriefing: first.id, sources: ids })).status(), 200)
  assert.equal(memory.search('worker reports', ['p'])[0].reviewed, true)
  assert.equal(memory.search('final day', ['p'])[0].reviewed, false)
  assert.equal((await get()).briefing.evidence.some((source) => source.id === docsNote), false)
  const savedDocs = store.db.prepare('select reviewed from chief_memory where id = ?').get(docsNote)
  assert.equal(savedDocs.reviewed, 0)

  await stop()
  await start()
  await page.reload()
  await page.getByRole('button', { name: 'Talk to Astra' }).first().click()
  await dialog.getByRole('button', { name: 'Briefing sources', exact: true }).waitFor()
  assert.equal((await get()).briefing.id, first.id)
  const second = await getBriefing()
  assert.notEqual(second.id, first.id)
  assert.ok(second.evidence.some((source) => source.id === late && !source.reviewed))
  assert.ok(second.evidence.filter((source) => !source.context).every((source) => source.id !== report))
  assert.ok(second.evidence.every((source) => !source.text.includes('No owner input needed.')))
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await dialog.evaluate((panel) => panel.scrollWidth <= panel.clientWidth))
  await dialog.getByRole('button', { name: 'Mark sources reviewed' }).click()
  await dialog.getByRole('button', { name: 'Mark sources reviewed' }).waitFor({ state: 'detached' })
  const empty = await getBriefing()
  assert.deepEqual(empty.evidence, [])
  assert.ok(!fixture.calls.some((call) => call.messageId === empty.id))
  assert.deepEqual(errors, [])
  console.log('Astra briefing passed through Chromium, the local service, SQLite and the T3 stand-in. Review, scope, provenance, contextual steering and restart verified.')
} finally {
  await browser?.close()
  await stop()
  fixture.stop()
  store.db.close()
  rmSync(sandbox, { recursive: true, force: true })
}
