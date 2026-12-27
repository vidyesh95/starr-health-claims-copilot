import type { Plan } from "./types.ts";

/** Exact wording of the three policy PDFs (line wraps joined), keyed by clause number. */
const common = {
  "1.1": "Hospitalisation means admission for at least 24 consecutive hours, except day care procedures listed in Annexure II.",
  "1.2": "Network hospital means a hospital empanelled with Starr Health.",
  "1.3": "Sum insured is the maximum amount payable in a policy year.",
  "2.1": "In-patient treatment: room rent, nursing, doctor and surgeon fees, OT charges, medicines, implants, consumables and diagnostics incurred during hospitalisation, subject to the limits in Section 4.",
  "3.1": "Initial waiting period. Expenses for any illness contracted within 30 days of the first policy start date are not payable. This does not apply to accidents.",
  "3.2": "Specific waiting period. Treatment of cataract, inguinal hernia, knee replacement, hysterectomy and kidney stones is payable only after 24 months of continuous coverage from the first policy start date.",
  "4.2": "Proportionate deduction. If the insured stays in a room with rent above the limit in 4.1, room rent is paid up to the limit, and nursing charges, doctor visit charges, surgeon fees, anaesthetist fees and OT charges are paid in the same proportion as the room rent limit bears to the room rent actually charged. Pharmacy, implants, consumables and diagnostics are not reduced.",
  "5.1": "Non-payable items. The following are not payable: admission kit, toiletries, attendant charges, documentation charges, gloves, diet charges for attendant, telephone charges, cosmetic charges.",
  "5.2": "Cosmetic treatment, self-inflicted injury and treatment outside India are excluded.",
  "7.1": "Submit the final bill, discharge summary, prescriptions, investigation reports and the member ID within 30 days of discharge.",
  "7.2": "The company may seek further documents.",
  "7.3": "Payment is made within 30 days of the last document.",
  "7.4": "Fraud and misrepresentation. Claims supported by duplicate, altered or inconsistent documents will be investigated and may be denied.",
};

const cataract = (amount: string) =>
  `Cataract sub-limit. Cataract surgery is paid up to INR ${amount} per eye, inclusive of all charges, after other deductions.`;

export const policyClauses: Readonly<Record<Plan, Readonly<Record<string, string>>>> = {
  smart: {
    ...common,
    "4.1": "Room rent limit. Room rent is payable up to 1% of the sum insured per day for a normal room and 2% of the sum insured per day for ICU.",
    "4.3": cataract("40,000"),
    "6.1": "A co-payment of 10% applies when the insured person is aged 61 or above at admission, after all other deductions and sub-limits.",
  },
  family: {
    ...common,
    "4.1": "Room rent limit. Room rent is payable up to INR 6,000 per day for a normal room and INR 12,000 per day for ICU.",
    "4.3": cataract("35,000"),
    "6.1": "No co-payment applies.",
  },
  senior: {
    ...common,
    "4.1": "Room rent limit. Room rent is payable up to INR 5,000 per day for a normal room and INR 10,000 per day for ICU.",
    "4.3": cataract("30,000"),
    "6.1": "A co-payment of 20% applies to every admissible claim, after all other deductions and sub-limits.",
  },
};
