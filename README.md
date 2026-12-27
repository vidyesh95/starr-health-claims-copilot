# Starr Health Claims Copilot

Submission for **AccioJob India AI Open — Round 2 (Forward Deployed Engineer — Scale)**.

An end-to-end AI health insurance claims processing system designed to ingest multi-page claim documents (bills, discharge summaries, prescriptions, lab reports, and member IDs), apply date-versioned deterministic policy rules, attach cited LLM policy explanations, flag potential fraud, support officer review with source-page provenance, and synchronize decisions with a legacy SOAP core system.

> **Status:** Initial repository setup complete. Implementation of M1–M7 is in progress.

## Planned Architecture

```text
Multi-file Upload / Eval Hook
  -> Async Ingestion & OCR / Vision Extraction
  -> Deterministic Rules Engine (v1 pre-2027 / v2 post-2027) + LLM Clause Citations
  -> Fraud & Quality Signals
  -> Officer Workbench (Source Provenance, Overrides, Grounded Claim Chat)
  -> Legacy SOAP Core Adapter (Sessions, Retries, Idempotency)
  -> Append-only Audit Log & Reproducible Evals
```

## Repository Structure

```text
.
├── docs/
│   ├── PROBLEM_STATEMENT.md   # Hackathon brief, M1–M7 scope, eval test hook contract
│   ├── PLAN.md                # Phased implementation blueprint
│   ├── PRODUCT.md             # Product notes (in progress)
│   └── DESIGN.md              # Design notes (in progress)
├── deploy/                    # Deployment configuration (planned)
├── infra/                     # Infrastructure configuration (planned)
├── scripts/                   # Utility & dataset scripts (planned)
│                              # (empty planned dirs are tracked once populated)
├── CONTRIBUTING.md            # Contribution & commit conventions
├── CODE_OF_CONDUCT.md         # Contributor Covenant 2.1
├── CHANGELOG.md               # Release & M7 change request log (planned)
├── SECURITY.md                # Vulnerability reporting policy
└── LICENSE.md                 # MIT License
```

## Dataset Setup

The synthetic claims dataset (`starr_claims_v1`, ~98 MB including the archive and extracted files) is intentionally excluded from Git via `.gitignore` so the repository stays lightweight and avoids redistributing the source archive.

To download and extract it locally into `assets/dataset/`:

```bash
mkdir -p assets/dataset
curl -L -o assets/dataset/1797832538736-starr_claims_v1.zip \
  "https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832538736-starr_claims_v1.zip"
unzip -q assets/dataset/1797832538736-starr_claims_v1.zip -d assets/dataset/1797832538736-starr_claims_v1
```

## Documentation & Roadmap

- [Problem Statement](docs/PROBLEM_STATEMENT.md) — full M1–M7 requirements, M7 change request (`2027-01-01` rule cut-off for day-care claims and non-network co-pay cap), and exact `/api/eval/claims` hook specification.
- [Execution Plan](docs/PLAN.md) — planned TypeScript 7.0 monorepo architecture and phase-by-phase build checklist.

## Coming Soon

- Local setup & `.env.example` configuration (including India data residency settings)
- Live deployment URL & demo officer login
- Reproducible eval benchmark (`pnpm eval`) and before/after M7 metrics
- AI usage disclosure log

## License

Licensed under the [MIT License](LICENSE.md).
