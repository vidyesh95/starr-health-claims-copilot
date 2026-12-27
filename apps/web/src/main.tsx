import "./styles.css";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRootRoute, createRoute, createRouter, Link, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { queryClient } from "./lib/api.ts";
import { ClaimPage } from "./pages/claim.tsx";
import { QueuePage } from "./pages/queue.tsx";
import { Shell } from "./pages/shell.tsx";
import { claimSearch, queueSearch } from "./lib/search.ts";

const rootRoute = createRootRoute({
  component: Shell,
  notFoundComponent: () => (
    <p className="p-8">
      Page not found. <Link to="/" className="text-accent underline">Go to the queue</Link>
    </p>
  ),
});
const queueRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", validateSearch: queueSearch, component: QueuePage });
const claimRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/claims/$claimId",
  validateSearch: claimSearch,
  component: ClaimPage,
});

const router = createRouter({
  routeTree: rootRoute.addChildren([queueRoute, claimRoute]),
  // Going back to a long list returns to the same place in it.
  scrollRestoration: true,
  scrollToTopSelectors: ["#queue"],
});
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
