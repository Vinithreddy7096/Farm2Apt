# Launch readiness

Live payments are on hold pending approval and supporting evidence. This register records open actions for Operations and Finance. Provider submissions, due dates and named owners require team input.

| Item | Accountable function | Status | Evidence and next action |
| --- | --- | --- | --- |
| Gateway onboarding | Finance | Pending provider selection and submission | Record provider, responsible person, submission and due dates, sandbox access, live approval and reconciliation evidence. |
| Messaging templates | Support | Pending provider and template list | Record submission and due dates, template identifiers, sandbox access and approval. |
| Food safety | Operations | Pending local validation | Record advisor evidence and supplier/warehouse follow-up. |
| Tax and invoices | Finance | Pending local validation | Record advisor evidence and invoicing follow-up. |
| Privacy and consumer review | Product | Pending local validation | Record reviewer, evidence and follow-up. |
| Supplier and fallback | Procurement | Pending recruitment and confirmation | Record supplier selection, pack capacity and fallback readiness. |
| Apartment pilot and coordinators | Community | Pending recruitment and confirmation | Record participating apartments, coordinator names and handoff review. |
| Payment gateway integration | Engineering and Finance | Not built. Only the sandbox simulator exists. | Integrate the selected gateway, verify signed webhooks, captures, refunds, and reconciliation against provider sandbox and live test transactions, and record the evidence before any live pilot. |
| Notification channel integration | Engineering and Support | Not built. Only the sandbox outbox exists. | Connect the approved messaging provider and templates, verify opt-in, delivery, retries, and failure handling with test recipients, and record the evidence before any live pilot. |
| Return quality runbook | Operations | Draft awaiting approval | Set the quality criteria and complete the approval record in [Returned stock quality decision](runbooks/return-quality.md). |
| Phase 5 hosted rehearsal | Engineering | Ready to run once staging has the worker, Redis, and sandbox settings | Follow the Phase 5 section of the [staging runbook](runbooks/staging.md) and attach the rehearsal evidence file. |
| Verified order collection | Community and Engineering | Local rehearsal only | Verify QR scanning on a physical Android device and PIN fallback on mobile Safari before enabling. See the [verified collection runbook](runbooks/verified-collection.md). |

| Phase 10 in-app notifications | Engineering and Product | Local verification | Apply the additive inbox migration, then rehearse with synthetic accounts. See the [inbox runbook](runbooks/in-app-notifications.md). |

## Week 2 handoff

FTA-6–8 can build on authenticated supplier scope. Confirm farmer approval states, targeted offer fields, supplier recruitment status and the open dependencies above with Product and Operations before pilot use.
