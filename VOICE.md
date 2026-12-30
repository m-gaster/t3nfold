# Talking with Astra (t3nfold-o1u.16)

**Goal.** Hold the same ongoing Astra conversation without looking at the screen: hear a briefing, interrupt for evidence, delegate, hear the verified outcome, then continue in text.

## Design

Speech is another way into and out of the one persistent conversation. There is no second model and no second history. The microphone goes to a local recognizer, the recognized words go to Astra through the service's normal owner delivery, and Astra's finished replies are read aloud by macOS.

```
browser microphone ─ 16 kHz audio ─▶ service ─▶ recognizer process ─ words ─▶ Chief ─▶ Astra in T3
browser playback   ◀─ one sentence at a time ─ macOS `say -o` ◀─ finished replies ◀─ Chief
```

**Talk with Codex** stays as it is: a separate, private discussion of one task through OpenAI. It is not used here because its voice model would stand between the owner and Astra, and its audio leaves the machine.

### Spoken words carry no authority

A voice in the room, a replayed reply or a recognition error can all look like the owner speaking. In our own test, "Stop." was recognized as "Job." and "Stock." So speech tells Astra what the owner wants, and typed messages or buttons decide what is allowed.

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

- The service gives each voice session a random ID. An utterance's ID is a UUID derived from the session ID and the position of its first audio sample. The same stretch of audio always has the same ID, however often it is reported.
- Audio chunks are numbered. A repeated chunk is ignored and a gap ends the session, so positions stay true.
- The ID is Astra's command ID. A repeated final or a retry after a lost acknowledgement resolves to one message. If a repeated final has different words, the first is kept.
- A failed delivery is tried three times with the same ID while the conversation lasts. After that, or when the session or the process ends, it is withdrawn for good. The service checks T3 once more, then says whether the message did not arrive or could not be confirmed. The next session begins with anything still unreported, and the page shows it.

### Interruption, echo and late replies

- Speech pauses playback at once, before recognition. If it was noise or an echo, playback resumes from the interrupted sentence. If it was real, the rest of that reply is dropped and Astra is told which sentence was interrupted.
- The browser's echo cancellation is on. As a second check, words are ignored when at least 70% of their word pairs were just read aloud, including "stop" and "do not". Once an echo has been noticed, short fragments are ignored too, and playback stops only when real words are recognized. Until then a short fragment gets one spoken question. A short question that opens like the sentence being read counts as a possible echo.
- Nothing is read aloud while the owner speaks or a message is being delivered.
- "Give me a briefing", "brief me" and close variants run the existing **Get briefing** capture, also when said over a reading, where other phrases of up to three words are asked about. Hearing it does not mark anything reviewed.
- "Go on" resumes a reading that was interrupted. With nothing interrupted it is an ordinary message to Astra. "Continue" alone is then asked about.
- **An echo comes first.** Four or more words that match the reading are ignored whatever they say. After the first echo, so are up to three words said over a reading or within a second of it, including "brief me" and "go on". Only a short question or stop that does not match the reading still gets through. Wait for silence, or say it in four words or more, such as "Give me a briefing".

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

### Dependencies

| Part | Choice | Notes |
| --- | --- | --- |
| Recognition | `sherpa-onnx-node` 2.0.4, pinned (Apache-2.0) | prebuilt, 35 MB on this Mac. Runs in its own process, so a native crash cannot stop the service |
| Speech model | NVIDIA Parakeet TDT 0.6B v2, int8 (CC-BY-4.0), 482 MB download | English only. `npm run speech:models` fetches it and checks its SHA-256. `T3NFOLD_ASR_MODEL` names another folder with the same file names |
| Speech detection | Silero VAD, 0.6 MB | `T3NFOLD_VAD_MODEL` names another file |
| Reading aloud | macOS `say`, written to a file | `T3NFOLD_VOICE` names an installed voice |

Nothing is read from inside T3 Code or any other app. Audio is not kept. The recognized words are stored with the conversation and go to Astra's model provider through T3.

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
- If the service, the recognizer or the microphone fails, the page turns the microphone off, plays three falling tones and shows why. The tones need the page to stay open and do not say what failed. A recognizer that hangs without stopping is not noticed.
- After a crash, words recognized in the moment before they were saved are known to the open page alone.
- A pause of 0.7 s ends an utterance, so a hesitant instruction can arrive as two messages.
- Astra's own shell in T3 is outside these controls, as before.

## Evidence before building

- Commit 5dbc765 studied audio files only. Its interruption was done by the stand-in, it had no echo path, it never reached `/api/chief`, each final got a fresh ID, and it used private files inside T3 Code. None of that is reused as evidence here.
- On this Mac (arm64, 2026-12-30) with six invented phrases from `say`: model load 4.2 s, about 860 MB of memory, 40–430 ms to recognize each phrase. The sentences were transcribed correctly.
- The detector starts late and clips the first sound. A 0.25 s minimum lost "Stop." altogether. With a 0.1 s minimum and 0.2 s of earlier audio added, Samantha's "Stop." is right and Daniel's becomes "Stock." Pausing playback therefore does not depend on the words.

## Evidence after building

Build and test from this directory:

```sh
npm ci && npx playwright install chromium && npm run speech:models   # once, 482 MB
npm test
npm run build && node --experimental-sqlite tests/chief-voice-browser.mjs   # about 5 minutes
```

`RELAY_TEST_PORT` changes the test's port (4195) independently of the live service, `ECHO=0.15` sets the loop volume (0.5 by default) and `RELAY_SHOTS=<folder>` keeps screenshots.

The browser test runs the real page, service, recognizer, `say`, command socket and Beads. T3 and what Astra and the worker say are scripted, so it does not show how the real Astra follows the guide. The microphone is synthetic, and the page's audio output is replaced by a node that can feed it, so nothing is recorded or played.

- With the current rules, full runs passed on 2026-12-30 at loop volumes 0.15, 0.5 and 1. Each kills the recognizer once, and the service once during a delivery. They include a progress note and the exact routine line, which stay silent, and that line with a failure after it, which is read. Interleaved, late and ambiguous turns are covered by `tests/chief-voice.test.ts` with invented messages.
- In an early run the feedback loop made the reading interrupt itself without end: the pause cut each echo down to an unrecognizable fragment. The rules above come from that run.
- The synthetic loop bypasses the browser's own echo cancellation. Real speakers, a real microphone, room noise and other voices are untested.
