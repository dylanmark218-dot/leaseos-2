import type { PageState } from "@/commercial/shared";

/**
 * A query's result as a screen state. A refused read is "not permitted" — the server decided, and
 * the screen does not guess at permissions; any other failure is a failure, never an empty list.
 */
export function pageStateOf<T>(q: { data: T | undefined; error: unknown; isPending: boolean }, online = true): PageState<T> {
  const code = (q.error as { data?: { code?: string } } | null)?.data?.code;
  if (code === "FORBIDDEN" || code === "UNAUTHORIZED") return { kind: "unauthorized" };
  if (q.error) return { kind: "failed", message: (q.error as Error).message };
  if (q.data !== undefined) return { kind: "loaded", data: q.data };
  if (!online) return { kind: "offline" };
  return { kind: "loading" };
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
