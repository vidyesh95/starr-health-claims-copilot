import type { Decision, ClaimStatus } from "@starr/contracts";
import { clsx } from "clsx";
import { AlertTriangle, Check, CircleHelp, Clock, IndianRupee, Info, Loader2, X } from "lucide-react";
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useRef, useState } from "react";
import { twMerge } from "tailwind-merge";

export const cn = (...classes: Parameters<typeof clsx>) => twMerge(clsx(...classes));

const variants = {
  primary: "border-accent bg-accent text-white hover:border-accent-strong hover:bg-accent-strong active:bg-ink",
  outline: "border-line bg-white text-accent-strong hover:border-accent hover:bg-accent-soft",
  ghost: "border-transparent text-accent-strong hover:bg-accent-soft",
};
const buttonClass =
  "inline-flex h-11 items-center justify-center gap-2 rounded-full border px-5 font-semibold whitespace-nowrap transition-colors duration-150";

export function Button({
  variant = "outline",
  busy,
  className,
  children,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants; busy?: boolean }) {
  const off = disabled || busy;
  return (
    <button
      type="button"
      className={cn(buttonClass, off ? cn("text-muted", variant === "ghost" ? "border-transparent" : "border-line bg-surface") : variants[variant], className)}
      disabled={off}
      {...props}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}

/** A square-ish button that only holds an icon. Needs an aria-label. */
export const iconButton = "size-11 px-0";

export const inputClass =
  "h-12 rounded-xl border border-line bg-white px-4 text-base transition-colors duration-150 hover:border-muted disabled:bg-surface disabled:text-muted";

export const Spinner = () => <Loader2 aria-hidden className="size-5 animate-spin" />;

const tones = {
  ok: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
  info: "bg-accent-soft text-accent-strong",
  plain: "bg-surface text-muted",
};
export type Tone = keyof typeof tones;
export const toneClass = (tone: Tone) => tones[tone];

const discs: Record<Tone, string> = {
  ok: "bg-ok-solid text-white",
  warn: "bg-warn-solid text-ink",
  bad: "bg-bad-solid text-white",
  info: "bg-accent text-white",
  plain: "bg-line text-ink",
};

export function Disc({ tone, className, children }: { tone: Tone; className?: string; children: ReactNode }) {
  return (
    <span className={cn("inline-flex size-12 shrink-0 items-center justify-center rounded-full font-semibold [&_svg]:size-6", discs[tone], className)}>
      {children}
    </span>
  );
}

export function Badge({ tone = "plain", icon, children }: { tone?: Tone; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold whitespace-nowrap [&_svg]:size-4", tones[tone])}>
      {icon}
      {children}
    </span>
  );
}

/** One vocabulary for decisions everywhere: what we suggest, and what the officer did. */
export const decisions: Record<Decision, { tone: Tone; label: string; done: string; icon: ReactNode }> = {
  approve: { tone: "ok", label: "Approve", done: "Approved", icon: <Check aria-hidden /> },
  partial: { tone: "ok", label: "Pay part", done: "Approved in part", icon: <IndianRupee aria-hidden /> },
  reject: { tone: "bad", label: "Don't pay", done: "Not paid", icon: <X aria-hidden /> },
  query: { tone: "warn", label: "Check first", done: "Sent back", icon: <CircleHelp aria-hidden /> },
};

export function DecisionBadge({ decision, done }: { decision: Decision | null; done?: boolean }) {
  if (!decision) return <span className="text-muted">-</span>;
  const item = decisions[decision];
  return <Badge tone={item.tone} icon={item.icon}>{done ? item.done : item.label}</Badge>;
}

export function StatusBadge({ status, percent }: { status: ClaimStatus; percent?: number }) {
  if (status === "ready") return <Badge tone="ok" icon={<Check aria-hidden />}>Ready to review</Badge>;
  if (status === "failed") return <Badge tone="bad" icon={<AlertTriangle aria-hidden />}>Could not be read</Badge>;
  return (
    <Badge tone="info" icon={<Clock aria-hidden />}>
      {status === "queued" ? "Waiting to be read" : `Reading, ${percent ?? 0}%`}
    </Badge>
  );
}

export function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} className="h-3 w-full overflow-hidden rounded-full bg-line">
      <div className="h-full origin-left rounded-full bg-accent transition-transform duration-200" style={{ transform: `scaleX(${value / 100})` }} />
    </div>
  );
}

export function Notice({ tone = "plain", children }: { tone?: Tone; children: ReactNode }) {
  const Icon = tone === "bad" || tone === "warn" ? AlertTriangle : Info;
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={cn("flex items-start gap-3 rounded-2xl px-4 py-3", tones[tone])}>
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export const Loading = ({ label }: { label: string }) => (
  <div role="status" className="flex items-center justify-center gap-3 p-12 text-muted">
    <Spinner /> {label}
  </div>
);

/** Big, always-visible choices for short lists, instead of a dropdown. */
export function Choices<T extends string>({
  name, legend, options, value, defaultValue, disabled, onChange,
}: {
  name: string;
  legend: ReactNode;
  options: readonly (readonly [T, string])[];
  value?: T;
  defaultValue?: T;
  disabled?: boolean;
  onChange?: (value: T) => void;
}) {
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-2 font-semibold">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(([option, label]) => (
          <label
            key={option}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-white px-4 font-medium transition-colors duration-150 hover:border-accent has-checked:border-accent has-checked:bg-accent-soft has-checked:text-accent-strong has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent has-disabled:text-muted has-disabled:hover:border-line"
          >
            <input
              type="radio"
              name={name}
              value={option}
              className="size-4 accent-accent focus-visible:outline-none"
              {...(onChange ? { checked: value === option, onChange: () => onChange(option) } : { defaultChecked: defaultValue === option })}
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A native dialog, which traps focus and closes on Escape by itself. */
export function Dialog({ title, unsaved, onClose, children }: {
  title: string;
  /** What would be lost by closing now. Asks first, also for Escape and a phone's back gesture. */
  unsaved?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(event) => {
        // File pickers inside the dialog fire this event too.
        if (event.target !== ref.current || !unsaved || asking) return;
        event.preventDefault();
        setAsking(true);
      }}
      aria-label={title} className="m-auto w-[min(36rem,95vw)] rounded-3xl bg-white p-0 text-ink shadow-2xl max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none max-sm:sheet-in">
      <div className="flex items-center justify-between gap-4 pt-5 pr-4 pl-7 max-sm:pt-3 max-sm:pl-5">
        <h2 className="text-xl font-semibold">{title}</h2>
        <Button variant="ghost" className={iconButton} aria-label="Close" onClick={() => (unsaved ? setAsking(true) : onClose())}>
          <X aria-hidden className="size-5" />
        </Button>
      </div>
      {asking && unsaved && (
        <div role="alert" className="mx-5 mt-2 flex flex-wrap items-center gap-2 rounded-2xl bg-warn-soft p-4">
          <p className="mr-auto font-medium">{unsaved}</p>
          <Button autoFocus onClick={() => setAsking(false)}>Keep going</Button>
          <Button variant="ghost" className="text-bad" onClick={onClose}>Discard</Button>
        </div>
      )}
      <div className="max-h-[78dvh] overflow-auto overscroll-contain px-7 pt-3 pb-7 max-sm:px-5 max-sm:pb-5">{children}</div>
    </dialog>
  );
}

/** Four lines of a bill, one in each colour. */
export const Mark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 32 32" aria-hidden className={cn("size-8", className)}>
    <g strokeWidth="5" strokeLinecap="round">
      <path d="M5 5h22" className="stroke-accent" />
      <path d="M5 12.3h13" className="stroke-bad-solid" />
      <path d="M5 19.6h18" className="stroke-warn-solid" />
      <path d="M5 27h9" className="stroke-ok-solid" />
    </g>
  </svg>
);
