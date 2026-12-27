import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { FileCheck2, FilePlus2 } from "lucide-react";
import { useState } from "react";
import { Button, Choices, cn, Dialog, inputClass, Notice, Progress } from "../components/ui.tsx";
import { api, claimQuery, queryClient } from "../lib/api.ts";
import { stepLabel } from "../lib/format.ts";

export const networkOptions = [["yes", "Yes"], ["no", "No"], ["unknown", "Not sure"]] as const;

export function UploadDialog({ onClose }: { onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const upload = useMutation({
    mutationFn: (form: FormData) => api<{ claimId: string; externalId: string }>("/claims", form),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["claims"] }),
  });

  return (
    <Dialog title={upload.data ? "Reading the papers" : "Add a claim"} onClose={onClose}>
      {upload.data ? (
        <UploadProgress claimId={upload.data.claimId} onClose={onClose} />
      ) : (
        <form
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            upload.mutate(new FormData(event.currentTarget));
          }}
        >
          <div className="relative">
            <div className={cn("flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-6 py-8 text-center", files.length ? "border-ok-solid bg-ok-soft" : "border-accent bg-accent-soft")}>
              {files.length ? <FileCheck2 aria-hidden className="size-10 text-ok" /> : <FilePlus2 aria-hidden className="size-10 text-accent" />}
              <span className="text-lg font-semibold">
                {files.length ? `${files.length} ${files.length === 1 ? "file" : "files"} added` : "Choose the papers, or drop them here"}
              </span>
              <span className="max-w-full text-sm break-words text-muted">
                {files.length ? files.map((f) => f.name).join(", ") : "Bill, discharge summary, prescription, ID card. PDF or photos (JPG, PNG)."}
              </span>
            </div>
            {/* The real file input covers the area, so click, drop and keyboard all work natively. */}
            <input
              name="files"
              type="file"
              multiple
              required
              aria-label="Claim papers: PDF, JPG or PNG, up to 25 MB each and 60 MB in total"
              accept=".pdf,.jpg,.jpeg,.png"
              onChange={(e) => setFiles([...(e.target.files ?? [])])}
              className="absolute inset-0 size-full rounded-2xl opacity-0 focus-visible:opacity-100 focus-visible:text-transparent focus-visible:file:hidden"
            />
          </div>
          <label className="flex flex-col gap-1.5 font-semibold">
            Policy number
            <input name="policyNumber" required maxLength={64} placeholder="STH2400001" autoComplete="off" className={`${inputClass} font-normal placeholder:text-muted`} />
            <span className="text-sm font-normal text-muted">Printed on the member's Starr card.</span>
          </label>
          <Choices name="network" legend="Is the hospital in Starr's network?" options={networkOptions} defaultValue="unknown" />
          {upload.isError && <Notice tone="bad">{upload.error.message}</Notice>}
          <Button type="submit" variant="primary" className="h-12" busy={upload.isPending}>
            {upload.isPending ? "Sending" : "Read these papers"}
          </Button>
        </form>
      )}
    </Dialog>
  );
}

function UploadProgress({ claimId, onClose }: { claimId: string; onClose: () => void }) {
  const { data, error } = useQuery(claimQuery(claimId));
  const navigate = useNavigate();
  const claim = data?.claim;
  const ready = claim?.status === "ready";
  return (
    <div className="flex flex-col gap-5" aria-live="polite">
      {claim?.status === "failed" ? (
        <Notice tone="bad">We could not read this claim: {claim.error ?? "no reason recorded"}</Notice>
      ) : (
        <>
          <p className="text-lg">{claim ? stepLabel(claim.progressStep) : "Starting"}</p>
          <Progress value={claim?.progressPercent ?? 0} label="Reading progress" />
          {!ready && <p className="text-muted">This usually takes under a minute. You can close this window and carry on.</p>}
        </>
      )}
      {error && <Notice tone="bad">{error.message}</Notice>}
      <Button
        variant={ready ? "primary" : "outline"}
        className="h-12"
        onClick={() => {
          onClose();
          void navigate({ to: "/claims/$claimId", params: { claimId } });
        }}
      >
        {ready ? "See the result" : "Open this claim"}
      </Button>
    </div>
  );
}
