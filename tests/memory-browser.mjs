import { chromium } from 'playwright'
import { Store } from '../build/src/store.js'
import { startT3 } from './t3-fixture.mjs'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const port = process.env.RELAY_TEST_PORT || '4198'
const home = mkdtempSync(join(tmpdir(), 'memory-'))
writeFileSync(join(home, 'session'), 'fixture')
const t3 = await startT3(home)
const store = new Store(join(home, 'relay.sqlite'))
store.record(JSON.stringify(['fixture/ask', 'early']), {
  id: 'fixture/ask',
  title: 'Add date filters',
  action: 'Answered',
  mode: 'supervised',
  at: new Date().toISOString(),
  reason: 'Chose the last 30 days to match the monthly report.',
})
store.db.close()
const server = spawn(process.execPath, ['--experimental-sqlite', 'build/src/server.js'], {
  env: {
    ...process.env,
    T3NFOLD_ROOTS: undefined, // The fixture lists projects outside the invoking server’s roots.
    HOME: home,
    RELAY_HOME: home,
    RELAY_PORT: port,
    RELAY_MODEL: '',
    RELAY_SUPERVISOR: '',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  await once(server.stdout, 'data')
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
  page.setDefaultTimeout(5000)
  const base = 'http://127.0.0.1:' + port
  assert.equal((await fetch(base + '/api/memory?q=monthly')).status, 401)
  await page.goto(base + '/#focus')
  const inbox = page.locator('.inboxPanel')
  await inbox.locator('.row', { hasText: 'Ship the CSV export' }).waitFor() // an old Focus link opens the Inbox
  await page.keyboard.press('Escape')
  await inbox.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Settings and activity' }).click()
  await page.getByRole('button', { name: 'Search memory' }).click()
  const input = page.getByRole('searchbox', { name: 'Search memory' })
  await input.fill('monthly report')
  const decision = page.locator('.memoryHit').filter({ hasText: 'Supervisor decision' }).first()
  await decision.getByText('Show context').click()
  await decision.getByText('Subagent finding').waitFor()
  await decision.getByText('Search match').waitFor()
  await decision.getByText('Use the monthly report as the default.').waitFor()
  assert.match(await decision.locator('a').last().getAttribute('href'), /fixture\/review$/)
  const shot = async (name) => {
    if (process.env.RELAY_SHOTS) await page.screenshot({ path: join(process.env.RELAY_SHOTS, name + '.png') })
  }
  await shot('memory')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('memory-mobile')
  assert.ok(await page.locator('.memoryResults').evaluate((e) => e.scrollWidth <= e.clientWidth))
  await page.context().clearCookies()
  await input.fill('use the monthly')
  await page
    .locator('.memoryHit')
    .filter({ hasText: 'T3 message' })
    .getByText('Use the monthly report as the default.')
    .waitFor()
  await page.keyboard.press('Escape')
  if (await input.isVisible()) await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  await page.keyboard.press('m')
  await input.waitFor()
  await page.getByRole('button', {name:'Close', exact:true}).click()
  await page.keyboard.press('i')
  await page.locator('.inboxPanel').waitFor()
  await page.keyboard.press('m')
  await input.waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.memorySearch').waitFor({state:'detached'})
  assert.ok(await page.locator('.inboxPanel').isVisible())
  assert.deepEqual(t3.calls, [])
  console.log(
    'Search memory passed on desktop and mobile, including a stored decision, T3 history, completed finding, session renewal and zero action calls.',
  )
} finally {
  await browser?.close()
  server.kill()
  await once(server, 'exit')
  await t3.stop()
  rmSync(home, { recursive: true, force: true })
}
