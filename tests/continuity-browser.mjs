// Observed coverage gaps in the page, with the real service and an isolated T3 stand-in. The tracker is scripted.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { Store } from '../build/src/store.js'
import { startT3 } from './t3-fixture.mjs'

const artifacts = resolve('artifacts')
mkdirSync(artifacts, { recursive: true })
const sandbox = mkdtempSync(join(artifacts, 'continuity-'))
const [home, repo] = ['home', 'app'].map((name) => join(sandbox, name))
for (const dir of [home, repo]) mkdirSync(dir)
execFileSync('git', ['init', '-q'], { cwd: repo })
// The service serves its page from the folder it runs in.
execFileSync('ln', ['-s', resolve('build'), join(repo, 'build')])
writeFileSync(join(home, 'session'), 'fixture')
const tracker = join(sandbox, 'tracker.mjs')
writeFileSync(tracker, `
  import { Beads } from ${JSON.stringify(pathToFileURL(resolve('build/src/beads.js')).href)}
  Beads.prototype.snapshot = async () => new Map([['work', { id: 'work', title: 'Work', status: 'closed' }]])
  Beads.prototype.ready = async () => []
`)
const fixture = await startT3(home, [{ id: 'p', title: 'Sample app', workspaceRoot: repo }])
const runtime = join(home, '.t3/userdata/server-runtime.json')
const reachable = readFileSync(runtime, 'utf8')
const store = new Store(join(home, 'relay.sqlite'))
const port = process.env.RELAY_CONTINUITY_PORT || '4207'
const base = 'http://127.0.0.1:' + port
const shots = process.env.RELAY_SHOTS
if (shots) mkdirSync(shots, { recursive: true })
let server, browser

async function start() {
  server = spawn(process.execPath, ['--experimental-sqlite', '--import', tracker, resolve('build/src/server.js')], {
    cwd: repo, env: { ...process.env, HOME: home, RELAY_HOME: home, RELAY_PORT: port, RELAY_MODEL: '', T3NFOLD_ROOTS: repo },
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
const rows = () => store.db.prepare("select id, kind, thread from chief_memory where kind like 'coverage%' order by id").all()
const seen = () => rows().map((r) => (r.thread === null ? 'A' : 'C') + (r.kind === 'coverage confirmed' ? '+' : '')).join(' ')
async function until(value) {
  for (let i = 0; i < 250 && seen() !== value; i++) await new Promise((done) => setTimeout(done, 100))
  assert.equal(seen(), value)
}

try {
  await start()
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(base)
  const astra = page.getByRole('main', { name: 'Astra' })
  const composer = astra.getByLabel('Message to Astra')
  const say = async (text) => {
    await composer.fill(text)
    await composer.press('Enter')
    await astra.locator('.chief-user', { hasText: text }).waitFor()
  }
  const row = (heading) => astra.locator('.objective').filter({ has: page.locator('.objectiveHead').getByText(heading, { exact: true }) })
  const brief = async () => {
    const response = page.waitForResponse((r) => r.url().startsWith(base + '/api/chief') && r.request().method() === 'POST')
    if (!(await astra.locator('.astraSide').count())) {
      await astra.getByLabel('Conversation menu').click()
      await astra.getByRole('button', { name: 'Get briefing' }).click()
    } else await astra.getByRole('button', { name: 'Get a fresh briefing' }).click()
    const result = await response
    assert.equal(result.status(), 200)
    return (await result.json()).briefing
  }
  const open = async (heading) => {
    await row(heading).locator('.objectiveHead').click()
    return row(heading)
  }
  const shot = async (name, target) => {
    await target.scrollIntoViewIfNeeded()
    if (shots) await page.screenshot({ path: join(shots, name + '.png') })
  }
  const review = async () => {
    const button = astra.getByRole('button', { name: /^Mark \d+ new records? reviewed/ })
    await button.click()
    await button.waitFor({ state: 'detached' })
  }

  await say('Keep the export correct.')
  const session = fixture.calls.find((call) => call.tag === 'orchestration.launchThread').threadId
  store.db.prepare('insert into links values (?,?,?)').run('p', 'work', 'actor')
  const sends = () => fixture.calls.length

  // T3 is already down when the service starts, twice.
  await stop()
  writeFileSync(runtime, '{"origin":"http://127.0.0.1:9"}')
  for (let i = 0; i < 2; i++) {
    await start()
    await until('A')
    await new Promise((done) => setTimeout(done, 1500))
    await until('A')
    await stop()
  }
  let calls = sends()
  writeFileSync(runtime, reachable)
  await start()
  await until('A A+')
  assert.equal(sends(), calls)
  await page.reload()
  await brief()
  const project = await open('Project activity · Sample app')
  await project.getByText('Observed coverage gap').waitFor()
  await project.getByText('T3 could not be listed at this check.').waitFor()
  await project.getByText('T3 access was confirmed at this check.').waitFor()
  assert.equal(await project.getByRole('link').count(), 0)
  await shot('coverage-access', project)
  await review()

  // The conversation is lost. Its gap is reviewed, then it comes back.
  calls = sends()
  fixture.absent.add(session)
  await until('A A+ C')
  await brief()
  const lost = await open('Astra conversation · Sample app')
  await lost.getByText('The Astra conversation was missing from the T3 list at this check.').waitFor()
  assert.equal(await lost.getByRole('link').count(), 0)
  await shot('coverage-conversation-missing', lost)
  await review()
  fixture.absent.delete(session)
  await until('A A+ C C+')
  assert.equal(sends(), calls)
  await brief()
  const back = await open('Astra conversation · Sample app')
  const [gap, end] = rows().slice(-2).map((r) => page.locator('#record-' + r.id))
  await gap.getByText('Reviewed before').waitFor()
  await end.getByText('· New').waitFor()
  await end.getByText('The same Astra conversation was confirmed at this check.').waitFor()
  await shot('coverage-conversation-paired', back)

  // Offline, the record of the current conversation stays, without its link.
  fixture.scopes = ['orchestration:read']
  const offline = await brief()
  assert.equal(offline.offline, true)
  const away = await open('Astra conversation · Sample app')
  await away.getByText('Coverage confirmed').waitFor()
  assert.equal(await away.getByRole('link').count(), 0)
  await shot('coverage-offline', away)
  await until('A A+ C C+ A')
  fixture.scopes = ['orchestration:read', 'orchestration:operate']
  await until('A A+ C C+ A A+')

  // A replacement does not end the gap of the conversation it replaced.
  fixture.absent.add(session)
  await until('A A+ C C+ A A+ C')
  await page.reload()
  await say('Continue from memory.')
  await new Promise((done) => setTimeout(done, 16000))
  assert.equal(seen(), 'A A+ C C+ A A+ C')
  await brief()
  const earlier = await open('Earlier Astra conversation · Sample app')
  assert.equal(await earlier.getByRole('link').count(), 0)
  await row('Astra conversation · Sample app').waitFor()
  await shot('coverage-replaced', earlier)
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await astra.evaluate((panel) => panel.scrollWidth <= panel.clientWidth))
  await shot('coverage-replaced-phone', earlier)
  assert.deepEqual(errors, [])
  console.log('Coverage gaps passed through Chromium: cold outage across restarts, recovery, missing conversation, reviewed pair, offline and replacement.')
} finally {
  await browser?.close()
  await stop()
  fixture.stop()
  store.db.close()
  rmSync(sandbox, { recursive: true, force: true })
}
