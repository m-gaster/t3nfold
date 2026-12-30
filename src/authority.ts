import { randomUUID } from 'node:crypto'
import type { ChiefMemory } from './chief-memory.js'
import type { Store } from './store.js'
import { redact } from './t3.js'

export const routes = ['proceed', 'review', 'ask', 'information', 'withdraw'] as const
export type Route = (typeof routes)[number]
/** The latest route for one decision. The full history stays in memory. */
export type Choice = {
  id: string
  project: string
  issue?: string
  decision: string
  route: Route
  text: string
  reason: string
  evidence: string[]
  owner: string[]
  /** For an ask that interrupts: when the answer is needed and what waiting costs. */
  by?: string
  cost?: string
  /** The always-ask rule that this ask is about. */
  rule?: string
  irreversible?: boolean
  disagreement?: string
  /** Reviews that existed when this choice went to review. They do not settle it. */
  rounds?: number
  criteria?: string
  generation: number
  at: string
  /** Memory entry of this choice. Only a later owner message can answer it. */
  entry: number
  answer?: string
}
/** What a traced case taught Astra about asking. It guides judgment and is never authority. */
export type Lesson = {
  id: number
  project: string
  issue?: string
  /** Whether the owner was asked needlessly, or should have been asked. */
  kind: 'unnecessary' | 'missed'
  text: string
  cause: string
  sources: number[]
}
/** What Astra did with a lesson in one decision. */
export type LessonUse = { id: number; changed: boolean; note: string }
export type Instruction = { project: string; issue?: string; ref: string; text: string }

const content = [
  'route', 'text', 'reason', 'evidence', 'owner', 'by', 'cost', 'rule', 'irreversible', 'disagreement', 'criteria',
] as const
const plain = (s: string) => s.replace(/\s+/g, ' ').trim()
// Only an instruction counts. "Users cannot deploy" and "there is no deploy" describe work, not a limit.
const negated =
  /^[\s\-*"'“(]*(?:(?:please\s+)?(?:do not|don['’]t|never)|.*\b(?:must|should) not)\s+(?:(?:an?|any|the|to|run|start|make|perform|trigger)\s+|(?:[\w-]+,\s+)*[\w-]+,?\s+or\s+)*$/i
const qualified = /^[^.;!?\n]*\b(?:unless|until|till|except|before|without|only|if|when|but|yet|first)\b/i
/**
 * Whether the text may ask for something the rule covers. Only a direct prohibition is ignored, such as
 * "do not deploy". Anything unclear counts as a request, because a needless ask is the safer mistake.
 */
export function requests(text: string, rule: string) {
  const [body, phrase] = [text.toLowerCase(), rule.trim().toLowerCase()]
  if (!phrase) return false
  for (let at = body.indexOf(phrase); at >= 0; at = body.indexOf(phrase, at + phrase.length)) {
    const sentence = body.slice(0, at).split(/[.;!?:\n]/).at(-1)!
    if (!negated.test(sentence) || qualified.test(body.slice(at + phrase.length))) return true
  }
  return false
}

/** Whether an owner's answer opens with a refusal. A misread one can still be recorded with withdraw. */
export const declines = (text: string) =>
  /^\W*(?:no|nope|nah|not|don['’]?t|do not|never|stop|cancel|wait|hold|declined?|reject(?:ed)?|denied)\b/i.test(text)

const generic = /^(?:about|again|also|back|been|cancel|could|does|from|have|instead|into|issue|just|more|must|need|only|please|project|should|start|stop|task|that|them|then|there|this|want|what|when|will|with|work|worker|would|your)s?$/
const terms = (s: string) => (s.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).filter((w) => !generic.test(w))
const alike = (a: string, b: string) => a.startsWith(b) || b.startsWith(a)
/** Whether the message mentions this work by at least one word of its title. Blunt, so use it only to refuse. */
export function names(message: string, title: string) {
  return terms(message).some((a) => terms(title).some((b) => alike(a, b)))
}
/** Words in the request that came from speech and appear in nothing that was typed or already part of the work. */
export function onlySpoken(request: string, spoken: string, known: string) {
  const [said, before] = [terms(spoken), terms(known)]
  return [...new Set(terms(request))].filter((w) => said.some((s) => alike(w, s)) && !before.some((k) => alike(w, k)))
}
export const asks = /^\W*(?:(?:and|so|but|ok|okay|well|wait)\W+)?(?:what|why|how|who|whose|when|where|which|is|are|was|were|did|does|has|have you|do (?:you|we|they)|should|any)\b/i
const order = new RegExp(
  '^(?:(?:ok|okay|yes|hey|astra|actually|please|just|now) )*' +
  '(?:(?:lets|go ahead and|i want to|i want you to|i need you to|id like to|id like you to) )?(?:(?:please|just) )*' +
  '(cancel|abandon|call off|stop|halt|drop|scrap) (.+?)' +
  '(?: (?:please|now|right now|right away|immediately|completely|entirely|astra|thanks|thank you))*$',
)
// What a task does to its subject. "Cancel the update" could mean any of them.
const authoring = /^(?:add|adjust|build|chang|check|clean|correct|creat|delet|develop|document|draft|edit|finish|fix|implement|improv|investigat|mak|mov|prepar|refactor|remov|renam|repair|replac|review|revis|rewrit|test|tidy|updat|upgrad|verif|writ)(?:e|es|s|ed|d|y|ies|ied|ing)?$/
const joins = /^(?:and|or|but|if|unless|when|while|until|till|once|after|before|except|only|without|instead|not|never)$/
const twoWays = /^(?:cancel|abandon|call|stop|halt|drop|scrap|reading|talking|speaking|briefing|playback|audio|voice)/
/**
 * Whether speech is a plain order to call off the work with this title. Every word must fit that reading, because a
 * list of exceptions always misses one. Anything else is for Astra to ask about.
 */
export function cancels(text: string, title: string) {
  const split = (s: string) => s.toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) ?? []
  const [, verb, object] = (!text.includes('?') && order.exec(split(text).join(' '))) || []
  if (!object) return false
  const [said, subject] = [object.split(' '), split(title)]
  const inTitle = (w: string) => subject.some((t) => t.replace(/s$/, '') === w.replace(/s$/, ''))
  const work = said.some((w) => /^(?:work|working|workers?|tasks?|jobs?|issue)$/.test(w) && !inTitle(w))
  // "Drop the export column" can be the task itself, and "stop the briefing" the reading.
  const clear = /^(?:cancel|abandon|call off)$/.test(verb) && ![...said, ...subject].some((w) => twoWays.test(w))
  return (work || clear) && !said.some((w) => joins.test(w)) &&
    said.some((w) => w.length > 3 && !generic.test(w) && !authoring.test(w) && inTitle(w)) &&
    said.every((w) => inTitle(w) || /^(?:the|that|this|all|my|our|on|for|of|work|working|workers?|tasks?|jobs?|issue)$/.test(w))
}

/** What Astra decided, on whose authority, and what still needs the owner. Beads keeps task status. */
export class Authority {
  constructor(private store: Store, private memory: ChiefMemory) {
    store.db.exec(
      'create table if not exists choices(project text, issue text, decision text, body text not null, primary key(project,issue,decision))',
    )
  }
  private get choices(): Choice[] {
    const hidden = this.store.prefs().excludedProjects
    return this.store.db
      .prepare('select body from choices order by rowid')
      .all()
      .map((r) => JSON.parse(String(r.body)) as Choice)
      .filter((c) => !hidden.includes(c.project))
  }
  find(project: string, issue: string | undefined, decision: string) {
    return this.choices.find((c) => c.project === project && c.issue === issue && c.decision === decision)
  }
  /** Everything unsettled. An answered ask stays here until Astra records what the answer means. */
  get open() {
    return this.choices.filter(
      (c) => c.route === 'information' || (['ask', 'review'].includes(c.route) && this.idle(c) !== 'closed'),
    )
  }
  /** Questions the owner should see now. Those on paused or closed work wait. */
  get asks() {
    return this.open.filter((c) => c.route === 'ask' && !c.answer && !this.idle(c))
  }
  /** Unsettled, but with nothing for the owner to answer now. */
  get held() {
    return this.open.filter((c) => c.route === 'review' || (c.route === 'ask' && (!!c.answer || !!this.idle(c))))
  }
  private idle({ project, issue }: Choice) {
    return issue ? this.store.get('idle/' + project + '/' + issue, '') : ''
  }
  /** Copies the state seen in Beads, so that questions can be hidden and return without losing their hold. */
  rest(project: string, issue: string, status: string) {
    const state = status === 'deferred' ? 'paused' : status === 'closed' ? 'closed' : ''
    const key = 'idle/' + project + '/' + issue
    if (this.store.get(key, '') !== state) this.store.set(key, state)
  }
  /** What must be settled before this issue is changed or closed. */
  hold(project: string, issue: string) {
    return this.choices.find((c) => c.project === project && c.issue === issue && ['ask', 'review'].includes(c.route))
  }
  save(c: Choice) {
    this.store.db
      .prepare('insert into choices values(?,?,?,?) on conflict do update set body=excluded.body')
      .run(c.project, c.issue ?? '', c.decision, JSON.stringify(c))
  }
  record(c: Omit<Choice, 'id' | 'at' | 'entry'>) {
    const clean = {
      ...c, text: redact(c.text), reason: redact(c.reason), cost: c.cost && redact(c.cost),
      evidence: c.evidence.map(redact), disagreement: c.disagreement && redact(c.disagreement),
    }
    const old = this.find(c.project, c.issue, c.decision)
    const said = (x: Omit<Choice, 'id' | 'at' | 'entry'>) => JSON.stringify(content.map((k) => x[k]))
    if (old && !old.answer && said(old) === said(clean)) {
      this.save({ ...old, generation: c.generation }) // Asked again without a change.
      return old
    }
    const entry = this.memory.record({
      project: c.project, issue: c.issue, kind: 'decision', ref: c.owner[0],
      text: [
        `${c.route}: ${c.decision}. ${clean.text}`, 'Reason: ' + clean.reason,
        c.owner.length && 'Owner: ' + this.quote(c.owner),
        c.evidence.length && 'Evidence: ' + clean.evidence.join('; '),
        clean.cost && `Needed by ${c.by}. Cost of waiting: ${clean.cost}`,
        clean.disagreement && 'Unresolved disagreement: ' + clean.disagreement,
      ].filter(Boolean).join('\n'),
    })
    const next: Choice = { ...clean, id: randomUUID(), at: new Date().toISOString(), entry }
    this.save(next)
    return next
  }
  quote(refs: string[]) {
    return refs
      .map((ref) =>
        ref === 'global' ? 'standing instructions' : `"${plain(this.memory.instruction(ref)!.text).slice(0, 200)}" (${ref})`,
      )
      .join('; ')
  }
  /** Accepts only messages the owner sent, or "global" for the standing instructions in Autonomy. */
  cite(refs?: string[]) {
    if (!Array.isArray(refs) || !refs.length)
      throw Error('Unknown authority. Cite the owner instruction, ask the owner, or report this as information.')
    for (const ref of refs)
      if (ref === 'global' ? !this.store.prefs().supervision.instructions.trim() : !this.memory.instruction(ref))
        throw Error('Not an owner instruction: ' + ref)
    return refs
  }
  /** The latest cited owner message that came after an entry. */
  since(refs: string[], entry: number) {
    return refs
      .flatMap((ref) => this.memory.instruction(ref) ?? [])
      .filter((e) => e.id > entry)
      .sort((a, b) => b.id - a.id)[0]
  }

  private approval(project: string, issue: string, rule: string) {
    return ['approved', project, issue, rule].join('/')
  }
  /** Only the owner's own button press reaches this. It covers one rule on one issue as it stands. */
  approve({ project, issue, rule, criteria }: Choice, granted: boolean) {
    this.store.set(this.approval(project, issue!, rule!), granted ? criteria : null)
  }
  approved({ project, issue, rule, criteria }: Choice) {
    return this.store.get(this.approval(project, issue!, rule!), null) === criteria
  }
  /** The first always-ask rule that this work needs an approval for. */
  rule(project: string, text: string, issue?: { id: string; criteria: string }) {
    return this.store.prefs().rules.always.find(
      (rule) =>
        requests(text, rule) &&
        !(issue && this.store.get(this.approval(project, issue.id, rule), null) === issue.criteria),
    )
  }

  get lessons() {
    const hidden = this.store.prefs().excludedProjects
    return this.store.get<Lesson[]>('chief/lessons', []).filter((x) => !hidden.includes(x.project))
  }
  /** Lessons about this project or issue. */
  scoped(project: string, issue?: string) {
    return this.lessons.filter((x) => x.project === project && (!x.issue || x.issue === issue))
  }
  /** Records what a lesson did to a decision. The service adds the routes, so a claimed change can be checked. */
  use(c: Choice, before: Route | undefined, uses: LessonUse[] = []) {
    const known = this.scoped(c.project, c.issue)
    const valid = (Array.isArray(uses) ? uses : []).filter(
      (u) => known.some((x) => x.id === u?.id) && typeof u.note === 'string' && u.note.trim(),
    )
    for (const { id, changed, note } of valid)
      this.memory.record({
        project: c.project, issue: c.issue, kind: 'lesson use', ref: c.id, key: `lesson/${id}/${c.entry}`,
        text: `Lesson ${id} ${changed === true ? 'changed' : 'did not apply to'} "${c.decision}" (${
          before && before !== c.route ? before + ' to ' : ''}${c.route}): ${plain(note)}`,
      })
    // An interrupt or a rule needs the owner whatever a lesson says, so nothing discourages it.
    if (c.route === 'withdraw' || (c.route === 'ask' && (c.by || c.rule))) return []
    const kind = c.route === 'ask' ? 'unnecessary' : 'missed'
    return known.filter((x) => x.kind === kind && !valid.some((u) => u.id === x.id)).map(({ id, text }) => ({ id, text }))
  }
  /** Adds a lesson, drops the ones it replaces, or both. `subject` gives the issue that a review is about. */
  learn(project: string, next?: Omit<Lesson, 'id' | 'project'>, replaces: string[] = [], subject = (issue: string) => issue) {
    const all = this.store.get<Lesson[]>('chief/lessons', [])
    const old = all.filter((x) => x.project === project && replaces.includes(String(x.id)))
    if (old.length !== new Set(replaces).size) throw Error('No such lesson in this project')
    if (!next && !old.length) throw Error('Give a lesson to add or replace')
    if (next && !['unnecessary', 'missed'].includes(next.kind)) throw Error('Choose a kind: unnecessary or missed')
    const sources = [...new Set(next?.sources)]
    const cases = sources.map((id) => {
      const found = this.memory.source(id, project)
      if (!found) throw Error('Not a usable source: ' + id)
      return found.issue && subject(found.issue)
    })
    if (next?.issue && (!cases.length || cases.some((x) => x !== next.issue)))
      throw Error('Cite only records of ' + next.issue)
    if (next && !next.issue && new Set(cases.filter(Boolean)).size < 2)
      throw Error('A lesson for the whole project needs records of two different issues. Otherwise name one issue.')
    const clean = next && { ...next, text: redact(next.text), cause: redact(next.cause), sources }
    const id = this.memory.record({
      project, issue: next?.issue, kind: 'lesson',
      text: [
        clean && `${clean.kind}: ${clean.text}\nCause: ${clean.cause}\nSources: ${sources.join(', ')}`,
        old.length && 'Retired: ' + old.map((x) => `${x.id} ${x.text}`).join('; '),
      ].filter(Boolean).join('\n'),
    })
    this.store.set('chief/lessons', [...all.filter((x) => !old.includes(x)), ...(clean ? [{ ...clean, id, project }] : [])])
    return this.lessons.filter((x) => x.project === project)
  }

  get instructions() {
    const hidden = this.store.prefs().excludedProjects
    return this.store.get<Instruction[]>('chief/instructions', []).filter((x) => !hidden.includes(x.project))
  }
  /** Keeps the owner's exact words for a project or one issue. `replaces` drops earlier ones by ref or text. */
  instruct(next: Instruction, replaces: string[] = []) {
    const scoped = (x: Instruction) => x.project === next.project && x.issue === next.issue
    const all = this.store.get<Instruction[]>('chief/instructions', [])
    const old = all.filter((x) => scoped(x) && (replaces.includes(x.ref) || replaces.includes(x.text)))
    if (replaces.some((r) => !old.some((x) => x.ref === r || x.text === r))) throw Error('No such instruction in this scope')
    const text = plain(next.text)
    if (text && !plain(this.memory.instruction(next.ref)!.text).includes(text))
      throw Error("Quote the owner's exact words")
    if (!text && !old.length) throw Error('Give an instruction to add or replace')
    this.store.set('chief/instructions', [
      ...all.filter((x) => !old.includes(x) && !(scoped(x) && x.text === text)),
      ...(text ? [{ ...next, text }] : []),
    ])
    return this.instructions.filter(scoped)
  }
}
