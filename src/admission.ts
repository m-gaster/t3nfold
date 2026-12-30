// Runs in the browser too, so it imports only types. What reaches the owner. Counts, the Inbox and Focus all use this one answer, on tasks from the final snapshot.
import type { Focus, Task } from './types.js'

export type Admission = {
  kind: 'approval' | 'question' | 'plan' | 'decision' | 'finding'
  /** Names the source request or message, so new wording or a new thread revision does not bring it back. */
  key: string
  title: string
  why: string
  quote: string
  measurements?: Focus['measurements']
  images?: Focus['images']
}

// shortcut: these cues are English only, like those in intelligence.ts. The model's judgment comes first in any language.
const ASK =
  /\?["')*_`]*$|\b(please (choose|decide|confirm|pick|approve|authorize|review|provide|send|grant)|tell me (if|whether|which)|let me know (which|whether|how)|your (call|decision|choice|approval|permission|input|review|sign-?off|go-ahead)|(I|we) (still )?need|needs? you|waiting (on|for) you|blocked (on|by|until)|(cannot|can't|unable to) (proceed|continue))\b/i
const OFFER =
  /^(continue|proceed|keep going|ready to)\b|\b(if you(?:'d| would)? (like|want|prefer|wish)|let me know if|(want|like) me to|(shall|should|may|can) (I|we)|(I'm |I am )?happy to|I can (also|next)|anything else|what(?:'s| is) next|say the word)\b/i
/** An offer that names one of these, or two alternatives, is a choice and not only a way to go on. */
const CONSEQUENCE =
  /\b(deploy\w*|prod(uction)?|delet\w*|drop|destroy\w*|wipe|erase|discard|publish\w*|releas(e|ing)|merg(e|ing)|push\w*|pay\w*|spend\w*|purchas\w*|buy|costs?|billing|trad(e|es|ing)|e-?mails?|contact|share|public|credentials?|secrets?|passwords?|api keys?|migrat\w*|overwrit\w*|irreversible|restart\w*|cancel)\b|\bor (?!(not|stop|wait|leave|something|anything|should we stop)\b)\w/i
const STATUS =
  /^(done|finished|completed?|all set|everything)\b|^(I|we)(?:'ve| have)? (\w+ly )?(implemented|finished|completed|fixed|added|updated|created|built|merged|committed|pushed|ran|run)\b|\b(tests?|checks?|builds?|lint|typecheck|ci|suite)\b[^.;]*\b(pass(ed|es|ing)?|succe\w+|green|clean)\b/i
const ADVERSE =
  /\b(but|however|except|not|never|fail\w*|errors?|wrong|los[ts]|loses|losing|missing|risk\w*|regress\w*|leak\w*|expos\w*|corrupt\w*|vulnerab\w*|worse|slower|broken?|breaks)\b|n't\b/i

const topic = (t: Task) => (/^\s*$|^(new (chat|thread|conversation)|untitled)\b/i.test(t.title) ? '' : t.title.trim())
const heading = (t: Task, type: string, link = 'about') =>
  topic(t) ? `${type} ${link} ${topic(t)}` : `${type} in ${t.project}`

export function admission(t: Task): Admission | undefined {
  const request = t.pending.find((p) => p.kind === 'approval') ?? t.pending[0]
  if (request) {
    const approval = request.kind === 'approval'
    const all = approval || !request.request ? [request] : t.pending.filter((p) => p.request === request.request)
    return {
      kind: request.kind,
      key: JSON.stringify([t.id, request.request ?? request.id]),
      // With `detail`, the text is t3nfold's own short reading of the request.
      title: approval && request.detail ? request.text : heading(t, approval ? 'Approval' : 'Question', approval ? 'for' : 'about'),
      why: request.warning || request.reason || `The agent is waiting for your ${approval ? 'approval' : 'answer'}.`,
      quote: all.map((p) => p.detail || p.text).join('\n\n'),
    }
  }
  if (t.settled || t.suggestion || ['update', 'completed'].includes(t.state)) return
  if (t.planReady) {
    const plan = t.memory.evidence.findLast((m) => m.role === 'assistant')
    return {
      kind: 'plan',
      key: JSON.stringify([t.id, plan?.id ?? t.runId ?? 'plan']),
      title: heading(t, 'Plan', 'for'),
      why: 'The agent is waiting for you to review its plan.',
      quote: plan?.text ?? '',
    }
  }
  const focus = t.judgment?.focus
  if (
    !focus ||
    t.judgment?.agent ||
    t.analysis ||
    !['idle', 'error'].includes(t.status) ||
    !['decision', 'approval', 'blocked', 'review'].includes(t.state) ||
    t.memory.evidence.at(-1)?.id !== (focus.through ?? focus.source)
  )
    return
  const quote = focus.quote.replace(/’/g, "'")
  const asks = ASK.test(quote)
  if (/\b(?:already (?:agreed|approved|authorized)|(?:should|can|may|shall) (?:I|we) (?:continue|proceed|keep going)\b)/i.test(quote)) return
  if (OFFER.test(quote) && !CONSEQUENCE.test(quote)) return
  if (!asks && (t.state !== 'review' || (STATUS.test(quote) && !ADVERSE.test(quote)))) return
  // Only a live T3 request is an approval. A choice made in prose gets a written answer.
  const kind = !asks ? 'finding' : t.state === 'blocked' ? 'question' : 'decision'
  return {
    kind,
    key: JSON.stringify([t.id, focus.source]),
    title: focus.title || heading(t, { finding: 'Finding', question: 'Question', decision: 'Decision' }[kind]),
    why: focus.stakes,
    quote: focus.quote,
    ...(focus.measurements && { measurements: focus.measurements }),
    ...(focus.images && { images: focus.images }),
  }
}
