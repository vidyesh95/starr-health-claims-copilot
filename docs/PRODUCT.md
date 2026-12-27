# Product

## Users

- **Claims officer (primary).** Reads claim documents, applies policy rules, spots problems and decides.
- **Claims lead.** Watches the queue, turnaround and overrides, and answers for quality.
- **Audit and compliance.** Needs to see who or what decided, when and why.

These roles come from the brief. No user interviews have been held, and the workbench does not yet separate roles.

## Problem

Starr Health processes 40,000 claims a month. Each means reading 10 to 40 pages, applying room-rent caps, waiting periods, co-pay and non-payable items by hand, watching for fraud, and re-keying the result into a legacy core system. Turnaround is 4 days and the regulator wants it faster. Claim data must stay in India, and the rules change.

How officer time splits between reading, calculating and data entry is not known; pilot week 0 measures it.

## Jobs

When a claim arrives, the officer wants to:

1. See what was claimed without reading every page first.
2. Know the payable amount and the reason for each deduction.
3. Check any figure against the page it came from.
4. Be told about duplicates, impossible dates, wrong totals and mismatched identities.
5. Approve, override or send back, with the reason on record.
6. Get the decision into the core system once, and confirm it arrived.

The lead wants the queue and turnaround in one place. Audit wants a history that cannot be quietly edited.

## Scope

- Multi-file upload and the automated test hook.
- Page classification and structured extraction, including handwritten Hindi with translation.
- Deterministic adjudication for the Smart, Family and Senior plans, versioned by admission date, including day-care and non-network co-pay from 1 January 2027.
- Policy clause citations and plain-language explanations.
- Four fraud and quality signals.
- Workbench with queue, evidence view, decisions, turnaround metrics and claim chat.
- Core system push and reconcile.
- Append-only audit trail, evaluation runner and Docker Compose install.

## Non-goals

- Paying or rejecting a claim without an officer.
- Letting a model calculate, change or decide an amount.
- Concluding that fraud occurred. Flags send a claim to a person.
- Member or hospital portals, pre-authorisation, payments and query correspondence.
- Policy administration. Member and policy data stay in the core system.
- A rule editor. Rule changes are code changes with tests.
- Processing real patient data in the current deployment (see [data residency](../ARCHITECTURE.md#13-data-residency)).

## Success metrics

All values below are targets for a pilot, not results. The pilot plan and stop criteria are in [ARCHITECTURE.md](../ARCHITECTURE.md#15-pilot-with-5-claims-officers).

| Metric | Target | Baseline |
|---|---|---|
| Median turnaround, received to decision | Under 1 day | 4 days, from the brief |
| Officer handling time per claim | 40% below baseline | Measured in pilot week 0 |
| Payable agreement with the officer, within INR 1 | At least 90% | Not applicable |
| Decision agreement with the officer | At least 90% | Not applicable |
| Fraud flags judged false | At most 1 in 10 flagged claims | Measured in pilot week 0 |
| Core pushes reconciled within one day | All | Measured in pilot week 0 |

Guardrails to watch: override rate and reasons, claims failed or queried, and model cost per claim.

Measured cost, time and accuracy are in the [README](../README.md#gold-set).
