# Verified order collection design

Residents show a one-time collection code when receiving a dispatched order. Drivers verify direct handoffs. For lobby or security collection, the assigned driver first confirms drop-off and an actively assigned coordinator then verifies final collection.

## Approaches

- Coordinator verification at dispatch would require no driver action, but dispatch records warehouse departure and does not establish apartment custody.
- Driver confirmation before coordinator verification adds one step and gives fulfillment an auditable custody record. The owner selected this approach.

## Custody and fulfillment

Store driver drop-off confirmation on the existing fulfillment record with actor and timestamp. Confirmation is available only to the assigned driver for dispatched lobby or security orders. It records one audit event and leaves the fulfillment state dispatched, with no inventory, refund, or delivered notification effects. Repeating confirmation is safe.

Before drop-off, the assigned driver can verify a handoff when physically giving the order to the resident, including for lobby and security orders. The driver can also record an unsuccessful delivery through the existing return and refund flow. After drop-off, only an assigned coordinator can complete collection with a valid credential. For the local pilot, support reconciles no-shows and other post-drop-off exceptions manually and the fulfillment remains dispatched until verified collection. A terminal post-drop-off failure action would require a separate custody, returns, and refund policy. Staff cannot mark it delivered without verification. Lock and recheck custody, fulfillment state, and current authorization inside the transaction. Coordinator assignment must be active and the apartment approved.

## Credentials and recovery

Use owner-only issuance for qualified, paid, dispatched orders. Generate a six-digit PIN and an opaque QR token with at least 256 bits of randomness. Store separate keyed digests scoped to order and credential version. Expiry is the earlier of 30 minutes after issue or two hours after the order window ends. Regeneration replaces both credentials. Allow at most three issues per rolling hour, and show the next available time when capped. Show the credential only in the current resident session in memory. A lost response consumes an issuance. An exhausted issuance budget requires waiting until the next eligible issuance time or contacting support if the window closes first.

Use a persistent per-order failure counter and 15-minute lock after five wrong attempts across credentials, plus an actor throttle. Commit failed-attempt updates before returning an error. Successful verification consumes both methods and atomically records the final handoff, audit event and notification. Use a keyed request fingerprint to distinguish a matching retry from a changed submission. Record server-generated proof for verified collection and preserve driver failure reasons.

## Interface and rollout

Reuse the resident and staff workspaces, existing QR generator, and same-origin APIs. Enable camera scanning where the browser supports it and provide manual PIN entry on all pilot devices. Keep credentials out of URLs, caches, storage and logs. Verify Chrome on Android for camera scanning and PIN entry on mobile Safari. Adding a bundled decoder requires separate approval.

Keep the feature off for the live pilot. For an enforcement rehearsal, upgrade every serving instance before enabling and pause delivery writes during any rollback to legacy code. Old staff clients attempting delivery under enforcement receive a credential-required response. Hide legacy PINs when enabled and remove the stored legacy field only after all callers have migrated and rollback compatibility is resolved. No hosted deployment or live integration is part of this work.

## Driver app handover (added with the driver workflow)

In the driver app, the driver confirms lobby and security drop-offs for an apartment together, when the coordinator's one-time four-digit handover code is accepted. The coordinator shows the code from the collection handoff page. Codes expire after 30 minutes, and five wrong entries lock the handover for 15 minutes. With verified collection off, the code records the handover only; orders still need the driver's per-order handoff.
