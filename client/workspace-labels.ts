import { useQuery } from "@tanstack/react-query";
import { usePaseo } from "@getpaseo/plugin/client";

export interface WorkspaceLabel {
  readonly name: string;
  readonly color?: string;
}

export const workspaceLabelsQueryKey = ["enhanced-search", "workspace-labels"] as const;

/**
 * Accepts either the `{ labels }` response or a bare array, and drops malformed entries so
 * every consumer of the shared cache entry always reads a plain label array.
 */
function normalizeWorkspaceLabels(value: unknown): WorkspaceLabel[] {
  const source = Array.isArray(value)
    ? value
    : value !== null &&
        typeof value === "object" &&
        Array.isArray((value as { labels?: unknown }).labels)
      ? (value as { labels: unknown[] }).labels
      : [];
  const labels: WorkspaceLabel[] = [];
  const seen = new Set<string>();
  for (const entry of source) {
    if (entry === null || typeof entry !== "object") continue;
    const name = (entry as { name?: unknown }).name;
    if (typeof name !== "string" || name.length === 0 || seen.has(name)) continue;
    seen.add(name);
    labels.push({ ...(entry as WorkspaceLabel), name });
  }
  return labels;
}

/**
 * One shared cache entry for the host's workspace label catalog. Every reader gets the same
 * normalized label array, so the display-preferences panel and a workspace row's label submenu
 * can never disagree about the cached query data shape.
 */
export function useWorkspaceLabelCatalog(enabled = true) {
  const paseo = usePaseo();
  return useQuery({
    queryKey: workspaceLabelsQueryKey,
    enabled,
    queryFn: async () => normalizeWorkspaceLabels(await paseo.workspaces.labels.list({})),
    staleTime: 30_000,
    retry: false,
  });
}
