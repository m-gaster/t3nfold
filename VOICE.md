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

- **Delegation.** Spoken "start X" works when a typed message asked for X, and the assignment cites that message. While the owner's last message was spoken, `global` alone cannot support create, enroll, assign, proceed or review. New issues also need a cited typed message that shares a word with their title, so spoken "also do Y" is refused by the service and Astra asks for it in writing.
- **Checks.** Asking a question changes nothing, so a passing check and an unsent stop stay valid. Changed work does need a new check: a correction starts a new worker run, and new criteria no longer match the receipt.
- **Attribution.** The words, their `spoken` kind and the mark that keeps T3 history from being read as typed are saved in one transaction before anything is sent. `read` shows the author as `owner, spoken`. `status` and a replacement conversation list recent speech as context, with whether it was delivered. The older Focus supervisor, which accepts quotes from user messages, skips it.

### Stopping the reading is not cancelling work

- Up to three words said over the reading never reach Astra. The reading pauses and the owner hears what was recognized, that no work was cancelled, and how to go on. "Go on" and "stop reading" are handled by the service. A bare "stop" or "cancel that" in silence is treated the same way.
- `cancel` needs an owner message that names the issue by at least one word of its title. It withdraws unsent work and refuses assign, follow, redirect and close until a typed message sent afterwards asks for the work. This lives in SQLite, so it survives restarts. Beads is unchanged.
- Astra then stops the listed workers. `stop` returns the status T3 shows, so Astra can say either that work stopped or that a stop was requested and is not confirmed.

### Identity and delivery

- The service gives each voice session a random ID. An utterance's ID is a UUID derived from the session ID and the position of its first audio sample. The same stretch of audio always has the same ID, however often it is reported.
- Audio chunks are numbered. A repeated chunk is ignored and a gap ends the session, so positions stay true.
- The ID is Astra's command ID. A repeated final or a retry after a lost acknowledgement resolves to one message. If a repeated final has different words, the first is kept.
- A failed delivery is tried three times with the same ID while the conversation lasts. After that, or when the session or the process ends, it is withdrawn for good. The service checks T3 once more, then says whether the message did not arrive or could not be confirmed. The next session begins with anything still unreported, and the page shows it.

### Interruption, echo and late replies

- Speech pauses playback at once, before recognition. If it was noise or an echo, playback resumes from the interrupted sentence. If it was real, the rest of that reply is dropped and Astra is told which sentence was interrupted.
- The browser's echo cancellation is on. As a second check, words are ignored when at least 70% of their word pairs were just read aloud, including "stop" and "do not". Once an echo has been noticed, short fragments are ignored too, and playback stops only when real words are recognized. Until then a short fragment gets one spoken question.
- Nothing is read aloud while the owner speaks or a message is being delivered.
- A reply that answers an earlier message, after a newer one was sent, is still read, introduced as "About your earlier message". A worker result is read as an update.
- "Give me a briefing" and close variants run the existing **Get briefing** capture. Hearing it does not mark anything reviewed.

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

- Whether a typed message covers the work is still Astra's judgment. The shared-word check is blunt: it refuses some valid titles and accepts "export" for any export work.
- `follow` and `redirect` need no citation, so speech can steer a running worker within its issue. Astra must refuse added scope there.
- After a voice session, new issues that no typed message names wait until the owner types again, even with standing instructions.
- Without echo cancellation, a real "stop" that matches the sentence being read is ignored, and speech mixed with an echo may be misheard. Use headphones there.
- If the service crashes, reading stops and only the open page says so. Words recognized in the moment before they were saved are known to that page alone.
- A pause of 0.7 s ends an utterance, so a hesitant instruction can arrive as two messages.
- Astra's own shell in T3 is outside these controls, as before.

## Evidence before building

- Commit 5dbc765 studied audio files only. Its interruption was done by the stand-in, it had no echo path, it never reached `/api/chief`, each final got a fresh ID, and it used private files inside T3 Code. None of that is reused as evidence here.
- On this Mac (arm64, 2026-12-30) with six invented phrases from `say`: model load 4.2 s, about 860 MB of memory, 40–430 ms to recognize each phrase. The sentences were transcribed correctly.
- The detector starts late and clips the first sound. A 0.25 s minimum lost "Stop." altogether. With a 0.1 s minimum and 0.2 s of earlier audio added, Samantha's "Stop." is right and Daniel's becomes "Stock." Pausing playback therefore does not depend on the words.

## Evidence after building

`tests/chief-voice-browser.mjs` runs the real page, service, recognizer, `say`, command socket and Beads. T3 and what Astra and the worker say are scripted, so it does not show how the real Astra follows the guide. The microphone is synthetic, and the page's audio output is replaced by a node that can feed it, so nothing is recorded or played.

- Six full runs passed on 2026-12-30, four of them with the final echo rules at loop volumes 0.15, 0.5 (twice) and 1. The last one also kills the service during a delivery.
- In an early run the feedback loop made the reading interrupt itself without end: the pause cut each echo down to an unrecognizable fragment. The rules above come from that run.
- The synthetic loop bypasses the browser's own echo cancellation. Real speakers, a real microphone, room noise and other voices are untested.
