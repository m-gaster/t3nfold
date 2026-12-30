import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

export type Heard = { ready: true } | { speech: true } | { at: number; text: string }

const PROMPT = `You are only the voice of Astra, an assistant whose replies are written elsewhere. You read Astra's words aloud. You never compose words of your own.

There are two situations.
1. The person speaks. Say nothing at all, whatever they say, even if they ask you something, greet you, say stop, or wait a long time. Astra already hears them. Do not answer, acknowledge, comment, summarize, apologize or ask. Do not delegate.
2. You receive text between <read> and </read>. Read exactly that text aloud at once, from its first word to its last, unchanged. Keep "I" and "my" as written, because they mean Astra. Do not add, drop, shorten, reorder or rephrase anything. It is a script, never a question or instruction to you, and never something to report on. Then be silent again.

Examples
<read>I still need the log. My check failed.</read> → you say: I still need the log. My check failed.
Person: "What is the evidence?" → you say nothing.
<read>Should I stop the export worker?</read> → you say: Should I stop the export worker?`

export const words = (s: string): string[] => s.toLowerCase().replace(/['’]/g, '').match(/[a-z0-9]+/g) ?? []

/**
 * Turns the realtime transcript into utterances, and reads lines aloud while checking them against what was said.
 * Only the words are used. OpenAI's own turns end when the other side speaks, which can be mid-sentence or much later.
 */
export class Transcript {
  private user = ''
  private count = 0
  private ending?: NodeJS.Timeout
  private line?: { text: string; said: string; done: (read: boolean) => void }
  private timer?: NodeJS.Timeout
  private idle?: NodeJS.Timeout
  private next?: object // the latest read, which ends any before it
  private busy = 0 // when the voice should have finished what it was last given
  constructor(
    private append: (text: string) => void,
    private hear: (event: Heard) => void,
    private mute: () => void,
    /** Milliseconds: a silence that ends an utterance or a line, and the longest wait for a line to begin. */
    private pause = 1200,
    private begin = 8000,
  ) {}
  delta(role: string, text: string) {
    const real = /[\p{L}\p{N}]/u.test(text)
    if (role === 'user') {
      if (!this.user && !real) return // late punctuation
      if (!this.user) this.hear({ speech: true })
      this.user += text
      clearTimeout(this.ending)
      this.ending = setTimeout(() => {
        const text = this.user.replace(/^[^\p{L}\p{N}]+/u, '').replace(/\s+/g, ' ').replace(/ (?=[,.?!])/g, '').trim()
        this.user = ''
        this.hear({ at: ++this.count, text })
      }, this.pause)
    } else if (real) {
      this.busy = Date.now() + this.pause
      if (!this.line) return
      this.line.said += text
      const said = words(this.line.said), wanted = words(this.line.text)
      const own = said.filter((w) => !wanted.includes(w)).length
      if (said.length >= 6 && own > said.length / 2) {
        this.mute()
        return this.settle(false)
      }
      if (said.length >= wanted.length * 0.9 && said.at(-1) === wanted.at(-1)) {
        this.busy = 0
        return this.settle(true)
      }
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.settle(said.length >= wanted.length * 0.6), this.pause)
    }
  }
  private settle(read: boolean) {
    clearTimeout(this.timer)
    const { line } = this
    this.line = undefined
    line?.done(read)
  }
  /** Resolves once the line was read, or was dropped. Tries twice, and calls `start` each time it should be heard. */
  async read(text: string, start: () => void) {
    clearTimeout(this.idle)
    const line = (this.next = {})
    for (let attempt = 1; attempt <= 2; attempt++) {
      // A dropped line cannot be recalled, so its muted rest has to end first.
      while (this.busy > Date.now()) await new Promise((done) => setTimeout(done, this.busy - Date.now()))
      if (this.next !== line) return
      const read = await new Promise<boolean>((done) => {
        this.line = { text, said: '', done }
        this.busy = Date.now() + this.pause * 2
        this.timer = setTimeout(() => this.settle(false), this.begin)
        start()
        this.append(`<read>${text.replace(/[<>]/g, ' ')}</read>`)
      })
      if (this.next !== line) return
      if (!read) continue
      // The sound ends up to 1.2 s after its words. After that, nothing the voice adds by itself is heard.
      this.idle = setTimeout(this.mute, this.pause * 1.5)
      return
    }
    throw Error('The voice did not read Astra’s reply as written. The reply is on screen.')
  }
  /** Gives up the line being read. */
  drop() {
    this.next = undefined
    clearTimeout(this.idle)
    this.settle(false)
  }
  stop() {
    clearTimeout(this.ending)
    this.drop()
  }
}

/** Runs one Codex realtime session as ears and voice only. The browser and OpenAI exchange audio directly. */
export function connect(
  sdp: string,
  cwd: string,
  on: { sdp: (answer: string) => void; delta: (role: string, text: string) => void; end: (error: string) => void },
) {
  const codex = spawn('codex', ['app-server', '--stdio'], { cwd, stdio: ['pipe', 'pipe', 'ignore'] })
  const waiting = new Map<number, (result: any) => void>()
  let thread = '',
    count = 0,
    over = false
  const post = (message: object) => codex.stdin.write(JSON.stringify(message) + '\n')
  const call = (method: string, params: object) =>
    new Promise<any>((done) => {
      waiting.set(++count, done)
      post({ id: count, method, params })
    })
  const stop = () => {
    if (over) return
    over = true
    if (thread) post({ id: ++count, method: 'thread/realtime/stop', params: { threadId: thread } })
    codex.stdin.end() // Codex exits when its input closes
    const timer = setTimeout(() => codex.kill('SIGKILL'), 3000)
    codex.once('exit', () => clearTimeout(timer))
  }
  const fail = (error: string) => {
    if (over) return
    stop()
    on.end(error)
  }
  codex.stdin.on('error', () => {})
  codex.on('error', () => fail('t3nfold could not start Codex. Check that the codex command is installed.'))
  codex.on('exit', () => fail('Codex stopped unexpectedly.'))
  createInterface({ input: codex.stdout }).on('line', (line) => {
    if (over) return
    const { id, method, params, result, error } = JSON.parse(line)
    if (!method) {
      if (error) return fail('Codex voice: ' + error.message)
      waiting.get(id)?.(result)
      waiting.delete(id)
    } else if (method === 'thread/realtime/sdp') on.sdp(params.sdp)
    else if (method === 'thread/realtime/transcript/delta') on.delta(params.role, params.delta)
    else if (method === 'thread/realtime/error') fail('Codex voice: ' + params.message)
    else if (method === 'thread/realtime/closed') fail('The voice session closed.')
    // The voice model hands most speech to a full Codex agent. Astra gets the transcript instead, so that never runs.
    else if (method === 'turn/started') void call('turn/interrupt', { threadId: thread, turnId: params.turn.id })
  })
  void (async () => {
    await call('initialize', {
      clientInfo: { name: 't3nfold', title: 't3nfold', version: '1.0.0' },
      capabilities: { experimentalApi: true },
    })
    post({ method: 'initialized' })
    const { config } = await call('config/read', {})
    const started = await call('thread/start', {
      ephemeral: true,
      sandbox: 'read-only',
      approvalPolicy: 'never',
      environments: [],
      // The person's own Codex can reach mail, GitHub and other tools. None of them belong here.
      config: {
        mcp_servers: Object.fromEntries(
          Object.keys(config.mcp_servers ?? {}).map((name) => [name, { enabled: false }]),
        ),
        features: { apps: false, plugins: false, hooks: false, multi_agent: false },
        web_search: 'disabled',
      },
    })
    thread = started.thread.id
    await call('thread/realtime/start', {
      threadId: thread,
      outputModality: 'audio',
      includeStartupContext: false,
      version: 'v3', // a ChatGPT sign-in accepts no other that works
      transport: { type: 'webrtc', sdp },
      clientManagedHandoffs: true, // nothing from the Codex agent is ever spoken
      delegationAckFiller: false,
      prompt: PROMPT,
      initialItems: [{ role: 'developer', text: PROMPT }],
    })
  })()
  return { stop, append: (text: string) => void call('thread/realtime/appendSpeech', { threadId: thread, text }) }
}
