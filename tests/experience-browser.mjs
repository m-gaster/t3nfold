// Returning to Astra against mocked responses. Nothing here reaches T3, a t3nfold server or a microphone.
// Run: node tests/experience-browser.mjs. Set RELAY_SHOTS to a folder to keep screenshots.
process.env.RELAY_PORT = '1' // an unmocked request fails instead of finding the real t3nfold
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { ago, ask, calm, check, late, snapshot, task } from './experience-fixture.mjs'

const { createServer } = await import('vite')
const shots = process.env.RELAY_SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const sizes = [[1360, 850], [1024, 768], [390, 844], [360, 640], [390, 500], [844, 390], [360, 380]] // the last leaves room for a phone keyboard

let chief, state, coverage, inboxAge
const reset = () => { chief = calm(); state = snapshot(); coverage = check(); inboxAge = 5 }
reset()
const posts = []
let silent = false // answers nothing, as when the service hangs
const dev = await createServer({ server: { port: 0, hmr: false }, logLevel: 'error' })
let browser
try {
  await dev.listen()
  const base = 'http://127.0.0.1:' + dev.httpServer.address().port
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/api/**', async (route) => {
    if (silent) return
    const path = new URL(route.request().url()).pathname
    if (route.request().method() === 'POST') posts.push({ path, ...route.request().postDataJSON() })
    if (path === '/api/state' || path === '/api/prefs') return route.fulfill({ json: state })
    if (path === '/api/act') return route.fulfill({ json: state })
    if (path === '/api/chief') return route.fulfill({ json: { ...chief, check: coverage, now: ago(0), inbox: ago(inboxAge) } })
    errors.push('Unexpected request: ' + path)
    return route.abort()
  })
  // A silent stream stands in for the microphone, and the page drives what the service would report.
  await page.addInitScript(() => {
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream
    const real = window.fetch
    window.fetch = (path, init) => {
      if (path !== '/api/chief/voice') return real(path, init)
      if (init.body !== '{}') return Promise.resolve(new Response('{}'))
      window.talks = (window.talks ?? 0) + 1
      return Promise.resolve(new Response(new ReadableStream({
        start(c) {
          window.speech = (event) => c.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'))
          window.speech({ session: 's' })
          init.signal.addEventListener('abort', () => c.error(init.signal.reason))
        },
      })))
    }
  })
  const shot = async (name) => {
    if (!shots) return
    await page.waitForTimeout(400) // let the entrance animation finish
    await page.screenshot({ path: join(shots, name + '.png') })
  }
  const size = (width, height) => page.setViewportSize({ width, height })
  const card = page.locator('.chief .standing')
  const composer = page.getByLabel('Message to Astra')
  const load = async () => { await page.goto('about:blank'); await page.goto(base); await page.locator('main h1').waitFor() }
  const openAstra = async () => { await page.keyboard.press('a'); await composer.waitFor() }
  const shut = async () => { await page.keyboard.press('Escape'); await page.locator('dialog').waitFor({ state: 'detached' }) }
  /** On screen, uncovered and inside the window. */
  const reachable = async (locator, name) => {
    const at = await locator.evaluate((e) => {
      const r = e.getBoundingClientRect()
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return { ok: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5 && !!hit && (e.contains(hit) || hit.contains(e)), r: [r.x, r.y, r.right, r.bottom].map(Math.round) }
    })
    assert.ok(at.ok, name + ' at ' + JSON.stringify(page.viewportSize()) + ': ' + at.r)
  }

  // The return to design for: 150 new records, 40 automated turns and nothing waiting.
  const quiet = 'No requests in visible work'
  await load()
  await page.locator('main h1', { hasText: quiet }).waitFor()
  await openAstra()
  await card.getByText(quiet + '.').waitFor()
  await page.getByText('150 new records since your last review').waitFor()
  assert.equal(await page.getByRole('alert').count(), 0)
  assert.equal(await page.getByRole('log').locator('article').count(), 82)
  assert.deepEqual(posts, [], 'returning sends nothing')
  await shot('quiet-desktop')
  await size(390, 844)
  await shot('quiet-phone')

  // Every other state, on all three pages. None of them may read as quiet.
  const unknown = 'Cannot confirm requests in visible work'
  const onHold = 'No requests to answer in visible work'
  const cases = {
    'tracker': [unknown, 'A task tracker could not be read.', () => { coverage = check({ gaps: ['tracker'] }) }],
    'two outages': [unknown, 'The state of some active work could not be confirmed.', () => { coverage = check({ gaps: ['tracker', 'worker'] }) }],
    'stale check': [unknown, 'Astra’s work has not been checked in the last minute.', () => { coverage = check({ at: ago(75) }) }],
    'stale Inbox': [unknown, 'The Inbox has not been read in the last 90 seconds.', () => { inboxAge = 120 }],
    'T3 offline': [unknown, 'T3 is offline.', () => { chief.online = state.online = false }],
    'Astra stopped': [unknown, 'Astra was stopped by an error.', () => { chief.status = 'error' }],
    'unconfirmed message': [unknown, 'is not confirmed yet', () => { chief.sends = [{ text: 'Go on', refused: false }] }],
    'missing history': [quiet + ', but its history is incomplete', 'Some recorded activity is unavailable.', () => { coverage = check({ incomplete: true }) }],
    'on hold': [onHold, 'On hold: 1 question on paused work.', () => { chief.held = [{ id: 'h', text: 'Name?', why: 'paused' }] }],
    'refused message': ['A message did not reach Astra', 'will not be sent again', () => { chief.unconfirmed = [{ text: 'Go on', sent: false }] }],
  }
  await size(1360, 850)
  for (const [name, [heading, detail, set]] of Object.entries(cases)) {
    reset()
    set()
    await load()
    const exact = new RegExp('^' + heading + '\\.$')
    await page.locator('main h1', { hasText: exact }).waitFor()
    if (!name.startsWith('refused')) await page.locator('main', { hasText: detail }).waitFor()
    await page.keyboard.press('i')
    await page.locator('.inboxPanel .standing strong').filter({ hasText: exact }).waitFor()
    await shut()
    await openAstra()
    await card.locator('strong[role=status]').filter({ hasText: exact }).waitFor()
    await card.getByText(detail).waitFor()
    assert.equal(await page.getByText(quiet + '.', { exact: true }).count(), 0, name)
    if (name === 'two outages') {
      await card.getByText('A task tracker could not be read.').waitFor()
      await shot('unknown-desktop')
      await size(390, 844)
      await shot('unknown-phone')
      await size(1360, 850)
      // One recovers. The other stays.
      coverage = check({ gaps: ['worker'] })
      await card.getByText('A task tracker could not be read.').waitFor({ state: 'detached' })
      await card.getByText(detail).waitFor()
      coverage = check()
      await card.getByText(quiet + '.', { exact: true }).waitFor()
    }
    if (name === 'missing history') {
      await shot('history-desktop')
      assert.equal(await card.getByRole('button').count(), 0, 'nothing dismisses it')
    }
    if (name === 'on hold') await shot('held-desktop')
  }

  // A service that stops answering is noticed without a failed request.
  reset()
  await load()
  await page.locator('main h1', { hasText: quiet }).waitFor()
  silent = true
  await page.locator('main h1', { hasText: unknown }).waitFor({ timeout: 25000 })
  await page.getByText('t3nfold is not responding.').first().waitFor()
  silent = false

  // A worker that waits shows before Astra asks, once, with its issue. Approving reaches its thread.
  reset()
  state = snapshot([task('w3')])
  chief.workers = { 'fixture/w3': 'app-3' }
  await load()
  await openAstra()
  await card.getByText('Needs you.').waitFor()
  await card.getByText('Astra’s worker on app-3').waitFor()
  assert.equal(await card.getByText('more after this').count(), 0)
  await shot('worker-desktop')
  await size(390, 844)
  await shot('worker-phone')
  await size(1360, 850)
  await card.getByRole('button', { name: /^Approve/ }).click()
  await page.waitForTimeout(300)
  const acted = posts.findLast((p) => p.path === '/api/act')
  assert.equal(acted.id, 'fixture/w3')
  assert.deepEqual(acted.action, { type: 'decide', request: 'req-w3', approve: true })

  // A missed deadline stays on every page and inside dialogs until it is answered.
  reset()
  chief.asks = [late()]
  await load()
  const banner = page.locator('.interrupt').filter({ visible: true })
  const overdue = async (where) => {
    await banner.getByText('Still open.').waitFor()
    assert.equal(await banner.count(), 1, where)
    await reachable(banner.getByRole('button', { name: 'Answer' }), where)
  }
  await overdue('Focus')
  await shot('late-focus-desktop')
  await page.keyboard.press('i')
  await overdue('Inbox')
  await page.locator('.astraRow').getByText('1 request for you').waitFor()
  await shut()
  await page.getByRole('button', { name: 'Settings and activity' }).click()
  await overdue('a dialog')
  await banner.getByRole('button', { name: 'Answer' }).click()
  await overdue('Astra')
  await page.waitForTimeout(100)
  assert.ok(await page.getByLabel('Answer: ' + ask().text).evaluate((e) => e === document.activeElement))

  // With the banner, a question and the longest Talk notice, the composer and Send stay in reach at every size.
  const long = 'Keep the documented range and the old column order, and then tell me about the second worker. '.repeat(3).trim()
  await page.getByRole('button', { name: 'Talk', exact: true }).click()
  await page.waitForFunction(() => window.speech)
  await page.evaluate((text) => { window.speech({ listening: true }); window.speech({ heard: { id: 'h', text, state: 'failed' } }) }, long)
  const notice = page.locator('.chiefTalk [role=status]')
  await notice.getByText('Not confirmed').waitFor()
  const end = page.getByRole('button', { name: 'End conversation' })
  await composer.fill('A draft')
  const measured = []
  for (const [w, h] of sizes) {
    await size(w, h)
    await page.waitForTimeout(100)
    for (const [locator, name] of [[banner.getByRole('button', { name: 'Answer' }), 'Answer'], [composer, 'composer'], [page.getByRole('button', { name: 'Send', exact: true }), 'Send'], [end, 'End']])
      await reachable(locator, name)
    // The whole notice can be read, by scrolling it if needed.
    const fit = await notice.evaluate((e) => ({ w: e.scrollWidth - e.clientWidth, h: e.scrollHeight - e.clientHeight, y: getComputedStyle(e).overflowY }))
    assert.ok(fit.w <= 0 && (fit.h <= 0 || fit.y === 'auto'), 'notice at ' + [w, h] + JSON.stringify(fit))
    assert.ok(await page.locator('dialog.chief').evaluate((e) => e.scrollWidth <= e.clientWidth), 'sideways at ' + [w, h])
    const height = (s) => page.locator(s).evaluate((e) => Math.round(e.getBoundingClientRect().height))
    measured.push({ size: w + '×' + h, conversation: await height('.chief .messages'), card: await height('.chiefPanels'), notice: await height('.chiefTalk') })
    await shot(`talk-late-${w}x${h}`)
  }
  console.table(measured)
  assert.equal(await page.evaluate(() => window.talks), 1, 'resizing keeps the same conversation')
  assert.equal(await composer.inputValue(), 'A draft')
  await size(1360, 850)
  await end.click()

  chief.asks = []
  await banner.waitFor({ state: 'detached' })
  await card.getByText(quiet + '.').waitFor()

  assert.deepEqual(errors, [])
  console.log('Return to Astra passed: quiet, unknown, held, incomplete history, worker request, missed deadline, Talk and every size.')
} finally {
  await browser?.close()
  await dev.close()
}
