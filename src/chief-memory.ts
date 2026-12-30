import { createHash } from 'node:crypto'
import type { SQLOutputValue } from 'node:sqlite'
import type { Store } from './store.js'
import { redact } from './t3.js'

type MemoryRecord = {
  project: string
  issue?: string
  thread?: string
  ref?: string
  kind: string
  text: string
  key?: string
}

/** Kinds that say who sent something. Only the service writes them, so Astra cannot create one with `remember`. */
export const reserved = ['instruction', 'spoken', 'feedback', 'agent message', 'coverage gap', 'coverage confirmed']

export type Entry = MemoryRecord & { id: number; at: string; reviewed: boolean }

/** What the service itself saw of T3. The key separates these from anything saved under the same kind before it was reserved. */
export const isCoverage = (row: MemoryRecord) =>
  ['coverage gap', 'coverage confirmed'].includes(row.kind) && row.key === row.ref + '/' + row.kind

const columns = 'id, at, reviewed, project, issue, thread, ref, kind, text, key'
const inScope = `project in (select value from json_each(?))
  and (thread is null or thread not in (select value from json_each(?)))`

function entry(row: Record<string, SQLOutputValue>): Entry {
  return {
    id: Number(row.id),
    at: String(row.at),
    reviewed: row.reviewed === 1,
    project: String(row.project),
    kind: String(row.kind),
    text: String(row.text),
    ...(typeof row.issue === 'string' && { issue: row.issue }),
    ...(typeof row.thread === 'string' && { thread: row.thread }),
    ...(typeof row.ref === 'string' && { ref: row.ref }),
    ...(typeof row.key === 'string' && { key: row.key }),
  }
}

export class ChiefMemory {
  constructor(private store: Store) {
    store.db.exec(`
      create table if not exists chief_memory (
        id integer primary key,
        at text not null,
        reviewed integer not null default 0,
        project text not null,
        issue text,
        thread text,
        ref text,
        kind text not null,
        text text not null,
        key text,
        key_hash text,
        unique(project, key_hash)
      );
      create index if not exists chief_memory_project_id on chief_memory(project, id);
    `)
  }

  private scope(projects: string[]): [string[], string[]] {
    const { excludedProjects, excludedThreads } = this.store.prefs()
    const hidden = new Set(excludedThreads)
    if (hidden.size || excludedProjects.length) {
      for (const task of this.store.tasks()) {
        if (
          excludedProjects.includes(task.projectId) ||
          [task.parentId, task.rootId].some((id) => id && excludedThreads.includes(id))
        )
          hidden.add(task.id)
      }
    }
    return [projects.filter((project) => !excludedProjects.includes(project)), [...hidden]]
  }

  /** Returns zero when the source is excluded. A retry keeps the original entry and review marker. */
  record({ project, issue, thread, ref, kind, text, key }: MemoryRecord): number {
    const [allowed, hidden] = this.scope([project])
    if (!allowed.length || (thread !== undefined && hidden.includes(thread))) return 0
    // Distinct retry keys can have the same redacted display text.
    const keyHash = key === undefined ? null : createHash('sha256').update(key).digest('hex')
    const row = this.store.db.prepare(`
      insert into chief_memory(at, project, issue, thread, ref, kind, text, key, key_hash)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(project, key_hash) do update set id = id
      returning id
    `).get(
      new Date().toISOString(), project, issue === undefined ? null : redact(issue), thread ?? null,
      ref === undefined ? null : redact(ref), redact(kind), redact(text),
      key === undefined ? null : redact(key), keyHash,
    )!
    return Number(row.id)
  }

  search(query: string, projects: string[]): Entry[] {
    const phrase = query.trim().toLowerCase()
    const words = phrase.split(/\s+/).filter(Boolean)
    const rows = this.store.db.prepare(`
      select ${columns} from chief_memory where ${inScope} order by id desc
    `).all(...this.scope(projects).map((ids) => JSON.stringify(ids)))
    return rows.map(entry).flatMap((hit) => {
      const content = `${hit.kind}\n${hit.text}`.toLowerCase()
      const index = [content, hit.project, hit.issue, hit.thread, hit.ref, hit.key].join('\n').toLowerCase()
      if (!words.every((word) => index.includes(word))) return []
      const score = words.filter((word) => content.includes(word)).length + Number(content.includes(phrase))
      return [{ hit, score }]
    }).sort((a, b) => b.score - a.score || b.hit.id - a.hit.id).map(({ hit }) => hit)
  }

  summary(project: string, text?: string): string {
    if (this.store.prefs().excludedProjects.includes(project)) return ''
    const key = 'chief/summary/' + project
    if (text === undefined) return this.store.get(key, '')
    const clean = redact(text)
    this.store.set(key, clean)
    return clean
  }

  /** The record made under this key, or zero. */
  keyed(project: string, key: string) {
    const hash = createHash('sha256').update(key).digest('hex')
    return Number(this.store.db.prepare('select id from chief_memory where project = ? and key_hash = ?').get(project, hash)?.id ?? 0)
  }

  last() {
    return Number(this.store.db.prepare('select coalesce(max(id), 0) id from chief_memory').get()!.id)
  }

  /** Every visible record after one ID and up to another. */
  between(after: number, through: number, projects: string[]): Entry[] {
    return this.store.db.prepare(`
      select ${columns} from chief_memory where ${inScope} and id > ? and id <= ? order by id
    `).all(...this.scope(projects).map((ids) => JSON.stringify(ids)), after, through).map(entry)
  }

  review(through: number, projects: string[]): void {
    this.store.db.prepare(`
      update chief_memory set reviewed = 1 where id <= ? and reviewed = 0 and ${inScope}
    `).run(through, ...this.scope(projects).map((ids) => JSON.stringify(ids)))
  }

  briefingEntries(projects: string[], threads: Record<string, string>, ids?: number[]): Entry[] {
    const [allowed, hidden] = this.scope(projects).map((scope) => JSON.stringify(scope))
    return this.store.db.prepare(`
      select ${columns} from chief_memory where ${inScope}
      and (thread is null or kind in ('verified', 'coverage gap', 'coverage confirmed') or exists (
        select 1 from json_each(?) where key = chief_memory.thread and value = chief_memory.project
      ))
      and kind not in ('response', 'feedback', 'agent message')
      and (? is null or id in (select value from json_each(?)))
      order by id
    `).all(allowed, hidden, JSON.stringify(threads), ids ? 1 : null, JSON.stringify(ids ?? [])).map(entry)
  }

  hasUncapturedBriefingEntries(projects: string[], captured: number[]) {
    const scope = this.scope(projects).map((ids) => JSON.stringify(ids))
    return !!this.store.db.prepare(`
      select 1 from chief_memory where ${inScope} and reviewed = 0 and kind not in ('response', 'feedback', 'agent message')
      and id not in (select value from json_each(?)) limit 1
    `).get(...scope, JSON.stringify(captured))
  }

  reviewEntries(ids: number[]) {
    this.store.db.prepare(`
      update chief_memory set reviewed = 1 where id in (select value from json_each(?))
    `).run(JSON.stringify(ids))
  }

  /** A message the owner typed. Only the service records these with their own ID as the key. */
  instruction(ref: string) {
    return this.message('instruction', ref)
  }
  /** Recognized speech. It is never authority. */
  spoken(ref: string) {
    return this.message('spoken', ref)
  }
  /** The record of why an issue was taken on. Its last line lists the authority. */
  commitment(project: string, issue: string): Entry | undefined {
    const row = this.store.db.prepare(`
      select ${columns} from chief_memory where kind = 'commitment' and project = ? and key = ?
    `).get(project, 'commit/' + issue)
    return row && entry(row)
  }
  private message(kind: string, ref: string): Entry | undefined {
    const row = this.store.db.prepare(`
      select ${columns} from chief_memory where kind = ? and ref = ? and key = ref
    `).get(kind, ref)
    return row && entry(row)
  }

  /** A visible record that can support a lesson. Lessons cannot support each other, and an agent's claim is not a case. */
  source(id: number, project: string): Entry | undefined {
    const row = this.store.db.prepare(`
      select ${columns} from chief_memory where ${inScope} and id = ? and kind not in ('lesson', 'lesson use', 'agent message')
    `).get(...this.scope([project]).map((ids) => JSON.stringify(ids)), id)
    return row && entry(row)
  }

  recent(projects: string[], limit = 20, kind?: string): Entry[] {
    return this.store.db.prepare(`
      select ${columns} from chief_memory where ${inScope} and kind = coalesce(?, kind) order by id desc limit ?
    `).all(...this.scope(projects).map((ids) => JSON.stringify(ids)), kind ?? null, limit).map(entry)
  }
}
