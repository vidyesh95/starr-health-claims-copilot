import { QueryClient, keepPreviousData, queryOptions } from "@tanstack/react-query";
import type { ChatAnswer, ClaimDetail, ClaimList, Metrics } from "../../../api/src/services/workbench-types.ts";

export type * from "../../../api/src/services/workbench-types.ts";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status < 500) },
  },
});

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  const response = await fetch(`/api/workbench${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined || form ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : form ? body : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  if (!response.ok) {
    // An expired session sends the whole app back to the sign-in screen.
    if (response.status === 401 && !path.startsWith("/auth/")) void queryClient.invalidateQueries({ queryKey: ["me"] });
    throw new ApiError(response.status, data?.error ?? `request failed (${response.status})`);
  }
  return data as T;
}

export interface Me {
  officer: string | null;
  demoLogin: boolean;
}
export const meQuery = queryOptions({ queryKey: ["me"], queryFn: () => api<Me>("/auth/me"), staleTime: 60_000 });

export const metricsQuery = queryOptions({
  queryKey: ["metrics"],
  queryFn: () => api<Metrics>("/metrics"),
  refetchInterval: 15_000,
});

const inFlight = (status: string) => status === "queued" || status === "processing";

export const claimsQuery = (filters: Record<string, string | undefined>) => {
  const params = new URLSearchParams(Object.entries(filters).flatMap(([k, v]) => (v ? [[k, v]] : [])));
  return queryOptions({
    queryKey: ["claims", params.toString()],
    queryFn: () => api<ClaimList>(`/claims?${params}`),
    refetchInterval: (query) => (query.state.data?.claims.some((c) => inFlight(c.status)) ? 2000 : 15_000),
    placeholderData: keepPreviousData,
  });
};

export const claimQuery = (id: string) =>
  queryOptions({
    queryKey: ["claim", id],
    queryFn: () => api<ClaimDetail>(`/claims/${id}`),
    refetchInterval: (query) => {
      const data = query.state.data;
      return data && (inFlight(data.claim.status) || data.coreBusy) ? 1500 : false;
    },
  });

export const sendChat = (id: string, question: string) => api<ChatAnswer>(`/claims/${id}/chat`, { question });
export const pageImage = (pageId: string) => `/api/workbench/pages/${pageId}/image`;
