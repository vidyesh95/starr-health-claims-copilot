# Changelog

Dates are the day the change was running on https://claims.qatoto.com.

## 2026-12-27: Simpler screens

- Redesigned for people who are not software specialists: plain words, larger text and buttons, a white background, and four colours that each keep one meaning.
- The claim list went from eleven columns to five, with filters behind one button. A claim opens on the suggested amount and the reasons, with the papers beside it.
- Phones and tablets have their own layouts: papers open full screen on a phone and stay beside the result on a tablet. Pages can be photographed one at a time, and choosing more files now adds to the list instead of replacing it.
- Accessibility pass: page titles, focus after navigation, larger targets, text that follows the user's font size, and a question before unsent papers are discarded.
- Decisions are offered one step at a time: decide, then send to the core system. The rules, API and test hook did not change.

## 2026-12-27: M7 change request (rules `v2_post_2027`)

**Why.** Starr Health approved two changes for its new policy year. They apply to claims with an admission date on or after 1 January 2027. Claims admitted earlier keep the existing rules.

**What changed**

- **Rules are versioned by admission date.** Admissions up to 31 December 2026 use `v1_pre_2027`; later ones use `v2_post_2027`.
- **New claim type: day-care.** A claim is day-care when the discharge summary says "day care" or "day-care", or when admission and discharge fall on the same date. Room-rent capping and its proportionate deduction do not apply. Non-payables, waiting periods, the cataract sub-limit and co-pay still do.
- **New co-pay: non-network hospital, 15%.** It applies after all other deductions, on top of any age co-pay, and the total never exceeds 30%.
- **Workbench.** Shows the claim type in the claim view and in the decision reasons. Network status can be set by the officer, which recalculates the claim. When it is unknown, it is taken from the same hospital's other claims if they all agree.
- **Test hook.** The result gains `"claim_type": "inpatient" | "daycare"`. Nothing else in the hook changed.
- **Tests and evals.** Unit tests cover the cut-off on both sides, day-care, and the co-pay cap. Eight new synthetic cases (`evals/cases/m7.json`) cover day-care, non-network and both together. Before and after numbers are in the README.

**Claims already in the queue.** The version follows the admission date, not the processing date, so a December admission processed in January keeps the old rules. The version is saved on the claim when it is first adjudicated and reused on every re-run. Replacing a claim's documents clears it, because new documents are dated by their own admission. No data migration was needed.

## 2026-12-27: First release

- Test hook and officer upload, with queued processing, retries and progress.
- Page classification and structured extraction with a source page for every value.
- Deterministic adjudication with a reason on every line and quoted policy clauses.
- Duplicate bill, impossible date, total mismatch and name or age mismatch signals.
- Officer workbench: queue, source highlights, decisions and overrides, turnaround, claim chat.
- SOAP core adapter: session renewal, retries, idempotent push and reconcile.
- Append-only audit trail, eval runner and Docker Compose install.
- Unread pages, unreadable files and PDFs over 80 pages always go to an officer.
