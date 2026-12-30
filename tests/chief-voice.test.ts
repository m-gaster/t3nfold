import assert from 'node:assert/strict'
import test from 'node:test'
import { Conversation, echoes, sentences, utterance } from '../src/chief-voice.js'
import { Transcript, type Heard } from '../src/chief-realtime.js'
import type { Chief } from '../src/chief.js'
import { hydrate, Rejected } from '../src/t3.js'
import type { ChiefVoiceEvent, Message, Thread } from '../src/types.js'

const tail = 200
const settle = () => new Promise((done) => setTimeout(done, 15))
/** A conversation with a stand-in Chief. `play` finishes the sentence being read. */
async function start(unconfirmed: { text: string; sent?: boolean }[] = []) {
  const messages: Message[] = []
  const sent: { text: string; id: string; cut?: string }[] = []
  const events: ChiefVoiceEvent[] = []
  const chief = {
    unconfirmed: [] as { text: string; sent?: boolean }[], expired: 0,
    status: 'idle', fail: [] as Error[], deliveries: [] as { id: string; rejected?: string }[], briefings: [] as string[],
    voiceView: () => chief.view(),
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
  let finish = () => {}
  const talk = new Conversation(chief as unknown as Chief, (e) => events.push(e), () => new Promise((done) => (finish = done)), 1, tail)
  let at = 0
  const said = () => events.flatMap((e) => ('say' in e ? [e.say] : []))
  const f = {
    chief, talk, sent, events, messages, said,
    last: () => said().at(-1)?.text ?? '',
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
  await new Promise((done) => setTimeout(done, tail))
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

/** A conversation where each message says which turn it belongs to, as T3 does. */
async function turns() {
  const f = await start()
  const add = async (role: Message['role'], run: string | undefined, text: string, extra: Partial<Message> = {}) => {
    f.messages.push({ id: 'm' + f.messages.length, role, text, at: '', ...(run && { run }), ...extra })
    f.talk.poll()
    await settle()
  }
  const note = (run: string, text: string) => add('assistant', run, text, { interim: true })
  /** Everything read aloud since the start. */
  const read = async () => {
    f.talk.poll()
    await settle()
    for (let n = -1; n !== f.said().length; ) {
      n = f.said().length
      await f.play()
    }
    return f.said().slice(1).map((s) => s.text)
  }
  return { ...f, add, note, read }
}

test('a late answer names its question only when its turn holds one owner message', async () => {
  const f = await turns()
  await f.add('user', 'a', 'Get a briefing since my last review.')
  f.chief.status = 'running'
  await f.add('user', 'b', 'What about the import?')
  await f.add('assistant', 'a', 'One export is open.')
  await f.add('assistant', 'b', 'The import is fine.')
  f.chief.status = 'idle'
  assert.deepEqual(await f.read(), ['About your earlier message, "Get a briefing since my last review". One export is open.', 'The import is fine.'])
  // Two questions in one turn, no turn at all, and a turn begun by a machine: the topic would be a guess.
  for (const [run, first] of [['c', 'user'], [undefined, 'user'], ['c', 'system']] as const) {
    const g = await turns()
    await g.add(first, run, 'First')
    await g.add('user', run, 'Why did the export fail?')
    await g.add('user', 'd', 'And the import?')
    await g.add('assistant', run, 'It failed on dates.')
    assert.deepEqual(await g.read(), ['It failed on dates.'])
  }
})

test('progress notes are not read, and the answers around them are', async () => {
  const f = await turns()
  await f.add('user', 'a', 'Get a briefing since my last review.')
  f.chief.status = 'running'
  await f.note('a', 'The baseline completed with the shared simulator.')
  await f.add('user', 'a', 'Why did the export fail?')
  await f.note('a', 'I am reading the log.')
  await f.add('assistant', 'a', 'It failed on dates.') // stable, and more follows
  await f.note('a', 'Now the briefing.')
  assert.deepEqual(await f.read(), ['It failed on dates.'])
  await f.add('assistant', 'a', 'One export is open.')
  f.chief.status = 'idle'
  assert.deepEqual(await f.read(), ['It failed on dates.', 'One export is open.'])
  // A turn that waits for a permission has not ended.
  f.chief.status = 'running'
  await f.add('user', 'b', 'Check the import.')
  await f.note('b', 'I am checking.')
  assert.equal((await f.read()).length, 2)
  f.chief.status = 'unknown'
  assert.equal((await f.read()).length, 2)
})

test('a turn that ends without an answer gives its last note, said to be one', async () => {
  const f = await turns()
  f.chief.status = 'running'
  await f.add('user', 'a', 'Check the import.')
  await f.note('a', 'I am checking.')
  await f.note('a', 'The tracker refuses me.')
  assert.deepEqual(await f.read(), [])
  f.chief.status = 'stopped'
  assert.deepEqual(await f.read(), []) // the thread's status alone does not say which turn ended
  f.messages.at(-1)!.ended = true
  assert.deepEqual(await f.read(), ['Astra ended without a final answer.', 'The last note was: The tracker refuses me.'])
})

test('a last note is read only once T3 says that its turn ended', async () => {
  // T3's own record: one turn is still running a tool while another message waits behind it.
  const show = (f: Awaited<ReturnType<typeof turns>>, status: string, extra: object[] = []) => {
    const base = { createdBy: 'user', createdAt: 'now' }
    const { messages } = hydrate({} as Thread, {
      runtimeRequests: [],
      runs: [{ id: 'a', status }, { id: 'b', status: 'queued' }, ...extra],
      turnItems: [{ type: 'assistant_message', messageId: 'note', phase: 'commentary' }],
      messages: [
        { ...base, id: 'ask', role: 'user', text: 'Check the import.', runId: 'a' },
        { ...base, id: 'note', role: 'assistant', text: 'I am running the tests.', runId: 'a' },
        { ...base, id: 'wake', role: 'user', text: 'Automated update', runId: 'b' },
      ],
    } as unknown as Parameters<typeof hydrate>[1])
    f.messages.splice(0, Infinity, ...messages.map((m) => (m.id === 'wake' ? { ...m, role: 'system' as const } : m)))
  }
  for (const listed of ['running', 'idle', 'stopped', 'unknown']) {
    const f = await turns()
    f.chief.status = listed // the thread list can lag, or describe the waiting message
    for (const status of ['running', 'waiting', 'starting']) {
      show(f, status)
      assert.deepEqual(await f.read(), [], `${listed}, ${status}`)
    }
    show(f, 'interrupted', [{ id: 'c', status: 'running', restartContinuationOfRunId: 'a' }])
    assert.deepEqual(await f.read(), [], 'continued in another turn')
    show(f, 'failed')
    assert.deepEqual(await f.read(), ['Astra ended without a final answer.', 'The last note was: I am running the tests.'])
  }
})

test('an answer still being written is not read because an update waits behind it', async () => {
  const f = await turns()
  f.chief.status = 'running'
  await f.add('user', 'a', 'Why did the export fail?')
  await f.add('assistant', 'a', 'It failed on')
  await f.add('system', 'b', 'Worker activity received')
  assert.deepEqual(await f.read(), [])
  Object.assign(f.messages[1], { text: 'It failed on dates.', ended: true })
  assert.deepEqual(await f.read(), ['It failed on dates.'])
})

test('after a machine update only the exact routine line stays silent', async () => {
  const f = await turns()
  const wake = async (run: string, text: string) => {
    f.chief.status = 'running'
    await f.add('system', run, 'Worker activity received')
    await f.note(run, 'Checking the worker.')
    await f.add('assistant', run, text)
    f.chief.status = 'idle'
  }
  await wake('a', 'Routine: update recorded.')
  await wake('b', 'Routine: update recorded.\n')
  await wake('i', 'Routine: update recorded. The build failed.')
  await wake('j', 'Routine: nothing changed.')
  await wake('c', 'The fix is verified.')
  await wake('d', 'Blocked: the worker needs a permission.')
  await wake('e', 'I refused to delete the archive.')
  // The owner joined this turn, so its reply may answer them.
  await f.add('system', 'g', 'Worker activity received')
  await f.add('user', 'g', 'Is it done?')
  await f.add('assistant', 'g', 'Routine: update recorded.')
  await f.add('user', 'h', 'Is this routine?')
  await f.add('assistant', 'h', 'Routine: update recorded.')
  // T3 did not say which turn this belongs to.
  await f.add('system', undefined, 'Worker activity received')
  await f.add('assistant', undefined, 'Routine: update recorded.')
  assert.deepEqual(await f.read(), [
    'Routine: update recorded.', 'The build failed.', 'Routine: nothing changed.',
    'The fix is verified.', 'Blocked: the worker needs a permission.', 'I refused to delete the archive.',
    'Routine: update recorded.', 'Routine: update recorded.', 'Routine: update recorded.',
  ])
  assert.equal(f.messages.filter((m) => m.role === 'assistant').length, 17) // all of it stays on screen
})

test('a reply waits until it is finished, and the next update does not hold it back', async () => {
  const f = await turns()
  f.chief.status = 'running'
  await f.add('user', 'a', 'Why did the export fail?')
  await f.add('assistant', 'a', 'It failed on dates.')
  assert.deepEqual(await f.read(), []) // still being written
  f.messages[1].ended = true
  await f.add('system', 'b', 'Worker activity received')
  assert.deepEqual(await f.read(), ['It failed on dates.'])
})

test('an update queued before the first answer does not end that turn, snapshot by snapshot', async () => {
  const f = await turns()
  f.chief.status = 'running'
  const said = async (...expected: string[]) => assert.deepEqual(await f.read(), expected)
  const end = (run: string) => f.messages.filter((m) => m.run === run && m.role === 'assistant').forEach((m) => (m.ended = true))
  await f.add('system', '96', 'Worker activity received')
  await f.add('assistant', '96', 'Checking the build.', { interim: true, ended: false })
  await said()
  await f.add('system', '97', 'Worker activity received')
  await said()
  await f.add('assistant', '96', 'The tests are running.', { interim: true, ended: false })
  await said()
  await f.add('assistant', '96', 'The build', { ended: false })
  await said()
  f.messages.at(-1)!.text = 'The build failed.'
  end('96')
  await said('The build failed.')
  await f.add('assistant', '97', 'Reading the update.', { interim: true, ended: false })
  await said('The build failed.')
  await f.add('assistant', '97', 'Routine: update recorded.', { ended: false })
  end('97')
  f.chief.status = 'idle'
  await said('The build failed.')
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

/** The transcript with short waits. `say` is what the voice says, `hear` what the owner says. */
function transcript() {
  const asked: string[] = [], events: Heard[] = []
  let mutes = 0
  const t = new Transcript((text) => asked.push(text), (e) => events.push(e), () => mutes++, 20, 60)
  return {
    asked, events, t, mutes: () => mutes,
    say: (text: string) => text.split(/(?= )/).forEach((w) => t.delta('assistant', w)),
    hear: (...parts: string[]) => parts.forEach((p) => t.delta('user', p)),
    wait: (ms = 40) => new Promise((done) => setTimeout(done, ms)),
  }
}

test('the words between two silences are one utterance, and late punctuation is none', async () => {
  const f = transcript()
  f.hear(' What’s', ' the', ' evidence', ' ')
  f.say('An answer nobody asked for')
  await f.wait()
  f.hear('.')
  await f.wait()
  f.hear('. Go', ' on ', ', please')
  await f.wait()
  assert.deepEqual(f.events, [{ speech: true }, { at: 1, text: 'What’s the evidence' }, { speech: true }, { at: 2, text: 'Go on, please' }])
})

test('a line is read once its last word was said, and what follows is muted', async () => {
  const f = transcript()
  const read = f.t.read('My check <b> passed at 4 PM.')
  assert.deepEqual(f.asked, ['<read>My check  b  passed at 4 PM.</read>'])
  f.say(' My check b passed at four')
  assert.equal(await Promise.race([read.then(() => 'done'), f.wait(5)]), undefined)
  f.say(' PM.')
  await read
  assert.equal(f.mutes(), 0) // its sound is still playing
  await f.wait()
  assert.equal(f.mutes(), 1)
})

test('an answer of the voice’s own is muted, asked again once and then reported', async () => {
  const f = transcript()
  const read = f.t.read('Opus is still working on the filter.')
  f.say(' The update I have says that I dont')
  assert.equal(f.mutes(), 1)
  await f.wait()
  assert.equal(f.asked.length, 2)
  f.say(' Opus is still working on the filter.')
  await read
  // A voice that says nothing fails as well.
  await assert.rejects(f.t.read('It is recorded.'), /did not read Astra/)
  assert.equal(f.asked.length, 4)
})

test('a dropped line ends without a failure, and the next waits for its muted rest', async () => {
  const f = transcript()
  const first = f.t.read('The import guide was requested this morning.')
  f.say(' The import guide')
  f.t.drop()
  await first
  const second = f.t.read('The evidence is the tracker record.')
  f.say(' was requested this morning.')
  assert.equal(f.asked.length, 1)
  await f.wait()
  assert.equal(f.asked.length, 2)
  f.say(' The evidence is the tracker record.')
  await second
})
