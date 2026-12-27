import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Button, Dialog, inputClass, Notice, Progress, StatusBadge } from "../components/ui.tsx";
import { api, claimQuery, queryClient } from "../lib/api.ts";
import { humanise } from "../lib/format.ts";

export function UploadDialog({ onClose }: { onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const upload = useMutation({
    mutationFn: (form: FormData) => api<{ claimId: string; externalId: string }>("/claims", form),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["claims"] }),
  });

  return (
    <Dialog title="Upload claim" onClose={onClose}>
      {upload.data ? (
        <UploadProgress claimId={upload.data.claimId} externalId={upload.data.externalId} onClose={onClose} />
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            upload.mutate(new FormData(event.currentTarget));
          }}
        >
          <label className="flex flex-col gap-1">
            Policy number
            <input name="policyNumber" required maxLength={64} className={inputClass} />
          </label>
          <label className="flex flex-col gap-1">
            Hospital network
            <select name="network" defaultValue="unknown" className={inputClass}>
              <option value="unknown">Unknown</option>
              <option value="yes">Network</option>
              <option value="no">Non-network</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Documents (PDF, JPG or PNG; 25 MB per file, 60 MB in total)
            <input
              name="files"
              type="file"
              multiple
              required
              accept=".pdf,.jpg,.jpeg,.png"
              onChange={(e) => setFiles([...(e.target.files ?? [])])}
              className="rounded-md border border-line p-2"
            />
          </label>
          {files.length > 0 && <p className="text-muted">{files.length} file(s): {files.map((f) => f.name).join(", ")}</p>}
          {upload.isError && <Notice tone="bad">{upload.error.message}</Notice>}
          <Button type="submit" variant="primary" busy={upload.isPending}>
            {upload.isPending ? "Uploading" : "Upload and process"}
          </Button>
        </form>
      )}
    </Dialog>
  );
}

function UploadProgress({ claimId, externalId, onClose }: { claimId: string; externalId: string; onClose: () => void }) {
  const { data, error } = useQuery(claimQuery(claimId));
  const claim = data?.claim;
  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      <p>Uploaded as <strong>{externalId}</strong>. Processing continues if you close this.</p>
      {claim && (
        <>
          <div className="flex items-center gap-2">
            <StatusBadge status={claim.status} percent={claim.progressPercent} />
            <span className="text-muted">{humanise(claim.progressStep)}</span>
          </div>
          <Progress value={claim.progressPercent} label="Processing progress" />
          {claim.error && <Notice tone="bad">{claim.error}</Notice>}
        </>
      )}
      {error && <Notice tone="bad">{error.message}</Notice>}
      <Link to="/claims/$claimId" params={{ claimId }} onClick={onClose} className="text-accent underline">
        Open claim
      </Link>
    </div>
  );
}
