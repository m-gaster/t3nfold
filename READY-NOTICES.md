# When should a ready task wake Astra?

Proposal only. A parent task was ready before Astra assigned a separate review task. After Astra finished its turn, the parent notice started another turn while the reviewer was working. No running turn was interrupted.

## Hold a redundant notice without losing it

When building a new automatic message in dispatchEvents, use the current polling cycle’s ready list, task snapshot and project-specific review links. Do this once at dispatch because a notice can predate the review. Avoid extra thread reads. Preserve existing delivery and retry rules for messages already committed to send.

- Only consider queued readiness notices. Keep the latest version matching the current parent update time and retire older versions when the current record is confirmed. Leave a temporarily ineligible notice pending. Existing assignment, pause, cancellation and closure handling still applies.
- Hold that notice without marking it delivered while any linked review task is confirmed open or in progress, including while awaiting dispatch, blocked, failed or awaiting Astra’s response to a verdict. Let the review’s own notices through. A missing review record is not evidence of active work. Preserve existing gap reporting and avoid permanently discarding anything on incomplete reads. If the parent’s readiness cannot be checked, retry that notice on the next successful poll.
- After closure or abandonment, deliver the current notice once if the parent remains open, ready and unassigned. Send nothing if the batch is empty. Keep requests, results, failures, deadlines and unrelated work independent.
- Outside this case, preserve reminders for newly created or enrolled work and subsequent edits. Creation alone does not prove work will continue. A general change to reminders needs separate evidence.

## Reduce message size independently

Keep event details and references, the evidence and speech instructions, and a reminder to request current status before acting when context is missing or has been shortened. Keep the full recovery record for session recovery and explicit status requests. Verify review answers still get recorded through the existing review or status lookup, since building recovery context also reads reviews.

## Checks before shipping

Replay both orderings of readiness and review creation. Check silence during a review, mixed batches, a blocked or failed reviewer, and an answered review awaiting closure. Edit the parent repeatedly and restart while held. Expect a single current reminder after closure or abandonment if still unattended, none after assignment or cancellation. Cover unavailable snapshots, missing review records, ordinary ready work, compact automatic messages, review answer recording and full session recovery.
