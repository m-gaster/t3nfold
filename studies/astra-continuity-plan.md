# Astra page: conversation first, one workspace panel (t3nfold-44v)

Plan under review. Worktree: `/private/tmp/t3nfold-astra-continuity`, branch `design/astra-continuity`.

## Owner's goal, in their words

"Owner wants an ongoing relationship with an exceptionally capable chief of staff working while away. Spacious centered
natural conversation primary, calm visual identity, remove redundant navigation and status. Reimagine split screen as
contextual shared workspace, dismissible and pinnable, for charts, evidence, comparisons, documents and active
workstreams. Explore meaningful topics within one conversation, return after absence, progressive background awareness,
interactive responses, voice and evidence. … when to stay quiet, scroll, drafts, image attachment compatibility, safety
and accessibility. Identify existing capabilities versus new data required. Limit to Astra."

## What exists (read from code, not run)

- `ChiefPage` (`web/main.tsx:1457`) stacks: status bar with Talk, a "Since you were away" card (max 56dvh), the
  conversation log, the composer. 780px column (`web/style.css:395`).
- At ≥900px a side panel (Evidence, Decisions or Summary) takes half of a 1360px page. On a short phone three tabs
  (Status, Conversation, panel) show one at a time (`style.css:429`).
- Panel names render in three places (card links, side header, phone tabs). Status renders in three places (status bar,
  card heading, composer footnote).
- Return: scroll position restored from `drafts['chief/place']`, "Your last message" link, routine machine turns folded
  (`src/routine.ts`), one ranking of what needs the owner (`web/attention.ts`: needs / unknown / held / quiet).
- Drafts: one per objective plus a general one, in `sessionStorage` (`main.tsx:85`, `:1051`).
- Evidence: briefings with records, objective groups, verification, comparison (`web/evidence.ts`). The address hash
  holds the open record (`Spot`), so it survives reload.
- Replies render inline Markdown only (`web/Rich.tsx`): code, bold, italics, links.
- Sends always pass `attachments: []` (`src/t3.ts:317`); `Message` (`src/types.ts:1`) has no attachment field.
- Owner messages can carry `about` (objective); Astra's replies do not. Both carry `run`.
- Talk (`ChiefTalk`, `main.tsx:1400`): same conversation, audio local, approvals need the screen.

## Model (revised after review)

1. **Page.** One centered column (~720px). From the top: a persistent frame, then the conversation, then the composer.
   The status bar and the "Since you were away" card go.
2. **Persistent frame.** Always on screen, never covered by the workspace, compact:
   - the deadline banner (unchanged);
   - one exception line, shown only when the attention state is not `quiet`: its heading, "N more", and whether an
     unconfirmed message will be retried. It opens **Status** in the workspace. `needs` outranks outages as now, and
     incomplete history and held work still show beside other states;
   - while state is `needs`, the first item with its existing controls, in its own scroll area (capped height) so a
     long question cannot take the conversation;
   - Talk. While a session is live, **End conversation** and its note stay visible at every size.
3. **Workspace.** One region, one view at a time, replacing `astraCard`, `astraSide` and the phone `views` tabs.
   Views: **Status** (the full ordered request list from `attention`, including worker requests and failed sends;
   outages; notes; last check; "What the last check reported"), **Evidence**, **Decisions**, **Summary**,
   **Objectives** (per objective: current assignment and direction receipt from `assigned`/`directions`, verification
   dated at its capture, the comparison, Get a fresh briefing; captured evidence labelled as of its capture time).
   Opens only on an owner action. Never opens, scrolls or takes focus on a machine update. Esc or Close dismisses and
   returns focus to the opener. Evidence keeps its address, expanded rows, scroll restoration and review
   acknowledgement. ≥900px wide: beside the conversation. Narrower: it takes the conversation's place inside the
   frame (frame and composer stay); where height permits both show. **Pin** keeps the workspace open when a message
   is sent and across reloads at ≥900px; on a narrow screen a pinned view is remembered and offered as one button,
   and the page still opens on the conversation.
4. **Return.** Store the last message the owner saw (its id, in `localStorage`, updated while the page is visible and
   the log is at its end or that message is on screen), separate from the reading position. On return, a "Since you
   left" divider sits before the first later message, and "N new replies" jumps to the first later substantive
   (non-routine) reply. Reading position, and opening at the owner's last exchange, stay as they are.
   "Your last message", "Get briefing" and "Open in T3" move to a small menu in the composer row.
5. **Topics.** Reading only. The "About app-7" chip on a message opens that objective in the workspace (as now) and
   offers "Show related messages": owner messages with that `about` plus assistant messages sharing their `run`,
   labelled as related exchanges, not a complete history. It never changes the composer. Redirect stays an explicit
   action on the current assignment in the workspace.
6. **Interactive replies.** `Rich` gains lists and tables. Contextual actions use only links that exist: the About
   chip, a question's Answer, and evidence addresses. Text from workers and agents stays plain text.
7. **Quiet rules.** Routine fold stays; routine turns are not announced. Follow the end only when at the end.
8. **Safety.** Labels "Worker's own claim" and "Agent evidence, not from you" stay. No HTML is rendered from Astra or
   workers. Approvals need the screen.
9. **Accessibility.** Log keeps `role="log"`; workspace is a labelled region; 40px targets; reduced motion honoured.

## Build now (no new server data)

All of the above, in `web/main.tsx`, `web/style.css`, `web/Rich.tsx`, with the browser suites updated.

## Deferred (needs new data)

- Charts and document blocks: a typed payload from Astra.
- Image attachments: upload route, fill `attachments` on send, read them back into `Message`.
- Last-seen and drafts stored server-side, for return across devices.
- A per-absence written digest.
- A live workstream list in the 2-second poll (now only as of the last briefing).

## Alternatives considered

- Trim the current page only: card still sits above the conversation.
- Separate conversations per topic: breaks the single persistent Astra conversation `CHIEF.md` requires.
- Dashboard first: monitoring over relationship.
