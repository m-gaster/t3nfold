# Returning to Astra: design proposal (t3nfold-o1u.15)

Status: proposal for independent review, 2026-12-30. Nothing here is built.

## Problem

The return to design for is the real one: about 150 mechanical records, no decision waiting. The current build answers it with **Briefing sources (150 new)** and **Mark 150 sources reviewed**. Nothing says that no decision is needed.

I rendered that case with mocked data (15 objectives, 10 sources each) at `6fab287`, and at `4d8d8b1`, which adds the Talk control from `e8b6a44`. Heights are in pixels.

| Open | Phone 390 × 844: conversation | Phone: bottom of composer | Desktop 1360 × 850: conversation | Desktop: bottom of composer |
| --- | --- | --- | --- | --- |
| Nothing | 461 | 769 | 452 | 769 |
| Sources | 156 | 769 | 145 | 769 |
| Sources and feedback | 88 | **945, off screen** | 88 | **921, off screen** |
| Sources, feedback, summary editor | 88 | **1179, off screen** | 88 | **1156, off screen** |

These are for `4d8d8b1`. Without Talk the composer still leaves the screen (913 and 890). The cause is the layout: every panel stacks above the conversation and refuses to shrink.

Three other faults found while reading the code:

1. A question whose deadline passes stops being urgent and drops into the closed **Questions and decisions** list. It becomes harder to see just as it becomes late.
2. A worker waiting for a permission in T3 appears in the Inbox and in a captured briefing, but not in Astra's live view. A quiet message built from that view alone could be false.
3. "10 sources" counts reviewed background with new records. The historical counts on the page include background too, but those sent to Astra do not.

## Page

Astra's conversation becomes the page that opens. Focus and Inbox stay, reached from the header.

```
 t3nfold                       Tasks  Inbox  New chat  …
 Astra · Ready                 Talk   Open in T3
┌────────────────────────────────────────────────────┐
│ Nothing needs your decision.                       │
│ No open questions or requests as of 4:43 PM.       │
│ Covers Sample app and Documentation.               │
│ 150 new records since your last review.            │
│ [Get briefing]   Evidence   Decisions   Summary    │
└────────────────────────────────────────────────────┘
  conversation (the only scrolling area)
┌────────────────────────────────────────────────────┐
│ Message to Astra                                   │
└────────────────────────────────────────────────────┘
```

The return card holds one of three states, never a list:

| State | When | Card |
| --- | --- | --- |
| **One recommendation** | Something waits for the owner | The first item in the order below, its deadline and cost of waiting, the answer form or the T3 link, and "2 more" if others wait |
| **Quiet** | Nothing waits, and Astra's state was read | As drawn above |
| **Cannot tell** | T3 offline, page disconnected, conversation missing, or Astra stopped by an error | "Cannot confirm whether anything needs you", the cause, and the last update time. Questions already stored still show. |

Order: question before its deadline, question past its deadline ("Needed by 3:00 PM. Still open."), Astra waiting in T3, a worker waiting in T3, other questions. Items for information never displace Quiet. They stay under **Decisions** with a count.

Quiet claims only what was checked: no open question or request. It does not say that work is healthy or verified. If the latest briefing has unconfirmed or failed objectives, the card adds one line, such as "3 objectives were not verified at capture." If other T3 conversations wait in the Inbox, it adds "2 other conversations wait in Inbox." A worker already on the card is not counted again. Partial coverage always shows.

Urgent questions keep the existing banner on Tasks and Inbox. It is hidden here, where the card already shows the question.

**Get briefing** stays an explicit action. Opening the page sends nothing and marks nothing reviewed.

## Evidence

**Evidence**, **Decisions** and **Summary** each open one existing-style dialog over the conversation. On phones it fills the screen. Closing it returns to the same scroll position and draft. This replaces the stacked panels, so none can squeeze the conversation or composer. Optional feedback sits at the end of the Evidence dialog.

Each objective row in Evidence shows, while closed:

1. **Status when captured, 4:43 PM**: the text from `verificationLabel(verification)`. This is never called current without the time. If records arrived later, the dialog says so once.
2. **Earlier checks**: "New: 1 failed, 1 passed. Reviewed before: 1 failed." New and background are counted apart here and in the source total. Background never raises the new count.
3. Links to the original threads, and **Test setup** when one was staged. Both are one step from the row.

Rows with an open question come first, then failed, unavailable or unverified, then the rest. Within a row, checks, corrections, blockers, questions and test setups are listed. Routine notes sit behind "Show 7 routine records".

A test setup shows its full text without a second click, names what was staged, and labels the other records as real. The packet sent to Astra currently cuts every note to 380 characters, which could remove the sentence that limits a setup. Setups will be sent whole.

**Mark this briefing reviewed** replaces the count on the button. It still sends only the displayed new source IDs, so the review rule is unchanged.

## Place, drafts and redirect

- **Place.** The view lives in the URL hash: empty for Astra, `#tasks`, `#evidence`, `#evidence/<source>`. Back, reload and a return from T3 land on the same view, including the test setup being read. T3 links keep opening a new tab. The conversation keeps its scroll position.
- **Drafts.** All drafts and unconfirmed command IDs are saved to `sessionStorage` when the page hides and restored on load. Today a reload loses both. Losing a command ID could send a message twice.
- **Redirect.** Each objective row gets **Redirect Astra**. It returns to the composer with "About Match the export range (csv), briefing <id>: " ahead of any existing draft. Sending uses the normal owner message, which steers the running Astra conversation. It is not a note. Astra then redirects the worker under its existing rules.
- **Focus on load.** The composer takes focus only when Astra is opened by button or key. This keeps shortcuts working and stops the phone keyboard from opening on arrival.

"Return to experiment" is read here as both reopening the setup at the same place and keeping the existing rule that a reviewed setup returns with new work on its issue. Please correct this if it meant something else.

## Work owned elsewhere

- **t3nfold-xhh** owns the backend causes and `web/verification-label.ts`. This work imports `verificationLabel` and adds no wording of its own. Until xhh is integrated, the present labels stay as they are.
- **Talk (`e8b6a44`)** is not in this branch. Its button sits in the status row and its status line below, cut to one line on phones. It must stay mounted while a dialog is open, because unmounting ends the conversation. Leaving for Tasks ends it, as closing Astra does now. An approval still needs the screen.

## Changes

| File | Change |
| --- | --- |
| `src/chief.ts` | `view()` adds live requests from Astra's workers, limited to visible threads, and the count of eligible records not yet reviewed |
| `src/chief-memory.ts` | One count query using the existing scope rule |
| `src/chief-briefing-synthesis.ts` | Do not shorten test setups |
| `web/main.tsx`, `web/style.css` | Astra page, return card, Evidence dialog, hash views, saved drafts. One poll replaces the two that now read `/api/chief` |
| `tests/` | Below. Focus tests start at `#tasks` |
| `CHIEF.md`, `README.md` | Describe the new page |

No new dependency, table or route. No change to authority, review rules, dispatch or the feedback record.

## Verification plan

All checks use the mocked page in `chief-browser.mjs` or the isolated service and stand-in T3 in `briefing-browser.mjs`. Neither touches live data. Each screenshot is taken at 1360 × 850 and 390 × 844, and phone layout is also asserted at 360.

| Case | Assertion |
| --- | --- |
| 150 mechanical sources, nothing waiting | Quiet card, no question, no alert, composer on screen, no message sent on load |
| Urgent, late and ordinary questions together | Only the urgent one shows. After its deadline it stays on the card as late |
| Worker waiting in T3 | Card links to that request. Not shown when the thread is excluded |
| Offline, disconnected, partial | Never says "Nothing needs your decision" when offline or disconnected. Partial coverage is visible |
| Current and historical | Status and time sit apart from earlier checks. New and reviewed counts differ in a mixed group |
| Stale status, `t3nfold-egh` | A closed row shows open work unverified beside 2 earlier passes, before and after a service restart. Confirm the test fails with the status line removed |
| Verification causes, `t3nfold-xhh` | After integration: a missing closure link, an unreadable tracker and a hidden thread each show the helper's exact text in the closed row. The hidden case is generic, and the page and `/api/chief` contain neither its thread ID nor its text |
| Test setup | A setup over 380 characters appears in full on the page and in the packet. Opening it, following its thread and returning restores the same view. It returns with new work after review |
| Redirect | An existing draft is kept. The stand-in T3 receives one steering message on Astra's own thread |
| Drafts | A message, an answer and feedback survive closing, reload and restart. A retry after reload reuses its command ID |
| Feedback | Closed by default. Saved or dismissed once, gone after restart, sends no message |
| Phone space | With each dialog opened and closed, and with Talk, feedback, sources and the summary editor all used: composer and Send fully inside the screen, conversation at least 40% of its height, no sideways scroll |

The existing unit, chief, briefing and main browser tests must also pass. Playwright's phone size does not show a real phone's keyboard, so that needs a check on a device.

## Questions for the reviewer

1. Should Astra replace Focus as the page that opens? Recommended: yes. The alternative keeps the side panel and changes only its contents, which is smaller but leaves "Your inbox is clear" as the first thing seen.
2. Should a worker waiting in T3 show at once, or only after Astra has asked? Recommended: at once. Otherwise Quiet can be false.
3. Should a late question also keep the banner on Tasks and Inbox? Recommended: no. The deadline has passed and Astra is already told, so the card is enough.
4. Can this branch be brought up to `4d8d8b1` before building? The Talk layout cannot be checked here without it.
