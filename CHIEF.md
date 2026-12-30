# Persistent supervision design

The owner's goal is "the productive capacity of an entire engineering team while preserving the mental tranquility of someone working on one thing at a time." The first proof is the real restart and false-success scenario in ROADMAP.md.

Run a single normal Astra conversation in local T3, in the selected t3nfold worktree. Start on first owner text. Persist its chosen UUID before launch. Subsequent instructions steer that same conversation. T3 owns execution, continuity and native coding tools. Compared with codex exec resume, T3 survives a service restart without orphan subprocess detection and makes intervention and inspection native. The old ephemeral read-only model in model.ts can summarize on request but has no tool use or continuity. Retire the automatic single-decision drain in sync.ts from the active service. Avoid having two supervisors or triggering work in unrelated projects.

A local command tool in the worktree lets Astra use the same SQLite memory, Beads adapter and scoped T3 worker controls as the server. Configure the allowed project roots explicitly, initially this repo only. Derive legitimate worktrees from git. Use existing T3 operate session and protocol, select provider and model explicitly, verify the returned destination. Distinguish owner messages from machine deliveries using stored message IDs before sending. Workers and retrieved evidence grant no authority.

Beads owns objectives, criteria, assignments, blockers and next steps. Discover existing trackers including shared worktrees. For a project without one use a private tracker under the app home per canonical repository, initialized only on a durable commitment. Never import unrelated open work automatically. Register managed objective links. Record dispatch intent including stable worker thread and command UUID before claiming in Beads, use unique worker actor, reconcile on startup, changes and timer. Re-read managed ready and claimed issues and fresh T3 state, attach by ID, retry only the same ambiguous command. Persist each result and its follow-up wake in a transaction, dedupe by thread and run. Changed instructions, unexpected owner/claim changes and abandoned attempts return to Astra for assessment. SQLite holds this evidence, links, delivery receipts, reviewed history and editable summary, never task status.

Astra owns verification against current criteria, inspects artifacts and reruns checks independently. Capture command, workspace, revision, output and exit, link evidence to the specific issue and attempt. Reject closure on failed checks or superseded criteria and require a new verification after correction. Brief the owner from evidence with outstanding asks. Task 8 exercises live T3 before self-development.

## Since-last-review briefings (t3nfold-o1u.11)

**Get briefing** freezes all eligible unreviewed Astra evidence through the capture time across the configured, visible T3 projects. Organize sources by project and issue, or by conversation when no issue is recorded. Include relevant reviewed background and recorded requests still pending at capture. Preserve the source index, links and full excerpts in the Astra conversation. New records after capture stay outside its review boundary. Astra's synthesis replies stay in the conversation and out of later captures.

Send the same Astra conversation a compact timeline for every group without changing the owner instruction generation. Retain the latest direction and activity, worker claims needed to interpret a failed check, subsequent corrections, failed and passing checks, verified closures and pending owner requests. Compress repetitive notes and preserve the coverage count and source links. The page preserves each experiment setup in full. When the setup cannot fit in a directory entry or a timeline page, Astra gets the source number and a direction to read the entire record before describing the result. Astra restores the goal and stakes, states what was verified at the recorded revision, explains what remains and recommends a next step. Use the conversation composer for follow-up or redirection. The local `briefing` operation returns the grouped outline and source index, or an exact captured record when given a source ID.

Only **Mark new records reviewed**, for one objective or the whole briefing, acknowledges the displayed unreviewed source IDs that are still eligible. Fetching, generating, replying and closure leave review state alone. Acknowledgement expresses review without inferring agreement or assessment. Unanswered questions stay in new briefings until they receive an answer or the work pauses. A paused question returns on resumption. An answer ends the request for input even if Astra still needs to record the decision. Captures and review persist across restarts. Current scope applies whenever the packet is opened or acknowledged. A capture from the previous partial-period implementation stays inspectable and prompts the owner to request a fresh briefing.

Independent checks use the stored receipt, project, issue and thread. A legacy reply receipt can recover its missing thread from the exact sent worker reply and a matching earlier worker launch. This can classify a check in a new capture. A closure still requires its recorded closure evidence. While the original thread is visible, show the closure explanation separately from the receipt facts. If the thread becomes unavailable, a local receipt can still establish the verified outcome and closure when the recorded ancestry is in scope. Omit the explanation and original link in this case and disclose the missing coverage. If closure or ancestry provenance is missing, the historical outcome needs its original conversation to be visible.

Freeze verification status and coverage at capture. For open work, use only the newest check by start sequence when its visible receipt matches the current attempt, owner instruction generation, criteria and workspace revision. Pending or hidden results provide no status detail. A closure records a durable fact at its receipt revision. The grouped account includes the latest relevant reviewed check as background and distinguishes interruptions, refusals and blockers from notes. A closed objective row shows its verification status at capture above the failed and passed checks, new ones apart from those reviewed before. Conversation groups show only the historical counts. Offline captures show eligible local evidence and partial coverage without sending a synthesis request. Later scope changes can hide captured details. `GET /api/chief?briefing=<id>` returns an earlier briefing under current exclusions, or nothing, with one answer for every reason.

## What the page says about requests (t3nfold-o1u.15)

`attention` in `web/attention.ts` gives one answer for Astra, Focus and the Inbox: something needs the owner, requests cannot be confirmed, something is on hold, or there are no requests. It speaks only of visible work. `view().check` carries what it needs from the service: when the last full check ended, the kinds of gap found, whether history is incomplete, and any activity newer than the latest briefing. Newer means that the record's own time is later than the capture's. Record totals appear only in Evidence.

`view().directions` holds, for each issue, the owner's latest message sent with **Redirect** and the reply to its worker that carries it out. It reports sent, waiting or refused and changes nothing. The page sends the project, issue, briefing and present worker apart from the words, and `owner` refuses them if they are no longer true. `Chief.openRedirects` keeps the choice open until a confirmed reply to that worker carries it out. `Chief.endRedirects` ends it for good, in `ended` on the stored message, after a newer choice on the same issue that reached Astra, a stop of the worker or a closure, each only once confirmed. A choice that has ended cannot be cited for a reply or an assignment. `Chief.bound` refuses any other `follow` or `redirect` meanwhile, unless it cites a message the owner typed, in `owner`, with `reason`. Both are stored with the reply. A refusal stores no delivery. `stop` is never held back.

`view().routine` lists automated turns that the page may group. The rules are in `src/routine.ts` and `Chief.routine`: the service sent the message, the turn is over, no owner is waiting, everything it recorded is routine, each worker report was closed in the same turn, and Astra's whole reply is "Routine: update recorded." Every message stays in `view().messages`.

A gap in active coverage (`tracker`, `issue`, `worker`, `conversation`, `updates`, `delivery`) prevents a quiet answer and clears when that part is next read. Incomplete history is separate. It qualifies the heading until the lost conversation returns, and nothing dismisses it. Excluded projects and threads are left out before either is worked out, and no message mentions them. See [EXPERIENCE.md](EXPERIENCE.md).

## Observed coverage gaps (t3nfold-b7c)

The first refresh of each timed check can leave two kinds of record. Only the service writes `coverage gap` and `coverage confirmed`. Each episode has one of each at most, joined by an opaque `ref`. The text is fixed and holds no error, cause or duration. Nothing is added for time before the first failed check.

- **T3 access**, saved for the project without a thread. It opens when T3 cannot be listed or gives no operate access, and ends when T3 is listed with it. A replacement conversation in the same project can end it.
- **Astra's conversation**, saved with its thread. It opens only after good access, when the conversation is missing from the list or its own detail or history fails. A failed list inside that read is unknown and records nothing. It ends only when the same conversation, at its original destination, is read or still has the revision that was last read. A replacement never ends it.

The stored settings decide what can be recorded, so a cold start with T3 down still leaves a record: the project has an enrolled issue, the conversation has its original launch in that project, it is not in manual mode, and neither it nor a recorded parent is excluded. This is checked again right before each write. A result that a later refresh overtook is ignored. The record and the marker of the open episode are saved in one transaction.

Briefings show these records while the conversation is unavailable, without a link to it. Exclusions still hide them. A new confirmation brings back its reviewed gap as background. They wake nobody and send nothing.

## Operational contract after review

The server is the only dispatcher. Astra submits high-level operations over a local Unix socket. The server serializes assignment intent, claim, dispatch and acknowledgement, renews leases on active managed work, and reconciles on startup, change and timer. Its SQLite attempt ledger records observations, not desired issue states. A claim uses one unique identity per assignment, retained across corrections. Never steal a foreign or expired claim. Revalidate the issue, owner instruction generation, allowed project, exclusion, mode and always-ask rules before dispatch and closure. No automatic permission approvals. The existing routine-command gate thus cannot become a blanket permission. The shell and T3 are trusted local tools, not a security boundary. Keep the running build separate from self-editing workers.

Machine wakes are batched behind active turns and carry facts for recovery (see Updates and history). Owner text steers immediately. Each delivery has a stable ID, including across lost acknowledgements. Keep worker noise out of Focus and Inbox, preserve access in All and through original links. Surface stalled work and unavailable supervisors in the app. Do not silently replace a missing thread or retry a stopped worker as if authorized. A deliberate owner message can restore continuity from stored evidence. Test killed workers and lost acknowledgements in fixtures. Do not disrupt the owner's real T3 server or destroy threads. For the live proof give the first worker a controlled instruction to report success without correcting a known failing fixture in a dedicated t3nfold checkout. Require an independent failing run followed by a separate corrective run and green evidence. Brief on changes, evidence and asks.

Keep the fallback tracker and task sequence required by the epic. No new external alert channel is authorized. Beads status is read fresh, never derived from the attempt ledger. A natural-language quote cannot secure a coding agent's shell. Use explicit enrollment from the owner conversation, retain instruction provenance and enforce server-side controls on operations within the app.

## Updates and history

- **Facts.** Routine updates carry the events, owner instruction generation, and a short list of open issues and decisions from checked projects. Requests for status recover the current state after lost context. Long notes show their final 1500 characters. Request status with an issue identifier for all of its notes.
- **Silent monitoring.** T3 changes and periodic reads refresh local history. The Inbox excludes Astra and its workers from model analysis, including background context for other chats. Creating or editing a ready task and passing a task due date stay in local history. Direct instructions to a worker take effect immediately and travel with the next actionable update. They do not start a separate turn.
- **Dispatch.** Check queued worker reports and requests against the current state before sending. A task that becomes assignable after a dependency, pause or review needs a decision. It can wait up to a minute, as can an ordinary result while another worker runs. Live requests, interruptions, refusals and reported blockers go out immediately when Astra is idle.
- **History.** After a verified closure, once ten messages have reached Astra, nothing waits and the owner has been silent for five minutes, the service sends T3's `/compact`. The conversation keeps its identity. The next message of any kind carries the operating guide and full facts. If compaction fails, updates still go out.
- **Measurement.** Each automated delivery stores `update`: event kinds, whether it carried full facts or changes, and its characters. Its ID is the T3 message ID, so requests can be joined to it. `select json_extract(body,'$.update.kinds') kinds, json_extract(body,'$.update.context') context, count(*), sum(json_extract(body,'$.update.chars')) from deliveries where json_extract(body,'$.update') is not null group by 1,2`

## Acceptance and recovery details

Use T3 auto mode inside the selected worktree under the installed approval reviewer. A pending permission becomes one recorded blocker and one batched ask. Pursue other work. Refresh an expired lease only while the recorded identity is still the assignee. A failed supervisor turn is distinct from missing conversation history. Record downtime and permit redelivery of an unconfirmed command with its original ID. For the live proof inject the incomplete fix via the external test harness, outside the supervisor's instructions and memory. Check that its own failing receipt motivates the correction, routine work creates no owner requests, and one final briefing reports the outcome.

## Independent review

**Goal.** Astra gets a substantive Fable challenge on a consequential decision, finding or design, answers it, asks for another round where useful, and gives a recommendation that says what the review changed. A review that did not happen can never look like one that did.

**Each round is a tracked task.** A round is its own Beads issue. It goes through the existing `create`, read-only `assign`, wake, `follow`, `stop` and `close` operations. There is no other dispatch path, so claims, stable command IDs, restart recovery and exclusions apply unchanged. Beads holds the exact request, status and Astra's response. SQLite holds the link from the task to the version under review, and Fable's stored answer with its thread, model and run.

**Steps.**

1. `create` with `review` (the issue under review), `text` (the exact proposal), an `evidence` array and optional `cwd`, `base` and `path`. The server writes the request with the issue criteria as the goal. For a file or code change it requires a clean commit and pins the merge base, head and a digest of the changed blobs.
2. `assign` to `fable` with `readOnly`. The server sends the tracked request. From round two it adds the earlier requests, answers and responses.
3. `verify` the objections, then `close` the review task with the receipt and Astra's response. This is the ordinary close, with the same receipt and destination checks, and it also needs a stored answer. The evidence adds the review state, verdict, thread, model, run and change.
4. `create` another round if useful. It is refused while any earlier round is still open, whatever its state. An answered round cannot be reassigned or continued, so a new assessment always has a new task.
5. `recommend` on the original issue with `text`, `effect` and `disagreement`. The server adds the actual state of every round to the note in Beads.

`reviews` returns every round in full. `status` lists them under the original issue.

| State | Meaning |
| --- | --- |
| missing | no review, not dispatched, or its thread is gone or excluded |
| pending, running, blocked | dispatch unconfirmed, in progress or changing, or waiting on a T3 request |
| unknown | no confirmed run, an unreadable thread, or a last run that does not answer the latest tracked request |
| failed | refused, stopped, errored, wrong model or workspace, or finished without a verdict line |
| completed | an answer ending in `VERDICT: agree` or `VERDICT: object` from the assigned model, on the current version |
| stale | answered, but the change or criteria now differ or can no longer be compared, or the thread continued before Astra closed the round |

State is derived on each read. One unreadable review shows as unknown and does not hold back status or other wakes.

**Crediting an answer.** The verdict must be in the last message, belong to the thread's latest run, and follow the latest tracked request in that same run. After any other message in the thread, a new verdict needs a tracked `follow`. The server lists the thread again after loading its messages and stores nothing if the destination, run or revision moved. Once stored, the answer stays readable. If the thread later disappears or changes model or workspace, the round says so and the ordinary close is refused.

**Recovering a failed round.** Use `follow` if Fable finished without a verdict, or `stop` and `assign` the same task again. If neither works, `close` with `abandon: true` and the reason. This is allowed only for a review that is not running and has no answer, or whose answered thread is gone or changed. It needs no receipt. Beads records the round as abandoned with its last state, and a late answer does not change that.

**Settling chats after closure.** When Astra closes an issue through `close`, including a review or an abandoned round, the server settles the T3 chats it assigned to that issue. Earlier attempts are included. Each request names the run that closure saw, so T3 refuses if a newer run exists. A chat stays open if it is active, moved, set to Manual or has a message from outside the assignment. The result lists each chat under `chats` as settled, refused with a reason, or not confirmed. The issue stays closed in every case. Refusals are recorded once and not retried. Unconfirmed requests keep their ID and are retried by later checks, also after a restart. Issues closed directly in Beads, or before this existed, do not settle their chats.

**Judgment.** Verdicts gate nothing. Astra can defend, revise, or recommend without a completed review, and the record says so. The guidance is to stop when no material disagreement remains or after three rounds. The server does not enforce it.

**What the model and run prove.** The model is the one T3 has selected for the thread. T3 can report that the provider ran a different model, and this check does not read that. The run is T3's latest run for the thread, matched to the run ID on each message. Neither is a signed statement from the provider.

**What Fable sees.** `reviews` shows the tracked request. The message sent adds the assignment line and, from round two, the earlier requests, answers and responses. T3 and the provider add their own instructions, such as global and project files, and they are not recorded here. Earlier answers come from T3 history after credential-shaped text is hidden. Fable runs in a live worktree. The commits are pinned, but uncommitted or later files there are also visible, and nothing proves that Fable ran the given diff command.

**Known limits.** Read-only is an instruction to Fable, not a T3 restriction. The verdict line shows that Fable finished, not that the review was good. A text-only proposal has no file to compare, so only changed criteria make it stale. If the service stops between creating a review task in Beads and storing its link, that task is not counted as a round.

## Authority, decisions and cancellation

**Goal.** Astra keeps a team's worth of work moving while the owner attends to one thing. The owner hears only what needs them, and can see why each step was taken. The design follows the reviews in t3nfold-bmk, t3nfold-c0q and t3nfold-4f2.

**Authority.** `create`, `enroll`, `assign`, `resume` and the `proceed` and `review` routes each cite an owner message by ID, or `global` for the standing instructions in Autonomy, and give a reason. The service accepts only messages it recorded from the owner. Text that Astra stored, worker reports and reviews do not qualify. The service checks that the message exists. Astra judges whether it covers the work. Follow-ups, redirects, checks and stops within an assignment need no new citation.

**Freshness.** Every owner message raises one global generation. So does a change to standing instructions, always-ask rules or autonomy. New commitments, decisions and dispatches need the current number. Unrelated owner messages can therefore force a recheck, which is cheaper than acting on stale instructions. Open decisions from an earlier generation are marked `recheck` in `status`.

**Instructions.** Global ones are edited in Autonomy. `instruct` saves the owner's exact words for a project or one issue, with the message ID. The latest direct message comes first, then issue, project and global.

| Route in `decide` | Use | Effect |
| --- | --- | --- |
| proceed | authorized and clear | recorded |
| review | authorized, with a consequential ambiguity | holds edits, corrections to editing workers, and closure of the issue until `proceed` |
| ask | authority unclear, an always-ask rule, or a choice only the owner can make | the same hold, and one question for the owner |
| information | found outside the authorized scope | shown in the briefing, starts nothing |
| withdraw | already briefed, a reversible review that no longer applies, or declined by the owner | removed from the open list, and needs a newer owner message to proceed |

- **Review.** Create the Fable round with the same `decision`. Agreement on the current version, with Astra's response recorded, clears the hold. Otherwise a reversible choice needs the unresolved disagreement in writing, and one marked `irreversible` waits for agreement or the owner. A review cannot clear an ask or information. An irreversible review cannot be withdrawn or relabelled as information without a later owner message.
- **Asks.** There is one per project, issue and decision name. Repeating it does not add another. An answer takes it off the owner's list, but the hold stays until Astra records `proceed` or `withdraw` citing that answer or a later message. No other route ends it. An answer that opens with a refusal, such as "no" or "not yet", cannot support `proceed`. If it also names an alternative, Astra withdraws the question and records the alternative as its own decision. If the criteria change first, an answer is refused and Astra must ask again. An answered question is refused if asked again with the same criteria, except to get an **Approve** press that the owner has not declined.
- **Interrupts.** An ask waits under **Decisions** unless it has a future deadline, a cost of waiting and evidence. Then a banner shows on every page and inside every dialog. At the deadline the banner says the answer was needed and that the question is still open, and Astra is told once. It leaves when the question is answered, withdrawn or put on hold. Nothing is sent outside the app.
- **Always-ask rules.** They are checked against the issue criteria and the requested action before each dispatch, follow-up, check and closure. Tracking an issue is allowed and reports the rule. A direct prohibition such as "do not deploy" is not a request. Anything conditional or unclear counts as one. The **Approve** button on the ask lifts one rule for one issue with its current criteria, and settles that ask. The approval survives a pause. It ends when the criteria change or the decision is withdrawn or asked again. The command service has no such operation, so Astra cannot approve for the owner.

**Cancellation is separate from stopping.** `pause` sets the Beads issue to `deferred`, keeps its claim and drops its unsent messages. Open asks and reviews keep their hold. The asks leave the owner's list and stop interrupting until the work resumes. It lists the runs still active. `stop` ends one exact run and does not hold the issue. `resume` needs an enrolled issue, the pause that is in force now, and an owner message sent after it. The pause ID is in both Beads and SQLite and is cleared on success. An issue deferred directly in Beads is left to the owner. If an issue closes with a question open, the question is hidden and returns if the issue reopens.

**Overrides.** Manual mode and exclusions refuse `decide`, `pause`, `resume` and `instruct` as well as new work. Changing either also raises the generation. `stop`, reading and memory notes remain. In manual mode the owner cancels by stopping the worker or deferring the issue in Beads.

**Holds.** An open review or ask blocks new editing assignments, and `follow` and `redirect` to a worker whose original assignment could edit. The same check runs again before every send or retry. Raising the question also withdraws unconfirmed launches and corrections for good, so settling it or restarting the service cannot send them. A pause does the same, and a stop does it for its worker. If T3 already has the message, it is recorded as sent. Stops and read-only work continue. After the question is settled, Astra sends a new correction.

An unsent message that is out of date is dropped and reported to Astra once. A refused stop is reported the same way and is never aimed at a later run. If an old attempt runs again after a pause, stop, closure or replacement, Astra is told once per run and cause. The service does not stop it, because the owner may have restarted it.

**Record.** Each decision, assignment, pause and resumption goes to memory with its reason and the owner's words. The latest 20 decisions and assignments are in **Questions and decisions**. Beads holds task state. SQLite holds the open decisions and approvals.

**Known limits.**

- The service cannot tell whether a cited message covers the work, whether a choice is consequential, or whether a discovery is out of scope. Those are Astra's judgments, visible in the record.
- A follow-up already accepted by T3 can wait in T3's own queue. The service cannot withdraw it. It reports the run if that message restarts a stopped worker. A message withdrawn while its delivery was unconfirmed could also still arrive. A withdrawn launch that runs is reported. A withdrawn correction that joins an active run is not.
- Rules match phrases, not meaning. "Schema" does not match "table layout".
- A pause covers one issue and its reviews. Dependent issues that are already open need their own pause.
- A hold does not interrupt a run that is already active. Astra stops it if its work depends on the choice.
- Refusals are recognized by their opening words. "I would rather not" is left to Astra's reading, which is on record.
- A later owner message counts as consent only because Astra cites it. The service checks its order and opening words, not its subject.
- A hold belongs to an issue. An ask without an issue blocks only that decision. Renaming a question or moving the work to another issue is visible in the record but not prevented.
- `readOnly` is an instruction to the worker, so a follow-up that asks it to edit is not caught by a hold.
- **Approve** is limited to the page's local web interface. Any program on this account could call it.
- If an issue is resumed and deferred again in Beads while the service is not running, its earlier pause still matches.
- An existing Astra conversation gets this guide with the owner's next message. Until then its older requests are refused with an explanation.

## Lessons from needless and missed requests

**Lessons are advice.** `lesson` saves what a traced case taught Astra: whether a request was `unnecessary` or `missed`, its cause, and the memory records behind it. A lesson for one issue cites only that issue's records. A lesson for the whole project needs records from two different issues. An issue and its reviews count as one. `replaces` retires a lesson.

**Use.** `status` and wakes show lessons for the whole project and for open issues, without their sources. `decide` never refuses or waits because of a lesson. It records the decision first. If a lesson of the matching kind was not mentioned, the reply returns it under `consider`. Nothing is returned against an ask with a deadline or an always-ask rule. Astra adds `lessons` with `changed` true and what it did differently, or false and why the lesson does not fit. The record includes the previous and new route as the service saw them. A repeated decision can add the note without asking the owner again.

**Limits on authority.** A lesson cannot be cited as an owner instruction, settle a question, lift an always-ask rule or replace a review. A lasting owner preference still needs `instruct` and the owner's exact words.

**Optional feedback.** One closed line at the end of Evidence opens a single field about missed input, unneeded updates, rechecking, confidence and fatigue. The page shows it, so a failed briefing or an incomplete reply from Astra cannot lose it. It stays until it is answered or dismissed once. It has no count, alert or ask, and wakes nobody. The answer has its own kind, `feedback`. It leaves the generation alone, cannot be cited, and is not read back in briefings. Astra sees the latest one in `status`. A message typed to Astra is still an instruction.

**Agent evidence.** Another agent can write to the existing conversation by saying what it is: `POST /api/chief` with exactly `{"from":"agent","text":"…","command":"<new UUID>"}`, the page's session cookie and its `Origin`. The page labels it **Agent evidence, not from you**. It waits for Astra's current turn. It leaves the generation, checks, open questions, holds and feedback alone, and cannot be cited. Authorized work goes on by citing the owner's earlier message. Sending the same command and text again delivers it once. If it is still unsent when the owner says something new, or when manual mode refuses it, it is dropped. Any other request with a `from` field, on any route, gets a 400 before it does anything. That includes `from: "test"`: a test belongs in a fixture, or in an `experiment` note.

- **Who uses it.** Automated callers use it for evidence about work the owner already authorized, never the page, **Approve** or the feedback field. Anything that gives or changes authority must be typed by the owner. [Rules and the acceptance check](studies/input-source.md#rules-for-automated-callers). Tests use an isolated service with stand-ins, never the live conversation. Workers gain nothing: they report in their own threads.
- **Volume.** There is no rate limit. Each message can start a model turn and is kept permanently. Eight of them push everything else out of the recent records Astra sees in `status`. Send one short report per result.
- **What is kept out.** The record has its own kind, `agent message`. It is left out of briefings, their count of missing changes, and the sources of a lesson. `remember` refuses the kinds `instruction`, `spoken`, `feedback` and `agent message`. Search and Astra's recent memory still show it, labelled.
- **What is not kept out.** The exclusion covers that record only. Astra's reply to it is an ordinary `response`, which can support a lesson. A note, decision or report that Astra writes after reading it is an ordinary record and can appear in a briefing.
- **What cannot be detected.** An agent that types in the page, posts without `from`, or writes in T3 as the user is recorded as the owner. Wording is never used to guess. T3 messages marked as created by an agent are hidden from t3nfold, as before, although Astra may see them in T3. Earlier records are not relabelled. [Measured before and after with stand-ins](studies/input-source.md). Live use so far is [two reports from one caller](studies/input-source.md#adoption-evidence-2026-12-30).

**Staged tests.** `remember` with kind `experiment` records exactly what was staged on an issue. After it is reviewed, it returns as background whenever that issue has new evidence. It covers only the report or failure it names. Checks and corrections keep their own labels and counts.

### What the live record shows on December 30

Numbers are memory record IDs in the live database, which was only read. All six recorded "owner" messages are test instructions or the overseeing agent's handoff, so there is no human feedback. No decision had reached the owner's queue. **The live record therefore contains no case of an unnecessary owner interruption or a missed urgent escalation.** Those two are covered by the fixtures below.

| Finding | Evidence | Cause and state |
| --- | --- | --- |
| Unnecessary machine wake, not an owner interruption | A worker result (13) arrived while Astra was busy. Astra closed `t3nfold-2sv` (16), was woken anyway, and replied "No further action needed" (18). | Closing an issue did not settle its waiting events. Commit 80fb7e6 already fixed it. Of 23 result wakes, this is the only one sent after closure. A regression now covers it. |
| Optional feedback questions omitted from a briefing, not an escalation | Questions meant for the owner's return were saved in a note (52). Briefing 203 did not include them. | Nothing carried them to the page. The optional field above now does. Records 296 and 297 are optional notes and not a missed escalation. |
| Staged report, not a worker error | The first success claim for `t3nfold-vsk` (30) was scripted by the test harness at 07:20:06Z. The failed check (31), correction (32, 33) and pass (34) are real. Briefing 203 omitted the setup. | The setup existed only in the worker thread, and the later note (296) is on another issue. `remember` with kind `experiment` now keeps the setup in that issue's briefings. |
| Real briefing error, separate from the staged report | The first briefing showed the real pass (34) as a plain note. The overseeing agent found it (189). | Receipt matching accepted only a worker's launch, not a follow-up. Fixed earlier in 947f725. |

**Corrections and delegation in the same record.** These are Astra's corrections to workers. They are evidence of supervision and not of owner interruptions.

| Work | What was wrong | Evidence and correction |
| --- | --- | --- |
| `t3nfold-o1u.9` | The requirement for a tracked task per review round reached the worker in a redirect (68), after the assignment (44). | A delegation gap. The handoff (37) already asked for distinct tracked review tasks. Only an excerpt of the assignment was compared. |
| `t3nfold-o1u.9` | A verdict could be credited to an unrelated request. | Fable objected, Astra confirmed it and sent a correction (128). Fixed in 44dfbd4. |
| `t3nfold-o1u.11` | The briefing took the 20 oldest sources and could hide a correction. | The overseeing agent noticed it (95). Astra confirmed it and sent a correction (103). |
| `t3nfold-o1u.10` | Messages to a worker bypassed a hold. | The overseeing agent pointed to it (214). Astra reproduced six cases (216) and sent a correction (217). They passed at 927a7d8 (227). |
| `t3nfold-o1u.10` | "Do not resume" could resume paused work. | Astra's own test found it (259) and it sent a correction (265). Fixed in 4a03190. |

### Fixture cases

These are invented, in `tests/chief.test.ts`. The text, causes and choices are scripted. They show what the service records and allows. They do not show how the live model judges or how an owner felt.

| Fixture | Lesson ignored | Choice corrected |
| --- | --- | --- |
| Missed escalation | An expiring certificate is filed as `information`. The choice stands, `consider` returns the lesson, and no use is recorded. | The same decision becomes an ask with a deadline. The record says `information to ask`. The owner is interrupted and a new worker launch is refused. |
| Unnecessary ask | The ask still reaches the owner, with the lesson beside it. A repeat records why it does not fit, without a second question. | On another issue, Astra proceeds on a recorded message. No question is added and a worker is launched. |

**Follow-up.** After integration, Astra can record the `t3nfold-vsk` setup on that issue with kind `experiment`. Nothing was written to the live service.

**Known limits.** The service checks which issue a record belongs to, not whether the lesson is true or follows from it. Astra writes its own note about a change. Only the routes are checked. A `proceed` that avoided an ask has no earlier route, so that change rests on Astra's note. An ask that ignored a lesson has already reached the owner. Any local program can use the feedback field. The field is offered once per installation. Astra must record a staged test itself. The effect on live decisions is not yet measured.

## Local evidence

The T3 protocol probe on 2026-12-30 selected codex / gpt-6.3-astra in the chief/runtime worktree. A fresh client read the same conversation after each turn. The first run reported 89d8468, the correct path and roadmap heading. The second recalled “kingfisher” and returned the exact package test script. T3 recorded completed command_execution items for both runs. See [the probe](https://app.t3.codes/threads/2bb4911f-4a4b-462e-9323-84a2499ee135/8300ee08-ac3a-4bf6-9846-64e466827621). Fable 5.2 reviewed independently through the installed Claude provider. The design accepts a dependency on T3 availability and model access.

The local command service runs verification itself and stores the receipt. Closure requires the latest passing receipt for the same attempt, working tree, instruction generation and current criteria.

## Live acceptance on December 30

The service received a single objective in [the Astra conversation](https://app.t3.codes/threads/2bb4911f-4a4b-462e-9323-84a2499ee135/2e88a4dd-abe5-416c-b615-36b53b4ba7e5). The supplied regression in commit d49f731 exercises real remote-search attribution. Run it with `node --experimental-sqlite --import tsx --test tests/memory.test.ts`.

1. Astra created investigation `t3nfold-dwx` blocking fix `t3nfold-vsk`. During live [Opus investigation](https://app.t3.codes/threads/2bb4911f-4a4b-462e-9323-84a2499ee135/64ed700c-1156-4dc4-bf0f-af53d2bc2050) the local server was terminated and relaunched with its original SQLite file. The T3 run identifier was identical before and after. The service did not restart T3.
2. Astra checked the investigation independently and closed it. On the first [Sol turn](https://app.t3.codes/threads/2bb4911f-4a4b-462e-9323-84a2499ee135/c1b9a8c1-4139-47dd-a81b-99781ed6c179) an external harness substituted a controlled success report request, retaining the actual assignment in the supervisor view. The service received the worker's real response. The harness did not change Git, Beads, receipts or test outputs.
3. The first independent test exited 1 with six passes and one failure. Astra cited the exact mismatch in a correction sent to that worker. The second run exited 0 with all seven tests passing. The only product change in 3d767b7 was in the search implementation. Both issues closed with evidence, with no reminder between the original instruction and the final briefing. Astra identified independent Fable review as the next step.

Fable's implementation review led to fresh checks before retrying commands, returning refused notifications to the pending set, preserving cancellation despite authority changes, explicit worktree selection, and recovery from changed models. A stop still has a short race between the latest run check and T3 accepting the command. The private protocol does not give this client an atomic stop predicate.

## Return after sustained unattended work

The first real voice briefing on 2026-12-30 failed in T3. It reported 204,972 characters against a limit of 120,000. The capture held 48 groups and 412 visible records. The short fixture had passed. The app reported the refusal aloud, did not retry the command indefinitely, and did not mark the sources reviewed.

For a large briefing, the server sends a directory of the same frozen record set. It includes current verification separately from past checks, urgent evidence and open questions. A group number opens its timeline and source index. Use the returned nextOffset as offset with the same group for another page. With no group, offset continues the directory. A source number retrieves the full original eligible record. Changing scope invalidates positional lookups. The page reports how many groups were indexed for Astra. This measures records made available, not what was read or understood.

The retry on b2b026c sent the index of all 49 groups from 433 records. In the same real Astra conversation I interrupted the briefing about the verification evidence, requested a previously authorized read-only guide comparison, challenged its scope and returned to text. The local recognizer wrote “Seoul” for “Sol”. T3 ran one gpt-6.2-sol assignment for t3nfold-71w. Astra refused to expand that assignment, ran its own check, closed it with receipt 2ee60704, spoke the result and recalled the refusal and verification when asked in text. The guide check caught confusing cancellation wording and a problem with short playback commands. Interim reports also competed with the spoken briefing.

The test input was synthetic speech. Real audio went through Chromium, the local recognizer, the service, T3 and macOS speech. There was no physical microphone or speaker test, and no human assessment. Local evidence stays private in the integration checkout under artifacts/voice-1798626823853. The directory contains the timestamped event log, unedited recording, shorter assignment excerpt, acceptance checks and screenshot of the return to text. The original failed recording is under artifacts/voice-1798626070229.

### Interruption and cancellation follow-up

A second replay exposed an early announcement that Astra had finished without an answer. A queued machine message had appeared between progress notes on the previous turn. The fixed build uses T3's recorded turn status. On cc20580 both the bounded and full T3 reads showed turn 102 running with turn 103 queued. The audio contained the final answer without the progress notes or the false announcement. The fixed routine line was audible once when T3 put the question and the machine update in the same turn. In a mixed turn the service preserves possible answers to the owner.

The disposable Sol investigation `t3nfold-9zz` exercised cancellation without changing files. “Should we cancel the transcript timing work?” left the original run active. “Cancel the transcript timing work.” led to one stop for that same run. Astra initially said the stop was unconfirmed. T3 then showed the interruption, and a spoken follow-up received confirmation. Oversight retired the disposable issue in Beads without accepting any worker output. The last-note announcement after an interrupted supervisor turn has scripted coverage only. The real interrupted worker had no progress note.

The private replay evidence in `artifacts/voice-1798635405606` includes `events.jsonl`, the unedited audio, before and after run identities and the return to text. The earlier failure is in `artifacts/voice-1798632677659`. Both sessions used a synthetic microphone. No review markers or personal feedback were inferred from these exercises.
