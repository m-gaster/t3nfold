// The owner's side of a decision through the real page, service, command socket and Beads, against a stand-in T3.
// Run: npm run build && node --experimental-sqlite tests/authority-browser.mjs. Set RELAY_SHOTS to keep a screenshot.
import { chromium } from 'playwright'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
import { startT3 } from './t3-fixture.mjs'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'auth-')))
const repo = join(home, 'project')
mkdirSync(repo)
execFileSync('git', ['init', '-q', '--initial-branch=main'], { cwd: repo })
symlinkSync(resolve('build'), join(repo, 'build'))
writeFileSync(join(home, 'session'), 'fixture')
const t3 = await startT3(home, [{ id: 'p', title: 'Sample app', workspaceRoot: repo }])
const server = spawn(process.execPath, ['--experimental-sqlite', resolve('build/src/server.js')], {
  cwd: repo,
  env: { ...process.env, HOME: home, RELAY_HOME: home, RELAY_PORT: '4196', RELAY_MODEL: '', T3NFOLD_ROOTS: repo },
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
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
  page.setDefaultTimeout(10000)
  await page.goto('http://127.0.0.1:4196')
  await page.getByRole('button', { name: 'Talk to Astra' }).first().click()
  const panel = page.locator('dialog.chief')
  await panel.getByLabel('Message to Astra').fill('Move the export to the new schema.')
  await panel.getByRole('button', { name: 'Send' }).click()
  await panel.locator('.chief-user', { hasText: 'Move the export' }).waitFor()

  // A rule saved in the page makes work planned before it stale.
  const planned = await cited()
  const status = await page.evaluate(async () => {
    const prefs = { rules: { delegate: false, review: true, always: ['schema'], reviewer: '' } }
    return (await fetch('/api/prefs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(prefs) })).status
  })
  assert.equal(status, 200)
  const work = { op: 'create', title: 'New schema', text: 'Move the export', acceptance: 'Tests pass', next: 'Assign' }
  await assert.rejects(astra({ ...work, ...planned }), /latest owner instruction/)
  const issue = await astra({ ...work, ...(await cited()) })
  assert.match(issue.needsOwner, /schema/)
  const assign = async () =>
    astra({ op: 'assign', issue: issue.id, model: 'opus', readOnly: true, text: 'Start', ...(await cited()) })
  await assert.rejects(assign(), /Always ask the owner about schema/)
  await assert.rejects(astra({ op: 'approve', issue: issue.id, rule: 'schema', ...(await cited()) }))

  await page.keyboard.press('Escape')
  await astra({
    op: 'decide', route: 'ask', issue: issue.id, decision: 'schema', rule: 'schema', text: 'Move to the new schema?',
    by: new Date(Date.now() + 3600000).toISOString(), cost: 'The nightly export fails.', evidence: ['Runs at 18:00'],
    ...(await cited()),
  })
  await page.locator('.interrupt').getByRole('button', { name: 'Answer' }).click()
  await panel.getByText('The nightly export fails.').waitFor()
  if (process.env.RELAY_SHOTS) {
    await page.waitForTimeout(400) // let the entrance animation finish
    await page.screenshot({ path: join(process.env.RELAY_SHOTS, 'authority.png') })
  }
  await panel.getByRole('button', { name: /^Approve “schema”/ }).click()
  await panel.locator('.chief-user', { hasText: 'Approved.' }).waitFor()
  await panel.locator('.chief-ask').waitFor({ state: 'detached' })
  await page.locator('.interrupt').waitFor({ state: 'detached' })
  assert.match(t3.calls.at(-1).text, /Answers "schema" on .*\nApproves "schema" for/)

  // The approval lets this issue start. A pause then holds it in Beads after its run stops.
  const { thread } = await assign()
  assert.deepEqual((await astra({ op: 'pause', issue: issue.id, text: 'Cancelled', ...(await cited()) })).running, [thread])
  await astra({ op: 'stop', thread })
  assert.equal(t3.calls.at(-1).type, 'thread.stop')
  await assert.rejects(assign(), /is paused/)
  const { issues, openDecisions } = await astra({ op: 'status' })
  assert.deepEqual([issues[0].status, openDecisions], ['deferred', []])
  console.log('Owner decisions passed: policy change, always-ask block, interrupt, approval, dispatch, pause and stop.')
} finally {
  await browser?.close()
  server.kill()
  t3.stop()
  rmSync(home, { recursive: true, force: true })
}
