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
writeFileSync(join(sandbox, 'tracker-mode'), 'ok')
writeFileSync(trackerFixture, `
  import { Beads } from ${JSON.stringify(pathToFileURL(resolve('build/src/beads.js')).href)}
  const issue = { id: 'open-check', title: 'Open check', description: 'Export objective',
    acceptance_criteria: 'Check export', status: 'in_progress', assignee: 'fixture-worker' }
  import { readFileSync } from 'node:fs'
  // 'down' cannot be read, 'missing' no longer holds one issue.
  const mode = () => readFileSync(${JSON.stringify(join(sandbox, 'tracker-mode'))}, 'utf8')
  const read = (value) => async () => {
    if (mode() === 'down') throw Error('SECRET_QA /private/owner/tracker.db is locked')
    return value()
  }
  const other = (id, status) => [id, { ...issue, id, title: id, status, assignee: undefined }]
  Beads.prototype.snapshot = read(() => new Map([[issue.id, issue], other('closed-check', 'closed'),
    ...(mode() === 'missing' ? [] : [other('outage-check', 'open')])]))
  Beads.prototype.ready = read(() => [])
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
  const astra = page.getByRole('main', { name: 'Astra' })
  const composer = astra.getByLabel('Message to Astra')
  await composer.fill('Make the CSV export match the documented filter.')
  await composer.press('Enter')
  const toggle = astra.locator('.frameBar > button')
  const view = async (name) => {
    if (!(await astra.locator('.astraSide').count())) await toggle.click()
    await astra.locator('.sideTabs').getByRole('button', { name }).click()
  }
  await astra.getByLabel('Conversation menu').click()
  await astra.locator('.menu').getByRole('link', { name: 'Open in T3' }).waitFor()
  await page.keyboard.press('Escape')
  const session = fixture.calls.find((call) => call.tag === 'orchestration.launchThread').threadId
  const get = async () => (await page.request.get(base + '/api/chief')).json()
  const post = (data) => page.request.post(base + '/api/chief', { data, headers: { origin: base } })
  const getBriefing = async () => {
    const response = page.waitForResponse((r) => r.url().startsWith(base + '/api/chief') && r.request().method() === 'POST')
    if (!(await astra.locator('.astraSide[aria-label=Evidence]').count())) await view('Evidence')
    await astra.getByRole('button', { name: 'Get a fresh briefing' }).click()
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
  await astra.getByText('Captured', { exact: false }).waitFor()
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
  await astra.getByText('Owner input: choose the default date range in T3.', { exact: false }).waitFor()

  const row = (id) => astra.locator('.objective').filter({ has: page.locator('.objectiveHead', { hasText: id }) })
  const head = (id) => row(id).locator('.objectiveHead')
  const csvGroup = row('(csv)')
  assert.equal(await head('(csv)').innerText(), 'Match the documented export range (csv) · Sample app')
  assert.equal(await head('(csv)').getAttribute('aria-expanded'), 'false')
  await csvGroup.getByText('Checks: New: 1 failed, 1 closure.').waitFor()
  await head('(csv)').click()
  const original = 'https://app.t3.codes/threads/fixture/text'
  const closureSource = page.locator('#record-' + closed)
  await closureSource.getByText('Verified outcome and closure').waitFor()
  await closureSource.getByText(explanation).waitFor()
  await closureSource.getByText('Monthly range verified', { exact: false }).waitFor()
  assert.equal(await closureSource.getByRole('link', { name: 'Open original in T3' }).getAttribute('href'), original)
  await page.locator('#record-' + checked).getByText('Date range assertion failed', { exact: false }).waitFor()
  await head('(csv)').click()
  await row('(default-range)').getByText('1 awaiting input at capture').waitFor()
  await head('(default-range)').click()
  assert.equal(await row('(default-range)').getByRole('link', { name: 'Open request in T3' }).getAttribute('href'),
    'https://app.t3.codes/threads/fixture/ask')
  await head('(default-range)').click()
  if (process.env.RELAY_SHOTS) {
    mkdirSync(process.env.RELAY_SHOTS, { recursive: true })
    await page.setViewportSize({ width: 1360, height: 1050 })
    await astra.locator('.sideBody').evaluate((list) => { list.scrollTop = 0 })
    await astra.getByRole('log').evaluate((log) => { log.scrollTop = log.scrollHeight })
    await page.screenshot({ path: join(process.env.RELAY_SHOTS, 'astra-whole-period.png') })
    await head('(csv)').click()
    await closureSource.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(process.env.RELAY_SHOTS, 'astra-closure-source.png') })
  }

  await astra.getByRole('button', { name: 'Pin', exact: true }).click() // so it stays when the message is sent
  await astra.getByRole('button', { name: 'Discuss this briefing' }).click()
  assert.equal(await composer.inputValue(), `About briefing ${first.id}: `)
  await composer.fill((await composer.inputValue()) + 'Keep the monthly range and rerun the assertion.')
  const sent = page.waitForResponse((response) => response.url().startsWith(base + '/api/chief') &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.text?.startsWith('About briefing '))
  await composer.press('Enter')
  assert.equal((await sent).status(), 200)
  await astra.locator('.chief-user', { hasText: 'Keep the monthly range and rerun the assertion.' }).waitFor()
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
  // The number on the button is the number of records it changes.
  const done = () => store.db.prepare('select count(*) n from chief_memory where reviewed = 1').get().n
  const button = astra.getByRole('button', { name: /^Mark \d+ new records? reviewed/ })
  await astra.getByText('This briefing is out of date. Get a fresh briefing.').waitFor()
  const [was, promised] = [done(), Number(/\d+/.exec(await button.innerText())[0])]
  await astra.getByRole('button', { name: /^Mark \d+ new records? reviewed/ }).click()
  await astra.getByRole('button', { name: /^Mark \d+ new records? reviewed/ }).waitFor({ state: 'detached' })
  assert.equal(done() - was, promised)
  assert.equal((await post({ reviewBriefing: first.id, sources: ids })).status(), 200)
  assert.equal(memory.search('worker reports', ['p'])[0].reviewed, true)
  assert.equal(memory.search('final day', ['p'])[0].reviewed, false)
  assert.equal((await get()).briefing.evidence.some((source) => source.id === docsNote), false)
  const savedDocs = store.db.prepare('select reviewed from chief_memory where id = ?').get(docsNote)
  assert.equal(savedDocs.reviewed, 0)

  await stop()
  await start()
  await page.reload()
  await astra.getByText(/^Captured/).waitFor()
  assert.equal((await get()).briefing.id, first.id)
  // Feedback belongs to the page, so it survives the restart. Saving it messages nobody and authorizes nothing.
  if (process.env.RELAY_SHOTS) await page.screenshot({ path: join(process.env.RELAY_SHOTS, 'astra-feedback-closed.png') })
  await astra.getByText('Optional feedback', { exact: true }).click()
  const feedback = astra.getByRole('form', { name: 'Optional feedback' })
  await feedback.getByRole('textbox').fill('Browser placeholder, not real feedback.')
  if (process.env.RELAY_SHOTS) await page.screenshot({ path: join(process.env.RELAY_SHOTS, 'astra-feedback.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await astra.evaluate((panel) => panel.scrollWidth <= panel.clientWidth))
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
  const evidence = astra.locator('.chief-system', { hasText: agentReport.text })
  await evidence.getByText('Agent evidence, not from you').waitFor()
  await astra.getByRole('button', { name: 'Close evidence', exact: true }).click()
  for (const [name, width, height] of [['astra-agent', 1360, 850], ['astra-agent-phone', 390, 844]]) {
    await page.setViewportSize({ width, height })
    await evidence.scrollIntoViewIfNeeded()
    assert.ok(await astra.evaluate((panel) => panel.scrollWidth <= panel.clientWidth))
    if (process.env.RELAY_SHOTS) await page.screenshot({ path: join(process.env.RELAY_SHOTS, name + '.png') })
  }
  await page.setViewportSize({ width: 1360, height: 1050 })
  await view('Evidence')
  const claim = memory.record({ project: 'p', issue: 'csv', thread: 'fixture/text', kind: 'event',
    key: 'p/csv/result/later', text: 'A later worker claims the new fixture passes.' })
  const second = await getBriefing()
  await row('Astra conversation').waitFor()
  assert.equal(await row('Astra conversation').getByText('At capture', { exact: false }).count(), 0)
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
  assert.ok(await astra.evaluate((panel) => panel.scrollWidth <= panel.clientWidth))
  await astra.getByRole('button', { name: /^Mark \d+ new records? reviewed/ }).click()
  await astra.getByRole('button', { name: /^Mark \d+ new records? reviewed/ }).waitFor({ state: 'detached' })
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
  await astra.locator('.briefingSources').getByText('Some recorded activity is unavailable.', { exact: true }).waitFor()
  const hiddenSource = memory.search('hidden fixture result', ['p'])[0].id
  assert.equal((await post({ reviewBriefing: hiddenPacket.id, sources: [hiddenSource] })).status(), 502)
  assert.equal(store.db.prepare('select reviewed from chief_memory where id = ?').get(hiddenSource).reviewed, 0)
  await openCheck()
  writeFileSync(range, 'new working revision')
  const stale = await getBriefing()
  assert.equal(status(stale), 'unverified')
  const collapsedVerification = async () => {
    const closedRow = row('Verify the open export objective (open-check)')
    await closedRow.getByText('Open work unverified', { exact: true }).waitFor()
    assert.equal(await head('(open-check)').getAttribute('aria-expanded'), 'false')
    await closedRow.getByText('Checks: New: 2 passed.').waitFor()
  }
  await collapsedVerification()
  await stop()
  await start()
  await page.reload()
  await collapsedVerification() // the address reopens Evidence
  assert.equal((await get()).briefing.id, stale.id)
  if (process.env.RELAY_SHOTS) await page.screenshot({ path: join(process.env.RELAY_SHOTS, 'astra-collapsed-restart.png') })

  await page.setViewportSize({ width: 1360, height: 1050 })

  // An unreadable tracker and a closure Astra never recorded are different, and both stay as captured.
  const track = (mode) => writeFileSync(join(sandbox, 'tracker-mode'), mode)
  for (const id of ['outage-check', 'closed-check']) {
    store.db.prepare('insert into links values (?, ?, ?)').run('p', id, 'fixture-worker')
    memory.record({ project: 'p', issue: id, kind: 'commitment', key: 'commit/' + id, text: 'Explain ' + id })
    memory.record({ project: 'p', issue: id, thread: 'fixture/run', kind: 'note', text: 'Work on ' + id })
  }
  const outage = 'Unavailable · Task tracker could not be read'
  const unrecorded = 'Unavailable · Closed in the tracker without an Astra closure record'
  const label = (id, text) => row(`(${id})`).getByText(text, { exact: true }).waitFor()
  const secret = async (where) => {
    for (const text of [await (await page.request.get(base + '/api/chief')).text(), await page.content()])
      assert.doesNotMatch(text, /SECRET_QA|tracker\.db/, where)
  }
  track('down')
  const down = await getBriefing()
  await label('outage-check', outage)
  await label('closed-check', outage)
  const line = astra.locator('.exception button')
  await line.getByText('A task tracker could not be read.').waitFor({ timeout: 25000 })
  await view('Status')
  const card = astra.locator('.astraSide')
  await card.getByText('A task tracker could not be read.', { exact: true }).waitFor({ timeout: 25000 })
  await card.getByText('Needs you.').waitFor() // a real request stays first, with the outage under it
  await card.getByText('What the last check reported').click()
  await card.getByText('The task tracker could not be read or updated. Check that it is available.').waitFor()
  await secret('while the tracker is down')
  if (process.env.RELAY_SHOTS) await page.screenshot({ path: join(process.env.RELAY_SHOTS, 'astra-tracker-down.png') })
  await stop()
  await start()
  await page.reload()
  await view('Status')
  await card.getByText('A task tracker could not be read.', { exact: true }).waitFor({ timeout: 25000 })
  await secret('after a restart')

  track('ok')
  const closedPacket = await getBriefing()
  await label('closed-check', unrecorded)
  assert.equal(await row('(outage-check)').getByText(outage, { exact: true }).count(), 0)
  await stop()
  await start()
  await page.reload()
  await label('closed-check', unrecorded)
  await page.goto(base + '/#evidence/' + down.id)
  await astra.getByText('This is an earlier briefing.', { exact: false }).waitFor()
  await label('outage-check', outage)
  await secret('in the earlier briefing')

  // A conversation hidden now leaves only the plain word, at once, in both briefings. Nothing hints at why.
  const hide = (excludedThreads) => page.request.post(base + '/api/prefs', { data: { excludedThreads }, headers: { origin: base } })
  const generic = async () => {
    for (const id of ['outage-check', 'closed-check']) await label(id, 'Unavailable')
    const shown = await astra.innerText()
    for (const word of [outage, unrecorded, 'xclu']) assert.ok(!shown.includes(word), word)
  }
  await hide(['fixture/run'])
  const hiddenNow = await (await page.request.get(base + '/api/chief?briefing=' + down.id)).json()
  assert.equal(hiddenNow.opened.groups.find((g) => g.objective === 'outage-check').verification.reason, undefined)
  await generic()
  await astra.getByRole('button', { name: 'Open the latest' }).click()
  assert.equal(new URL(page.url()).hash, '#evidence/' + closedPacket.id)
  await label('closed-check', 'Unavailable')
  await hide([])
  await label('closed-check', unrecorded)
  // A check that has not finished leaves the cause open.
  store.db.prepare('insert into verification_runs(id, project, issue) values (?, ?, ?)').run(randomUUID(), 'p', 'closed-check')
  await getBriefing()
  await label('closed-check', 'Unavailable')

  // An issue missing from a tracker that can be read has its own words, and is not named.
  track('missing')
  await line.getByText('A tracked issue is missing from its task tracker.').waitFor({ timeout: 25000 })
  assert.equal(await line.getByText('A task tracker could not be read.').count(), 0)
  assert.doesNotMatch(await line.innerText(), /outage-check/)
  track('ok')
  await line.getByText('A tracked issue is missing from its task tracker.').waitFor({ state: 'detached', timeout: 25000 })

  // Work after the capture is told apart by its time.
  assert.equal(await astra.getByText('Newer activity:').count(), 0)
  memory.record({ project: 'p', issue: 'csv', thread: 'fixture/text', kind: 'note', text: 'Recorded after the capture.' })
  await astra.getByText(/^Newer activity: 1 record since this capture/).waitFor({ timeout: 25000 })
  assert.ok(!(await get()).briefing.evidence.some((source) => source.text === 'Recorded after the capture.'))

  fixture.scopes = ['orchestration:read']
  const offline = await getBriefing()
  assert.equal(offline.offline, true)
  assert.equal(offline.partial, true)
  assert.ok(!fixture.calls.some((call) => call.messageId === offline.id))
  await astra.getByText('T3 was offline at capture.', { exact: false }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Astra briefing passed through Chromium, including frozen verification, hidden and pending checks, stale work, reviewed background, collapsed counts, tracker outage, unrecorded closure, missing issue, newer activity, offline coverage and restart.')
} finally {
  await browser?.close()
  await stop()
  fixture.stop()
  store.db.close()
  rmSync(sandbox, { recursive: true, force: true })
}
