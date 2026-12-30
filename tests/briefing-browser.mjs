// Browser and service with an isolated T3 stand-in. The model reply is scripted.
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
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
const trackerFixture = join(sandbox, 'tracker.mjs')
writeFileSync(trackerFixture, `
  import { Beads } from ${JSON.stringify(pathToFileURL(resolve('build/src/beads.js')).href)}
  const issue = { id: 'open-check', title: 'Open check', description: 'Export objective',
    acceptance_criteria: 'Check export', status: 'in_progress', assignee: 'fixture-worker' }
  Beads.prototype.snapshot = async () => new Map([[issue.id, issue]])
  Beads.prototype.ready = async () => []
  Beads.prototype.heartbeat = async () => {}
`)
let server, browser

async function start() {
  server = spawn(process.execPath, ['--experimental-sqlite', '--import', trackerFixture, resolve('build/src/server.js')], {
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

  const prior = memory.record({ project: 'p', issue: 'csv', thread: 'fixture/text', kind: 'note', text: 'Keep the documented date range.' })
  const unrelated = memory.record({ project: 'p', thread: 'fixture/run', kind: 'note', text: 'Unrelated onboarding work.' })
  memory.review(unrelated, ['p'])
  memory.record({ project: 'p', issue: 'csv', kind: 'commitment', key: 'commit/csv', text: 'Match the documented export range' })
  const report = memory.record({
    project: 'p', issue: 'csv', thread: 'fixture/text', kind: 'event',
    key: 'p/csv/result/fixture/text/run', ref: 'text2', text: 'Worker reports the export passed.',
  })
  const notes = Array.from({ length: 65 }, (_, index) => memory.record({
    project: 'docs', issue: 'examples', kind: 'note',
    text: 'Formatting revision ' + index + ' ' + 'Routine spacing and line edits. '.repeat(30),
  }))
  const docsNote = memory.record({ project: 'docs', issue: 'examples', kind: 'note', text: 'Documentation still promises the monthly range.' })
  const ownerAsk = memory.record({ project: 'p', issue: 'default-range', thread: 'fixture/ask', kind: 'note', text: 'Default range needs a product decision.' })
  const range = join(repo, 'date-range.txt')
  const verify = () => verification.run({
    project: 'p', issue: 'csv', criteria: 'CSV matches the documented date range', generation: 1,
    attempt: 'fixture/text/run', cwd: repo,
  }, [process.execPath, '-e',
    'if (require("node:fs").readFileSync("date-range.txt", "utf8") !== "monthly") { console.log("Date range assertion failed"); process.exitCode = 1 } else { console.log("Monthly range verified") }'],
  'fixture/text')
  writeFileSync(range, 'wrong')
  const receipt = await verify()
  assert.equal(receipt.passed, false)
  const checked = memory.record({
    project: 'p', issue: 'csv', thread: 'fixture/text', kind: 'check', ref: receipt.id, text: receipt.text,
  })
  const correction = memory.record({
    project: 'p', issue: 'csv', thread: 'fixture/text', kind: 'note', text: 'The correction restores the monthly range.',
  })
  writeFileSync(range, 'monthly')
  const verified = await verify()
  assert.equal(verified.passed, true)
  const explanation = 'The export now matches the published range.'
  const closureText = explanation + '\nhttps://app.t3.codes/threads/fixture/text'
  verification.recordClosure(verified.id, 'fixture/text', closureText, { explanation, ancestors: [], ancestryComplete: true })
  const closed = memory.record({
    project: 'p', issue: 'csv', thread: 'fixture/text', kind: 'verified', ref: verified.id,
    key: 'verification-closed/' + verified.id, text: closureText,
  })
  const generation = store.get('chief/generation', 0)
  const first = await getBriefing()
  await dialog.getByText('Captured', { exact: false }).waitFor()
  const pushed = fixture.calls.find((call) => call.messageId === first.id)
  assert.equal(pushed.threadId, session)
  assert.equal(pushed.dispatchMode.type, 'queue_after_active')
  assert.equal(store.get('chief/generation', 0), generation)
  assert.ok(!pushed.text.includes('Unrelated onboarding work.'))
  const input = JSON.parse(pushed.text.split('Grouped briefing evidence:\n')[1])
  const csv = input.groups.find((group) => group.objective === 'csv')
  assert.deepEqual(csv.timeline.filter((source) => [report, checked, correction, closed].includes(source.id))
    .map((source) => source.id), [report, checked, correction, closed])
  assert.equal(csv.timeline.at(-1).closureExplanation, explanation)
  assert.ok(input.groups.some((group) => group.project === 'Documentation' && group.sourceCount > notes.length))
  assert.ok(input.groups.some((group) => group.asksAtCapture.some((ask) => ask.id === 'r3')))
  assert.ok(first.evidence.some((source) => source.id === ownerAsk))
  assert.ok(notes.every((id) => first.evidence.some((source) => source.id === id)))
  assert.doesNotMatch(pushed.text, /Formatting revision 40/)
  assert.ok(first.evidence.some((source) => source.id === prior && source.context))
  assert.ok(first.evidence.some((source) => source.id === docsNote && !source.reviewed))
  assert.ok(first.evidence.some((source) => source.id === report && source.label === 'Worker outcome report'))
  assert.ok(first.evidence.some((source) => source.id === checked && source.label === 'Independent check failed'))
  assert.equal((await post({ briefing: first.id })).status(), 200)
  assert.equal(fixture.calls.filter((call) => call.messageId === first.id).length, 1)

  const markdown = [
    'The goal is to make CSV exports match the documented range.',
    `The worker [reported success](https://app.t3.codes/threads/fixture/text) (Source ${report}). The independent date-range assertion failed (Source ${checked}).`,
    `The monthly range was restored (Source ${correction}) and [independently verified](https://app.t3.codes/threads/fixture/text) (Source ${closed}).`,
    'Documentation still promises the monthly range. Owner input: choose the default date range in T3.',
  ].join('\n\n')
  fixture.assistantReply(session, markdown)
  const lookup = await promisify(execFile)(process.execPath, [
    resolve('build/src/chief-tool.js'), join(home, 'chief.sock'), JSON.stringify({ op: 'briefing', ref: first.id, source: checked }),
  ], { encoding: 'utf8' })
  const source = JSON.parse(lookup.stdout)
  assert.equal(source.id, checked)
  assert.equal(source.reviewed, false)
  await dialog.getByText('Owner input: choose the default date range in T3.', { exact: false }).waitFor()

  const csvGroup = dialog.getByText(/^Sample app · Match the documented export range \(csv\) · .+ sources/)
  assert.equal(await csvGroup.locator('..').getAttribute('open'), null)
  assert.match(await csvGroup.innerText(), /Historical evidence · 1 failed · 0 passed · 1 closure\b/)
  await csvGroup.click()
  const closureSource = dialog.getByText(`Source ${closed} · Verified outcome and closure`)
  await closureSource.click()
  await closureSource.locator('..').getByText(explanation).waitFor()
  await closureSource.locator('..').getByText('Monthly range verified', { exact: false }).waitFor()
  const original = 'https://app.t3.codes/threads/fixture/text'
  assert.equal(await closureSource.locator('..').getByRole('link', { name: 'Open original in T3' }).getAttribute('href'), original)
  const receiptSource = dialog.getByText(`Source ${checked} · Independent check failed`)
  await receiptSource.click()
  await receiptSource.locator('..').getByText('Date range assertion failed', { exact: false }).waitFor()
  await receiptSource.click()
  await closureSource.click()
  const askGroup = dialog.getByText(/^Sample app · Add date filters \(default-range\) · .+ awaiting input at capture/)
  await askGroup.click()
  assert.equal(await askGroup.locator('..').getByRole('link', { name: 'Open request in T3' }).getAttribute('href'),
    'https://app.t3.codes/threads/fixture/ask')
  await askGroup.click()
  if (process.env.RELAY_SHOTS) {
    mkdirSync(process.env.RELAY_SHOTS, { recursive: true })
    await page.setViewportSize({ width: 1360, height: 1050 })
    await dialog.locator('.briefingSources').evaluate((list) => { list.scrollTop = 0 })
    await dialog.getByRole('log').evaluate((log) => { log.scrollTop = log.scrollHeight })
    await page.screenshot({ path: join(process.env.RELAY_SHOTS, 'astra-whole-period.png') })
    await closureSource.click()
    await closureSource.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(process.env.RELAY_SHOTS, 'astra-closure-source.png') })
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
  await dialog.getByRole('button', { name: /Mark \d+ sources? reviewed/ }).click()
  await dialog.getByRole('button', { name: /Mark \d+ sources? reviewed/ }).waitFor({ state: 'detached' })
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
  // Feedback belongs to the page, so it survives the restart. Saving it messages nobody and authorizes nothing.
  await dialog.getByRole('button', { name: 'Briefing sources', exact: true }).click()
  if (process.env.RELAY_SHOTS) await page.screenshot({ path: join(process.env.RELAY_SHOTS, 'astra-feedback-closed.png') })
  await dialog.getByText('Optional feedback', { exact: true }).click()
  const feedback = dialog.getByRole('form', { name: 'Optional feedback' })
  await feedback.getByRole('textbox').fill('Browser placeholder, not real feedback.')
  if (process.env.RELAY_SHOTS) await page.screenshot({ path: join(process.env.RELAY_SHOTS, 'astra-feedback.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await dialog.evaluate((panel) => panel.scrollWidth <= panel.clientWidth))
  await feedback.getByRole('button', { name: 'Dismiss' }).scrollIntoViewIfNeeded()
  if (process.env.RELAY_SHOTS) await page.screenshot({ path: join(process.env.RELAY_SHOTS, 'astra-feedback-phone.png') })
  await page.setViewportSize({ width: 1360, height: 1050 })
  const [before, calls] = [store.get('chief/generation', 0), fixture.calls.length]
  await feedback.getByRole('button', { name: 'Save feedback' }).click()
  await feedback.waitFor({ state: 'detached' })
  assert.deepEqual([store.get('chief/generation', 0), fixture.calls.length], [before, calls])
  assert.deepEqual(memory.recent(['p'], 5, 'feedback').map((e) => e.text), ['Browser placeholder, not real feedback.'])
  assert.equal((await post({ feedback: 'Again', command: randomUUID() })).status(), 409)
  // An agent that says so is shown as one. Every other tagged request stops before it does anything.
  const agentReport = { from: 'agent', text: 'The nightly export check passed.', command: randomUUID() }
  for (const bad of [{ from: 'test' }, { from: null }, { ask: 'x', approve: true }, { feedback: 'x' }, { note: 'x' }, { text: 1 }])
    assert.equal((await post({ ...agentReport, ...bad })).status(), 400)
  assert.equal((await page.request.post(base + '/api/new', { data: { ...agentReport, project: 'p' }, headers: { origin: base } })).status(), 400)
  assert.deepEqual([store.get('chief/generation', 0), fixture.calls.length], [before, calls])
  assert.equal((await post(agentReport)).status(), 200)
  assert.equal((await post(agentReport)).status(), 200)
  assert.deepEqual([store.get('chief/generation', 0), fixture.calls.length], [before, calls + 1])
  const evidence = dialog.locator('.chief-system', { hasText: agentReport.text })
  await evidence.getByText('Agent evidence, not from you').waitFor()
  await dialog.getByRole('button', { name: 'Briefing sources', exact: true }).click()
  for (const [name, width, height] of [['astra-agent', 1360, 850], ['astra-agent-phone', 390, 844]]) {
    await page.setViewportSize({ width, height })
    await evidence.scrollIntoViewIfNeeded()
    assert.ok(await dialog.evaluate((panel) => panel.scrollWidth <= panel.clientWidth))
    if (process.env.RELAY_SHOTS) await page.screenshot({ path: join(process.env.RELAY_SHOTS, name + '.png') })
  }
  await page.setViewportSize({ width: 1360, height: 1050 })
  await dialog.getByRole('button', { name: 'Briefing sources', exact: true }).click()
  const claim = memory.record({ project: 'p', issue: 'csv', thread: 'fixture/text', kind: 'event',
    key: 'p/csv/result/later', text: 'A later worker claims the new fixture passes.' })
  const second = await getBriefing()
  const conversationGroup = dialog.locator('.briefingGroup > summary').filter({ hasText: 'Astra conversation' })
  await conversationGroup.waitFor()
  assert.equal(await conversationGroup.getByText('Verification at capture', { exact: false }).count(), 0)
  assert.ok(second.evidence.some((source) => source.id === claim))
  assert.ok(second.evidence.every((source) => source.text !== agentReport.text))
  assert.ok(second.evidence.some((source) => source.id === checked && source.context))
  const secondInput = fixture.calls.find((call) => call.messageId === second.id).text
  assert.match(secondInput, /reviewed check for context/)
  assert.notEqual(second.id, first.id)
  assert.ok(second.evidence.some((source) => source.id === late && !source.reviewed))
  assert.ok(second.evidence.filter((source) => !source.context).every((source) => source.id !== report))
  assert.ok(second.evidence.every((source) => !source.text.includes('Owner input: choose the default date range')))
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await dialog.evaluate((panel) => panel.scrollWidth <= panel.clientWidth))
  await dialog.getByRole('button', { name: /Mark \d+ sources? reviewed/ }).click()
  await dialog.getByRole('button', { name: /Mark \d+ sources? reviewed/ }).waitFor({ state: 'detached' })
  fixture.clearPending('ask')
  const empty = await getBriefing()
  assert.deepEqual(empty.evidence, [])
  assert.ok(!fixture.calls.some((call) => call.messageId === empty.id))
  const launch = randomUUID()
  const issue = 'open-check'
  const subject = { project: 'p', issue, criteria: 'Open check\nExport objective\nCheck export',
    generation: store.get('chief/generation', 0), attempt: launch + '/run-text', cwd: repo }
  store.db.prepare('insert into links values (?, ?, ?)').run('p', issue, 'fixture-worker')
  store.db.prepare('insert into deliveries values (?, ?)').run(launch, JSON.stringify({
    id: launch, target: { id: 'fixture/text', environmentId: 'fixture', projectId: 'p', cwd: repo,
      launch: { modelSelection: { instanceId: 'fixture', model: 'fixture-model' } } },
    origin: 'worker', issue, action: { type: 'delegate' }, sent: true, criteria: subject.criteria,
  }))
  const openCheck = async () => {
    const result = await verification.run(subject, [process.execPath, '-e', 'process.exitCode = 0'], 'fixture/text')
    memory.record({ project: 'p', issue, thread: 'fixture/text', kind: 'check', ref: result.id, text: result.text })
  }
  const status = (packet) => packet.groups.find((group) => group.objective === issue).verification.state
  memory.record({ project: 'p', issue, kind: 'commitment', key: 'commit/' + issue, text: 'Verify the open export objective' })
  await openCheck()
  const matching = await getBriefing()
  assert.equal(status(matching), 'passed', JSON.stringify(matching.groups.find((g) => g.objective === issue)))
  const pendingId = randomUUID()
  store.db.prepare('insert into verification_runs(id, project, issue) values (?, ?, ?)').run(pendingId, 'p', issue)
  const pending = await getBriefing()
  assert.equal(status(pending), 'unavailable')
  assert.doesNotMatch(JSON.stringify(pending), new RegExp(pendingId))
  const originalCapture = await promisify(execFile)(process.execPath, [
    resolve('build/src/chief-tool.js'), join(home, 'chief.sock'),
    JSON.stringify({ op: 'briefing', ref: matching.id }),
  ], { encoding: 'utf8' })
  assert.equal(status(JSON.parse(originalCapture.stdout)), 'passed')
  const hidden = await verification.run(subject, [process.execPath, '-e', 'console.log("hidden fixture result")'], 'fixture/hidden')
  memory.record({ project: 'p', issue, thread: 'fixture/hidden', kind: 'check', ref: hidden.id, text: hidden.text })
  const hiddenPacket = await getBriefing()
  assert.equal(status(hiddenPacket), 'unavailable')
  assert.ok(hiddenPacket.partial)
  assert.doesNotMatch(JSON.stringify(hiddenPacket), /hidden fixture result|fixture\/hidden/)
  await dialog.getByText('Coverage was partial at capture.', { exact: true }).waitFor()
  const hiddenSource = memory.search('hidden fixture result', ['p'])[0].id
  assert.equal((await post({ reviewBriefing: hiddenPacket.id, sources: [hiddenSource] })).status(), 502)
  assert.equal(store.db.prepare('select reviewed from chief_memory where id = ?').get(hiddenSource).reviewed, 0)
  await openCheck()
  writeFileSync(range, 'new working revision')
  const stale = await getBriefing()
  assert.equal(status(stale), 'unverified')
  const collapsedVerification = async () => {
    const summary = dialog.locator('.briefingGroup > summary').filter({ hasText: 'Sample app · Verify the open export objective (open-check)' })
    await summary.getByText('Verification at capture · Open work unverified', { exact: true }).waitFor()
    assert.equal(await summary.locator('..').getAttribute('open'), null)
    assert.match(await summary.innerText(), /Verification at capture · Open work unverified\s+Historical evidence · 0 failed · 2 passed · 0 closures/)
  }
  await collapsedVerification()
  await stop()
  await start()
  await page.reload()
  await page.getByRole('button', { name: 'Talk to Astra' }).first().click()
  await dialog.getByRole('link', { name: 'Open in T3' }).waitFor()
  await dialog.getByRole('button', { name: /Briefing sources/ }).click()
  await collapsedVerification()
  assert.equal((await get()).briefing.id, stale.id)
  if (process.env.RELAY_SHOTS) await page.screenshot({ path: join(process.env.RELAY_SHOTS, 'astra-collapsed-restart.png') })
  fixture.scopes = ['orchestration:read']
  const offline = await getBriefing()
  assert.equal(offline.offline, true)
  assert.equal(offline.partial, true)
  assert.ok(!fixture.calls.some((call) => call.messageId === offline.id))
  await dialog.getByText('T3 was offline at capture.', { exact: false }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Astra briefing passed through Chromium, including frozen verification, hidden and pending checks, stale work, reviewed background, collapsed counts, offline coverage and restart.')
} finally {
  await browser?.close()
  await stop()
  fixture.stop()
  store.db.close()
  rmSync(sandbox, { recursive: true, force: true })
}
