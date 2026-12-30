// Optional live check of Voice against the signed-in Codex, with sample threads and a recorded question.
// Usage: npm run build && node --experimental-sqlite tests/voice-live.mjs question.wav [screenshot.png]
import { chromium } from 'playwright'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { startT3 } from './t3-fixture.mjs'

const [wav, shot] = process.argv.slice(2)
const home = mkdtempSync(join(tmpdir(), 't3nfold-live-'))
writeFileSync(join(home, 'session'), 'fixture')
const t3 = await startT3(home)
const server = spawn(process.execPath, ['--experimental-sqlite', 'build/src/server.js'], {
  // HOME hides the real T3. CODEX_HOME keeps the real Codex sign-in.
  env: {
    ...process.env,
    HOME: home,
    CODEX_HOME: process.env.CODEX_HOME ?? join(homedir(), '.codex'),
    RELAY_MODEL: '',
    RELAY_SUPERVISOR: '',
    RELAY_HOME: home,
    RELAY_PORT: '4198',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const children = () => {
  try {
    return execFileSync('pgrep', ['-P', String(server.pid)]).toString().trim().split('\n')
  } catch {
    return []
  }
}
let browser
try {
  await once(server.stdout, 'data')
  browser = await chromium.launch({
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${resolve(wav)}%noloop`,
    ],
  })
  const p = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  await p.goto('http://127.0.0.1:4198/#focus')
  await p.locator('main h1', { hasText: 'push csv-export' }).waitFor()
  await p.keyboard.press('c')
  await p.getByRole('button', { name: 'Talk with Codex' }).click()
  await p.locator('#voice').waitFor()
  await p.getByRole('button', { name: 'Talk with Codex' }).click()
  await p.getByText('Codex is listening').waitFor({ timeout: 20000 })
  assert.equal(children().length, 1)
  const loudest = await p.evaluate(async () => {
    const audio = new AudioContext()
    const meter = audio.createAnalyser()
    audio.createMediaStreamSource(document.querySelector('audio').srcObject).connect(meter)
    const wave = new Float32Array(meter.fftSize)
    let peak = 0
    for (const end = Date.now() + 28000; Date.now() < end; await new Promise((done) => setTimeout(done, 40))) {
      meter.getFloatTimeDomainData(wave)
      peak = Math.max(peak, ...wave)
    }
    return peak
  })
  assert.ok(loudest > 0.01, 'no spoken reply arrived')
  console.log(await p.locator('#voiceStatus').innerText())
  console.log(await p.locator('#vSaid').innerText())
  if (shot) await p.screenshot({ path: shot })
  await p.getByRole('button', { name: 'End conversation' }).click()
  await p.getByText('Conversation ended').waitFor()
  await p.waitForTimeout(4000)
  assert.deepEqual(children(), [])
  assert.equal(t3.calls.length, 0)
  console.log('PASS live conversation, clean stop, nothing sent to T3')
} finally {
  await browser?.close()
  server.kill()
  t3.stop()
  rmSync(home, { recursive: true })
}
