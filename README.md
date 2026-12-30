# t3nfold

A persistent engineering assistant for the local T3 Code desktop app. Open [t3nfold](http://127.0.0.1:4189/) to talk with Astra by text or aloud with **Talk** ([setup and rules](VOICE.md)). Give it an outcome, change course while it works, or return after closing the browser. **Inbox** collects questions and consequential developments. Choose **Focus** in an open item to read it on its own. Configured supervision can also act while the browser is closed. **Discuss privately** and **Talk with Codex** never send anything to a coding agent.

## Start

From this repository, with T3 running and a session installed, run `npm start`. This builds the application and serves it at **http://127.0.0.1:4189/**. Stop just t3nfold with Control-C in its terminal. Keep the same host and port when reopening it.

To work on the code, stop t3nfold and run `npm run dev`, then open **http://127.0.0.1:5173/**. Page edits appear as you save, and server edits restart the server. It uses the same data, agents and model as `npm start`, so supervision still acts.

For a fresh installation use Node.js 22.12 or later and run `npm ci`. Install the `bd` command for Beads, open this repository as a local T3 project and sign into Codex and Claude in T3. The integration was exercised with Beads 1.3.2. Node 22 may print an experimental SQLite notice. The browser test additionally needs `npx playwright install chromium`.

### Connect or renew access

The service uses a private T3 session in the existing local settings directory. To renew the session with permission to operate your agents, use the following command. This grants access to send messages, answer requests and launch tasks. Supervised mode is the default. Starting the server can trigger actions on existing work.

```sh
umask 077
mkdir -p "$HOME/.relay"
t3 auth session issue --scope orchestration:read --scope orchestration:operate --ttl 30d --label t3nfold --token-only > "$HOME/.relay/session.new" &&
  mv "$HOME/.relay/session.new" "$HOME/.relay/session"
```

t3nfold reads the file on each request and shows the action buttons within 30 seconds of the change. If the screen says T3 is offline, check that T3 desktop is open, the grant is current and the installed protocol is supported. A cached view can outlive a disconnected session. To revoke access, identify the t3nfold session with `t3 auth session list` and follow `t3 auth session revoke --help` for that session only.

## Use

Choose **New chat** (the plus on mobile) or press **N**. **Project** uses T3’s “Last user message” sidebar order. Agent replies and settling a chat do not move its project up the list. Type to filter, then click a result or use the arrow keys and Enter. Enter your first message and press Return, or choose **Start chat**. Shift+Return adds a line. The conversation opens in the project’s main folder. Pick a **Model** from those available in T3, or keep the project default, which comes from the project or its latest chat along with settings such as effort. Permissions come from that chat. A project with no chats can use the latest available model and asks before acting.

Use **⌘1–9** to choose a project, open an inbox or search result, or pick an answer, message delivery time or default supervision mode. The numbers follow the filtered list. Selecting an answer leaves it for you to send. Browsers that reserve these shortcuts for tab switching may intercept them.

**Settle chat** in Focus or the inbox preview marks the conversation settled in T3. Finish or stop active work and answer pending requests first. T3 clears pins and snoozes, ends linked pull request watches and cancels queued automatic messages on settlement. Find the chat under **All** or by searching. Sending a reply reopens it. When Astra closes a tracked issue or review, t3nfold settles the chats of its workers unless they have new activity ([details](CHIEF.md)). It also settles other chats when you press **Reviewed**, or when the summary model finds them finished with nothing waiting for you. The second needs `RELAY_MODEL` and does not apply in Manual mode. Chats that are pinned or kept open in T3, set aside with **Later**, or reopened after t3nfold settled them stay open until their next run. **Autonomy → History** lists each one.

1. **Inbox → Open** combines Astra’s questions and findings with live requests, plan reviews and consequential thread updates. A request inferred from conversation needs a source quote and a specific reason for involving you. Without the summary model, look in **Updates** for prose questions. **Agents** holds suggestions, **Running** shows active work and **All** includes settled chats.
2. Select an open item and choose **Focus** or press **F**. **Next item** moves through the same list. **Back to Inbox** restores the selected row. **Later** sets a thread aside for four hours. Use **Inbox → Later** to bring it back early. Comparable measurements appear as a chart when verified against the source. **Load design images** requests the linked images from their hosts.
3. **Approve** and **Reject** decide the one request on screen. The headline summarizes what it allows and the box shows the exact text. **Answer** opens the agent's questions. **Reply** opens a message box directly in Focus or the Inbox preview. Press Escape to close it and keep your draft. Sending starts an idle agent. For a running task, **Redirect** delivers it now or after the current turn, and **Stop** ends the run and holds queued messages. **Delegate** starts a new T3 thread with the same model, permissions and folder. It does not inherit the conversation. Replies appear in the new thread.
4. **More actions → Task details** shows the summary, evidence and full thread history. **Discuss privately** keeps a separate conversation and draft for each task. Opening a discussion fetches available context for older settled work.
5. **… → Projects, threads and priority** controls what appears. Turning an item off drops its t3nfold summary and copied source. Titles remain in preferences so you can switch it back on. Local discussions and drafts are retained.
6. **Autonomy** controls supervision and shows decision history. **Voice** opens the Astra page at **Talk**, which covers all your work.

Press **I** for Inbox, **J/K** for next or previous, **R** to reply or answer, **C** for Discuss, **D** for details, **L** for Later, **V** to talk with Astra, **T** for the original thread, and **?** for help. In the Inbox, task shortcuts act on the preview and **J/K** move through the current list. Command-K searches.

### Search memory

Press **M** or choose **… → Search memory**. Search by words, project, thread, source link, message or request identifier. Local matches include standing instructions, always-ask rules, saved instructions, decisions, constraints and actions. All your search words must match, in any order. When T3 is connected, its conversation search also supplies relevant messages.

Choose **Show context** to read the surrounding conversation and completed subagent findings from T3. **Open in T3** opens the source thread. Older records sometimes contain only a decision and its time. In that case the dialog labels nearby messages as approximate. A missing history connection leaves only saved messages available. T3 search itself may miss subagent text, so open the parent conversation’s context for findings.

The supervisor can ask for the same search within its project and receives the best matching thread’s context. Prior decisions inform the model without authorizing new work. Private discussions, drafts and excluded threads are outside search. Astra cannot see or continue work in excluded projects and threads. Work already assigned there may wait until you include it again. Archiving in T3 is different: it only hides a thread from the lists. Its stored records stay readable to Astra, so exclude a thread to keep it private. Excluding a thread or removing it from the active cache clears its local action records. The SQLite database retains redacted details of new acknowledged actions, including answers and approvals. Older actions cannot always be reconstructed.

### Project development mode

Open **Autonomy → Projects and threads**, choose **Fast** or **Cautious** beside the project, and save. The choice applies to Astra's tracked work across that project. Thread overrides affect supervision only. Switching modes leaves running workers alone. Astra uses the saved mode for follow-ups and completion, and rechecks outstanding work. Task details and the Astra overview show the current setting.

- **Fast** is the default. Astra outlines the smallest complete change, works in parallel where possible and checks the requested outcome. Consequential decisions still need independent review.
- **Cautious** adds a recorded plan, review of consequential designs before editing, and broader integration and regression checks. Before closing an implementation, Astra needs Fable's agreement on the full committed change in the worker's checkout. A later edit or objection requires fresh agreement. A read-only investigation, a review itself or an unchanged clean checkout still needs a passing check.

Both modes retain owner instructions, permissions, existing decisions and independent verification. Astra records the development mode with the completion evidence. These settings govern Astra's workflow. They do not control unrelated T3 chats or direct Git operations.

### Supervision

**Astra** opens first. Press **A** to write to it from anywhere. Describe an outcome and how to check it. The first message creates one Astra conversation in the local T3 project for the service checkout. Later messages steer it, including during an active turn. **Open in T3** shows original tool use and pending requests. The card at the top says whether anything waits for you in visible work, or what could not be checked. When you return, the conversation opens at your last message, or where you left it in that tab. **Latest** goes to the end. Automated updates that recorded only routine work are folded into one line, which opens to show every message, what was recorded and its threads. **Evidence**, **Decisions** and **Summary** open beside the conversation. **Evidence** is frozen at its capture time and says if there has been activity since. **Redirect** on an objective there starts a message to Astra about that issue, with its own draft, and then shows what its worker was told. **Summary** holds the short handoff note, which you can edit. Unsent drafts survive a reload of the tab. Use the message box for instructions that should take effect immediately.

Astra can inspect the repository, run checks and use the local command service. Ask it to track durable work, direct an Opus or Sol worker, or commission a Fable review. Existing open issues are taken on explicitly. The worker and supervisor can continue in T3 after you close the page. Keep t3nfold running to receive results, verify and start follow-ups. Restarting with the same data directory reconnects to the original assignment.

1. The supervisor operates in the service repository by default. To include other T3 repositories, set `T3NFOLD_ROOTS` to their absolute Git checkout paths separated by colons, including the service repository. This also scopes the observer. Without the setting the observer can still display other T3 projects. Use registered worktrees for implementation and keep service files separate from work underway.
2. Beads tracks objectives, dependencies, claims and evidence. Worktrees share the main tracker. The first durable task in a repository with no tracker initializes a private one in the application directory. The private tracker stays authoritative if a project tracker appears later. Moving the repository requires moving its tracker association.
3. Manual mode pauses automatic operations. Set overrides in **Autonomy**. Check the original conversation for permission requests. No automated permission approvals run. Changing a setting does not kill an existing T3 process. Use **Stop** to stop it. Standing instructions and always-ask phrases apply to new work. Only authorize work that you trust these local coding agents to perform.
4. At completion, ask for the supporting evidence. A worker report is a lead. The command service records command arguments, the working tree, results and exit code. A failed or superseded verification cannot authorize closure. Astra still needs to judge whether the command actually proves your criteria.

5. Questions that can wait are under **Decisions** on the Astra page, with findings outside the current work, your saved instructions and recent decisions with their reasons. A banner appears only when waiting has a stated cost and deadline. It stays after the deadline until the question is settled. **Approve** lifts one always-ask rule for one task.
6. Type to Astra to cancel or hold work and it pauses the task. Queued messages and reassignment stay blocked until you ask to resume. Stopping a worker ends only that run. See [authority and cancellation](CHIEF.md#authority-decisions-and-cancellation).

### Talk with Astra

Press **Voice** (or **V**) and **Talk**. OpenAI answers directly using microphone audio and recent Astra chat through your Codex sign-in. Work and requests for fresh information go to Astra in the background. Say “Ask Astra” to explicitly send a request. Only forwarded requests and Astra’s replies persist in the chat.

- **Speech asks, typing decides.** Astra can start work by voice only if you asked for it in a typed message. It cannot take approvals, new scope, a pause or a resumption from speech.
- **Speak over it.** Any speech pauses the reading. Ask "What's the evidence?" or say what you want. "Go on" resumes an interrupted reading. "Brief me" starts a briefing. Words that match what is being read are ignored as an echo, so use headphones if it stops hearing you.
- **"Stop" alone stops only the reading.** To call off work, name it: "Cancel the import guide work." t3nfold then sends no more of that work until you type a request for it, and Astra stops its workers. The issue stays open in Beads. Type if you want it paused there too.
- **You hear answers, verified results, blockers and refusals.** Progress notes stay on screen, and so does the exact reply "Routine: update recorded." to a machine update. Three falling tones mean that listening has stopped.

[VOICE.md](VOICE.md) has the full rules and known limits.

### Models and privacy

The persistent conversation uses the T3 Codex provider with GPT-6.3 Astra. Workers use the selected provider through T3. Conversations and evidence are sent to those providers and use their allowances. Running the service does not by itself enroll unrelated issues or start a conversation.

`RELAY_MODEL` selects the separate summaries and private discussion model. `codex` uses the installed Codex login, `claude` uses Claude Opus 5.6 and an installed Ollama model name selects local inference. Private discussion stays out of T3 and still goes to the selected model. The old one-decision supervisor is no longer dispatched by the server. See [supervision design](CHIEF.md) for the live probe, ownership and restart contract.

The service and its Unix socket assume a trusted local account. A coding agent with shell access can run commands independently of the dispatcher. Project selection and supervision modes govern the app's actions and do not sandbox that shell. Keep the private application directory and its unencrypted records local. T3 must be available for new work and notifications. If the supervisor conversation disappears, send a new message to restore context from memory.

### Talk with Codex

For a private spoken conversation about the selected task, open **Discuss privately**, choose **Talk with Codex**, press the button there and allow the microphone. Ask about the task on screen and Codex answers aloud, with the last exchange shown as text. This needs the `codex` command (tested with 0.180.0) signed in with a ChatGPT account. Run `codex login` if it is not. It uses that account's Codex allowance and no API key.

- **It only talks.** t3nfold gives the voice no way to approve, reply or delegate in T3. Saying “approve” does nothing. Use **Review in Inbox** to act. The voice can still misstate what it did or what the notes say, so trust the screen.
- **What leaves this machine.** While a conversation is open, your microphone audio and the task's notes go to OpenAI. The notes hold its title, project, branch, summary, pending requests and recent message excerpts. Nothing is sent before you press the button. t3nfold does not save the audio or the words.
- **When it ends.** Press **End conversation**, choose **Exit** or close the page. The microphone and the Codex process stop. **Mute** silences the reply, not your microphone.

**Next task** sends the new notes into the same connection. Earlier notes remain in the session history. End the call first to keep tasks separate.

**Read aloud** starts playback through OpenAI without opening your microphone. Press **Stop playback** to disconnect. Prompts and typed commands appear as text and are also read during an active, unmuted session.


### Privacy and verification

t3nfold uses a private directory at `~/.relay`. The session and SQLite file are sensitive and are not encrypted by t3nfold. Do not share that directory or forward the port. For a phone, use the [Cloudflare Access proxy](PHONE.md). Any local process able to browse the site can access its summaries and, with an operate grant, act on your agents. `RELAY_HOME` overrides the private directory and `RELAY_PORT` changes the local listening port.

Run `npm test` for the fast suite. It runs TypeScript directly. Use `npm run build` for type checking and the production build. Run `npm run test:beads` for competing worker claims against a real temporary Beads tracker. Run `node tests/chief-browser.mjs` for the isolated Astra conversation test and `node tests/experience-browser.mjs` for returning to Astra after a long absence. Run `npm run build && node --experimental-sqlite tests/authority-browser.mjs` for an owner decision through the page, service and a temporary Beads tracker. `npm run test:browser` runs t3nfold on port 4197 (`RELAY_TEST_PORT` changes it) against a stand-in T3 server with sample threads, so it never reads or messages real agents. It uses a stand-in Codex too. Run `npm run build && node --experimental-sqlite tests/chief-voice-browser.mjs` for a spoken conversation with Astra. The page and service run locally. The test uses a stand-in for Codex. The audio is synthetic, and T3, Astra's words and the worker are scripted, so it does not show how the real Astra behaves. `tests/voice-live.mjs` optionally checks a real spoken conversation with a WAV recording and uses your Codex allowance. Set `RELAY_SHOTS` to a folder to keep screenshots. See [architecture and validation](ARCHITECTURE.md) and [implementation log](PLAN.md).

### Inspect model usage

Each project sorting call logs a `project-sort` record with elapsed milliseconds and provider token counts when available. The signed-in local browser can read totals since startup at `/api/sorting`. Input includes cached reads and cache writes. The local Ollama model reports evaluated prompt tokens only. Discarded responses are stale because the project changed during analysis. The log omits conversation text.

`T3NFOLD_SORT_EFFORT` controls Codex reasoning for project sorting only. It defaults to `medium` and also accepts `low` or `high`. Run `node --import tsx scripts/sort-eval.mjs` to compare these settings using synthetic decisions. This uses the installed Codex account. It does not open T3 or settle chats.

For the persistent chief, run the following against a local Codex session log with DuckDB. It attributes requests to the preceding automated message and groups batches by their first matching event category. Follow-up work may be necessary. Counts measure activity and context size, not charges.

```sh
duckdb -cmd "SET VARIABLE rollout = '/absolute/path/to/rollout.jsonl'" < scripts/chief-usage.sql
```
