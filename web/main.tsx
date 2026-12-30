import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent as Key,
  type ReactNode,
} from 'react'
import { createRoot } from 'react-dom/client'
import type { BriefingEvidence, ChiefBriefingView } from '../src/chief-briefing.js'
import type { Action, Chat, Decision, Message as Entry, Mode, ModelGroup, ModelSelection, Pending, Preferences, Project, Snapshot, State, Supervision, Task } from '../src/types.js'
import { routineLine, type RoutineTurn, type Work } from '../src/routine.js'
import { arrange, brief as inBrief, checks, compare, isNew, isRoutine, isSetup } from './evidence.js'
import { verificationLabel } from './verification-label.js'
import { attention as standingOf, incomplete, type Attention, type ChiefAsk, type First, type Supervision as Supervising } from './attention.js'
import { MemorySearch } from './MemorySearch.js'
import { Rich } from './Rich.js'
import { talkToAstra } from './chief-voice.js'
import { converse, type Turn } from './voice.js'

const stateNames: Record<State, string> = {
  approval: 'Needs approval',
  decision: 'Decision',
  blocked: 'Blocked',
  error: 'Error',
  review: 'Ready for review',
  working: 'Running',
  completed: 'Completed',
  update: 'Update',
  uncertain: 'Unclear',
}
const modeNames: Record<Mode, string> = {
  manual: 'Manual',
  supervised: 'Supervised',
  autonomous: 'Autonomous',
}
const modes = Object.keys(modeNames) as Mode[]
const modeNotes: Record<Mode, string> = {
  manual: 'Every request comes to you.',
  supervised:
    't3nfold handles routine requests that fit the thread’s goal. You decide whether to start suggested work in a separate chat.',
  autonomous: 't3nfold can make product choices and start unrequested work in separate chats.',
}
const attention: State[] = ['approval', 'decision', 'blocked', 'error', 'review']
const laterHours = 4

// Requests

async function api<T>(path: string, body?: unknown): Promise<T> {
  const json = body === undefined ? undefined : JSON.stringify(body)
  const request = () => fetch(
    path,
    json === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: json,
          keepalive: json.length < 20000, // lets a draft finish saving as the tab closes; browsers cap this at 64 KB
        },
  )
  let res = await request()
  // A server restart invalidates the session before the next state poll can renew it.
  // A 401 is returned before the server reads the command.
  if (res.status === 401) {
    await fetch('/')
    res = await request()
  }
  if (!res.ok) {
    const message = (await res.json().catch(() => null))?.error
    const reason = res.status === 401 ? 'The session expired. Reload t3nfold.'
      : res.status === 403 ? 'Access denied. Open t3nfold from its local address.'
      : res.status === 404 ? 'This item is no longer available. Refresh the inbox.'
      : `t3nfold could not complete the request (HTTP ${res.status}).`
    throw new Error(message || reason, { cause: res.status })
  }
  return res.json()
}
// An unconfirmed action keeps its id, so T3 runs it once however often it is retried.
// It lasts as long as the tab, like a draft, so a reload cannot send twice.
function kept(name: string, storage: 'sessionStorage' | 'localStorage' = 'sessionStorage') {
  let map = new Map<string, string>()
  try {
    map = new Map(JSON.parse(window[storage].getItem(name) ?? '[]'))
  } catch {}
  const save = () => {
    try {
      window[storage].setItem(name, JSON.stringify([...map]))
    } catch {} // storage is full or off, so this page's memory has to do
  }
  return {
    get: (key: string) => map.get(key),
    set(key: string, value: string) {
      map.set(key, value)
      save()
    },
    delete(key: string) {
      map.delete(key)
      save()
    },
  }
}
const attempts = kept('attempts')
const drafts = kept('drafts')
const lasting = kept('astra', 'localStorage') // the last message you saw, and the pinned view
// One request at a time per key, so a late response cannot overwrite a newer change.
const chains = new Map<string, Promise<unknown>>()
function serial<T>(key: string, run: () => Promise<T>): Promise<T> {
  const next = (chains.get(key) ?? Promise.resolve()).catch(() => {}).then(run)
  chains.set(key, next)
  return next
}
const chatApi = (id: string, body?: { draft: string } | { question: string }) =>
  serial('chat:' + id, () =>
    body ? api<Chat>('/api/chat', { id, ...body }) : api<Chat>('/api/chat?id=' + encodeURIComponent(id)),
  )

/** Counts an answer that hangs the same as one that fails. */
function useSilence() {
  const heard = useRef(Date.now())
  const [silent, setSilent] = useState(false)
  useEffect(() => {
    const timer = window.setInterval(() => setSilent(Date.now() - heard.current > 15000), 2500)
    return () => clearInterval(timer)
  }, [])
  return [silent, () => { heard.current = Date.now(); setSilent(false) }] as const
}

type Act = (task: Task, action: Action, done: string) => Promise<void>
type SavePrefs = (patch: Partial<Preferences>) => void
function useSnapshot() {
  const [snap, setSnap] = useState<Snapshot>()
  const [down, setDown] = useState(false)
  const [silent, heard] = useSilence()
  const [unsaved, setUnsaved] = useState(false)
  const [done, setDone] = useState('')
  const doneTimer = useRef(0)
  const latest = useRef<Snapshot>(undefined)
  const writes = useRef(0)
  const version = useRef('')
  const put = (s: Snapshot) => {
    latest.current = s
    setSnap(s)
  }
  useEffect(() => {
    let timer = 0,
      stopped = false
    const poll = async () => {
      const before = writes.current
      try {
        const s = await serial('state', async () => {
          const r = await fetch('/api/state?since=' + version.current)
          if (r.status === 401) {
            await fetch('/')
            version.current = ''
            throw Error('Session refreshed')
          }
          if (!r.ok) throw Error('Unavailable')
          const state = await r.json()
          if (before === writes.current) version.current = r.headers.get('X-Relay-Version') ?? version.current
          return state as Snapshot | null
        })
        if (s && before === writes.current) put(s)
        heard()
        setDown(false)
      } catch {
        setDown(true)
      }
      if (!stopped) timer = window.setTimeout(poll, 4000)
    }
    poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [])
  const savePrefs: SavePrefs = (patch) => {
    const s = latest.current
    if (!s) return
    const mine = ++writes.current
    put({ ...s, prefs: { ...s.prefs, ...patch } })
    serial('state', () => api<Snapshot>('/api/prefs', patch)).then(
      (r) => {
        setUnsaved(false)
        if (mine === writes.current) put(r)
      },
      () => {
        setUnsaved(true)
        version.current = '' // the next poll replaces the unsaved change with what t3nfold really has
      },
    )
  }
  const post = async (path: string, body: object, message: string) => {
    const key = JSON.stringify([path, body])
    const command = attempts.get(key) ?? crypto.randomUUID()
    attempts.set(key, command)
    try {
      const s = await serial('state', () => api<Snapshot>(path, { ...body, command }))
      writes.current++
      put(s)
    } catch (e) {
      if ((e as Error).cause === 409) attempts.delete(key)
      throw e
    }
    attempts.delete(key)
    clearTimeout(doneTimer.current)
    setDone(message)
    doneTimer.current = window.setTimeout(setDone, 6000, '')
    return command
  }
  const act: Act = async (task, action, message) => {
    await post('/api/act', { id: task.id, action }, message)
  }
  // Returns the id of the thread it started.
  const launch = async ({ id, start }: Project, text: string, model?: ModelSelection) =>
    start!.environmentId + '/' + (await post('/api/new', { project: id, text, model }, 'Your chat has started.'))
  const notice = down || silent
    ? 't3nfold is not responding.' + (snap ? ' Showing the last update.' : '')
    : unsaved
      ? 'That change was not saved. Try again.'
      : snap && !snap.online
        ? 'T3 is offline.' + (snap.lastSync ? ' Last synced ' + clock(snap.lastSync) + '.' : '')
        : done
  return { snap, down: down || silent, notice, savePrefs, act, launch }
}

// Small helpers and shared parts

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
function ago(iso: string) {
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000))
  return Number.isNaN(m)
    ? ''
    : m < 1
      ? 'now'
      : m < 60
        ? m + 'm'
        : m < 1440
          ? Math.floor(m / 60) + 'h'
          : Math.floor(m / 1440) + 'd'
}
const toggled = (list: string[], id: string) =>
  list.includes(id) ? list.filter((x) => x !== id) : [...list, id]

const icons = {
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
  focus: 'M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16M12 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2',
  chat: 'M20 14a4 4 0 0 1-4 4H9l-5 3v-6a4 4 0 0 1-1-3V8a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v5Z',
  close: 'M6 6l12 12M6 18 18 6',
  right: 'M9 6l6 6-6 6',
  plus: 'M12 5v14M5 12h14',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  send: 'M21 3 9 15M21 3l-6 18-5-7-7-5z',
  lock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2M8 10V7a4 4 0 0 1 8 0v3',
  inbox: 'M3 13 6 5h12l3 8v6H3z M3 13h5l2 3h4l2-3h5',
  filter:
    'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m7 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  thread:
    'M6 7h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3M8 7V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2',
  mic: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3M5 11a7 7 0 0 0 14 0M12 18v3',
  play: 'M7 4l13 8L7 20z',
  stop: 'M6 6h12v12H6z',
  audio: 'M3 9h4l5-4v14l-5-4H3z M16 9q3 3 0 6m3-9q6 6 0 12',
  quiet: 'M3 9h4l5-4v14l-5-4H3z M16 10l5 5m0-5-5 5',
  wave: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
}
const Icon = ({ name, size = 18 }: { name: keyof typeof icons; size?: number }) => (
  <svg
    aria-hidden="true"
    width={size}
    height={size}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.65"
    strokeLinecap="round"
    strokeLinejoin="round"
    viewBox="0 0 24 24"
  >
    <path d={icons[name]} />
  </svg>
)

const T3Link = ({
  task,
  className = 'threadOpen',
  onClick,
}: {
  task: Task
  className?: string
  onClick?: () => void
}) =>
  task.url ? (
    <a href={task.url} target="_blank" rel="noopener noreferrer" className={className} onClick={onClick}>
      <Icon name="thread" size={16} />
      Open in T3
    </a>
  ) : null

function NumberHint({ index }: { index: number }) {
  return index < 9 ? <kbd className="numberHint" aria-hidden="true">⌘{index + 1}</kbd> : null
}

// Scope shortcuts to the reply being written, or else the topmost dialog, which comes last in the page.
// The displayed order includes any search filter.
function pickNumber(e: KeyboardEvent) {
  if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey ||
      !/^[1-9]$/.test(e.key)) return
  const scope = (e.target as HTMLElement).closest?.('.reply') ?? [...document.querySelectorAll('dialog[open]')].at(-1)
  const option = scope?.querySelectorAll<HTMLElement>('[data-numbered]')[Number(e.key) - 1]
  if (!option) return
  e.preventDefault()
  option.click()
}

/** The banner for a question with a deadline. Dialogs repeat it, because they cover the page. */
const Banner = createContext<ReactNode>(null)

function Dialog({
  title,
  tools,
  onClose,
  children,
  ...rest
}: { title?: string; tools?: ReactNode; onClose: () => void; children: ReactNode } & Omit<
  ComponentProps<'dialog'>,
  'title' | 'onClose'
>) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    el.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    return () => el.close() // returns focus to the control that opened it
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      {...rest}
      onClose={(e) => {
        if (e.currentTarget.isConnected) onClose()
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return
        const r = e.currentTarget.getBoundingClientRect()
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose()
      }}
    >
      {title && (
        <div className="dialoghead">
          <h2>{title}</h2>
          {tools}
          <button className="icon" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </div>
      )}
      {useContext(Banner)}
      {children}
    </dialog>
  )
}

const Flip = ({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) => (
  <button role="switch" aria-checked={on} aria-label={label} className="flip" onClick={onClick}>
    <span className={'switch ' + (on ? 'on' : '')} />
  </button>
)
const Line = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) => (
  <div className="ruleLine">
    <div>
      <strong>{title}</strong>
      {note && <small>{note}</small>}
    </div>
    {children}
  </div>
)

// Supervision

const inherited = (s: Supervision, projectId: string) => s.projects[projectId] ?? s.mode
const modeOf = (s: Supervision, t: Task) => s.sessions[t.id] ?? inherited(s, t.projectId)
/** Why t3nfold cannot decide anything right now, whatever the mode. */
const onHold = (s: Snapshot) =>
  !s.online
    ? 'T3 is offline.'
    : !s.canAct
      ? 't3nfold can read T3 but not act in it.'
      : !s.supervisor
        ? 'No supervisor model is set up. See “Supervision” in the README.'
        : ''
const waiting = (s: Snapshot) => onHold(s) + ' Every request waits for you.'
const modeLabel = (s: Snapshot, mode: Mode) =>
  modeNames[mode] + (mode !== 'manual' && onHold(s) ? ' (paused)' : '')
const modeNote = (s: Snapshot, mode: Mode) => (mode !== 'manual' && onHold(s) ? waiting(s) : modeNotes[mode])
function withMode(map: Record<string, Mode>, id: string, mode?: Mode) {
  const { [id]: _, ...rest } = map
  return mode ? { ...rest, [id]: mode } : rest
}
const ModeSelect = ({
  label,
  value,
  from,
  onChange,
}: {
  label: string
  value?: Mode
  from: string
  onChange: (mode?: Mode) => void
}) => (
  <select
    className={'mode' + (value ? ' set' : '')}
    aria-label={label}
    value={value ?? ''}
    onChange={(e) => onChange((e.target.value || undefined) as Mode | undefined)}
  >
    <option value="">{from}</option>
    {modes.map((m) => (
      <option key={m} value={m}>
        {modeNames[m]}
      </option>
    ))}
  </select>
)
const DecisionLine = ({ entry: h }: { entry: Decision }) => (
  <article className="decision">
    <p>
      <strong>{h.action}.</strong> {h.reason}
    </p>
    <small>
      {new Date(h.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · {modeNames[h.mode]}
    </small>
  </article>
)
const fromProject = (s: Supervision, projectId: string) =>
  (s.projects[projectId] ? 'Project: ' : 'Default: ') + modeNames[inherited(s, projectId)]

// Focus

function Peek({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<'' | 'hover' | 'pinned'>('')
  const wrap = useRef<HTMLDivElement>(null)
  const timer = useRef(0)
  const set = (v: typeof open) => {
    clearTimeout(timer.current)
    setOpen(v)
  }
  const soon = (v: typeof open, ms: number) => {
    clearTimeout(timer.current)
    timer.current = window.setTimeout(setOpen, ms, v)
  }
  useEffect(() => {
    const click = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) set('')
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') set('')
    }
    document.addEventListener('click', click)
    document.addEventListener('keydown', key)
    return () => {
      clearTimeout(timer.current)
      document.removeEventListener('click', click)
      document.removeEventListener('keydown', key)
    }
  }, [])
  useEffect(() => {
    if (open === 'pinned') wrap.current?.querySelector('#recap')?.scrollIntoView({ block: 'nearest' })
  }, [open])
  return (
    <div
      className="peek"
      ref={wrap}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse' && open !== 'pinned') soon('hover', 160)
      }}
      onPointerLeave={() => {
        if (open !== 'pinned') soon('', 180)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) set('')
      }}
    >
      <button
        className="peekbutton"
        aria-expanded={!!open}
        aria-controls="recap"
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible') && open !== 'pinned') set('hover')
        }}
        onClick={() => set(open === 'pinned' ? '' : 'pinned')}
      >
        Context <Icon name="right" size={15} />
      </button>
      <div id="recap" hidden={!open}>
        <div className="summary">{children}</div>
      </div>
    </div>
  )
}

const Message = ({ head, children }: { head: string; children?: ReactNode }) => (
  <section className="focus">
    <h1 aria-live="polite">{head}</h1>
    {children}
  </section>
)

// Inbox

type Tab = 'Agents' | 'Updates' | 'Inbox' | 'All' | 'Running' | 'Later' | 'Search'
const narrowQuery = matchMedia('(max-width: 760px)')
function useNarrow() {
  const [narrow, setNarrow] = useState(narrowQuery.matches)
  useEffect(() => {
    const change = () => setNarrow(narrowQuery.matches)
    narrowQuery.addEventListener('change', change)
    return () => narrowQuery.removeEventListener('change', change)
  }, [])
  return narrow
}
function Inbox({
  tab,
  setTab,
  tasks,
  isOpen,
  isLater,
  select,
  controls,
  workspace,
  shortcut,
  notice,
  standing,
  workers,
  astra,
  onClose,
}: {
  tab: Tab
  setTab: (t: Tab) => void
  tasks: Task[]
  isOpen: (t: Task) => boolean
  isLater: (t: Task) => boolean
  select: (t: Task) => void
  controls: (t: Task, replying: boolean, reply: SetReply) => ReactNode
  workspace: (shown?: Task) => ReactNode
  shortcut: (e: KeyboardEvent, shown?: Task, reply?: SetReply) => void
  notice: string
  standing: Attention
  /** The issue behind each of Astra's workers. */
  workers: Record<string, string>
  astra: () => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [viewed, setViewed] = useState('')
  const [replying, setReplying] = useState('')
  const timer = useRef(0)
  const hovered = useRef('')
  const narrow = useNarrow()
  useEffect(() => () => clearTimeout(timer.current), [])
  const view = (id: string) => {
    clearTimeout(timer.current)
    setViewed(id)
    if (id !== replying) setReplying('')
  }
  const reply = (id: string) => (open: boolean) => {
    clearTimeout(timer.current)
    setReplying((now) => (open ? id : now === id ? '' : now))
  }
  useEffect(() => setReplying(''), [tab])
  // A task stays listed while you write to it, even if a poll moves it to another tab.
  const visible = tasks.filter((t) =>
    t.id === replying ||
    (tab === 'Inbox'
      ? isOpen(t)
      : tab === 'Agents'
        ? t.judgment?.agent && !isLater(t)
        : tab === 'Updates'
          ? (t.state === 'update' || t.state === 'uncertain') && !isLater(t)
          : tab === 'Later'
            ? isLater(t)
            : tab === 'Running'
              ? t.status === 'running' || t.state === 'working'
              : tab === 'All' ||
                [t.project, t.title, t.repo, t.branch, t.agent, t.headline, t.brief, stateNames[t.state]]
                  .join(' ')
                  .toLowerCase()
                  .includes(query.trim().toLowerCase())),
  )
  const shown = visible.find((t) => t.id === viewed) ?? (narrow ? undefined : visible[0])
  // Hold the visible task in place when a poll reorders the list.
  useEffect(() => {
    if (shown && shown.id !== viewed) setViewed(shown.id)
  }, [shown?.id, viewed])
  // The narrow layout starts with every row closed.
  useEffect(() => {
    if (narrow) view('')
  }, [narrow])
  const navigate = (e: Key<HTMLElement>) => {
    const letter = !e.nativeEvent.isComposing && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement)
    const down = e.key === 'ArrowDown' || (letter && e.key.toLowerCase() === 'j')
    const writing = (e.target as HTMLElement).closest('.reply')
    if (writing || (!down && e.key !== 'ArrowUp' && !(letter && e.key.toLowerCase() === 'k'))) {
      shortcut(e.nativeEvent, shown, shown && reply(shown.id))
      return
    }
    if (e.key.startsWith('Arrow') && (e.target as HTMLElement).closest('.exact')) return // the arrows scroll it
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('.row')]
    if (!rows.length) return
    e.preventDefault()
    const i = rows.indexOf(document.activeElement as HTMLElement)
    const next = i < 0 ? (down ? 0 : rows.length - 1) : (i + (down ? 1 : -1) + rows.length) % rows.length
    rows[next].focus()
    if (narrow) view(visible[next].id)
  }
  const read = (t: Task) => (
    <div className="read" key={t.id}>
      <div className="byline">
        {t.project} · {t.title}
      </div>
      <h3>{t.headline}</h3>
      <h4>Where things stand</h4>
      <p>{t.brief}</p>
      {t.action && (
        <>
          <h4>Suggested next step</h4>
          <p>{t.action}</p>
        </>
      )}
      {t.tradeoff && (
        <>
          <h4>Tradeoff</h4>
          <p>{t.tradeoff}</p>
        </>
      )}
      {controls(t, t.id === replying, reply(t.id))}
    </div>
  )
  return (
    <Dialog
      title={tab === 'Search' ? 'Search' : 'Inbox'}
      className="inboxPanel"
      onClose={onClose}
      tools={workspace(shown)}
      onKeyDown={navigate}
    >
      {tab === 'Search' ? (
        <input
          id="query" className="query"
          data-autofocus
          autoFocus
          type="search"
          aria-label="Search projects or tasks"
          placeholder="Search projects or tasks"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            view('') // show the top match, which Enter opens
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && visible[0]) select(visible[0])
          }}
        />
      ) : (
        <div className="tabs">
          {(['Inbox', 'Agents', 'Updates', 'Running', 'Later', 'All'] as const).map((name) => (
            <button
              key={name}
              aria-pressed={tab === name}
              className={tab === name ? 'current' : ''}
              onClick={() => setTab(name)}
            >
              {name === 'Inbox' ? 'Open' : name}
            </button>
          ))}
          <button className="icon" aria-label="Search all tasks" onClick={() => setTab('Search')}>
            <Icon name="search" />
          </button>
        </div>
      )}
      {tab === 'Inbox' && standing.astra && (
        <button className="item astraRow" onClick={astra}>
          <span><strong>Astra</strong><small>{standing.astra}</small></span>
          <Icon name="right" />
        </button>
      )}
      <div className={'split' + (visible.length ? '' : ' emptyList')}>
        <div id="results">
          {visible.map((t, i) => (
            <div className="entry" key={t.id}>
              <button
                data-numbered
                className={'row' + (t === shown ? ' viewing' : '')}
                aria-current={t === shown || undefined}
                aria-expanded={narrow ? t === shown : undefined}
                // Movement, not entry: a dialog closing above the list must not change the preview.
                // Neither must a stray pointer while a reply is being written.
                onPointerMove={(e) => {
                  if (narrow || replying || e.pointerType !== 'mouse' || hovered.current === t.id) return
                  hovered.current = t.id
                  clearTimeout(timer.current)
                  timer.current = window.setTimeout(setViewed, 140, t.id)
                }}
                onPointerLeave={() => {
                  hovered.current = ''
                  clearTimeout(timer.current)
                }}
                onFocus={() => {
                  if (!narrow) view(t.id)
                }}
                onClick={(e) => {
                  if (narrow) view(t === shown ? '' : t.id)
                  else if ((e.nativeEvent as PointerEvent).pointerType === 'touch') view(t.id)
                  else select(t)
                }}
              >
                <span className="byline">
                  {t.project} <span>·</span> {isLater(t) ? 'Later' : stateNames[t.state]} <span>·</span>{' '}
                  {ago(t.updated)} {workers[t.id] && <><span>·</span> Astra’s worker on {workers[t.id]} </>}<NumberHint index={i} />
                </span>
                <strong>{t.headline}</strong>
                <span className="fact">{t.title}</span>
              </button>
              {narrow && <div className="mobilePreview">{t === shown && read(t)}</div>}
            </div>
          ))}
          {!visible.length && (
            <div className="empty">
              {tab === 'Search'
                ? 'No matching tasks.'
                : tab === 'Inbox'
                  ? <Standing standing={standing} />
                  : 'Nothing here yet.'}
            </div>
          )}
        </div>
        <section id="preview" aria-label="Decision preview">
          {!narrow && shown && read(shown)}
        </section>
      </div>
      <div className="syncNote" role="status">
        {notice}
      </div>
    </Dialog>
  )
}

// Context and discussion

function Context({
  task,
  snap,
  savePrefs,
  discuss,
  onClose,
}: {
  task: Task
  snap: Snapshot
  savePrefs: SavePrefs
  discuss: () => void
  onClose: () => void
}) {
  const m = task.memory
  const s = snap.prefs.supervision
  const last = snap.history.find((h) => h.id === task.id)
  const prose = (
    [
      ['Initial context', m.original],
      ['Current goal', m.original === m.current ? '' : m.current],
      ['Agent report', m.progress],
      ['Suggested next step', task.action],
      ['Agent and model', [task.agent, task.model].filter(Boolean).join(' · ')],
      ['Working directory', task.cwd],
      ['Tradeoff', task.tradeoff],
    ] as const
  ).filter((x) => x[1])
  const lists = (
    [
      ['Waiting on you', task.pending.map((p) => p.text)],
      ['Decisions made', m.decisions],
      ['Constraints', m.constraints],
      ['Risks', m.risks],
    ] as const
  ).filter((x) => x[1].length)
  return (
    <Dialog title={task.title} onClose={onClose}>
      <div className="subnav">
        <span>{[task.repo, task.branch].filter(Boolean).join(' · ') || task.project}</span>
        <button className="link" onClick={discuss}>
          Discuss
        </button>
      </div>
      <div className="details">
        <p>{task.brief}</p>
        <T3Link task={task} />
        {snap.tasks
          .filter((t) => task.judgment?.related.includes(t.id))
          .map((t) => (
            <p key={t.id}>
              {t.title} · <T3Link task={t} />
            </p>
          ))}
        <Line
          title="Mode for this thread"
          note={modeNote(snap, modeOf(s, task)) + ' Changes save automatically.'}
        >
          <ModeSelect
            label="Mode for this thread"
            value={s.sessions[task.id]}
            from={fromProject(s, task.projectId)}
            onChange={(mode) =>
              savePrefs({ supervision: { ...s, sessions: withMode(s.sessions, task.id, mode) } })
            }
          />
        </Line>
        {last && (
          <section>
            <h3>Last supervisor decision</h3>
            <DecisionLine entry={last} />
          </section>
        )}
        {lists.map(([name, items]) => (
          <section key={name}>
            <h3>{name}</h3>
            <ul>
              {items.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          </section>
        ))}
        {prose.map(([name, text]) => (
          <section key={name}>
            <h3>{name}</h3>
            <p>{text}</p>
          </section>
        ))}
        <details className="lastReply">
          <summary>Evidence · {m.evidence.length}</summary>
          {m.evidence.map((e) => (
            <article key={e.id}>
              <strong>
                {e.role === 'user' ? 'You' : e.role === 'assistant' ? task.agent || 'Agent' : 'System'} ·{' '}
                {ago(e.at)}
              </strong>
              <p>{e.text}</p>
            </article>
          ))}
        </details>
      </div>
    </Dialog>
  )
}

const prompts = ['What are the risks?', 'What changed?']
function Discussion({ task, context, talk, onClose }: { task: Task; context: () => void; talk: () => void; onClose: () => void }) {
  const id = task.id
  const [entries, setEntries] = useState<Chat['entries']>()
  const [draft, setDraft] = useState('')
  const [asking, setAsking] = useState('')
  const [error, setError] = useState('')
  const unsaved = useRef<string>(undefined)
  const timer = useRef(0)
  const box = useRef<HTMLTextAreaElement>(null)
  const messages = useRef<HTMLDivElement>(null)
  const load = () => {
    setError('')
    chatApi(id).then(
      (c) => {
        setEntries(c.entries)
        setDraft(c.draft)
      },
      () => setError('Could not load this discussion.'),
    )
  }
  const flush = () => {
    clearTimeout(timer.current)
    const text = unsaved.current
    if (text === undefined) return
    unsaved.current = undefined
    chatApi(id, { draft: text }).then(
      () => setError(''),
      () => {
        unsaved.current ??= text
        setError('Draft not saved yet. Keep this open and try again.')
      },
    )
  }
  const edit = (text: string) => {
    setDraft(text)
    unsaved.current = text
    clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 400)
  }
  useEffect(() => {
    load()
    addEventListener('pagehide', flush)
    return () => {
      removeEventListener('pagehide', flush)
      flush()
    }
  }, [])
  useLayoutEffect(() => {
    const e = box.current!
    e.style.height = 'auto'
    e.style.height = Math.min(e.scrollHeight, 110) + 'px'
  }, [draft])
  useEffect(() => {
    messages.current!.scrollTop = messages.current!.scrollHeight
  }, [entries, asking])
  useEffect(() => {
    if (entries && !asking) box.current!.focus()
  }, [entries, asking])
  const ask = async (question: string, keep: string) => {
    if (!question.trim() || asking || !entries) return
    setAsking(question.trim())
    setError('')
    try {
      setEntries((await chatApi(id, { question: question.trim() })).entries)
      edit(keep)
      flush()
    } catch {
      setError('No answer came back. Your message is still here.')
    }
    setAsking('')
  }
  return (
    <Dialog title={task.title} className="chat" onClose={onClose}>
      <div className="subnav">
        <span>{task.project} · Private to t3nfold</span>
        <button className="link" onClick={talk}>
          Talk with Codex
        </button>
        <button className="link" onClick={context}>
          Task details
        </button>
      </div>
      <div className="messages" ref={messages} aria-live="polite">
        <article>
          <strong>t3nfold</strong>
          <p>{task.brief}</p>
        </article>
        {entries?.map((e, i) => (
          <div key={i}>
            <article>
              <strong>You</strong>
              <p>{e.question}</p>
            </article>
            <article>
              <strong>t3nfold</strong>
              <p>{e.answer}</p>
            </article>
          </div>
        ))}
        {asking && (
          <>
            <article>
              <strong>You</strong>
              <p>{asking}</p>
            </article>
            <article>
              <strong>t3nfold</strong>
              <p>Thinking…</p>
            </article>
          </>
        )}
      </div>
      <div className="writer">
        {error && (
          <p className="note" role="alert">
            {error}{' '}
            {!entries && (
              <button className="link" onClick={load}>
                Retry
              </button>
            )}
          </p>
        )}
        <div className="prompts">
          {prompts
            .filter((q) => !entries?.some((e) => e.question === q))
            .map((q) => (
              <button key={q} className="link" disabled={!entries || !!asking} onClick={() => ask(q, draft)}>
                {q}
              </button>
            ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            ask(draft, '')
          }}
        >
          <textarea
            ref={box}
            rows={1}
            aria-label="Ask t3nfold about this task"
            placeholder={entries ? 'Ask t3nfold about this task…' : 'Loading…'}
            value={draft}
            disabled={!entries}
            readOnly={!!asking}
            onChange={(e) => edit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                ask(draft, '')
              }
            }}
          />
          <button
            type="submit"
            className="icon"
            aria-label="Ask"
            disabled={!draft.trim() || !!asking || !entries}
          >
            <Icon name="send" />
          </button>
        </form>
      </div>
    </Dialog>
  )
}

// Astra, the supervisor. One conversation, which T3 keeps running after this page closes.

type Chief = Supervising & {
  messages: Entry[]
  error?: string
  projects?: string[]
  summary: string
  briefing?: ChiefBriefingView
  /** The earlier briefing this page asked for, if it can still be opened. */
  asked?: string
  opened?: ChiefBriefingView
  feedback?: string
  routine?: RoutineTurn[]
  /** By objective: the owner's latest message about it, and what its worker was then told. */
  directions?: Record<string, { at?: string; state: Sent; lost?: 'stopped' | 'closed' | 'replaced'; given?: { state: Sent; text: string } }>
  /** By objective: the thread of its present worker. */
  assigned?: Record<string, string>
  information?: ChiefAsk[]
  instructions?: { project: string; issue?: string; ref: string; text: string }[]
  decisions?: { id: number; at: string; issue?: string; text: string }[]
}
type Sent = 'sent' | 'waiting' | 'refused'
/** The objective that the composer's message is about. */
type About = { briefing: string; group: string; label: string; issue: string; thread?: string }
type Chosen = { project: string; issue: string; briefing: string; thread?: string }
const draftOf = (about?: About) => (about ? 'chief/about/' + about.group : 'chief')
const recheck = 'Your message means earlier passing checks on all open work need checking again.'
type ChiefPost = { text: string; command: string; ask?: string; approve?: boolean; about?: Chosen }
let earlier = '' // the briefing in the address, which can be older than the latest
const chiefApi = (body?: ChiefPost | { summary: string } | { feedback: string; command: string } |
  { briefing: string } | { reviewBriefing: string; sources: number[] }) =>
  serial('chief', () => api<Chief>('/api/chief' + (earlier ? '?briefing=' + encodeURIComponent(earlier) : ''), body))
const stamp = (iso: string) =>
  new Date(iso).toDateString() === new Date().toDateString()
    ? clock(iso)
    : new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

const saysNothing = (text: string) => text.trim() === routineLine
/** `prefix` tells a copy outside the conversation from the message itself. */
function ChiefEntry({ entry: { id, role, text, at, spoken, from, about, reports }, prefix = 'm-' }: { entry: Entry; prefix?: string }) {
  const long = role === 'system' && (text.length > 240 || text.split('\n').length > 4)
  return (
    <article className={'chief-' + role} id={prefix + id} aria-live={saysNothing(text) || (role === 'system' && !from && !reports) ? 'off' : undefined}>
      <strong>{role === 'user' ? (spoken ? 'You, spoken' : 'You') : role === 'assistant' ? 'Astra' : from === 'agent' ? 'Agent evidence, not from you' : 'Machine update'}</strong>{' '}
      <time dateTime={at}>{stamp(at)}</time>
      {about && <a className="subject" href={'#evidence/' + [about.briefing, about.group].map(encodeURIComponent).join('/')}>About {about.issue}</a>}
      {long ? (
        <details>
          <summary>{text.trim().split('\n')[0].slice(0, 140)}…</summary>
          <p>{text}</p>
        </details>
      ) : (
        <p>{role === 'assistant' ? <Rich text={text} /> : text}</p>
      )}
      {reports?.map((r) => (
        <div key={r.id} className="claim">
          <strong>Worker’s own claim{r.issue && ' · ' + r.issue}</strong>
          <p>{r.text}</p>
          {r.url && <a href={r.url} target="_blank" rel="noopener noreferrer" className="threadOpen">Open in T3</a>}
        </div>
      ))}
    </article>
  )
}

function ChiefSummary({ summary, put }: { summary: string; put: (c: Chief) => void }) {
  const key = 'chief/summary'
  const [text, setText] = useState(drafts.get(key)) // undefined unless you are editing
  const { busy, run, alert } = useRequest()
  const edit = (value: string) => {
    setText(value)
    drafts.set(key, value)
  }
  const stop = () => {
    setText(undefined)
    drafts.delete(key)
  }
  return (
    <section className="chiefSummary">
      {text === undefined ? (
          <>
            <p>{summary || 'Nothing here yet. Add anything Astra should keep in mind.'}</p>
            <button
              className="link"
              onClick={() => {
                drafts.set('chief/base', summary)
                edit(summary)
              }}
            >
              Edit summary
            </button>
          </>
        ) : (
          <form
            className="act"
            onSubmit={(e) => {
              e.preventDefault()
              run(async () => {
                put(await chiefApi({ summary: text }))
                stop()
              })
            }}
          >
            <textarea
              autoFocus
              rows={6}
              aria-label="Working summary"
              value={text}
              readOnly={busy}
              onChange={(e) => edit(e.target.value)}
            />
            {summary !== drafts.get('chief/base') && (
              <p className="note" role="status">
                The summary changed while you were editing. Saving replaces this version: “{summary}”
              </p>
            )}
            {alert}
            <div>
              <button className="primary" disabled={busy}>
                {busy ? 'Saving…' : 'Save summary'}
              </button>
              <button type="button" className="quiet" disabled={busy} onClick={stop}>
                Cancel
              </button>
            </div>
          </form>
        )}
    </section>
  )
}

// An unconfirmed message keeps its command, so sending it again cannot run it twice.
const kinds: Record<Work['kind'], [string, string, string]> = {
  assignment: ['assignment', 'assignments', 'Assignment'],
  'follow-up': ['follow-up', 'follow-ups', 'Follow-up to the worker'],
  report: ['worker claim', 'worker claims', 'Worker’s own claim'],
  check: ['check passed', 'checks passed', 'Independent check passed'],
  closure: ['closure', 'closures', 'Closure'],
}
/** Neighbouring routine turns as one line. Opening it shows every message as it was, and what was recorded. */
function RoutineGroup({ turns, messages }: { turns: RoutineTurn[]; messages: Entry[] }) {
  const records = turns.flatMap((t) => t.records)
  const counts = Object.entries(kinds).flatMap(([kind, [one, many]]) => {
    const n = records.filter((r) => r.kind === kind).length
    return n ? [`${n} ${n === 1 ? one : many}`] : []
  })
  return (
    <details className="routine" aria-live="off" id={'r-' + messages[0].id}>
      <summary>{plural(turns.length, 'routine update')}, {stamp(messages[0].at)} to {stamp(messages.at(-1)!.at)}: {counts.join(', ')}</summary>
      {turns.map((turn) => (
        <div key={turn.messages[0]}>
          {messages.filter((m) => turn.messages.includes(m.id)).map((m) => <ChiefEntry key={m.id} entry={m} />)}
          <ul>
            {turn.records.map((r) => (
              <li key={r.id}>
                <strong>{kinds[r.kind][2]}</strong>{r.issue && ' · ' + r.issue}{' '}
                {r.url && <a href={r.url} target="_blank" rel="noopener noreferrer" className="threadOpen">Open in T3</a>}
                <p>{r.text}</p>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </details>
  )
}

async function tellChief(text: string, answer: { ask?: string; approve?: boolean; about?: Chosen } = {}) {
  const key = 'chief/' + JSON.stringify([text, answer])
  const command = attempts.get(key) ?? crypto.randomUUID()
  attempts.set(key, command)
  try {
    const next = await chiefApi({ text, command, ...answer })
    attempts.delete(key)
    return next
  } catch (e) {
    if ((e as Error).cause === 409) attempts.delete(key)
    throw e
  }
}

function ChiefFeedback({ prompt, put }: { prompt: string; put: (c: Chief) => void }) {
  const key = 'chief/feedback'
  const [text, setText] = useState(drafts.get(key) ?? '')
  const { busy, run, alert } = useRequest()
  const send = (feedback: string) =>
    run(async () => {
      const command = attempts.get(key + feedback) ?? crypto.randomUUID()
      attempts.set(key + feedback, command)
      const next = await chiefApi({ feedback, command })
      drafts.delete(key)
      put(next)
    })
  return (
    <details>
      <summary>Optional feedback</summary>
      <form
        className="act"
        aria-label="Optional feedback"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) send(text)
        }}
      >
        <label htmlFor="chief-feedback">{prompt}</label>
        <textarea
          id="chief-feedback"
          rows={2}
          value={text}
          readOnly={busy}
          onChange={(e) => {
            setText(e.target.value)
            drafts.set(key, e.target.value)
          }}
        />
        <p>This changes no work. To give an instruction, message Astra.</p>
        {alert}
        <div>
          <button className="primary" disabled={busy || !text.trim()}>
            Save feedback
          </button>
          <button type="button" className="quiet" disabled={busy} onClick={() => send('')}>
            Dismiss
          </button>
        </div>
      </form>
    </details>
  )
}

function ChiefQuestion({ ask, put }: { ask: ChiefAsk; put: (c: Chief) => void }) {
  const key = 'chief/ask/' + ask.id
  const [text, setText] = useState(drafts.get(key) ?? '')
  const { busy, run, alert } = useRequest()
  const send = (answer: string, approve?: boolean) =>
    run(async () => {
      const next = await tellChief(answer, { ask: ask.id, ...(approve && { approve }) })
      drafts.delete(key)
      put(next)
    })
  return (
    <article className="chief-ask" id={'ask-' + ask.id}>
      <strong>{ask.urgent ? 'Needs your decision by ' + stamp(ask.by!) : ask.late ? 'Was needed by ' + stamp(ask.by!) + '. Still open.' : 'For your decision'}</strong>
      <p>{ask.text}</p>
      {ask.cost && <p>Cost of waiting: {ask.cost}</p>}
      <details>
        <summary>Why Astra is asking</summary>
        <p>{[ask.reason, ...ask.evidence].join('\n')}</p>
      </details>
      <form
        className="act"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) send(text)
        }}
      >
        <textarea
          rows={2}
          aria-label={'Answer: ' + ask.text}
          value={text}
          readOnly={busy}
          onChange={(e) => {
            setText(e.target.value)
            drafts.set(key, e.target.value)
          }}
        />
        {alert}
        <div>
          <button className="primary" disabled={busy || !text.trim()}>
            Send answer
          </button>
          {ask.rule && (
            <button
              type="button"
              className="outline"
              disabled={busy}
              title={`Lifts your rule “${ask.rule}” for ${ask.issue} only`}
              onClick={() => send(text.trim() || 'Approved.', true)}
            >
              Approve “{ask.rule}” for {ask.issue}
            </button>
          )}
        </div>
      </form>
    </article>
  )
}

function ChiefDecisions({ chief, put, shownAsk }: { chief: Chief; put: (c: Chief) => void; shownAsk?: string }) {
  const asks = (chief.asks ?? []).filter((a) => a.id !== shownAsk)
  const { information = [], instructions = [], decisions = [] } = chief
  return (
        <div className="chiefDecisions">
          {!asks.length && <p>{shownAsk ? 'No other questions are open.' : 'No questions are open.'}</p>}
          {asks.map((a) => (
            <ChiefQuestion key={a.id} ask={a} put={put} />
          ))}
          {!!information.length && <h3>Found outside the current work</h3>}
          {information.map((a) => (
            <article key={a.id}>
              <p>{a.text}</p>
              <p>{[a.reason, ...a.evidence].join('\n')}</p>
            </article>
          ))}
          {!!instructions.length && <h3>Your standing instructions</h3>}
          {instructions.map((x) => (
            <p key={x.ref + x.text + x.issue}>
              {x.issue ?? 'Whole project'}: “{x.text}”
            </p>
          ))}
          {!!decisions.length && (
            <details>
              <summary>Recent decisions</summary>
              {decisions.map((d) => (
                <article key={d.id}>
                  <strong>{d.issue ?? 'Project'}</strong> <time dateTime={d.at}>{stamp(d.at)}</time>
                  <p>{d.text}</p>
                </article>
              ))}
            </details>
          )}
        </div>
  )
}

function useChief(briefing = '') {
  const [chief, put] = useState<Chief>()
  const [error, setError] = useState('')
  const [silent, heard] = useSilence()
  useEffect(() => {
    let timer = 0,
      stopped = false
    const poll = async () => {
      try {
        put(await chiefApi())
        heard()
        setError('')
      } catch (e) {
        setError((e as Error).cause ? (e as Error).message : 't3nfold is not responding.')
      }
      if (!stopped) timer = window.setTimeout(poll, 2000)
    }
    earlier = briefing
    poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [briefing])
  return { chief, put, down: error || (silent ? 't3nfold is not responding.' : '') }
}

/** What waits for the owner, or why the page cannot say. */
function Standing({ standing: { heading, more, outages, notes }, children }: { standing: Attention; children?: ReactNode }) {
  return (
    <div className="standing">
      <strong role="status">{heading}.</strong>
      {children}
      {more > 0 && <p>{more} more after this.</p>}
      {[...outages, ...notes].map((line) => <p key={line}>{line}</p>)}
    </div>
  )
}

const heardStates = {
  sending: 'Sending', sent: 'Sent to Astra', echo: 'Ignored as an echo', failed: 'Not confirmed', unclear: 'Asked you to clarify', playback: 'Reading only',
}
/** Talks with Astra in the same conversation. It ends when anything covers its End button. */
function ChiefTalk({ covered }: { covered: boolean }) {
  const [state, setState] = useState<'off' | 'starting' | 'on'>('off')
  const [note, setNote] = useState('')
  const session = useRef<AbortController>(undefined)
  useEffect(() => () => session.current?.abort(), [])
  useEffect(() => {
    if (covered) session.current?.abort()
  }, [covered])
  const start = async () => {
    const mine = (session.current = new AbortController())
    setState('starting')
    setNote('Preparing local speech recognition…')
    let unsent = ''
    const why = await talkToAstra(mine.signal, (event) => {
      if ('listening' in event) {
        setState('on')
        setNote('Listening')
      } else if ('say' in event) setNote('Reading: ' + event.say.text)
      else if ('hush' in event) setNote('Listening')
      else if ('heard' in event) {
        const { state, text } = event.heard
        unsent = state === 'sending' ? text : ''
        setNote(`${heardStates[state]}: “${text}”`)
      }
    }).catch((e: Error) => (mine.signal.aborted ? 'Conversation ended. It continues here in text.' : 'Listening has stopped. ' + e.message))
    setState('off')
    setNote((why ?? '') + (unsent && ` “${unsent}” may not have reached Astra. It will not be sent again.`))
  }
  return (
    <section className="chiefTalk" aria-label="Talk with Astra">
      <button className="link" onClick={() => (state === 'off' ? void start() : session.current?.abort())}>
        <Icon name={state === 'off' ? 'mic' : 'stop'} size={16} /> {state === 'off' ? 'Talk' : 'End conversation'}
      </button>
      <span role="status">{note || 'Audio stays on this Mac. Your words go to Astra. Approvals need the screen.'}</span>
    </section>
  )
}

const panels = { status: 'Status', evidence: 'Evidence', objectives: 'Objectives', decisions: 'Decisions', summary: 'Summary' }
type Side = keyof typeof panels
const beside = matchMedia('(min-width: 900px)')
const place = 'chief/place' // the message at the top of the conversation, unless you left it at the end

/** The messages in order, with neighbouring routine turns together. A group never runs across `cut`. */
function conversation({ messages, routine = [] }: Chief, cut?: string) {
  const turns = new Map(routine.flatMap((turn) => turn.messages.map((id) => [id, turn])))
  const parts: (Entry | RoutineTurn[])[] = []
  for (const m of messages) {
    const turn = turns.get(m.id)
    const last = parts.at(-1)
    if (!turn) parts.push(m)
    else if (!Array.isArray(last) || (m.id === cut && !last.includes(turn))) parts.push([turn])
    else if (!last.includes(turn)) last.push(turn)
  }
  return parts
}

function ChiefPage({ chief, put, down, standing, request, covered, intent, handled, spot, look }: {
  chief?: Chief
  put: (c: Chief) => void
  down: string
  standing: Attention
  request: (task: Task) => ReactNode
  covered: boolean
  /** What brought you here: to answer the first question, to write, or to talk. */
  intent?: 'answer' | 'write' | 'talk'
  handled: () => void
  /** The evidence in the address. */
  spot?: Spot
  look: (spot?: Spot) => void
}) {
  const [about, setAbout] = useState<About | undefined>(() => JSON.parse(drafts.get('chief/about') ?? 'null') ?? undefined)
  const [text, setText] = useState(drafts.get(draftOf(about)) ?? '')
  const { busy, run, alert } = useRequest()
  const { busy: capturing, run: capture, alert: captureAlert } = useRequest()
  const [pin, setPin] = useState(() => lasting.get('pin') as Side | undefined)
  // A pinned view opens again only beside the conversation. A narrow page offers it instead.
  const [other, setOther] = useState(beside.matches && !spot ? pin : undefined)
  const side = spot ? 'evidence' : other
  const left = useRef(spot) // where you were in Evidence
  if (spot) left.current = spot
  const [away, setAway] = useState(false)
  const log = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const opener = useRef<HTMLElement>(null)
  const dismissed = useRef(false)
  const atEnd = useRef(true)
  const opened = useRef(false)
  const asks = chief?.pending ?? []
  const { first, items, beside: aside } = standing
  const mine = chief?.messages.findLast((m) => m.role === 'user')
  // What came while you were gone, up to the moment you returned.
  const [back, setBack] = useState(() => ({ seen: lasting.get('seen'), at: Date.now() }))
  const seenAt = chief?.messages.findIndex((m) => m.id === back.seen) ?? -1
  const later = seenAt < 0 ? [] : chief!.messages.slice(seenAt + 1).filter((m) => Date.parse(m.at) <= back.at)
  const cut = later[0]?.id
  const replies = later.filter((m) => m.role === 'assistant' && !saysNothing(m.text))
  const [met, setMet] = useState<string>() // the first new reply, once it was on screen
  const keep = (next?: Side) => {
    setPin(next)
    if (next) lasting.set('pin', next)
    else lasting.delete('pin')
  }
  const show = (next?: Side) => {
    const briefing = chief?.briefing?.id
    look(next !== 'evidence' ? undefined : spot ?? ((left.current?.briefing === briefing && left.current) || { briefing }))
    setOther(next === 'evidence' ? undefined : next)
    if (pin && next) keep(next)
  }
  const dismiss = () => {
    dismissed.current = true
    if (beside.matches) keep()
    show()
  }
  useLayoutEffect(() => {
    if (side || !dismissed.current) return
    dismissed.current = false
    opener.current?.focus({ preventScroll: true })
    if (document.activeElement !== opener.current) toggle.current?.focus()
  }, [side])
  useEffect(() => {
    if (!side || covered) return
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) dismiss()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [side, covered])
  const offset = (e: Element) => e.getBoundingClientRect().top - log.current!.getBoundingClientRect().top
  /** The message, or the closed group it is in. */
  const box = (id: string) => {
    const e = document.getElementById(id)
    return e?.closest<HTMLElement>('.routine') ?? e
  }
  /** Remembers the last message that was on screen, for your next return. */
  const see = () => {
    const l = log.current!
    const all = chief?.messages ?? []
    if (covered || document.hidden || !l.clientHeight || !all.length) return
    const above = (id: string) => { const e = box('m-' + id); return !!e && offset(e) < l.clientHeight }
    const was = all.findIndex((m) => m.id === lasting.get('seen'))
    const now = was < 0 || atEnd.current ? all.length - 1 : all.findLastIndex((m) => above(m.id))
    if (now > was) lasting.set('seen', all[now].id)
    if (replies[0] && above(replies[0].id) && offset(box('m-' + replies[0].id)!) >= -1) setMet(replies[0].id)
  }
  /** Puts the conversation back where it was after it appears, grows or changes size. */
  const settle = () => {
    const l = log.current!
    if (!l.clientHeight || !chief?.messages.length) return
    const end = () => { l.scrollTop = l.scrollHeight }
    const [id, past] = JSON.parse(drafts.get(place) ?? '[]') as [string?, number?]
    let at = id ? box(id) : null // it may have been grouped since you left
    if (!opened.current) {
      opened.current = true
      if (!at) {
        end()
        // Automated updates may have pushed your last exchange off the screen.
        const own = mine && document.getElementById('m-' + mine.id)
        if (own && offset(own) < 0) drafts.set(place, JSON.stringify([(at = own).id, 0]))
      }
      atEnd.current = !at
    }
    if (atEnd.current || !at) end()
    else l.scrollTop += offset(at) + (past ?? 0)
    setAway(l.scrollHeight - l.scrollTop - l.clientHeight >= 40)
    see()
  }
  const go = (to?: Entry) => {
    atEnd.current = !to
    if (to) drafts.set(place, JSON.stringify(['m-' + to.id, 0]))
    else drafts.delete(place)
    if (!log.current!.clientHeight) show() // the workspace has its place
    settle()
  }
  const latest = useRef({ settle, see, side })
  latest.current = { settle, see, side }
  useLayoutEffect(() => {
    if (!opened.current || atEnd.current) settle()
  }, [chief?.messages.length, chief?.messages.at(-1)?.text, asks.length, cut])
  useEffect(() => {
    const resize = new ResizeObserver(() => latest.current.settle())
    resize.observe(log.current!)
    const visible = () => {
      if (document.hidden) return
      setBack({ seen: lasting.get('seen'), at: Date.now() })
      latest.current.see()
    }
    document.addEventListener('visibilitychange', visible)
    return () => {
      resize.disconnect()
      document.removeEventListener('visibilitychange', visible)
    }
  }, [])
  useEffect(() => see(), [covered])
  useEffect(() => {
    if (!intent) return
    // A very short window has no room for the question above the conversation.
    if (intent === 'answer' && !document.querySelector<HTMLElement>('.waiting')?.offsetParent) show('status')
    const timer = setTimeout(() => {
      // Talk appears once a typed message has started the conversation.
      const field = intent === 'answer' ? document.querySelector<HTMLElement>('.astra :is(.waiting, .standing) .chief-ask textarea')
        : (intent === 'talk' && document.querySelector<HTMLElement>('.chiefTalk button')) || composer.current
      field?.scrollIntoView({ block: 'nearest' })
      field?.focus({ focusVisible: true } as FocusOptions) // shows where Voice led, also after a click
      handled()
    })
    return () => clearTimeout(timer)
  }, [intent])
  const working = !down && !asks.length && chief?.online && chief.status === 'running'
  /** Each objective has its own draft, so changing the subject leaves the others as they were. */
  const aim = (next?: About) => {
    if (next) drafts.set('chief/about', JSON.stringify(next))
    else drafts.delete('chief/about')
    setAbout(next)
    setText(drafts.get(draftOf(next)) ?? '')
    composer.current?.focus()
  }
  const send = () =>
    run(async () => {
      const [project] = about ? JSON.parse(about.group) : []
      const next = await tellChief(text, about && { about: { project, issue: about.issue, briefing: about.briefing, thread: about.thread } })
      go()
      if (!pin || !beside.matches) show()
      put(next)
      drafts.delete(draftOf(about))
      if (about) aim()
      else setText('')
    })
  const brief = () => {
    if (side !== 'objectives') show('evidence')
    void capture(async () => {
      const key = 'chief/briefing'
      const id = attempts.get(key) ?? crypto.randomUUID()
      attempts.set(key, id)
      try {
        const next = await chiefApi({ briefing: id })
        put(next)
        // It must not open again if you closed it meanwhile.
        if (latest.current.side === 'evidence') look({ briefing: next.briefing?.id })
      } catch (e) {
        if ((e as Error).cause === 409) attempts.delete(key)
        throw e
      }
      attempts.delete(key)
    })
  }
  const others = chief?.asks?.filter((a) => first?.kind !== 'ask' || a.id !== first.ask.id).length ?? 0
  const toDecide = [others && plural(others, 'question'), chief?.information?.length && chief.information.length + ' to read'].filter(Boolean).join(', ')
  const shown = !spot?.briefing || spot.briefing === chief?.briefing?.id ? chief?.briefing
    : spot.briefing === chief?.asked ? chief.opened : undefined
  const canBrief = !!(chief?.hasConversation || chief?.url)
  const fresh = (
    <>
      {captureAlert}
      {capturing ? <p role="status">Capturing a briefing…</p>
        : canBrief && <button className="link" onClick={brief}>Get a fresh briefing</button>}
    </>
  )
  const live = (briefing?: string) => (group: Group) =>
    <Live group={group} briefing={briefing!} chief={chief!} redirect={aim} sending={busy} />
  const item = (x: First) =>
    x.kind === 'ask' ? <ChiefQuestion key={x.ask.id} ask={x.ask} put={put} />
      : x.kind === 'astra' ? (
        <article key={x.text} className="chief-ask">
          <strong>Astra is waiting for you</strong>
          <p>{x.text}</p>
          {chief!.url && <a href={chief!.url} target="_blank" rel="noopener noreferrer" className="threadOpen">Answer in T3</a>}
        </article>
      ) : x.kind === 'unsent' ? <p key={x.text}>“{x.text}” will not be sent again.</p>
      : (
        <article key={x.task.id} className="standingTask">
          <small>{x.task.project} · {x.issue ? 'Astra’s worker on ' + x.issue : x.task.title}</small>
          <p><strong>{x.task.headline}</strong></p>
          <p>{x.task.brief}</p>
          {request(x.task)}
        </article>
      )
  return (
    <main className="astra chief" aria-label="Astra" data-side={side} data-state={standing.state}
      onClickCapture={(e) => { if (!side) opener.current = (e.target as Element).closest<HTMLElement>('button,a') }}>
      <div className="astraFrame">
        <div className="exception" role="status">
          {(chief || down) && (standing.state !== 'quiet' || aside.length > 0) && (
            <button aria-expanded={side === 'status'} onClick={() => (side === 'status' ? dismiss() : show('status'))}>
              <span><strong>{standing.heading}.</strong> {standing.more > 0 && standing.more + ' more. '}{aside.join(' ')}</span>
              <Icon name="right" size={16} />
            </button>
          )}
        </div>
        {/* Status holds the same controls, so they are in one place at a time. */}
        {first && side !== 'status' && <section className="waiting" aria-label="Waiting for you" tabIndex={0}>{item(first)}</section>}
        <div className="frameBar">
          {chief?.hasConversation && <ChiefTalk covered={covered} />}
          {chief && !side && <button ref={toggle} className="link" onClick={() => show(pin ?? 'status')}>{pin ? panels[pin] : 'Workspace'}</button>}
        </div>
      </div>
      {side && chief && (
        <section className="astraSide" aria-label={panels[side]}>
          <div className="sideHead">
            <div className="sideTabs">
              {(Object.keys(panels) as Side[]).map((name) => (
                <button key={name} className={'link' + (side === name ? ' current' : '')} aria-pressed={side === name} onClick={() => show(name)}>
                  {panels[name]}{name === 'decisions' && toDecide && ' · ' + toDecide}
                </button>
              ))}
            </div>
            <button className="pin" aria-pressed={!!pin} title="Keep this open when you send a message or reload" onClick={() => keep(pin ? undefined : side)}>
              {pin ? 'Pinned' : 'Pin'}
            </button>
            <button className="icon" aria-label={'Close ' + panels[side].toLowerCase()} onClick={dismiss}>
              <Icon name="close" />
            </button>
          </div>
          <div className="sideBody" tabIndex={0}>
            {side === 'status' && (
              <>
                <Standing standing={{ ...standing, more: 0 }}>{items.map(item)}</Standing>
                {chief.error && (
                  <details className="cause">
                    <summary>What the last check reported</summary>
                    <p>{chief.error}</p>
                  </details>
                )}
                {chief.check?.at && (
                  <p className="covers">
                    Checked {stamp(chief.check.at)}{chief.projects?.length ? ' · ' + chief.projects.join(', ') : ''}
                  </p>
                )}
              </>
            )}
            {side === 'evidence' && (
              <>
                {fresh}
                {!shown && spot?.briefing && !capturing && (
                  <p role="status">{spot.briefing === chief.asked ? incomplete : 'Opening the briefing…'}</p>
                )}
                {shown && shown.id !== chief.briefing?.id && <p>This is an earlier briefing. {
                  <button className="link" onClick={() => look({ briefing: chief.briefing?.id })}>Open the latest</button>}</p>}
                <ChiefBriefing
                  key={shown?.id}
                  feedback={chief.feedback}
                  briefing={shown}
                  newer={chief.check?.newer?.briefing === shown?.id ? chief.check?.newer : undefined}
                  spot={spot ?? {}}
                  look={look}
                  online={chief.online && !down}
                  put={put}
                  discuss={(id) => {
                    const prefix = `About briefing ${id}: `
                    const plain = drafts.get('chief') ?? ''
                    if (!plain.startsWith(prefix)) drafts.set('chief', prefix + plain)
                    aim()
                  }}
                  live={live(shown?.id)}
                />
              </>
            )}
            {side === 'objectives' && (
              <>
                {fresh}
                <ChiefObjectives briefing={chief.briefing} assigned={chief.assigned} look={look} live={live(chief.briefing?.id)} />
              </>
            )}
            {side === 'decisions' && <ChiefDecisions chief={chief} put={put} shownAsk={first?.kind === 'ask' ? first.ask.id : undefined} />}
            {side === 'summary' && <ChiefSummary summary={chief.summary} put={put} />}
          </div>
        </section>
      )}
      <div
        className="messages"
        ref={log}
        role="log"
        aria-label="Conversation with Astra"
        tabIndex={0}
        onScroll={(e) => {
          const l = e.currentTarget
          if (!l.clientHeight) return
          atEnd.current = l.scrollHeight - l.scrollTop - l.clientHeight < 40
          setAway(!atEnd.current)
          const top = [...l.children].find((c) => c.id && offset(c) + c.clientHeight > 1)
          if (atEnd.current || !top) drafts.delete(place)
          else drafts.set(place, JSON.stringify([top.id, -offset(top)]))
          see()
        }}
      >
        {chief && !chief.messages.length && !asks.length && (
          <div className="chiefEmpty">
            {chief.status === 'connecting' ? (
              <p>Your conversation appears here as soon as T3 lists it.</p>
            ) : (
              <>
                <h3>What should Astra take on?</h3>
                <p>Describe the outcome you want. Astra keeps working after you close this page.</p>
              </>
            )}
          </div>
        )}
        {chief && conversation(chief, cut).map((part) => {
          const ids = Array.isArray(part) ? part.flatMap((t) => t.messages) : [part.id]
          return (
            <Fragment key={ids[0]}>
              {cut && ids.includes(cut) && <p className="since">Since you left</p>}
              {Array.isArray(part) ? <RoutineGroup turns={part} messages={chief.messages.filter((m) => ids.includes(m.id))} /> : <ChiefEntry entry={part} />}
            </Fragment>
          )
        })}
        {asks.map((ask, i) => (
          <article key={i} className="chief-ask">
            <strong>Astra is waiting for you</strong>
            <p>{ask}</p>
            {chief!.url && (
              <a href={chief!.url} target="_blank" rel="noopener noreferrer" className="threadOpen">
                Answer in T3
              </a>
            )}
          </article>
        ))}
      </div>
      <div className="writer">
        {alert}
        <form
          className="reply"
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy && text.trim()) send()
          }}
        >
          {about && (
            <div className="about">
              <span title={about.label}>About {about.issue}<span className="aboutRest">{about.label}</span></span>
              <button type="button" className="icon" aria-label={'Stop writing about ' + about.issue} disabled={busy} onClick={() => aim()}>
                <Icon name="close" size={16} />
              </button>
            </div>
          )}
          <textarea
            ref={composer}
            rows={2}
            aria-label="Message to Astra"
            placeholder={about ? 'What should change?' : working ? 'Add to or change what Astra is doing' : 'Give Astra an objective or ask a question'}
            value={text}
            readOnly={busy}
            onChange={(e) => {
              setText(e.target.value)
              drafts.set(draftOf(about), e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                e.currentTarget.form!.requestSubmit()
              }
            }}
          />
          <div className="replyFoot">
            {canBrief && (
              <details
                className="menu"
                onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false }}
                onKeyDown={(e) => {
                  if (e.key !== 'Escape' || !e.currentTarget.open) return
                  e.preventDefault() // the workspace stays
                  e.currentTarget.open = false
                  e.currentTarget.querySelector('summary')!.focus()
                }}
              >
                <summary className="icon" aria-label="Conversation menu"><Icon name="more" /></summary>
                <div tabIndex={-1} onClick={(e) => { e.currentTarget.closest('details')!.open = false }}>
                  {mine && <button type="button" className="link" onClick={() => go(mine)}>Your last message, {stamp(mine.at)}</button>}
                  <button type="button" className="link" disabled={capturing} onClick={brief}>Get briefing</button>
                  {chief?.url && <a href={chief.url} target="_blank" rel="noopener noreferrer" className="threadOpen">Open in T3</a>}
                </div>
              </details>
            )}
            <small className={working && !busy ? 'chiefStatus working' : undefined}>
              {busy
                ? 'Sending…'
                : !chief
                  ? down ? '' : 'Connecting…'
                  : about
                    ? recheck
                    : working
                      ? 'Astra is working. Your message steers its current work.'
                      : <span className="hint">Enter to send, Shift+Enter for a new line</span>}
            </small>
            {replies.length > 0 && met !== replies[0].id && (
              <button type="button" className="link latest fresh" onClick={() => go(replies[0])}>{replies.length} new {replies.length === 1 ? 'reply' : 'replies'}</button>
            )}
            {away && <button type="button" className="link latest" onClick={() => go()}>Latest <span aria-hidden="true">↓</span></button>}
            <button className="primary" aria-label="Send" disabled={busy || !text.trim()}>
              <Icon name="send" />
            </button>
          </div>
        </form>
      </div>
    </main>
  )
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : one + 's'}`

/** One captured record, in full. A long one opens on request, unless its limits matter. */
function EvidenceRecord({ record: r, current }: { record: BriefingEvidence; current: boolean }) {
  const long = r.text.length > 600 && !isSetup(r)
  const text = <p className="sourceText">{r.text}</p>
  return (
    <article className={'record' + (current ? ' current' : '')} id={'record-' + r.id} tabIndex={-1}>
      <strong>{r.label}</strong> <time dateTime={r.at}>{stamp(r.at)}</time>
      <small>
        Source {r.id} · {isNew(r) ? 'New' : 'Reviewed before'}
        {r.openDecision === 'ask' && ' · Awaiting your answer at capture'}
        {r.ref && ' · Reference ' + r.ref}
      </small>
      {r.explanation && <p className="sourceText"><strong>Closure explanation</strong><br />{r.explanation}</p>}
      {long ? <details open={current || undefined}><summary>{r.text.trim().split('\n')[0].slice(0, 140)}…</summary>{text}</details> : text}
      {r.url && <a className="threadOpen" href={r.url} target="_blank" rel="noopener noreferrer">Open original in T3</a>}
    </article>
  )
}

/** What came of the owner's message. It never says the worker was redirected before a direction is recorded and sent. */
function Direction({ told }: { told?: NonNullable<Chief['directions']>[string] }) {
  if (!told) return null
  const { state, given, lost } = told
  const when = told.at ? ' at ' + stamp(told.at) : ''
  return (
    <div className="direction" role="status">
      <p>{state === 'refused' ? 'Your message' + when + ' did not reach Astra.'
        : state === 'waiting' ? 'Your message' + when + ' is waiting for T3 to confirm it.'
        : 'Sent to Astra' + when + '.' + (given ? '' : ' No new direction to the worker is recorded yet.')}</p>
      {lost && <p><strong>
        {lost === 'closed' ? 'The objective was closed' : 'The worker was ' + lost}
        {given?.state === 'waiting' ? '. T3 has not confirmed whether your message reached the worker first.' : ` before your message reached ${lost === 'closed' ? 'its worker' : 'it'}.`}
      </strong>{lost !== 'closed' && ' Choose Redirect again if it still applies.'}</p>}
      {given && <p><strong>{{ sent: 'Astra’s direction was sent to the worker:', waiting: 'Astra’s direction is waiting for T3 to confirm it:', refused: 'Astra’s direction was refused and did not reach the worker:' }[given.state]}</strong> <span>{given.text}</span></p>}
      {state !== 'refused' && <small>{recheck}</small>}
    </div>
  )
}

type Group = ChiefBriefingView['groups'][number]

/** Each cell links to its record. */
function Comparison({ records, go }: { records: BriefingEvidence[]; go: (r: BriefingEvidence) => void }) {
  const cell = (found: ReturnType<typeof compare>[number]['now'], none: string) => found ? (
    <>
      <button className="link" onClick={() => go(found.latest)}><span>{inBrief(found.latest)}</span> · {found.latest.id}</button>
      {found.more > 0 && <small> +{found.more}</small>}
    </>
  ) : none
  return (
    <>
      <table>
        <thead><tr><td /><th scope="col">Reviewed before</th><th scope="col">New</th></tr></thead>
        <tbody>
          {compare(records).map(({ label, before, now }) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td data-column="Reviewed before">{cell(before, '–')}</td>
              <td data-column="New">{cell(now, label === 'Closure' && !before ? 'No closure receipt in this briefing' : '–')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <small>A dash means none in this briefing.</small>
    </>
  )
}

/** What is true of an objective now, beside what a briefing captured: your last direction, its worker and the messages about it. */
function Live({ group, briefing, chief, redirect, sending }: {
  group: Group
  briefing: string
  chief: Chief
  redirect: (about: About) => void
  sending: boolean
}) {
  const [open, setOpen] = useState(false)
  const thread = group.isObjective && group.verification.state !== 'closed' ? chief.assigned?.[group.id] : undefined
  const mine = chief.messages.filter((m) => m.role === 'user' && m.about?.group === group.id)
  const runs = mine.map((m) => m.run)
  return (
    <>
      <Direction told={chief.directions?.[group.id]} />
      <div className="rowLinks">
        {thread && (
          <button className="link" disabled={sending} aria-label={'Redirect ' + group.objective} onClick={() => redirect({
            briefing, group: group.id, issue: group.objective, thread, label: [group.title, group.project].filter(Boolean).join(' · '),
          })}>Redirect</button>
        )}
        {mine.length > 0 && (
          <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'} related messages</button>
        )}
      </div>
      {open && (
        <div className="related">
          <p>Your messages about {group.objective} and Astra’s replies in the same turns. This is not a complete history.</p>
          {chief.messages.filter((m) => mine.includes(m) || (m.role === 'assistant' && m.run && runs.includes(m.run)))
            .map((m) => <ChiefEntry key={m.id} entry={m} prefix="related-" />)}
        </div>
      )}
    </>
  )
}

/** The work under way. Assignments and directions are current. Everything else is as captured. */
function ChiefObjectives({ briefing, assigned = {}, look, live }: {
  briefing?: ChiefBriefingView
  assigned?: Chief['assigned']
  look: (spot: Spot) => void
  live: (group: Group) => ReactNode
}) {
  const groups = arrange(briefing?.groups.filter((g) => g.isObjective) ?? [])
    .toSorted((a, b) => Number(!!assigned[b.id]) - Number(!!assigned[a.id]))
  const sources = new Map(briefing?.evidence.map((r) => [r.id, r]))
  const newer = Object.keys(assigned).filter((id) => !groups.some((g) => g.id === id))
  return (
    <div className="briefingSources">
      <p>{briefing ? `Assignments are current. Checks and evidence are as captured ${stamp(briefing.at)}.` : 'No briefing yet.'}</p>
      {briefing?.scopeChanged && <p>This briefing is out of date. Get a fresh briefing.</p>}
      {briefing && !groups.length && <p>No objectives in this briefing.</p>}
      {newer.map((id) => <p key={id}><strong>{JSON.parse(id)[1][1]}</strong> has a worker now. It is not in this briefing.</p>)}
      {groups.map((group) => {
        const records = group.sources.map((id) => sources.get(id)!)
        const url = records.find((r) => r.thread && r.thread === assigned[group.id])?.url
        return (
          <section className="objective" key={group.id} aria-label={group.objective}>
            <h3>{group.title ? `${group.title} (${group.objective})` : group.objective} · {group.project}</h3>
            {group.verification.state !== 'closed' && (
              <p>{assigned[group.id] ? 'A worker is assigned now.' : 'No worker is assigned now.'}{' '}
                {url && <a className="threadOpen" href={url} target="_blank" rel="noopener noreferrer">Its thread in T3</a>}</p>
            )}
            {live(group)}
            <p>At capture, {stamp(briefing!.at)}: <strong>{verificationLabel(group.verification)}</strong></p>
            <details>
              <summary>Compare captured evidence</summary>
              <div className="objectiveBody"><Comparison records={records} go={(r) => look({ briefing: briefing!.id, group: group.id, record: r.id })} /></div>
            </details>
          </section>
        )
      })}
    </div>
  )
}

function ChiefBriefing({ briefing, newer, feedback, online, put, discuss, spot, look, live }: {
  feedback?: string
  briefing?: ChiefBriefingView
  online: boolean
  put: (chief: Chief) => void
  discuss: (id: string) => void
  newer?: NonNullable<Supervising['check']>['newer']
  live: (group: Group) => ReactNode
  spot: Spot
  look: (spot: Spot) => void
}) {
  const { busy, run, alert } = useRequest()
  // Open rows and shown notes last as long as the tab, like the place you scrolled to.
  const key = 'evidence/open/' + briefing?.id
  const [open, setOpen] = useState<string[]>(() => JSON.parse(drafts.get(key) ?? '[]'))
  const box = useRef<HTMLDivElement>(null)
  const setRows = (next: string[]) => {
    setOpen(next)
    drafts.set(key, JSON.stringify(next))
  }
  const sources = new Map(briefing?.evidence.map((source) => [source.id, source]))
  const here = JSON.stringify([briefing?.id, spot.group, spot.record])
  const isOpen = (id: string) => open.includes(id) || (spot.record !== undefined && spot.group === id)
  useLayoutEffect(() => {
    const scroller = box.current?.closest('.sideBody')
    if (!scroller || !briefing) return
    if (spot.group && !open.includes(spot.group) && spot.record !== undefined) setRows([...open, spot.group])
    const saved = JSON.parse(drafts.get('evidence/place') ?? '[]') as [string?, number?]
    const target = document.getElementById(spot.record !== undefined ? 'record-' + spot.record : 'group-' + spot.group)
    if (saved[0] === here) scroller.scrollTop = saved[1]!
    else if (target) {
      scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top
      target.focus({ preventScroll: true })
    }
    const keep = () => { if (scroller.clientHeight) drafts.set('evidence/place', JSON.stringify([here, scroller.scrollTop])) }
    scroller.addEventListener('scroll', keep)
    return () => scroller.removeEventListener('scroll', keep)
  }, [here])
  if (!briefing) return spot.briefing ? null : <p>No briefing yet.</p>
  const fresh = briefing.evidence.filter(isNew)
  const missing = (spot.group && !briefing.groups.some((g) => g.id === spot.group)) ||
    (spot.record !== undefined && !sources.has(spot.record))
  const visible = new Set(briefing.groups.filter((g) => isOpen(g.id)).flatMap((g) =>
    g.sources.filter((id) => open.includes('notes ' + g.id) || id === spot.record || !isRoutine(sources.get(id)!))))
  const hidden = fresh.filter((r) => !visible.has(r.id)).length
  const reviewed = briefing.evidence.length - fresh.length
  const toggle = (id: string) => setRows(open.includes(id) ? open.filter((x) => x !== id) : [...open, id])
  const review = (records: BriefingEvidence[]) => run(async () => {
    put(await chiefApi({ reviewBriefing: briefing.id, sources: records.map((r) => r.id) }))
  })
  return (
    <section className="chiefBriefing" aria-label="Since-last-review briefing" ref={box}>
      <div className="briefingSources">
        <p>Captured {stamp(briefing.at)} · {briefing.projects.join(', ') || 'No visible projects'} · {plural(fresh.length, 'new record')}
          {reviewed > 0 && `, ${reviewed} reviewed before`}</p>
        {briefing.indexed !== undefined && <p>Index sent to Astra for {briefing.indexed} of {briefing.groups.length} groups. Open a group below to check its sources.</p>}
        {newer && <p><strong>Newer activity:</strong> {plural(newer.count, 'record')} since this capture, the last {stamp(newer.at)}. Not included below.</p>}
        {missing && <p role="status">{incomplete}</p>}
        {briefing.scopeChanged && <p>This briefing is out of date. Get a fresh briefing.</p>}
        {briefing.offline ? <p>T3 was offline at capture. Only eligible local evidence is shown.</p>
          : briefing.partial && !missing && <p>{incomplete}</p>}
        {!briefing.groups.length && <p>No new evidence in visible work.</p>}
        {arrange(briefing.groups).map((group) => {
          const records = group.sources.map((id) => sources.get(id)!)
          const now = records.filter(isNew)
          const shown = isOpen(group.id)
          const notes = open.includes('notes ' + group.id)
          const routine = records.filter((r) => isRoutine(r) && r.id !== spot.record)
          const threads = [...new Map(records.flatMap((r) => (r.url && r.thread ? [[r.thread, r.url]] : [])))]
          const setups = records.filter(isSetup)
          const go = (r: BriefingEvidence) => look({ briefing: briefing.id, group: group.id, record: r.id })
          return (
            <section className="objective" key={group.id} id={'group-' + group.id} tabIndex={-1} aria-label={group.objective}>
              <button className="objectiveHead" aria-expanded={shown} onClick={() => {
                if (shown && spot.group === group.id) look({ briefing: briefing.id })
                toggle(group.id)
              }}>
                <Icon name="right" size={14} />
                <span>{group.title ? `${group.title} (${group.objective})` : group.objective} · {group.project}</span>
              </button>
              {group.asks.length > 0 && <p><strong>{group.asks.length} awaiting input at capture</strong></p>}
              {group.isObjective && <p>At capture, {stamp(briefing.at)}: <strong>{verificationLabel(group.verification)}</strong></p>}
              <p>Checks: {checks(records)}</p>
              <p>Records: {now.length} new{records.length > now.length && `, ${records.length - now.length} reviewed before`}.</p>
              <div className="rowLinks">
                {threads.map(([id, url], i) => (
                  <a key={id} className="threadOpen" href={url} target="_blank" rel="noopener noreferrer">
                    {threads.length > 1 ? 'Thread ' + (i + 1) : 'Thread'} in T3
                  </a>
                ))}
                {setups.map((r) => <button key={r.id} className="link" onClick={() => go(r)}>Test setup{setups.length > 1 && ' ' + r.id}</button>)}
              </div>
              {live(group)}
              {shown && (
                <div className="objectiveBody">
                  {group.asks.map((ask) => <p key={ask.thread + '/' + ask.id}>
                    {ask.text} <a className="threadOpen" href={ask.url} target="_blank" rel="noopener noreferrer">Open request in T3</a>
                  </p>)}
                  <Comparison records={records} go={go} />
                  {records.filter((r) => notes || !routine.includes(r)).map((r) => <EvidenceRecord key={r.id} record={r} current={r.id === spot.record} />)}
                  {routine.length > 0 && (
                    <button className="link" aria-expanded={notes} onClick={() => toggle('notes ' + group.id)}>
                      {notes ? 'Hide' : 'Show'} {plural(routine.length, 'note')}
                    </button>
                  )}
                  {now.length > 0 && (
                    <button className="link" disabled={busy || !online} onClick={() => review(now)}>
                      Mark {plural(now.length, 'new record')} of {group.objective} reviewed
                    </button>
                  )}
                </div>
              )}
            </section>
          )
        })}
      </div>
      {alert}
      {briefing.groups.length > 0 && <div className="briefingActions">
        <button className="link" onClick={() => discuss(briefing.id)}>Discuss this briefing</button>
        {fresh.length > 0 && <button className="link" disabled={busy || !online} onClick={() => review(fresh)}>
          Mark {plural(fresh.length, 'new record')} reviewed
        </button>}
        {fresh.length > 0 && <small>
          {hidden > 0 && `Includes ${hidden} not shown in closed rows and notes. `}
          {reviewed > 0 && `Leaves ${reviewed} reviewed earlier. `}Later records are not included.
        </small>}
      </div>}
      {feedback && <ChiefFeedback prompt={feedback} put={put} />}
    </section>
  )
}

// Acting in T3 yourself. Every action here starts from a button press and names one thread.

/** The request on screen: approvals first, matching the headline. */
const asked = (t: Task) => t.pending.find((p) => p.kind === 'approval') ?? t.pending[0]
const inT3 = (t: Task, canAct?: boolean) => !canAct || (asked(t) ? !asked(t).request : !!t.planReady)

const Exact = ({ pending }: { pending?: Pending }) =>
  pending?.detail ? (
    <>
      <pre className="exact" tabIndex={0} aria-label="Exactly what will be allowed">
        {pending.detail}
      </pre>
      {pending.warning && <p className="note">{pending.warning}</p>}
    </>
  ) : null

function useRequest(onDone?: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (request: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await request()
      onDone?.()
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }
  const alert = error && (
    <p className="note failed" role="alert">
      {error}
    </p>
  )
  return { busy, run, alert }
}
function useSend(act: Act, onDone?: () => void) {
  const { busy, run, alert } = useRequest(onDone)
  const send = (task: Task, action: Action, done: string) => run(() => act(task, action, done))
  return { busy, send, alert }
}

function SettleChat({ task, act, onDone }: { task: Task; act: Act; onDone?: () => void }) {
  const { busy, send, alert } = useSend(act, onDone)
  if (task.settled) return null
  const blocked = task.pending.length ? 'Respond to the pending request before settling.'
    : task.status === 'running' ? 'Stop the agent or wait for it to finish before settling.' : ''
  return (
    <>
      {alert}
      <button className="link" disabled={busy || !!blocked} title={blocked || 'Mark this chat settled in T3'}
        onClick={() => send(task, { type: 'settle' }, 'Chat settled in T3.')}>
        {busy ? 'Settling…' : 'Settle chat'}
      </button>
    </>
  )
}

// Says "already agreed" so that it cannot pass for permission the agent asked for in its last message.
const COOK = 'Continue the work already agreed in this chat. Stay within its current scope and ask before anything beyond it.'

/** The agent's last message asks you something in plain text, with no structured request in T3. */
const asksInText = (t: Task) => {
  const last = t.memory.evidence.at(-1)
  return !t.pending.length && last?.role === 'assistant' &&
    (['decision', 'approval'].includes(t.state) || /\?[\s*_`"'”’)\]]*$/.test(last.text))
}

function Primary({
  task,
  canAct,
  act,
  open,
  replying,
  reply,
}: {
  task: Task
  canAct: boolean
  act: Act
  open: (kind: 'answer' | 'proposal') => void
  replying: boolean
  reply: SetReply
}) {
  const { busy, send, alert } = useSend(act)
  const ask = asked(task)
  if (inT3(task, canAct)) return <T3Link task={task} className="primary" />
  if (task.suggestion)
    return <button className="primary" onClick={() => open('proposal')}>Review suggested chat</button>
  if (ask?.kind === 'approval') {
    const decide = (approve: boolean) => (event: React.MouseEvent) => {
      if (event.detail <= 1)
        send(
          task,
          { type: 'decide', request: ask.request!, approve },
          approve ? 'Approved. The agent can continue.' : 'Rejected. The agent has been told.',
        )
    }
    return (
      <>
        {alert}
        <button className="primary" disabled={busy} onClick={decide(true)}>
          Approve once
        </button>
        <button className="outline" disabled={busy} onClick={decide(false)}>
          Reject
        </button>
      </>
    )
  }
  const idle = !ask && !['running', 'unknown'].includes(task.status)
  const question = idle && asksInText(task)
  const cook = idle && !question
  return (
    <>
      {alert}
      {cook && (
        <button
          className="primary"
          disabled={busy}
          title={`Sends: “${COOK}”`}
          onClick={(event) =>
            event.detail <= 1 && send(task, { type: 'reply', text: COOK, when: 'now' }, 'Sent to the agent.')
          }
        >
          Let agent cook
        </button>
      )}
      <button
        className={cook ? 'outline' : 'primary'}
        aria-expanded={ask ? undefined : replying}
        onClick={() => (ask ? open('answer') : reply(!replying))}
      >
        {ask || question ? 'Answer' : task.status === 'running' ? 'Redirect' : 'Reply'}
      </button>
      {task.status === 'running' && (
        <button
          className="outline"
          disabled={busy}
          onClick={(event) =>
            event.detail <= 1 && send(task, { type: 'stop' }, 'Stopped. Reply to start it again.')
          }
        >
          Stop
        </button>
      )}
    </>
  )
}

/** Everything you can do about a task, shared by Focus and the Inbox. */
function TaskControls({
  task,
  canAct,
  act,
  isOpen,
  isLater,
  open,
  replying,
  reply,
  review,
  setLater,
  bringBack,
  onSettled,
  children,
}: {
  task: Task
  canAct: boolean
  act: Act
  isOpen: boolean
  isLater: boolean
  open: (kind: TaskPanel) => void
  replying: boolean
  reply: SetReply
  review: () => void
  setLater: () => void
  bringBack: () => void
  onSettled?: () => void
  children?: ReactNode
}) {
  return (
    <>
      <Exact pending={asked(task)} />
      <div className="actions">
        <Primary key={asked(task)?.id ?? task.state} task={task} canAct={canAct} act={act} open={open}
          replying={replying} reply={reply} />
        {isOpen ? (
          <>
            {task.judgment && !task.pending.length && (
              <button className="quiet" onClick={review}>
                Reviewed
              </button>
            )}
            <button className="quiet" onClick={setLater}>
              Later ({laterHours}h)
            </button>
          </>
        ) : (
          isLater && (
            <button className="quiet" onClick={bringBack}>
              Bring back
            </button>
          )
        )}
        {children}
      </div>
      <div className="also">
        {canAct && (
          <>
            <SettleChat task={task} act={act} onDone={onSettled} />
            {(asked(task) || task.planReady) && (
              <button className="link" aria-expanded={replying} onClick={() => reply(!replying)}>
                Reply
              </button>
            )}
            <button className="link" onClick={() => open('delegate')}>
              Delegate
            </button>
          </>
        )}
        <button className="link" onClick={() => open('chat')}>
          Discuss privately
        </button>
        {!inT3(task, canAct) && <T3Link task={task} className="link" />}
      </div>
      {canAct && replying && <Reply task={task} act={act} onClose={() => reply(false)} />}
    </>
  )
}

type SetReply = (open: boolean) => void
function Reply({ task, act, onClose }: { task: Task; act: Act; onClose: () => void }) {
  const key = 'reply/' + task.id
  const [text, setText] = useState(drafts.get(key) ?? '')
  const [when, setWhen] = useState<'now' | 'next'>('now')
  const opener = useRef(document.activeElement)
  const box = useRef<HTMLTextAreaElement>(null)
  const { busy, send, alert } = useSend(act, () => {
    drafts.delete(key)
    close()
  })
  const close = () => {
    // Focus stays put if you have already moved on to something else.
    // Disabling Send while it is busy drops focus to the page itself.
    const at = document.activeElement
    if (at === document.body || box.current?.form?.contains(at)) (opener.current as HTMLElement | null)?.focus()
    onClose()
  }
  useLayoutEffect(() => {
    const e = box.current!
    e.focus()
    e.setSelectionRange(e.value.length, e.value.length)
    e.form!.scrollIntoView({ block: 'nearest' })
  }, [])
  return (
    <form
      className="reply"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && text.trim()) send(task, { type: 'reply', text, when }, 'Sent to the agent.')
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
        e.preventDefault() // closes the reply, not the Inbox around it
        close()
      }}
    >
      <textarea
        ref={box}
        rows={2}
        aria-label="Message to the agent"
        placeholder="Your reply or instruction"
        value={text}
        readOnly={busy}
        onChange={(e) => {
          setText(e.target.value)
          drafts.set(key, e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            e.currentTarget.form!.requestSubmit()
          }
        }}
      />
      {(task.status === 'running' || task.pending.length > 0) && (
        <fieldset>
          <legend>The agent is working. Deliver this:</legend>
          {(
            [
              ['now', 'Now, redirecting its current work'],
              ['next', 'After it finishes its current turn'],
            ] as const
          ).map(([value, label], i) => (
            <label key={value} className="choice">
              <input data-numbered type="radio" name="when" checked={when === value} onChange={() => setWhen(value)} />
              <span>{label} <NumberHint index={i} /></span>
            </label>
          ))}
        </fieldset>
      )}
      {alert}
      <div className="replyFoot">
        <small>{busy ? 'Sending…' : 'Enter to send, Shift+Enter for a new line'}</small>
        <button className="primary" aria-label="Send" disabled={busy || !text.trim()}>
          <Icon name="send" />
        </button>
      </div>
    </form>
  )
}

function Answer({ task, act, onClose }: { task: Task; act: Act; onClose: () => void }) {
  const { busy, send, alert } = useSend(act, onClose)
  const request = asked(task)?.request
  const items = task.pending.filter((p) => p.request === request && p.question)
  const choices = items.flatMap((p) => p.question!.options)
  return (
    <Dialog title={items.length > 1 ? 'Answer the questions' : 'Answer the question'} onClose={onClose}>
      <form
        className="act"
        onSubmit={(e) => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          const answers = Object.fromEntries(
            items.map(({ question: q }) => {
              const typed = String(data.get('text/' + q!.id) ?? '').trim()
              const picked = data.getAll('pick/' + q!.id).map(String)
              return [
                q!.id,
                q!.multiSelect ? [...picked, ...(typed ? [typed] : [])] : typed || (picked[0] ?? ''),
              ]
            }),
          )
          send(task, { type: 'answer', request: request!, answers }, 'Answer sent.')
        }}
      >
        {items.map(({ id, text, question: q }) => (
          <fieldset key={id}>
            <legend>{text}</legend>
            {q!.options.map((o) => (
              <label key={o.label} className="choice">
                <input
                  data-numbered
                  type={q!.multiSelect ? 'checkbox' : 'radio'}
                  name={'pick/' + q!.id}
                  value={o.value ?? o.label}
                />
                <span>
                  {o.label} <NumberHint index={choices.indexOf(o)} />
                  {o.description && <small>{o.description}</small>}
                </span>
              </label>
            ))}
            {q!.allowCustomAnswer !== false && (
              <textarea
                name={'text/' + q!.id}
                rows={2}
                aria-label={'Your own answer: ' + text}
                placeholder={q!.options.length ? 'Or write your own answer' : 'Your answer'}
              />
            )}
          </fieldset>
        ))}
        {alert}
        <button className="primary" disabled={busy}>
          {busy ? 'Sending…' : 'Send answer'}
        </button>
      </form>
    </Dialog>
  )
}

function Compose({
  task,
  proposal,
  act,
  onClose,
}: {
  task: Task
  proposal: boolean
  act: Act
  onClose: () => void
}) {
  const key = (proposal ? 'proposal/' + task.revision + '/' : 'delegate/') + task.id
  const [text, setText] = useState(drafts.get(key) ?? (proposal ? task.suggestion ?? '' : ''))
  const { busy, send, alert } = useSend(act, () => {
    drafts.delete(key)
    onClose()
  })
  return (
    <Dialog title="Delegate to a new agent" onClose={onClose}>
      <form
        className="act"
        onSubmit={(e) => {
          e.preventDefault()
          send(task, { type: 'delegate', text, proposal: proposal ? task.revision : undefined }, 'A new agent has started.')
        }}
      >
        <p className="muted">
          Starts a new T3 thread in {task.project}, with the same model, permissions and folder as “{task.title}”. The
          original thread stays unchanged. Include any context the new agent needs. Its replies appear in the new thread.
        </p>
        <textarea
          data-autofocus
          rows={4}
          aria-label="Task for the new agent"
          placeholder="Describe the task and what “done” means"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            drafts.set(key, e.target.value)
          }}
        />
        {alert}
        <button className="primary" disabled={busy || !text.trim()}>
          {busy ? 'Sending…' : 'Start new agent'}
        </button>
      </form>
    </Dialog>
  )
}

const permissions: Record<string, string> = {
  'approval-required': 'asks before it acts',
  'auto-accept-edits': 'edits files without asking',
  auto: 'decides which actions need your approval',
  'full-access': 'has full access and does not ask',
}
function ProjectPicker({ projects, project, choose }: {
  projects: Project[]
  project: Project
  choose: (id: string) => void
}) {
  const [query, setQuery] = useState<string>()
  const [index, setIndex] = useState(0)
  const open = query !== undefined
  const matches = projects.filter((p) => p.name.toLowerCase().includes(query?.trim().toLowerCase() ?? ''))
  const active = matches[index]
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (open && active) document.getElementById('project-' + active.id)?.scrollIntoView({ block: 'nearest' })
  }, [open, active?.id])
  const pick = (p: Project) => {
    choose(p.id)
    input.current?.form?.querySelector('textarea')?.focus()
  }
  return (
    <div className="field projectPicker">
      <label htmlFor="project-query">Project</label>
      <input id="project-query" ref={input} role="combobox" autoComplete="off"
        aria-expanded={open} aria-controls="project-options" aria-autocomplete="list"
        aria-activedescendant={open && active ? 'project-' + active.id : undefined}
        value={query ?? project.name} placeholder="Search projects…"
        onFocus={() => { setQuery(''); setIndex(projects.indexOf(project)) }}
        onBlur={() => setQuery(undefined)}
        onChange={(e) => { setQuery(e.target.value); setIndex(0) }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape' || e.key === 'Enter') {
            e.preventDefault()
            if (e.key === 'Escape') e.currentTarget.blur()
            else if (active) pick(active)
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (matches.length) setIndex((index + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
          }
        }}
      />
      <div id="project-options" role="listbox" aria-label="Projects" hidden={!open}>
        {matches.map((p, i) => (
          <div data-numbered={open ? true : undefined} role="option" key={p.id} id={'project-' + p.id} aria-selected={project.id === p.id}
            className={p === active ? 'highlight' : ''}
            onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}>
            <NumberHint index={i} /> {p.name}
          </div>
        ))}
        {!matches.length && <div role="status">No matching projects</div>}
      </div>
    </div>
  )
}

function NewChat({
  projects: available,
  first,
  start,
  onClose,
}: {
  projects: Project[]
  first?: string
  start: (project: Project, text: string, model?: ModelSelection) => Promise<void>
  onClose: () => void
}) {
  const [id, setId] = useState(first)
  const [text, setText] = useState(drafts.get('new') ?? '')
  const { busy, run, alert } = useRequest()
  // Hold the order while this is open, so a poll cannot move the highlighted project.
  const [order] = useState(() => new Map(available.map((p, i) => [p.id, i])))
  const rank = (p: Project) => order.get(p.id) ?? order.size
  const projects = available.toSorted((a, b) => rank(a) - rank(b))
  const project = projects.find((p) => p.id === id) ?? projects[0]
  const launch = project?.start?.launch
  const [groups, setGroups] = useState<ModelGroup[]>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    api<ModelGroup[]>('/api/models').then(setGroups, () => setFailed(true))
  }, [])
  // Empty keeps the project's own model, with its settings such as effort.
  const [choice, setChoice] = useState('')
  const model: ModelSelection | undefined = choice ? JSON.parse(choice) : undefined
  const usual = launch?.modelSelection
  const usualName = groups?.find((g) => g.id === usual?.instanceId)?.models.find((m) => m.id === usual?.model)?.name ?? usual?.model
  return (
    <Dialog title="New chat" onClose={onClose}>
      {!project ? (
        <p className="note">
          No project is available. Add one in T3, or turn one back on under Projects, threads and priority.
        </p>
      ) : (
        <form
          className="act"
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy && text.trim()) run(() => start(project, text, model))
          }}
        >
          <ProjectPicker projects={projects} project={project} choose={setId} />
          <label className="field">
            Model
            <select value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">{usualName} (project default)</option>
              {groups?.map((g) => (
                <optgroup key={g.id} label={g.name}>
                  {g.models.map((m) => (
                    <option key={m.id} value={JSON.stringify({ instanceId: g.id, model: m.id })}>{m.name}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            {failed && <small role="status">T3 did not list its other models. Reopen New chat to try again.</small>}
          </label>
          <textarea
            data-autofocus
            rows={5}
            aria-label="First message"
            placeholder="What would you like to work on?"
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              drafts.set('new', e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                e.currentTarget.form!.requestSubmit()
              }
            }}
          />
          {launch && (
            <p className="muted">
              Works in the project’s main folder. The agent{' '}
              {permissions[launch.runtimeMode] ?? 'uses “' + launch.runtimeMode + '” permissions'}.
            </p>
          )}
          {alert}
          <button className="primary" disabled={busy || !text.trim()}>
            {busy ? 'Starting…' : 'Start chat'}
          </button>
        </form>
      )}
    </Dialog>
  )
}

// Preferences

function Scope({ snap, savePrefs, onClose }: { snap: Snapshot; savePrefs: SavePrefs; onClose: () => void }) {
  const [page, setPage] = useState<'Projects' | 'Threads'>('Projects')
  const [query, setQuery] = useState('')
  const p = snap.prefs
  const match = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase())
  const projectName = (id: string) => snap.projects.find((x) => x.id === id)?.name ?? ''
  const controls = (id: string, name: string, list: 'excludedProjects' | 'excludedThreads') => (
    <div className="controls">
      <button
        className="pin"
        aria-pressed={p.priority.includes(id)}
        aria-label={'Prioritize ' + name}
        onClick={() => savePrefs({ priority: toggled(p.priority, id) })}
      >
        Priority
      </button>
      <Flip
        on={!p[list].includes(id)}
        label={'Include ' + name}
        onClick={() => savePrefs({ [list]: toggled(p[list], id) })}
      />
    </div>
  )
  return (
    <Dialog title="Preferences" className="policy scope" onClose={onClose}>
      <div className="policyTabs tabs">
        {(['Projects', 'Threads'] as const).map((x) => (
          <button
            key={x}
            aria-pressed={page === x}
            className={page === x ? 'current' : ''}
            onClick={() => {
              setPage(x)
              setQuery('')
            }}
          >
            {x}
          </button>
        ))}
      </div>
      <div className="policyBody">
        <p className="policyLead">
          {page === 'Projects' ? 'Which projects should reach you?' : 'Which threads should reach you?'}
        </p>
        <p className="muted">
          {page === 'Projects'
            ? 'Priority projects move up your inbox.'
            : 'Priority threads move up your inbox. Switched-off threads stay out of every list.'}
        </p>
        <p className="muted">
          Astra cannot see or continue work in projects and threads that are switched off. Work already assigned there
          may wait until you switch it on again.
        </p>
        <input
          className="query"
          type="search"
          aria-label={'Search ' + page.toLowerCase()}
          placeholder={'Search ' + page.toLowerCase()}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {page === 'Projects'
          ? snap.projects
              .filter((x) => match(x.name))
              .map((x) => (
                <Line key={x.id} title={x.name}>
                  {controls(x.id, x.name, 'excludedProjects')}
                </Line>
              ))
          : snap.threads
              .filter((x) => match(x.title + ' ' + projectName(x.projectId)))
              .map((x) => (
                <Line
                  key={x.id}
                  title={x.title}
                  note={
                    projectName(x.projectId) +
                    (p.excludedProjects.includes(x.projectId) ? ' · Project is off' : '')
                  }
                >
                  {controls(x.id, x.title, 'excludedThreads')}
                </Line>
              ))}
      </div>
    </Dialog>
  )
}

function Autonomy({
  snap,
  savePrefs,
  onClose,
}: {
  snap: Snapshot
  savePrefs: SavePrefs
  onClose: () => void
}) {
  const saved = snap.prefs.supervision
  const [page, setPage] = useState<'Mode' | 'Projects and threads' | 'History'>('Mode')
  const [draft, setDraft] = useState(saved)
  const [always, setAlways] = useState(snap.prefs.rules.always.join('\n'))
  const [query, setQuery] = useState('')
  const set = (patch: Partial<Supervision>) => setDraft({ ...draft, ...patch })
  const match = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase())
  const projectName = (id: string) => snap.projects.find((x) => x.id === id)?.name ?? ''
  // Saved exceptions come first. Sorting by the draft would move a row while it is being changed.
  const first = <T extends { id: string }>(list: T[], map: Record<string, Mode>) =>
    list.toSorted((a, b) => Number(!!map[b.id]) - Number(!!map[a.id]))
  const projects = first(snap.projects, saved.projects).filter((x) => match(x.name))
  const threads = first(snap.threads, saved.sessions).filter((x) =>
    match(x.title + ' ' + projectName(x.projectId)),
  )
  const exceptions = Object.keys(saved.projects).length + Object.keys(saved.sessions).length
  return (
    <Dialog title="Autonomy" className="policy" onClose={onClose}>
      <div className="policyTabs tabs">
        {(['Mode', 'Projects and threads', 'History'] as const).map((x) => (
          <button
            key={x}
            aria-pressed={page === x}
            className={page === x ? 'current' : ''}
            onClick={() => setPage(x)}
          >
            {x}
          </button>
        ))}
      </div>
      {onHold(snap) && (
        <div className="pauseNotice" role="status">
          <strong>Supervision paused for all projects</strong>
          <small>{onHold(snap)}</small>
        </div>
      )}
      <div className="policyBody" key={page}>
        {page === 'Mode' && (
          <>
            <fieldset className="modes">
              <legend className="policyLead">Default mode for all projects</legend>
              {modes.map((m, i) => (
                <label key={m} className="choice">
                  <input
                    type="radio"
                    data-numbered
                    name="mode"
                    checked={draft.mode === m}
                    onChange={() => set({ mode: m })}
                  />
                  <span>
                    <strong>{modeNames[m]}</strong> <NumberHint index={i} />
                    <small>{modeNotes[m]}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            <p className="assurance">
              <Icon name="lock" size={16} />
              <span>
                t3nfold asks you about production changes, private requests and permanent data loss in every
                mode.
              </span>
            </p>
            <div className="types">
              <label htmlFor="instructions">
                <strong>Standing instructions</strong>
                <small>t3nfold follows these when it decides for you.</small>
              </label>
              <textarea
                id="instructions"
                rows={3}
                placeholder="Prefer small changes. Keep existing wording."
                value={draft.instructions}
                onChange={(e) => set({ instructions: e.target.value })}
              />
            </div>
            <div className="types">
              <label htmlFor="always">
                <strong>Always ask me about</strong>
                <small>
                  One word or phrase per line. t3nfold asks you when a request contains that exact text.
                </small>
              </label>
              <textarea
                id="always"
                rows={3}
                placeholder={'migration\npricing'}
                value={always}
                onChange={(e) => setAlways(e.target.value)}
              />
            </div>
          </>
        )}
        {page === 'Projects and threads' && (
          <>
            <p className="muted">
              A thread’s mode overrides its project’s. A project’s mode overrides the default.
            </p>
            <input
              className="query"
              type="search"
              aria-label="Search projects and threads"
              placeholder="Search projects and threads"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {projects.length > 0 && <h3>Projects</h3>}
            {projects.map((x) => (
              <Line key={x.id} title={x.name}>
                <ModeSelect
                  label={'Mode for project ' + x.name}
                  value={draft.projects[x.id]}
                  from={'Default: ' + modeNames[draft.mode]}
                  onChange={(mode) => set({ projects: withMode(draft.projects, x.id, mode) })}
                />
              </Line>
            ))}
            {threads.length > 0 && <h3>Threads</h3>}
            {threads.map((x) => (
              <Line key={x.id} title={x.title} note={projectName(x.projectId)}>
                <ModeSelect
                  label={'Mode for thread ' + x.title}
                  value={draft.sessions[x.id]}
                  from={fromProject(draft, x.projectId)}
                  onChange={(mode) => set({ sessions: withMode(draft.sessions, x.id, mode) })}
                />
              </Line>
            ))}
            {!projects.length && !threads.length && <p className="empty">No matches.</p>}
          </>
        )}
        {page === 'History' &&
          (snap.history.length ? (
            snap.history.map((h, i) => (
              <section key={h.at + i}>
                <h3>{h.title}</h3>
                <DecisionLine entry={h} />
              </section>
            ))
          ) : (
            <p className="empty">t3nfold has not decided anything yet.</p>
          ))}
      </div>
      <div className="policyFoot">
        <div id="impact" role="status">
          <strong>
            Saved default: {modeNames[saved.mode]}
            {exceptions > 0 && ` · ${exceptions} ${exceptions === 1 ? 'exception' : 'exceptions'}`}
          </strong>
          {!onHold(snap) && <small>Supervisor model: {snap.supervisor}</small>}
        </div>
        <div>
          <button className="quiet" onClick={onClose}>
            Cancel
          </button>
          <button
            className="primary"
            onClick={() => {
              savePrefs({
                supervision: draft,
                rules: {
                  ...snap.prefs.rules,
                  always: always
                    .split('\n')
                    .map((x) => x.trim())
                    .filter(Boolean),
                },
              })
              onClose()
            }}
          >
            Save
          </button>
        </div>
      </div>
    </Dialog>
  )
}

const shortcuts = [
  ['Write to Astra', 'A'],
  ['New chat', 'N'],
  ['Choose a numbered option', '⌘1–9'],
  ['Inbox', 'I'],
  ['Talk with Astra', 'V'],
  ['Reply or answer', 'R'],
  ['Open in T3', 'T'],
  ['Focus', 'F'],
  ['Search', '⌘ / Ctrl K'],
  ['Search memory', 'M'],
  ['Next or previous open task', 'J / K'],
  ['Discuss', 'C'],
  ['Task details', 'D'],
  ['Move to Later', 'L'],
  ['Inbox preview', '↑ / ↓'],
  ['Close panel', 'Esc'],
  ['Keyboard shortcuts', '?'],
]

// One task by voice. Commands are read aloud with on-device voices only. Talking is a separate, private Codex session.
// Neither is ever treated as permission to act.

function localVoice() {
  const local = ('speechSynthesis' in window ? speechSynthesis.getVoices() : []).filter((v) => v.localService)
  const english = local.filter((v) => v.lang.startsWith('en'))
  return english.find((v) => v.default) ?? english[0] ?? local[0]
}
const listed = (items: string[], none: string) => (items.length ? items.join(' ') : none)
function Voice({
  start,
  snap,
  tasks,
  queue,
  laterCount,
  step,
  focus,
  onClose,
}: {
  start?: Task
  snap: Snapshot
  tasks: Task[]
  queue: Task[]
  laterCount: number
  step: (dir: number, id: string) => Task | undefined
  focus: (t: Task) => void
  onClose: () => void
}) {
  const [task, setTask] = useState(start)
  const [copy, setCopy] = useState(start?.brief ?? 'New decisions will appear in your inbox.')
  const [speaking, setSpeaking] = useState(false)
  const [note, setNote] = useState('Ready')
  const [muted, setMuted] = useState(false)
  const [text, setText] = useState('')
  const turn = useRef<SpeechSynthesisUtterance>(undefined)
  const [call, setCall] = useState<'' | 'connecting' | 'live'>('')
  const [said, setSaid] = useState<Turn[]>([])
  const speaker = useRef<HTMLAudioElement>(null)
  const session = useRef<AbortController>(undefined)
  const hangUp = (why: string) => {
    if (!session.current) return
    session.current.abort(Error(why))
    session.current = undefined
    setCall('')
    setNote(why)
  }
  const talk = (id: string) => {
    stop()
    const mine = (session.current = new AbortController())
    const ended = (why: string) => {
      if (session.current === mine) hangUp(why)
    }
    setCall('connecting')
    setSaid([])
    converse(id, mine.signal, ended, speaker.current!, {
      connected: () => setCall('live'),
      turns: setSaid,
    }).catch((e: Error) => ended(e.message))
  }
  // A conversation knows one task, so moving to another ends it. So does closing Voice.
  useEffect(() => () => hangUp('Conversation ended'), [task?.id])
  const stop = (why = 'Ready') => {
    if (turn.current) {
      turn.current = undefined
      speechSynthesis.cancel()
    }
    setSpeaking(false)
    setNote(why)
  }
  useEffect(() => {
    localVoice() // the first call starts loading the voice list
    const hidden = () => {
      if (document.hidden) stop()
    }
    document.addEventListener('visibilitychange', hidden)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      stop()
    }
  }, [])
  const speak = (words: string) => {
    stop()
    const voice = localVoice()
    if (!voice) return setNote('No on-device voice is available. Read the transcript below.')
    const u = new SpeechSynthesisUtterance(words)
    u.voice = voice
    u.lang = voice.lang
    u.rate = 0.96
    u.onend = () => {
      if (turn.current === u) stop()
    }
    u.onerror = () => {
      if (turn.current === u) stop('Playback unavailable. You can still use the transcript.')
    }
    turn.current = u
    setSpeaking(true)
    setNote('Speaking')
    speechSynthesis.speak(u)
  }
  const say = (words: string) => {
    setCopy(words)
    if (session.current) return // reading aloud would be heard by the microphone
    if (muted) stop('Muted')
    else speak(words)
  }
  const command = (raw: string) => {
    const q = raw
      .trim()
      .toLowerCase()
      .replace(/[?!.,]/g, '')
      .replace(/’/g, "'")
    if (!q) return
    setText('')
    const t = tasks.find((x) => x.id === task?.id) ?? task
    if (/^(next|skip|next task|next decision|previous|previous task|go back)$/.test(q)) {
      const dest = step(/previous|back/.test(q) ? -1 : 1, t?.id ?? '')
      if (!dest) return say('There are no other open decisions.')
      setTask(dest)
      return say(dest.brief)
    }
    if (
      /\b(approve|resume|accept|confirm|restart now|deploy|buy|trade|delete|go ahead|do it|cancel|send|merge)\b/.test(
        q,
      )
    )
      return say('I haven’t taken any action. Choose Review in Focus to act on this decision.')
    if (/\b(inbox|how many|queue|what needs me)\b/.test(q))
      return say(
        `Open decisions, ${queue.length}. Running, ${tasks.filter((x) => x.status === 'running' || x.state === 'working').length}. Set aside, ${laterCount}.`,
      )
    if (!t) return say('Nothing needs you right now.')
    setTask(t)
    if (/\b(autonomy|mode|manual|supervis\w*|autonomous)\b/.test(q)) {
      const mode = modeOf(snap.prefs.supervision, t)
      return say(modeLabel(snap, mode) + '. ' + modeNote(snap, mode))
    }
    if (/\b(recap|repeat|summary|brief|catch me up|status)\b/.test(q)) return say(t.brief)
    if (/risk|downside|wrong|concern/.test(q))
      return say(listed(t.memory.risks, 'No risks are recorded for this task.'))
    if (/tradeoff|trade-off|alternative|instead/.test(q))
      return say(t.tradeoff || 'No tradeoff is recorded for this task.')
    if (/why|changed|context|happened|left off|progress/.test(q)) return say(t.memory.progress || t.brief)
    if (/recommend|suggest|next step/.test(q)) return say(t.action || 'There is no suggested next step.')
    if (/goal/.test(q))
      return say(t.memory.current || t.memory.original || 'No goal is recorded for this task.')
    if (/thread|open in t3/.test(q)) return say('Use Open in T3 below to view the source thread.')
    say('I understand recap, progress, goal, risks, tradeoff, autonomy, inbox, previous and next task.')
  }
  return (
    <Dialog id="voice" aria-label="Talk with Codex" data-phase={speaking || call === 'live' ? 'speaking' : 'idle'} onClose={onClose}>
      <div className="voiceBar">
        <span>
          <Icon name="wave" size={20} /> One task with Codex
        </span>
        <button className="quiet" onClick={onClose}>
          <Icon name="close" size={20} /> Exit
        </button>
      </div>
      <div className="voiceStage">
        <div className="voiceInk" aria-hidden="true">
          <div className="lakeOrb">
            {[0, 1, 2, 3, 4, 5, 6].map((n) => (
              <i key={n} style={{ '--n': n } as CSSProperties} />
            ))}
          </div>
        </div>
        <div id="voiceStatus" role="status">
          {call === 'connecting'
            ? 'Connecting to Codex…'
            : call
              ? muted
                ? 'Sound is off. Codex can still hear you.'
                : 'Codex is listening'
              : note}
        </div>
        <div id="vProject">{task && task.project + ' · ' + stateNames[task.state]}</div>
        <h2 id="vQuestion">{task?.headline ?? 'Nothing needs you right now.'}</h2>
        <p id="vTranscript" aria-live="polite">
          {copy}
        </p>
        <audio ref={speaker} autoPlay muted={muted} />
        {said.length > 0 && (
          <div id="vSaid" role="group" aria-label="Conversation">
            {said.slice(-2).map((s, n) => (
              <p key={n}>
                <strong>{s.role === 'user' ? 'You' : 'Codex'}</strong> {s.text}
              </p>
            ))}
          </div>
        )}
        {task && (
          <div className="voiceTalk">
            <button className="primary" onClick={() => (call ? hangUp('Conversation ended') : talk(task.id))}>
              <Icon name={call ? 'stop' : 'mic'} /> {call ? 'End conversation' : 'Talk with Codex'}
            </button>
            <small>
              t3nfold sends your voice and this task’s notes to OpenAI through your Codex account. Nothing goes to the
              coding agent.
            </small>
          </div>
        )}
        <div id="vPrompts">
          {['Recap', 'Risks', 'Autonomy', 'Next task'].map((x) => (
            <button key={x} className="voicePrompt" onClick={() => command(x)}>
              {x}
            </button>
          ))}
        </div>
        <div className="voiceControls">
          <button
            aria-label={speaking ? 'Stop playback' : 'Read aloud'}
            disabled={!!call}
            onClick={() => {
              if (speaking) stop()
              else {
                setMuted(false)
                speak(copy)
              }
            }}
          >
            <Icon name={speaking ? 'stop' : 'play'} size={20} />
          </button>
          <button
            aria-label="Mute"
            aria-pressed={muted}
            onClick={() => {
              setMuted(!muted)
              stop(muted ? 'Ready' : 'Muted')
            }}
          >
            <Icon name={muted ? 'quiet' : 'audio'} size={20} />
          </button>
        </div>
        <form
          className="voiceType"
          onSubmit={(e) => {
            e.preventDefault()
            command(text)
          }}
        >
          <input
            type="text"
            autoComplete="off"
            aria-label="Type a voice command"
            placeholder="Try “What changed?”"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button className="icon" aria-label="Ask">
            <Icon name="send" size={17} />
          </button>
        </form>
        {task && (
          <div className="voiceLinks">
            <button className="link" onClick={() => focus(task)}>
              Review in Focus
            </button>
            <T3Link task={task} onClick={() => stop()} />
          </div>
        )}
      </div>
    </Dialog>
  )
}

// App

// The address names the page. Back, reload and returning from T3 use it.
type Page = 'astra' | 'focus'
type Spot = { briefing?: string; group?: string; record?: number }
const tabs: Tab[] = ['Inbox', 'Agents', 'Updates', 'Running', 'Later', 'All', 'Search']
function address(): { page: Page; panel?: Panel; spot?: Spot } {
  let parts: string[] = []
  try {
    parts = location.hash.slice(1).split('/').map(decodeURIComponent)
  } catch {} // a damaged address opens Astra
  const [name, tab, group, record] = parts
  if (name === 'evidence')
    return { page: 'astra', spot: { briefing: tab || undefined, group: group || undefined, record: record ? Number(record) : undefined } }
  if (name === 'inbox') return { page: 'astra', panel: { kind: 'inbox', tab: tabs.find((t) => t === tab) ?? 'Inbox' } }
  return { page: name === 'focus' ? 'focus' : 'astra' }
}
type TaskPanel = 'context' | 'chat' | 'voice' | 'answer' | 'delegate' | 'proposal'
type Panel =
  | { kind: 'inbox'; tab: Tab }
  // Keep the Inbox mounted on its current tab while another dialog is open.
  | { kind: TaskPanel; task: Task; over?: Tab }
  | { kind: 'memory' | 'settings' | 'keys' | 'scope' | 'autonomy' | 'new'; task?: Task; over?: Tab }

function Briefing({ task }: { task: Task }) {
  const [expanded, setExpanded] = useState(false)
  const sentences = Array.from(
    new Intl.Segmenter('en', { granularity: 'sentence' }).segment(task.brief),
    (s) => s.segment,
  )
  const long = task.brief.length > 440 && sentences.length > 2
  return (
    <>
      <p className="briefing">{long && !expanded ? sentences.slice(0, 2).join('') : task.brief}</p>
      {task.action && <p className="recommend">{task.action}</p>}
      {long && (
        <button aria-expanded={expanded} className="link moreEvidence" onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show less' : 'Read full briefing'}
        </button>
      )}
    </>
  )
}

function App() {
  const { snap, down: inboxDown, notice, savePrefs, act, launch } = useSnapshot()
  const [spot, setSpot] = useState(address().spot)
  const { chief, put, down } = useChief(spot?.briefing)
  const [page, setPage] = useState<Page>(address().page)
  const [panel, setPanel] = useState<Panel | undefined>(address().panel)
  const [intent, setIntent] = useState<'answer' | 'write' | 'talk'>()
  const [paused, setPaused] = useState<Task>()
  // `open` marks a pick from the queue. It gives way to the next one once T3 resolves it.
  const [picked, setPicked] = useState<{ id: string; open: boolean; started?: boolean; replying?: boolean }>()
  const prefs = snap?.prefs
  const tasks = prefs
    ? snap.tasks.filter(
        (t) => !prefs.excludedProjects.includes(t.projectId) && !prefs.excludedThreads.includes(t.id),
      )
    : []
  const isLater = (t: Task) => Date.parse(prefs?.later[t.id] ?? '') > Date.now()
  const isOpen = (t: Task) =>
    !t.settled &&
    attention.includes(t.state) &&
    !t.judgment?.agent &&
    (t.pending.length > 0 || prefs?.reviewed?.[t.id] !== t.revision) &&
    !isLater(t)
  const projectOrder = new Map(snap?.projects.map((p, i) => [p.id, i]))
  const projectRank = (t: Task) => projectOrder.get(t.projectId) ?? projectOrder.size
  const pinned = (t: Task) => !!prefs && [t.id, t.projectId].some((id) => prefs.priority.includes(id))
  const failed = tasks.some((t) => t.analysis === 'failed')
  const agents = tasks.filter((t) => t.judgment?.agent && !isLater(t)).length
  const queue = tasks.filter(isOpen)
  const unread = (t: Task) => t.state === 'uncertain' && !t.settled && !isLater(t) && t.analysis !== 'failed'
  // Without a judgment, a configured reader has not reached the conversation yet.
  const reading = tasks.filter((t) => t.analysis === 'pending' || (unread(t) && !t.judgment && !!snap?.model))
  const standing = standingOf(
    chief && { ...chief, down: !!down },
    snap && {
      down: inboxDown,
      online: snap.online,
      open: queue,
      later: tasks.filter((t) => isLater(t) && !t.settled),
      agents,
      reading: reading.length,
      failed,
      unclear: tasks.filter((t) => unread(t) && !reading.includes(t) && prefs?.reviewed?.[t.id] !== t.revision).length,
    },
  )
  const dated = chief?.asks?.filter((a) => a.urgent || a.late) ?? []
  const [interrupt] = dated
  const want = picked ?? { id: prefs?.selected ?? '', open: true }
  const found = tasks.find((t) => t.id === want.id)
  // A chat that just started can take a moment to reach t3nfold. Nothing else takes its place meanwhile.
  const starting = !!picked?.started && !found
  const task =
    starting ? undefined : found && (isOpen(found) || !want.open || picked?.replying) ? found : queue[0]
  // Moving to another task replaces the pick, which also closes the reply.
  const reply = (id: string) => (open: boolean) =>
    setPicked((now) => (now?.id === id ? { ...now, replying: open } : now))
  // Hold the visible task in place when a poll reorders the queue.
  useEffect(() => {
    if (task && task.id !== picked?.id) setPicked({ id: task.id, open: true })
    else if (task && picked?.started) setPicked({ id: task.id, open: false })
  }, [task?.id, picked])

  const mode = snap && task ? modeOf(snap.prefs.supervision, task) : 'manual'
  const last = snap?.history.find((h) => h.id === task?.id)
  const inboxTab = panel?.kind === 'inbox' ? panel.tab : panel?.over
  // Closes only the panel on screen now, so a request that finishes late cannot close a newer one.
  const close = () =>
    setPanel((now) =>
      now !== panel ? now : inboxTab && panel?.kind !== 'inbox' ? { kind: 'inbox', tab: inboxTab } : undefined,
    )
  const here = inboxTab ? '#inbox/' + inboxTab : page === 'focus' ? '#focus'
    : spot ? '#' + ['evidence', spot.briefing ?? '', spot.group, spot.record].filter((x) => x !== undefined).map(encodeURIComponent).join('/') : ''
  useEffect(() => {
    if (location.hash !== here) history.pushState(null, '', here || location.pathname)
  }, [here])
  useEffect(() => {
    const back = () => {
      const next = address()
      if (!next.panel) {
        setPage(next.page)
        if (next.page === 'astra') setSpot(next.spot)
      }
      setPanel(next.panel)
    }
    addEventListener('popstate', back)
    return () => removeEventListener('popstate', back)
  }, [])
  const visit = (next: Page, why?: 'answer' | 'write' | 'talk') => {
    setPanel(undefined)
    setPage(next)
    setIntent(why)
  }
  const live = (t: Task) => tasks.find((x) => x.id === t.id) ?? t
  const step = (dir: number, id: string) => {
    const i = queue.findIndex((t) => t.id === id)
    const next = i < 0 ? queue[0] : queue[(i + dir + queue.length) % queue.length]
    return next?.id === id ? undefined : next
  }
  const select = (t: Task, open = isOpen(t), patch: Partial<Preferences> = {}) => {
    visit('focus')
    setPaused(undefined)
    setPicked({ id: t.id, open })
    savePrefs({ ...patch, selected: t.id })
  }
  const laterWithout = (id: string) =>
    Object.fromEntries(
      Object.entries(prefs?.later ?? {}).filter(([k, at]) => k !== id && Date.parse(at) > Date.now()),
    )
  const bringBack = (t: Task) => select(t, attention.includes(t.state), { later: laterWithout(t.id) })
  const laterWith = (id: string) => ({
    ...laterWithout(id),
    [id]: new Date(Date.now() + laterHours * 3600000).toISOString(),
  })
  const setLater = (t: Task) => {
    if (inboxTab || page === 'astra') return savePrefs({ later: laterWith(t.id) })
    const next = step(1, t.id)
    setPaused(t)
    setPicked(next && { id: next.id, open: true })
    savePrefs({ selected: next?.id ?? '', later: laterWith(t.id) })
  }
  const shared = (t: Task) => ({
    task: t,
    canAct: !!snap?.canAct,
    act,
    isOpen: isOpen(t),
    isLater: isLater(t),
    setLater: () => setLater(t),
    review: () => savePrefs({ reviewed: { ...prefs?.reviewed, [t.id]: t.revision } }),
  })
  const move = (dir: number) => {
    if (paused && queue.length) return setPaused(undefined)
    const next = step(dir, task?.id ?? '')
    if (next) select(next)
    else setPanel({ kind: 'inbox', tab: 'Inbox' })
  }
  const onKey = (e: KeyboardEvent, now?: Task, reply?: SetReply) => {
    if (e.isComposing || e.repeat || !snap || e.defaultPrevented) return
    pickNumber(e)
    const k = e.key.toLowerCase()
    if (panel && ['voice', 'autonomy', 'scope'].includes(panel.kind)) return
    if ((e.metaKey || e.ctrlKey) && k === 'k') {
      e.preventDefault()
      return setPanel({ kind: 'inbox', tab: 'Search' })
    }
    if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest?.('input,textarea,select,.reply'))
      return
    if (k === 'f') return visit('focus')
    if (panel && panel.kind !== 'inbox') return
    const run: Record<string, (() => void) | undefined> = {
      a: () => visit('astra', 'write'),
      m: () => setPanel({ kind: 'memory', over: inboxTab }),
      '?': () => setPanel({ kind: 'keys', over: inboxTab }),
      n: snap.canAct ? () => setPanel({ kind: 'new', task: now, over: inboxTab }) : undefined,
      v: () => visit('astra', 'talk'),
      i: () => setPanel({ kind: 'inbox', tab: 'Inbox' }),
      j: page === 'focus' ? () => move(1) : undefined,
      k: page === 'focus' ? () => move(-1) : undefined,
      c: now && (() => setPanel({ kind: 'chat', task: now, over: inboxTab })),
      r:
        now && snap.canAct
          ? () => {
              if (asked(now)?.question) return setPanel({ kind: 'answer', task: now, over: inboxTab })
              reply?.(true)
              document.querySelector<HTMLElement>((inboxTab ? '.read' : 'main') + ' .reply textarea')?.focus()
            }
          : undefined,
      d: now && (() => setPanel({ kind: 'context', task: now, over: inboxTab })),
      l:
        now && isOpen(now)
          ? () => {
              reply?.(false)
              setLater(now)
            }
          : undefined,
      t: now && (() => document.querySelector<HTMLElement>(inboxTab ? '.read a[href]' : 'main a[href]')?.click()),
    }
    if (run[k]) {
      e.preventDefault()
      run[k]()
    }
  }
  // The Inbox handles its own keys with the previewed task, independently of Focus.
  const globalKey = (e: KeyboardEvent) => {
    if (panel?.kind !== 'inbox') onKey(e, paused || page === 'astra' ? undefined : task, task && reply(task.id))
  }
  const keyRef = useRef(globalKey)
  keyRef.current = globalKey
  useEffect(() => {
    const key = (e: KeyboardEvent) => keyRef.current(e)
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])

  const laterTasks = tasks.filter(isLater)
  const banner = interrupt && (
    <div className="interrupt" role="alert">
      <p>
        <strong>
          {interrupt.urgent ? `Astra needs you by ${stamp(interrupt.by!)}.` : `Astra needed you by ${stamp(interrupt.by!)}. Still open.`}
        </strong>{' '}
        {interrupt.text}{dated.length > 1 && ` ${dated.length - 1} more with a deadline.`}
      </p>
      <button
        className="primary"
        onClick={() => visit('astra', 'answer')}
      >
        Answer
      </button>
    </div>
  )
  const row = (name: string, next: Panel) => (
    <button className="item" onClick={() => setPanel(next.kind === 'inbox' ? next : { ...next, over: inboxTab })}>
      {name}
      <Icon name="right" />
    </button>
  )
  const workspace = (over?: Tab, preview?: Task) => (
    <nav aria-label="Workspace">
      <button
        className="chiefNav"
        aria-label="Astra"
        title="Astra (A)"
        aria-current={!over && page === 'astra' ? 'page' : undefined}
        onClick={() => visit('astra')}
      >
        <Icon name="chat" />
        <span>Astra</span>
      </button>
      <button
        className="chiefNav"
        aria-label="Focus"
        title="Focus (F)"
        aria-current={!over && page === 'focus' ? 'page' : undefined}
        onClick={() => visit('focus')}
      >
        <Icon name="focus" />
        <span>Focus</span>
      </button>
      {!over && (
        <button
          className="inbox"
          aria-label="Inbox"
          title="Inbox (I)"
          disabled={!snap}
          onClick={() => setPanel({ kind: 'inbox', tab: 'Inbox' })}
        >
          <Icon name="inbox" size={19} />
          <span>Inbox</span>
        </button>
      )}
      {(!snap || snap.canAct) && (
        <button
          className="primary newChat"
          aria-label="New chat"
          title="New chat (N)"
          disabled={!snap}
          onClick={() => setPanel({ kind: 'new', task: preview, over })}
        >
          <Icon name="plus" />
          <span>New chat</span>
        </button>
      )}
      <button
        className="voiceNav"
        aria-label="Voice"
        title="Talk with Astra (V)"
        onClick={() => visit('astra', 'talk')}
      >
        <Icon name="wave" size={20} />
        <span>Voice</span>
      </button>
      <button
        className="autonomyNav"
        aria-label={'Autonomy' + (snap ? ': ' + modeLabel(snap, snap.prefs.supervision.mode) : '')}
        title="Autonomy"
        disabled={!snap}
        onClick={() => setPanel({ kind: 'autonomy', over })}
      >
        <Icon name="filter" />
        <span>{snap ? modeLabel(snap, snap.prefs.supervision.mode) : 'Autonomy'}</span>
      </button>
      <button
        className="more"
        aria-label="Settings and activity"
        disabled={!snap}
        onClick={() => setPanel({ kind: 'settings', over })}
      >
        <svg width="22" height="16" viewBox="0 0 22 16" fill="currentColor" aria-hidden="true">
          <circle cx="4" cy="8" r="1.6" />
          <circle cx="11" cy="8" r="1.6" />
          <circle cx="18" cy="8" r="1.6" />
        </svg>
      </button>
    </nav>
  )
  const [answering, setAnswering] = useState('') // the thread being replied to from Astra
  const request = (t: Task) => (
    <TaskControls
      {...shared(t)}
      open={(kind) => setPanel({ kind, task: t, over: inboxTab })}
      replying={answering === t.id}
      reply={(open) => setAnswering(open ? t.id : '')}
      bringBack={() => bringBack(t)}
    />
  )
  return (
    <Banner value={banner}>
      <header>
        <div className="wordmark">
          <svg width="35" height="35" aria-hidden="true" viewBox="0 0 42 42" fill="currentColor">
            <path d="M32.5 9C24 .8 10.1 4.5 5.2 14.3 1.7 21.7 5.9 33.6 16 37.2c9.1 3.2 19.5-2.7 21.4-12 1.5-7.9-2.8-14.6-9.4-16.7-3.1-1-6.1-.9-8.8.1 9.5-.3 16.3 7 15.1 15-1.6 8.3-11.4 12.3-18 8.1C7.2 26.1 9.7 14.9 14.5 11c4.7-3.7 11.6-5 18-2Z" />
            <path
              d="M27.8 4.6C12.8-2.3-1.6 13.7 3.2 26.9 1.5 15.7 8.1 2.4 27.8 4.6ZM11.5 35C25 46 43.8 31 37 15.4c4 16.3-11.8 27.1-25.5 19.6Z"
              opacity=".8"
            />
          </svg>
          t3nfold
        </div>
        {workspace()}
      </header>
      {!panel && banner}
      {page === 'astra' ? (
        !inboxTab && (
          <ChiefPage chief={chief} put={put} down={down} standing={standing} request={request} covered={!!panel}
            intent={intent} handled={() => setIntent(undefined)} spot={spot} look={setSpot} />
        )
      ) : (
      <main aria-label="Focus mode">
        {!snap ? (
          <Message head={notice ? 't3nfold is unavailable.' : 'Catching up…'} />
        ) : paused ? (
          <Message head="Saved for later.">
            <p>{isLater(paused) ? 'Back in your inbox at ' + clock(prefs!.later[paused.id]) + '.' : ''}</p>
            <div className="actions">
              {queue.length ? (
                <button className="primary" onClick={() => setPaused(undefined)}>
                  Next task
                </button>
              ) : (
                <button className="outline" onClick={() => setPanel({ kind: 'inbox', tab: 'Later' })}>
                  View later tasks
                </button>
              )}
              <button className="quiet" onClick={() => bringBack(paused)}>
                Undo
              </button>
            </div>
          </Message>
        ) : starting ? (
          <Message head="Starting your chat…">
            <p>It opens here as soon as T3 lists it.</p>
          </Message>
        ) : !task ? (
          <Message head={standing.heading + '.'}>
            {[...standing.outages, ...standing.notes].map((line) => <p key={line}>{line}</p>)}
            <div className="actions">
              {standing.state === 'needs' && (
                <button className="primary" onClick={() => visit('astra', 'answer')}>
                  Open Astra
                </button>
              )}
              {!!agents && (
                <button className="primary" onClick={() => setPanel({ kind: 'inbox', tab: 'Agents' })}>
                  Agent work ({agents})
                </button>
              )}
              <button
                className="outline"
                onClick={() => setPanel({ kind: 'inbox', tab: laterTasks.length ? 'Later' : 'All' })}
              >
                {laterTasks.length ? 'View later tasks' : 'View all tasks'}
              </button>
              <button className="quiet" onClick={() => visit('astra', 'write')}>
                Give Astra an objective
              </button>
            </div>
          </Message>
        ) : (
          <section className="focus" key={task.id}>
            <div className="label">
              {task.project}
              <span>·</span>
              {isLater(task)
                ? 'Later'
                : !task.judgment && ['decision', 'approval'].includes(task.state) && task.title.length < 55
                  ? task.title
                  : stateNames[task.state]}
            </div>
            <h1 className={task.headline.length > 60 ? 'long' : ''} aria-live="polite">
              {task.headline}
            </h1>
            {task.judgment ? <Briefing key={task.revision} task={task} /> : <p>{task.brief}</p>}
            <TaskControls
              {...shared(task)}
              open={(kind) => setPanel({ kind, task })}
              replying={!!picked?.replying && picked.id === task.id}
              reply={reply(task.id)}
              bringBack={() => bringBack(task)}
              onSettled={() => setPicked(undefined)}
            >
              {isOpen(task)
                ? queue.length > 1 && (
                    <button className="quiet" onClick={() => move(1)}>
                      Next item
                    </button>
                  )
                : !isLater(task) && (
                    <button className="quiet" onClick={() => setPanel({ kind: 'inbox', tab: 'Inbox' })}>
                      Inbox
                    </button>
                  )}
            </TaskControls>
            <Peek>
              <p>{[task.action, task.tradeoff].filter(Boolean).join(' ') || task.memory.progress}</p>
              <p className="miniReview">
                {modeLabel(snap, mode)}.{' '}
                {last ? `Last decision: ${last.action}. ${last.reason}` : modeNote(snap, mode)}
              </p>
              <button className="link" onClick={() => setPanel({ kind: 'context', task })}>
                See details and evidence
              </button>
            </Peek>
          </section>
        )}
      </main>
      )}
      {!inboxTab && <div className="syncNote" role="status">{notice}</div>}
      {snap && inboxTab && (
        <Inbox
          tab={inboxTab}
          setTab={(tab) => setPanel({ kind: 'inbox', tab })}
          tasks={tasks.toSorted(
            (a, b) =>
              projectRank(a) - projectRank(b) ||
              Number(pinned(b)) - Number(pinned(a)) ||
              b.updated.localeCompare(a.updated),
          )}
          isOpen={isOpen}
          isLater={isLater}
          select={(t) => select(t)}
          workspace={(shown) => workspace(inboxTab, shown)}
          shortcut={onKey}
          controls={(t, replying, reply) => {
            const open = (kind: TaskPanel) => setPanel({ kind, task: t, over: inboxTab })
            return (
              <TaskControls
                {...shared(t)}
                setLater={() => {
                  reply(false)
                  setLater(t)
                }}
                open={open}
                replying={replying}
                reply={reply}
                bringBack={() => {
                  if (paused?.id === t.id) setPaused(undefined)
                  savePrefs({ later: laterWithout(t.id) })
                }}
              >
                <div className="taskLinks">
                  <button className="link" onClick={() => open('context')}>
                    Task details
                  </button>
                  <button className="link" onClick={() => select(t)}>
                    Open task <Icon name="right" size={15} />
                  </button>
                </div>
              </TaskControls>
            )
          }}
          notice={notice}
          standing={standing}
          workers={chief?.workers ?? {}}
          astra={() => visit('astra')}
          onClose={() => setPanel(undefined)}
        />
      )}
      {snap && panel?.kind === 'context' && (
        <Context
          task={live(panel.task)}
          snap={snap}
          savePrefs={savePrefs}
          discuss={() => setPanel({ ...panel, kind: 'chat' })}
          onClose={close}
        />
      )}
      {panel?.kind === 'chat' && (
        <Discussion
          key={panel.task.id}
          task={live(panel.task)}
          context={() => setPanel({ ...panel, kind: 'context' })}
          talk={() => setPanel({ ...panel, kind: 'voice' })}
          onClose={close}
        />
      )}
      {panel?.kind === 'answer' && <Answer task={panel.task} act={act} onClose={close} />}
      {(panel?.kind === 'delegate' || panel?.kind === 'proposal') && (
        <Compose task={panel.kind === 'proposal' ? panel.task : live(panel.task)}
          proposal={panel.kind === 'proposal'} act={act} onClose={close} />
      )}
      {snap && panel?.kind === 'new' && (
        <NewChat
          projects={snap.projects.filter((p) => p.start && !snap.prefs.excludedProjects.includes(p.id))}
          first={panel.task?.projectId ?? task?.projectId}
          start={async (project, text, model) => {
            const id = await launch(project, text, model)
            drafts.delete('new')
            setPanel((current) => current === panel ? undefined : current)
            setPaused(undefined)
            setPage('focus')
            setPicked({ id, open: false, started: true })
            savePrefs({ selected: id })
          }}
          onClose={close}
        />
      )}
      {snap && panel?.kind === 'scope' && <Scope snap={snap} savePrefs={savePrefs} onClose={close} />}
      {snap && panel?.kind === 'autonomy' && <Autonomy snap={snap} savePrefs={savePrefs} onClose={close} />}
      {snap && panel?.kind === 'voice' && (
        <Voice
          snap={snap}
          start={panel.task}
          tasks={tasks}
          queue={queue}
          laterCount={laterTasks.length}
          step={step}
          focus={(t) => select(live(t))}
          onClose={close}
        />
      )}
      {snap && panel?.kind === 'memory' && (
        <Dialog title="Search memory" onClose={close}>
          <MemorySearch />
        </Dialog>
      )}
      {snap && panel?.kind === 'settings' && (
        <Dialog title="Workspace" onClose={close}>
          <div className="rows">
            {row('Projects, threads and priority', { kind: 'scope' })}
            {row('Search memory', { kind: 'memory' })}
            {row('Autonomy', { kind: 'autonomy' })}
            <button className="item" onClick={() => visit('astra', 'talk')}>
              Talk with Astra
              <Icon name="right" />
            </button>
            {row('Running tasks', { kind: 'inbox', tab: 'Running' })}
            {row('Keyboard shortcuts', { kind: 'keys' })}
          </div>
          <p className="note">
            {modeLabel(snap, snap.prefs.supervision.mode)}. {modeNote(snap, snap.prefs.supervision.mode)}
            {!snap.canAct && ' See “Connect or renew access” in the README.'}
            {snap.lastSync && ' Last synced ' + clock(snap.lastSync) + '.'}
            {snap.model && ' Summaries: ' + snap.model + '.'}
          </p>
        </Dialog>
      )}
      {panel?.kind === 'keys' && (
        <Dialog title="Shortcuts" onClose={close}>
          {shortcuts.map(([name, key]) => (
            <p className="job" key={name}>
              {name}
              <kbd>{key}</kbd>
            </p>
          ))}
        </Dialog>
      )}
    </Banner>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
