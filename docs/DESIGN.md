# Workbench design

The workbench is for an officer who checks and decides claims all day. It aims to answer, in order: what does the system recommend, why, and where on the page does that come from.

## Principles

- The system recommends; the officer decides. System and officer decisions are labelled apart.
- Every number can be traced to a line, a clause and, where extraction recorded one, a source page.
- Uncertainty is shown: unknown network, low-confidence fields, repeated pages, quotes that could not be located.
- Dense, plain and table-first. Colour carries status and is paired with text.

## Screens

**Sign in.** "Sign in as demo officer" when enabled, then username and password. States that all data is synthetic.

**Queue.**

- Metrics strip: median received-to-decision time against the 4-day baseline, claims awaiting decision (with median processing time), claims with fraud flags, average model cost per claim.
- Search (claim, policy, patient, hospital) and filters for status, decision, claim type, network, rules version and fraud flags. Filters live in the URL.
- Sortable table: claim, patient and hospital, status, decision (system or officer), type, network, rules, fraud, billed, payable, received. Up to 500 rows.
- Upload dialog: policy number, network status, files. It then shows live progress and a link to the claim.

**Claim view.** A header with claim id, patient, hospital, policy and plan, status, claim type, network and rules version. Below it, documents on the left (45%) and the workspace on the right (55%), stacked on narrow screens. A decision bar sits at the bottom.

## Information hierarchy

The workspace has four tabs.

1. **Adjudication:** recommendation and amount first, with the network selector; reasons; extracted fields; billed-to-payable waterfall; line items with billed, payable, deduction reason and clause.
2. **Fraud:** one block per signal with its message, evidence side by side (quote, translation, page thumbnail) and a link to the related claim. The tab shows a count.
3. **Chat:** questions about this claim only, with clickable page and clause citations. History lasts while the claim view is open.
4. **Audit & core:** core submissions with state, reference, attempts and redacted XML, the reconcile button, then the audit timeline, newest first.

A clause link opens the policy wording, with the model's explanation below it under a "model wording" label.

**Decision bar:** Approve, Override, Query, Push to core. Approve is off when the recommendation is a query. Override and query require a reason of at least 5 characters. Push needs an officer decision and is off once that decision has been pushed. Changing network status recalculates the claim and clears the officer decision.

## Evidence highlighting

- Clicking a field, line item or fraud "Show on page" selects the page and records the selection in the URL, so a link reopens the same evidence.
- The viewer shows a banner with the quoted text and any English translation.
- When OCR located the quote, a yellow box with an amber border marks it and scrolls into view. Otherwise the banner says the position was not located. No box is guessed.
- The viewer has page thumbnails with page type and a "Repeat" badge, previous and next, zoom from 50% to 300%, fit to width and rotate.

## States

| State | What the officer sees |
|---|---|
| Loading | Spinner with a label |
| Queued or processing | Status badge, step name and progress bar; the view refreshes itself |
| Failed | The recorded error |
| Empty queue, or no filter matches | Separate messages |
| No pages, no lines, no audit events | A short explanation in place |
| Core call running | Status text; the officer can keep working |
| Stale amount on approve | The server refuses and asks for a review |
| Server unreachable or session expired | Retry, or return to sign in |
| Live updates failing | Warning above the claim |

Extraction warnings appear only in the audit timeline today. Surfacing them next to the affected fields is the most useful next change.

## Accessibility intentions

The workbench has not been audited for accessibility, and no conformance is claimed. The intentions built in are:

- Visible focus outline on keyboard focus.
- Native `dialog` for modals, with focus handling and Escape.
- Tabs with tab roles and arrow-key movement.
- Labels on inputs and icon buttons; decorative icons hidden from assistive technology.
- Status and error messages announced through live regions.
- Badges carry words and, for decisions and status, icons, not colour alone.
- Sortable headers expose their sort direction.

Still to do: a screen reader and keyboard pass, contrast measurement, reduced-motion handling, and checks at high zoom.

## Tokens

As defined in `apps/web/src/styles.css`:

| Token | Value | Use |
|---|---|---|
| `accent` | `#1f4fbf` | Links, primary buttons, focus |
| `accent-strong` | `#173c93` | Hover, selected tab text |
| `accent-soft` | `#eaf0fc` | Selected and info backgrounds |
| `ok` / `ok-soft` | `#14603a` / `#e7f4ec` | Approve, ready, reconciled |
| `warn` / `warn-soft` | `#8a4b08` / `#fdf1df` | Partial, unknown, check this |
| `bad` / `bad-soft` | `#a81c1c` / `#fcebeb` | Reject, fraud, errors |
| `ink` | `#18181b` | Body text |
| `muted` | `#55555e` | Secondary text |
| `line` | `#dcdce0` | Borders |
| `surface` | `#f6f6f7` | Panels and hover |

The page background is white. Body text is 14px with tabular numerals in the default Tailwind sans stack. The highlight box uses two values outside the tokens: border `#b45309` and fill `#facc15` at 35%. Amounts and dates are formatted for `en-IN`.
