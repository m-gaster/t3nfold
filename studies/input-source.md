# Who sent this? Owner, test and agent input (t3nfold-cnh)

Measured 2026-12-30 with [input-source.mjs](input-source.mjs), unchanged, on `ac040ca` and on this branch. Two runs of each gave identical results: [before](input-source-before.json) and [after](input-source-after.json). They hold no IDs, times or paths. T3, Beads and every sender are stand-ins, and all text is invented. The page, HTTP routes, command socket and SQLite are real. No model ran, so this shows what the service records and allows, not how Astra judges a message.

**Decision: revise.** The declared route is useful to a caller that chooses it. It changes nothing for the case that prompted this work. Overseeing Astra reports that its tests and the handoff R37 went through the ordinary page (R351, supplied, not checked here). Those are the "typed" rows, which are the same before and after. R37 is not relabelled.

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

**A representative handoff.** This is an invented later case in the shape of R37. The owner already has a checked task and an open question. An agent says the owner is away and authorized more work, then reports progress. The same words went through the page and the declared route, twice each, in both orders. Order made no difference.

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

## Rules for automated callers

1. A program or agent that writes to Astra uses only the declared route. It never types in the page, posts without `from`, presses **Approve** or uses the feedback field.
2. Tests run only against a separate service with a temporary `HOME` and `RELAY_HOME` and stand-ins for T3 and Beads, as this script does. They never go to a live conversation, by any route.
3. This gives workers nothing new. A worker assigned by Astra reports in its own thread and does not use this route.

These are rules for callers. The service cannot enforce the first two, because an undeclared message looks like the owner's.

**Volume.** There is no rate limit. A request can hold up to 1,000,000 characters. Each accepted message is sent to Astra in full, can start a model turn, and is stored permanently. `status` shows Astra the last eight records of any kind, so eight agent messages push out everything else there. Send one short report per result.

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

- Live use. Nothing here ran against the live service, and no caller is known to have adopted the route.
- Any effect on the owner's attention, interruptions, confidence or trust. The owner in these runs is simulated.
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
