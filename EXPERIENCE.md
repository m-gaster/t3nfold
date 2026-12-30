# Returning to Astra (t3nfold-o1u.15)

Status, 2026-12-30: the design is accepted and all five stages are built on `chief/experience`. It is not merged or live. The faults and measurements below describe the page at `bff539c`, before any stage.

| Stage | State |
| --- | --- |
| 1. State | Built. See [What each stage showed](#what-each-stage-showed) |
| 2. Pages and layout | Built |
| 3. Evidence | Built |
| 4. Redirect | Built |
| 5. Grouping | Built |

**Replaced since.** [Conversation first](#conversation-first) changed the layout of the Astra page. Where it differs from the text below, it holds.

**What was kept, changed and removed, and why.** Each row names what was observed. Two kinds of evidence stand behind this document:

- **Observed on an integrated page.** Independent reviews of builds, reported to me by the overseeing Astra. I have their findings and not their captures. Record R291 comes from the real session, and I have not seen its text.
- **Scripted.** My tests and measurements, and the independent rerun `c90dfc88` of the browser suites after `90b4640`. They use invented data, a stand-in T3 and a scripted Astra. They show what the page and service do, and nothing about what the real Astra or owner would do.

| Observed | Where | Decision |
| --- | --- | --- |
| With panels open the conversation was 88 pixels high and Send was below the screen | Independent review `27912b60` of the baseline `bff539c`. My measurements below agree | **Changed:** panels sit beside the conversation or share its space. Send is always in reach |
| **Latest** covered message text on desktop and phone | Independent review of the integrated build `190c197` | **Changed:** it has its own space beside Send |
| "502 new records" on the card beside "433 new" in Evidence | The same review | **Removed:** record totals outside Evidence. **Changed:** the total there names its capture time, and newer activity has its own line |
| A scripted Astra could send a chosen redirect to another issue's worker | Independent isolated browser probe `2a7e2ae9`, after `d6adbd5` | **Changed:** the service binds the choice to its issue and worker. See [Redirect](#redirect) |
| The fixed routine line folded a worker's report that could name a blocker | Implementation review `5n6` | **Changed:** a turn with an open report is never folded. Its text is on the page in one case only, given in [Conversation](#conversation) |
| An unrelated typed question ended the wait for a chosen redirect, and the other issue's worker got the words | Independent isolated probe `91bc3574`, after `aa4d5c2` | **Changed:** other messages no longer end it |
| A stopped worker was chosen again and started by the new reply. The first choice came back as open, and the next reply was credited to it | Independent reproduction `e2d2985e`, after `0509b44` | **Changed:** a choice that has ended is stored as ended and cannot come back |
| A choice on a closed objective held back all other steering without end | The same review | **Changed:** a confirmed closure ends it |
| About 150 mechanical records and dozens of automated turns with nothing to decide | The real session, R291 | **Kept:** every message and record. **Changed:** the page opens at the owner's last exchange, and closed routine work folds |
| No request for owner input in the visible records of four finished objectives. Two defects missed inside, then caught from outside | [SUPERVISION-EVALUATION.md](SUPERVISION-EVALUATION.md) | **Kept:** the banner and requests appear only for something real. Their use in a real session is still unobserved. **Kept:** a passing check and a worker's claim stay labelled apart |

**Settled since the first review**

1. Astra's conversation is the page that opens.
2. A worker waiting for the owner shows at once, without waiting for Astra to ask.
3. "Return to experiment" means both: reopening a test setup at the same place, and a reviewed setup returning with new work on its issue.
4. A question past its deadline keeps its banner everywhere.
5. The page speaks only for visible work and never hints that something is excluded.
6. There is no way to waive a coverage gap. Lost history and lost coverage of active work are different things, and each stays on the page until it is restored.
7. Leaving Astra ends Talk. A notice about unsent words stays.
8. Work is built in five stages, with grouping last.

## What is wrong now

The return to design for is about 150 mechanical records, dozens of automated turns and no decision waiting. It has two sources, and neither is the mock:

- The overseeing Astra supplied record R291 from the real session. Its text is not in the evidence I was given, so I cite it without describing it.
- [SUPERVISION-EVALUATION.md](SUPERVISION-EVALUATION.md) studies the same supervision against primary records.

Everything measured below uses invented data of that size. I measured it with mocked data in Chromium. Heights are in pixels. The page code is the same at `4d8d8b1` and `bff539c`.

| Open | Phone 390 × 844: conversation | Phone: bottom of Send | Desktop 1360 × 850: conversation | Desktop: bottom of Send |
| --- | --- | --- | --- | --- |
| Nothing | 461 | 817 | 452 | 817 |
| Sources | 156 | 817 | 145 | 817 |
| Sources and feedback | 88 | **993, off screen** | 88 | **969, off screen** |
| Also the summary editor | 88 | **1227, off screen** | 88 | **1204, off screen** |
| Sources, window 500 high | 88 | **656, off screen** | 88 | **665, off screen** |

Other faults, each with how it was found:

1. **Automated turns bury the owner's exchange.** With 40 of them, the phone conversation is 15 screens long. The reply to the owner's last message is off screen on opening. (Measured)
2. **Talk's notice is cut.** The phone shows 291 of the 494 pixels its opening notice needs. (Measured)
3. **"Your inbox is clear." can be false.** Focus and Inbox do not consider Astra's questions, an unconfirmed message or an unread tracker. (Code)
4. **A late question is hidden.** At its deadline it loses its banner and drops into a closed list. (Code)
5. **Exclusion shows through.** If a project with linked work is excluded, every check fails with "Project unavailable or excluded", and the page shows it. (Reproduced in a temporary test)
6. **Counts mix new and reviewed records.** "10 sources" includes background. (Code)

**Correction to the first proposal.** It said that every note sent to Astra is cut to 380 characters. Only the notes chosen for an objective's timeline are sent, and only those over 380 characters lose their middle. The first 247 and last 133 remain, and Astra can open the full record by its number. The page always has the full text. A setup's limits can still fall in the missing middle, so setups are sent whole since stage 3.

## What the page may say about requests

One function decides this for Astra, Focus and Inbox. The first matching state wins.

| State | Any of these | Heading |
| --- | --- | --- |
| **Needs you** | An unanswered question, late or not. A request in Astra's own thread. Anything open in the Inbox, including a waiting worker. A spoken message that did not reach Astra | The first item, then "2 more" |
| **Cannot confirm** | See the list below | "Cannot confirm requests in visible work" and the cause |
| **On hold** | A question on paused work, an answer Astra has not yet recorded, a choice awaiting review, or a live request the owner put in Later | "No requests to answer in visible work. 1 question is on hold." |
| **Quiet** | None of the above | "No requests in visible work." If history is incomplete: "No requests in visible work, but its history is incomplete." |

Order within **Needs you**: question before its deadline, late question, Astra's own request, unsent message, then the Inbox in its present order. One thread is counted once.

**Cannot confirm** applies when any of these is true:

- The page has had no answer for 15 seconds, or T3 is offline.
- Astra's last complete check is over 60 seconds old. It runs every 15 seconds and must read T3 and the tracker of every visible linked project without an error.
- The Inbox's last successful read is over 90 seconds old. It runs on its own timer, every 30 seconds. The service reports both ages, because the page receives no new Inbox data when nothing changed.
- Astra's thread is missing, unknown or stopped by an error.
- A message to Astra or to one of its workers is unconfirmed. The card says whether it will be retried. Typed ones are. Spoken ones are not.
- The Inbox is still being read, could not be read, or contains an unclear conversation.
- An active assignment has no readable worker: its thread is missing, its state is unknown, or it no longer matches the assignment.

Each cause is a line of its own. It goes when that thing is next read successfully, and the others stay.

**Incomplete history is separate.** An old record whose conversation is gone says nothing about whether active work is waiting, so it does not cause **Cannot confirm**. It does stop the page from giving an unqualified quiet: the heading says that the history is incomplete, and the fixed sentence below stays under every state. Review, restart and time do not clear it. Only restoring the conversation does. The owner cannot dismiss it.

If something needs the owner and coverage is also incomplete, the item shows with the cause beneath it. Agent suggestions, information, Later items without a request, and objectives not verified at capture never block Quiet. Each adds one line with a count.

**Wording.** Every state speaks of visible work, whether or not anything is excluded, so the wording itself tells nothing. The page never says "nothing needs you" or "all work". Focus and Inbox use the same headings.

**Excluded activity.** Excluded projects and threads are removed before any state, count, error, age or label is worked out. They cannot cause **Cannot confirm**, and no message mentions them. Two present messages do and will change: the error in fault 5, and "Some captured sources are outside the currently visible scope". Records the owner excluded leave a briefing without comment. Records missing for another reason show one fixed sentence: "Some recorded activity is unavailable." It has no number, name, project or time. An address that cannot be opened gives one reply for every reason. Text already written in Astra's conversation is not filtered, as now.

**Archiving is not exclusion.** Archiving a thread or project in T3 only stops T3 listing it. This service then treats it as missing, and does not say why.

| | Archived in T3 | Excluded in t3nfold |
| --- | --- | --- |
| Its records | Kept. Astra's search can still find them | Kept in the local database. Not read by Astra, search, briefings or the page |
| On the page | "Some recorded activity is unavailable." with no name. Active work gives **Cannot confirm** | Nothing, and no hint |
| Verified outcomes | Can still show from the local receipt | Hidden |
| To undo | Unarchive in T3 | Include it again |

To keep something private from Astra, exclude it. Archiving is for tidying. If both apply, exclusion wins. Neither deletes Astra's records or words already in its conversation. Excluding a thread also clears the records of your own actions on it, as `README.md` says.

**Accepted limit: excluded work can stall.** If the owner excludes a thread after Astra assigned work there, its requests appear nowhere and Astra may not act in it (`permitted` in `src/chief.ts`). The work can wait indefinitely under "No requests in visible work." That heading is still true, but the stall is not shown. The page must not reveal it, so `README.md` and a permanent line in the exclusion settings will say: "Astra cannot see or continue work in excluded projects and threads. Work already assigned there may wait until you include it again." The line is the same for everyone. Links, assignments and authority do not change.

**Banner.** Urgent and late questions share it: "Astra needs you by 5:00 PM" or "Astra needed you by 3:00 PM. Still open." It shows on Astra, Focus, Inbox and inside every dialog, which would otherwise cover it. It ends when the question is answered, withdrawn or put on hold. **Answer** opens that question.

## The three pages

The header has **Astra**, **Focus** and **Inbox**, in that order.

- **Astra** opens first. From the top: status with Talk, the return card, the conversation and the composer. The card shows the state above, the visible projects and when they were checked, **Get briefing**, and a link to the owner's last message. A worker's request uses the same buttons as in Focus and names its issue ID. Neither the card nor the **Evidence** link carries a record total: a count of routine records reads like work waiting. Decisions waiting for the owner and gaps in coverage still show.
- **Focus** keeps its one-decision layout, controls and saved selection. It no longer opens first. Its empty page uses the shared state instead of "Your inbox is clear." **Give Astra an objective** goes to the composer.
- **Inbox** keeps its tabs, order, preview and keys. When Astra has a question, a hold or an unconfirmed message, one Astra row sits at the top of the first tab, which is labelled **Open** (named `Inbox` in the code), and leads to it. Rows for Astra's workers show the issue ID. The empty text uses the shared state.
- **Keys.** **A** goes to Astra and its composer, **F** to Focus, **I** to Inbox. On load the composer does not take focus, so keys work and a phone keyboard stays closed.

Opening any page sends nothing and marks nothing reviewed.

## Conversation

**Finding the last exchange.** This works for all history, including the 40-turn case above, and is what fixes fault 1. It hides nothing.

- The card always has **Your last message, 9:02**. One click puts that message at the top of the conversation with Astra's next words below it.
- On return, the page opens there by itself if automated turns have pushed it off screen. If the owner left a reading position in that tab, the position wins and the link remains.
- **Latest** goes to the end. It sits in the composer beside Send, in its own space, so it never covers a message. Every message stays in its place, so replies that cannot be matched with certainty are still read in order.
- The owner's last message is the last one typed or spoken in the app, or typed in T3. If the loaded history has none, there is no link.

**Grouping new routine turns.** This is a separate improvement, built last. It does nothing for existing history, because no earlier turn has the fixed line or the stored record number. Neighbouring turns are grouped as "12 routine updates, 9:02 to 9:40: 5 assignments, 4 checks passed, 3 closures". Opening the group shows every original message in order, the records behind it and their threads. Nothing is deleted or rewritten.

A turn is grouped only if **all** of these hold:

1. The service sent the message that started it, and the message still matches that delivery.
2. The turn has finished, is not the latest one, and holds no owner, spoken or unrecognized message.
3. No earlier message from the owner is still waiting for a finished reply.
4. Every record made during the turn is an assignment, a follow-up, a finished worker report, a passing check or a closure, and there is at least one. A worker report counts only if the same turn then closed its issue.
5. Astra's whole reply is exactly "Routine: update recorded."

A report can name a blocker, and the fixed line does not say whether it does. A closure needs a passing check and stated evidence, so it settles the report. Without one the turn stays in full.

The report's own text shows in the conversation, as "Worker's own claim", only if the report came with that automated message, its thread is visible, and Astra's first reply was the fixed line. It is the text the service stored, which is at most the last 1,800 characters of the worker's final message. Otherwise the page says "Worker activity received", as before, and the report is in Evidence and T3. That covers earlier history, turns where Astra wrote something else, and a report that Astra had already acted on before it was delivered.

Everything else stays in full. That includes direct replies, acknowledgements, blockers, refusals, failed checks, test setups, decisions, spoken messages and anything unclear. A worker report is the worker's claim, and the group labels it that way.

Rule 5 needs one sentence in Astra's guide: use that line when an automated turn leaves nothing to tell the owner. I chose it over judging the wording of replies, because a reader that looks for blockers in prose will sometimes miss one. If Astra writes anything else, the turn stays visible. Rule 2 needs T3's run IDs, which show that no later message joined the turn. Rule 4 needs each message to Astra to store the number of the last record before it, and an automated one to store the records of the events it carries. A worker's report is judged with the message that brought it, not with the turn during which it arrived. Excluded records are left out, as everywhere. If any rule cannot be checked, the turn stays in full.

## Evidence

The top line states what was frozen: "Captured 4:43 PM · Sample app · 150 new records, 12 reviewed before." These totals belong to that capture and appear nowhere else.

Activity after the capture has its own line: "Newer activity: 3 records since this capture, the last 4:50 PM. Not included below." A record counts there only if its own time is later than the capture's. Nothing is worked out by subtracting one total from another, because reviews and exclusions change totals without any new activity.

Each objective is a row with its title, project and **issue ID**, so equal titles stay distinct. A closed row shows:

- **At capture, 4:43 PM:** the text of `verificationLabel(verification)`.
- **Checks:** "New: 1 failed, 1 passed. Reviewed before: 1 failed."
- **Records:** "8 new, 2 reviewed before."
- Links to its original threads and to **Test setup**, if one was staged.

Opening a row starts with a comparison. Every cell links to its record.

| | Reviewed before | New |
| --- | --- | --- |
| Worker's claim | Export passes · 51 | Fixed the range · 64 |
| Independent check | Failed · 52 | Passed at `3d767b7` · 66 |
| Astra's direction | – | Restore the monthly range · 60 |
| Closure | – | No closure receipt in this briefing |
| Test setup | First report was staged · 49 | – |

Each cell shows the latest record of that kind and "+2" if there are more. A dash means none in this briefing. It does not mean none exists. The closure cell says "No closure receipt in this briefing" when neither column holds one. Earlier checks and notes stay in the row even when the present verification is unavailable. On phones the two columns stack under each label. Below it, all records follow in time order. Routine notes are collapsed as "Show 7 notes". A setup's full text is always open.

Rows with questions come first, then failed, unavailable and unverified, then the rest.

**Review scope.** The button gives the exact effect: "Mark 150 new records reviewed", and beneath it "Includes 96 not shown in closed rows and notes. Leaves 12 reviewed earlier. Later records are not included." Each open objective has its own button for its own records. The page sends the listed record numbers. The service still refuses any that were not new in that briefing. Reviewing answers no question.

**Feedback** stays one closed, optional line at the end of Evidence, saved or dismissed once.

## Place and drafts

| Address | View |
| --- | --- |
| none | Astra |
| `#focus`, `#inbox/<tab>` | Focus, Inbox |
| `#evidence/<briefing>/<objective>/<record>` | Evidence at that record. The last two parts are optional |

The objective part is the group's existing key, which holds the project and issue ID and not the title. Back, reload and returning from T3 restore the view, open rows and scroll position. An older briefing opens through the existing scoped lookup, exposed to the page as `GET /api/chief?briefing=<id>`. It keeps its capture time and current exclusions apply. If a record is unavailable, the page opens its objective or briefing with the one fixed sentence.

Drafts and unconfirmed command IDs are kept in `sessionStorage`, so they survive a reload in that tab. A retry then reuses its ID and cannot send twice. They can still be lost if a phone discards the tab or the owner closes it.

## Redirect

**Redirect** on an objective opens the composer with a removable label, "About app-7 · Export range · Sample app". The label has its own draft. An unrelated draft is untouched and returns when the label is removed or the message is sent.

1. The page sends the owner's words, and apart from them the project, issue, briefing and the worker the issue had when **Redirect** was chosen. The service refuses the message if that is no longer the issue's worker. The draft stays, and choosing **Redirect** again uses it for the new worker.
2. Astra gets the words with the issue and worker named, and calls the existing `redirect` or `follow` with them and the new generation.
3. The service refuses a thread that is not that issue's current worker, an old generation, a paused issue, and work under an always-ask rule. A held issue refuses it only if the worker can edit. A read-only investigation can still be redirected during a hold, as now.
   The choice stays open until T3 confirms a reply to the chosen worker that carries it out. Questions, approvals, other typed messages and a restart of the service leave it open.
   It also ends, for good, when one of these is confirmed: a newer choice on the same objective reached Astra, T3 shows that the worker was stopped after the choice, or the tracker shows that the objective is closed. The reason is stored with the choice. Starting that worker again, a new worker, a restart of the service or reopening the objective does not bring it back.
   - With one choice open, a reply to its worker carries it out. With more than one, each reply must cite the choice it is for.
   - While any is open, every other `follow` or `redirect` must cite a message the owner typed, with a reason. "global" alone is refused, and so is a message under an exclusion.
   - Citing a choice for another issue or worker is always refused, and it does not authorize a new assignment on another objective.
   - A choice that has ended cannot be cited for any reply or assignment, even if it had been carried out. Nobody inherits the words. The row says that the worker was stopped or replaced, or that the objective was closed, before the message reached the worker. Other steering then needs no citation.
   - What is not confirmed ends nothing: a newer choice or a stop that T3 has not confirmed, or a tracker that cannot be read.
   - If a reply was still unconfirmed when its choice ended, it is not sent again, and the row says that T3 has not confirmed whether it reached the worker first. If T3 then shows it, the row says it was sent.
   - The end of a choice that no confirmed reply carried out is recorded under its worker's thread, without the owner's words and without saying that anything was delivered. Excluding the thread or project hides the record and the line in the row. If it was already excluded at that moment, only the reason stored with the choice is kept.
   - A paused or held target takes nothing until it is resumed or settled. Other work goes on if it cites its own message.
   - A refusal sends nothing, stores nothing for retry and does not say which objective is open. `status` lists open choices to Astra, without excluded ones.
   - The cited message IDs and the reason are stored with the reply and in its record, under the worker's own thread and issue. The cited words are not copied, because they can concern other work.

   The service compares stored IDs and never reads the owner's words to decide.
4. The objective then shows the reply that carries it out, and whether T3 confirmed or refused it. Until then it says "Sent to Astra", never "Worker redirected". Closed objectives have no **Redirect**. It also says: "Your message means earlier passing checks on all open work need checking again."

In the conversation the message shows the owner's words and a link, "About app-7", which opens that objective in the briefing it was chosen from. The IDs stay in the link, in the record behind the message and in what Astra received.

**Limits.** If Astra cites a different real owner message and gives a false reason, the service cannot tell. The reason is not judged, but both are on record. A choice ends only when the service sees the cause in one of its regular checks. A worker stopped and started again directly in T3 between two checks, or an objective closed and reopened between two, does not end it. A closure in an excluded project is not read until the project is included again. A worker that failed and was replaced leaves its choice open until the owner chooses again or the objective closes. If the real T3 briefly shows a run as interrupted while a new message takes over, the choice would end early, and the owner would have to choose again. I have not seen whether it does. Work that rests only on standing instructions waits until the owner types a message for it. `stop` is not bound, so a worker can always be stopped.

That last line is needed because there is one shared generation. Any typed message raises it, so every open objective's passing checks read as unverified in the next briefing, not only this one's. This does not change.

## Layout, phone and Talk

Evidence, Decisions and Summary become panels in the page and no longer stack above the conversation or cover it. One panel is open at a time.

- **Wide, 900 and up:** the panel sits beside the conversation.
- **Narrow, 750 high or more:** the return card shrinks to its heading. The panel and conversation share the space, and each scrolls by itself.
- **Under 750 high,** as on small phones, with a phone keyboard or on its side: a **Status / Conversation / Evidence** switch shows one at a time. Status is the return card, so **Needs you** and its controls get the full space. The composer drops to one line.
- **Under 600 high:** the logo also hides and navigation joins the status row.

Fixed parts stay on screen in all of these: banner, status with **End conversation**, Talk's notice, the switch, composer and Send. Under 750 the banner is one line with the deadline and **Answer**. The full question is in Status, which opens first when something needs the owner.

Expected heights on a phone, to be measured when built:

| Size | Banner | Status and navigation | Talk notice | Switch | Composer | Left for the chosen view |
| --- | --- | --- | --- | --- | --- | --- |
| 360 × 640 | 44 | 100 | 60 | 44 | 56 | 336 |
| 390 × 500 | 44 | 44 | 60 | 44 | 56 | 252 |
| 844 × 390 | 44 | 44 | 60 | 44 | 56 | 142 |
| 360 × 380, keyboard open | 44 | 44 | 60 | 44 | 56 | 132 |

Resizing changes only the layout. It must not reset the panel, draft, focus, scroll position or Talk.

**Talk.** The notice wraps and is never cut with "…". Beyond three lines, or two when the window is under 600 high, it scrolls in place. **End conversation** keeps its full label. Opening or closing a panel does not end Talk. Leaving for Focus or Inbox ends it, and so does opening a dialog that would cover **End conversation**, so the microphone is never on without a visible End. A notice about unsent words stays on the card after leaving, returning and reloading. It comes from the service's existing `unconfirmed` list, which ends when a later message is delivered. Approvals still need the screen.

## Stages

Each stage is its own reviewed commit series, with its cases passing before the next starts. The product is usable after each.

| Stage | Contents | Main files | Cases |
| --- | --- | --- | --- |
| 1. State | State rules, card, banner, worker waits, wording, exclusions. The card starts in the present side panel. Focus and Inbox get the corrected empty text | `src/chief.ts`, `src/chief-briefing.ts`, `src/chief-memory.ts`, `src/server.ts`, `web/attention.ts` (new, with a table test), `web/main.tsx` | 2 to 7 |
| 2. Pages and layout | Astra first, card moved to the page, last exchange, panels, phone layout, Talk, drafts | `web/main.tsx`, `web/style.css`, `web/index.html` | 1, 19 to 25 |
| 3. Evidence | Comparison, review scope, addresses. Whole setups on the page and in what Astra receives | `src/server.ts`, `src/chief-briefing-synthesis.ts`, `web/evidence.ts` (new), `web/main.tsx` | 10 to 16 |
| 4. Redirect | Label, own draft, recorded result | `web/main.tsx`, `src/chief.ts` | 17, 18 |
| 5. Grouping | Fixed line, stored record number, groups | `src/routine.ts` (new), `src/chief-protocol.ts`, `src/chief.ts`, `src/chief-memory.ts`, `web/main.tsx` | 8, 9 |

Each stage updates its tests and `CHIEF.md`, `README.md` or `VOICE.md`. Existing tests that start on Focus or open the side panel change in stage 2.

Grouping is measured by itself: rows and screens of conversation before and after, on the same turns, with the share that qualified. Its result is never used as evidence that existing history got shorter. If it fails review, stages 1 to 4 stand without it.

No new dependency or table. Links, authority, review and dispatch rules do not change.

**t3nfold-xhh** owns the backend causes, the cleaning of tracker error text, the briefing synthesis and `web/verification-label.ts`. It was merged in `2b6e17b`. This work imports the helper and adds no wording.

## What each stage showed

All figures here come from mocked or isolated runs on 2026-12-30.

### Stage 1: state

- `tests/attention.test.ts` covers the state table. Four tests in `tests/chief.test.ts` cover the service: separate outages that clear one at a time, exclusion without a trace, history that stays incomplete through review and restart, and late, held and unconfirmed items.
- `tests/experience-browser.mjs` covers the page: each state on Astra, Focus and Inbox, a service that stops answering, approval of a waiting worker from the card, and a missed deadline on every page and in a dialog.
- With a late banner, a question and Talk's longest notice, **Answer**, **End conversation**, the composer and Send are all in reach at the seven sizes. The conversation was only 88 pixels high in that case, which stage 2 fixes.
- Talk's notice wraps to three lines and then scrolls.
- With a read-only T3 grant the page says "Astra cannot reach T3", because Astra needs permission to act.
- Exclusion wording was removed from five messages in `src/chief.ts` and `src/chief-briefing.ts` and one on the page. A briefing whose scope changed is still refused.

### Stage 2: pages and layout

- `tests/experience-browser.mjs` uses the return described above. With 150 new records and 82 ungrouped messages, the owner's last message is at the top of the conversation on opening, with Astra's reply below it, on desktop and phone. Nothing is sent and no alert shows. One click returns there from the end.
- A place left in the tab survives a visit to Focus and a reload. So do the message, an answer and feedback. A retry after a lost response and a reload uses the same command ID.
- Heights in pixels with a late banner, its question, Talk's longest notice, Evidence and feedback open. The summary editor and Decisions were checked at the same sizes. **Answer**, **End conversation**, the composer, Send and the panel's close button are in reach in each, and the page itself does not scroll.

| Size | Panel | Conversation | Status |
| --- | --- | --- | --- |
| 1360 × 850 | 638 | 160 | with the conversation |
| 1024 × 768 | 536 | 160 | with the conversation |
| 390 × 844 | 173 | 173 | its heading only |
| 360 × 640 | 334 | 334 | 334 |
| 390 × 500 | 260 | 260 | 260 |
| 844 × 390 | 150 | 150 | 150 |
| 360 × 380 | 140 | 140 | 140 |

- Under 750 high the last three columns are one view at a time, each one tap away.
- Resizing 390 × 844 to 390 × 500 to 844 × 390 and back keeps the text, cursor, panel, message being read and the same Talk session.
- At 430 wide or less, **Voice** (there **Talk with Astra**) and **Autonomy** move to the **…** menu to make room for the three pages.
- The raw text of a failed check is closed under **What the last check reported**. The card already states the cause.
- Which panel is open did not survive a reload in this stage. Evidence has an address since stage 3.

### Stage 3: evidence

- `tests/evidence.test.ts` covers the comparison, the counts, the order of rows and that a setup is sent whole while a long note is cut. `tests/chief.test.ts` covers newer activity: it is told apart by its own time, and an exclusion removes it at once.
- `tests/experience-browser.mjs` covers the page at that size: totals and capture time only in Evidence, newer activity after the capture, two objectives with the same title, the comparison, notes, a setup reopened at the same place after a reload, an earlier briefing, and an address that cannot be opened.
- **Latest** is measured at all seven sizes with the conversation scrolled away from its end. It touches neither a message nor Send.
- `tests/briefing-browser.mjs` runs the real service with an invented tracker that fails with a marker word in its error. The marker is absent from `/api/chief` and from the page during the failure, after a restart and in an earlier briefing. An unreadable tracker and a missing closure keep their different explanations through the restart. Excluding the thread, or a check still running, gives the generic one at once. A tracked issue that is gone reads "A tracked issue is missing from its task tracker.", without its ID.
- The number on **Mark new records reviewed** equals the number of records that change in the database.

### Stage 4: redirect

- `tests/redirect-browser.mjs` runs a redirect from the page through the real service, command socket and an isolated Beads tracker, against the stand-in T3. Two objectives share a title. The page sends one message, to Astra only. An old generation, the other worker's thread and the other issue with its own worker (the probe `2a7e2ae9`) are refused with no delivery, and the row still says that no new direction is recorded. The accepted redirect is one message to the intended worker. An unrelated question sent from the page (the probe `91bc3574`) changes none of this, and two open choices each reach only their own worker. A worker stopped after the message was sent, chosen again and started by the new reply does not bring the first choice back (the reproduction `e2d2985e`), and other steering needs no citation. A worker assigned after a stop takes nothing, and the row says so. Closing the objective in the isolated tracker ends an open choice and frees the other worker. A draft for a worker that was replaced meanwhile is refused and kept. The other objective's passing check reads "Open work unverified" in the next briefing, with the check still listed. With the tracker hanging, the page says after a minute that Astra's work has not been checked, and recovers by itself. Astra is scripted, so this does not show which issue the real model would pick.
- `tests/chief.test.ts` covers each way a choice ends, through a restart, a new worker and reopening, the causes that are not confirmed, a reply that was unconfirmed at the end, and the record and its exclusion. It also covers the hold, where a worker that can edit is refused and a read-only one is not, a paused, stopped, closed or replaced target, a choice kept through a question, an approval and a restart, two open choices, the stored basis of other steering, an unconfirmed direction, both exclusions, and the other objective's pass reading unverified afterwards.
- `tests/experience-browser.mjs` covers separate drafts, a reload, a lost answer retried with the same command ID, and every wording of the result.
- The issue ID in the label is never cut at any of the seven sizes. The label costs a line on phones. At 360 × 380 with a late banner and Talk on, the conversation is then 112 pixels high instead of 140.

### Stage 5: grouping

- `tests/routine.test.ts` covers the wording and the turn: the old wording "Routine update recorded.", other near copies, extra text before or after the line, an owner message before, during or after the turn, a start that the service did not send, missing run IDs, and the latest turn. All stay in full.
- `tests/chief.test.ts` covers the records through the service. A worker report with a passing check and a closure is grouped. A report with only a follow-up or a passing check, a failed check, a staged test, a decision, a remembered note that calls itself an assignment, and a turn without the stored number are not. Groups are the same after a restart, and excluded work is not named in one.
- `tests/experience-browser.mjs` covers the page. Opening a group shows every message in order with the text the page showed before grouping, then its records and links to their threads. As before, an automated message reads "Worker activity received", and its full text is in T3.
- Measured on one set of 40 invented automated turns, 24 of them closed and routine, 8 with an open report and 8 where Astra said something, with the same messages before and after:

| Size | Rows before | Rows after | Screens before | Screens after |
| --- | --- | --- | --- | --- |
| 1360 × 850 | 82 | 42 | 16.1 | 9.6 |
| 390 × 844 | 82 | 42 | 21.6 | 14.3 |

- Open reports add length that was not on the page before. The share of 24 in 40 was chosen for the test. It does not predict how often the real Astra qualifies. Newly ready work is not on the list in rule 4, so a turn that brings it stays in full.
- Nothing is grouped if the loaded history has no owner message, because rule 3 cannot then be checked.

## Acceptance criteria

All use mocked responses, or the isolated service with the stand-in T3. None uses live data. Sizes are 1360 × 850, 1024 × 768, 390 × 844, 360 × 640, 390 × 500, 844 × 390 and 360 × 380. The last stands for a small phone with its keyboard open. From stage 1 on, the composer and Send must be in reach at all of them with a late banner and Talk on.

| # | Case | Must hold |
| --- | --- | --- |
| 1 | 150 records and the same 40 automated turns measured above, all legacy: no fixed line, no stored record number. Nothing waiting | "No requests in visible work." No alert. No message sent on load. All 82 messages are present and ungrouped. The last exchange is on screen on return without a click, and after one click from anywhere else, on desktop and phone |
| 2 | Each condition in the state table, alone and with 150 records | The stated heading. The quiet heading appears nowhere on Astra, Focus or Inbox except in Quiet |
| 3 | Going stale: stop T3, break the tracker, stop only the Inbox's reads, stop answering the page, then restore each | Quiet disappears once the matching limit passes: 60 seconds, 90 for the Inbox, 15 for the page. The page may take one more poll. It returns only after the failed read succeeds |
| 4 | Excluded project and thread, each with a request, a failed check and an unread tracker. Also a thread excluded after assignment and after capture | Page and `/api/chief` match a run without them, apart from text already in the conversation. No wording hints at exclusion. The settings line is present with and without exclusions |
| 5 | Records in a missing thread, then the thread restored | The qualified quiet heading and the fixed sentence, still there after review and restart, with nothing to dismiss them, and gone once restored. An active worker that is missing gives **Cannot confirm** instead. The page and `/api/chief` contain neither the thread ID nor its text |
| 6 | A question passes its deadline | The banner stays on Astra, Focus, Inbox and in an open dialog, and after a restart. It ends on answer |
| 7 | Worker waits before Astra has asked | On the card and in Inbox once each, with its issue ID. Approving reaches that thread |
| 8 | Mixed turns: routine, failed check, blocker, refusal, setup, direct reply, acknowledgement, spoken, interrupted by the owner, missing provenance, copied fixed line, altered start | Only the fully routine ones are grouped. Each other text is visible without a click |
| 9 | Open a group | Every original message, in order, with its text unchanged |
| 10 | Two objectives with one title | Different issue IDs, addresses, drafts and review buttons |
| 11 | Comparison with new and reviewed records | Each cell opens the right record. Background never counts as new |
| 12 | Review with closed rows, one objective, late and excluded records | The button's number equals the records changed in the database. All others are unchanged |
| 13 | Stale status, `t3nfold-egh` | A closed row shows open work unverified beside 2 earlier passes, before and after restart. The test fails if the status line is removed |
| 14 | Causes, `t3nfold-xhh` | A missing closure, an unreadable tracker and a hidden thread show the helper's exact text in the closed row. The hidden one is generic |
| 15 | Setup over 380 characters | Whole on the page and in the packet. Back from T3 and after reload it is at the same place. It returns with new work after review |
| 16 | An address in an older briefing, and one that is excluded or invalid | The first opens with its own capture time. The others look the same as each other |
| 17 | Redirect, equal titles, unrelated draft | One owner message to Astra. After the scripted call, one message to the intended worker and none to the other. The unrelated draft is unchanged |
| 18 | Redirect with an old generation, a wrong thread or a paused issue. During a hold, once to a worker that can edit and once to a read-only one | All are refused except the read-only one, which is sent. A refusal never shows as redirected. The notice about other checks shows, and another objective's pass reads unverified in the next briefing |
| 19 | Reload with a message, an answer, feedback and an unconfirmed send | All drafts return. The retry uses the same command ID |
| 20 | Every size, every panel, with a late banner, a **Needs you** card with its answer form, Talk on with its longest notice, feedback open and the summary editor open | Banner, **Answer**, composer, Send, End and the whole Talk notice can be reached without page scroll. The question can be read in full and answered. No sideways scroll |
| 21 | Narrow, 750 high or more, panel open, everything in case 20 | Conversation at least 160 pixels high |
| 22 | Under 750 high, everything in case 20 | Status, Conversation and the panel are each one tap away, and whichever is shown is at least 130 pixels high. With a redirect label at 360 × 380, 110 |
| 23 | Resize 390 × 844 to 390 × 500 to 844 × 390 and back, while typing, with a panel open and Talk on | Same text, cursor, panel, record and reading position. Talk is still the same session |
| 24 | Longest Talk notices: a long sentence, a failed message, an ending with unsent words | Full text can be read. The unsent warning is still there after visiting Focus and reloading |
| 25 | Feedback | Closed at first, saved or dismissed once, sends no message |

**Screenshots,** desktop and phone: Quiet with 150 records and legacy turns, Needs you with a late banner and Talk on, late banner on Focus, Cannot confirm, On hold, a group closed and open, comparison, test setup, redirect label, and each panel with Talk on. Also the phone at 500 high and on its side.

The existing unit and browser tests must pass.

**Not covered by these tests:** a real phone's keyboard, real speech, whether Astra uses the fixed line correctly, and whether it redirects the right issue. The last two need a supervised trial with the real model, which needs separate approval.

## Conversation first

Built from [the reviewed plan](studies/astra-continuity-plan.md) on `design/astra-continuity`. It replaces the status bar, the return card, the side panel's second set of names and the phone's **Status / Conversation / Evidence** switch.

- **Above the conversation, always on screen:** the deadline banner, one line when the state is not Quiet or history is incomplete, the first request with its controls, and Talk. The line names an unconfirmed message first, with whether it will be retried. It opens **Status**.
- **Workspace:** Status, Evidence, Objectives, Decisions and Summary, one at a time. Only the owner opens it. **Esc** and **Close** return to what opened it. Sending a message closes it unless it is pinned. An address with evidence still opens at its record.
- **Sizes:** from 900 wide it is beside the conversation. Narrower and at least 750 high with no request waiting, both show. Otherwise it takes the conversation's place, and closing it brings the conversation back at the same message. This replaces case 21, and the three tabs of case 22.
- **The first request** is shown in one place. While **Status** is open it is there. Under 450 high there is no room for it above the conversation, and the line or **Answer** opens it in **Status**.
- **Working** and **Ready** no longer have a place of their own. The message box says when Astra is working.
- **Since you left** starts after the last message that was on screen in this browser. Other browsers keep their own. If that message is no longer in the loaded history there is no divider.
- **Show related messages** on an objective lists the owner's messages about it and Astra's replies in the same runs. It is not a complete history, and says so.
