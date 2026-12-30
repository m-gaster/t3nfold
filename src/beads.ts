import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export type Issue = {
  id: string
  title: string
  description: string
  acceptance_criteria: string
  status: string
  assignee?: string
  notes?: string
  updated_at: string
  due_at?: string
}
export type NewIssue = {
  title: string
  description: string
  acceptance: string
  next: string
  blockedBy?: string[]
}

/** The main worktree when `repo` is a git checkout. Any other directory is its own project. */
async function canonical(repo: string) {
  const path = await realpath(repo)
  const git = async (...args: string[]) =>
    (await exec('git', ['-C', path, ...args], { env: { ...process.env, LC_ALL: 'C' } })).stdout
  try {
    const [top, dir, common] = (
      await git('rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir')
    ).split('\n')
    if ((await realpath(top)) !== path || dir === common) return path
    return (await git('worktree', 'list', '--porcelain')).split('\n')[0].slice('worktree '.length)
  } catch (e) {
    if (/not a git repository/.test(String(e))) return path
    throw e
  }
}

async function bd<T>(tracker: string, args: string[]): Promise<T> {
  const cwd = dirname(tracker)
  const { stdout } = await exec('bd', args, {
    cwd,
    // The ceiling stops bd from reading or configuring a git repository above the tracker.
    env: {
      ...process.env,
      BEADS_DIR: tracker,
      BD_JSON_ENVELOPE: '0',
      GIT_CEILING_DIRECTORIES: dirname(cwd),
    },
    maxBuffer: 64 * 1024 * 1024,
  })
  return JSON.parse(stdout || 'null')
}

function required(fields: Record<string, string>) {
  for (const [name, value] of Object.entries(fields)) if (!value?.trim()) throw Error(`${name} is required`)
}

export class Beads {
  constructor(
    private repo: string,
    private home: string,
  ) {}

  private async locate() {
    const root = await canonical(this.repo)
    const name =
      basename(root)
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-|-$/g, '') || 'project'
    const key = createHash('sha256').update(root).digest('hex').slice(0, 16)
    const fallback = join(this.home, 'beads', `${name}-${key}`)
    // A private tracker stays in use once it holds commitments, even if the project later adds its own.
    const tracker = [fallback, root].map((dir) => join(dir, '.beads')).find(existsSync)
    return { name, fallback, tracker }
  }

  private async tracker() {
    const { tracker } = await this.locate()
    if (!tracker) throw Error(`No Beads tracker for ${this.repo}`)
    return tracker
  }

  /** Initializes aside and renames, so a crash or a concurrent first create leaves one whole tracker. */
  private async initialize() {
    const { name, fallback, tracker } = await this.locate()
    if (tracker) return tracker
    const parent = dirname(fallback)
    await mkdir(parent, { recursive: true, mode: 0o700 })
    const draft = await mkdtemp(join(await realpath(parent), '.new-'))
    try {
      await bd(join(draft, '.beads'), [
        'init',
        `--prefix=${name}`,
        '--non-interactive',
        '--quiet',
        '--skip-agents',
        '--skip-hooks',
      ])
      await rename(draft, fallback).catch((e) => {
        if (!existsSync(join(fallback, '.beads'))) throw e
      })
    } finally {
      await rm(draft, { recursive: true, force: true })
    }
    return join(fallback, '.beads')
  }

  async create({ title, description, acceptance, next, blockedBy = [] }: NewIssue): Promise<Issue> {
    required({ title, description, acceptance, next })
    for (const id of blockedBy) await this.show(id)
    return bd(await this.initialize(), [
      'create',
      '--json',
      `--title=${title}`,
      `--description=${description}`,
      `--acceptance=${acceptance}`,
      `--notes=Next: ${next}`,
      ...blockedBy.map((id) => `--deps=${id}`),
    ])
  }

  async show(id: string): Promise<Issue> {
    const [issue] = await bd<Issue[]>(await this.tracker(), ['show', '--json', '--readonly', '--', id])
    // bd resolves partial IDs, which could reach an unrelated issue.
    if (issue.id !== id) throw Error(`No issue with exact ID ${id}`)
    return issue
  }

  /** Read all enrolled work in a single snapshot, including closed and blocked issues. */
  async snapshot(ids: string[]): Promise<Map<string, Issue>> {
    if (!ids.length) return new Map()
    const rows = await bd<Issue[]>(await this.tracker(), [
      'list',
      '--all',
      '--flat',
      '--json',
      '--readonly',
      '--limit=0',
    ])
    const scope = new Set(ids)
    return new Map(rows.filter((i) => scope.has(i.id)).map((i) => [i.id, i]))
  }

  async ready(): Promise<Issue[]> {
    const { tracker } = await this.locate()
    return tracker ? bd(tracker, ['ready', '--json', '--readonly', '--limit=0']) : []
  }

  async claimed(): Promise<Issue[]> {
    const { tracker } = await this.locate()
    return tracker
      ? bd(tracker, ['list', '--status=in_progress', '--flat', '--json', '--readonly', '--limit=0'])
      : []
  }

  /** Repeating a claim with the same actor succeeds, so a restart can safely retry it. */
  async claim(id: string, actor: string): Promise<Issue> {
    required({ actor })
    const { status, assignee } = await this.show(id)
    const mine = status === 'in_progress' && assignee === actor
    // bd's claim is atomic between actors but accepts blocked issues.
    if (!mine && status === 'open' && !(await this.ready()).some((issue) => issue.id === id))
      throw Error(`${id} is not ready`)
    const [issue] = await bd<Issue[]>(await this.tracker(), [
      'update',
      '--claim',
      `--actor=${actor}`,
      '--json',
      '--',
      id,
    ])
    return issue
  }

  async heartbeat(id: string, actor: string): Promise<void> {
    await bd(await this.tracker(), ['heartbeat', '--json', '--actor=' + actor, '--', id])
  }

  async note(id: string, text: string): Promise<void> {
    required({ text })
    await this.show(id)
    await bd(await this.tracker(), ['update', `--append-notes=${text}`, '--json', '--', id])
  }

  /** Moves an issue between states, keeping its claim. Refused if the issue changed since it was read. */
  async move({ id, status, assignee = '' }: Issue, to: string, text: string): Promise<void> {
    required({ text })
    await bd(await this.tracker(), [
      'update',
      `--status=${to}`,
      `--if-status=${status}`,
      `--if-assignee=${assignee}`,
      `--append-notes=${text}`,
      ...(assignee ? [`--actor=${assignee}`] : []),
      '--json',
      '--',
      id,
    ])
  }

  /** Writes the evidence and closes in one guarded update; bd exits 13 if the claim has changed. */
  async close(id: string, actor: string, evidence: string): Promise<void> {
    required({ actor, evidence })
    await this.show(id)
    await bd(await this.tracker(), [
      'update',
      '--status=closed',
      '--if-status=in_progress',
      `--if-assignee=${actor}`,
      `--append-notes=Evidence: ${evidence}`,
      `--actor=${actor}`,
      '--json',
      '--',
      id,
    ])
  }
}
