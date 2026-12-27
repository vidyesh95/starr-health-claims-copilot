import type { Decision, ClaimStatus } from "@starr/contracts";
import { clsx } from "clsx";
import { AlertTriangle, Check, CircleHelp, Clock, Loader2, Minus, X } from "lucide-react";
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useRef } from "react";
import { twMerge } from "tailwind-merge";

export const cn = (...classes: Parameters<typeof clsx>) => twMerge(clsx(...classes));

const variants = {
  primary: "bg-accent text-white border-accent hover:bg-accent-strong",
  outline: "bg-white border-line hover:bg-surface",
  ghost: "border-transparent hover:bg-surface",
};

export function Button({
  variant = "outline",
  busy,
  className,
  children,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants; busy?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border px-3 text-sm font-medium whitespace-nowrap",
        "disabled:border-line disabled:bg-surface disabled:text-muted",
        !disabled && !busy && variants[variant],
        className,
      )}
      disabled={disabled || busy}
      {...props}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}

export const inputClass = "h-8 rounded-md border border-line bg-white px-2 text-sm";

export const Spinner = () => <Loader2 aria-hidden className="size-4 animate-spin" />;

const tones = {
  ok: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
  info: "bg-accent-soft text-accent-strong",
  plain: "bg-surface text-muted",
};
export type Tone = keyof typeof tones;

export function Badge({ tone = "plain", icon, children }: { tone?: Tone; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", tones[tone])}>
      {icon}
      {children}
    </span>
  );
}

const icon = "size-3";
const decisions: Record<Decision, { tone: Tone; label: string; icon: ReactNode }> = {
  approve: { tone: "ok", label: "Approve", icon: <Check aria-hidden className={icon} /> },
  partial: { tone: "warn", label: "Partial", icon: <Minus aria-hidden className={icon} /> },
  reject: { tone: "bad", label: "Reject", icon: <X aria-hidden className={icon} /> },
  query: { tone: "info", label: "Query", icon: <CircleHelp aria-hidden className={icon} /> },
};

export function DecisionBadge({ decision }: { decision: Decision | null }) {
  if (!decision) return <span className="text-muted">-</span>;
  const { label, ...rest } = decisions[decision];
  return <Badge {...rest}>{label}</Badge>;
}

export function StatusBadge({ status, percent }: { status: ClaimStatus; percent?: number }) {
  if (status === "ready") return <Badge tone="ok" icon={<Check aria-hidden className={icon} />}>Ready</Badge>;
  if (status === "failed") return <Badge tone="bad" icon={<AlertTriangle aria-hidden className={icon} />}>Failed</Badge>;
  return (
    <Badge tone="info" icon={<Clock aria-hidden className={icon} />}>
      {status === "queued" ? "Queued" : `Processing ${percent ?? 0}%`}
    </Badge>
  );
}

export function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} className="h-1.5 w-full rounded bg-line">
      <div className="h-full rounded bg-accent transition-[width]" style={{ width: `${value}%` }} />
    </div>
  );
}

export function Notice({ tone = "plain", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={cn("flex items-start gap-2 rounded-md px-3 py-2", tones[tone])}>
      {(tone === "bad" || tone === "warn") && <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />}
      <div>{children}</div>
    </div>
  );
}

export const Loading = ({ label }: { label: string }) => (
  <div role="status" className="flex items-center justify-center gap-2 p-8 text-muted">
    <Spinner /> {label}
  </div>
);

/** A native dialog, which traps focus and closes on Escape by itself. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className="m-auto w-[min(34rem,95vw)] rounded-lg border border-line p-0 text-ink">
      <div className="flex items-center justify-between border-b border-line px-4 py-2">
        <h2 className="font-semibold">{title}</h2>
        <Button variant="ghost" aria-label="Close" onClick={onClose}>
          <X aria-hidden className="size-4" />
        </Button>
      </div>
      <div className="max-h-[75vh] overflow-auto p-4">{children}</div>
    </dialog>
  );
}
