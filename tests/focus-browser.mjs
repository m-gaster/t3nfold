// Serve the built application against an entirely local, scripted snapshot.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import { ago, ask, calm, check, snapshot, task } from './experience-fixture.mjs'

const quote = 'The new index slows the monthly export.'
const finding = task('index', {
  title: 'Export performance', project: 'Reporting', state: 'review', pending: [],
  headline: 'The new index slows the monthly export.',
  brief: 'The added lookup costs more than it saves on large accounts. The old index is still in use.',
  memory: { ...task('index').memory, evidence: [{ id: 'report', role: 'assistant', text: quote + ' Original 420 ms. Candidate 780 ms.' }] },
  judgment: { priority: 60, related: [], agent: false, focus: {
    source: 'report', title: 'Monthly exports run slower with the new index', quote,
    stakes: 'Switching indexes would push large accounts past the export time limit.',
    measurements: [{ label: 'Original', value: 420, unit: 'ms' }, { label: 'Candidate', value: 780, unit: 'ms' }],
  } },
})
const noise = task('routine', { title: 'Routine progress', state: 'decision', pending: [], headline: 'Should I continue?' })
const state = snapshot([noise, finding, task('check', { title: 'Monthly report' })])
const chief = { ...calm(), asks: [ask()], check: check(), now: ago(0), inbox: ago(1) }
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/chief') return route.fulfill({ json: chief })
    if (path === '/api/prefs') Object.assign(state.prefs, route.request().postDataJSON())
    if (path.startsWith('/api/')) return route.fulfill({ json: state })
    const file = path === '/' ? 'index.html' : path.slice(1)
    const type = { html: 'text/html', css: 'text/css', js: 'text/javascript', png: 'image/png' }[file.split('.').pop()]
    if (!type) return route.abort()
    return route.fulfill({ contentType: type, body: await readFile('build/page/' + file) })
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const shot = async (name) => {
    if (!process.env.RELAY_SHOTS) return
    await page.waitForTimeout(350)
    await page.screenshot({ path: process.env.RELAY_SHOTS + '/' + name + '.png' })
  }
  await page.goto('https://fixture.invalid/')
  await button('Inbox').click()
  await page.locator('.row').nth(2).waitFor()
  assert.equal(await page.locator('.row').count(), 3)
  assert.doesNotMatch(await page.locator('#results').innerText(), /Routine progress/)
  await page.locator('.row').first().click()
  await button('Reviewed').waitFor()
  assert.equal(await page.locator('meter').count(), 2)
  await shot('inbox')
  await button('Focus').click()
  assert.equal(await page.locator('.row').count(), 0)
  assert.doesNotMatch(await page.locator('.read').innerText(), /Approve|Reply|Delegate|Let agent cook/)
  await shot('focus')
  await button('Next item').click()
  await button('Approve once').waitFor()
  await button('Next item').click()
  await button('Send answer').waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('focus-phone')
  await button('Back to Inbox').click()
  assert.match(await page.locator('.row.viewing').innerText(), /column order/)
  await page.locator('.row').first().click()
  await button('Focus').click()
  await button('Reviewed').click()
  await button('Back to Inbox').click()
  assert.equal(await page.locator('.row').count(), 2)
  await page.locator('.tabs button', { hasText: 'Updates' }).click()
  await page.locator('.row', { hasText: 'Routine progress' }).waitFor()
  assert.equal(await button('Focus').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS Inbox admission, Focus navigation, evidence, acknowledgment, mobile and Updates')
} finally {
  await browser.close()
}
