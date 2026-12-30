// Returning to Astra against mocked responses. Nothing here reaches T3, a t3nfold server or a microphone.
// Run: node tests/experience-browser.mjs. Set RELAY_SHOTS to a folder to keep screenshots.
process.env.RELAY_PORT = '1' // an unmocked request fails instead of finding the real t3nfold
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { ago, ask, briefing, calm, check, grouped, late, setup, snapshot, task } from './experience-fixture.mjs'

const { createServer } = await import('vite')
const shots = process.env.RELAY_SHOTS
if (shots) mkdirSync(shots, { recursive: true })
const sizes = [[1360, 850], [1024, 768], [390, 844], [360, 640], [390, 500], [844, 390], [360, 380]] // the last leaves room for a phone keyboard

let chief, state, coverage, inboxAge
const reset = () => { chief = calm(); state = snapshot(); coverage = check(); inboxAge = 5 }
reset()
const posts = []
let older // an earlier briefing that can still be opened
let drop = false // loses the next answer to a message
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
    const { pathname: path, searchParams } = new URL(route.request().url())
    const asked = searchParams.get('briefing') ?? undefined
    if (route.request().method() === 'POST') {
      posts.push({ path, ...route.request().postDataJSON() })
      if (drop && path === '/api/chief') { drop = false; return route.abort() }
    }
    if (path === '/api/state' || path === '/api/prefs') return route.fulfill({ json: state })
    if (path === '/api/chat') return route.fulfill({ json: { entries: [], draft: '' } })
    if (path === '/api/act') return route.fulfill({ json: state })
    if (path === '/api/chief') return route.fulfill({ json: { ...chief, check: coverage, now: ago(0), inbox: ago(inboxAge), asked, opened: older && asked === older.id ? older : undefined } })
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
  /** A fresh return in the same tab, without what was left there. */
  const load = async (hash = '') => {
    await page.evaluate(() => sessionStorage.clear()).catch(() => {})
    await page.goto('about:blank')
    await page.goto(base + '/' + hash)
    await page.locator(hash ? '.inboxPanel .row, .inboxPanel .standing' : '.standing strong').first().waitFor()
  }
  const button = (name, exact = true) => page.getByRole('button', { name, exact }).filter({ visible: true })
  const log = page.getByRole('log')
  /** The message at the top of the conversation, and how far it sits below the edge. */
  const top = () => log.evaluate((l) => {
    const edge = l.getBoundingClientRect().top
    const e = [...l.children].find((c) => c.id && c.getBoundingClientRect().bottom > edge + 1)
    return [e.id, Math.round(e.getBoundingClientRect().top - edge)]
  })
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

  /** Latest has its own space, so it covers neither the conversation nor Send. */
  const clear = async (where) => {
    await reachable(button('Latest'), 'Latest, ' + where)
    const [latest, ...others] = await Promise.all([button('Latest'), log, composer, button('Send')].map((x) => x.boundingBox()))
    for (const o of others)
      assert.ok(latest.x + latest.width <= o.x || o.x + o.width <= latest.x || latest.y + latest.height <= o.y || o.y + o.height <= latest.y, 'Latest covers something, ' + where)
  }

  // The return to design for: 150 new records, 40 automated turns and nothing waiting. Astra opens first.
  const quiet = 'No requests in visible work'
  for (const [name, w, h] of [['desktop', 1360, 850], ['phone', 390, 844]]) {
    await size(w, h)
    await load()
    await card.getByText(quiet + '.').waitFor()
    // The quiet page gives no totals. They are in Evidence, with their capture time.
    assert.doesNotMatch(await page.locator('.astraCard').innerText(), /record|150/)
    assert.doesNotMatch(await page.locator('.cardLinks').innerText(), /\d+ new/)
    assert.equal(await page.getByRole('alert').count(), 0)
    assert.equal(await log.locator('article').count(), 82)
    // The last exchange is on screen without a click, and one click away from anywhere else.
    assert.deepEqual(await top(), ['m-owner-last', 0])
    assert.ok(await log.evaluate((l) => l.querySelector('#m-owner-reply').getBoundingClientRect().bottom < l.getBoundingClientRect().bottom))
    assert.ok(await page.evaluate(() => document.activeElement === document.body), 'keys work at once')
    await clear(name)
    await shot('quiet-' + name)
    await button('Latest').click()
    assert.ok(await log.evaluate((l) => l.scrollHeight - l.scrollTop - l.clientHeight < 2))
    assert.equal(await button('Latest').count(), 0)
    await button(/^Your last message/).click()
    assert.deepEqual(await top(), ['m-owner-last', 0])
  }
  assert.deepEqual(posts, [], 'returning sends nothing')

  // A place you left in this tab is kept through another page and a reload.
  await size(1360, 850)
  await log.evaluate((l) => l.scrollTo(0, l.querySelector('#m-a20').offsetTop))
  await page.waitForTimeout(100)
  const left = await top()
  await page.keyboard.press('i')
  await page.locator('.inboxPanel .standing strong', { hasText: quiet }).waitFor()
  assert.equal(new URL(page.url()).hash, '#inbox/Inbox')
  await page.goBack()
  await log.waitFor()
  assert.deepEqual(await top(), left)
  await page.reload()
  await log.locator('article').first().waitFor()
  assert.deepEqual(await top(), left)

  // Every other state, in the Inbox and on Astra. None of them may read as quiet.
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
    await load('#inbox/Inbox')
    const exact = new RegExp('^' + heading + '\\.$')
    if (!name.startsWith('refused')) await page.locator('.inboxPanel', { hasText: detail }).waitFor()
    await page.locator('.inboxPanel .standing strong').filter({ hasText: exact }).waitFor()
    await shut()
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
  await load('#inbox/Inbox')
  await page.locator('.inboxPanel .standing strong', { hasText: quiet }).waitFor()
  silent = true
  await page.locator('.inboxPanel .standing strong', { hasText: unknown }).waitFor({ timeout: 25000 })
  await page.getByText('t3nfold is not responding.').first().waitFor()
  silent = false

  // A worker that waits shows before Astra asks, once, with its issue. Approving reaches its thread.
  reset()
  state = snapshot([task('w3')])
  chief.workers = { 'fixture/w3': 'app-3' }
  await load()
  await card.getByText('Needs you.').waitFor()
  await card.getByText('Astra’s worker on app-3').waitFor()
  await page.keyboard.press('i')
  await page.locator('.row', { hasText: 'Astra’s worker on app-3' }).waitFor()
  await shut()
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
  await load('#inbox/Inbox')
  const banner = page.locator('.interrupt').filter({ visible: true })
  const overdue = async (where) => {
    await banner.getByText('Still open.').waitFor()
    assert.equal(await banner.count(), 1, where)
    await reachable(banner.getByRole('button', { name: 'Answer' }), where)
  }
  await overdue('Inbox')
  await page.locator('.inboxPanel .row, .astraRow').filter({ hasText: /Should the export keep|1 request for you/ }).first().waitFor()
  await shot('late-inbox-desktop')
  await shut()
  await page.getByRole('button', { name: 'Settings and activity' }).click()
  await overdue('a dialog')
  await banner.getByRole('button', { name: 'Answer' }).click()
  await overdue('Astra')
  await page.waitForTimeout(100)
  assert.ok(await page.getByLabel('Answer: ' + ask().text).evaluate((e) => e === document.activeElement))

  // With the banner, a question, the longest Talk notice and every panel, nothing goes out of reach at any size.
  const long = 'Keep the documented range and the old column order, and then tell me about the second worker. '.repeat(3).trim()
  const talk = async () => {
    await page.evaluate(() => { window.speech = undefined })
    await button('Talk').click()
    await page.waitForFunction(() => window.speech)
    await page.evaluate((text) => { window.speech({ listening: true }); window.speech({ heard: { id: 'h', text, state: 'failed' } }) }, long)
  }
  await talk()
  const notice = page.locator('.chiefTalk [role=status]')
  await notice.getByText('Not confirmed').waitFor()
  const end = button('End conversation')
  await composer.fill('A draft')
  const height = (s) => page.locator(s).evaluate((e) => Math.round(e.getBoundingClientRect().height))
  const show = async (view) => { if (await button(view).count()) await button(view).first().click() }
  const measured = []
  await button(/^Summary/).first().click()
  await button('Edit summary').click()
  for (const [w, h] of sizes) for (const side of ['Summary', 'Decisions', 'Evidence']) {
    await size(w, h)
    await page.waitForTimeout(60)
    const views = w < 900 && h < 750
    if (views) await page.locator('.views button').nth(2).click()
    await page.locator('.sideHead').getByRole('button', { name: side, exact: true }).click()
    if (side === 'Evidence' && !(await page.locator('#chief-feedback').isVisible())) await page.getByText('Optional feedback', { exact: true }).click()
    for (const [locator, name] of [[banner.getByRole('button', { name: 'Answer' }), 'Answer'], [composer, 'composer'], [button('Send'), 'Send'], [end, 'End'], [button('Close ' + side.toLowerCase()), 'Close']])
      await reachable(locator, name + ' with ' + side)
    // The whole notice can be read, by scrolling it if needed.
    const fit = await notice.evaluate((e) => ({ w: e.scrollWidth - e.clientWidth, h: e.scrollHeight - e.clientHeight, y: getComputedStyle(e).overflowY }))
    assert.ok(fit.w <= 0 && (fit.h <= 0 || fit.y === 'auto'), 'notice at ' + [w, h] + JSON.stringify(fit))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), 'page scroll at ' + [w, h])
    const row = { size: w + '×' + h, side, panel: await height('.astraSide'), notice: await height('.chiefTalk') }
    await shot(`panel-${side}-${w}x${h}`)
    if (views) {
      await button('Status').click()
      row.status = await height('.astraCard')
      if (side === 'Summary') await shot(`status-${w}x${h}`)
      await button('Conversation').click()
      row.conversation = await height('.messages')
      await clear(w + '×' + h)
      if (side === 'Summary') await shot(`talk-${w}x${h}`)
      assert.ok(Math.min(row.panel, row.status, row.conversation) >= 130, JSON.stringify(row))
    } else {
      row.conversation = await height('.messages')
      await clear(w + '×' + h)
      assert.ok(row.conversation >= 160, JSON.stringify(row))
    }
    measured.push(row)
  }
  console.table(measured.filter((r) => r.side === 'Evidence'))

  // Answering from the banner reaches the question at every size.
  for (const [w, h] of sizes) {
    await size(w, h)
    await banner.getByRole('button', { name: 'Answer' }).click()
    const field = page.getByLabel('Answer: ' + ask().text)
    await page.waitForFunction(() => document.activeElement?.closest('.chief-ask'))
    await reachable(field, 'answer field')
    await field.fill('Keep it')
    const sendAnswer = page.getByRole('button', { name: 'Send answer' })
    await sendAnswer.scrollIntoViewIfNeeded()
    await reachable(sendAnswer, 'Send answer')
  }
  assert.equal(await page.evaluate(() => window.talks), 1, 'panels and resizing keep the same conversation')
  assert.equal(await composer.inputValue(), 'A draft')
  await size(1360, 850)

  // Resizing while typing keeps the text, cursor, panel, place in the conversation and Talk.
  await button(/^Evidence/).first().click()
  await size(390, 844)
  await log.evaluate((l) => l.scrollTo(0, l.querySelector('#m-a10').offsetTop))
  await composer.focus()
  await composer.evaluate((e) => e.setSelectionRange(3, 3))
  await page.waitForTimeout(100)
  const reading = (await top())[0]
  for (const [w, h] of [[390, 500], [844, 390], [390, 844]]) await size(w, h), await page.waitForTimeout(120)
  assert.equal((await top())[0], reading)
  assert.ok(await page.locator('.astraSide[aria-label=Evidence]').isVisible())
  assert.deepEqual(await composer.evaluate((e) => [e === document.activeElement, e.value, e.selectionStart]), [true, 'A draft', 3])
  assert.equal(await end.count(), 1)

  // Leaving Astra, or covering it, ends Talk. Words that did not arrive stay on the card.
  chief.unconfirmed = [{ text: 'Hold the second worker', sent: false }]
  await page.getByRole('button', { name: 'Settings and activity' }).click()
  await notice.getByText('Conversation ended').waitFor()
  await page.keyboard.press('Escape')
  await size(1360, 850)
  await talk()
  await button('Inbox').click()
  await page.locator('.inboxPanel').waitFor()
  chief.asks = []
  await shut()
  assert.equal(await button('Talk').count(), 1)
  await card.getByText('“Hold the second worker” will not be sent again.').waitFor()
  await page.reload()
  await card.getByText('“Hold the second worker” will not be sent again.').waitFor()
  await banner.waitFor({ state: 'detached' })

  // Every draft survives a reload, and a retry reuses its command.
  reset()
  chief.asks = [late()]
  await load()
  await composer.fill('Look at app-3 again.')
  await page.getByLabel('Answer: ' + ask().text).fill('Keep the old order.')
  await button(/^Evidence/).click()
  await page.getByText('Optional feedback', { exact: true }).click()
  await page.locator('#chief-feedback').fill('Fewer updates.')
  drop = true
  await button('Send').click()
  await page.locator('.writer [role=alert]').waitFor()
  await page.reload()
  assert.equal(await composer.inputValue(), 'Look at app-3 again.')
  assert.equal(await page.getByLabel('Answer: ' + ask().text).inputValue(), 'Keep the old order.')
  await page.locator('.astraSide[aria-label=Evidence]').waitFor()
  assert.ok(!(await page.locator('#chief-feedback').isVisible()), 'feedback starts closed')
  await page.getByText('Optional feedback', { exact: true }).click()
  assert.equal(await page.locator('#chief-feedback').inputValue(), 'Fewer updates.')
  await button('Send').click()
  await page.waitForFunction(() => !document.querySelector('[aria-label="Message to Astra"]').value)
  const [once, again] = posts.filter((p) => p.text === 'Look at app-3 again.')
  assert.equal(once.command, again.command)

  // Evidence. Two objectives share a title, so the issue ID separates their rows, addresses and buttons.
  reset()
  chief.feedback = undefined
  await load()
  await button(/^Evidence/).click()
  const objective = (id) => page.locator('.objective').filter({ has: page.locator('.objectiveHead', { hasText: `(${id})` }) })
  const row = objective('app-0')
  assert.equal(await page.locator('.objectiveHead', { hasText: 'Export range' }).count(), 2)
  await row.getByText('Closure recorded at the receipt revision').waitFor()
  await row.getByText('Checks: New: 1 failed, 1 passed.').waitFor()
  await row.getByText('Records: 10 new, 2 reviewed before.').waitFor()
  assert.equal(await row.getByRole('link', { name: 'Thread in T3' }).getAttribute('href'), 'https://app.t3.codes/threads/fixture/w0')
  // Doubt comes first: failed, then unavailable.
  const heads = await page.locator('.objectiveHead').allInnerTexts()
  assert.match(heads[0], /app-4\)/)
  assert.match(heads[3], /app-2\)/)
  await page.getByText('Includes 150 not shown in closed rows and notes. Leaves 2 reviewed earlier. Later records are not included.').waitFor()
  await button('Mark 150 new records reviewed').waitFor()
  await page.getByText(/^Captured .+ · Sample app · 150 new records, 2 reviewed before$/).waitFor()

  // Work recorded after the capture is named apart, and changes none of its totals.
  assert.equal(await page.getByText('Newer activity:').count(), 0)
  coverage = check({ newer: { briefing: chief.briefing.id, count: 3, at: ago(30) } })
  const newer = page.getByText(/^Newer activity: 3 records since this capture, the last .+\. Not included below\.$/)
  await newer.waitFor()
  await button('Mark 150 new records reviewed').waitFor()
  assert.doesNotMatch(await page.locator('.astraCard').innerText(), /record|150/)
  await shot('newer-desktop')
  await size(390, 844)
  await reachable(newer, 'newer activity')
  await clear('with newer activity')
  await shot('newer-phone')
  await size(390, 500)
  await reachable(newer, 'newer activity')
  await shot('newer-390x500')
  await size(1360, 850)
  coverage = check({ newer: { briefing: 'another', count: 3, at: ago(30) } })
  await newer.waitFor({ state: 'detached' })
  await shot('evidence-closed-desktop')
  await row.locator('.objectiveHead').click()
  await page.getByText('Includes 143 not shown in closed rows and notes.', { exact: false }).waitFor()
  const line = (name) => row.locator('tr', { has: page.getByRole('rowheader', { name }) }).locator('td')
  assert.deepEqual(await line('Worker’s claim').allInnerTexts(), ['Export passes. · 902', 'Worker outcome report for objective 0. ' + 'Mechanical detail. '.repeat(20).trim() + ' · 6 +1'])
  assert.deepEqual(await line('Closure').allInnerTexts(), ['–', 'No closure receipt in this briefing'])
  // A setup is always whole, and a note opens on request.
  assert.equal(await row.locator('#record-901 .sourceText').innerText(), setup)
  assert.equal(await row.locator('#record-8').count(), 0)
  await row.getByRole('button', { name: 'Show 3 notes' }).click()
  await row.locator('#record-8').waitFor()
  await shot('evidence-open-desktop')
  await row.getByRole('button', { name: 'Hide 3 notes' }).click()
  await line('Independent check').getByRole('button').click()
  const nowAt = (id) => page.locator('#record-' + id).evaluate((e) => Math.abs(e.getBoundingClientRect().top - e.closest('.sideBody').getBoundingClientRect().top) < 2)
  assert.ok(await nowAt(7))
  const opened = chief.briefing.id
  const group = encodeURIComponent(JSON.stringify(['p', ['issue', 'app-0']]))
  assert.equal(new URL(page.url()).hash, `#evidence/${opened}/${group}/7`)

  // The setup comes back to the same place after a reload, and after scrolling away from the record.
  await row.locator('.rowLinks').getByRole('button', { name: 'Test setup' }).click()
  assert.ok(await nowAt(901))
  await shot('evidence-setup-desktop')
  const side = page.locator('.sideBody')
  await side.evaluate((e) => e.scrollBy(0, 40))
  await page.waitForTimeout(100)
  const scrolled = await side.evaluate((e) => e.scrollTop)
  await page.reload()
  await page.locator('#record-901').waitFor()
  assert.equal(await side.evaluate((e) => e.scrollTop), scrolled)
  await page.goBack()
  await page.waitForFunction((hash) => location.hash === hash, `#evidence/${opened}/${group}/7`)
  assert.ok(await nowAt(7))

  // Work whose present state is unavailable still shows its earlier checks and notes.
  const doubt = objective('app-2')
  await doubt.locator('.objectiveHead').click()
  await doubt.getByText('Unavailable', { exact: false }).first().waitFor()
  await doubt.getByText('Checks: New: 1 failed, 1 passed.').waitFor()
  for (const id of [24, 27]) await doubt.locator('#record-' + id).waitFor()
  await doubt.getByRole('button', { name: 'Show 3 notes' }).click()
  await doubt.locator('#record-28').waitFor()
  await doubt.locator('.objectiveHead').click()

  // On a phone the columns stack. The place holds through another view and other window sizes.
  await size(390, 844)
  await line('Worker’s claim').first().getByText('902').waitFor()
  await side.evaluate((e) => e.scrollTo(0, 0))
  await row.locator('.objectiveHead').evaluate((e) => e.scrollIntoView())
  const closure = line('Closure').getByText('No closure receipt in this briefing')
  assert.ok(await closure.evaluate((e) => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().right <= innerWidth))
  await shot('evidence-open-phone')
  await closure.evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await shot('evidence-closure-phone')
  await size(390, 500)
  await row.locator('table').evaluate((e) => e.scrollIntoView())
  await page.waitForTimeout(100)
  const before = await side.evaluate((e) => e.scrollTop)
  await shot('evidence-open-390x500')
  await button('Conversation').click()
  await button('Evidence').first().click()
  assert.equal(await side.evaluate((e) => e.scrollTop), before)
  await size(1360, 850)

  // Reviewing one objective sends only its new records.
  await objective('app-1').locator('.objectiveHead').click()
  await button('Mark 10 new records of app-1 reviewed').click()
  await page.waitForTimeout(200)
  assert.deepEqual(posts.at(-1).sources, [11, 12, 13, 14, 15, 16, 17, 18, 19, 20])

  chief.assigned = Object.fromEntries([1, 2].map((i) => [JSON.stringify(['p', ['issue', 'app-' + i]]), 'fixture/w' + i]))
  await page.waitForTimeout(2200) // the next poll
  // Redirect puts a label on the composer. Each objective, and the plain message, keeps its own draft.
  await composer.fill('An unrelated thought')
  assert.equal(await objective('app-0').getByRole('button', { name: 'Redirect' }).count(), 0, 'closed work has nobody to redirect')
  await button('Redirect app-1').click()
  assert.deepEqual(await composer.evaluate((e) => [e.value, e === document.activeElement]), ['', true])
  await composer.fill('Use the old order.')
  await button('Redirect app-2').click()
  assert.equal(await composer.inputValue(), '')
  await button('Redirect app-1').click()
  await page.reload()
  assert.equal(await composer.inputValue(), 'Use the old order.')
  chief.asks = [late()]
  await banner.waitFor()
  await talk()
  for (const [w, h] of sizes) {
    await size(w, h)
    await page.waitForTimeout(60)
    for (const [locator, name] of [[page.locator('.about'), 'label'], [button('Stop writing about app-1'), 'its close button'], [composer, 'composer'], [button('Send'), 'Send'], [end, 'End']])
      await reachable(locator, name + ' while redirecting')
    // Only the title may be cut short, never the issue ID.
    assert.ok(await page.locator('.aboutRest').evaluate((e) => e.getBoundingClientRect().left <= e.parentElement.getBoundingClientRect().right), 'issue ID at ' + [w, h])
    if (await button('Conversation').count()) await button('Conversation').click()
    assert.ok(await height('.messages') >= (h === 380 ? 110 : w < 900 && h < 750 ? 130 : 160), 'conversation while redirecting at ' + [w, h, await height('.messages')])
    await clear('while redirecting')
    await shot(`redirect-${w}x${h}`)
  }
  await size(1360, 850)
  chief.asks = []
  drop = true
  await button('Send').click()
  await page.locator('.writer [role=alert]').waitFor()
  await button('Send').click()
  await page.locator('.about').waitFor({ state: 'detached' })
  assert.equal(await composer.inputValue(), 'An unrelated thought')
  const [lost, redirected] = posts.filter((p) => p.text === 'Use the old order.')
  assert.deepEqual(redirected.about, { project: 'p', issue: 'app-1', briefing: opened, thread: 'fixture/w1' })
  assert.equal(lost.command, redirected.command)
  // The row reports only what is recorded.
  const told = objective('app-1').locator('.direction')
  const say = async (direction, text) => {
    chief.directions = { [JSON.stringify(['p', ['issue', 'app-1']])]: { at: ago(60), ...direction } }
    await told.getByText(text).waitFor()
  }
  await say({ state: 'waiting' }, 'is waiting for T3 to confirm it.')
  await say({ state: 'refused' }, 'did not reach Astra.')
  await say({ state: 'sent' }, 'No new direction to the worker is recorded yet.')
  for (const lost of ['stopped', 'replaced']) await say({ state: 'sent', lost }, `The worker was ${lost} before your message reached it.`)
  await say({ state: 'sent', lost: 'closed' }, 'The objective was closed before your message reached its worker.')
  assert.doesNotMatch(await told.innerText(), /Choose Redirect again/)
  await say({ state: 'sent', lost: 'stopped', given: { state: 'waiting', text: 'Use the old order.' } }, 'T3 has not confirmed whether your message reached the worker first.')
  assert.doesNotMatch(await told.innerText(), /before your message reached it/)
  await say({ state: 'sent', given: { state: 'refused', text: 'Use the old order.' } }, 'did not reach the worker')
  await say({ state: 'sent', given: { state: 'sent', text: 'Use the old order.' } }, 'was sent to the worker')

  // An earlier briefing opens at its own time. One that is gone and one that never existed read the same.
  older = briefing({ id: '22222222-2222-4222-8222-222222222222', at: '2026-01-05T09:00:00.000Z' })
  const at = async (hash) => {
    await page.goto('about:blank')
    await page.goto(base + '/' + hash)
    await page.locator('.astraSide').waitFor()
  }
  await at('#evidence/' + older.id)
  await page.getByText('This is an earlier briefing.', { exact: false }).waitFor()
  await page.getByText(/^Captured Jan 5, 2026/).waitFor()
  const texts = []
  for (const id of ['33333333-3333-4333-8333-333333333333', 'nonsense', '%E0%A4%A']) {
    if (id.startsWith('%')) { await page.goto('about:blank'); await page.goto(base + '/#evidence/' + id); await card.waitFor(); continue }
    await at('#evidence/' + id)
    await page.locator('.sideBody').getByText('Some recorded activity is unavailable.').waitFor()
    texts.push(await page.locator('.sideBody').innerText())
  }
  assert.equal(texts[0], texts[1])
  texts.length = 0
  for (const tail of [group + '/99999', encodeURIComponent('["p",["issue","gone"]]') + '/99999']) {
    await at(`#evidence/${opened}/${tail}`)
    await page.locator('.briefingSources').getByText('Some recorded activity is unavailable.').waitFor()
  }
  older = undefined
  await button('Close evidence').click()
  assert.equal(new URL(page.url()).hash, '')

  // Routine turns, once the service marks them. The same messages are measured without and with the marks.
  reset()
  const { messages, routine } = grouped()
  const reach = []
  for (const [name, w, h] of [['desktop', 1360, 850], ['phone', 390, 844]]) {
    await size(w, h)
    for (const marks of [undefined, routine]) {
      Object.assign(chief, { messages, routine: marks })
      await load()
      await log.locator('article').first().waitFor()
      reach.push({ size: name, grouped: !!marks, rows: await log.evaluate((l) => [...l.children].filter((c) => c.id).length),
        screens: await log.evaluate((l) => +(l.scrollHeight / l.clientHeight).toFixed(1)) })
    }
    // The owner's exchange and every turn that said something stay in full.
    assert.deepEqual(await top(), ['m-owner-last', 0])
    assert.equal(await log.locator('.routine').count(), 8)
    assert.equal(await log.getByText('I sent the worker a correction.').filter({ visible: true }).count(), 8)
    assert.equal(await log.getByText('Routine: update recorded.').filter({ visible: true }).count(), 8)
    // The fixed line cannot say that a report names no blocker, so an open report is on screen in full.
    assert.equal(await log.getByText('BLOCKED: the schema for').filter({ visible: true }).count(), 8)
    const first = log.locator('.routine').first()
    await first.getByText(/^3 routine updates, .+ to .+: 3 worker claims, 3 checks passed, 3 closures$/).waitFor()
    await shot('grouped-closed-' + name)
    await first.locator('summary').click()
    assert.deepEqual(await first.locator('article').evaluateAll((all) => all.map((e) => [e.id.slice(2), e.querySelector('p').innerText])),
      messages.slice(2, 8).map((m) => [m.id, m.text]))
    assert.equal(await first.getByText('Worker’s own claim').count(), 3)
    assert.equal(await first.getByRole('link', { name: 'Open in T3' }).first().getAttribute('href'), 'https://app.t3.codes/threads/fixture/w0')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await first.evaluate((e) => e.scrollIntoView())
    await shot('grouped-open-' + name)
    await first.locator('summary').click()
    await log.locator('.claim').first().evaluate((e) => e.closest('article').scrollIntoView())
    await shot('open-report-' + name)
  }
  console.log(`Grouping, on the same 40 automated turns: ${routine.length} qualified.`)
  console.table(reach)

  // Voice leads to Talk, with the microphone off until you press it.
  const talkButton = button('Talk')
  const focused = (what) => what.evaluate((e) => new Promise((done) => {
    const look = (left) => e === document.activeElement || !left ? done(e === document.activeElement && e.matches(':focus-visible')) : setTimeout(look, 50, left - 1)
    look(40)
  }))
  state = snapshot([task('w1')])
  await size(1360, 850)
  await load('#inbox/Inbox')
  await page.evaluate(() => { window.talks = 0 })
  await page.keyboard.press('v')
  assert.ok(await focused(talkButton), 'V focuses Talk')
  await button('Inbox').click()
  await page.locator('.inboxPanel').getByRole('button', { name: 'Voice', exact: true }).click()
  assert.ok(await focused(talkButton), 'Voice focuses Talk')
  await shot('voice-to-talk')
  assert.equal(await page.evaluate(() => window.talks), 0)
  await page.keyboard.press('Enter')
  await button('End conversation').click()
  // One task by voice is reached from its discussion.
  await button('Inbox').click()
  await page.locator('.inboxPanel .read').waitFor()
  await page.keyboard.press('c')
  await shot('discussion')
  await button('Talk with Codex').click()
  await page.locator('#vQuestion', { hasText: 'Run the export check?' }).waitFor()
  await shot('one-task')
  const uncover = async () => { await page.keyboard.press('Escape'); await page.locator('dialog:not(.inboxPanel)').waitFor({ state: 'detached' }) }
  await uncover()
  await size(390, 844)
  await page.locator('.inboxPanel .row').first().click()
  await page.locator('.mobilePreview .read').waitFor()
  await page.keyboard.press('c')
  await page.locator('dialog.chat').waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('discussion-phone')
  await uncover()
  await shut()
  await page.getByRole('button', { name: 'Settings and activity' }).click()
  await button('Talk with Astra').click()
  assert.ok(await focused(talkButton), 'The menu focuses Talk on a phone')
  await shot('voice-to-talk-phone')
  // Without a conversation there is no Talk yet, so you can type.
  chief = { ...chief, hasConversation: false }
  await load('#inbox/Inbox')
  await page.keyboard.press('v')
  assert.ok(await focused(composer), 'V focuses the message box')

  assert.deepEqual(errors, [])
  console.log('Return to Astra passed: quiet, unknown, held, incomplete history, worker request, missed deadline, Talk, Voice, panels, drafts, place, evidence, redirect, grouping and every size.')
} finally {
  await browser?.close()
  await dev.close()
}
