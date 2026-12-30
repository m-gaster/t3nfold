import assert from 'node:assert/strict'
import test from 'node:test'
import { Conversation, echoes, sentences, utterance } from '../src/chief-voice.js'
import type { Chief } from '../src/chief.js'
import { Rejected } from '../src/t3.js'
import type { ChiefVoiceEvent, Message } from '../src/types.js'

const settle = () => new Promise((done) => setTimeout(done, 15))
/** A conversation with a stand-in Chief. `play` finishes the sentence being read. */
async function start(unconfirmed: { text: string; sent?: boolean }[] = []) {
  const messages: Message[] = []
  const sent: { text: string; id: string; cut?: string }[] = []
  const events: ChiefVoiceEvent[] = []
  const chief = {
    unconfirmed: [] as { text: string; sent?: boolean }[], expired: 0,
    status: 'idle', fail: [] as Error[], deliveries: [] as { id: string; rejected?: string }[], briefings: [] as string[],
    view: () => ({ messages, status: chief.status, asks: [], online: true, unconfirmed: chief.unconfirmed, briefing: { groups: [] } }),
    spoken: async (text: string, id: string, cut?: string) => {
      sent.push({ text, id, cut })
      const error = chief.fail.shift()
      if (error) throw error
      messages.push({ id, role: 'user', text, at: '' })
    },
    expireSpeech: async () => void chief.expired++,
    requestBriefing: async (id: string) => (chief.briefings.push(id), chief.view()),
  }
  chief.unconfirmed = unconfirmed
  const talk = new Conversation(chief as unknown as Chief, (e) => events.push(e), async () => 'wav', 1)
  let at = 0
  const said = () => events.flatMap((e) => ('say' in e ? [e.say] : []))
  const f = {
    chief, talk, sent, events, messages, said,
    last: () => said().at(-1)?.text ?? '',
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
    async reply(text: string, id = 'reply-' + messages.length) {
      messages.push({ id, role: 'assistant', text, at: '' })
      talk.poll()
      await settle()
    },
  }
  talk.hear({ ready: true })
  await settle()
  if (!unconfirmed.length) await quiet(f)
  return f
}

/** Finishes the sentence, then lets the moment pass in which speech could still be about it. */
async function quiet(f: { play: () => Promise<void> }) {
  await f.play()
  await new Promise((done) => setTimeout(done, 1000))
}

test('an utterance ID follows its audio, and a repeated final is sent once', async () => {
  assert.equal(utterance('s', 160), utterance('s', 160))
  assert.notEqual(utterance('s', 160), utterance('s', 161))
  assert.notEqual(utterance('s', 160), utterance('other', 160))
  assert.match(utterance('s', 160), /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
  const f = await start()
  await f.hear('What needs me today?', 5)
  await f.hear('What needs me two days?', 5)
  assert.deepEqual(f.sent.map((s) => s.text), ['What needs me today?'])
})

test('a lost delivery is retried with the same ID, then reported aloud without claiming success', async () => {
  const f = await start()
  f.chief.fail = [Error('lost')]
  await f.hear('What needs me today?')
  assert.equal(f.sent.length, 2)
  assert.equal(f.sent[0].id, f.sent[1].id)
  assert.deepEqual(f.heard(), ['sending', 'sent'])
  f.chief.fail = [Error('lost'), Error('lost'), Error('lost')]
  await f.hear('What changed since then?')
  assert.match(f.last(), /did not reach Astra/)
  await f.play()
  f.chief.fail = [Error('lost'), Error('lost'), Error('lost')]
  f.chief.deliveries = [{ id: utterance(f.talk.id, 9999) }]
  await f.hear('And what is the risk there?', 9999)
  assert.match(f.last(), /could not confirm whether.*will not send it again/)
  await f.play()
  f.chief.fail = [new Rejected('Start by typing first.')]
  const tries = f.sent.length
  await f.hear('Is anything else waiting?')
  assert.equal(f.sent.length, tries + 1)
  assert.match(f.last(), /was not sent. Start by typing/)
})

test('real speech stops the reading at once, drops the rest and tells Astra where', async () => {
  const f = await start()
  await f.reply('The export is fixed. The test passed at noon. Two files changed.')
  await f.play()
  f.talk.hear({ speech: true })
  assert.equal(f.count('hush'), 1) // before any words are known
  f.talk.hear({ at: 1, text: 'What is the evidence for that?' })
  await settle()
  assert.equal(f.sent[0].cut, 'The test passed at noon.')
  assert.equal(f.last(), 'The test passed at noon.') // the third sentence is never read
  await f.reply('The receipt shows exit zero.')
  assert.equal(f.last(), 'The receipt shows exit zero.')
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
  assert.deepEqual(f.sent.map((s) => s.text), ['Which tests did it run?'])
})

test('Astra’s own "stop" and "do not" sentences never come back as messages', async () => {
  const f = await start()
  const lines = ['Stop the export worker now?', 'I do not want to guess.', "Don't stop.", 'Stop.']
  await f.reply(lines.join(' '))
  for (const line of lines) {
    assert.equal(f.last(), line)
    await f.hear(line)
    await f.play()
  }
  assert.equal(f.sent.length, 0)
  assert.deepEqual(new Set(f.heard()), new Set(['echo']))
  // Before any echo was noticed, a short match could be the owner, so it is asked about and still not sent.
  const g = await start()
  await g.reply('Stop. I am waiting.')
  await g.hear('Stop.')
  assert.equal(g.sent.length, 0)
  assert.deepEqual(g.heard(), ['unclear'])
  assert.equal(echoes('Why not stop the import first', 'Stop the export worker now?'), false)
})

test('an echo cut short by the pause is asked about once, then recognized, and the reading goes on', async () => {
  const f = await start()
  await f.reply('Here is a long sentence about the export. And here is the end.')
  await f.hear("I've heard")
  assert.match(f.last(), /^I heard "I've heard"/)
  const hushes = f.count('hush')
  await f.hear(f.last())
  assert.equal(f.count('hush'), hushes)
  await f.play()
  assert.equal(f.last(), 'Here is a long sentence about the export.')
  await f.hear('Hair is')
  assert.deepEqual(f.heard(), ['unclear', 'echo', 'echo'])
  assert.equal(f.sent.length, 0)
})

test('a new conversation says what the last one could not confirm, and ending one withdraws the rest', async () => {
  const f = await start([{ text: 'Cancel the export', sent: false }, { text: 'What next?' }])
  assert.match(f.last(), /"Cancel the export" did not reach Astra.*"What next\?" may not have reached Astra/)
  await f.talk.stop()
  assert.equal(f.chief.expired, 1)
  await f.hear('Delete everything in the archive')
  assert.equal(f.sent.length, 0)
})

test('a bare or misheard stop pauses the reading, asks aloud and cancels nothing', async () => {
  for (const word of ['Stop.', 'Job.', 'Stock', 'Cancel that.', 'Yes.', 'Stop the worker.', 'Okay, please just stop all the work right now.', 'No, no, wait, stop it.']) {
    const f = await start()
    await f.reply('The worker is changing the export. It should finish soon.')
    await f.hear(word)
    assert.equal(f.sent.length, 0, word)
    assert.deepEqual(f.heard(), ['unclear'])
    assert.match(f.last(), /^I heard ".*I only stopped reading\. I have not cancelled or changed any work\./)
    await f.play()
    // Nothing else is read until the owner answers, even a new result.
    await f.reply('The worker finished.')
    assert.match(f.last(), /^I heard/)
    if (word === 'Stop.') {
      await f.hear('Go on, please.')
      assert.equal(f.last(), 'The worker is changing the export.')
      assert.equal(f.sent.length, 0)
    } else if (word === 'Job.') {
      await f.hear('Cancel the export work.')
      assert.deepEqual(f.sent.map((s) => s.text), ['Cancel the export work.'])
    } else {
      await f.hear('Stop reading.')
      assert.equal(f.sent.length, 0)
      assert.equal(f.last(), 'The worker finished.')
    }
  }
  const f = await start()
  await f.hear('Stop.')
  assert.equal(f.sent.length, 0)
  assert.match(f.last(), /^I heard "Stop"\. I have not cancelled/)
  await quiet(f)
  await f.hear('Yes.') // an answer to a question that was not being read aloud
  assert.deepEqual(f.sent.map((s) => s.text), ['Yes.'])
})

test('short questions get through the reading, but never as an echo of it', async () => {
  for (const text of ["What's the evidence?", 'Why?', 'Which tests?', 'Is it verified?']) {
    const f = await start()
    await f.reply('The evidence is the tracker record. Nothing else changed.')
    await f.hear(text)
    assert.deepEqual(f.sent, [{ text, id: f.sent[0]?.id, cut: 'The evidence is the tracker record.' }])
  }
  const f = await start()
  await f.reply('What changed is the export. Should I check who asked?')
  for (const fragment of ['What change', 'Who asked?']) {
    f.talk.hear({ speech: true })
    f.talk.hear({ at: f.events.length, text: fragment })
    await settle()
    if (f.last().startsWith('I heard')) await f.play()
    await f.hear('Go on.')
    await f.play()
  }
  assert.equal(f.sent.length, 0)
})

test('a longer request to stop the reading stays with the reading, also when nothing is being read', async () => {
  for (const text of ['Stop the reading right now.', 'Okay, please stop talking for a minute.', 'Can you stop the briefing, please?'])
    for (const reading of [true, false]) {
      const f = await start()
      if (reading) await f.reply('The worker is changing the export. It should finish soon.')
      await f.hear(text)
      assert.deepEqual([f.sent.length, f.heard()], [0, ['playback']], text)
    }
  const f = await start()
  await f.hear('Stop reading and cancel the export work.')
  assert.equal(f.sent.length, 1)
})

test('a late reply is introduced as such, and worker results are not', async () => {
  const f = await start()
  await f.hear('Why did the export fail?')
  f.chief.status = 'running'
  await f.reply('It failed on dates.', 'first')
  assert.notEqual(f.last(), 'It failed on dates.') // still being written
  f.messages.push({ id: 'typed', role: 'user', text: 'What about the import?', at: '' })
  await f.reply('The import is fine.', 'second')
  assert.equal(f.last(), 'About your earlier message, Why did the export fail?. It failed on dates.')
  await f.play()
  f.chief.status = 'idle'
  f.talk.poll()
  await settle()
  assert.equal(f.last(), 'The import is fine.')
  await f.play()
  f.messages.push({ id: 'event', role: 'system', text: 'Worker activity received', at: '' })
  await f.reply('The fix is verified.')
  assert.equal(f.last(), 'The fix is verified.')
  await f.play()
  // A finished reply is not held back because the next update has already started a new turn.
  f.chief.status = 'running'
  f.messages.push({ id: 'done', role: 'assistant', text: 'All closed.', at: '' }, { id: 'event2', role: 'system', text: 'Update', at: '' })
  f.talk.poll()
  await settle()
  assert.equal(f.last(), 'All closed.')
})

test('a spoken briefing request uses the briefing capture, not a message', async () => {
  const f = await start()
  for (const text of ['Give me a briefing.', 'Brief me', 'Please read me the briefing.', 'Briefing.']) await f.hear(text)
  assert.equal(f.chief.briefings.length, 4)
  assert.equal(f.sent.length, 0)
  assert.match(f.last(), /nothing new/)
  await f.play()
  await f.hear('Give me a briefing on why the export failed')
  assert.equal(f.sent.length, 1)
})

test('replies are read as plain sentences', () => {
  assert.deepEqual(
    sentences('## Result\n- **Fixed** in [the export](https://x.test/a). See https://x.test.\n```\nrm -rf x\n```\n[[slnc 9000]] Done.'),
    ['Result', 'Fixed in the export.', 'See link on screen', 'There is code here, shown on screen.', 'slnc 9000 Done.'],
  )
})
