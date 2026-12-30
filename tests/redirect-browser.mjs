// A redirect from the page through the real service, command socket and Beads, against a stand-in T3. Astra is scripted.
// Run: npm run build && node --experimental-sqlite tests/redirect-browser.mjs. RELAY_SHOTS keeps screenshots, RELAY_TEST_PORT moves it.
import { chromium } from 'playwright'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
import { startT3 } from './t3-fixture.mjs'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'redirect-')))
const repo = join(home, 'project')
mkdirSync(repo)
execFileSync('git', ['init', '-q', '--initial-branch=main'], { cwd: repo })
symlinkSync(resolve('build'), join(repo, 'build'))
writeFileSync(join(home, 'session'), 'fixture')
const t3 = await startT3(home, [{ id: 'p', title: 'Sample app', workspaceRoot: repo }])
const port = process.env.RELAY_TEST_PORT || '4195'
const server = spawn(process.execPath, ['--experimental-sqlite', resolve('build/src/server.js')], {
  cwd: repo,
  env: { ...process.env, HOME: home, RELAY_HOME: home, RELAY_PORT: port, RELAY_MODEL: '', T3NFOLD_ROOTS: repo },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const astra = async (request) =>
  JSON.parse(
    (await promisify(execFile)(process.execPath, [
      resolve('build/src/chief-tool.js'), join(home, 'chief.sock'), JSON.stringify(request),
    ])).stdout,
  )
const cited = async () => {
  const { generation, ownerMessages } = await astra({ op: 'status' })
  return { generation, owner: [ownerMessages[0].owner], reason: 'The owner asked for it' }
}
let browser
try {
  await once(server.stdout, 'data')
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('http://127.0.0.1:' + port)
  const composer = page.getByLabel('Message to Astra')
  await composer.fill('Match both exports to the documented range.')
  await composer.press('Enter')
  await page.locator('.chief-user', { hasText: 'Match both exports' }).waitFor()

  // Two objectives with one title, each with its own worker.
  const work = []
  for (const text of ['The daily export', 'The monthly export']) {
    const { id } = await astra({ op: 'create', title: 'Export range', text, acceptance: 'The range matches', next: 'Assign', ...(await cited()) })
    const { thread } = await astra({ op: 'assign', issue: id, model: 'opus', readOnly: true, text: 'Compare the range', ...(await cited()) })
    work.push({ id, thread })
  }
  const [other, target] = work
  const shot = async (name) => {
    if (!process.env.RELAY_SHOTS) return
    mkdirSync(process.env.RELAY_SHOTS, { recursive: true })
    for (const [kind, width, height] of [['phone', 390, 844], ['desktop', 1360, 850]]) {
      await page.setViewportSize({ width, height })
      await row(target).evaluate((e) => e.scrollIntoView())
      await page.waitForTimeout(400)
      await page.screenshot({ path: join(process.env.RELAY_SHOTS, name + '-' + kind + '.png') })
    }
  }
  const row = ({ id }) => page.locator('.objective').filter({ has: page.locator('.objectiveHead', { hasText: `(${id})` }) })
  await page.getByRole('button', { name: 'Get briefing' }).click()
  await row(target).waitFor()

  // The label has its own draft. The one already started stays as it was.
  await composer.fill('An unrelated thought')
  await row(target).getByRole('button', { name: 'Redirect' }).click()
  await page.locator('.about', { hasText: target.id }).waitFor()
  assert.equal(await composer.inputValue(), '')
  await composer.fill('Compare the monthly range before anything else.')
  await shot('redirect-label')
  const before = t3.calls.length
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await row(target).getByText('No new direction to the worker is recorded yet.').waitFor()
  assert.equal(await page.locator('.about').count(), 0)
  assert.equal(await composer.inputValue(), 'An unrelated thought')
  const [message, ...more] = t3.calls.slice(before)
  assert.deepEqual(more, [], 'one message, to Astra only')
  assert.ok(message.text.includes(`About issue ${target.id} in project p, briefing `))
  assert.ok(!work.some((w) => w.thread.endsWith(message.threadId)))
  assert.equal(await page.locator('.direction').count(), 1)
  await shot('redirect-sent')

  // Refused attempts reach no worker, and the page does not call them a redirect.
  const { generation } = await astra({ op: 'status' })
  const redirect = { op: 'redirect', issue: target.id, thread: target.thread, text: 'Stop. Compare the monthly range first.', generation }
  await assert.rejects(astra({ ...redirect, generation: generation - 1 }), /latest owner instruction/)
  await assert.rejects(astra({ ...redirect, thread: other.thread }), /current assignment thread/)
  assert.equal(t3.calls.length, before + 1)
  await page.waitForTimeout(2500) // one more poll
  await row(target).getByText('No new direction to the worker is recorded yet.').waitFor()

  await astra(redirect)
  await row(target).getByText('Astra’s direction was sent to the worker:').waitFor()
  await row(target).getByText('Stop. Compare the monthly range first.').waitFor()
  await row(target).getByText('earlier passing checks on all open work need checking again').waitFor()
  assert.equal(await row(other).locator('.direction').count(), 0)
  const sent = t3.calls.slice(before + 1)
  assert.equal(sent.length, 1)
  assert.ok(target.thread.endsWith(sent[0].threadId))
  assert.match(sent[0].text, /Compare the monthly range first/)
  await shot('redirect-directed')
  assert.deepEqual(errors, [])
  console.log('Redirect passed: equal titles, own draft, one message to Astra, two refusals, and one direction to the intended worker.')
} finally {
  await browser?.close()
  server.kill()
  t3.stop()
  rmSync(home, { recursive: true, force: true })
}
