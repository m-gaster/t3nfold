// Astra's conversation against mocked responses. Nothing here reaches T3 or a t3nfold server.
// Run: node tests/chief-browser.mjs. Set RELAY_SHOTS to a folder to keep screenshots.
process.env.RELAY_PORT = '1' // an unmocked request fails instead of finding the real t3nfold
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const { createServer } = await import('vite')
const shots = process.env.RELAY_SHOTS
if (shots) mkdirSync(shots, { recursive: true })

const now = new Date().toISOString()
const state = {
  history: [], supervisor: 'fixture', tasks: [], projects: [], threads: [], online: true, canAct: true,
  lastSync: now, model: '',
  prefs: {
    supervision: { mode: 'manual', projects: {}, sessions: {}, instructions: '' },
    selected: '', excludedProjects: [], excludedThreads: [], priority: [], later: {},
    rules: { delegate: false, review: false, always: [], reviewer: '' },
  },
}
const url = 'https://app.t3.codes/threads/fixture/astra'
let chief = { online: true, status: 'idle', messages: [], pending: [], summary: '' }
// The service adds the age of its last checks.
const fresh = () => {
  const now = new Date().toISOString()
  return { check: { at: now, gaps: [], incomplete: false }, now, inbox: now, ...chief }
}
let respond // overrides the next POST: { status, body }, or 'drop' to lose the response
const posts = []
// The first message starts the conversation, which T3 lists a moment later. Later ones join it.
const deliver = ({ text, command }) => chief.messages.length
  ? { messages: [...chief.messages, { id: command, role: 'user', text, at: new Date().toISOString() }] }
  : { status: 'connecting' }

const dev = await createServer({ server: { port: 0, hmr: false }, logLevel: 'error' })
let browser
try {
  await dev.listen()
  const base = 'http://127.0.0.1:' + dev.httpServer.address().port
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/state' || path === '/api/prefs') return route.fulfill({ json: state })
    if (path !== '/api/chief') {
      errors.push('Unexpected request: ' + path)
      return route.abort()
    }
    if (request.method() === 'POST') {
      const body = request.postDataJSON()
      posts.push(body)
      const now = respond
      respond = undefined
      if (now === 'drop') return route.abort()
      if (now) return route.fulfill({ status: now.status, json: now.body })
      chief = 'summary' in body ? { ...chief, summary: body.summary } : { ...chief, ...deliver(body) }
    }
    return route.fulfill({ json: fresh() })
  })
  const shot = async (name) => {
    if (!shots) return
    await page.waitForTimeout(400) // let the entrance animation finish
    await page.screenshot({ path: join(shots, name + '.png') })
  }
  const panel = page.locator('main.chief')
  const box = panel.getByLabel('Message to Astra')
  const line = panel.locator('.exception button')
  /** The composer says what Astra does now. Only an exception has a line of its own. */
  const says = (text) => panel.locator('.replyFoot small').filter({ hasText: text }).waitFor()
  const ready = async () => { await says('Enter to send'); await line.waitFor({ state: 'detached' }) }
  const view = async (name) => {
    if (!(await panel.locator('.astraSide').count())) await panel.locator('.frameBar > button').click()
    await panel.locator('.sideTabs').getByRole('button', { name }).click()
  }
  const open = () => page.getByRole('button', { name: 'Astra', exact: true }).click()
  const leave = async () => { await page.getByRole('button', { name: 'Focus', exact: true }).click(); await panel.waitFor({ state: 'detached' }) }

  // Reachable with no tasks, by button and by key.
  await page.goto(base + '/#focus')
  await page.getByRole('main').getByText('No requests in visible work.').waitFor()
  await shot('chief-clear')
  await page.getByRole('button', { name: 'Give Astra an objective' }).click()
  await panel.getByText('What should Astra take on?').waitFor()
  await ready()
  assert.ok(await box.evaluate((e) => e === document.activeElement))
  assert.equal(await panel.locator('a').count(), 0) // no link before the conversation exists
  await shot('chief-empty')

  // An unsent message survives leaving, and a lost response is retried with the same command.
  await box.fill('Find out why the export test fails, then fix it.')
  await leave()
  await page.keyboard.press('a')
  assert.equal(await box.inputValue(), 'Find out why the export test fails, then fix it.')
  respond = 'drop'
  await box.press('Enter')
  await panel.locator('.writer [role=alert]').waitFor()
  assert.equal(await box.inputValue(), 'Find out why the export test fails, then fix it.')
  await box.press('Enter')
  await panel.getByText('Your conversation appears here').waitFor()
  assert.equal(await box.inputValue(), '')
  assert.equal(posts.length, 2)
  assert.deepEqual(posts[0], posts[1])
  assert.match(posts[0].command, /^[0-9a-f-]{36}$/)

  // Delivered and running: you, Astra and machine updates are told apart, with the T3 source.
  const report = 'Worker finished: export investigation\n' + 'npm test: 41 passed, 1 failed\n'.repeat(12) + 'END OF REPORT'
  chief = {
    online: true, status: 'running', url, pending: [], summary: 'Fix the CSV export. Keep the 30-day default.',
    messages: [
      { id: '1', role: 'user', text: posts[0].text, at: '2026-01-05T09:00:00.000Z' },
      { id: '2', role: 'assistant', text: 'I am running the test on its own first.\n\nThe failure may come from the date filter.', at: now },
      { id: '3', role: 'system', text: 'Worker started: export investigation', at: now },
      { id: '4', role: 'system', text: report, at: now },
      { id: '5', role: 'assistant', text: 'The worker reported success, but one test still fails. I sent it back.', at: now },
    ],
  }
  await says('Astra is working.')
  assert.deepEqual(
    await panel.locator('article > strong').allInnerTexts(),
    ['You', 'Astra', 'Machine update', 'Machine update', 'Astra'],
  )
  await panel.getByLabel('Conversation menu').click()
  assert.equal(await panel.getByRole('link', { name: 'Open in T3' }).getAttribute('href'), url)
  await page.keyboard.press('Escape')
  await panel.getByRole('link', { name: 'Open in T3' }).waitFor({ state: 'hidden' })
  assert.ok(await panel.getByText('END OF REPORT').isHidden())
  await shot('chief-running')
  await panel.locator('.chief-system summary').click()
  await panel.getByText('END OF REPORT').waitFor()

  // Steering while it works, including a refusal that keeps the text and starts a new command.
  await panel.getByText('Your message steers its current work.').waitFor()
  await box.fill('Leave the date filter alone.')
  respond = { status: 409, body: { error: 'Astra has just finished. Send again.' } }
  await panel.getByRole('button', { name: 'Send' }).click()
  await panel.getByText('Astra has just finished. Send again.').waitFor()
  await box.press('Shift+Enter')
  assert.equal(posts.length, 3) // a new line does not send
  await box.press('Backspace')
  await box.press('Enter')
  await panel.locator('.chief-user', { hasText: 'Leave the date filter alone.' }).waitFor()
  assert.equal(posts[3].text, posts[2].text)
  assert.notEqual(posts[3].command, posts[2].command)

  // Astra's Markdown is formatted. Yours and machine updates stay as written.
  const file = '/private/tmp/t3nfold-chief/src/supervisor.ts:8'
  const markdown = [
    '1. **Branch** — `chief/runtime`, with *existing* changes.',
    `2. **Finding in \`mode()\`** — [supervisor.ts:8](${file}) puts session settings first.`,
    `3. **Sources** — [the investigation](${url}), [${file}](${file}), [page](</tmp/My App/(home)/[id].tsx>).`,
    '',
    `See https://example.com/wiki/Export_(CSV), or ${url}/${'a-long-thread-id-'.repeat(8)}end.`,
    '',
    '```sh',
    'grep "**kwargs" src/*.ts',
    '```',
    'Done.',
  ].join('\n')
  const literal = 'snake_case_name 2 * 3 * 4 src/**/*.ts and web/**/*.ts [x](javascript:alert(1)) [y](http://example.com) [z](https://) <img src=x onerror=alert(1)>'
  const before = chief
  chief = {
    ...chief,
    messages: [
      { id: 'm1', role: 'user', text: markdown, at: now },
      { id: 'm2', role: 'system', text: '**Worker** [log](https://example.com)', at: now },
      { id: 'm3', role: 'assistant', text: literal, at: now },
      { id: 'm4', role: 'assistant', text: markdown, at: now },
    ],
  }
  const body = (i) => panel.locator('article > p').nth(i)
  await panel.getByText('snake_case_name').waitFor()
  assert.equal(await body(0).textContent(), markdown)
  assert.equal(await body(1).textContent(), '**Worker** [log](https://example.com)')
  assert.equal(await body(2).textContent(), literal)
  for (const i of [0, 1, 2]) assert.equal(await body(i).locator('*').count(), 0)
  const rich = body(3)
  assert.deepEqual(await rich.locator('strong').allTextContents(), ['Branch', 'Finding in mode()', 'Sources'])
  assert.deepEqual(await rich.locator('em').allTextContents(), ['existing'])
  assert.deepEqual(await rich.locator('code').allTextContents(), ['chief/runtime', 'mode()', 'grep "**kwargs" src/*.ts'])
  assert.deepEqual(
    await rich.locator('a').evaluateAll((all) => all.map((a) => [a.getAttribute('href'), a.target, a.rel])),
    [url, 'https://example.com/wiki/Export_(CSV)', url + '/' + 'a-long-thread-id-'.repeat(8) + 'end']
      .map((href) => [href, '_blank', 'noopener noreferrer']),
  )
  assert.deepEqual(await rich.locator('.fileName').allTextContents(), ['supervisor.ts:8', 'supervisor.ts:8', 'page'])
  const lines = (await rich.innerText()).split('\n')
  assert.equal(lines[0], '1. Branch — chief/runtime, with existing changes.')
  assert.equal(lines[1], '2. Finding in mode() — supervisor.ts:8 puts session settings first.')
  assert.equal(lines[3], '')
  assert.equal(lines.at(-1), 'Done.')
  await shot('format')
  const cite = rich.getByRole('button', { name: 'supervisor.ts:8' }).first()
  await cite.focus()
  await page.keyboard.press('Enter')
  assert.equal(await cite.getAttribute('aria-expanded'), 'true')
  assert.equal(await rich.locator('.filePath').textContent(), file)
  await rich.getByRole('button', { name: 'page' }).click()
  assert.equal(await rich.locator('.filePath').last().textContent(), '/tmp/My App/(home)/[id].tsx')
  await shot('format-open')
  await page.setViewportSize({ width: 360, height: 844 })
  assert.ok(await panel.getByRole('log').evaluate((e) => e.scrollWidth <= e.clientWidth))
  await rich.scrollIntoViewIfNeeded()
  await shot('format-360')
  await page.setViewportSize({ width: 1360, height: 850 })
  chief = before
  await panel.locator('.chief-user', { hasText: 'Leave the date filter alone.' }).waitFor()

  // Reading earlier messages is not interrupted by new ones; at the end, new ones are followed.
  const log = panel.getByRole('log')
  const add = (id) => {
    const message = { id, role: 'assistant', text: 'Step ' + id + '\nReading the export code.'.repeat(12) + '\ndone ' + id, at: now }
    chief = { ...chief, messages: [...chief.messages, message] }
  }
  add('6')
  await panel.getByText('done 6').waitFor()
  const fromEnd = () => log.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight)
  assert.ok((await fromEnd()) < 40)
  await log.evaluate((e) => e.scrollTo(0, 0))
  add('7')
  await panel.getByText('done 7').waitFor()
  assert.equal(await log.evaluate((e) => e.scrollTop), 0)

  // The summary can be edited. A change made meanwhile is shown before it is replaced.
  await view('Summary')
  await panel.getByText('Fix the CSV export. Keep the 30-day default.').waitFor()
  await panel.getByRole('button', { name: 'Edit summary' }).click()
  const summary = panel.getByRole('textbox', { name: 'Working summary' })
  await summary.fill('Fix the CSV export. Never change the date filter.')
  chief = { ...chief, summary: 'Fix the CSV export. One test left.' }
  await panel.getByText('The summary changed while you were editing.').waitFor()
  assert.equal(await summary.inputValue(), 'Fix the CSV export. Never change the date filter.')
  await shot('chief-summary')
  await panel.getByRole('button', { name: 'Save summary' }).click()
  await summary.waitFor({ state: 'detached' })
  await panel.getByText('Fix the CSV export. Never change the date filter.').waitFor()
  assert.deepEqual(posts.at(-1), { summary: 'Fix the CSV export. Never change the date filter.' })

  // A request that only T3 can answer.
  chief = { ...chief, pending: ['Allow git push origin csv-export?'] }
  await line.getByText('Needs you.').waitFor()
  // It is in the conversation and above it.
  assert.equal(await panel.getByText('Allow git push origin csv-export?').count(), 2)
  const ask = panel.locator('.waiting .chief-ask')
  assert.equal(await ask.getByRole('link', { name: 'Answer in T3' }).getAttribute('href'), url)
  await log.evaluate((e) => e.scrollTo(0, e.scrollHeight))
  await shot('chief-waiting')

  // A time-sensitive question interrupts wherever you are. Others wait in the briefing.
  chief = { ...chief, pending: [], status: 'idle' }
  await leave()
  const interrupt = page.locator('.interrupt')
  assert.equal(await interrupt.count(), 0)
  const by = new Date(Date.now() + 3600000).toISOString()
  const urgent = {
    id: 'a1', issue: 't3-1', text: 'Renew the signing key?', reason: 'Only you can approve the cost.',
    evidence: ['Key expires at 17:00'], by, cost: 'Exports stop for every customer.', rule: 'renewal', urgent: true,
  }
  const later = { id: 'a2', text: 'Which name should the export use?', reason: 'A matter of taste.', evidence: [], urgent: false }
  chief = {
    ...chief, asks: [urgent, later],
    information: [{ id: 'i1', text: 'The old API leaks memory.', reason: 'Outside this work.', evidence: ['heap.log'] }],
    instructions: [{ project: 'p', issue: 't3-1', ref: 'm', text: 'Keep the 30-day default.' }],
    decisions: [{ id: 1, at: now, issue: 't3-1', text: 'assign: t3-1 to opus.\nReason: You asked for the fix.' }],
  }
  await interrupt.getByText('Renew the signing key?').waitFor({ timeout: 7000 })
  assert.ok(!(await interrupt.innerText()).includes(later.text))
  await shot('chief-interrupt')
  await page.setViewportSize({ width: 360, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('chief-interrupt-360')
  await page.setViewportSize({ width: 1360, height: 850 })
  await page.keyboard.press('i')
  await page.locator('.inboxPanel').getByText('Renew the signing key?').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.inboxPanel').waitFor({ state: 'detached' })
  await interrupt.getByRole('button', { name: 'Answer' }).click()
  const question = panel.locator('.chief-ask', { hasText: urgent.text })
  await question.getByText('Cost of waiting: Exports stop for every customer.').waitFor()
  await question.getByText('Why Astra is asking').click()
  await question.getByText('Key expires at 17:00').waitFor()
  await question.scrollIntoViewIfNeeded()
  await shot('chief-ask')
  await question.getByRole('button', { name: 'Approve “renewal” for t3-1' }).click()
  await panel.locator('.chief-user', { hasText: 'Approved.' }).waitFor()
  assert.deepEqual({ ...posts.at(-1), command: '' }, { text: 'Approved.', command: '', ask: 'a1', approve: true })
  chief = { ...chief, asks: [later] }
  await question.waitFor({ state: 'detached' })
  await view('Decisions · 1 to read')
  await panel.getByText('The old API leaks memory.').waitFor()
  await panel.getByText('“Keep the 30-day default.”').waitFor()
  await shot('chief-briefing')
  await panel.getByLabel('Answer: ' + later.text).fill('Report')
  await panel.getByRole('button', { name: 'Send answer' }).click()
  await panel.locator('.chief-user', { hasText: 'Report' }).waitFor()
  assert.deepEqual({ ...posts.at(-1), command: '' }, { text: 'Report', command: '', ask: 'a2' })
  chief = { ...chief, asks: [], information: [], instructions: [], decisions: [] }
  await panel.getByText('No questions are open.').waitFor()
  await panel.getByRole('button', { name: 'Close decisions' }).click()

  // Offline, with the server's own explanation.
  chief = { ...chief, online: false, status: 'unknown', error: 'T3 could not be reached.', pending: [] }
  await line.getByText('Cannot confirm requests in visible work.').waitFor()
  await line.click()
  await panel.getByText('What the last check reported').click()
  await panel.getByText('T3 could not be reached.').waitFor()
  await shot('chief-offline')

  // Reached from the Inbox, and Back returns there. The same conversation is there after a reload.
  chief = { ...chief, online: true, status: 'idle', error: undefined, pending: [] }
  await page.keyboard.press('Escape')
  await panel.getByRole('log').focus()
  await page.keyboard.press('i')
  await page.locator('.inboxPanel').getByRole('button', { name: 'Astra', exact: true }).click()
  await ready()
  await page.goBack()
  await page.locator('.inboxPanel').waitFor()
  await page.goForward()
  await page.locator('.inboxPanel').waitFor({ state: 'detached' })
  await page.reload()
  await panel.getByText('done 7').waitFor()

  // Phones: everything fits, on the page and in the Inbox.
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight))
    const [mark, nav] = await page.locator('header').evaluate((e) => [
      e.querySelector('.wordmark').getBoundingClientRect().right,
      e.querySelector('nav').getBoundingClientRect().left,
    ])
    assert.ok(mark <= nav, 'wordmark at ' + width)
    await shot('chief-' + width)
    await panel.getByRole('log').focus()
    await page.keyboard.press('i')
    assert.ok(await page.locator('.inboxPanel').evaluate((e) => e.scrollWidth <= e.clientWidth), 'inbox at ' + width)
    await shot('chief-inbox-' + width)
    await page.keyboard.press('Escape')
    await page.locator('.inboxPanel').waitFor({ state: 'detached' })
  }
  assert.deepEqual(errors, [])
  console.log('Astra conversation passed: empty, retry, connecting, running, steering, formatting, summary, waiting, interrupt, briefing, offline, Inbox, reload and phone.')
} finally {
  await browser?.close()
  await dev.close()
}
