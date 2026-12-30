# t3nfold

A companion to the local T3 Code desktop app. Open [t3nfold](http://127.0.0.1:4189/) to see one decision at a time and act on it: approve, reject, answer, reply, stop, redirect or delegate. Configured supervision can also act while the browser is closed. **Discuss privately** and **Voice** never send anything to a coding agent.

## Start

From this repository, with T3 running and a session installed, run `npm start`. This builds the application and serves it at **http://127.0.0.1:4189/**. Stop just t3nfold with Control-C in its terminal. Keep the same host and port when reopening it.

To work on the code, stop t3nfold and run `npm run dev`, then open **http://127.0.0.1:5173/**. Page edits appear as you save, and server edits restart the server. It uses the same data, agents and model as `npm start`, so supervision still acts.

For a fresh installation use Node.js 22.12 or later and run `npm ci`. Node 22 may print an experimental SQLite notice. The browser test additionally needs `npx playwright install chromium`.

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

Choose **New chat** (the plus on mobile) or press **N**. **Project** lists projects by most recent chat activity, with unused projects last. Type to filter, then click a result or use the arrow keys and Enter. Enter your first message and press Return, or choose **Start chat**. Shift+Return adds a line. The conversation opens in the project’s main folder. Pick a **Model** from those available in T3, or keep the project default, which comes from the project or its latest chat along with settings such as effort. Permissions come from that chat. A project with no chats can use the latest available model and asks before acting.

Use **⌘1–9** to choose a project, open an inbox or search result, or pick an answer, message delivery time or default supervision mode. The numbers follow the filtered list. Selecting an answer leaves it for you to send. Browsers that reserve these shortcuts for tab switching may intercept them.

**Settle chat** in Focus or the inbox preview marks the conversation settled in T3. Finish or stop active work and answer pending requests first. T3 clears pins and snoozes, ends linked pull request watches and cancels queued automatic messages on settlement. Find the chat under **All** or by searching. Sending a reply reopens it. t3nfold also settles a chat by itself when you press **Reviewed**, or when the summary model finds it finished with nothing waiting for you. The second needs `RELAY_MODEL` and does not apply in Manual mode. Chats that are pinned or kept open in T3, set aside with **Later**, or reopened after t3nfold settled them stay open until their next run. **Autonomy → History** lists each one.

1. **Focus** holds the selected decision while other work changes. **Next item** moves on. **Later** puts it aside for four hours. Use **Inbox → Later** to bring it back early.
2. **Inbox** lists priority items first, then the most recently active. Hover over a row, move to it with the arrow keys, or tap it on a phone. You can approve, reject, answer, reply, manage running work and use the other task controls directly in the preview. Closing a reply or discussion returns you to the same list or search. The header also has **New chat**, **Voice**, supervision and settings. Choose **Open task** to switch to Focus. **Running** shows active work. **All** includes settled threads and uncertain updates.
3. **Approve** and **Reject** decide the one request on screen. The headline summarizes what it allows and the box shows the exact text. **Answer** opens the agent's questions. **Reply** opens a message box directly in Focus or the Inbox preview. Press Escape to close it and keep your draft. Sending starts an idle agent. For a running task, **Redirect** delivers it now or after the current turn, and **Stop** ends the run and holds queued messages. **Delegate** starts a new T3 thread with the same model, permissions and folder. It does not inherit the conversation. Replies appear in the new thread.
4. **Context** opens the suggested next step, thread mode and latest decision. **See details and evidence** shows the source excerpts, branch and working directory. **Discuss privately** keeps a separate conversation and draft for each task. Opening a discussion fetches available context for older settled work.
5. **… → Projects, threads and priority** controls what appears. Turning an item off drops its t3nfold summary and copied source. Titles remain in preferences so you can switch it back on. Local discussions and drafts are retained.
6. **Autonomy** controls supervision and shows decision history. **Voice** uses an independent cursor, typed commands and a local browser voice if available. **Talk with Codex** there starts a spoken conversation about the task on screen. See below.

Press **I** for Inbox, **J/K** for next or previous, **R** to reply or answer, **C** for Discuss, **D** for details, **L** for Later, **V** for Voice, **T** for the original thread, and **?** for help. In the Inbox, task shortcuts act on the preview and **J/K** move through the current list. Command-K searches.

### Search memory

Press **M** or choose **… → Search memory**. Search by words, project, thread, source link, message or request identifier. Local matches include standing instructions, always-ask rules, saved instructions, decisions, constraints and actions. All your search words must match, in any order. When T3 is connected, its conversation search also supplies relevant messages.

Choose **Show context** to read the surrounding conversation and completed subagent findings from T3. **Open in T3** opens the source thread. Older records sometimes contain only a decision and its time. In that case the dialog labels nearby messages as approximate. A missing history connection leaves only saved messages available. T3 search itself may miss subagent text, so open the parent conversation’s context for findings.

The supervisor can ask for the same search within its project and receives the best matching thread’s context. Prior decisions inform the model without authorizing new work. Private discussions, drafts and excluded threads are outside search. Excluding a thread or removing it from the active cache clears its local action records. The SQLite database retains redacted details of new acknowledged actions, including answers and approvals. Older actions cannot always be reconstructed.

### Supervision

Open the mode control in the header to choose the default. Under **Projects and threads**, choose a project or a single conversation. A thread setting wins over its project, which wins over the default. Choose the inherited option to remove an override. **Context** also lets you change the current thread directly. These settings persist across restarts.

- **Manual** leaves every decision to you.
- **Supervised** is the default. It handles routine questions and checks within the goal. Product decisions and unclear requests come to you. For unrequested work, choose **Review suggested chat** to read or edit the proposed instruction. **Start new agent** approves it in a separate conversation. Closing the dialog sends nothing.
- **Autonomous** also lets the supervisor make product decisions when confident and start unrequested work in separate chats.

In both active modes, replies are for unfinished work you requested in that conversation. Independent investigations start in a new chat in the same folder. The supervisor uses the conversation to judge scope, so a mistaken classification is still possible.

Standing instructions guide the model. **Always ask me about** matches phrases without regard to case. See **History** for decisions, reasons and delivery problems. A review marked complete leaves the t3nfold inbox without settling the original T3 thread. Delegation starts a separate thread in the same project, which inherits the project's mode.

Automatic action requires the operating grant and a supervisor model. A second decision checks the proposed work before delivery. Always-ask rules and thread modes still apply. Decisions are recorded in History. Reviewed acknowledges the current briefing in t3nfold only. Agents shows recommended work. Updates includes informational and uncertain items.

## Models and privacy

`npm start` uses the installed Codex login and GPT-6.3 Astra for project briefings, private discussion and supervision. Conversation text and pending requests are sent to OpenAI and consume plan allowance. "Private" means the discussion is not sent into T3. It is processed by the configured provider.

Set `RELAY_MODEL=claude` for Claude Opus 5.6 through the installed Claude command line, or supply an installed Ollama model name to use local inference. `RELAY_SUPERVISOR` inherits the briefing model unless set explicitly. An empty supervisor disables automatic actions. Existing environment names and the local storage directory are retained for compatibility.

The service reconciles changed conversations within a T3 project. It receives the message history available in T3's bounded response and can miss older context. It cannot verify files or test results independently. Failed analysis appears in Updates for retry. Inspect consequential decisions against the source.

### Talk with Codex

In **Voice**, press **Talk with Codex** and allow the microphone. Ask about the task on screen and Codex answers aloud, with the last exchange shown as text. This needs the `codex` command (tested with 0.180.0) signed in with a ChatGPT account. Run `codex login` if it is not. It uses that account's Codex allowance and no API key.

- **It only talks.** t3nfold gives the voice no way to approve, reply or delegate in T3. Saying “approve” does nothing. Use **Review in Focus** to act. The voice can still misstate what it did or what the notes say, so trust the screen.
- **What leaves this machine.** While a conversation is open, your microphone audio and the task's notes go to OpenAI. The notes hold its title, project, branch, summary, pending requests and recent message excerpts. Nothing is sent before you press the button. t3nfold does not save the audio or the words.
- **When it ends.** Press **End conversation**, exit Voice, move to another task or close the page. The microphone and the Codex process stop. **Mute** silences the reply, not your microphone.

Typed commands and prompts work during a conversation, but are shown and not read aloud.


### Privacy and verification

t3nfold uses a private directory at `~/.relay`. The session and SQLite file are sensitive and are not encrypted by t3nfold. Do not share that directory or forward the port. Any local process able to browse the site can access its summaries and, with an operate grant, act on your agents. `RELAY_HOME` overrides the private directory and `RELAY_PORT` changes the local listening port.

Run `npm test` for deterministic tests. `npm run test:browser` runs t3nfold on port 4197 against a stand-in T3 server with sample threads, so it never reads or messages real agents. It uses a stand-in Codex too. `tests/voice-live.mjs` optionally checks a real spoken conversation with a WAV recording and uses your Codex allowance. Set `RELAY_SHOTS` to a folder to keep screenshots. See [architecture and validation](ARCHITECTURE.md) and [implementation log](PLAN.md).
