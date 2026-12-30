# Relay

A companion to the local T3 Code desktop app. Open [Relay](http://127.0.0.1:4189/) to see one decision at a time and act on it: approve, reject, answer, reply, stop, redirect or delegate. Configured supervision can also act while the browser is closed. **Discuss privately** and **Voice** never send anything to a coding agent.

## Start

From this repository, with T3 running and a session installed, run `npm start`. This builds the application and serves it at **http://127.0.0.1:4189/**. Stop just Relay with Control-C in its terminal. Keep the same host and port when reopening it.

For a fresh installation use Node.js 22.12 or later and run `npm ci`. Node 22 may print an experimental SQLite notice. The browser test additionally needs `npx playwright install chromium`.

### Connect or renew access

The initial 30-day grant was created on this machine on December 29, 2026 and can only read. **To act from Relay, replace it once** with the command below. The same command renews an expired grant or authorizes another installation. Run it in the account that owns T3. A grant is a private credential. Keep both explicit scopes because the command's defaults are much broader. Leave out `--scope orchestration:operate` to keep Relay read-only.

```sh
umask 077
mkdir -p "$HOME/.relay"
t3 auth session issue --scope orchestration:read --scope orchestration:operate --ttl 30d --label Relay --token-only > "$HOME/.relay/session.new" &&
  mv "$HOME/.relay/session.new" "$HOME/.relay/session"
```

Relay reads the file on each request and shows the action buttons within 30 seconds of the change. If the screen says T3 is offline, check that T3 desktop is open, the grant is current and the installed protocol is supported. A cached view can outlive a disconnected session. To revoke access, identify the Relay session with `t3 auth session list` and follow `t3 auth session revoke --help` for that session only.

## Use

1. **Focus** holds the selected decision while other work changes. **Next item** moves on. **Later** puts it aside for four hours. Use **Inbox → Later** to bring it back early.
2. **Inbox** previews on hover or keyboard focus. Tap a row on narrow screens to preview. **Running** shows active work. **All** includes settled threads and uncertain updates.
3. **Approve** and **Reject** decide the one request on screen. The headline summarizes what it allows and the box shows the exact text. **Answer** opens the agent's questions. **Reply** sends an instruction and starts an idle agent. For a running task, **Redirect** delivers it now or after the current turn, and **Stop** ends the run and holds queued messages. **Delegate** starts a new T3 thread with the same model, permissions and folder. It does not inherit the conversation. Replies appear in the new thread.
4. **Context** opens the suggested next step, thread mode and latest decision. **See details and evidence** shows the source excerpts, branch and working directory. **Discuss privately** keeps a separate conversation and draft for each task. Opening a discussion fetches available context for older settled work.
5. **… → Projects, threads and priority** controls what appears. Turning an item off drops its Relay summary and copied source. Titles remain in preferences so you can switch it back on. Local discussions and drafts are retained.
6. **Autonomy** controls supervision and shows decision history. **Voice** uses an independent cursor, typed commands and a local browser voice if available. **Talk with Codex** there starts a spoken conversation about the task on screen. See below.

Press **I** for Inbox, **J/K** for next or previous, **R** to reply or answer, **C** for Discuss, **D** for details, **L** for Later, **V** for Voice, **T** for the original thread, and **?** for help. Command-K searches.

### Supervision

Open the mode control in the header to choose the default. Under **Projects and threads**, choose a project or a single conversation. A thread setting wins over its project, which wins over the default. Choose the inherited option to remove an override. **Context** also lets you change the current thread directly. These settings persist across restarts.

- **Manual** leaves every decision to you.
- **Supervised** is the default. It handles routine questions and checks within the goal. Product decisions and unclear requests come to you.
- **Autonomous** also lets the supervisor make product decisions when confident.

Standing instructions guide the model. **Always ask me about** matches phrases without regard to case. See **History** for decisions, reasons and delivery problems. A review marked complete leaves the Relay inbox without settling the original T3 thread. Delegation starts a separate thread in the same project, which inherits the project's mode.

Automatic action needs both an operating grant and a locally installed Ollama supervisor. With Ollama running, start Relay with the following command using your chosen model name.

```sh
RELAY_SUPERVISOR=gemma4:e2b-it-q4_K_M npm start
```

This enables supervision for existing open requests as well as new ones, even with no browser open. Set any Manual overrides before enabling it. An unset supervisor or a read-only grant pauses automatic action. The separate `RELAY_MODEL` setting below controls summaries and private discussion only.

Relay can answer questions, send instructions, delegate, review reports and approve routine checks or file reads. Other permissions, private requests, production changes and irreversible operations require a person. The supervisor reads conversation excerpts, not the repository. It can misinterpret a request, and even a test script may have side effects. Keep production approval enforced separately in your deployment system. Relay cannot control actions an agent can already perform independently.

### Talk with Codex

In **Voice**, press **Talk with Codex** and allow the microphone. Ask about the task on screen and Codex answers aloud, with the last exchange shown as text. This needs the `codex` command (tested with 0.180.0) signed in with a ChatGPT account. Run `codex login` if it is not. It uses that account's Codex allowance and no API key.

- **It only talks.** t3nfold gives the voice no way to approve, reply or delegate in T3. Saying “approve” does nothing. Use **Review in Focus** to act. The voice can still misstate what it did or what the notes say, so trust the screen.
- **What leaves this machine.** While a conversation is open, your microphone audio and the task's notes go to OpenAI. The notes hold its title, project, branch, summary, pending requests and recent message excerpts. Nothing is sent before you press the button. t3nfold does not save the audio or the words.
- **When it ends.** Press **End conversation**, exit Voice, move to another task or close the page. The microphone and the Codex process stop. **Mute** silences the reply, not your microphone.

Typed commands and prompts work during a conversation, but are shown and not read aloud.

### Optional local language model

The default uses T3 state and English text extraction. For richer summaries and answers, use an installed local Ollama model. On this machine the following configuration was tested with synthetic material. If Ollama is already listening on the local port, skip the first command. Otherwise run it in a separate terminal.

```sh
OLLAMA_NO_CLOUD=1 OLLAMA_HOST=127.0.0.1:11434 ollama serve
```

Launch Relay with the model name in the same shell command.

```sh
RELAY_MODEL=gemma4:e2b-it-q4_K_M npm start
```

`RELAY_MODEL` chooses the local model. Omit it to disable inference. The provider checks model metadata for remote execution, refuses redirects, and has no access to tools. Use only a trusted local server. Summaries and private discussion use no subscription or external model credential. Generated summaries can be wrong. Check the original conversation before acting.

### Privacy and verification

Relay uses a private directory at `~/.relay`. The session and SQLite file are sensitive and are not encrypted by Relay. Do not share that directory or forward the port. Any local process able to browse the site can access its summaries and, with an operate grant, act on your agents. `RELAY_HOME` overrides the private directory and `RELAY_PORT` changes the local listening port.

Run `npm test` for deterministic tests. `npm run test:browser` runs Relay on port 4197 against a stand-in T3 server with sample threads, so it never reads or messages real agents. It uses a stand-in Codex too. `tests/voice-live.mjs` optionally checks a real spoken conversation with a WAV recording and uses your Codex allowance. Set `RELAY_SHOTS` to a folder to keep screenshots. See [architecture and validation](ARCHITECTURE.md) and [implementation log](PLAN.md).
