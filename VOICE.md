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
| Raises the generation, so earlier plans must be rechecked | yes | yes |
| Can start the Astra conversation | yes | no |

- Spoken delegation works when an earlier typed message or the standing instructions already cover it. Astra cites those. Otherwise Astra asks for a typed message.
- `follow`, `redirect`, `verify` and `stop` inside an assignment need no citation today, so they work by voice unchanged.
- The older Focus supervisor also accepts a quote from a user message in a T3 thread as the owner's request. Spoken messages carry the existing `automatic/` mark, so that path refuses them too.

### Identity and delivery

- The service gives each voice session a random ID. An utterance's ID is a UUID derived from the session ID and the position of its first audio sample. The same stretch of audio always has the same ID, however often it is reported.
- Audio chunks are numbered. A repeated chunk is ignored and a gap ends the session, so positions stay true.
- The ID is Astra's command ID. A repeated final, a retry after a lost acknowledgement and a restart all resolve to one message. If a repeated final has different words, the first is kept.
- A failed delivery is retried with the same ID, then reported aloud: either T3 has not confirmed it and the service keeps trying, or it was not received and must be said again.

### Interruption, echo and late replies

- Speech pauses playback at once, before recognition. If the speech turns out to be nothing or an echo, playback resumes from the interrupted sentence. If it was real, the rest of that reply is dropped and Astra is told which sentence was interrupted.
- The browser's echo cancellation is on. As a second check, an utterance of four or more words is ignored when at least 70% of its word pairs were just read aloud. Short utterances and those opening with a refusal ("stop", "don't") always go through. After one echo in a session, playback stops only once real words are recognized, so a reply cannot keep interrupting itself.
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

Nothing is read from inside T3 Code or any other app. Audio is not kept. The recognized words are stored like any Astra message.

## Held for review

These would change authority, so they are not built.

1. Let a spoken message support `pause`. It only narrows what Astra may do, but it also creates a hold that then needs a typed message to lift. Today a spoken "cancel that" stops the running worker, and later dispatches need a fresh recheck, but the issue stays open.
2. Let speech authorize new objectives, for example after Astra reads the instruction back and the owner confirms it. A readback would catch recognition errors but would not show who is speaking.

## Evidence before building

- Commit 5dbc765 studied audio files only. Its interruption was done by the stand-in, it had no echo path, it never reached `/api/chief`, each final got a fresh ID, and it used private files inside T3 Code. None of that is reused as evidence here.
- On this Mac (arm64, 2026-12-30) with six invented phrases from `say`: model load 4.2 s, about 860 MB of memory, 40–430 ms to recognize each phrase. The sentences were transcribed correctly.
- The detector starts late and clips the first sound. A 0.25 s minimum lost "Stop." altogether. With a 0.1 s minimum and 0.2 s of earlier audio added, Samantha's "Stop." is right and Daniel's becomes "Stock." Pausing playback therefore does not depend on the words.
