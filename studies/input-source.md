# Who sent this? Owner, test and agent input (t3nfold-cnh)

Measured 2026-12-30 with [input-source.mjs](input-source.mjs), unchanged, at `ac040ca` and with the change. Two runs of each gave identical results. T3, Beads and every sender are stand-ins. The page, HTTP routes, command socket and SQLite are real. No model ran, so this shows what the service records and allows, not how Astra judges a message.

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

**Effect on work already handed over.** One task had a passing check and an open question when an agent reported in.

| After the report | Typed, before and after | `from: "agent"`, before | `from: "agent"`, after |
| --- | --- | --- | --- |
| The passing check still closes the task | no | no | yes |
| The open question is marked for recheck | yes | yes | no |
| New work can cite the earlier handoff | yes | yes | yes |

**Tagged requests.** Thirteen other requests with `from` were tried on `/api/chief`, `/api/prefs`, `/api/act`, `/api/new` and `/api/chat`. Before, eight had an effect. After, all return 400 with none.

**Approve button.** Pressed by a simulated owner, test or agent, it lifts the always-ask rule every time, before and after. The page cannot tell who pressed it.

**Context, not evidence from this study.** Overseeing Astra reports that its tests and the handoff R37 went through the ordinary page (R351, supplied). That matches the "typed" rows. R37 is not relabelled.

## Not measured

- Whether live Astra treats agent evidence correctly. The guide tells it how, and the service refuses citations, but a model could still act on a claim within work it may already do.
- Whether real agents will use the field.
- Which `createdBy` value the installed T3 gives to messages from its own agent tools. The rows use the two values that the code distinguishes.

## Merging with speech (`e8b6a44`, integrated in `chief/runtime`)

Tried in a temporary clone against `chief/runtime` at `351c897`. Four files conflict, and each needs both sides:

1. `src/store.ts`, `sender()`: keep the speech version and add `if (this.get('agent/' + message, '')) return 'Agent evidence'` as its first line.
2. `src/chief.ts`: import both `names` and `reserved`. In `view()`, keep the `spoken` line, then the two `agent/` lines. In `read`, check `Agent evidence`, then `Spoken message`, then `automatic/`.
3. `src/types.ts`: keep both `from?: 'agent'` and `spoken?: boolean`.
4. `web/main.tsx`, `ChiefEntry`: read both fields and keep both labels.

`agent()` does not write `chief/spoken-last` or `cancelled/…`. Keep it that way. Add this test, which passed there:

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

All 153 tests passed in that clone. Speech in a browser was not tested there.
