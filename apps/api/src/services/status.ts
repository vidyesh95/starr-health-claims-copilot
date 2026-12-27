import { evalStatusSchema, type EvalStatus } from "@starr/contracts";
import { claims, type Db } from "@starr/db";
import { eq } from "drizzle-orm";

export async function getEvalStatus(db: Db, externalId: string): Promise<EvalStatus | null> {
  // One row read: status and result always belong to the same processing run.
  const [claim] = await db.select().from(claims).where(eq(claims.externalId, externalId));
  if (!claim) return null;
  if (claim.status !== "ready") return { status: claim.status };

  const { adjudication, extracted } = claim;
  if (!adjudication || !extracted) throw new Error(`Claim ${claim.id} is ready without a result`);
  return evalStatusSchema.parse({
    status: "ready",
    result: {
      decision: adjudication.decision,
      payable_amount: adjudication.payableAmount,
      claim_type: adjudication.claimType,
      fields: {
        patient_name: extracted.patientName.value ?? "",
        admission_date: extracted.admissionDate.value ?? "",
        // Falls back to billed room days when the printed date is impossible.
        discharge_date: adjudication.effectiveDischargeDate ?? extracted.dischargeDate.value ?? "",
        diagnosis: extracted.diagnosis.value ?? "",
        total_billed: adjudication.totalBilled,
      },
      fraud_flags: [...new Set(adjudication.fraudSignals.map((signal) => signal.flag))],
    },
  });
}
