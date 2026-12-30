# Returning to Astra: design proposal (t3nfold-o1u.15)

Status: second proposal, for fresh independent review, 2026-12-30. It replaces the version at `6809f18` and is based on `bff539c`, which includes Talk. Nothing here is built.

**Settled since the first review**

1. Astra's conversation is the page that opens.
2. A worker waiting for the owner shows at once, without waiting for Astra to ask.
3. "Return to experiment" means both: reopening a test setup at the same place, and a reviewed setup returning with new work on its issue.
4. A question past its deadline keeps its banner everywhere.

## What is wrong now

The return to design for is about 150 mechanical records, dozens of automated turns and no decision waiting. I measured it with mocked data in Chromium. Heights are in pixels. The page code is the same at `4d8d8b1` and `bff539c`.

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

**Correction to the first proposal.** It said that every note sent to Astra is cut to 380 characters. Only the notes chosen for an objective's timeline are sent, and only those over 380 characters lose their middle. The first 247 and last 133 remain, and Astra can open the full record by its number. The page always has the full text. A setup's limits can still fall in the missing middle, so setups will be sent whole.

## When the page may say nothing is needed

One function decides this for Astra, Focus and Inbox. The first matching state wins.

| State | Any of these | Heading |
| --- | --- | --- |
| **Needs you** | An unanswered question, late or not. A request in Astra's own thread. Anything open in the Inbox, including a waiting worker. A spoken message that did not reach Astra | The first item, then "2 more" |
| **Cannot confirm** | See the list below | "Cannot confirm whether anything needs you" and the cause |
| **On hold** | A question on paused work, an answer Astra has not yet recorded, a choice awaiting review, or a live request the owner put in Later | "Nothing to answer now. 1 question is on hold." |
| **Quiet** | None of the above | "Nothing needs your decision." |

Order within **Needs you**: question before its deadline, late question, Astra's own request, unsent message, then the Inbox in its present order. One thread is counted once.

**Cannot confirm** applies when any of these is true:

- The page has had no answer for 15 seconds, or T3 is offline.
- The last complete check is over 60 seconds old. A complete check read T3 and the tracker of every visible linked project without an error. The service checks every 15 seconds.
- Astra's thread is missing, unknown or stopped by an error.
- A message to Astra or to one of its workers is unconfirmed. The card says whether it will be retried. Typed ones are. Spoken ones are not.
- The Inbox is still being read, could not be read, or contains an unclear conversation.
- Some recorded activity cannot be opened, so coverage is partial.

If something needs the owner and coverage is also incomplete, the item shows with the cause beneath it. Agent suggestions, information, Later items without a request, and objectives not verified at capture never block Quiet. Each adds one line with a count.

**Excluded activity.** Excluded projects and threads are removed before any state, count, error or time is worked out. They cannot cause **Cannot confirm**. The failing check in fault 5 will skip excluded projects. When activity is partial for any other reason, the page shows one fixed sentence with no number, name, project or time. A missing record, a hidden record and a wrong link all give the same reply. Text already written in Astra's conversation is not filtered, as now.

**Banner.** Urgent and late questions share it: "Astra needs you by 5:00 PM" or "Astra needed you by 3:00 PM. Still open." It shows on Astra, Focus, Inbox and inside every dialog, which would otherwise cover it. It ends when the question is answered, withdrawn or put on hold. **Answer** opens that question.

## The three pages

The header has **Astra**, **Focus** and **Inbox**, in that order.

- **Astra** opens first. From the top: status with Talk, the return card, the conversation and the composer. The card shows the state above, the projects covered and when they were checked, "150 new records since your last review", **Get briefing**, and a link to the owner's last message. A worker's request uses the same buttons as in Focus and names its issue ID.
- **Focus** keeps its one-decision layout, controls and saved selection. It no longer opens first. Its empty page uses the shared state instead of "Your inbox is clear." **Give Astra an objective** goes to the composer.
- **Inbox** keeps its tabs, order, preview and keys. When Astra has a question, a hold or an unconfirmed message, one Astra row sits at the top of **Open** and leads to it. Rows for Astra's workers show the issue ID. The empty text uses the shared state.
- **Keys.** **A** goes to Astra and its composer, **F** to Focus, **I** to Inbox. On load the composer does not take focus, so keys work and a phone keyboard stays closed.

Opening any page sends nothing and marks nothing reviewed.

## Conversation

Routine automated turns are grouped as "12 routine updates, 9:02 to 9:40: 5 assignments, 4 checks passed, 3 closures". Opening the group shows every original message in order, the records behind it and their threads. Nothing is deleted or rewritten.

A turn is grouped only if **all** of these hold:

1. The service sent the message that started it, and the message still matches that delivery.
2. The turn has finished, is not the latest one, and holds no owner, spoken or unrecognized message.
3. No earlier message from the owner is still waiting for a finished reply.
4. Every record made during the turn is an assignment, a follow-up, a finished worker report, a passing check or a closure, and there is at least one.
5. Astra's whole reply is the fixed line "Routine update recorded."

Everything else stays in full. That includes direct replies, acknowledgements, blockers, refusals, failed checks, test setups, decisions, spoken messages and anything unclear. A worker report is the worker's claim, and the group labels it that way.

Rule 5 needs one sentence in Astra's guide: use that line when an automated turn leaves nothing to tell the owner. I chose it over judging the wording of replies, because a reader that looks for blockers in prose will sometimes miss one. If Astra writes anything else, the turn stays visible. Rule 4 needs each automated delivery to store the number of the last record before it. Turns from before this change stay ungrouped, so the link to the owner's last message matters most there.

## Evidence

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
| Astra's correction | – | Restore the monthly range · 60 |
| Closure | – | None recorded |
| Test setup | First report was staged · 49 | – |

Each cell shows the latest record of that kind and "+2" if there are more. A dash means none in this briefing. It does not mean none exists. On phones the two columns stack under each label. Below it, all records follow in time order. Routine notes are collapsed as "Show 7 notes". A setup's full text is always open.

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

Drafts and unconfirmed command IDs are kept in `sessionStorage`, so they survive a reload in that tab. A retry then reuses its ID and cannot send twice.

## Redirect

**Redirect** on an objective opens the composer with a removable label, "About app-7 · Export range · Sample app". The label has its own draft. An unrelated draft is untouched and returns when the label is removed or the message is sent.

1. The page sends an ordinary owner message to Astra that starts "About issue app-7 in project p, briefing <id>:". The label shows the title. The message relies on the ID.
2. Astra reads the issue's current worker from `status` and calls the existing `redirect` with the issue, that thread and the new generation.
3. The service refuses a thread that is not that issue's current worker, an old generation, a held or paused issue, and an always-ask rule.
4. The objective then shows the recorded direction and whether T3 confirmed it. Until then it says "Sent to Astra", never "Worker redirected".

I ran steps 1 to 3 in a temporary test with two issues of the same title. The old generation and the other worker's thread were refused. The only worker message went to the intended thread, marked for delivery now. The Astra call was scripted, so this shows the rules work, not that Astra picks the right issue.

One existing effect to know: any typed message raises the generation, so earlier passing checks on open work read as unverified in the next briefing.

## Layout, phone and Talk

Evidence, Decisions and Summary become panels in the page and no longer stack above the conversation or cover it. One panel is open at a time.

- **Wide, 900 and up:** the panel sits beside the conversation.
- **Narrow, 600 high or more:** the return card shrinks to its heading. The panel and conversation share the space, and each scrolls by itself.
- **Under 600 high,** as with a phone keyboard or a phone on its side: a **Conversation / Evidence** switch shows one at a time. The composer drops to one line. The logo hides and navigation joins the status row.

The composer, Send, Talk's button and its notice stay on screen in all three. Resizing changes only the layout. It must not reset the panel, draft, focus, scroll position or Talk.

**Talk.** The notice wraps and is never cut with "…". Beyond three lines it scrolls in place. **End conversation** keeps its full label. Opening or closing a panel does not end Talk. Leaving for Focus or Inbox ends it, as closing Astra does now, so the microphone is never on without a visible End. A warning about unsent words must survive that. It moves to the card, from the service's existing `unconfirmed` list. Approvals still need the screen.

## Changes

| File | Change |
| --- | --- |
| `src/chief.ts` | In `view()`: late and held questions, unconfirmed messages, time and gaps of the last complete check, issue ID per visible worker, which turns are routine. Skip excluded projects when checking. Store the last record number with each automated delivery |
| `src/chief-memory.ts` | Count of eligible new records, and records in a range |
| `src/chief-protocol.ts` | One sentence for the fixed line |
| `src/chief-briefing-synthesis.ts` | Send setups whole |
| `src/server.ts` | The `briefing` parameter |
| `web/attention.ts` (new) | The state rules, with a table test |
| `web/main.tsx`, `web/style.css`, `web/index.html` | Pages, card, banner, panels, addresses, drafts, layout |
| `tests/`, `CHIEF.md`, `README.md`, `VOICE.md` | Cases below. Existing tests that start on Focus or open the side panel |

No new dependency or table. Authority, review and dispatch rules do not change.

**t3nfold-xhh** owns the backend causes and `web/verification-label.ts`. This work imports the helper, and adds no wording. Present labels stay until xhh is integrated.

## Acceptance criteria

All use mocked responses, or the isolated service with the stand-in T3. None uses live data. Sizes are 1360 × 850, 1024 × 768, 390 × 844, 360 × 640, 390 × 500 and 844 × 390.

| # | Case | Must hold |
| --- | --- | --- |
| 1 | 150 records, 40 mixed automated turns, nothing waiting | "Nothing needs your decision." No alert. No message sent on load. The link shows the owner's last message and its reply in one step |
| 2 | Each condition in the state table, alone and with 150 records | The stated heading. The quiet sentence appears nowhere on Astra, Focus or Inbox except in Quiet |
| 3 | Going stale: stop T3, break the tracker, stop answering the page, then restore each | Quiet disappears within 75 seconds (15 for the page) and returns only after a complete check |
| 4 | Excluded project and thread, each with a request, a failed check and an unread tracker | State, counts, errors and response are the same as if they did not exist |
| 5 | Records in a missing thread | The fixed sentence. The page and `/api/chief` contain neither the thread ID nor its text |
| 6 | A question passes its deadline | The banner stays on Astra, Focus, Inbox and in an open dialog, and after a restart. It ends on answer |
| 7 | Worker waits before Astra has asked | On the card and in Inbox once each, with its issue ID. Approving reaches that thread |
| 8 | Mixed turns: routine, failed check, blocker, refusal, setup, direct reply, acknowledgement, spoken, interrupted by the owner, missing provenance, copied fixed line, altered start | Only the fully routine ones are grouped. Each other text is visible without a click |
| 9 | Open a group | Every original message, in order, with its text unchanged |
| 10 | Two objectives with one title | Different issue IDs, addresses, drafts and review buttons |
| 11 | Comparison with new and reviewed records | Each cell opens the right record. Background never counts as new |
| 12 | Review with closed rows, one objective, late and excluded records | The button's number equals the records changed in the database. All others are unchanged |
| 13 | Stale status, `t3nfold-egh` | A closed row shows open work unverified beside 2 earlier passes, before and after restart. The test fails if the status line is removed |
| 14 | Causes, `t3nfold-xhh`, once integrated | A missing closure, an unreadable tracker and a hidden thread show the helper's exact text in the closed row. The hidden one is generic |
| 15 | Setup over 380 characters | Whole on the page and in the packet. Back from T3 and after reload it is at the same place. It returns with new work after review |
| 16 | An address in an older briefing, and one that is excluded or invalid | The first opens with its own capture time. The others look the same as each other |
| 17 | Redirect, equal titles, unrelated draft | One owner message to Astra. After the scripted call, one message to the intended worker and none to the other. The unrelated draft is unchanged |
| 18 | Redirect with an old generation, wrong thread, hold or pause | Refused, and the page never says the worker was redirected |
| 19 | Reload with a message, an answer, feedback and an unconfirmed send | All drafts return. The retry uses the same command ID |
| 20 | Every size, every panel, with Talk on, feedback open and the summary editor open | Composer, Send, End and the whole Talk notice can be reached without page scroll. No sideways scroll |
| 21 | Narrow, 600 high or more, panel open | Conversation at least 160 pixels high |
| 22 | Under 600 high | Conversation is one tap away, and whichever is shown is at least 150 pixels high |
| 23 | Resize 390 × 844 to 390 × 500 to 844 × 390 and back, while typing, with a panel open and Talk on | Same text, cursor, panel, record and reading position. Talk is still the same session |
| 24 | Longest Talk notices: a long sentence, a failed message, an ending with unsent words | Full text can be read. The unsent warning is still there after visiting Focus and reloading |
| 25 | Feedback | Closed at first, saved or dismissed once, sends no message |

**Screenshots,** desktop and phone: Quiet with 150 records, Needs you, late banner on Focus, Cannot confirm, On hold, a group closed and open, comparison, test setup, redirect label, and each panel with Talk on. Also the phone at 500 high and on its side.

The existing unit and browser tests must pass.

**Not covered by these tests:** a real phone's keyboard, real speech, whether Astra uses the fixed line correctly, and whether it redirects the right issue. The last two need a supervised trial with the real model, which needs separate approval.

## Questions for the reviewer

1. A deleted worker thread with unreviewed records leaves coverage partial for good, so Quiet would never return. Recommended: let the owner accept that gap once, with a recorded action. Without this I would keep **Cannot confirm**, not a false Quiet.
2. Is the fixed line acceptable for grouping? It hides nothing Astra wrote for the owner, but depends on Astra using it. The alternative is no grouping, only the link to the last exchange.
3. Should going to Focus or Inbox end Talk? Recommended: yes, as now. Keeping it on would need End on every page and dialog.
