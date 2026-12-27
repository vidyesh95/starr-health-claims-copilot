# Win plan: Starr Health Claims Copilot, submit tonight (27 Dec)

**Goal:** a live copilot on **`https://claims.qatoto.com`** hosted entirely on **AWS Mumbai (`ap-south-1`)**, submitted by 22:30 IST. The portal closes at 23:59, takes nothing late, and locks your links on submit.
**Where the points are:** extraction, adjudication, fraud and M7 are 60 of 100 and lean on the test hook, so the hook goes live first. The walkthrough is half the final score.
**Time:** I estimate about 3 hours of building and test runs. The rest of the day is for fixes and your walkthrough prep.

## Needed from you
- **AWS & Domain (Plan A):** run `! aws login` (if your session is expired). One Mumbai (`ap-south-1`) EC2 VM runs the **entire stack** via **Docker Compose** (Postgres, MinIO/local volume, API, `pg-boss` worker, Tesseract, Web UI, Caddy auto-HTTPS) — so everything stays private in Mumbai and the live site also earns the on-prem bonus (no separate RDS instance needed). Pick a free-tier/credit-eligible instance with enough RAM (avoid 1 GB OOM — use swap or a 2–4 GB box) and stop/delete it after grading. In Cloudflare DNS for **`qatoto.com`**, add a **DNS-only (grey cloud)** `A` record `claims` → EC2 IP so traffic hits Mumbai directly and Caddy issues the TLS cert for **`https://claims.qatoto.com`**.
- **Model (Plan A):** your paid Gemini API key (₹500 recharged) in `.env`, behind the pluggable `LlmAdapter`. Pin **`gemini-3.5-flash-lite`** as the default ($0.30/$2.50 per 1M tokens), escalate to **`gemini-3.8-flash`** ($0.75/$3.75 introductory through 31 Dec, doubling 1 Jan) on mismatched/hard/handwritten pages, and keep **`gemini-helium`** ($1.50/$7.50 per 1M tokens; use low/minimal thinking) as the final backup if 3.8 still fails or mismatches. Keep **Bedrock Claude (India-only profile)** ([AWS post](https://aws.amazon.com/blogs/machine-learning/amazon-bedrock-expands-claude-model-availability-to-india-cross-region-inference/)) or **Vertex AI `asia-south1`** documented as the production India-resident swap.
- **Approving this plan also approves:** pushes to your public `main` after each gate; one EC2 VM (optional S3 bucket/IAM role if not using local volume/MinIO) in `ap-south-1` (Mumbai), billed to you until stopped/deleted after grading (plan assumes by 31 Jan); one Cloudflare DNS-only `A` record `claims.qatoto.com`; Homebrew Postgres on this Mac (which has no Docker) for local dev.

## Corrections to the build spec below (tested on the claims pack and SOAP sandbox)
- **Deprecated default model:** `gemini-2.5-flash` is deprecated/retired ([Gemini API](https://aistudio.google.com/docs/deprecations), [Vertex](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/learn/model-versions)) and reroutes to `gemini-3.5-flash-lite` on the Developer API. Pin `gemini-3.5-flash-lite` explicitly (`gemini-3.8-flash` escalation, `gemini-helium` final backup) instead of relying on auto-rerouting.
- **Policy facts:** plan, age, sum insured and first policy date come from SOAP `GetPolicy`. The PDFs contain no sum insured.
- **Rounding:** round each line to the rupee, then add. This fits all 20 gold payables: 15 exactly from rough OCR, 5 off only by amounts the OCR dropped or misread.
- **`approve`:** gold approves deductions up to 1.5% and calls 9.1% `partial`. I'll cut at 5%, which is an inference.
- **Tampered claims:** `query` still returns a payable, `total_billed` is the sum of lines (CLM008), and a bad discharge date becomes admission plus billed room days (CLM016).
- **Day-care:** only when the summary says so or the dates match, as the brief states. The spec's procedure list would skip the room cap on overnight cataract stays.
- **Future dates:** drop that fraud check. It would flag the 2027 admissions that M7 is about.
- **Repeated pages:** at least 12 of 60 claims contain the same bill page twice. Count it once or the bill doubles.
- **Duplicate claims:** match hospital, bill number and amount. Both repeated bills are different scans, so file hashes miss them. Flag only the later claim, never a re-sent one.
- **Names:** compare word by word. Planted fraud keeps the first name and swaps the surname, while scans misread letters ("Lyer" for "Iyer").
- **Rejects:** gold has none, but 11 of the other 40 claims look like waiting-period rejects, so we write those tests ourselves.

## Steps
1. `[main: opus]` Apply the corrections above to the build spec below, prove model access on one real page, and lock the shared schemas.
2. `[builder: sonnet]` Live skeleton on the Mumbai (`ap-south-1`) EC2 VM via Docker Compose: API, `pg-boss` worker, Postgres, MinIO/local volume, Web UI, Caddy HTTPS, stub hook; point Cloudflare **DNS-only** `A` record `claims.qatoto.com` → VM IP. **Gate:** the stub hook answers at `https://claims.qatoto.com/api/eval/claims`.
3. `[builder: sonnet]` Rules engine with v1 and v2 chosen by admission date and saved per claim, so queued claims keep v1. **Gate:** 20/20 gold payables, decisions and clauses from typed-in bills, plus cut-off, day-care and 30% cap tests.
4. `[builder: sonnet]` SOAP adapter, alongside step 3: shared session renewed before 25 calls or 5 minutes, `SYSTEM_BUSY` backoff, fixed `RequestId`, status reconcile. **Gate:** a forced expiry and a double push give one reference number.
5. `[mechanic: haiku]` Dataset download script (the pack is git-ignored), 8 synthetic M7 claims and one handwritten Hindi claim.
6. `[builder: sonnet]` Extraction: one model call per page using `gemini-3.5-flash-lite` first, with **Tesseract** as second reader for amounts and highlight boxes. Re-read any mismatch/low-confidence page with `gemini-3.8-flash` before it becomes a fraud flag.
7. `[builder: sonnet]` Real hook, fraud checks, clause citations and audit log. File downloads block private and cloud-metadata addresses. **Gate:** all 60 claims finish on `https://claims.qatoto.com`.
8. `[main: opus]` Evals: benchmark `gemini-3.5-flash-lite` on the 20 gold claims first (keep the ₹500 budget intact — only run `gemini-3.8-flash`, then `gemini-helium` as last-resort backup, on weak/mismatched pages), hand-check the other 40, record before and after M7. **Gate:** 20/20 decisions, 19+ payables within ₹1, no false flags on clean gold claims.
9. `[builder: sonnet]` Workbench: queue, source highlights, network toggle, override with reason, turnaround, SOAP push, claim chat with page links. **Gate:** the full officer flow works in incognito.
10. `[mechanic: haiku]` README, CHANGELOG, `.env.example` and AI usage log, using only measured numbers.
11. `[main: opus]` ARCHITECTURE: diagram, data model, trade-offs, India residency (app, worker, Postgres, and files all stay inside **AWS `ap-south-1` Mumbai** with Cloudflare used for DNS only on `claims.qatoto.com`; hackathon LLM inference uses direct **Gemini API**, 5-officer shadow-mode pilot with metrics and risks.
12. `[main: opus]` Final checks: secrets scan of git history, re-sent and simultaneous claims, clean Compose install. Feature freeze at 21:00.
13. `[main: opus]` Walkthrough prep with you: code tour, then a mock interview on what stays out of the LLM, why an officer can trust a number, and the M7 rollout.

## If time runs short
- Cut in this order: charts and viewer extras, the Hindi claim, claim chat. Never cut the hook, rules, fraud checks, SOAP or docs.

## Submission (yours to do)
- I draft the 3-line summary. You check the live link in incognito, tick the "built this myself" declaration and submit.
- The public rules page still says 26 Dec, but your portal's countdown and FAQ say 27 Dec, so I'm following the portal.

---

# Build spec

The original spec, unchanged. Where it differs from the corrections above, the corrections win.

You are a Staff Forward Deployed Engineer building the **Starr Health Claims Copilot**—an end-to-end, production-grade AI health insurance claims processing system in a **TypeScript 7.0** monorepo.

Before writing code, inspect `./assets/dataset/1797832538736-starr_claims_v1` (the 3 policy wording PDFs, the 20-claim gold set, and sample synthetic claim files) and probe the SOAP sandbox WSDL/operations at `https://d1zpa9eaxy19y4.cloudfront.net` (credentials: `sandbox` / `starr-sandbox`) so every rule, policy clause, and SOAP envelope matches real ground truth—never guess policy clauses or SOAP XML schemas.

## 1. Non-Negotiable Architecture & Stack
- **Monorepo**: `pnpm` workspaces with **TypeScript 7.0** (`typescript@^7.0`).
  - IMPORTANT TS 7.0 rules: Do NOT use deprecated `baseUrl` or `target: "es5"`. Use `"strict": true`, `"module": "ESNext"`, `"moduleResolution": "Bundler"` (web) / `"NodeNext"` (backend), explicit `"types": ["node"]` where needed, and ensure `pnpm typecheck` passes with zero errors.
- **Packages**:
  1. `packages/contracts`: Shared Zod schemas for documents, extracted fields with provenance (`fileId`, `pageNumber`, `verbatimQuote`, `bbox`), adjudication line items, fraud flags, audit events, and exact eval test hook contracts.
  2. `packages/rules-engine`: Pure, zero-dependency, deterministic TypeScript adjudication & fraud engine + comprehensive Vitest unit tests. **NO LLM CALLS ALLOWED IN THIS PACKAGE.**
  3. `apps/api`: **Hono** on **Node.js 22**, **Drizzle ORM** + **PostgreSQL 16**, **pg-boss** job producer, SOAP Core Adapter, and eval hook endpoints.
  4. `apps/worker`: **pg-boss** async worker running PDF/image rasterization, hashing, multimodal Vision extraction, deterministic adjudication, LLM policy clause citation generation, and fraud checks with retries, backoff, latency tracking, and ₹ cost telemetry.
  5. `apps/web`: **React 19 + Vite 6 + Tailwind CSS + shadcn/ui + TanStack Query + TanStack Table + pdfjs-dist** Officer Workbench.
  6. `evals/`: Reproducible CLI benchmark runner (`pnpm eval`) evaluating the 20-claim gold set + 5+ custom M7 synthetic claims and printing Markdown summary tables.
- **Infrastructure & Bonus**: Include a complete `docker-compose.yml` (Postgres + MinIO + API + Worker + Web) for India on-prem deployment, plus `.env.example` documenting India data residency (`ap-south-1` / `asia-south1`).

## 2. Exact Requirements to Implement (M1–M7, G1–G2, + All 3 Bonuses)

### M2: Async Ingestion & Multimodal Extraction (Plus Handwritten Hindi Bonus)
- Support multi-file upload (PDF, JPG, PNG) and remote URL download (for the eval test hook).
- Split PDFs to page images, compute file SHA-256 + perceptual image hashes, classify every page (`bill`, `discharge_summary`, `prescription`, `id_card`, `lab_report`, `other`).
- Use a pluggable `LlmAdapter` (defaulting to Gemini 2.5 Flash via env key, configurable for Vertex AI `asia-south1` Mumbai) to extract structured JSON matching `packages/contracts`:
  - `patient_name`, `patient_age`, `policy_number`, `hospital_name`, `admission_date` (ISO YYYY-MM-DD), `discharge_date` (ISO YYYY-MM-DD), `diagnosis`, `procedure_name`, `is_daycare_mentioned`, `room_category`, `room_rent_per_day`, `days_stayed`, `stated_total`, and `line_items[]` (`description`, `category`, `billed_amount`, `source_page`, `verbatim_quote`).
  - Handle handwritten English and **handwritten Hindi** (Devanagari): transcribe original Hindi and provide normalized English translation in provenance.
- Track granular job progress (`queued` -> `processing` -> `ready` | `failed`) with automatic retries on transient errors.

### M3 & M7: Date-Versioned Deterministic Rules Engine + LLM Clause Citations
- Parse the 3 real Starr Health policy wording PDFs in `./assets/dataset/1797832538736-starr_claims_v1` and encode every numeric rule (sum insured, room-rent caps, proportionate deduction categories, Clause 5.1 non-payables list, waiting periods, cataract and other sub-limits, Smart/Senior age co-pay rules) deterministically in `packages/rules-engine`.
- **M7 Date Versioning**:
  - `admission_date < "2027-01-01"` -> `ruleVersion = "v1_pre_2027"` (legacy rules).
  - `admission_date >= "2027-01-01"` -> `ruleVersion = "v2_post_2027"`:
    1. **Day-Care Claim Type**: Classify as `"daycare"` when discharge summary mentions `"day care"` or `"day-care"`, OR `admission_date === discharge_date`, OR procedure matches the day-care list (cataract surgery, dialysis, chemotherapy, lithotripsy, tonsillectomy, endoscopic procedures). For `"daycare"`, **bypass room-rent capping and proportionate deduction**, while still enforcing Clause 5.1 non-payables, waiting periods, cataract sub-limit, and co-pay. Surface `claim_type` in the workbench, decision reason, and test hook.
    2. **Non-Network Hospital Co-Pay**: If `network === false`, apply an extra **15% co-pay** after all other deductions, stacked on age co-pay (Smart 10% at 61+, Senior 20%), **strictly capped at 30% total co-pay** (e.g., 20% + 15% = 35% -> capped at 30%, so ₹50,000 payable -> ₹35,000 paid). Use the `network` boolean from the test hook; in the workbench infer from hospital directory and allow the officer to set/toggle when unknown (re-running adjudication deterministically).
- Persist `rule_version_applied` per claim so queued pre-2027 claims are never broken by M7.
- After deterministic adjudication computes every line item's `payable_amount`, `deduction_amount`, and `deduction_code`, invoke the LLM **strictly** to attach natural-language clause explanations citing exact policy section/clause numbers and quotes from the policy PDFs. The LLM must never modify numeric outputs.
- Write comprehensive Vitest unit tests covering pre-2027 vs post-2027 cut-off (`2026-12-31` vs `2027-01-01`), day-care room-rent exemption + cataract sub-limit retention, and the 30% stacked co-pay cap.

### M4: Fraud & Quality Signals
Implement deterministic + fuzzy detectors emitting exact hook enum values:
- `duplicate_bill`: Exact SHA-256 match, perceptual hash match, or same normalized `(hospital_name, bill_number/date, total_billed)` across different claims in Postgres.
- `impossible_dates`: `discharge_date < admission_date`, absurd future dates, or treatment before policy start.
- `total_mismatch`: `Math.abs(sum(line_items) - stated_total) > Math.max(10, stated_total * 0.01)`.
- `name_age_mismatch`: Token-sorted fuzzy name comparison + age delta check (> 2 years) across ID card, discharge summary, and bill—tolerant of minor OCR noise and Indian name order to avoid false alarms.

### M5: Officer Workbench UI/UX (Plus Grounded Claim Chat Bonus)
Build a polished, fast, clinical-fintech React UI:
- **Demo Auth**: Working login plus a prominent "One-Click Demo Officer Login" button for incognito reviewers.
- **Claims Queue & Turnaround Metrics**: KPI bar (median turnaround vs 4-day baseline, pending claims, fraud flags, avg ₹/claim), filterable TanStack Table with `Inpatient`/`Day-Care`, `Network`/`Non-Network`, `v1`/`v2` rule badges, and multi-file Upload Claim modal with live async progress.
- **Split-Pane Claim Detail View**:
  - Left (45%): Interactive multi-page PDF/image viewer with page-type badges, zoom/rotate, and click-to-jump source highlighting.
  - Right (55%): Tabbed workspace:
    1. *Adjudication*: Clickable extracted fields (each jumps left viewer to its source page), editable `Network` toggle, Payable Waterfall visual breakdown, and line-item table with policy citations.
    2. *Fraud Signals*: Side-by-side conflicting evidence cards and links to duplicate claims.
    3. *Claim Chat (Bonus)*: Grounded Q&A chat scoped strictly to this claim's documents + policy wording, returning clickable `[Page X]` citations.
    4. *Audit & SOAP Sync*: Immutable timeline of every automated/human event + SOAP push/reconcile controls with XML payload viewer.
  - Sticky bottom action bar: Approve, Override (mandatory reason modal logged to `audit_events`), Query, Push to Core.

### M6: Legacy SOAP Core System Adapter
- Inspect `https://d1zpa9eaxy19y4.cloudfront.net` (`sandbox` / `starr-sandbox`) and implement `SoapCoreClient` using `fast-xml-parser` + `undici`.
- Handle expiring sessions (automatic re-login on session-expired fault with concurrency lock), 2–6s latency timeouts, exponential backoff retries, database-backed idempotency keys, pushing decisions, and status reconciliation.

### Exact Automated Evaluation Test Hook (CRITICAL — DO NOT ALTER SCHEMA)
Gate behind `ENABLE_EVAL_HOOK=true`:
- `POST /api/eval/claims`
  - Request: `{ "claim_id": string, "policy_number": string, "files": string[], "network": boolean }`
  - Behavior: Download files, enqueue async pipeline, return `{ "status_url": "/api/eval/claims/<id>/status" }` (full or relative path supported cleanly).
- `GET <status_url>`
  - Response:
    ```json
    {
      "status": "queued|processing|ready|failed",
      "result": {
        "decision": "approve|partial|reject|query",
        "payable_amount": 0,
        "claim_type": "inpatient|daycare",
        "fields": {
          "patient_name": "",
          "admission_date": "YYYY-MM-DD",
          "discharge_date": "YYYY-MM-DD",
          "diagnosis": "",
          "total_billed": 0
        },
        "fraud_flags": ["duplicate_bill|impossible_dates|total_mismatch|name_age_mismatch"]
      }
    }
    ```
  - Decision semantics: `approve` = pay in full, `partial` = pay less than billed (> 0), `reject` = nothing payable (0), `query` = send back to officer.

### G1, G2, M1 & Required Docs
- **G2**: Append-only `audit_events` table recording every automated step, LLM call (model, latency, ₹ cost), officer override, and SOAP core sync.
- **G1**: `pnpm eval` script running the 20 gold-set claims + at least 5 new M7 claims (day-care, non-network, combined, pre-2027 cut-off), computing field-level F1, payable amount MAE/accuracy, decision accuracy, ₹ cost/claim, latency per step, and before/after M7 numbers.
- **Docs**:
  - `README.md`: Setup, `.env.example`, test logins, feature checklist, AI usage log, and before/after M7 eval tables.
  - `ARCHITECTURE.md`: System architecture, data model, India data residency design (`ap-south-1` / on-prem Docker option), M1 5-officer pilot rollout plan (success metrics, risks, shadow mode), and engineering trade-offs.
  - `CHANGELOG.md`: Explicit M7 change request entry (what changed, why, date shipped, backward compatibility for queued pre-2027 claims).

## 3. Execution Plan (Work Phase-by-Phase and Verify Each Gate)
Execute strictly in this order—do not move to the next phase until tests/typecheck pass for the current phase:
1. **Phase 1 — Discovery & Scaffold**: Inspect `./assets/dataset/1797832538736-starr_claims_v1` policies & gold set + probe the SOAP sandbox. Scaffold the TS 7.0 pnpm monorepo, Drizzle schema, and Docker Compose. Verify `pnpm typecheck`.
2. **Phase 2 — Rules Engine & Unit Tests (M3, M4, M7)**: Build `packages/rules-engine` from the exact policy wording rules + fraud detectors + M7 date versioning. Verify 100% passing Vitest suite including edge cases.
3. **Phase 3 — Backend, Worker, Vision Pipeline & SOAP Adapter (M2, M6, G2)**: Implement Hono API, exact `/api/eval/claims` hook, `pg-boss` worker, multimodal Vision extractor (with Hindi support), LLM clause citation layer, and SOAP adapter. Run an end-to-end smoke test against sample claims and the live SOAP sandbox.
4. **Phase 4 — Officer Workbench UI (M5 + Grounded Chat Bonus)**: Build the React + shadcn/ui split-pane workbench with source-page deep linking, payable waterfall, override drawer, grounded claim chat, and audit timeline.
5. **Phase 5 — Evals, Calibration & Docs (G1, M1, M7)**: Run `pnpm eval` on the 20-claim gold set + 5 M7 test cases, tune extraction/rules until payable accuracy and fraud precision are high, then generate `README.md`, `ARCHITECTURE.md`, and `CHANGELOG.md` with real benchmark numbers.
