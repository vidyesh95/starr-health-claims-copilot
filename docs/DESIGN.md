# Design

The screens are for people who handle claims between other work: claims officers, hospital desk staff and nurses. They sit at a bright desk, are often interrupted, and are not software specialists. Every screen should answer one question: what do I do next?

## Principles

1. **Answer first, evidence beside it.** A claim opens on "Pay ₹33,733", then the reasons. The papers sit next to it.
2. **One main action per screen.** It is a solid blue button. Everything else is quieter.
3. **Everyday words.** "Check first", not "Query". "Papers", not "Documents". Policy terms appear only where the exact term matters, such as clause numbers.
4. **Show less, hide nothing.** Filters, extra fields and technical records are one press away.
5. **Colour never works alone.** Each colour comes with an icon and words.

## Colour

White background, dark text, and four colours with one meaning each.

| Colour | Meaning | Used for |
|---|---|---|
| Blue | Press here | Buttons, links, the selected item, reading progress |
| Green | Good to pay | Approve and pay-part suggestions, finished steps |
| Yellow | Needs attention | Check first, unknown network, the marked text on a page |
| Red | Problem | Warnings, don't pay, money taken off, errors |

Tokens are in `apps/web/src/styles.css`, in OKLCH. Each of green, yellow and red has a solid shade for icons, a pale shade for backgrounds and a dark shade for text.

## Type and controls

- System font, 16px body text, tabular numbers.
- Buttons are at least 44px high and fully rounded. Inputs are 48px high.
- Short lists are visible choices (Yes, No, Not sure) instead of a dropdown.
- The product mark is four lines of a bill, one in each colour.

## Screens

**Sign in.** Three numbered steps explain the product, next to one large demo sign-in button.

**Claims.** The heading says how many claims need a decision. Groups (Check first, Ready to decide, Being read, Finished) show counts. Each row has the patient, the suggestion, the amount, anything to watch out for, and a Review button. The whole row can be pressed. Five filters are behind a Filters button. Turnaround, reading time, warnings and cost are in one line at the bottom.

**Add a claim.** One area to choose or drop papers, the policy number, and the network question. Progress is described in words.

**Claim.** The result is on the left and the papers are on the right. Phones show one at a time (see below). Tabs:

- **Result:** suggestion, reasons, the network question, the steps from bill to amount, and what the papers say.
- **Bill items:** every item with its billed amount, covered amount, reason and clause.
- **Warnings:** each fraud or quality signal with the pages that disagree.
- **Ask:** questions answered only from this claim's papers and policy, with example questions.
- **History:** what was sent to the core system, and the full audit trail.

Pressing a detail or a bill item opens its page and marks the text in yellow.

**Decision bar.** Always at the bottom, one step at a time. First: approve, change it, or ask for more information. After a decision, those are replaced by Send to Starr. When the system suggests checking first, there is no one-press approval.

## Phones and tablets

| | Phone (also held sideways) | Tablet, either way up | Desktop |
|---|---|---|---|
| Claim and papers | One at a time. Papers open full screen; "Back to the claim" or the phone's back gesture returns to the same spot | Side by side, with page pictures in a strip on narrow columns | Side by side |
| Claim list | Each claim is stacked, and the whole block can be pressed. Sorting is in Filters | Table, including warnings | Table with dates |
| Main button | Across the bottom, in thumb reach | Bottom right on a claim | Bottom right on a claim |
| Forms | Slide up from the bottom | Centred window | Centred window |

On touch devices, papers can be photographed one page at a time and each photo is added to the list. The breakpoints are the `phone` and `pane` variants in `apps/web/src/styles.css`. Panels adapt to their own width, not the screen's.

## Names on screen and in the system

| System | On screen | After the officer decides |
|---|---|---|
| `approve` | Approve | Approved |
| `partial` | Pay part | Approved in part |
| `reject` | Don't pay | Not paid |
| `query` | Check first | Sent back |
| push to core | Send to Starr | Sent to Starr's system |
| reconcile | Check it arrived | Arrived, amounts match |

## States and accessibility

- Loading, empty, failed and in-progress states each say what is happening and what to do next.
- Native dialogs, radio buttons, file input and disclosure elements keep keyboard and screen reader behaviour.
- Keyboard focus has a 3px blue outline. Tabs move with the arrow keys. Reduced-motion settings are respected.
- Moving to a page puts focus on its heading and names the browser tab after it. Closing the papers returns focus to the detail that opened them.
- Closing "Add a claim" with unsent papers asks first, including for Escape and a phone's back gesture.
- Text follows the user's browser and phone font size. The claim list and claim pages were checked at 200%.
- Checked on 27 December 2026 with axe-core (WCAG 2.2 A and AA rules): no violations on 13 screens in Chromium and WebKit, at desktop, tablet, phone and 320px widths. Keyboard and focus flows were tested in the same browsers.
- Not done: testing with a real screen reader, a formal audit, or testing with disabled users.
