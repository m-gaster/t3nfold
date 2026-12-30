import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readlinkSync } from 'node:fs'
import { join, sep } from 'node:path'
import type { Store } from './store.js'

export type Subject = { project: string; issue: string; criteria: string; generation: number; attempt: string; cwd: string }
export type Receipt = Subject & {
  id: string
  cmd: string[]
  output: string
  exit: number | null
  revision: string
  passed: boolean
  text: string
}
type ClosureDetails = { explanation: string; ancestors: string[]; ancestryComplete: boolean }

export function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: Infinity })
}

function paths(output: Buffer) {
  const entries: Buffer[] = []
  for (let start = 0; start < output.length;) {
    const end = output.indexOf(0, start)
    entries.push(output.subarray(start, end))
    start = end + 1
  }
  return entries
}

function revision(cwd: string): string {
  const root = git(cwd, 'rev-parse', '--show-toplevel').toString().replace(/\n$/, '')
  let head = 'unborn'
  try {
    head = git(root, 'rev-parse', '--verify', '--quiet', 'HEAD').toString().trim()
  } catch (error) {
    if ((error as { status?: number }).status !== 1) throw error
  }

  const hash = createHash('sha256')
  const add = (value: string | Buffer) => {
    hash.update(String(Buffer.byteLength(value))).update(':').update(value)
  }
  const index = git(root, 'ls-files', '--stage', '-z')
  add(index)
  // Read the files as they are on disk. The index alone misses unstaged and new files.
  const files = [
    ...paths(index).map((entry) => entry.subarray(entry.indexOf(9) + 1)),
    ...paths(git(root, 'ls-files', '--others', '--exclude-standard', '-z')),
  ].sort(Buffer.compare)
  const prefix = Buffer.from(root + sep)
  for (const [position, file] of files.entries()) {
    if (position && file.equals(files[position - 1])) continue
    add(file)
    const path = Buffer.concat([prefix, file])
    try {
      const stat = lstatSync(path)
      if (stat.isSymbolicLink()) {
        add('symlink')
        add(readlinkSync(path, { encoding: 'buffer' }))
      } else if (stat.isFile()) {
        add(String(stat.mode & 0o111))
        add(readFileSync(path))
      } else if (stat.isDirectory()) {
        add('directory')
        // Git reports a submodule or an embedded repository as a single directory.
        const directory = join(root, file.toString())
        if (existsSync(join(directory, '.git'))) add(revision(directory))
      } else {
        add(String(stat.mode))
      }
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      add('missing')
    }
  }
  return head + ':' + hash.digest('hex')
}

function execute(cwd: string, cmd: string[]): Promise<{ output: string; exit: number | null; signal: string | null }> {
  return new Promise((resolve) => {
    const child = spawn(cmd[0], cmd.slice(1), { cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks: string[] = []
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => chunks.push(chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => chunks.push(chunk))
    child.on('error', (error) => chunks.push(error.message))
    child.on('close', (exit, signal) => resolve({ output: chunks.join(''), exit, signal }))
  })
}

export class Verification {
  constructor(private store: Store) {
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS verification_runs (
        sequence INTEGER PRIMARY KEY,
        id TEXT NOT NULL UNIQUE,
        project TEXT NOT NULL,
        issue TEXT NOT NULL,
        receipt TEXT
      );
      CREATE INDEX IF NOT EXISTS verification_issue ON verification_runs(project, issue, sequence);
      CREATE TABLE IF NOT EXISTS verification_sources (
        id TEXT PRIMARY KEY REFERENCES verification_runs(id),
        thread TEXT NOT NULL,
        closure TEXT,
        closure_details TEXT
      );
    `)
    const columns = store.db.prepare('PRAGMA table_info(verification_sources)').all()
    if (!columns.some((column) => column.name === 'closure_details'))
      store.db.exec('ALTER TABLE verification_sources ADD COLUMN closure_details TEXT')
  }

  async run(subject: Subject, argv: string[], thread?: string): Promise<Receipt> {
    const cmd = [...argv]
    if (!cmd[0] || cmd.some((arg) => typeof arg !== 'string' || arg.includes('\0')))
      throw Error('Expected a verification command and its arguments')

    const current = { ...subject }
    const id = randomUUID()
    const before = revision(current.cwd)
    // Register before running so a slower earlier check cannot replace a newer result.
    this.store.db.prepare('INSERT INTO verification_runs (id, project, issue) VALUES (?, ?, ?)')
      .run(id, current.project, current.issue)
    const { output, exit, signal } = await execute(current.cwd, cmd)
    let change = ''
    try {
      if (revision(current.cwd) !== before) change = 'Git contents changed during verification.'
    } catch (error) {
      change = 'Could not recheck Git contents: ' + String(error)
    }
    const passed = exit === 0 && !change
    const receipt: Receipt = {
      ...current, id, cmd, output, exit, revision: before, passed,
      text: [
        `Verification ${passed ? 'passed' : 'failed'} for ${current.issue} in ${current.project}`,
        current.criteria,
        JSON.stringify(cmd),
        `Workspace ${current.cwd}, revision ${before}`,
        exit === null ? `No exit code${signal ? ' (signal ' + signal + ')' : ''}` : `Exit code ${exit}`,
        change,
        output,
      ].filter(Boolean).join('\n'),
    }
    // Keep the check pending until its outcome and provenance are durable together.
    this.store.db.exec('BEGIN IMMEDIATE')
    try {
      if (thread) this.store.db.prepare('INSERT INTO verification_sources (id, thread) VALUES (?, ?)').run(id, thread)
      this.store.db.prepare('UPDATE verification_runs SET receipt = ? WHERE id = ?').run(JSON.stringify(receipt), id)
      this.store.db.exec('COMMIT')
    } catch (error) {
      this.store.db.exec('ROLLBACK')
      throw error
    }
    return receipt
  }

  recordClosure(id: string, thread: string, text: string, details: ClosureDetails) {
    this.store.db.prepare(`
      INSERT INTO verification_sources (id, thread, closure, closure_details) VALUES (?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET closure = excluded.closure, closure_details = excluded.closure_details
      WHERE thread = excluded.thread
    `).run(id, thread, text, JSON.stringify(details))
  }

  source(id: string, project: string, issue: string) {
    const row = this.store.db.prepare(`
      SELECT receipt, thread, closure, closure_details FROM verification_runs LEFT JOIN verification_sources USING (id)
      WHERE id = ? AND project = ? AND issue = ?
    `).get(id, project, issue)
    if (typeof row?.receipt !== 'string') return undefined
    const receipt = JSON.parse(row.receipt) as Receipt
    if (receipt.id !== id || receipt.project !== project || receipt.issue !== issue) return undefined
    return {
      receipt,
      thread: typeof row.thread === 'string' ? row.thread : undefined,
      closure: typeof row.closure === 'string' ? row.closure : undefined,
      closureDetails: typeof row.closure_details === 'string' ? JSON.parse(row.closure_details) as ClosureDetails : undefined,
    }
  }

  latest(project: string, issue: string) {
    return this.store.db.prepare(`
      SELECT id, receipt FROM verification_runs WHERE project = ? AND issue = ? ORDER BY sequence DESC LIMIT 1
    `).get(project, issue)
  }

  matches(subject: Subject, receipt: Receipt) {
    return receipt.criteria === subject.criteria && receipt.generation === subject.generation &&
      receipt.attempt === subject.attempt && receipt.cwd === subject.cwd &&
      receipt.revision === revision(subject.cwd)
  }

  require(subject: Subject, id: string): Receipt {
    const latest = this.latest(subject.project, subject.issue)
    if (latest?.id !== id) throw Error('Verification receipt is missing or superseded')
    if (typeof latest.receipt !== 'string') throw Error('Verification is still pending')
    const receipt = JSON.parse(latest.receipt) as Receipt
    if (receipt.criteria !== subject.criteria || receipt.generation !== subject.generation ||
        receipt.attempt !== subject.attempt || receipt.cwd !== subject.cwd)
      throw Error('Verification receipt is stale for the current criteria, owner instructions, attempt or workspace')
    if (!receipt.passed) throw Error('Verification failed')
    if (receipt.revision !== revision(subject.cwd)) throw Error('Verification receipt is stale because Git contents changed')
    return receipt
  }
}
