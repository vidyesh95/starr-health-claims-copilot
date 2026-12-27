# Starr Health Claims Copilot

Reads a health claim's documents, works out the payable amount with a reason on every line, raises fraud signals, and hands the claim to an officer who decides. Built for the **AccioJob India AI Open, Round 2 (Forward Deployed Engineer, Scale)**.

**Live:** https://claims.qatoto.com. Synthetic data only.

## Test logins

| How | Details |
|---|---|
| Demo button | "Sign in as demo officer" on the sign-in page. No password. |
| Username and password | `officer` / `starr-demo-1fba59` |

Both have the same access. The password is public on purpose and is used only for this demo. There is no sign-up, because officers approve payments: accounts are given out, not self-made.

## Feature status

| Requirement | Status | Where to look |
|---|---|---|
| M1 Discovery, architecture, rollout | Done | [ARCHITECTURE.md](ARCHITECTURE.md) |
| M2 Ingestion and extraction | Done | "Add a claim", then the claim's Result tab |
| M3 Adjudication with citations | Done | Result and Bill items tabs |
| M4 Fraud and quality signals | Done | Warnings tab |
| M5 Officer workbench | Done | Claim list, page highlights, decisions, turnaround line |
| M6 SOAP core integration | Done | "Send to Starr", then "Check it arrived" in History |
| M7 Change request | Done | [Before and after](#change-request-m7-before-and-after), [changelog](CHANGELOG.md) |
| G1 Reproducible evals | Done | `pnpm eval`, [results](evals/results) |
| G2 Audit trail | Done | History tab |
| Bonus: Hindi documents | Tested on one synthetic claim in a handwriting-style font, not real handwriting | [Report](evals/results/hindi.md) |
| Bonus: claim chat | Done | Ask tab |
| Bonus: Docker Compose install | Done | [Instructions](#run-it-with-docker-compose). Still needs internet access for Gemini and the core system |

## How it works

```text
Upload or test hook
  -> queue -> read each page (Gemini + Tesseract OCR)
  -> rules engine: every number, decision and fraud flag (plain TypeScript)
  -> model words the explanation beside the quoted policy clause
  -> officer workbench: check sources, approve, override or query
  -> SOAP core: push once, reconcile
  -> append-only audit trail throughout
```

The model reads and explains. It never calculates an amount or chooses a decision.

- [Architecture, 5-officer pilot, risks and data residency](ARCHITECTURE.md)
- [Product](docs/PRODUCT.md), [design](docs/DESIGN.md), [AI usage](docs/AI_USAGE.md), [changelog](CHANGELOG.md), [brief](docs/PROBLEM_STATEMENT.md)

**Data residency:** the server, database and files are in AWS Mumbai. Page images are sent to the Gemini Developer API, which does not guarantee processing in India, so this deployment is for synthetic data only. The path to an India-only setup is in the [architecture document](ARCHITECTURE.md#13-data-residency).

## Run it with Docker Compose

```bash
cp .env.example .env    # set POSTGRES_PASSWORD, GEMINI_API_KEY and SESSION_SECRET
                        # DEMO_LOGIN=true for the demo login, ENABLE_EVAL_HOOK=true for the hook
docker compose up -d --build
```

Open http://localhost. Set `SITE_ADDRESS` to a domain to get automatic HTTPS.

## Test hook

Enabled by `ENABLE_EVAL_HOOK=true`.

```bash
curl -X POST https://claims.qatoto.com/api/eval/claims -H 'content-type: application/json' \
  -d '{"claim_id":"C1","policy_number":"STH2400001","files":["https://example.com/bill.pdf"],"network":true}'
```

It returns `{"status_url"}`. A GET on that URL returns the status and, when ready, the result, including `claim_type`. Sending the same claim again changes nothing.

## Change request M7: before and after

"Before" applies the old rules to the same extracted claims. "After" is what the test hook returned. All eight cases are our own synthetic documents, sent through the full pipeline.

| Case | Before | After |
|---|---|---|
| Senior, haemodialysis, same day | inpatient, ₹13,700 | day-care, ₹17,600 |
| Smart, chemotherapy, "day care admission" | inpatient, ₹50,500, partial | day-care, ₹54,700, approve |
| Family, cataract, same day | inpatient, ₹35,000 | day-care, ₹35,000 (sub-limit still applies) |
| Smart, dengue, non-network | ₹50,000, approve | ₹42,500, partial |
| Senior, pneumonia, non-network | ₹40,000 | ₹35,000 (35% co-pay capped at 30%) |
| Family, lithotripsy, same day, non-network | inpatient, ₹38,000 | day-care, ₹45,900 |
| Endoscopy admitted 31 Dec 2026 | ₹18,000 | ₹18,000 (old rules still apply) |
| Family, cataract inside the waiting period | reject | day-care, reject |

After the change, 8 of 8 match the expected claim type, decision and amount. Under the old rules, 1 of 8 does. Model cost was ₹0.50 per claim. Full report: [evals/results/m7.md](evals/results/m7.md).

## Gold set

Runs on 27 December 2026 with a billed Gemini key.

| Metric | Gold set, 20 claims |
|---|---|
| Decision correct | 20 of 20 |
| Payable within ₹1 | 20 of 20 (mean error ₹0) |
| Field F1: name, both dates, diagnosis, total | 1.000 each |
| False fraud flags on clean claims | 0 of 18 |
| Model cost | ₹0.82 per claim |
| Time per claim, 4 at once on a laptop | median 9 s, p95 14 s |

The prompts were tuned on these 20 claims, so expect lower accuracy on unseen ones.

**All 60 sample claims on the live server:** every claim finished, and the 20 gold claims again matched exactly. Median time was 26 s with four claims submitted at once. The other 40 have no published answers. On those, five claims were flagged: two repeated bills, two identity mismatches and one altered total. We checked each flag against the extracted facts.

**Hindi sample:** one synthetic claim in a handwriting-style font, exact at ₹30,900.

Full reports: [gold](evals/results/gold.md), [all 60](evals/results/all60.md), [Hindi](evals/results/hindi.md).

## Reproduce

```bash
pnpm install
pnpm test
scripts/fetch-dataset.sh              # claims pack, not stored in Git
pnpm eval --set m7                    # or gold, hindi, all60
```

`pnpm eval` needs a running API and worker with `ENABLE_EVAL_HOOK=true` and `ALLOW_PRIVATE_DOWNLOADS=true`, and a fresh database each time, because bills seen earlier are flagged as duplicates. Reading pages needs `pdftoppm` (poppler) and Tesseract, which the Docker image includes. Tests that need Postgres run only when `TEST_DATABASE_URL` is set.

A Gemini free-tier key allows 15 requests a minute and 500 a day, roughly five requests a claim. Use a billed key for the larger sets.

## AI usage log

| Where | Tool | Used for | How it was checked |
|---|---|---|---|
| Building | Claude Code | Most of the code, tests and documents, from a plan the author approved | Unit tests, gold set, live runs |
| Test data | Claude Code | Synthetic M7 and Hindi documents | Marked as synthetic on every page |
| In the product | Gemini | Reading pages, wording explanations, answering questions | Tesseract cross-check, schema checks, number checks, officer review |
| Deliberately rule-based | Tested TypeScript rules | Suggested amounts, decisions and fraud flags, worked out from what Gemini read | Unit tests and the gold set |

**Why this split:** AI reads the messy papers, tested rules calculate the money, and an officer makes the final decision. The same facts always give the same amount, and every deduction can be traced to a policy clause.

More detail is in [docs/AI_USAGE.md](docs/AI_USAGE.md).

## Known limits

- One server, with no replica and no tested restore.
- `approve` allows deductions of up to 5% of the bill. That threshold is our inference from the gold set.
- Fraud checks compare facts across documents. There is no image forensics.
- Officer uploads and test hook claims never flag each other as duplicates.

## License

[MIT](LICENSE.md)
