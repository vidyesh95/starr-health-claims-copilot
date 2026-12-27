import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Camera, FilePlus2, X } from "lucide-react";
import { useState } from "react";
import { Button, Choices, Dialog, iconButton, inputClass, Notice, Progress } from "../components/ui.tsx";
import { api, claimQuery, queryClient } from "../lib/api.ts";
import { stepLabel } from "../lib/format.ts";

export const networkOptions = [["yes", "Yes"], ["no", "No"], ["unknown", "Not sure"]] as const;

export function UploadDialog({ onClose }: { onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  /** Each choice adds to the list, so papers can be photographed one at a time. Cameras reuse names, so number repeats. */
  const add = (input: HTMLInputElement) => {
    const names = new Set(files.map((f) => f.name));
    const added = [...(input.files ?? [])].map((file) => {
      let name = file.name;
      for (let n = 2; names.has(name); n++) name = `${n}-${file.name}`;
      names.add(name);
      return name === file.name ? file : new File([file], name, { type: file.type });
    });
    setFiles([...files, ...added]);
    input.value = "";
  };
  const upload = useMutation({
    mutationFn: (form: FormData) => api<{ claimId: string; externalId: string }>("/claims", form),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["claims"] }),
  });

  return (
    <Dialog title={upload.data ? "Reading the papers" : "Add a claim"} unsaved={files.length > 0 && !upload.data ? "These papers have not been sent yet." : undefined} onClose={onClose}>
      {upload.data ? (
        <UploadProgress claimId={upload.data.claimId} onClose={onClose} />
      ) : (
        <form
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            for (const file of files) form.append("files", file);
            upload.mutate(form);
          }}
        >
          <div className="flex flex-col gap-3">
            <div className="relative">
              <div className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-accent bg-accent-soft px-6 py-8 text-center max-sm:py-5">
                <FilePlus2 aria-hidden className="size-10 text-accent max-sm:size-8" />
                <span className="text-lg font-semibold">
                  {files.length ? "Add more papers" : <>Choose the papers<span className="pointer-coarse:hidden">, or drop them here</span></>}
                </span>
                <span className="text-sm text-muted">Bill, discharge summary, prescription, ID card. PDF or photos (JPG, PNG).</span>
              </div>
              {/* The real file input covers the area, so click, drop and keyboard all work natively. */}
              <input
                type="file"
                multiple
                required={files.length === 0}
                aria-label="Claim papers: PDF, JPG or PNG, up to 25 MB each and 60 MB in total"
                accept=".pdf,.jpg,.jpeg,.png"
                onChange={(e) => add(e.target)}
                className="absolute inset-0 size-full rounded-2xl opacity-0 focus-visible:opacity-100 focus-visible:text-transparent focus-visible:file:hidden"
              />
            </div>
            {/* Touch devices can photograph each page straight into the claim. */}
            <label className="hidden h-12 items-center justify-center gap-2 rounded-full border border-line bg-white font-semibold text-accent-strong active:bg-accent-soft has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent pointer-coarse:flex">
              <Camera aria-hidden className="size-5" /> {files.length ? "Photograph another page" : "Take a photo"}
              <input type="file" accept="image/jpeg,image/png" capture="environment" onChange={(e) => add(e.target)} className="sr-only" />
            </label>
            {files.length > 0 && (
              <ul aria-label="Papers added" className="divide-y divide-line">
                {files.map((file) => (
                  <li key={file.name} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{file.name}</span>
                    <Button variant="ghost" className={iconButton} aria-label={`Remove ${file.name}`} onClick={() => setFiles(files.filter((f) => f !== file))}>
                      <X aria-hidden className="size-5" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <label className="flex flex-col gap-1.5 font-semibold">
            Policy number
            <input name="policyNumber" required maxLength={64} placeholder="STH2400001" autoComplete="off" autoCapitalize="characters" spellCheck={false} className={`${inputClass} font-normal placeholder:text-muted`} />
            <span className="text-sm font-normal text-muted">Printed on the member's Starr card.</span>
          </label>
          <Choices name="network" legend="Is the hospital in Starr's network?" options={networkOptions} defaultValue="unknown" />
          {upload.isError && <Notice tone="bad">{upload.error.message}</Notice>}
          <Button type="submit" variant="primary" className="h-12" busy={upload.isPending}>
            {upload.isPending ? "Sending" : files.length > 1 ? `Read these ${files.length} papers` : "Read these papers"}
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
