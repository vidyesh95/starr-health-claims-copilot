import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, Outlet } from "@tanstack/react-router";
import { LogOut } from "lucide-react";
import { Button, inputClass, Loading, Notice } from "../components/ui.tsx";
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
      <div className="mx-auto max-w-md p-8">
        <Notice tone="bad">
          The server cannot be reached: {me.error.message}{" "}
          <Button onClick={() => void me.refetch()}>Retry</Button>
        </Notice>
      </div>
    );
  }
  if (!me.data.officer) return <Login demoLogin={me.data.demoLogin} />;

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-line px-4">
        <Link to="/" className="font-semibold">Claims workbench</Link>
        <span className="rounded border border-line px-1.5 py-0.5 text-xs text-muted">Synthetic demo data</span>
        <span className="ml-auto truncate text-muted">{me.data.officer}</span>
        <Button variant="ghost" busy={logout.isPending} onClick={() => logout.mutate()}>
          <LogOut aria-hidden className="size-4" /> <span className="max-sm:sr-only">Sign out</span>
        </Button>
      </header>
      <main className="min-h-0 flex-1">
        <Outlet />
      </main>
    </div>
  );
}

function Login({ demoLogin }: { demoLogin: boolean }) {
  const login = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) => api<{ officer: string }>(path, body),
    onSuccess: ({ officer }) => queryClient.setQueryData<Me>(meQuery.queryKey, { officer, demoLogin }),
  });
  return (
    <main className="mx-auto flex max-w-sm flex-col gap-4 px-4 pt-24">
      <div>
        <h1 className="text-xl font-semibold">Claims workbench</h1>
        <p className="text-muted">Officer sign in. All data here is synthetic demo data.</p>
      </div>
      {demoLogin && (
        <Button variant="primary" className="h-10" busy={login.isPending} onClick={() => login.mutate({ path: "/auth/demo", body: {} })}>
          Sign in as demo officer
        </Button>
      )}
      <form
        className="flex flex-col gap-3 border-t border-line pt-4"
        onSubmit={(event) => {
          event.preventDefault();
          login.mutate({ path: "/auth/login", body: Object.fromEntries(new FormData(event.currentTarget)) });
        }}
      >
        <label className="flex flex-col gap-1">
          Username
          <input name="username" autoComplete="username" required className={inputClass} />
        </label>
        <label className="flex flex-col gap-1">
          Password
          <input name="password" type="password" autoComplete="current-password" required className={inputClass} />
        </label>
        <Button type="submit" variant={demoLogin ? "outline" : "primary"} busy={login.isPending}>Sign in</Button>
      </form>
      {login.isError && <Notice tone="bad">{login.error.message}</Notice>}
    </main>
  );
}
