import { createHash, randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { auditEvents, claimFiles, claims, type Db } from "@starr/db";
import type { Storage } from "@starr/storage";
import { z } from "zod";
import type { EnqueueClaim } from "../queue.ts";
import { WorkbenchError } from "./workbench-actions.ts";

export const MAX_FILES = 20;
/** Matches the worker's per-file limit. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 60 * 1024 * 1024;

export const uploadFieldsSchema = z.object({
  policyNumber: z.string().trim().min(1, "policy number is required").max(64).regex(/^[^\0]*$/),
  network: z.enum(["yes", "no", "unknown"]).default("unknown"),
});

type UploadedFile = { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> };

function mimeTypeOf(data: Buffer): string | null {
  const magic = data.subarray(0, 8).toString("latin1");
  if (magic.startsWith("%PDF-")) return "application/pdf";
  if (magic === "\x89PNG\r\n\x1a\n") return "image/png";
  if (magic.startsWith("\xff\xd8\xff")) return "image/jpeg";
  return null;
}

export async function uploadClaim(
  db: Db,
  storage: Storage,
  enqueue: EnqueueClaim,
  input: z.infer<typeof uploadFieldsSchema> & { files: UploadedFile[] },
  officer: string,
): Promise<{ claimId: string; externalId: string }> {
  const { files, policyNumber } = input;
  if (!files.length) throw new WorkbenchError(400, "attach at least one file");
  if (files.length > MAX_FILES) throw new WorkbenchError(422, `at most ${MAX_FILES} files per claim`);

  // Every file is checked before anything is written.
  const checked = [];
  for (const file of files) {
    const name = file.name.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(-200) || "file";
    if (file.size === 0) throw new WorkbenchError(422, `${name} is empty`);
    if (file.size > MAX_FILE_BYTES) throw new WorkbenchError(422, `${name} is larger than 25 MB`);
    const data = Buffer.from(await file.arrayBuffer());
    const mimeType = mimeTypeOf(data);
    if (!mimeType) throw new WorkbenchError(422, `${name} is not a PDF, JPG or PNG`);
    checked.push({ name, data, mimeType });
  }

  const claimId = randomUUID();
  const externalId = `UP-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${claimId.slice(0, 8)}`;
  const rows = checked.map(({ name, data, mimeType }, position) => {
    const id = randomUUID();
    return {
      id,
      claimId,
      position,
      fileName: name,
      mimeType,
      storageKey: `claims/${claimId}/${id}`,
      sha256: createHash("sha256").update(data).digest("hex"),
    };
  });

  try {
    for (const [i, row] of rows.entries()) await storage.put(row.storageKey, checked[i]!.data);
    await db.transaction(async (tx) => {
      const network = input.network === "unknown" ? null : input.network === "yes";
      await tx.insert(claims).values({ id: claimId, externalId, policyNumber, network, source: "upload" });
      await tx.insert(claimFiles).values(rows);
      await enqueue(tx, { claimId, generation: rows[0]!.id });
      await tx.insert(auditEvents).values({
        claimId,
        actor: "officer",
        actorName: officer,
        action: "claim.uploaded",
        detail: { externalId, fileCount: rows.length },
      });
    });
  } catch (error) {
    await rm(storage.path(`claims/${claimId}`), { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return { claimId, externalId };
}
