import assert from 'node:assert/strict'
import test from 'node:test'
import { Conversation } from '../src/chief-voice.js'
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
  const talk = new Conversation(chief as unknown as Chief, (e) => events.push(e), async () => 'wav', 1)
  let at = 0
  const said = () => events.flatMap((e) => ('say' in e ? [e.say] : []))
  const f = {
    sent, said,
    heard: () => events.flatMap((e) => ('heard' in e ? [e.heard.state] : [])),
    count: (key: string) => events.filter((e) => key in e).length,
    async play() {
      talk.played(said().at(-1)!.id)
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
  await f.play()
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
