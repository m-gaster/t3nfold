# t3nfold roadmap

Reduce the attention you spend per meaningful, successfully completed objective. The first milestone is an afternoon away from the computer followed by a clear account of what changed, what was verified, and where your judgment matters.

## Agency and long-running work

Give Astra, the supervising coding agent, access to T3 conversations and controls, repositories, tests, and the tools to investigate and act. Start with the current project and follow relevant evidence across projects. Provide direct text conversation from the outset.

Use [Beads](https://github.com/steveyegge/beads) to track work that spans sessions, depends on other work, or needs a handoff. Keep brief questions and routine exchanges out of the tracker. You should never have to maintain it yourself.

- **Beads owns task state.** Record the objective, success criteria, dependent tasks, ownership, blockers, and the next step. Use existing project trackers where available. Decide how to store tasks for projects without a tracker during the architecture review.
- **T3 owns execution.** Link each task to its T3 conversations. One task may need several attempts, a separate investigation, and independent verification.
- **SQLite holds memory.** Keep decisions, preferences, evidence, what you have reviewed, and links between tasks and threads. Maintain a compact working summary for Astra. Retrieve current task status from Beads instead of maintaining a second queue in SQLite.

On startup or a relevant change, reconcile open commitments with live T3 work. Check claimed work as well as ready work. A ready-only query misses interrupted assignments. Use distinct worker identities for claims. Check for an existing run before dispatching another, including after a restart.

**First end-to-end test** — Give Astra an investigation that blocks a fix. Restart t3nfold while the investigation is running. Astra should recover the existing assignment, use its findings to unblock the fix, and catch a worker reporting success with a failing test. It should pursue the correction, verify the original objective, close the task with evidence, and brief you without duplicate work or a reminder.

## Outcome ownership and attention

Delegate routine implementation and investigation to Opus or Sol when helpful. Ask Fable for independent judgment on consequential questions. Iterate on objections and revised proposals using the converge approach. Astra owns the final recommendation and explains material disagreements.

Act within granted authority. Distinguish a decision needed now from information that can wait for the next briefing. Surface the goal, changes since your last review, evidence, implications, recommendation, and any specific request. An empty queue is appropriate when nothing needs you.

## Introspection and self-development

Collect evidence from the beginning. Review both unnecessary interruptions and moments when Astra should have asked for input. Investigate missed commitments, premature closure, repeated corrections, and gaps in delegation or communication. Apply lessons to memory, instructions, tools, and t3nfold itself within granted authority. Track substantial improvements in Beads and evaluate their effects against past and subsequent cases.

## Interface and voice

Revisit Focus and Inbox once real supervision shows what deserves space. Support adaptive briefings, direct intervention, and access to original evidence. Extend the same persistent conversation to voice so an entire session can happen while walking.
