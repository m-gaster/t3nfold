import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdtempSync, symlinkSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

const home = mkdtempSync(join(tmpdir(), 'relay-qa-'))
symlinkSync(join(homedir(), '.relay/session'), join(home, 'session'))
const base = 'http://127.0.0.1:4197'
let server, browser
async function start() {
  server = spawn(process.execPath, ['--experimental-sqlite', 'build/src/server.js'], {
    env: { ...process.env, RELAY_MODEL: '', RELAY_HOME: home, RELAY_PORT: '4197' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Relay exited')
    }),
  ])
}
async function stop() {
  if (server?.exitCode === null && server.signalCode === null) {
    server.kill()
    await once(server, 'exit')
  }
}
try {
  const begin = performance.now()
  await start()
  assert.equal((await fetch(base + '/api/state')).status, 401)
  assert.equal((await fetch(base + '/api/state', { headers: { origin: 'https://example.org' } })).status, 403)
  browser = await chromium.launch()
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(base)
  const state = async () => await (await p.request.get(base + '/api/state')).json()
  for (let n = 0; n < 60 && !(await state()).online; n++) await p.waitForTimeout(500)
  const s = await state()
  assert.ok(s.online)
  console.log(
    'Cold start through browser connection (ms)',
    Math.round(performance.now() - begin),
    'projects',
    s.projects.length,
    'threads',
    s.tasks.length,
    'states',
    Object.entries(Object.groupBy(s.tasks, (t) => t.state)).map(([k, v]) => [k, v.length]),
  )
  assert.equal(
    (
      await p.request.post(base + '/api/prefs', {
        data: { selected: 'rejected' },
        headers: { origin: 'https://example.org' },
      })
    ).status(),
    403,
  )
  await p.reload()
  const link = p.locator('main a.primary')
  await link.waitFor()
  const first = await link.getAttribute('href')
  assert.ok(s.tasks.some((t) => t.url === first))
  assert.equal(await link.getAttribute('target'), '_blank')
  p.setDefaultTimeout(6000)
  const key = async (k) => {
    await p.keyboard.press(k)
    if (k === 'Escape') await p.locator('dialog').waitFor({ state: 'detached' })
  }
  await key('i')
  await p.locator('.row').nth(1).hover()
  await p.waitForTimeout(250)
  assert.equal(await p.locator('.row').nth(1).getAttribute('aria-current'), 'true')
  await key('Escape')
  assert.equal(await link.getAttribute('href'), first)
  await key('c')
  const input = p.locator('textarea')
  await input.fill('only on the first task')
  await key('Escape')
  await key('j')
  const second = await link.getAttribute('href')
  assert.notEqual(first, second)
  await key('c')
  await input.waitFor()
  await p.waitForFunction(() => !document.querySelector('textarea').disabled)
  assert.equal(await input.inputValue(), '')
  await input.fill('What happened here?')
  await key('Enter')
  await p.waitForFunction(() => document.querySelector('textarea').value === '')
  await key('Escape')
  await key('v')
  await p.getByText('Next task', { exact: true }).first().click()
  await key('Escape')
  assert.equal(await link.getAttribute('href'), second)
  await key('l')
  await p.getByText('Undo', { exact: true }).click()
  assert.equal(await link.getAttribute('href'), second)
  await p.waitForTimeout(500)
  await stop()
  await start()
  await p.reload()
  await link.waitFor()
  assert.equal(await link.getAttribute('href'), second)
  await key('k')
  await key('c')
  await p.waitForFunction(() => document.querySelector('textarea')?.value === 'only on the first task')
  await key('Escape')
  await p.setViewportSize({ width: 390, height: 844 })
  await key('i')
  await p.locator('.row').first().click()
  await p.locator('.mobilePreview .read').waitFor()
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  const db = new DatabaseSync(join(home, 'relay.sqlite'), { readOnly: true })
  console.log('Recorded shadow decisions', db.prepare('select count(*) n from audit').get().n)
  db.close()
  console.log(
    'PASS browser navigation, origin protections, discussion, drafts, voice cursor, defer, restart, mobile preview',
  )
} finally {
  await browser?.close()
  await stop()
  rmSync(home, { recursive: true })
}
