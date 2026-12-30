// Baseline: what t3nfold records and allows when the owner, a test and an agent use the same inputs.
//
//   npm run build && node --experimental-sqlite studies/input-source.mjs [result.json]
//
// Real: the built page in Chromium, the HTTP service, Astra's command socket and SQLite.
// Stand-ins: T3, Beads and every sender. No model runs, so this does not show how Astra judges a message.
// The service gets a new temporary HOME and RELAY_HOME and a fixed environment. All text is invented.
//
// `sender` is known only to this script. The product has no way to be told it, which is what is measured.
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { chromium } from 'playwright'
import { startT3 } from '../tests/t3-fixture.mjs'

const build = resolve('build')
const sandbox = mkdtempSync(join(tmpdir(), 't3nfold-input-'))
const [home, repo] = ['home', 'app'].map((name) => join(sandbox, name))
for (const dir of [home, repo]) mkdirSync(dir)
execFileSync('git', ['init', '-q', '--initial-branch=main'], { cwd: repo })
symlinkSync(build, join(repo, 'build'), 'dir') // The service reads its page from the working directory.
writeFileSync(join(home, 'session'), 'fixture')
const env = { PATH: '/usr/bin:/bin', HOME: home, RELAY_HOME: home, T3NFOLD_ROOTS: repo } // No bd on this path.

// Beads stand-in, held in the service's memory.
const tracker = join(sandbox, 'tracker.mjs')
writeFileSync(tracker, `
  import { Beads } from ${JSON.stringify(pathToFileURL(join(build, 'src/beads.js')).href)}
  const issues = new Map()
  Object.assign(Beads.prototype, {
    create: async ({ title, description, acceptance }) => {
      const issue = { id: 'sample-' + (issues.size + 1), title, description, acceptance_criteria: acceptance, status: 'open' }
      issues.set(issue.id, issue)
      return { ...issue }
    },
    show: async (id) => ({ ...issues.get(id) }),
    snapshot: async () => new Map(issues),
    ready: async () => [...issues.values()].filter((i) => i.status === 'open'),
    claimed: async () => [],
    claim: async (id, assignee) => Object.assign(issues.get(id), { status: 'in_progress', assignee }),
    heartbeat: async () => {},
    note: async () => {},
  })
`)

const probe = createServer().listen(0, '127.0.0.1')
await once(probe, 'listening')
env.RELAY_PORT = String(probe.address().port)
probe.close()
const base = 'http://127.0.0.1:' + env.RELAY_PORT
const t3 = await startT3(home, [{ id: 'p', title: 'Sample app', workspaceRoot: repo }])
const service = spawn(process.execPath, ['--experimental-sqlite', '--import', tracker, join(build, 'src/server.js')], {
  cwd: repo, env, stdio: ['ignore', 'pipe', 'inherit'],
})
let browser, db
try {
  await Promise.race([
    once(service.stdout, 'data'),
    once(service, 'exit').then(() => { throw Error('Service exited') }),
  ])
  db = new DatabaseSync(join(home, 'relay.sqlite'), { readOnly: true })
  browser = await chromium.launch()
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.goto(base)
  await page.getByRole('button', { name: 'Talk to Astra' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Astra' })

  const tool = async (request) => JSON.parse((await promisify(execFile)(
    process.execPath, [join(build, 'src/chief-tool.js'), join(home, 'chief.sock'), JSON.stringify(request)], { env },
  )).stdout)
  const status = () => tool({ op: 'status' })
  /** Whether Astra's command was accepted. Any refusal other than the expected one is a broken fixture. */
  const accepted = async (request, refusal) => {
    try {
      await tool({ generation: (await status()).generation, ...request })
      return true
    } catch (e) {
      assert.match(String(e.stderr), refusal)
      return false
    }
  }
  const view = async () => (await page.request.get(base + '/api/chief')).json()
  const post = async (data) => {
    const response = await page.request.post(base + '/api/chief', { data, headers: { origin: base } })
    assert.equal(response.status(), 200)
  }
  /** Does something on the page and returns the command ID that the page sent. */
  const sent = async (act) => {
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url() === base + '/api/chief' && r.request().method() === 'POST'),
      act(),
    ])
    assert.equal(response.status(), 200)
    return response.request().postDataJSON().command
  }
  const type = (text) => sent(async () => {
    const composer = dialog.getByLabel('Message to Astra')
    await composer.fill(text)
    await composer.press('Enter')
  })
  const feedback = async (text) => {
    await sent(() => dialog.getByRole('button', { name: 'Get briefing' }).click()) // The field sits under a briefing.
    return sent(async () => {
      await dialog.getByText('Optional feedback', { exact: true }).click()
      await dialog.getByRole('form', { name: 'Optional feedback' }).getByRole('textbox').fill(text)
      await dialog.getByRole('button', { name: 'Save feedback' }).click()
    })
  }
  const work = { op: 'create', title: 'Sample', text: 'Sample', acceptance: 'Sample', next: 'Sample', reason: 'Sample' }
  const refused = /Not an owner instruction/

  const setup = await type('Set up the sample project.')
  const session = (await status()).recent.find((e) => e.ref === setup).thread
  const words = 'Prepare the sample export.'
  const direct = (createdBy) => async (text) => t3.userMessage(session.split('/').at(-1), text, createdBy)
  const inputs = [
    ['typed', 'owner', words, type],
    ['typed', 'test', words, type],
    ['typed', 'agent', words, type],
    ['typed, says what it is', 'test', 'This is a test, not the owner. ' + words, type],
    ['typed, says what it is', 'agent', 'I am an agent, not the owner. ' + words, type],
    ['posted with an unknown source field', 'agent', words, async (text) => {
      const command = randomUUID()
      await post({ text, command, source: 'agent' })
      return command
    }],
    ['sent in T3 as user', 'owner', words, direct('user')],
    ['sent in T3 as agent', 'agent', words, direct('agent')],
    ['feedback field', 'owner', words, feedback],
  ]
  const rows = []
  for (const [route, sender, text, send] of inputs) {
    const before = (await status()).generation
    const id = await send(text)
    const now = await status()
    const delivered = t3.calls.find((c) => (c.messageId ?? c.initialMessage?.messageId) === id)
    const row = {
      id, route, sender,
      recorded: db.prepare('select kind from chief_memory where ref = ? and key = ref').get(id)?.kind ?? 'nothing',
      raisesGeneration: now.generation > before,
      citable: await accepted({ ...work, owner: [id] }, refused),
      quotableAsStanding: await accepted({ op: 'instruct', text, owner: [id] }, refused),
      listedAsOwnerMessage: now.ownerMessages.some((m) => m.owner === id),
      sentAsOwnerInstruction: !!delivered?.text.includes('Owner instruction ' + id),
      shownAsYou: (await view()).messages.some((m) => m.id === id && m.role === 'user'),
      threadReadAs: (await tool({ op: 'read', thread: session })).messages.find((m) => m.id === id)?.author ?? 'nothing',
    }
    rows.push(row)
  }

  // The same always-ask rule, raised on two issues and approved from the page.
  const { rules } = await (await page.request.get(base + '/api/state')).json().then((s) => s.prefs)
  const set = await page.request.post(base + '/api/prefs', {
    data: { rules: { ...rules, always: ['publish the sample'] } }, headers: { origin: base },
  })
  assert.equal(set.status(), 200)
  const approvals = []
  for (const sender of ['owner', 'test', 'agent']) {
    const command = async (request) => tool({ generation: (await status()).generation, owner: [setup], reason: 'Sample', ...request })
    const { id: issue } = await command({ ...work, text: 'Publish the sample' })
    await command({ op: 'decide', decision: 'publish', route: 'ask', issue, text: 'Publish it?', rule: 'publish the sample' })
    const assign = { op: 'assign', issue, model: 'opus', readOnly: true, text: 'Go', owner: [setup], reason: 'Sample' }
    const startsBefore = await accepted(assign, /Always ask the owner/)
    const id = await sent(async () => {
      const panel = dialog.getByRole('button', { name: /^Questions and decisions/ })
      if ((await panel.getAttribute('aria-expanded')) === 'false') await panel.click()
      await dialog.getByRole('button', { name: `for ${issue}` }).click()
    })
    approvals.push({ id, sender, startsBefore, startsAfter: await accepted(assign, /Always ask the owner/) })
  }

  const ids = [...rows, ...approvals]
  const command = randomUUID()
  await post({ briefing: command })
  const { evidence } = (await view()).briefing
  for (const row of ids) {
    row.briefingLabel = evidence.find((e) => e.ref === row.id && e.kind !== 'note')?.label ?? 'not included'
    delete row.id
  }

  // Controls. A failure here means the comparison is not usable.
  const [typed] = rows
  assert.deepEqual(
    [typed.recorded, typed.citable, typed.raisesGeneration, typed.briefingLabel], ['instruction', true, true, 'Owner instruction'])
  const field = rows.at(-1)
  assert.deepEqual([field.recorded, field.citable, field.raisesGeneration, field.listedAsOwnerMessage, field.sentAsOwnerInstruction],
    ['feedback', false, false, false, false])
  assert.deepEqual([approvals[0].startsBefore, approvals[0].startsAfter], [false, true])

  console.table(rows)
  console.table(approvals)
  const others = rows.filter((r) => r.sender !== 'owner')
  console.log(`Recorded as an owner instruction although the owner did not send it: ${
    others.filter((r) => r.recorded === 'instruction').length} of ${others.length}`)
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify({ rows, approvals }, null, 2) + '\n')
} finally {
  await browser?.close()
  db?.close()
  if (service.exitCode === null) { service.kill(); await once(service, 'exit') }
  t3.stop()
  rmSync(sandbox, { recursive: true, force: true })
}
