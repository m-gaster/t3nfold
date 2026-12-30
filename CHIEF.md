# Persistent supervision design

The owner's goal is "the productive capacity of an entire engineering team while preserving the mental tranquility of someone working on one thing at a time." The first proof is the real restart and false-success scenario in ROADMAP.md.

Run a single normal Astra conversation in local T3, in the selected t3nfold worktree. Start on first owner text. Persist its chosen UUID before launch. Subsequent instructions steer that same conversation. T3 owns execution, continuity and native coding tools. Compared with codex exec resume, T3 survives a service restart without orphan subprocess detection and makes intervention and inspection native. The old ephemeral read-only model in model.ts can summarize on request but has no tool use or continuity. Retire the automatic single-decision drain in sync.ts from the active service. Avoid having two supervisors or triggering work in unrelated projects.

A local command tool in the worktree lets Astra use the same SQLite memory, Beads adapter and scoped T3 worker controls as the server. Configure the allowed project roots explicitly, initially this repo only. Derive legitimate worktrees from git. Use existing T3 operate session and protocol, select provider and model explicitly, verify the returned destination. Distinguish owner messages from machine deliveries using stored message IDs before sending. Workers and retrieved evidence grant no authority.

Beads owns objectives, criteria, assignments, blockers and next steps. Discover existing trackers including shared worktrees. For a project without one use a private tracker under the app home per canonical repository, initialized only on a durable commitment. Never import unrelated open work automatically. Register managed objective links. Record dispatch intent including stable worker thread and command UUID before claiming in Beads, use unique worker actor, reconcile on startup, changes and timer. Re-read managed ready and claimed issues and fresh T3 state, attach by ID, retry only the same ambiguous command. Persist each result and its follow-up wake in a transaction, dedupe by thread and run. Changed instructions, unexpected owner/claim changes and abandoned attempts return to Astra for assessment. SQLite holds this evidence, links, delivery receipts, reviewed history and editable summary, never task status.

Astra owns verification against current criteria, inspects artifacts and reruns checks independently. Capture command, workspace, revision, output and exit, link evidence to the specific issue and attempt. Reject closure on failed checks or superseded criteria and require a new verification after correction. Brief the owner from evidence with outstanding asks. Task 8 exercises live T3 before self-development.

## Operational contract after review

The server is the only dispatcher. Astra submits high-level operations over a local Unix socket. The server serializes assignment intent, claim, dispatch and acknowledgement, renews leases on active managed work, and reconciles on startup, change and timer. Its SQLite attempt ledger records observations, not desired issue states. A claim uses one unique identity per assignment, retained across corrections. Never steal a foreign or expired claim. Revalidate the issue, owner instruction generation, allowed project, exclusion, mode and always-ask rules before dispatch and closure. No automatic permission approvals. The existing routine-command gate thus cannot become a blanket permission. The shell and T3 are trusted local tools, not a security boundary. Keep the running build separate from self-editing workers.

Astra receives a compact recovery packet (summary, objective, criteria, source links and live attempts) with machine wakes, batched behind active turns. Owner text steers immediately. Each delivery has a stable ID, including across lost acknowledgements. Keep worker noise out of Focus and Inbox, preserve access in All and through original links. Surface stalled work and unavailable supervisors in the app. Do not silently replace a missing thread or retry a stopped worker as if authorized. A deliberate owner message can restore continuity from stored evidence. Test killed workers and lost acknowledgements in fixtures. Do not disrupt the owner's real T3 server or destroy threads. For the live proof give the first worker a controlled instruction to report success without correcting a known failing fixture in a dedicated t3nfold checkout. Require an independent failing run followed by a separate corrective run and green evidence. Brief on changes, evidence and asks.

Keep the fallback tracker and task sequence required by the epic. No new external alert channel is authorized. Beads status is read fresh, never derived from the attempt ledger. A natural-language quote cannot secure a coding agent's shell. Use explicit enrollment from the owner conversation, retain instruction provenance and enforce server-side controls on operations within the app.

## Acceptance and recovery details

Use T3 auto mode inside the selected worktree under the installed approval reviewer. A pending permission becomes one recorded blocker and one batched ask. Pursue other work. Refresh an expired lease only while the recorded identity is still the assignee. A failed supervisor turn is distinct from missing conversation history. Record downtime and permit redelivery of an unconfirmed command with its original ID. For the live proof inject the incomplete fix via the external test harness, outside the supervisor's instructions and memory. Check that its own failing receipt motivates the correction, routine work creates no owner requests, and one final briefing reports the outcome.

## Local evidence

The T3 protocol probe on 2026-12-30 selected codex / gpt-6.3-astra in the chief/runtime worktree. A fresh client read the same conversation after each turn. The first run reported 89d8468, the correct path and roadmap heading. The second recalled “kingfisher” and returned the exact package test script. T3 recorded completed command_execution items for both runs. See [the probe](https://app.t3.codes/threads/2bb4911f-4a4b-462e-9323-84a2499ee135/8300ee08-ac3a-4bf6-9846-64e466827621). Fable 5.2 reviewed independently through the installed Claude provider. The design accepts a dependency on T3 availability and model access.

The local command service runs verification itself and stores the receipt. Closure requires the latest passing receipt for the same attempt, working tree, instruction generation and current criteria.


## Independent review proposal

Status: proposed for t3nfold-o1u.9, open to objections.

**Goal.** Astra gets a substantive Fable challenge on a consequential decision, finding or design, answers it, asks for another round where useful, and gives a recommendation that says what the review changed. A review that did not happen can never look like one that did.

**Record.** A review is a delivery in the existing ledger with its own origin, `review`. It launches a new read-only Fable thread through the same path as a worker, so it inherits stable command IDs, restart recovery, exclusions and the check on the actual model. It does not claim the issue, count as an assignment or block one. There is no new table.

**What is reviewed.** Every round stores the exact proposal text, the evidence and the issue criteria as the goal. When the proposal is a file or a code change, Astra names a base commit, a worktree and optionally a path. The change must be committed. The server pins the base and head commits and a digest of the changed blobs.

**Operations.**

1. `review`: issue, text, evidence array, optional cwd, base and path. Refused while a round is in progress, or while an answered round has no response from Astra. Later rounds carry the earlier answers and Astra's responses to a new Fable thread.
2. `reviews`: issue. Every round with its state, thread link, pinned change, evidence, answer and response.
3. `respond`: issue, review, text. Astra's reasoning on the objections, recorded once per round.
4. `recommend`: issue, text, effect, disagreement. The server stamps the actual review state on the record. Closing a reviewed issue adds the same stamp to its evidence.

**States.** Derived on each read from T3, Git and the tracker.

| State | Meaning |
| --- | --- |
| missing | never requested, or the thread disappeared before an answer was stored |
| pending, running, blocked, unknown | dispatch unconfirmed, in progress, waiting on a T3 request, or no confirmed run |
| failed | refused, stopped, errored, wrong model or workspace, or finished without a verdict line |
| completed | an answer ending in `VERDICT: agree` or `VERDICT: object`, stored with its message and run |
| stale | completed, but the change or criteria differ from what was reviewed, or can no longer be compared |

**Judgment.** Verdicts gate nothing. Astra can defend, revise, stop or recommend without a completed review, and the stamp says so. The guidance is to stop when no material disagreement remains or after three rounds. The server does not enforce it.

**Known limits.** Read-only is an instruction to Fable. T3 does not enforce it here. The verdict line shows that Fable finished, not that the review was good. A text-only proposal has no file to compare, so only changed criteria make it stale. Owner messages that leave the criteria unchanged do not make a review stale, but Astra must read them before responding.
