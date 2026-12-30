export type Prompt = { system: string; user: string; format?: 'json' }
export interface Provider {
  name: string
  generate(prompt: Prompt): Promise<string>
}

export const metrics = {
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
    async generate({ system, user, format }) {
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
  generate({ system, user, format }) {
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
              'text',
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
              '-c',
              'model_reasoning_effort="high"',
              '-',
            ],
        { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'ignore'], timeout: 240000 },
      )
      let output = ''
      child.stdout.setEncoding('utf8').on('data', (s) => (output += s))
      child.on('error', reject)
      child.stdin.on('error', reject)
      child.on('close', (code) =>
        code === 0 ? resolve(output.trim()) : reject(Error(this.name + ' unavailable')),
      )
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
