import { execFile, fork } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { asks } from './authority.js'
import type { Chief } from './chief.js'
import { Rejected } from './t3.js'
import type { ChiefVoiceEvent } from './types.js'

type Line = { id: number; text: string; message: string; first?: boolean }
export type Heard = { ready: true } | { speech: true } | { at: number; text: string }

const words = (s: string) => s.toLowerCase().replace(/['’]/g, '').match(/[a-z0-9]+/g) ?? []
/** Whether these words are mostly what was just read aloud. Up to three words must match exactly. */
export function echoes(text: string, spoken: string) {
  const w = words(text)
  const said = ' ' + words(spoken).join(' ') + ' '
  if (w.length < 4) return !!w.length && said.includes(` ${w.join(' ')} `)
  const pairs = w.slice(1).map((x, i) => ` ${w[i]} ${x} `)
  return pairs.filter((p) => said.includes(p)).length / pairs.length >= 0.7
}
/** The same stretch of audio always gets the same ID, however often it is reported. */
export function utterance(session: string, at: number) {
  const h = createHash('sha256').update(session + '/' + at).digest('hex')
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-')
}
/** Markdown as sentences to read aloud. */
export function sentences(markdown: string) {
  const plain = markdown
    .replace(/```[\s\S]*?(```|$)/g, '\nThere is code here, shown on screen.\n')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'link on screen')
    .replace(/^\s*(?:#+|[-*+>]|\d+[.)])\s+/gm, '')
    .replace(/[*_`|[\]]+/g, ' ') // brackets also carry commands for `say`
  return plain.split(/\n+/).flatMap((line) =>
    [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(line)]
      .map((s) => s.segment.replace(/\s+/g, ' ').trim())
      .filter((s) => /[a-z0-9]/i.test(s)),
  )
}
// Matched against the bare words.
const briefing = /^(?:please |can you |could you )*(?:(?:give|read|get|tell) me )?(?:(?:a|the|my) )?(?:brief me|briefing)(?: please)?$/

const goOn = /^(?:please )?(?:go on|continue|carry on|keep (?:going|reading)|resume reading)(?: please)?$/
const stopping = /^(?:stop|cancel|pause|halt|wait|hold|hang|quit|enough|quiet|shush)$/
const aboutReading = /^(?:reading|talking|speaking|briefing|playback|playing|audio|voice)$/
const filler = /^(?:a|all|already|and|astra|be|can|could|everything|for|hey|i|immediately|it|just|me|minute|moment|no|now|of|off|ok|okay|on|please|right|said|second|shut|so|that|the|there|this|thing|to|up|us|well|will|would|you|jobs?|tasks?|work|workers?)$/
/** A stop of any length that names no work. It is about the reading if it says so, and otherwise unclear. */
function stop(w: string[]) {
  if (!w.some((x) => stopping.test(x)) || !w.every((x) => [stopping, aboutReading, filler].some((r) => r.test(x)))) return
  return w.some((x) => aboutReading.test(x)) && !w.some((x) => /^(?:jobs?|tasks?|work|workers?)$/.test(x)) ? 'reading' : 'unclear'
}
/**
 * Too little to act on. "Stop" can mean the reading or the work, and it is often misheard ("Job", "Stock"), so up to
 * three words said over the reading reach Astra only as a question. Otherwise the owner is asked.
 */
const unclear = (w: string[], interrupting: boolean, question: boolean) =>
  stop(w) === 'unclear' || (!question && (interrupting ? w.length <= 3 : w.length === 1 && !/^(?:yes|no)$/.test(w[0])))
/** The whole reply that every machine update asks for when the owner needs nothing. With any more text, it is read. */
const routine = 'Routine: update recorded.'
const service = (l?: Line) => !!l?.message.startsWith('service/')

/** Turns recognized speech into messages to Astra, and Astra's replies into sentences to play. */
export class Conversation {
  readonly id = randomUUID()
  private queue: Line[] = []
  private playing?: Line
  private cut?: Line // just interrupted, until the words are known
  private kept?: Line // interrupted by something unclear, until the owner says what they meant
  private near: string[] = [] // read aloud during, or just before, the current speech
  private last = { text: '', ended: 0 }
  private talking = false
  private paused = false
  private garbled = false
  private echoey = false
  private sending = 0
  private chain = Promise.resolve()
  private known?: Set<string> // messages and requests already read, or from before this conversation
  private finals = new Set<string>()
  private lines = 0
  private over = false
  constructor(
    private chief: Pick<Chief, 'view' | 'spoken' | 'requestBriefing' | 'expireSpeech' | 'deliveries'>,
    private emit: (event: ChiefVoiceEvent) => void,
    private speak: (text: string) => Promise<string>,
    private retryAfter = 1000,
  ) {
    this.known = new Set(this.news().map((n) => n.id))
  }
  stop() {
    this.over = true
    return this.chief.expireSpeech()
  }
  hear(event: Heard) {
    if (this.over) return
    if ('ready' in event) {
      this.emit({ listening: true })
      const lost = this.chief.view().unconfirmed.map(({ text, sent }) =>
        `"${text}" ${sent === false ? 'did not reach Astra' : 'may not have reached Astra'}, and will not be sent again.`)
      this.say(['Astra is listening.', ...lost].join(' From last time: '))
    } else if ('speech' in event) {
      this.talking = true
      this.near = this.playing ? [this.playing.text] : Date.now() - this.last.ended < 1000 ? [this.last.text] : []
      // Asking again over its own echo would never end, so a service line plays until real words are known.
      if (!this.echoey && !service(this.playing)) this.hush()
    } else this.final(utterance(this.id, event.at), event.text)
  }
  private hush() {
    if (!this.playing) return
    this.emit({ hush: true })
    this.cut = this.playing
    this.playing = undefined
  }
  private final(id: string, text: string) {
    if (this.finals.has(id)) return
    this.finals.add(id)
    this.talking = false
    const w = words(text)
    const plain = w.join(' ')
    // A few words could be the owner, so ask, unless the speakers are known to be heard.
    const short = w.length < 4
    const match = echoes(text, this.near.join(' '))
    // An echo cut short is the start of the sentence being read, so a question that opens like it is not trusted.
    const [first = ''] = w, [opening] = words(this.near[0] ?? '')
    const question = asks.test(text) && !match && !(short && opening && (opening.startsWith(first) || first.startsWith(opening)))
    const echo = short ? this.echoey && !!this.near.length && (match || !(question || stop(w))) : match
    if (!text || echo) {
      if (echo) this.emit({ heard: { id, text, state: 'echo' } })
      this.echoey ||= echo
      // The fragment that stopped the reading was most likely an echo as well.
      if (echo && this.kept && this.garbled) {
        this.queue.unshift(this.kept)
        this.kept = undefined
        this.paused = false
      }
      if (this.cut) this.queue.unshift(this.cut)
      this.cut = undefined
      return void this.next()
    }
    this.hush()
    const cut = service(this.cut) ? this.kept : (this.cut ?? this.kept)
    this.cut = undefined
    const resume = !!cut && goOn.test(plain)
    const hush = stop(w) === 'reading'
    if (!resume && !hush && !briefing.test(plain) && unclear(w, !!cut || !!this.near.length, question)) {
      this.kept = cut
      this.paused = !!cut
      this.garbled = !stop(w)
      this.emit({ heard: { id, text, state: 'unclear' } })
      return this.say(
        `I heard "${text.replace(/\W+$/, '')}". ${cut ? 'I only stopped reading. ' : ''}I have not cancelled or changed any work. ` +
          `${cut ? 'Say "go on" to keep listening, or say' : 'Say'} what to do and name the work.`,
      )
    }
    this.kept = undefined
    this.paused = false
    if (resume) this.queue.unshift(cut)
    else if (cut) this.queue = this.queue.filter((l) => l.message !== cut.message)
    if (resume || hush) {
      this.emit({ heard: { id, text, state: 'playback' } })
      return void this.next()
    }
    this.emit({ heard: { id, text, state: 'sending' } })
    this.sending++
    this.chain = this.chain.then(() => this.send(id, text, cut?.text)).finally(() => {
      this.sending--
      void this.next()
    })
  }
  private async send(id: string, text: string, cut?: string) {
    const plain = words(text).join(' ')
    for (let attempt = 1; !this.over; attempt++) {
      try {
        if (briefing.test(plain)) {
          const { briefing: packet, online } = await this.chief.requestBriefing(id, true)
          if (!packet?.groups.length) this.say('There is nothing new since your last review.')
          else if (!online) this.say('T3 is offline, so the briefing is only on screen.')
        } else await this.chief.spoken(text, id, cut)
        return this.emit({ heard: { id, text, state: 'sent' } })
      } catch (e) {
        if (!(e instanceof Rejected) && attempt < 3) {
          await new Promise((done) => setTimeout(done, this.retryAfter))
          continue
        }
        await this.chief.expireSpeech() // asks T3 once more, and withdraws it if it is not there
        const d = this.chief.deliveries.find((d) => d.id === id)
        if (d?.sent) return this.emit({ heard: { id, text, state: 'sent' } })
        this.emit({ heard: { id, text, state: 'failed' } })
        return this.say(
          e instanceof Rejected ? 'That was not sent. ' + e.message
          : d && !d.rejected ? 'I could not confirm whether Astra received that. I will not send it again. Check before you repeat it.'
          : 'That did not reach Astra. Please say it again.',
        )
      }
    }
  }
  /** Finished replies and new requests for the owner, in order. */
  private news() {
    const { messages, status, pending = [], asks } = this.chief.view()
    const turns = Map.groupBy(messages, (m) => m.run)
    const replies = messages.flatMap((m, i) => {
      if (m.role !== 'assistant' || this.known?.has(m.id)) return []
      const later = messages.slice(i + 1)
      const turn = m.run ? turns.get(m.run)! : []
      if (m.interim) {
        // Progress notes stay on screen, unless T3 says that the turn ended with nothing else.
        const last = turn.findLast((x) => x.role === 'assistant') === m && turn.every((x) => x.role !== 'assistant' || x.interim)
        return m.ended && last ? [{ id: m.id, text: 'Astra ended without a final answer. The last note was: ' + m.text }] : []
      }
      if (m.text.trim() === routine && turn.some((x) => x.role === 'system') && !turn.some((x) => x.role === 'user')) return []
      // Input can join a reply still being written, or wait behind it, so only more from Astra or T3's record shows it is finished.
      // A turn that waits for a permission ("unknown") is not writing.
      const done = status === 'unknown' || (m.ended ?? status !== 'running') || later.some((x) => x.role === 'assistant')
      return done ? [{ id: m.id, text: m.text }] : []
    })
    return [
      ...replies,
      ...pending.map((text) => ({ id: 'pending/' + text, text: 'Astra needs your answer on screen. ' + text })),
      ...asks.filter((a) => a.urgent).map((a) => ({ id: a.id, text: 'Astra has an urgent question. Answer it on screen. ' + a.text })),
    ]
  }
  /** Looks for replies to read. Call it often. */
  poll() {
    if (this.over) return
    for (const { id, text } of this.news()) {
      if (this.known!.has(id)) continue
      this.known!.add(id)
      sentences(text).forEach((s, i) => this.queue.push({ id: ++this.lines, text: s, message: id, first: !i }))
    }
    void this.next()
  }
  private say(text: string) {
    this.queue.unshift({ id: ++this.lines, text, message: 'service/' + this.lines })
    void this.next()
  }
  /** "About your earlier message", when the owner has started another turn since. Silent unless only one message can be meant. */
  private about(message: string) {
    const { messages } = this.chief.view()
    const run = messages.find((m) => m.id === message)?.run
    const [asked, ...others] = messages.filter((m) => run && m.run === run && m.role !== 'assistant')
    if (asked?.role !== 'user' || others.length) return ''
    if (!messages.slice(messages.indexOf(asked)).some((m) => m.role === 'user' && m.run && m.run !== run)) return ''
    return `About your earlier message, "${asked.text.replace(/\s+/g, ' ').slice(0, 80).replace(/\W+$/, '')}". `
  }
  played(id: number) {
    if (this.playing?.id !== id) return
    this.last = { text: this.playing.text, ended: Date.now() }
    this.playing = undefined
    void this.next()
  }
  private async next() {
    if (this.over || this.playing || this.talking || this.sending) return
    if (this.paused && !service(this.queue[0])) return
    const line = this.queue.shift()
    if (!line) return
    if (line.first) line.text = this.about(line.message) + line.text
    line.first = false
    this.playing = line
    try {
      const wav = await this.speak(line.text)
      if (this.playing !== line || this.over) return // speech began while this was prepared
      this.emit({ say: { id: line.id, text: line.text, wav } })
    } catch {
      if (!this.over) this.emit({ error: 'macOS could not read the reply aloud.' })
    }
  }
}

/** One spoken conversation, from the page's audio to Astra. `end` runs once, whoever ends it. */
export function talkToAstra(chief: Chief, emit: (event: ChiefVoiceEvent) => void, end: () => void) {
  const temp = mkdtempSync(join(chief.home, 'voice-'))
  const speak = async (text: string) => {
    const file = join(temp, randomUUID() + '.wav')
    const { T3NFOLD_VOICE: voice } = process.env
    await new Promise<void>((done, fail) => {
      // -o writes the file and plays nothing. The text goes through stdin, so it cannot be read as an option.
      const say = execFile('say', [...(voice ? ['-v', voice] : []), '-o', file, '--data-format=LEI16@22050', '-f', '-'], (e) => e ? fail(e) : done())
      say.stdin!.on('error', () => {}).end(text)
    })
    const wav = readFileSync(file).toString('base64')
    rmSync(file)
    return wav
  }
  const talk = new Conversation(chief, emit, speak)
  const file = fileURLToPath(new URL('./ears' + extname(import.meta.url), import.meta.url))
  const ears = fork(file, { serialization: 'advanced' })
  let over = false, next = 0
  const stop = (error?: string) => {
    if (over) return
    over = true
    if (error) emit({ error })
    void talk.stop()
    clearInterval(timer)
    ears.kill()
    rmSync(temp, { recursive: true, force: true })
    end()
  }
  const timer = setInterval(() => talk.poll(), 500)
  ears.on('message', (m) => talk.hear(m as Heard))
  ears.on('error', () => stop('Speech recognition could not start.'))
  ears.on('exit', () => stop('Speech recognition stopped. Run npm run speech:models if the models are not installed.'))
  emit({ session: talk.id })
  return {
    id: talk.id,
    stop: () => stop(),
    played: (id: number) => talk.played(id),
    /** Numbered, so a repeated chunk cannot shift later speech to a new position. */
    audio(seq: number, pcm: Buffer) {
      if (over || seq > next || pcm.length % 2) return false
      if (seq === next && ears.connected) {
        next++
        ears.send(pcm)
      }
      return true
    },
  }
}
