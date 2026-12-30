# Talking with Astra (t3nfold-o1u.16)

**Goal.** Hold the same ongoing Astra conversation without looking at the screen: hear a briefing, interrupt for evidence, delegate, hear the verified outcome, then continue in text.

## Design

Speech is another way into and out of the one persistent conversation. OpenAI's realtime voice model hears the owner and reads Astra's replies, through the owner's Codex sign-in and without an API key. It is the ears and the mouth only. Its transcript of the owner goes to Astra through the service's normal owner delivery, and Astra's finished replies are given to it to read. There is no second history.

```
browser microphone ─ WebRTC ─▶ OpenAI ─ transcript ─▶ Codex app server ─▶ service ─▶ Chief ─▶ Astra in T3
browser playback   ◀─ WebRTC ─ OpenAI ◀─ appendSpeech, one sentence at a time ◀─ service ◀─ finished replies
```

One realtime session stays open for the whole conversation. The page posts a WebRTC offer to `/api/chief/voice` and the answer comes back on that response, which lasts as long as the conversation. The page posts once more when it is connected. Ending the conversation or closing the page stops Codex. `src/chief-realtime.ts` holds the Codex side, `src/chief-voice.ts` the rules below and `web/chief-voice.ts` the browser side.

**Talk with Codex** is a separate, private discussion of one task, in which the voice model itself answers.

### The voice model does not answer

Codex offers no setting that turns the model's own answers off, so four things stand in the way.

1. Its instructions are to stay silent when the owner speaks and to read only text marked for reading.
2. The page plays its sound only from the start of a reading until 1.8 s after the last word. Anything it says at another time is not heard.
3. During a reading, what it says is compared with the sentence. If most of its words are not in the sentence, the sound stops and the sentence is tried once more. After a second failure the conversation ends with the alarm, and the reply is on screen.
4. It hands most of what it hears to a full Codex agent. That turn is interrupted as it starts, in a read-only thread without connected apps, MCP servers or a working directory. Its output is never spoken.

Nothing the voice model says is sent to Astra or stored.

### Spoken words carry no authority

A voice in the room, a replayed reply or a recognition error can all look like the owner speaking. In a test of the earlier local recognizer, "Stop." became "Job." and "Stock." So speech tells Astra what the owner wants, and typed messages or buttons decide what is allowed.

| | Typed | Spoken |
| --- | --- | --- |
| Recorded as | `instruction` | `spoken` |
| Can be cited as `owner` for create, enroll, assign, instruct, pause, resume, proceed | yes | refused |
| Can answer or withdraw an ask, or end an irreversible review | yes | refused |
| **Approve** for an always-ask rule | button only | no route |
| Raises the generation, which makes earlier checks and unsent work stale | yes | no |
| Can cancel named work (`cancel`) | yes | yes |
| Can start the Astra conversation | yes | no |

- **Delegation.** Spoken "start X" works when a typed message asked for X, and the assignment cites that message. Once the owner has spoken since the work was taken on, assign, `follow` and `redirect` all need a cited typed message that covers that issue: one it was taken on under, one that answers a question about it, or one that shares a word with its title. New issues need the last kind. Work taken on under the standing instructions before the speech can go on under them. Otherwise `global` is refused. An unrelated typed message such as "Thanks" does not lift this for work already taken on.
- **No spoken scope.** The text of a new issue, assignment, `follow` or `redirect` is refused if it contains a word that was spoken but appears in no cited typed message, nor in the issue, its earlier assignments or its latest check. So "also delete the archive" cannot ride along on a correction.
- **Checks.** Asking a question changes nothing, so a passing check and an unsent stop stay valid. Changed work does need a new check: a correction starts a new worker run, and new criteria no longer match the receipt.
- **Attribution.** The words, their `spoken` kind and the mark that keeps T3 history from being read as typed are saved in one transaction before anything is sent. `read` shows the author as `owner, spoken`. `status` and a replacement conversation list recent speech as context, with whether it was delivered. The older Focus supervisor, which accepts quotes from user messages, skips it.

### Stopping the reading is not cancelling work

| | What changes | Beads | Allowed by | Undone by |
| --- | --- | --- | --- | --- |
| Stop reading | playback only | – | speech | "go on" |
| `cancel` named work | t3nfold sends no more work for the issue. Running workers continue until stopped | unchanged, so the issue still looks open there | speech or typing that names it | a typed message asking for the work |
| `pause` | as above, and the issue is set to deferred | deferred | typing only | a typed message asking to resume |
| `stop` a worker | ends that one run and holds nothing | unchanged | after speech: a cancelled or paused issue, or a safety stop | new work or a follow-up |

- Up to three words said over the reading reach Astra only as a question, such as "What's the evidence?". Otherwise the reading pauses and the owner hears what was recognized, that no work was cancelled, and how to go on. "Go on" and "stop reading" are handled by the service. A stop of any length that names no work, such as "please just stop all the work now", gets the same question, also in silence. "Stop the reading right now" only stops the reading.
- `cancel` needs an owner message that names the issue by at least one word of its title. A spoken one must be a plain order in which every word fits, such as "Please cancel the import guide work now." A leading "no", negations, conditions, questions, second instructions and unknown words are refused, and so are words that fit two open objectives. The name must be more than what the task does: "Cancel the update" does not name "Update the import guide". "Stop", "drop" and similar verbs need a word like "work" or "worker" as well, because "drop the export column" can be the task itself. After a refusal nothing changes, the worker keeps running and Astra asks. A cancellation withdraws unsent work and refuses assign, follow, redirect and close until a typed message sent afterwards asks for the work. This lives in SQLite, so it survives restarts. Beads is unchanged.
- Once the owner has spoken since the work was taken on, `stop` is refused unless the issue was cancelled or paused. Astra can still stop a worker for a problem it found itself, with a reason and evidence that do not quote speech. That is recorded as a safety stop, not as the owner's request.
- Astra then stops the listed workers. `stop` returns the status T3 shows, so Astra can say either that work stopped or that a stop was requested and is not confirmed.

### Identity and delivery

- The service gives each voice session a random ID. An utterance's ID is a UUID derived from the session ID and the utterance's number in it.
- An utterance ends when no new words have arrived for 1.2 s. The service does not use OpenAI's own turn ends, because they come only when the other side speaks.
- The ID is Astra's command ID. A repeated final or a retry after a lost acknowledgement resolves to one message. If a repeated final has different words, the first is kept.
- A failed delivery is tried three times with the same ID while the conversation lasts. After that, or when the session or the process ends, it is withdrawn for good. The service checks T3 once more, then says whether the message did not arrive or could not be confirmed. The next session begins with anything still unreported, and the page shows it.

### Interruption, echo and late replies

- The first recognized word of the owner pauses playback. If it was an echo, playback resumes from the interrupted sentence. If it was real, the rest of that reply is dropped and Astra is told which sentence was interrupted. The voice model cannot be stopped in the middle of a sentence, so the page mutes it and the next reading waits until it has finished.
- The browser's echo cancellation is on. As a second check, words are ignored when at least 70% of their word pairs were just read aloud, including "stop" and "do not". Once an echo has been noticed, short fragments are ignored too, and playback stops only when real words are recognized. Until then a short fragment gets one spoken question. A short question that opens like the sentence being read counts as a possible echo.
- Nothing is read aloud while the owner speaks or a message is being delivered.
- "Give me a briefing", "brief me" and close variants run the existing **Get briefing** capture, also when said over a reading, where other phrases of up to three words are asked about. Hearing it does not mark anything reviewed.
- "Go on" resumes a reading that was interrupted. With nothing interrupted it is an ordinary message to Astra. "Continue" alone is then asked about.
- **An echo comes first.** Four or more words that match the reading are ignored whatever they say. After the first echo, so are up to three words said over a reading or within 2.5 seconds of it, including "brief me" and "go on". Only a short question or stop that does not match the reading still gets through. Wait for silence, or say it in four words or more, such as "Give me a briefing".

### What is read aloud

T3 records which turn each message belongs to and whether Astra sent it as a progress note or an answer. The service uses that instead of guessing from the order. Everything stays on screen. A turn is over only when T3 records it as completed, failed, stopped or cancelled, and not carried on in another turn. A message waiting behind it does not end it.

| Message | Read aloud |
| --- | --- |
| Answer, or a message T3 did not label | yes, once finished |
| Progress note | no. If T3 records that a turn ended with nothing else, its last note is read and introduced as such |
| Exactly "Routine: update recorded.", in a turn T3 shows holds only machine updates | no |
| Any other reply to a machine update, such as a verified result, blocker or refusal, also after that line | yes |
| Urgent question or a request waiting in T3 | yes |

- Each machine update asks Astra to start with "Routine:" only when the reply holds no answer, verified result, failure, blocker, refusal or question, and then to send only that exact line. With any other wording or more text, or if the owner joined the turn or the turn is unknown, the whole reply is read.
- "About your earlier message" and its words introduce an answer only if its turn holds exactly one message, from the owner, and the owner has started another turn since. Otherwise the answer is read without a topic.

### Dependencies and privacy

- The `codex` command (tested with 0.180.0), signed in with a ChatGPT account. The realtime methods are experimental and may change on upgrade.
- While a conversation is open, the microphone audio and the sentences being read go to OpenAI. The time counts against the account's Codex allowance, also in silence. t3nfold keeps no audio. The recognized words are stored with the conversation and go to Astra's model provider through T3.

## Held for review

These would let speech do more, so they are not built.

1. Let a spoken message support `pause`, which defers the issue in Beads. `cancel` covers the need for now.
2. Let speech authorize new objectives, for example after Astra reads the instruction back and the owner confirms it. A readback would catch recognition errors but would not show who is speaking.

## Known limits

- **Title overlap.** Astra writes the title, and one shared word of four or more letters is enough. "Fix the export" therefore also covers an issue called "Delete the export". Words of three letters or fewer, such as CSV or API, do not count, so some valid titles are refused. The check stops accidents. Whether the message really covers the work is Astra's judgment, visible in the record.
- **Refused cancellations.** The rule for spoken cancellation prefers asking, so natural orders such as "Can you cancel the import guide?" are refused too. A task whose title means ending something in other words, such as "Disable reminders", can still be cancelled by "Cancel the reminders". Names are compared with a list of common task verbs, so a rarer one alone, such as "Cancel the migrate work", still counts. A typed cancellation only has to name the work, and its meaning is Astra's judgment.
- **Spoken words.** The scope check compares words, not meaning. It misses a paraphrase ("erase client records" for "delete the customer archive") and short words, and it refuses an innocent word that happened to be spoken first. It looks at the last 50 spoken messages.
- For work that does not exist yet, any later typed message ends the restriction on standing instructions.
- A safety stop rests on what Astra states. The service cannot tell whether the problem is real.
- Whether an update is routine is Astra's judgment. If it sends the exact line and leaves out a blocker, that reply tells the owner nothing.
- If T3 is restarted during a turn, the last note may be read just before T3 records that it carried the turn on.
- Something said only in a progress note is not read aloud if the same turn later gives an answer.
- Without echo cancellation, a real "stop" that matches the sentence being read is ignored, and speech mixed with an echo may be misheard. Use headphones there.
- If the service, Codex, the connection or the microphone fails, the page turns the microphone off, plays three falling tones and shows why. The tones need the page to stay open and do not say what failed. A session that stops hearing without closing is not noticed.
- After a crash, words recognized in the moment before they were saved are known to the open page alone.
- A pause of about 1.2 s ends an utterance, so a hesitant instruction can arrive as two messages.
- Playback goes on for about 1.7 s after the owner starts to speak, because it stops only when the first word has been recognized. A hidden rest of the interrupted sentence then delays the next reading.
- The check in step 3 compares words, not meaning. A dropped "not" or a changed number passes. The screen has the exact text. An answer of the model's own can be heard for up to five words, or until 1.8 s after a reading.
- The model speaks only while it receives audio. A microphone that sends nothing at all ends the conversation with the message that the reply was not read.
- OpenAI ends a session after about two hours. The page then plays the alarm, and **Talk** starts another.
- `T3NFOLD_VOICE` no longer has an effect.
- Astra's own shell in T3 is outside these controls, as before.

## Evidence

```sh
npm test
npm run build && node --experimental-sqlite tests/chief-voice-browser.mjs   # about 6 minutes, port 4195 or RELAY_TEST_PORT
```

The browser test runs the real page, service, command socket and Beads, and a WebRTC call to a second page. Codex, its voice model, T3, Astra and the worker are stand-ins, so it uses no account and shows nothing about how the real models behave. It passed on 2026-12-30. It covers the briefing, interruption, unclear stop, cancellation, an answer of the voice's own, an echo of every line, and the loss of Codex and of the service.

With codex-cli 0.180.0 on the same day, the page and service held conversations with the real voice model. The microphone was synthetic and T3 a stand-in.

- "What needs me today?", "What's the evidence?", "Stop.", "Go on." and "Hello Astra, are you there?" were recognized. The model gave no answer to any of them.
- Playback was silenced 1.4 to 1.7 s after "What's the evidence?" and "Stop." began. "Go on." read the interrupted sentence again.
- Recognized words reached the service's delivery 2.9 to 4 s after the owner began to speak.
- With shorter instructions and unmarked text, the model paraphrased a sentence and once answered for itself. With the present ones, eleven of eleven sentences were read as written in the one run that compared them.
- Codex accepted only realtime version v3 with this sign-in.

A real microphone, real speakers, echo between them, room noise and other voices are untested.
