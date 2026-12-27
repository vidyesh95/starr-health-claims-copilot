import { describe, expect, it } from "vitest";
import { adjudicate, billKey, categorizeLine, compareNames, policyClauses, ruleVersionFor } from "../src/index.ts";
import { line, makePolicy, withLines } from "./helpers.ts";

const bill = [line("Pharmacy", 50000)];
const senior = makePolicy({ plan: "senior", age: 70, dateOfBirth: "1956-01-01" });
const v2 = { admissionDate: "2027-02-01", dischargeDate: "2027-02-03" };

describe("M7 date versioning", () => {
  it("switches on 1 January 2027", () => {
    expect(ruleVersionFor("2026-12-31")).toBe("v1_pre_2027");
    expect(ruleVersionFor("2027-01-01")).toBe("v2_post_2027");
    expect(ruleVersionFor(null)).toBe("v1_pre_2027");
  });

  it.each([
    ["2026-12-31", "inpatient", 0, 50000],
    ["2027-01-01", "daycare", 15, 42500],
  ])("admission %s", (date, claimType, copay, payable) => {
    const result = adjudicate({
      claim: withLines(bill, { admissionDate: date, dischargeDate: date }),
      policy: makePolicy(),
      network: false,
    });
    expect(result).toMatchObject({ claimType, copayPercent: copay, payableAmount: payable });
    expect(result.reasons[0]).toBe(`Claim type: ${claimType}`);
  });

  it("honours a saved v1 version for a 2027 admission", () => {
    const result = adjudicate({
      claim: withLines(bill, { admissionDate: "2027-03-01", dischargeDate: "2027-03-01" }),
      policy: senior,
      network: false,
      ruleVersion: "v1_pre_2027",
    });
    expect(result).toMatchObject({ ruleVersion: "v1_pre_2027", claimType: "inpatient", copayPercent: 20, payableAmount: 40000 });
  });

  it("day-care skips the room cap and proportionate deduction but keeps 5.1 and the cataract cap", () => {
    const lines = [line("Room rent", 20000, "room", 1), line("Surgeon fees", 30000), line("Gloves", 500)];
    const facts = { ...v2, diagnosis: "Cataract", dayCareMentioned: true };
    const daycare = adjudicate({ claim: withLines(lines, facts), policy: makePolicy(), network: true });
    expect(daycare).toMatchObject({ claimType: "daycare", payableAmount: 40000, clauses: ["4.3", "5.1"] });

    const inpatient = adjudicate({ claim: withLines(lines, { ...facts, dayCareMentioned: false }), policy: makePolicy(), network: true });
    expect(inpatient).toMatchObject({ claimType: "inpatient", payableAmount: 12500, clauses: ["4.1", "4.2", "5.1"] });
  });

  it("does not infer day-care from the procedure", () => {
    const result = adjudicate({
      claim: withLines(bill, { ...v2, diagnosis: "Cataract", procedureName: "Phacoemulsification" }),
      policy: makePolicy(),
      network: true,
    });
    expect(result.claimType).toBe("inpatient");
  });

  it("caps Senior non-network co-pay at 30%: 50000 becomes 35000", () => {
    const result = adjudicate({ claim: withLines(bill, v2), policy: senior, network: false });
    expect(result).toMatchObject({ copayPercent: 30, payableAmount: 35000, decision: "partial", clauses: ["6.1"] });
  });

  it("stacks Smart 61+ and non-network to 25%", () => {
    const result = adjudicate({ claim: withLines(bill, v2), policy: makePolicy({ age: 62, dateOfBirth: "1965-01-01" }), network: false });
    expect(result).toMatchObject({ copayPercent: 25, payableAmount: 37500 });
  });

  it("adds nothing for an unknown network but says so", () => {
    const result = adjudicate({ claim: withLines(bill, v2), policy: makePolicy(), network: null });
    expect(result.copayPercent).toBe(0);
    expect(result.reasons.join(" ")).toContain("network status is unknown");
  });
});

describe("co-pay age", () => {
  it.each([
    ["1965-11-02", 0],
    ["1965-11-01", 10],
  ])("born %s, admitted 2026-11-01", (dateOfBirth, copayPercent) => {
    expect(adjudicate({ claim: withLines(bill), policy: makePolicy({ dateOfBirth, age: 61 }), network: null }).copayPercent).toBe(copayPercent);
  });
});

describe("waiting periods", () => {
  const run = (admissionDate: string, diagnosis: string, start = "2026-01-01") =>
    adjudicate({
      claim: withLines(bill, { admissionDate, dischargeDate: admissionDate, diagnosis }),
      policy: makePolicy({ firstPolicyStartDate: start }),
      network: null,
    });

  it("rejects an illness up to day 30 and pays from day 31", () => {
    expect(run("2026-01-31", "Dengue fever")).toMatchObject({ decision: "reject", payableAmount: 0, clauses: ["3.1"] });
    expect(run("2026-02-01", "Dengue fever").payableAmount).toBe(50000);
  });

  it("exempts accidents from the 30-day wait", () => {
    expect(run("2026-01-10", "Fracture of radius")).toMatchObject({ decision: "approve", payableAmount: 50000 });
  });

  it("applies 24 months to the listed conditions", () => {
    for (const condition of ["Cataract", "Right inguinal hernia", "Total knee replacement", "Hysterectomy", "Kidney stones", "Ureteric calculus"]) {
      expect(run("2027-12-31", condition), condition).toMatchObject({ decision: "reject", clauses: ["3.2"] });
      expect(run("2028-01-01", condition).payableAmount, condition).toBeGreaterThan(0);
    }
  });

  it("queries an admission before the policy started", () => {
    const result = run("2025-12-30", "Fracture of radius");
    expect(result).toMatchObject({ decision: "query", payableAmount: 0 });
    expect(result.fraudSignals.map((s) => s.flag)).toEqual(["impossible_dates"]);
  });
});

describe("limits and lines", () => {
  it("caps at the sum insured before co-pay", () => {
    const result = adjudicate({
      claim: withLines([line("Pharmacy", 400000)]),
      policy: { ...senior, sumInsured: 300000 },
      network: null,
    });
    expect(result).toMatchObject({ payableAmount: 240000, clauses: ["1.3", "6.1"] });
    expect(result.waterfall.map((s) => s.balance)).toEqual([400000, 300000, 240000]);
  });

  it("uses the ICU limit, leaves pharmacy and implants whole, and rounds line by line", () => {
    const lines = [line("ICU charges", 36000, "icu", 2), line("Nursing", 1000), line("OT charges", 1000), line("Implants", 999.6), line("Pharmacy", 100.4)];
    const result = adjudicate({ claim: withLines(lines), policy: makePolicy({ plan: "family" }), network: null });
    expect(result.lines.map((l) => l.payableAmount)).toEqual([24000, 667, 667, 1000, 100]);
    expect(result.totalBilled).toBe(39100);
  });

  it("lets the 5.1 list override the extractor's category", () => {
    const result = adjudicate({ claim: withLines([line("Surgical gloves", 100, "consumable")]), policy: makePolicy(), network: null });
    expect(result.lines[0]).toMatchObject({ payableAmount: 0, clause: "5.1" });
  });

  it.each([
    ["Room rent (ICU)", "icu"],
    ["ICU nursing charges", "nursing"],
    ["OT consumables", "consumable"],
    ["Anaesthesia drugs", "pharmacy"],
    ["Intraocular lens", "implant"],
    ["Diet charges for attendant", "non_payable"],
    ["Miscellaneous", "other"],
  ])("categorizes %s", (description, category) => {
    expect(categorizeLine(description)).toBe(category);
  });
});

describe("missing data and dates", () => {
  it("queries instead of throwing", () => {
    const result = adjudicate({
      claim: withLines([], { admissionDate: null, dischargeDate: null, diagnosis: null }),
      policy: makePolicy(),
      network: null,
    });
    expect(result).toMatchObject({ decision: "query", payableAmount: 0 });
    expect(result.reasons).toContain("Missing essential data: admission date, bill line items");
  });

  it("replaces an impossible discharge date with admission plus billed room days", () => {
    const result = adjudicate({
      claim: withLines([line("Room rent", 6000, "room", 2)], { admissionDate: "2026-10-16", dischargeDate: "2026-10-14" }),
      policy: makePolicy(),
      network: null,
    });
    expect(result).toMatchObject({ effectiveDischargeDate: "2026-10-18", decision: "query", payableAmount: 6000 });
  });
});

describe("names", () => {
  it.each([
    ["Anita Iyer", "Anita Lyer"],
    ["Anita Iyer", "A. Iyer"],
    ["Anita Iyer", "Iyer Anita"],
    ["Mrs. Anita Iyer", "ANITA"],
    ["Venkat Pillai", "VenkatPillai"],
    ["Shobha Kulkarni", "Shobha Kulkami"],
  ])("accepts %s / %s", (a, b) => expect(compareNames(a, b)).toBe(true));

  it.each([
    ["Anita Joshi", "Anita Bhatt"],
    ["Anita Iyer", "Anita Das"],
    ["Arvind Rao", "Arvind Rai"],
    ["Mohan Joshi", "Dinesh Joshi"],
  ])("rejects %s / %s", (a, b) => expect(compareNames(a, b)).toBe(false));
});

describe("fraud", () => {
  const identity = (pageType: string, name: string | null, age: number | null) => ({ file: pageType, page: 1, pageType, name, age });
  const flags = (identities: ReturnType<typeof identity>[]) =>
    adjudicate({ claim: withLines(bill, { identities }), policy: makePolicy(), network: null }).fraudSignals.map((s) => s.flag);

  it("flags an age gap above two years, ignoring nulls and prescriptions", () => {
    expect(flags([identity("bill", null, 40), identity("id_card", "A Rao", null), identity("discharge_summary", "A Rao", 42)])).toEqual([]);
    expect(flags([identity("bill", null, 40), identity("discharge_summary", null, 43)])).toEqual(["name_age_mismatch"]);
    expect(flags([identity("bill", "Anita Das", null), identity("prescription", "Sunil Kumar", 9)])).toEqual([]);
  });

  it("queries a duplicate bill and still computes the payable", () => {
    const result = adjudicate({
      claim: withLines(bill),
      policy: makePolicy(),
      network: null,
      duplicateMatches: [{ claimId: "OTHER", evidence: [] }],
    });
    expect(result).toMatchObject({ decision: "query", payableAmount: 50000 });
    expect(result.fraudSignals[0]).toMatchObject({ flag: "duplicate_bill", relatedClaimId: "OTHER" });
  });

  it("tolerates a total within 1% and flags beyond it", () => {
    const run = (statedTotal: number) =>
      adjudicate({ claim: withLines(bill, { statedTotal }), policy: makePolicy(), network: null }).decision;
    expect(run(50500)).toBe("approve");
    expect(run(51000)).toBe("query");
  });

  it("builds a bill key only from complete data", () => {
    expect(billKey("City Care Hospital", "CIT/2026/1", 100.2)).toBe(billKey("city care  hospital", "cit-2026-1", 100));
    expect(billKey("City Care", null, 100)).toBeNull();
  });
});

it("cites text for every plan", () => {
  expect(policyClauses.senior["4.3"]).toContain("INR 30,000");
  expect(policyClauses.family["6.1"]).toBe("No co-payment applies.");
});
