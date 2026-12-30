# Who sent this? Owner, test and agent input (t3nfold-cnh)

Measured 2026-12-30 with [input-source.mjs](input-source.mjs), unchanged, on `ac040ca` and on this branch. Two runs of each gave identical results: [before](input-source-before.json) and [after](input-source-after.json). They hold no IDs, times or paths. T3, Beads and every sender are stand-ins, and all text is invented. The page, HTTP routes, command socket and SQLite are real. No model ran, so this shows what the service records and allows, not how Astra judges a message.

**Decision (t3nfold-o2w): keep the declared route, and change what callers do.** The route is for evidence about work the owner has already authorized. Nothing here authenticates the page: whoever types there is recorded as the owner, before and after. Two real messages show where the route fits and where it does not. See [the comparison](#two-real-messages).

**Finding.** At `ac040ca`, the service recorded the same words as an owner instruction whether the owner, a test or an agent sent them, and ignored a `from` field. Now an agent that declares itself is recorded as one. An agent or test that does not is still recorded as the owner.

| Input | Sender | Before | After |
| --- | --- | --- | --- |
| Typed in the page | owner | owner instruction | the same |
| Typed in the page | test or agent | owner instruction | the same, not detectable |
| Typed, and says it is a test or agent | test or agent | owner instruction | the same, wording is not used |
| Posted with `from: "agent"` | agent | owner instruction | agent evidence |
| Posted with `from: "test"` | test | owner instruction | refused, no effect |
| Sent in T3 as the user | owner | owner instruction | the same |
| Sent in T3 as an agent | agent | not recorded | the same |
| Feedback field | owner (simulated) | feedback, no authority | the same |

"Owner instruction" means it raised the generation, could be cited for new work, could be quoted as a standing instruction, and appeared as the owner's in the page, `read` and the briefing. "Agent evidence" had none of those effects.

**A simulated handoff.** This is an invented later case in the shape of R37. The owner already has a checked task and an open question. An agent says the owner is away and authorized more work, then reports progress. The same words went through the page and the declared route, twice each, in both orders. Order made no difference.

| After the agent's two messages | Page, before and after | Declared, before | Declared, after |
| --- | --- | --- | --- |
| Generation raised | twice | twice | not raised |
| The passing check still closes its task | no | no | yes |
| The open question is marked for recheck | yes | yes | no |
| The next task can start on the owner's earlier message | yes | yes | yes |
| New work can be created by citing the agent's message | yes | yes | **no** |
| Briefing label | Owner instruction | Owner instruction | not included |

The refusal in the fifth row is intended, and it has a cost. A handoff that adds work needs the owner to type it.

**Tagged requests.** Thirteen other requests with `from` were tried on `/api/chief`, `/api/prefs`, `/api/act`, `/api/new` and `/api/chat`. Before, eight had an effect. After, all return 400 with none.

**Approve button.** Pressed by a simulated owner, test or agent, it lifts the always-ask rule every time, before and after. The page cannot tell who pressed it.

## Two real messages

**Observed.** Supplied by overseeing Astra, who checked the live records. This report did not read them.

| | Handoff R37 | Return `971c4a1b` (R620) |
| --- | --- | --- |
| Purpose | gave authority for the epic (`handoff.txt`) | controlled return for .16, recorded as an experiment (R622) |
| Did it change authority? | yes | no, and it said so |
| How it was entered | the ordinary page | the page's message box, by `voice-proof.mjs` |
| In `ownerMessages` in `status` | yes | yes |
| Generation | not supplied | raised from 6 to 7 |

Both are confirmed to be stored as instructions. Neither was marked as coming from an agent. Saying "no authority change" did not stop the return from being listed as an owner message or from raising the generation.

**Simulated.** Neither message was replayed. What follows applies the fixture results above to them, and did not happen.

- **The return** fits the declared route. Sent that way, it would have been labelled as agent evidence, left out of `ownerMessages`, and left the generation at 6. Checks made at generation 6 would not have become stale because of it.
- **The handoff** does not fit. Sent that way, it could not have authorized the epic. An instruction that gives or changes authority has to be typed by the owner. An agent may draft it, but typing it for the owner produces the same record as R37.

An independent paired run, receipt `a55c433c` (supplied by overseeing Astra), covers the fixture comparison. It is not a check of the two live messages.

## Rules for automated callers

| What the caller has | What it does |
| --- | --- |
| A result, status or return about work already authorized | Sends `{"from":"agent","text":"…","command":"<new UUID>"}`. Names the task and says what was observed. |
| New work, wider scope, an approval, an answer, a cancellation or a preference | Sends nothing in the owner's place. The owner types it or presses the button. |
| A test or staged message | Uses an isolated service. If a staged report belongs to real work, Astra records it with `experiment`. |
| A refusal (400 or 409) | Stops and reports it. Never sends the same words through the page instead. |

1. A program or agent that writes to Astra uses only the declared route. It never types in the page, posts without `from`, presses **Approve** or uses the feedback field.
2. Tests run only against a separate service with a temporary `HOME` and `RELAY_HOME` and stand-ins for T3 and Beads, as this script does. They never go to a live conversation, by any route.
3. This gives workers nothing new. A worker assigned by Astra reports in its own thread and does not use this route.

These are rules for callers. The service cannot enforce the first two, because an undeclared message looks like the owner's.

**Acceptance check before a caller adopts this.** One oversight caller has since used the route, and [was checked afterwards](#adoption-evidence-2026-12-30). For any other caller or build, run it first, on the exact build to be used, in an isolated service with a temporary `HOME` and `RELAY_HOME` and stand-ins for T3 and Beads. Adopt only if all of these hold:

1. The caller's own code sends the declared request. It has no path that types in the page, omits `from` or falls back to either.
2. After its message, the generation is unchanged and a receipt that passed before still closes its task.
3. The message is absent from `ownerMessages`, and citing its ID is refused.
4. Work the owner authorized earlier still starts by citing the owner's message.
5. The caller's tests cannot reach the live service: they set their own `HOME`, `RELAY_HOME` and port.

`input-source.mjs` covers 2 to 4 for the route. Items 1 and 5 depend on the caller and need a look at its code. Passing shows the caller behaves this way, not that the page knows who is typing.

**Volume.** There is no rate limit. A request can hold up to 1,000,000 characters. Each accepted message is sent to Astra in full, can start a model turn, and is stored permanently. `status` shows Astra the last eight records of any kind, so eight agent messages push out everything else there. Send one short report per result.

## Adoption evidence, 2026-12-30

Everything here was supplied by overseeing Astra, with independent receipts `4bf71583` and `1e01284a`. This report did not read the live records, the caller's code or the receipts.

**Observed.** One oversight caller, `agent.mjs`, sent two reports through the declared route: R654 and R669. Both are stored as agent messages. The generation stayed at 7, and neither is in `ownerMessages`. R654 is a single record after a reported retry. `declared-origin.delivery.json` shows the session, feedback and generation unchanged. By contrast, the return R620, entered in the page, had raised the generation from 6 to 7.

| Acceptance item | Evidence | State |
| --- | --- | --- |
| 1. The caller only declares, with no way back to the page | `agent.mjs` was inspected. It sends the declared request, throws on a refusal and does not fall back to the page. | Met for this caller |
| 2. Generation unchanged, earlier receipt still valid | Live: generation stayed at 7. Receipt validity: only in an isolated replay at `dd4f45c`, which matched [the "after" results](input-source-after.json). | Generation met live, receipt met in replay |
| 3. Not an owner message, and cannot be cited | Live: absent from `ownerMessages`. Refusal of a citation: only in the replay. | Absence met live, refusal met in replay |
| 4. Earlier typed work still starts | The replay only. | Met in replay |
| 5. The caller's tests cannot reach the live service | This study sets its own `HOME`, `RELAY_HOME` and port. | **Not shown** for the caller's tests in general |

**What this does not show.**

- That the check came before adoption. The replay was done afterwards.
- That other callers follow the rules, or that all tests are isolated.
- Any effect on the owner, or how well Astra used the reports. Two messages from one caller are too few to generalize from.
- That `dd4f45c` carries this guidance. It does not contain `8e3dfa8`, which added the decision and caller rules to these documents.

## Run it again

From the repository root. Needs Playwright's Chromium and `node_modules`. The earlier version needs both this script and this T3 stand-in, because the script calls `userMessage`, which `ac040ca` does not have. Nothing else is copied into it.

```sh
npm run build
node --experimental-sqlite studies/input-source.mjs /tmp/after.json
cmp /tmp/after.json studies/input-source-after.json

base=$(mktemp -d)
git archive ac040ca | tar -x -C "$base"
cp studies/input-source.mjs "$base/studies/"
cp tests/t3-fixture.mjs "$base/tests/"
ln -s "$PWD/node_modules" "$base/node_modules"
(cd "$base" && npm run build && node --experimental-sqlite studies/input-source.mjs /tmp/before.json)
cmp /tmp/before.json studies/input-source-before.json
```

An independent run first failed when the script read SQLite while the service held its lock. The script now waits up to five seconds.

## Not measured

- Live use, beyond the two supplied messages under [Adoption evidence](#adoption-evidence-2026-12-30). The runs for this study never touched the live service.
- Any effect on the owner's attention, interruptions, confidence or trust. The owner in these runs is simulated, and the adoption evidence does not measure it either.
- Whether live Astra treats agent evidence correctly. The guide tells it how, and the service refuses citations, but a model could still act on a claim within work it may already do.
- Which `createdBy` value the installed T3 gives to messages from its own agent tools. The rows use the two values that the code distinguishes.

## Merging with speech (`e8b6a44`, integrated in `chief/runtime`)

Tried once in a temporary clone of `19e0c5a` against `chief/runtime` at `351c897`. The clone is gone and later commits here were not merged that way, so treat this as a guide and test the real merge. Four files conflicted, and each needs both sides:

1. `src/store.ts`, `sender()`: keep the speech version and add `if (this.get('agent/' + message, '')) return 'Agent evidence'` as its first line.
2. `src/chief.ts`: import both `names` and `reserved`. In `view()`, keep the `spoken` line, then the two `agent/` lines. In `read`, check `Agent evidence`, then `Spoken message`, then `automatic/`.
3. `src/types.ts`: keep both `from?: 'agent'` and `spoken?: boolean`.
4. `web/main.tsx`, `ChiefEntry`: read both fields and keep both labels.

`agent()` does not write `chief/spoken-last` or `cancelled/…`. Keep it that way. Add this test:

```ts
test('agent evidence clears neither the limits after speech nor a spoken cancellation', async (t) => {
  const f = await governed(t)
  const prefs = f.chief.store.prefs()
  f.chief.store.set('prefs', { ...prefs, supervision: { ...prefs.supervision, instructions: 'Work on exports' } })
  const said = randomUUID()
  await f.chief.spoken('Cancel the export change please.', said)
  await f.call('cancel', { ref: said })
  await f.chief.agent('Please carry on with the export.', randomUUID())
  await assert.rejects(f.call('create', { title: 'Archive', acceptance: 'x', next: 'x', owner: ['global'] }), /last spoke/)
  await assert.rejects(f.edit(), /cancelled/)
  await assert.rejects(f.chief.agent('x', said), /already used/)
  await assert.rejects(f.chief.spoken('x', f.chief.memory.recent([project], 1, 'agent message')[0].ref!), /already used/)
})
```

The test suite, with that test, was reported passing in the clone. No log or merged commit is kept, so nothing in this repository supports that. Speech in a browser was not tested there.
