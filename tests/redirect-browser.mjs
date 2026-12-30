// A redirect from the page through the real service, command socket and Beads, against a stand-in T3. Astra is scripted.
// Run: npm run build && node --experimental-sqlite tests/redirect-browser.mjs. RELAY_SHOTS keeps screenshots, RELAY_TEST_PORT moves it.
import { chromium } from 'playwright'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
import { startT3 } from './t3-fixture.mjs'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'redirect-')))
const repo = join(home, 'project')
mkdirSync(repo)
execFileSync('git', ['init', '-q', '--initial-branch=main'], { cwd: repo })
symlinkSync(resolve('build'), join(repo, 'build'))
writeFileSync(join(home, 'session'), 'fixture')
// The installed bd, which does not answer while this file exists.
const hang = join(home, 'hang')
const bd = process.env.PATH.split(delimiter).map((dir) => join(dir, 'bd')).find((path) => existsSync(path))
mkdirSync(join(home, 'bin'))
writeFileSync(join(home, 'bin/bd'), `#!/bin/sh\nwhile [ -e '${hang}' ]; do sleep 0.5; done\nexec '${bd}' "$@"\n`, { mode: 0o755 })
const t3 = await startT3(home, [{ id: 'p', title: 'Sample app', workspaceRoot: repo }])
const port = process.env.RELAY_TEST_PORT || '4195'
const server = spawn(process.execPath, ['--experimental-sqlite', resolve('build/src/server.js')], {
  cwd: repo,
  env: { ...process.env, PATH: join(home, 'bin') + delimiter + process.env.PATH, HOME: home, RELAY_HOME: home, RELAY_PORT: port, RELAY_MODEL: '', T3NFOLD_ROOTS: repo },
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
  const press = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first().click()
  const alone = (thread) => thread.slice(thread.indexOf('/') + 1)
  const row = ({ id }) => page.locator('.objective').filter({ has: page.locator('.objectiveHead', { hasText: `(${id})` }) })
  // One worker's result passes its own check before the briefing.
  t3.assistantReply(alone(other.thread), 'The daily export matches.')
  let passed
  for (let i = 0; !passed && i < 20; i++) // the service must first see that the worker finished
    passed = await cited().then(({ generation }) => astra({ op: 'verify', issue: other.id, argv: [process.execPath, '-e', ''], generation }))
      .catch(async (e) => { if (i === 19) throw e; await page.waitForTimeout(1000) })
  assert.equal(passed.passed, true)
  await page.getByLabel('Conversation menu').click()
  await press('Get briefing')
  await press('Pin') // so the rows stay when a message is sent
  await row(target).waitFor()
  await row(other).getByText('Matching check passed').waitFor()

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
  assert.ok(message.text.includes(`Page redirect of issue ${target.id} in project p, worker ${target.thread}, briefing `))
  // The conversation shows the words and the objective. The whole choice stays in the record and in the link.
  const said = page.locator('.chief-user').last()
  assert.equal(await said.locator('p').innerText(), 'Compare the monthly range before anything else.')
  assert.doesNotMatch(await said.innerText(), /[0-9a-f]{8}-/)
  const briefing = /briefing ([0-9a-f-]{36})/.exec(message.text)[1]
  assert.ok((await said.getByRole('link', { name: 'About ' + target.id }).getAttribute('href')).startsWith('#evidence/' + briefing + '/'))
  assert.ok(!work.some((w) => w.thread.endsWith(message.threadId)))
  assert.equal(await page.locator('.direction').count(), 1)
  await shot('redirect-sent')

  // Refused attempts reach no worker, and the page does not call them a redirect.
  const { generation } = await astra({ op: 'status' })
  const redirect = { op: 'redirect', issue: target.id, thread: target.thread, text: 'Stop. Compare the monthly range first.', generation }
  await assert.rejects(astra({ ...redirect, generation: generation - 1 }), /latest owner instruction/)
  await assert.rejects(astra({ ...redirect, thread: other.thread }), /current assignment thread/)
  // The reviewer's probe: another issue with its own worker, a valid pair that the owner did not choose.
  const { ownerMessages } = await astra({ op: 'status' })
  const astray = { ...redirect, issue: other.id, thread: other.thread }
  for (const extra of [{}, { op: 'follow' }, { owner: [ownerMessages[0].owner], reason: 'The owner asked' }])
    await assert.rejects(astra({ ...astray, ...extra }), /Nothing was sent/)
  assert.equal(t3.calls.length, before + 1)
  await page.waitForTimeout(2500) // one more poll
  await row(target).getByText('No new direction to the worker is recorded yet.').waitFor()

  // The second probe: an unrelated question changes nothing about the open choice.
  await composer.fill('What time was the last check?')
  await press('Send')
  await page.locator('.chief-user', { hasText: 'What time was the last check?' }).waitFor()
  const open = async () => (await astra({ op: 'status' })).openRedirects.map((x) => [x.issue, x.worker])
  const steer = async (change) => astra({ ...redirect, ...change, generation: (await astra({ op: 'status' })).generation })
  const asked = t3.calls.length
  await assert.rejects(steer({ issue: other.id, thread: other.thread }), /Nothing was sent/)
  assert.deepEqual(await open(), [[target.id, 'current']])
  // A second choice, for the other objective. Each reply must now name the choice it carries out.
  await row(other).getByRole('button', { name: 'Redirect' }).click()
  await composer.fill('Check the daily totals.')
  await press('Send')
  await row(other).getByText('No new direction to the worker is recorded yet.').waitFor()
  const [second] = (await astra({ op: 'status' })).ownerMessages
  await assert.rejects(steer({}), /Nothing was sent/)
  await assert.rejects(steer({ owner: [second.owner], reason: 'The owner chose it' }), /Nothing was sent/)
  assert.equal(t3.calls.length, asked + 1, 'only the owner\'s own message')
  await shot('redirect-two-open')
  await steer({ owner: [message.messageId], reason: 'The owner chose it' })
  await row(target).getByText('Astra’s direction was sent to the worker:').waitFor()
  await row(target).getByText('Stop. Compare the monthly range first.').waitFor()
  await row(target).getByText('earlier passing checks on all open work need checking again').waitFor()
  await row(other).getByText('No new direction to the worker is recorded yet.').waitFor()
  const sent = t3.calls.slice(asked + 1)
  assert.equal(sent.length, 1)
  assert.ok(target.thread.endsWith(sent[0].threadId))
  assert.match(sent[0].text, /Compare the monthly range first/)
  await shot('redirect-directed')
  // Carried out. The other worker can now be steered as before.
  await steer({ issue: other.id, thread: other.thread, text: 'Check the daily totals.' }) // the last open choice
  assert.deepEqual(await open(), [])
  await steer({ issue: other.id, thread: other.thread, op: 'follow', text: 'Check the daily export once more.' })
  assert.ok(other.thread.endsWith(t3.calls.at(-1).threadId))

  // The message ended the other objective's pass. Its earlier check is still listed.
  await press('Get a fresh briefing')
  await row(other).getByText('Open work unverified').waitFor()
  await row(other).getByText('1 passed', { exact: false }).waitFor()
  await shot('redirect-stale-check')

  // The worker is replaced while a draft for it is open. The draft survives, and reaches the new worker only once chosen again.
  await row(target).getByRole('button', { name: 'Redirect' }).click()
  await composer.fill('Stop at March.')
  await astra({ op: 'stop', thread: target.thread })
  const { thread: replacement } = await astra({ op: 'assign', issue: target.id, model: 'opus', readOnly: true, text: 'Start again', ...(await cited()), owner: [ownerMessages.at(-1).owner] })
  const count = t3.calls.length
  await press('Send')
  await page.getByRole('alert').getByText('changed after you chose Redirect').waitFor()
  assert.equal(t3.calls.length, count)
  assert.equal(await composer.inputValue(), 'Stop at March.')
  await shot('redirect-replaced')
  await page.waitForTimeout(2500) // one more poll
  await row(target).getByRole('button', { name: 'Redirect' }).click()
  await press('Send')
  await page.locator('.about').waitFor({ state: 'detached' })
  await assert.rejects(steer({ text: 'Stop at March.' }), /current assignment thread/)
  assert.equal(t3.calls.length, count + 1)

  // The reviewer's third probe: stopped, chosen again, and started by the new reply. The first choice does not come back.
  const gone = row(target).getByText('The worker was stopped before your message reached it.')
  const choose = async (text) => {
    await row(target).getByRole('button', { name: 'Redirect' }).click()
    await composer.fill(text)
    await press('Send')
    await page.locator('.about').waitFor({ state: 'detached' })
    return (await astra({ op: 'status' })).ownerMessages.find((m) => m.text.startsWith(text)).owner
  }
  const ended = (await astra({ op: 'status' })).openRedirects[0].owner
  await astra({ op: 'stop', thread: replacement })
  await gone.waitFor()
  assert.deepEqual(await open(), [])
  await steer({ issue: other.id, thread: other.thread, op: 'follow', text: 'Carry on.' }) // other work needs no citation
  await shot('redirect-stopped')
  const again = await choose('Stop at April.')
  await gone.waitFor({ state: 'detached' })
  await steer({ thread: replacement, text: 'Stop at April.' })
  await row(target).getByText('Astra’s direction was sent to the worker:').waitFor()
  assert.deepEqual(await open(), [])
  await page.waitForTimeout(2500) // one more poll, with the worker running again
  assert.deepEqual(await open(), [])
  assert.equal(await gone.count(), 0)
  const quiet = t3.calls.length
  await assert.rejects(steer({ thread: replacement, owner: [ended], reason: 'The owner chose it' }), /Nothing was sent/)
  assert.equal(t3.calls.length, quiet)
  await steer({ thread: replacement, op: 'follow', text: 'Report when done.' })
  await row(target).getByText('Stop at April.').waitFor() // the next reply is not credited to a choice
  await shot('redirect-chosen-again')

  // Stopped and replaced after the message was sent. The new worker does not inherit the words, and the page says so.
  const unread = await choose('Stop at March.')
  await astra({ op: 'stop', thread: replacement })
  const typed = (await astra({ op: 'status' })).ownerMessages.find((m) => m.text.startsWith('What time')).owner
  const assign = async (owner) => astra({ op: 'assign', issue: target.id, model: 'opus', readOnly: true, text: 'Start over', ...(await cited()), owner: [owner] })
  for (const owner of [unread, again, ended]) await assert.rejects(assign(owner), /until it ends/)
  const { thread: third } = await assign(typed)
  await gone.waitFor()
  assert.deepEqual(await open(), [])
  const waiting = t3.calls.length
  for (const thread of [replacement, third])
    await assert.rejects(steer({ thread, text: 'Stop at March.', owner: [unread], reason: 'The owner chose it' }))
  assert.equal(t3.calls.length, waiting)
  await shot('redirect-lost')
  await choose('Stop at March.')
  await gone.waitFor({ state: 'detached' })
  await steer({ thread: third, text: 'Stop at March.' })
  assert.ok(third.endsWith(t3.calls.at(-1).threadId))

  // The tracker stops answering, so the last complete check grows old. The page says so, and recovers by itself.
  await row(target).getByText('Stop at March.').waitFor()
  writeFileSync(hang, '')
  const age = page.locator('.exception').getByText('Astra’s work has not been checked in the last minute.')
  await age.waitFor({ timeout: 100000 })
  await shot('stale-supervision')
  rmSync(hang)
  await age.waitFor({ state: 'detached', timeout: 40000 })

  // The owner closes the objective in the isolated tracker, over Astra's claim, while a choice is open. Other steering was held back until then.
  await choose('Stop at May.')
  await assert.rejects(steer({ issue: other.id, thread: other.thread, op: 'follow', text: 'Carry on.' }), /Nothing was sent/)
  const tracker = join(home, 'beads', readdirSync(join(home, 'beads')).find((x) => x.startsWith('project-')), '.beads')
  await promisify(execFile)(bd, ['close', target.id, '--force', '--reason', 'Not needed'], { cwd: home, env: { ...process.env, HOME: home, BEADS_DIR: tracker } })
  await row(target).getByText('The objective was closed before your message reached its worker.').waitFor({ timeout: 20000 })
  assert.deepEqual(await open(), [])
  await steer({ issue: other.id, thread: other.thread, op: 'follow', text: 'Carry on.' })
  assert.ok(other.thread.endsWith(t3.calls.at(-1).threadId))
  await shot('redirect-closed')
  assert.deepEqual(errors, [])
  console.log('Redirect passed: equal titles, own draft, one message to Astra, wrong pair refused before and after a question, two open choices kept apart, old generation and replaced worker refused, ended choices kept ended through a stop, a restart of the worker, a new worker and closure, one direction to the intended worker, a stale check and stale supervision.')
} finally {
  await browser?.close()
  server.kill()
  t3.stop()
  rmSync(home, { recursive: true, force: true })
}
