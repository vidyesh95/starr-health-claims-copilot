# Architecture and rollout

Starr Health Claims Copilot reads a claim's documents, computes a payable amount with a reason on every line, raises fraud signals, and hands the claim to an officer who decides. This document describes the code as it is. Gaps and limits are stated where they apply.

## 1. Discovery

The brief: 40,000 claims a month, 10 to 40 pages each, a 4-day turnaround, a legacy SOAP core system, data that must stay in India, and a change of scope mid-week.

Findings from the claims pack and the SOAP sandbox that shaped the design:

- Plan, age, sum insured and first policy date come from the core system's `GetPolicy`. The policy PDFs carry no sum insured.
- At least 12 of the 60 sample claims contain the same bill page twice. Counting both doubles the bill.
- Repeated bills across claims are different scans, so file hashes do not find them.
- Planted fraud keeps a first name and swaps the surname, while scans misread single letters.
- Core sessions expire by age and by call count, and calls take 2 to 6 seconds.
- The gold set approves some claims with small deductions. The cut-off between `approve` and `partial` is our inference (see section 6).

Still to confirm with Starr Health: the approve/partial threshold, where hospital network status is mastered, the peak-hour claim rate, retention periods, and which India-region model service is acceptable.

## 2. System

```mermaid
flowchart LR
  H[Test hook client] --> C
  O[Claims officer browser] --> C
  subgraph VM["Single VM, AWS ap-south-1, Docker Compose"]
    C[Caddy: TLS, static web app] --> A[API: Hono]
    A --> P[(Postgres 16: claims, audit, pg-boss queue)]
    A --> F[(Local volume: files and page images)]
    W[Worker] --> P
    W --> F
    W --> T[poppler, sharp, Tesseract]
    W --> R[Rules engine: pure TypeScript]
    A --> R
  end
  W -->|page images, claim facts| G[Google Gemini Developer API]
  A -->|officer questions| G
  W -->|GetPolicy| S[Starr core: SOAP]
  A -->|submit, status| S
  W -->|SSRF-safe download| U[Claim file URLs]
```

| Part | Responsibility |
|---|---|
| `apps/web` | Officer workbench (React) |
| `apps/api` | Test hook, workbench API, sign-in, upload, chat, core push and reconcile |
| `apps/worker` | Download, rasterize, extract, adjudicate, explain |
| `packages/rules-engine` | Adjudication, policy rules and fraud checks. No I/O, no model calls |
| `packages/soap-core` | Core system client and idempotent submissions |
| `packages/llm` | Model adapter, retries, cost accounting |
| `packages/storage` | Local file storage and the SSRF-safe downloader |
| `packages/db`, `packages/contracts` | Schema and migrations, shared Zod contracts |

Data model: `claims` (status, policy snapshot, extraction, adjudication, citations, rule version, officer decision), `claim_files`, `claim_pages` (image, page type, model reading, OCR words), `llm_calls`, `soap_submissions`, `audit_events`.

## 3. Claim lifecycle

1. **Intake.** The test hook (`POST /api/eval/claims`, behind `ENABLE_EVAL_HOOK`) takes file URLs; the workbench takes uploaded PDF, JPG or PNG files. The claim row and its queue job commit in one transaction. The hook is idempotent on `claim_id`: an identical re-send changes nothing, a failed claim is retried, and different files or fields replace the claim.
2. **Download.** The worker fetches each file and records its SHA-256.
3. **Read.** PDFs are rasterized (up to 80 pages a file; a longer file is refused whole and the claim goes to an officer). Each page gets one model call for page type and fields, and a Tesseract OCR pass (English, and Hindi where installed). The policy is fetched from the core at the same time.
4. **Verify.** Pages with arithmetic mismatches, OCR disagreements, missing fields or conflicting documents are re-read by a stronger model (at most 8 pages a claim). Repeated bill pages are counted once, by comparing content.
5. **Adjudicate.** The rules engine computes every line, the waterfall, the decision and the fraud signals.
6. **Explain.** The model words how each cited clause applied.
7. **Ready.** The status is `queued`, `processing`, `ready` or `failed`, with a step name and percentage.
8. **Decide.** An officer approves, overrides with a reason, or queries. Only then can the decision be pushed to the core and reconciled.

## 4. How the brief is met

| Requirement | How | Gaps |
|---|---|---|
| M1 Discovery, architecture, rollout | This document | Targets and baselines still to be agreed |
| M2 Ingestion | Multi-file upload, five page types plus lab report, structured extraction, pg-boss with retries and progress | A PDF over 80 pages is not read and forces `query` |
| M3 Adjudication | Deterministic rules; model-worded explanations beside the quoted clause; amount and reason on every line | The model does not interpret clauses. Rules were encoded by hand from the wording |
| M4 Fraud | Duplicate bill, impossible dates, total mismatch, name or age mismatch | See section 8 |
| M5 Workbench | Queue, source-page links, approve/override/query, turnaround metrics | One shared officer login and a demo login |
| M6 Core adapter | Session renewal, backoff, fixed request id, reconcile | Status reconcile is officer-triggered |
| M7 Change request | Rules version by admission date, day-care, non-network co-pay, `claim_type` in the hook | No hospital directory was supplied: an unknown status is taken from the same hospital's other claims, else an officer sets it |
| G1 Evals | `pnpm eval` reports field F1, payable error, decision accuracy, cost and latency | Results below |
| G2 Audit | Append-only `audit_events` | See section 10 |
| Bonus | Hindi (prompt, OCR language, translation kept with the quote), claim chat, Docker Compose install | The install still needs outbound access to Gemini and the core |

Measured results and how to reproduce them are in the [README](README.md#gold-set).

## 5. Where the model is used, and where it is not

| Task | Who does it |
|---|---|
| Page type, field and line transcription, suggested line category, translation | Model |
| Amount confirmation, highlight position | Tesseract OCR |
| Every deduction, cap, co-pay, rounding, decision and fraud flag | Rules engine |
| Clause explanation text | Model, wording only |
| Questions about one claim | Model, read-only |
| Final decision | Officer |

The model transcribes and explains. It does not do arithmetic on the claim. It does supply the inputs, including amounts and a line category, so reading errors can change a result. That is why:

- Each value carries its file, page and quoted text, so an officer can check it against the image.
- Amounts are compared with an independent OCR reading, and doubtful pages are read again.
- Keyword rules override the model's category for the clause 5.1 non-payables and other recognised items.
- Document text is declared untrusted in the prompts, output must match a schema, and the model has no tools.
- Policy quotes come from the rules package, not the model. An explanation containing a number that is absent from the facts and clauses is discarded for the engine's own reason text. The check is on which numbers appear, not on whether the sentence is right.
- Chat answers without a valid page or clause citation are replaced with "not found".

A page no model can read, or a file that yields no pages, forces `query`. Other unresolved extraction warnings are written to the audit trail and do not by themselves change the decision.

**Why the numbers stay out of the model:** payment rules must give the same result every time, be testable to the rupee, and be explainable line by line to a member or regulator.

## 6. Policy rules and date versioning

`ruleVersionFor` picks `v2_post_2027` for an admission on or after 2027-01-01, else `v1_pre_2027`. A claim with no admission date uses v1 and is queried. The version is saved on the claim at first adjudication and reused on re-runs; replacing its documents clears it.

Order of calculation:

1. Line level: non-payables (5.1), claim-wide exclusions (5.2) and waiting periods (3.1, 3.2), room rent cap (4.1) and proportionate deduction (4.2). Each line is rounded to the rupee.
2. Cataract sub-limit per eye (4.3).
3. Sum insured cap (1.3).
4. Co-pay, last (6.1).

Version 2 adds two things:

- **Day-care:** the discharge summary says "day care" or "day-care", or admission and discharge are the same date. Room cap and proportionate deduction are skipped; everything else applies.
- **Non-network co-pay:** 15% when `network` is false, added to any age co-pay, with the total capped at 30%. When network status is unknown, it is taken from the same hospital's other claims if they all agree. If that fails, none is applied and the reasons say an officer should confirm it. It has no policy clause in the supplied wording.

Decision order: any fraud signal, or missing admission date or line items, gives `query`; nothing payable gives `reject`; deductions of 5% or less of billed give `approve`; otherwise `partial`. The 5% threshold is an inference from the gold set, not a policy term. Under it, an `approve` can pay less than the full bill.

**Rollout of the change request.** The version follows the admission date, not the processing date, so claims already queued with a pre-2027 admission keep the old rules. The hook result gained only `claim_type`. Unit tests cover the cut-off, day-care and the co-pay cap. A changelog entry and before/after eval numbers belong with the release.

## 7. Data flow for a number an officer can trust

Billed amount on the page, then the extracted line with its quote and page, then the rules engine result with a deduction code, clause and reason, then the waterfall to payable. The officer can open the source for any line, read the clause, and override with a reason. Every change is in the audit trail.

## 8. Duplicate and fraud logic

All four signals are deterministic and always lead to `query`; none rejects a claim.

| Flag | Rule |
|---|---|
| `duplicate_bill` | Same normalised bill number and line-sum amount, and a hospital name at least 0.6 similar, in an earlier claim |
| `impossible_dates` | Discharge before admission, or admission before the first policy date |
| `total_mismatch` | Printed total differs from the line sum by more than the larger of INR 10 and 1% |
| `name_age_mismatch` | Names or ages (more than 2 years apart) differ across bill, discharge summary, lab report and ID |

- Only the later claim is flagged. If a later claim finished first, it is re-adjudicated unless an officer has already decided it. A database advisory lock covers the lookup and write so two simultaneous claims cannot miss each other.
- Name comparison is word by word, ignores titles and order, and tolerates initials and common OCR slips.
- There is deliberately no future-date check, because 2027 admissions are valid under M7.

Limits: a claim with no readable bill number is not checked for duplicates. File hashes and perceptual hashes are stored but not used to match across claims. Hook claims and officer uploads are checked separately and never flag each other, which suits a shared demo and must change in production. There is no image-forensics tamper detection. A claim whose policy is not found is queried without fraud checks.

## 9. SOAP core adapter

- One session per process, renewed before 24 calls or 270 seconds (the server allows 25 and 5 minutes). Concurrent callers share one login.
- A session-expired fault triggers one new login and replay. Busy, timeout, network and 5xx failures are retried with exponential backoff and jitter, five tries in all.
- A push writes the `soap_submissions` row and its `RequestId` before calling. The id is derived from claim, decision and amount, so a repeat after a crash or timeout replays the same request and the core returns the first result. Changing the decision and changing it back produces a new id.
- A per-claim advisory lock serialises pushes across processes.
- Reconcile compares status, reference number and amount with the core and records any mismatch.
- Request and response XML are stored with the password and session token redacted.

A push runs after the API responds, and the browser polls. The running state is in memory, so after an API restart an officer must push again; the fixed request id makes that safe.

## 10. Audit trail

`audit_events` records receipt, queueing, policy fetch, model calls (models, cost, time), extraction warnings, adjudication, duplicates found later, officer actions with before and after values and reason, and core pushes and reconciles. A trigger rejects `UPDATE`, `DELETE` and `TRUNCATE`.

This prevents accidental or application-level edits. It is not tamper-proof: the application connects as the database owner, which can disable the trigger. Production needs a restricted database role and export to write-once storage. Chat questions are cost-logged but not audited, and sign-ins are not recorded.

## 11. Failure handling

| Failure | Behaviour |
|---|---|
| Job error | Three retries with backoff, then `failed` with the message; a dead-letter queue catches crashed or expired jobs |
| Resubmission while processing | The older run's writes are dropped |
| Model error on a page | Retries, then stronger models; a page still unread forces `query` |
| Extraction already stored | Not repeated on retry, so it is not paid for twice |
| Explanation model unavailable | Engine's own reason text is used |
| Policy not found | `query`, payable 0 |
| Unreadable file among several | The rest is adjudicated and the claim is forced to `query` |
| Core push fails | Submission stays `pending` if the outcome is unknown, `failed` if rejected; officer sees the error |

## 12. Security

- **Downloads:** http and https only; private, loopback, link-local and cloud-metadata addresses are blocked; the connection is pinned to the validated addresses; each redirect is re-checked; 25 MB limit and timeouts. `ALLOW_PRIVATE_DOWNLOADS` disables the block and is for local evals only.
- **Officer auth:** signed, HttpOnly, SameSite cookie with an 8-hour life, Secure on an https origin; origin check on non-GET requests; sign-in rate limit.
- **Demo login:** one click gives full officer rights, including upload, override and push to the sandbox core. It exists for judging with synthetic data and must be off in production, replaced by individual accounts (SSO) and roles.
- **Test hook:** unauthenticated, as the contract requires. Anyone who knows a claim id can read its result or resubmit it, and requests cost model money. Production keeps it off.
- **Secrets:** in a git-ignored `.env` on the host. Model calls log no prompt or document content.
- **Containers:** app processes run as a non-root user; only Caddy publishes ports.
- **Not in the repo:** encryption at rest, backups, retention and deletion, malware scanning, security headers beyond the defaults, and a penetration test.

## 13. Data residency

The VM, Postgres and claim files are in AWS Mumbai (`ap-south-1`). DNS is configured as DNS-only, so web traffic is not proxied through a CDN.

**Document data does leave that boundary.** Page images go to the Google Gemini Developer API, as do extracted facts for explanations and page readings for chat. That API gives no India-only processing guarantee. The current deployment is therefore for synthetic data only.

Before any real patient data:

1. Move inference to a regional option, for example Vertex AI in an Indian region, subject to confirming that suitable models are available there. All model calls go through one `LlmAdapter`, but the pipeline's model names and a new adapter must be changed and the evals re-run.
2. Confirm the core system endpoint and backups are in India.
3. Agree retention, deletion and access rules, and complete Starr Health's review under applicable Indian data protection and insurance rules.

## 14. Scaling path

40,000 claims a month averages about 1,330 a day. The peak rate is not known. Sustained throughput and peak memory have not been load tested. Files of one claim are held in memory together, so very large claims are a known limit.

The system today is a single VM: one failure stops intake and review, and there is no replica or tested restore.

1. Managed Postgres with point-in-time recovery, and object storage in the same region (`Storage` is an interface).
2. Separate API and worker hosts, then several workers. pg-boss already distributes jobs.
3. Move per-process state (rate limits, push status, core session count limits) to shared storage before running several API instances.
4. Index duplicate lookup on number and amount; the current suffix match scans the table. Narrow the global adjudication lock to the bill key.
5. Agree model quota and core system concurrency with the providers.

## 15. Pilot with 5 claims officers

The officer is the approver throughout. Nothing reaches the core without an officer's decision. All figures below are **targets** to agree with Starr Health, not results.

**Entry conditions:** India-region inference, individual accounts, demo login and test hook off, backups with a tested restore, and a measured baseline. Officer minutes per claim, turnaround and query rate are measured in week 0; we do not have them today.

| Week | Scope | Activity | Exit check |
|---|---|---|---|
| 0 | No live claims | Set up accounts, train officers, run evals, rehearse rollback | Entry conditions met |
| 1 | Shadow: about 10 claims per officer per day | Officers decide in the current process first, then compare with the copilot. No push from the copilot | Every disagreement classified: extraction, rule, fraud or officer |
| 2 | Shadow, wider mix including handwritten and day-care | Fix causes, re-run evals after each change | Week 2 targets met |
| 3 | Assisted: officers start in the copilot for low-risk claims | Officer checks sources and decides; push to core enabled; daily reconcile | No unreconciled push older than one day |
| 4 | Assisted, all claim types | Lead reviews a sample of approvals and every override | Success targets met |
| 5 | Review | Decide to expand, extend or stop | Signed decision |

**Success targets**

- Payable amount agrees with the officer's final amount within INR 1 on at least 90% of claims.
- Decision agrees on at least 90% of claims.
- Median officer handling time is 40% below the baseline.
- Median turnaround for pilot claims is under 1 day.
- Fraud flags judged false on at most 1 in 10 flagged claims.

**Stop criteria (pause and revert to the current process)**

- Any wrong payment traced to a rule, or two in a week traced to extraction and not caught at review.
- Any duplicate or unreconciled submission in the core that cannot be explained within a day.
- Any personal data incident or processing outside the agreed region.
- Payable agreement below 75% for a week.

Rollback is procedural: officers return to the current process. Audit and submission records are kept.

## 16. Risk register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Misread amount or date changes payment | Medium | High | OCR cross-check, re-read, source highlights, officer approval. Next: force review on unresolved warnings |
| Officers approve without checking | Medium | High | Sampled review, low-confidence markers, track approval time |
| Pages or files silently skipped | Low | High | Unread pages, unreadable files and over-long PDFs force `query` |
| Data processed outside India | Certain today with real data | High | Section 13 is an entry condition |
| Policy wording or product change | High | Medium | Versioned rules, tests, evals before release |
| Model retired, changed or rate limited | Medium | Medium | Pinned names, fallbacks, adapter, evals |
| Instructions planted in a document | Low | Medium | Untrusted-data prompts, schema output, no model control of amounts or actions |
| Single VM or disk loss | Low | High | Backups and managed services before pilot |
| Core system slow or down | Medium | Medium | Retries, idempotent replay, officer-visible errors |
| Fraud rules miss altered documents | Medium | High | Treat flags as aids; add forensics and hospital-level checks |
| Model cost grows with page count | Medium | Low | Cheap model first, capped re-reads, cost logged per call |

## 17. Trade-offs

| Choice | Why | What it costs |
|---|---|---|
| Rules in code, not in the model | Same input always gives the same rupee amount, and every rule has a test | A policy change needs a developer and a release |
| Small model first, stronger model only on doubtful pages | Under INR 1 a claim on the gold set, and faster | A confident misreading can pass unless OCR or the arithmetic disagrees |
| One server running everything | Simple to install, including on the client's own hardware | One failure stops the service |
| Queue inside Postgres (pg-boss) | A claim and its job are saved together, with no extra service | Lower ceiling than a dedicated queue |
| Every fraud signal goes to a person | A wrong flag never refuses a genuine claim | Officers handle more queries |
| Gemini Developer API | Fast to start and cheap for synthetic data | Not acceptable for real patient data (section 13) |
| One test account and a demo button, no public sign-up | Officers approve payments, so accounts must be given out, not self-made. Nothing extra to break | No individual accounts or roles yet |

In production, officers would sign in with Starr Health's own staff accounts (single sign-on over OIDC), with separate roles for officers, leads and auditors. Only the sign-in routes in `apps/api/src/auth.ts` and the session contents would change, because the rest of the API only asks who the officer is.
