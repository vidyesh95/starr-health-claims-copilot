# Problem Statement 
## Forward Deployed Engineer
## Scale

Starr Health Claims Copilot

```text
Change request from the client
M7 Change request from Starr Health
Starr Health has approved two changes for its new policy year. They apply to claims with an admission date on or after 1 Jan 2027. Claims admitted before that keep today's rules, so your rules engine now needs a version by date.

1. New claim type: day-care procedures
A day-care claim is a treatment finished in under 24 hours that the policy pays without the usual 24-hour hospitalisation rule: cataract surgery, dialysis, chemotherapy, lithotripsy (kidney stones), tonsillectomy and endoscopic procedures.
Treat a claim as day-care when the discharge summary says "day care" or "day-care", or the admission and discharge are on the same date.
Room-rent capping and its proportionate deduction do not apply to day-care claims (there is no room stay). Non-payables (clause 5.1), waiting periods, the cataract sub-limit and co-pay still apply.
Show the claim type in the officer workbench and in the decision reason.
2. New co-pay rule: treatment at a non-network hospital
A claim from a hospital outside Starr's network carries a 15% co-pay.
The test hook already sends "network": true or false with every claim: use it. In the workbench, take it from the hospital and let the officer set it when it is unknown.
Apply it after all other deductions, on top of any age co-pay (Smart 10% at 61+, Senior 20%), and never above 30% co-pay in total.
Example: Senior plan, non-network hospital, ₹50,000 payable after deductions: 20% + 15% = 35%, capped at 30%, so ₹35,000 is paid.
What to ship
Both changes in your rules engine (not in a prompt), with unit tests, including the 1 Jan 2027 cut-off.
A CHANGELOG entry: what changed, why, and the date you shipped it.
Your evals re-run with at least 5 new cases of your own (day-care, non-network, and both together), with before and after numbers in the README.
In the test hook result, add "claim_type": "inpatient" | "daycare". Everything else in the hook stays exactly as it is.
The walkthrough will ask how you rolled this out without breaking claims already in the queue.
```

Overview
Starr Health, a health insurer, processes 40,000 claims a month. Each claim means a claims officer reading 10 to 40 pages (hospital bills, discharge summary, prescriptions, lab reports, ID), applying policy rules (room rent capping, waiting periods, co-pay, non-payable items), spotting fraud and deciding. Turnaround is 4 days and the regulator wants it faster. Deploy a claims copilot into their environment. Their core system is a legacy SOAP service, data must stay in India, and the client will change the scope mid-week.

Architecture expected (multiple systems)
Document ingestion with OCR or a vision model (async, queued) → deterministic rules engine plus LLM clause reasoning with citations → fraud signals → officer workbench → SOAP core adapter → audit log and evals.

You get
60 synthetic claim files: scanned PDFs and phone photos, some handwritten, some duplicated or tampered.

3 policy wordings (PDF).

A hosted mock core system: SOAP/XML, 2 to 6 second responses, sessions that expire.

A gold set of 20 claims with the expected payable amount and decision.

Claims pack: 60 claim files, 3 policy wordings and the 20-claim gold set: https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832538736-starr_claims_v1.zip. Core system (SOAP sandbox): https://d1zpa9eaxy19y4.cloudfront.net (operations at /; username sandbox, password starr-sandbox).

Test hook our automated tests use (keep it exactly; enable it with an env flag on your deployment): POST /api/eval/claims with {"claim_id", "policy_number", "files": ["<url>", ...], "network": true} downloads the files and queues the claim, returning {"status_url"}. GET on the status URL returns {"status": "queued|processing|ready|failed", "result": {"decision": "approve|partial|reject|query", "payable_amount", "fields": {"patient_name", "admission_date", "discharge_date", "diagnosis", "total_billed"}, "fraud_flags": ["duplicate_bill|impossible_dates|total_mismatch|name_age_mismatch", ...]}}. Decisions: approve = pay in full, partial = pay less than billed, reject = nothing payable, query = send back to an officer.

We send hidden claims one after another, including planted fraud. Your GitHub repo must be public, created after the brief unlocks.

Core requirements
Mandatory

M1 Discovery, architecture and rollout plan: a pilot with 5 officers, success metrics, risks, and your data residency approach.

M2 Ingestion pipeline: multi-file upload, page classification (bill, discharge, prescription, ID, other), and structured extraction (patient, admission and discharge dates, diagnosis, line items with amounts). Async with retries and progress.

M3 Adjudication: deterministic rules (proportional room-rent deduction, co-pay, sub-limits, waiting periods, non-payables) plus LLM interpretation of policy clauses with citations to the policy text. A payable amount with a reason on every line.

M4 Fraud and quality signals: duplicate bills across claims, impossible dates, totals that don't match their lines, name or age mismatches between documents.

M5 Officer workbench: a queue; a claim view where every extracted field links to its source page; approve or override with a reason (overrides are logged); turnaround metrics.

M6 Core integration: a SOAP adapter with session handling, retries and idempotency, pushing decisions and reconciling status.

M7 Change request (unlocks in your portal on 23 Dec, 10:00 AM): a new claim type and a new co-pay rule. Ship it with a changelog and updated evals.

Good to have

G1 Reproducible evals: field-level F1, payable amount error, decision accuracy, ₹ cost per claim, latency per step.

G2 An audit trail of every automated and human decision.

Bonus
Handwritten Hindi documents. An officer chat grounded on one claim's documents. A Docker Compose install for on-prem.

Evaluation checklist

Area	What we look for	Points
Discovery, architecture, rollout	Realistic, risk-aware, residency covered	8
Extraction pipeline	Field accuracy on hidden claims, async robustness	18
Adjudication	Payable amount accuracy with correct citations	20
Fraud signals	Catches the planted cases, few false alarms	10
Officer workbench	Source highlights, overrides, audit	12
Core adapter	Sessions, retries, idempotency	10
Change request	Shipped in time, evals updated	12
Evals and engineering	Reproducible evals, docs, tests, deployment	10
Bonus	Any bonus feature, working live	+30

Walkthrough will ask about: which decisions you kept out of the LLM and why, how an officer can trust a number, and how you handled the change request.
