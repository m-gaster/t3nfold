# Where attention belongs

Astra already owns long-lived conversation, delegation, investigations, briefings and follow-up. Its attention summary combines owner questions with thread requests. A separate Focus destination currently adds another queue, yet omits Astra's questions. Keep Astra as home and Inbox as the durable index. Make Focus a reading mode entered from an eligible Inbox item, with stable selection, next and return to the list. Preserve access to ordinary threads via secondary filters and search.

Separate owner attention from thread state and supervision. Admit concrete pending requests, explicit owner-only choices or reviews and material findings with a consequence. Require evidence of why now. Exclude routine reports, offers to continue, inferred permissions, already delegated work and conversational responses. Keep incomplete coverage visible. Use the same criteria for counts and navigation. Route Astra requests to their existing answer path.

Use a subject heading and distinct supporting evidence. Show the exact request and relevant options, sourced recommendations and tradeoffs, findings and implications, or supplied measurements and images where available. Lead with the action matching the request, put secondary controls behind disclosure, and offer no decision on information alone.

## Implementation decisions

Use a shared pure admission function on the final snapshot tasks, after supervision has applied overrides. Keep supervision authority and settlement unchanged. Accept live T3 requests and native plan reviews. Require model judgment with exact current source evidence and distinct stakes for prose choices or consequential findings. Keep everything else discoverable and countable in Updates, Agents (existing suggestions only), Running and All. Remove Let agent cook. Use stable evidence identities for acknowledgment independent of thread revision.

Use one ordered Inbox collection including Astra questions and informational findings. Prefer Astra over overlapping inferred worker questions by issue; preserve independently actionable native requests. Keep outages and delivery problems visible. Focus hides the list in the Inbox, retains selection, and uses the same renderer. Search, voice and new chat open ordinary previews. Old Focus links lead into Inbox. Use subject titles or composed headings with complete requests below. Answer or Approve/Reject for requests, acknowledge for findings, secondary actions under More. Test both admitted and excluded examples and inspect desktop and mobile.

The existing thread reader in src/briefing.ts already produces Task.judgment, a reason and a synthesized headline. Extend its output with a verbatim supporting quote, checked against the current message. No new supervision actions. Missing or stale support means Updates. Use the source request or message as identity, independent of generated wording. With no usable subject, name the project and request type.
