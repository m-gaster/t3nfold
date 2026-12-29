# Relay

A read-only companion to the local T3 Code desktop app. Open [Relay](http://127.0.0.1:4189/) to see one decision at a time. Use **Open in T3** to answer or approve. Nothing you type into Relay goes to an agent.

## Start

From this repository, with T3 running and the read-only session installed, run `npm start`. This builds the application and serves it at **http://127.0.0.1:4189/**. Stop just Relay with Control-C in its terminal. Keep the same host and port when reopening it.

For a fresh installation use Node.js 22.12 or later and run `npm ci`. Node 22 may print an experimental SQLite notice. The browser test additionally needs `npx playwright install chromium`.

### Connect or renew access

The initial 30-day grant was created on this machine on December 29, 2026. A grant is a private credential. To authorize another installation or renew after expiry, run this in the account that owns T3. Keep the explicit read scope because the command's defaults are much broader.

```sh
umask 077
mkdir -p "$HOME/.relay"
t3 auth session issue --scope orchestration:read --ttl 30d --label Relay --token-only > "$HOME/.relay/session.new" &&
  mv "$HOME/.relay/session.new" "$HOME/.relay/session"
```

Relay reads the file on each request. If the screen says T3 is offline, check that T3 desktop is open, the grant is current and the installed protocol is supported. A cached view can outlive a disconnected session. To revoke access, identify the Relay session with `t3 auth session list` and follow `t3 auth session revoke --help` for that session only.

## Use

1. **Focus** holds the selected decision while other work changes. **Skip** moves on. **Later** puts it aside for four hours. Use **Inbox → Later** to bring it back early.
2. **Inbox** previews on hover or keyboard focus. Tap a row on narrow screens to preview. **Running** shows active work. **All** includes settled threads and uncertain updates.
3. **Context** opens the suggested next step and shadow classification. **See details and evidence** shows the source excerpts, branch and working directory. **Discuss** keeps a separate conversation and draft for each task. Opening a discussion fetches available context for older settled work.
4. **… → Projects, threads and priority** controls what appears. Turning an item off drops its Relay summary and copied source. Titles remain in preferences so you can switch it back on. Local discussions and drafts are retained.
5. **Autonomy** simulates routing only. No model is contacted for a second opinion. **Voice** uses an independent cursor, typed commands and a local browser voice if available. There is no microphone or remote speech service.

Press **I** for Inbox, **J/K** for next or previous, **C** for Discuss, **D** for details, **L** for Later, **V** for Voice, **T** for the original thread, and **?** for help. Command-K searches.

### Optional local language model

The default uses T3 state and English text extraction. For richer summaries and answers, use an installed local Ollama model. On this machine the following configuration was tested with synthetic material. If Ollama is already listening on the local port, skip the first command. Otherwise run it in a separate terminal.

```sh
OLLAMA_NO_CLOUD=1 OLLAMA_HOST=127.0.0.1:11434 ollama serve
```

Launch Relay with the model name in the same shell command.

```sh
RELAY_MODEL=gemma4:e2b-it-q4_K_M npm start
```

`RELAY_MODEL` chooses the local model. Omit it to disable inference. The provider checks model metadata for remote execution, refuses redirects, and has no access to tools. Use only a trusted local server. No subscription or external model credential is used. Generated summaries can be wrong. Check the original conversation before acting.

### Privacy and verification

Relay uses a private directory at `~/.relay`. The session and SQLite file are sensitive and are not encrypted by Relay. Do not share that directory or forward the port. Any local process able to browse the site can access its summaries. `RELAY_HOME` overrides the private directory and `RELAY_PORT` changes the local listening port.

Run `npm test` for deterministic tests. `npm run test:browser` runs a separate Relay instance with a temporary store on port 4197, requires a working grant and at least two open decisions, and reads real local threads. It tests navigation and links without sending responses. See [architecture and validation](ARCHITECTURE.md) and [implementation log](PLAN.md).
