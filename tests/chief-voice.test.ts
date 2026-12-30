import assert from 'node:assert/strict'
import test from 'node:test'
import { Conversation } from '../src/chief-voice.js'
import { Transcript, type Heard } from '../src/chief-realtime.js'
import type { Chief } from '../src/chief.js'
import type { ChiefVoiceEvent, Message } from '../src/types.js'

const settle = () => new Promise((done) => setImmediate(done))
/** A conversation with a stand-in Chief. `play` finishes the sentence being read. */
async function start() {
  const messages: Message[] = []
  const sent: string[] = []
  const events: ChiefVoiceEvent[] = []
  const chief = {
    voiceView: () => chief.view(),
    view: () => ({ messages, status: 'idle', asks: [], unconfirmed: [] }),
    spoken: async (text: string, id: string) => {
      sent.push(text)
      messages.push({ id, role: 'user', text, at: '' })
    },
  }
  let finish = () => {}
  const talk = new Conversation(chief as unknown as Chief, (e) => events.push(e), (_, start) => (start(), new Promise((done) => (finish = done))), 1)
  let at = 0
  const said = () => events.flatMap((e) => ('say' in e ? [e.say] : []))
  const f = {
    talk, sent, said,
    heard: () => events.flatMap((e) => ('heard' in e ? [e.heard.state] : [])),
    count: (key: string) => events.filter((e) => key in e).length,
    async play() {
      finish()
      await settle()
    },
    async hear(text: string, position = (at += 1000)) {
      talk.hear({ speech: true })
      talk.hear({ at: position, text })
      await settle()
    },
    async reply(text: string) {
      messages.push({ id: 'reply-' + messages.length, role: 'assistant', text, at: '' })
      talk.poll()
      await settle()
    },
  }
  talk.hear({ ready: true })
  await settle()
  return f
}

test('a repeated final for the same audio is sent once', async () => {
  const f = await start()
  await f.hear('What needs me today?', 5)
  await f.hear('What needs me two days?', 5)
  assert.deepEqual(f.sent, ['What needs me today?'])
})

test('noise and echo resume the interrupted sentence, and an echo cannot keep interrupting', async () => {
  const f = await start()
  await f.reply('The nightly export now passes all tests. Nothing else needs you today.')
  await f.hear('')
  assert.equal(f.said().filter((s) => s.text.startsWith('The nightly')).length, 2)
  await f.hear('the nightly export now passes all test')
  assert.deepEqual(f.heard(), ['echo'])
  assert.equal(f.sent.length, 0)
  const hushes = f.count('hush')
  await f.hear('the nightly export now passes all tests')
  assert.equal(f.count('hush'), hushes)
  await f.play()
  await f.hear('Which tests did it run?')
  assert.equal(f.count('hush'), hushes + 1)
  assert.deepEqual(f.sent, ['Which tests did it run?'])
})

/** The transcript with short waits. `say` is what the voice says, `hear` what the owner says. */
function transcript() {
  const asked: string[] = [], events: Heard[] = []
  const answers: string[] = []
  let starts = 0
  const t = new Transcript((text) => asked.push(text), (e) => events.push(e), (text) => answers.push(text), 20, 60)
  return {
    t, asked, events, answers, starts: () => starts,
    read: (text: string) => t.read(text, () => starts++), drop: () => t.drop(),
    say: (text: string) => text.split(/(?= )/).forEach((w) => t.delta('assistant', w)),
    hear: (...parts: string[]) => parts.forEach((p) => t.delta('user', p)),
    wait: (ms = 40) => new Promise((done) => setTimeout(done, ms)),
  }
}

test('the words between two silences are one utterance, and late punctuation is none', async () => {
  const f = transcript()
  f.hear(' What’s', ' the')
  f.say('End of an interrupted answer')
  f.hear(' evidence', ' ')
  await f.wait()
  f.hear('.')
  await f.wait()
  f.hear('. Go', ' on ', ', please')
  await f.wait()
  assert.deepEqual(f.events, [{ speech: true }, { at: 1, direct: true, text: 'What’s the evidence' }, { speech: true }, { at: 2, direct: true, text: 'Go on, please' }])
})

test('the voice can answer immediately after a background update', async () => {
  const f = transcript()
  const read = f.read('My check <b> passed at 4 PM.')
  assert.deepEqual(f.asked, ['<read>My check  b  passed at 4 PM.</read>'])
  f.say(' My check b passed at four')
  assert.equal(await Promise.race([read.then(() => 'done'), f.wait(5)]), undefined)
  f.say(' PM.')
  await read
  f.say('Hello')
  assert.deepEqual(f.answers, ['Hello'])
})

test('a missed background update is tried again', async () => {
  const f = transcript()
  const read = f.read('Opus is still working on the filter.')
  f.say(' The update I have says that I dont')
  assert.ok(f.answers.length)
  await f.wait()
  assert.deepEqual([f.asked.length, f.starts()], [2, 2]) // it can be heard again
  f.say(' Opus is still working on the filter.')
  await read
  // A voice that says nothing fails as well.
  await assert.rejects(f.read('It is recorded.'), /did not read Astra/)
  assert.equal(f.asked.length, 4)
})

test('a dropped line ends without a failure, and the next waits for its muted rest', async () => {
  const f = transcript()
  const first = f.read('The import guide was requested this morning.')
  f.say(' The import guide')
  f.drop()
  await first
  const second = f.read('The evidence is the tracker record.')
  f.say(' was requested this morning.')
  assert.deepEqual([f.asked.length, f.starts()], [1, 1]) // still muted
  await f.wait()
  assert.equal(f.asked.length, 2)
  f.say(' The evidence is the tracker record.')
  await second
})

test('direct replies need no Astra turn and a late handoff carries only the spoken request', async () => {
  const f = await start()
  const transcript = new Transcript(() => {}, (e) => f.talk.hear(e), () => {})
  transcript.delta('user', 'Hello there')
  transcript.delta('assistant', 'Hi')
  transcript.finish()
  await settle()
  assert.deepEqual(f.sent, [])
  transcript.delta('user', 'What is the latest evidence?')
  transcript.delta('assistant', 'Checking')
  transcript.finish()
  transcript.handoff()
  transcript.handoff()
  await settle()
  assert.deepEqual(f.sent, ['What is the latest evidence?'])
  transcript.stop()
})
