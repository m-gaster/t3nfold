import type { MemoryHit } from './memory-types.js'
import { DatabaseSync } from 'node:sqlite'
import type { Decision, Chat, Preferences, Task, Snapshot, Thread } from './types.js'

const defaults: Preferences = {
  supervision: { mode: 'supervised', projects: {}, sessions: {}, instructions: '' },
  development: {},
  selected: '',
  reviewed: {},
  excludedProjects: [],
  excludedThreads: [],
  priority: [],
  later: {},
  rules: { delegate: false, review: true, always: [], reviewer: '' },
}
export function preferences(old: Preferences, change: Partial<Preferences>): Preferences {
  const p = { ...old, ...change }
  const mode = (m: unknown) => m === 'manual' || m === 'supervised' || m === 'autonomous'
  const overrides = (v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(mode)
  const strings = (a: unknown) => Array.isArray(a) && a.every((s) => typeof s === 'string')
  if (
    !change ||
    (p.development !== undefined && (!p.development || typeof p.development !== 'object' ||
      Array.isArray(p.development) || Object.values(p.development).some((v) => v !== 'fast' && v !== 'cautious'))) ||
    !mode(p.supervision?.mode) ||
    !overrides(p.supervision.projects) ||
    !overrides(p.supervision.sessions) ||
    typeof p.supervision.instructions !== 'string' ||
    Object.keys(change).some((k) => !Object.hasOwn(defaults, k)) ||
    !p.reviewed ||
    typeof p.reviewed !== 'object' ||
    Array.isArray(p.reviewed) ||
    Object.values(p.reviewed).some((v) => typeof v !== 'string') ||
    typeof p.selected !== 'string' ||
    ![p.excludedProjects, p.excludedThreads, p.priority, p.rules?.always].every(strings) ||
    typeof p.rules.delegate !== 'boolean' ||
    typeof p.rules.review !== 'boolean' ||
    typeof p.rules.reviewer !== 'string' ||
    !p.later ||
    typeof p.later !== 'object' ||
    Array.isArray(p.later) ||
    Object.values(p.later).some((v) => typeof v !== 'string' || !Number.isFinite(Date.parse(v)))
  )
    throw Error('preferences')
  return p
}
export function observes(p: Preferences, t: { id: string; projectId: string }) {
  return !p.excludedProjects.includes(t.projectId) && !p.excludedThreads.includes(t.id)
}
export class Store {
  db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    // A second local connection may briefly own the writer lock during a capture or restart.
    this.db.exec(`PRAGMA busy_timeout=5000;
 PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS decisions(k TEXT PRIMARY KEY, id TEXT, entry TEXT);
 CREATE TABLE IF NOT EXISTS memory_actions(id TEXT PRIMARY KEY, entry TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS audit(id TEXT,revision TEXT,time TEXT,route TEXT,reason TEXT);`)
  }
  get<T>(key: string, fallback: T): T {
    const row = this.db.prepare('select value from kv where k=?').get(key)
    return row ? JSON.parse(String(row.value)) : fallback
  }
  set(key: string, value: unknown) {
    this.db.prepare('insert or replace into kv values(?,?)').run(key, JSON.stringify(value))
  }
  /** Who a T3 "user" message really came from, when it was not typed by the owner. */
  sender(message: string) {
    if (this.get('agent/' + message, '')) return 'Agent evidence'
    const mark = this.get<boolean | string>('automatic/' + message, false)
    return mark && (mark === 'spoken' ? 'Spoken message' : 'Supervisor instruction')
  }
  prefs() {
    return { ...structuredClone(defaults), ...this.get<Partial<Preferences>>('prefs', {}) }
  }
  decision(key: string): Decision | undefined {
    const row = this.db.prepare('select entry from decisions where k=?').get(key)
    if (row) return JSON.parse(String(row.entry))
  }
  record(key: string, entry: Decision) {
    this.db
      .prepare('insert or replace into decisions values(?,?,?)')
      .run(key, entry.id, JSON.stringify(entry))
  }
  rememberAction(command: string, hit: MemoryHit) {
    this.db.prepare('insert or ignore into memory_actions values(?,?)').run(command, JSON.stringify(hit))
  }
  history(): Decision[] {
    return this.db
      .prepare('select entry from decisions order by rowid desc')
      .all()
      .map((row) => JSON.parse(String(row.entry)))
  }
  chat(id: string) {
    return this.get<Chat>('chat/' + id, { draft: '', entries: [] })
  }
  save(task: Task, thread: Thread) {
    const old = this.get<Task | null>('task/' + task.id, null)
    this.db.exec('begin')
    try {
      this.set('task/' + task.id, task)
      this.set('source/' + task.id, thread)
      if (!old || old.route !== task.route || old.reason !== task.reason || old.state !== task.state)
        this.db
          .prepare('insert into audit values(?,?,?,?,?)')
          .run(task.id, task.revision, new Date().toISOString(), task.route, task.reason)
      this.db.exec('commit')
    } catch (e) {
      this.db.exec('rollback')
      throw e
    }
  }
  forget(id: string) {
    this.db.prepare('delete from kv where k in (?,?)').run('task/' + id, 'source/' + id)
    this.db.prepare("delete from memory_actions where json_extract(entry, '$.thread')=?").run(id)
    this.db.prepare('delete from decisions where id=?').run(id)
    this.db.prepare('delete from audit where id=?').run(id)
  }
  tasks() {
    return this.db
      .prepare("select value from kv where k like 'task/%'")
      .all()
      .map((row) => JSON.parse(String(row.value)) as Task)
  }
}
export type Index = Pick<Snapshot, 'projects' | 'threads' | 'lastSync' | 'canAct'>
export function rank(p: Preferences, t: Task) {
  const priority = p.priority.includes(t.projectId) || p.priority.includes(t.id)
  if (t.judgment) return -t.judgment.priority - (priority ? 100 : 0)
  return (
    {
      approval: 0,
      decision: 1,
      error: 2,
      blocked: 3,
      review: 4,
      working: 10,
      uncertain: 11,
      update: 12,
      completed: 13,
    }[t.state] -
    (priority ? 3 : 0) -
    (t.memory.risks.length ? 1 : 0)
  )
}
