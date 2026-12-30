import { metrics } from './model.js'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { readFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { Fleet } from './fleet.js'
import { Chief, type About } from './chief.js'
import { listen } from './chief-protocol.js'
import { talkToAstra } from './chief-voice.js'
import { join, delimiter } from 'node:path'
import { MemorySearch } from './memory.js'
import { Store } from './store.js'
import { check, Observer } from './sync.js'
import { answer } from './intelligence.js'
import { Rejected, T3 } from './t3.js'
import { talk } from './voice.js'

process.umask(0o077)
const home = process.env.RELAY_HOME || join(homedir(), '.relay')
mkdirSync(home, { recursive: true, mode: 0o700 })
const store = new Store(join(home, 'relay.sqlite'))
const roots = process.env.T3NFOLD_ROOTS?.split(delimiter) ?? [process.cwd()]
const source = new T3(home, process.env.T3NFOLD_ROOTS ? roots : undefined)
const chief = new Chief(store, new Fleet(source, store, roots), home, process.cwd())
await listen(chief.socket, (r) => chief.tool(r))
let voice: ReturnType<typeof talkToAstra> | undefined
const calls = new Map<string, ReturnType<typeof talk>>()
const observer = new Observer(store, source)
const memory = new MemorySearch(store, source, observer.tasks)
const port = Number(process.env.RELAY_PORT || 4189)
const host = '127.0.0.1:' + port
const chosen = (about: any): About | undefined => {
  if (about === undefined) return
  const { project, issue, briefing, thread } = about ?? {}
  if (![project, issue, briefing, thread ?? ''].every((x) => typeof x === 'string')) throw new Rejected('Choose Redirect again.')
  return { project, issue, briefing, thread: thread ?? undefined }
}
const session = randomUUID()
const cookie = 'relay_' + port + '=' + session
const assets = new Map([
  ['/', ['build/page/index.html', 'text/html']],
  ['/app.js', ['build/page/app.js', 'text/javascript']],
  ['/index.css', ['build/page/index.css', 'text/css']],
  ['/microphone.js', ['build/page/microphone.js', 'text/javascript']],
  ['/lake.png', ['build/page/lake.png', 'image/png']],
])
createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:",
  )
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  const end = (status: number, data: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(data))
  }
  // The page learns the age of both checks here, because /api/state sends nothing when nothing changed.
  const page = (view: ReturnType<Chief['view']>) => {
    const asked = new URL(req.url!, origin).searchParams.get('briefing') || undefined
    end(200, { ...view, now: new Date().toISOString(), inbox: observer.index.lastSync, asked, opened: asked && chief.opened(asked) })
  }
  const origin = 'http://' + host
  if (
    req.headers.host !== host ||
    (req.headers.origin && req.headers.origin !== origin) ||
    (req.headers['sec-fetch-site'] === 'cross-site' && req.headers['sec-fetch-mode'] !== 'navigate')
  )
    return end(403, null)
  try {
    const url = new URL(req.url!, origin),
      path = url.pathname
    if (path === '/') res.setHeader('Set-Cookie', cookie + '; HttpOnly; SameSite=Strict; Path=/api')
    if (path.startsWith('/api/') && !req.headers.cookie?.split('; ').includes(cookie)) return end(401, null)
    if (req.method === 'GET') {
      if (path === '/api/sorting') return end(200, { ...metrics.sorting, discarded: metrics.sortDiscarded })
      if (path === '/api/chief') return page(chief.view())
      const asset = assets.get(path)
      if (asset) {
        res.setHeader('content-type', asset[1])
        res.end(readFileSync(asset[0]))
        return
      }
      if (path === '/api/state') {
        if (url.searchParams.get('since') === observer.version) return end(200, null)
        res.setHeader('X-Relay-Version', observer.version)
        return end(200, observer.snapshot(chief.cancelledRuns()))
      }
      if (path === '/api/models') return end(200, await source.models())
      if (path === '/api/memory') return end(200, await memory.search(url.searchParams.get('q') ?? ''))
      if (path === '/api/memory/context')
        return end(
          200,
          await memory.context({
            thread: url.searchParams.get('thread') ?? '',
            ref: url.searchParams.get('ref') ?? undefined,
            at: url.searchParams.get('at') ?? undefined,
          }),
        )
      const id = url.searchParams.get('id')
      if (path === '/api/history') {
        const task = id && observer.tasks.get(id)
        if (!task) return end(404, null)
        const { messages } = await source.history(task)
        return end(200, {
          messages: messages.map((m) => {
            const sender = m.role === 'user' && store.sender(m.id)
            return sender ? { ...m, sender } : m
          }),
        })
      }
      if (path === '/api/chat' && id && observer.tasks.has(id)) {
        await observer.expand(id).catch(() => {})
        return end(200, store.chat(id))
      }
    } else if (req.method === 'POST') {
      if (req.headers.origin !== origin || req.headers['content-type']?.split(';')[0] !== 'application/json')
        return end(403, null)
      let body = ''
      req.setEncoding('utf8')
      for await (const part of req) {
        body += part
        if (body.length > 1000000) return end(413, null)
      }
      const data = JSON.parse(body)
      // A sender that says what it is gets exactly one route. Anything else with this tag stops here, before any effect.
      const tagged = 'from' in Object(data)
      if (tagged && (path !== '/api/chief' || data.from !== 'agent' || Object.keys(data).sort().join() !== 'command,from,text' ||
        typeof data.text !== 'string' || typeof data.command !== 'string'))
        return end(400, { error: 'With "from", send only {"from":"agent","text","command"} to /api/chief. Nothing was done.' })
      if (path === '/api/chief') {
        try {
          if (tagged) return page(await chief.agent(data.text, data.command))
          if (typeof data.briefing === 'string') return page(await chief.requestBriefing(data.briefing))
          if (typeof data.reviewBriefing === 'string')
            return page(await chief.reviewBriefing(data.reviewBriefing, data.sources))
          if (typeof data.feedback === 'string') return page(await chief.feedback(data.feedback, data.command))
          if (typeof data.summary === 'string') await chief.editSummary(data.summary)
          else
            return page(
              await chief.owner(
                data.text,
                data.command,
                typeof data.ask === 'string' ? { ask: data.ask, approve: data.approve === true } : undefined,
                undefined,
                chosen(data.about),
              ),
            )
          return page(chief.view())
        } catch (e) {
          return end(e instanceof Rejected ? 409 : 502, { error: (e as Error).message })
        }
      }
      if (path === '/api/chief/voice') {
        if (data.session !== undefined) {
          if (!voice || data.session !== voice.id) return end(404, null)
          if (data.ready !== true) return end(400, null)
          voice.ready()
          return end(200, null)
        }
        if (typeof data.sdp !== 'string') return end(400, null)
        voice?.stop() // one microphone at a time
        // The conversation lasts exactly as long as this response, so closing the page ends it too.
        res.writeHead(200, { 'content-type': 'application/x-ndjson' })
        const started = (voice = talkToAstra(chief, data.sdp, (event) => res.write(JSON.stringify(event) + '\n'), () => res.end()))
        res.on('close', started.stop)
        return
      }
      if (path === '/api/prefs') {
        const policy = () => {
          const { supervision, development, rules, excludedProjects, excludedThreads } = store.prefs()
          return JSON.stringify([supervision, development, rules.always, excludedProjects, excludedThreads])
        }
        const before = policy()
        observer.configure(data)
        if (policy() !== before) chief.policy()
        if (data.excludedProjects || data.excludedThreads) void observer.sync()
        return end(200, observer.snapshot(chief.cancelledRuns()))
      }
      if (path === '/api/act' || path === '/api/new') {
        const task = observer.tasks.get(data.id)
        const text = typeof data.text === 'string' && data.text.trim()
        if (!(path === '/api/new' ? text : task) || !/^[\w-]{36}$/.test(data.command)) return end(404, null)
        try {
          if (path === '/api/new') await observer.launch(data.project, text, data.command, data.model)
          else await observer.act(task!, check(task!, data.action), data.command)
        } catch (e) {
          return end(e instanceof Rejected ? 409 : 502, { error: (e as Error).message })
        }
        return end(200, observer.snapshot(chief.cancelledRuns()))
      }
      if (path === '/api/voice') {
        if (data.session) {
          const active = calls.get(data.session)
          if (!active) return end(404, null)
          if (typeof data.id === 'string') {
            await observer.expand(data.id).catch(() => {})
            const next = observer.tasks.get(data.id)
            if (!next || !calls.has(data.session)) return end(404, null)
            await active.select(next)
          } else if (typeof data.read !== 'string') return end(400, null)
          if (typeof data.read === 'string' && calls.has(data.session)) await active.read(data.read)
          return end(calls.has(data.session) ? 200 : 409, null)
        }
        if (typeof data.sdp !== 'string') return end(400, null)
        await observer.expand(data.id).catch(() => {})
        const task = observer.tasks.get(data.id)
        if (!task) return end(404, null)
        if (res.closed) return
        // The session lasts exactly as long as this response, so closing the page ends it too.
        res.writeHead(200, { 'content-type': 'application/x-ndjson' })
        const session = randomUUID()
        res.write(JSON.stringify({ session }) + '\n')
        const active = talk(
          task,
          data.sdp,
          home,
          (event) => res.write(JSON.stringify(event) + '\n'),
          () => res.end(),
        )
        calls.set(session, active)
        res.on('close', () => {
          calls.delete(session)
          active.stop()
        })
        return
      }
      if (path === '/api/chat') {
        const { id, draft, question } = data
        const task = observer.tasks.get(id)
        if (!task) return end(404, null)
        let chat = store.chat(id)
        if (typeof question === 'string' && question.trim()) {
          const response = await answer(task, question, chat, [...observer.tasks.values()])
          if (!observer.tasks.has(id)) return end(404, null)
          chat = store.chat(id)
          chat.entries.push({ question, answer: response, at: new Date().toISOString() })
          if (chat.draft === question) chat.draft = ''
        } else if (typeof draft === 'string') chat.draft = draft
        else return end(400, null)
        store.set('chat/' + id, chat)
        return end(200, chat)
      }
    }
    end(404, null)
  } catch {
    end(400, null)
  }
}).listen(port, '127.0.0.1', () => {
  console.log('t3nfold · http://' + host)
  source.changed = () => {
    void observer.sync()
    void chief.tick()
  }
  void chief.tick()
  setInterval(() => void chief.tick(), 15000)
  void observer.sync()
  setInterval(() => void observer.sync(), 30000)
})
