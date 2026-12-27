import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, Outlet } from "@tanstack/react-router";
import { LogOut } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Disc, inputClass, Loading, Mark, Notice, type Tone } from "../components/ui.tsx";
import { api, type Me, meQuery, queryClient } from "../lib/api.ts";

export function Shell() {
  const me = useQuery(meQuery);
  const logout = useMutation({
    mutationFn: () => api("/auth/logout", {}),
    onSuccess: () => {
      queryClient.clear();
    },
  });

  if (me.isPending) return <Loading label="Loading" />;
  if (me.isError) {
    return (
      <div className="mx-auto max-w-lg space-y-4 p-8">
        <Notice tone="bad">We can't reach the server: {me.error.message}</Notice>
        <Button onClick={() => void me.refetch()}>Try again</Button>
      </div>
    );
  }
  if (!me.data.officer) return <Login demoLogin={me.data.demoLogin} />;

  return (
    <div className="flex min-h-dvh flex-col pane:h-dvh">
      <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-40 focus:rounded-full focus:bg-white focus:px-5 focus:py-3 focus:font-semibold focus:text-accent-strong">Skip to the claims</a>
      <header className="flex min-h-16 shrink-0 items-center gap-3 px-4 sm:px-6">
        <Link to="/" className="flex min-h-11 items-center gap-3 rounded-full text-xl font-semibold">
          <Mark /> Starr Claims
        </Link>
        <span className="text-sm text-muted max-sm:hidden">Demo data only</span>
        <span className="ml-auto truncate text-muted max-sm:hidden">{me.data.officer}</span>
        <Button variant="ghost" className="max-sm:ml-auto" busy={logout.isPending} onClick={() => logout.mutate()}>
          <LogOut aria-hidden className="size-5" /> <span className="max-sm:sr-only">Sign out</span>
        </Button>
      </header>
      <main id="content" tabIndex={-1} className="min-h-0 flex-1">
        <Outlet />
      </main>
    </div>
  );
}

const steps: [Tone, string, ReactNode][] = [
  ["info", "Add the papers", "Bills, discharge summary, prescription and ID card. Photos are fine."],
  ["warn", "We read them", "You get a suggested amount, the reasons, and a warning if something looks wrong."],
  ["ok", "You decide", "Approve it, change it, or ask for more information. Nothing is paid without you."],
];

function Login({ demoLogin }: { demoLogin: boolean }) {
  const login = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) => api<{ officer: string }>(path, body),
    onSuccess: ({ officer }) => queryClient.setQueryData<Me>(meQuery.queryKey, { officer, demoLogin }),
  });
  const form = (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        login.mutate({ path: "/auth/login", body: Object.fromEntries(new FormData(event.currentTarget)) });
      }}
    >
      <label className="flex flex-col gap-1.5 font-medium">
        Username
        <input name="username" autoComplete="username" required className={inputClass} />
      </label>
      <label className="flex flex-col gap-1.5 font-medium">
        Password
        <input name="password" type="password" autoComplete="current-password" required className={inputClass} />
      </label>
      <Button type="submit" variant={demoLogin ? "outline" : "primary"} className="h-12" busy={login.isPending}>Sign in</Button>
    </form>
  );
  return (
    <main className="mx-auto grid min-h-dvh max-w-5xl content-center items-center gap-x-20 gap-y-9 px-6 py-12 max-lg:max-w-lg max-sm:py-8 lg:grid-cols-[1fr_22rem]">
      {/* Small screens: the sign-in button comes before the explanation. */}
      <div className="max-lg:contents">
        <div className="max-lg:order-1">
          <Mark className="size-12" />
          <h1 className="mt-6 text-4xl font-semibold tracking-tight text-balance max-sm:mt-4 max-sm:text-3xl">Health claims, made simple</h1>
        </div>
        <ol className="mt-10 space-y-7 max-lg:order-3 max-lg:mt-0">
          {steps.map(([tone, title, text], i) => (
            <li key={title} className="flex gap-5">
              <Disc tone={tone} className="text-xl">{i + 1}</Disc>
              <div>
                <h2 className="text-lg font-semibold">{title}</h2>
                <p className="max-w-[46ch] text-muted">{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
      <div className="flex flex-col gap-4 max-lg:order-2">
        {demoLogin ? (
          <>
            <Button variant="primary" className="h-14 text-lg" busy={login.isPending} onClick={() => login.mutate({ path: "/auth/demo", body: {} })}>
              Sign in as demo officer
            </Button>
            <p className="text-center text-sm text-muted">No password needed. All patients here are made up.</p>
            <details className="mt-2">
              <summary className="rounded-lg py-2.5 text-center font-medium text-accent-strong">Sign in with a username instead</summary>
              <div className="pt-5">{form}</div>
            </details>
          </>
        ) : (
          form
        )}
        {login.isError && <Notice tone="bad">{login.error.message}</Notice>}
        <p className="text-center text-sm text-muted">No sign-up needed. Your claims lead gives you a login.</p>
      </div>
    </main>
  );
}
