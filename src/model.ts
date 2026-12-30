type Usage = { input: number; cached: number; written: number; output: number }
type Sorting = { effort: string; record: (usage: Usage) => void }
export type Prompt = { system: string; user: string; format?: 'json'; sorting?: Sorting }
export interface Provider {
  name: string
  generate(prompt: Prompt): Promise<string>
}

export const metrics = {
  sortDiscarded: 0,
  sorting: { calls: 0, failures: 0, measured: 0, input: 0, cached: 0, written: 0, output: 0, totalMs: 0 },
  calls: 0,
  failures: 0,
  rejected: 0,
  lastMs: 0,
  totalMs: 0,
  promptTokens: 0,
  outputTokens: 0,
  tokensPerSecond: 0,
}

const BASE = 'http://127.0.0.1:11434' // literal loopback, so a hosts file cannot redirect it

async function post(path: string, body: object, timeout: number) {
  const response = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  })
  if (!response.ok) throw new Error(`Ollama returned ${response.status}`)
  return response.json()
}

export function ollama(name: string): Provider {
  let local = false
  return {
    name,
    async generate({ system, user, format, sorting }) {
      // Ollama can proxy "cloud" models to a remote host, so check before sending any thread text.
      if (/[:-]cloud$/i.test(name)) throw new Error('Cloud models are not allowed')
      if (!local) {
        const info = await post('/api/show', { model: name }, 5_000)
        if (info.remote_host || info.remote_model) throw new Error('Remote models are not allowed')
        local = true
      }
      const result = await post(
        '/api/chat',
        {
          model: name,
          stream: false,
          format,
          think: false,
          options: { temperature: 0, num_predict: 4096, num_ctx: 32768 },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        },
        45_000,
      )
      sorting?.record({
        input: result.prompt_eval_count ?? 0,
        cached: 0,
        written: 0,
        output: result.eval_count ?? 0,
      })
      metrics.promptTokens += result.prompt_eval_count ?? 0
      metrics.outputTokens += result.eval_count ?? 0
      if (result.eval_duration)
        metrics.tokensPerSecond = Math.round((result.eval_count / result.eval_duration) * 1e10) / 10
      return String(result.message?.content ?? '')
    },
  }
}

/** Returns '' on any failure, so callers fall back to deterministic text. */
export async function generate(source: Provider, prompt: Prompt): Promise<string> {
  const start = performance.now()
  metrics.calls++
  try {
    return (await source.generate(prompt)).replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim()
  } catch {
    metrics.failures++
    return ''
  } finally {
    metrics.lastMs = Math.round(performance.now() - start)
    metrics.totalMs += metrics.lastMs
  }
}

import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'

export const codex: Provider = {
  name: 'Codex · GPT-6.3 Astra',
  generate({ system, user, format, sorting }) {
    return new Promise((resolve, reject) => {
      const claude = this.name === 'Claude Opus 5.6'
      const child = spawn(
        claude ? 'claude' : 'codex',
        claude
          ? [
              '-p',
              '--model',
              'claude-opus-5-6',
              '--no-session-persistence',
              '--strict-mcp-config',
              '--tools',
              '',
              '--output-format',
              sorting ? 'json' : 'text',
            ]
          : [
              'exec',
              '--ignore-user-config',
              '--ephemeral',
              '--no-subagents',
              '--no-read-memories',
              '--web-search',
              'disabled',
              '--skip-git-repo-check',
              '-s',
              'read-only',
              '-m',
              'gpt-6.3-astra',
              ...(sorting ? ['--json'] : []),
              '--effort',
              sorting?.effort ?? 'high',
              '-',
            ],
        { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'ignore'], timeout: 240000 },
      )
      let output = ''
      child.stdout.setEncoding('utf8').on('data', (s) => (output += s))
      child.on('error', reject)
      child.stdin.on('error', reject)
      child.on('close', (code) => {
        if (code !== 0) return reject(Error(this.name + ' unavailable'))
        try {
          resolve(sorting ? sortingResult(output.trim(), claude, sorting.record) : output.trim())
        } catch (error) {
          reject(error)
        }
      })
      child.stdin.end(
        [
          'Do not use tools, run commands or access files. Analyze only the supplied data.',
          system,
          format === 'json' ? 'Output only valid JSON without fences.' : '',
          user,
        ].join('\n'),
      )
    })
  },
}
export function selectModel(name: string) {
  return name === 'codex'
    ? codex
    : name === 'claude'
      ? { ...codex, name: 'Claude Opus 5.6' }
      : name
        ? ollama(name)
        : undefined
}

export const provider = selectModel(process.env.RELAY_MODEL?.trim() ?? '')

// Input includes cache reads and writes. Neither is added again to the total.
export function sortingResult(output: string, claude: boolean, record: Sorting['record']): string {
  if (claude) {
    const result = JSON.parse(output)
    const u = result.usage
    if (u) {
      const cached = u.cache_read_input_tokens ?? 0
      const written = u.cache_creation_input_tokens ?? 0
      record({ input: u.input_tokens + cached + written, cached, written, output: u.output_tokens })
    }
    if (result.is_error) throw Error('Claude sorting failed')
    return result.result
  }
  let answer = ''
  for (const line of output.split('\n')) {
    const event = JSON.parse(line)
    if (event.type === 'item.completed' && event.item.type === 'agent_message') answer = event.item.text
    if (event.type === 'turn.completed' && event.usage) {
      const u = event.usage
      record({
        input: u.input_tokens,
        cached: u.cached_input_tokens ?? 0,
        written: u.cache_write_input_tokens ?? 0,
        output: u.output_tokens,
      })
    }
    if (event.type === 'turn.failed') throw Error('Codex sorting failed')
  }
  return answer
}

export async function generateSort(source: Provider, prompt: Prompt) {
  const configured = process.env.T3NFOLD_SORT_EFFORT
  const effort = configured === 'low' || configured === 'high' ? configured : 'medium'
  const totals = metrics.sorting
  const start = performance.now()
  totals.calls++
  let usage: Usage | undefined
  const result = await generate(source, {
    ...prompt,
    sorting: {
      effort,
      record(value) {
        usage = value
      },
    },
  })
  const elapsedMs = Math.round(performance.now() - start)
  totals.totalMs += elapsedMs
  if (!result) totals.failures++
  if (usage) {
    totals.measured++
    for (const key of ['input', 'cached', 'written', 'output'] as const) totals[key] += usage[key]
  }
  console.info(
    JSON.stringify({
      event: 'project-sort',
      model: source.name,
      effort: source === codex ? effort : undefined,
      elapsedMs,
      answered: !!result,
      usage,
    }),
  )
  return result
}
