/** Agent metadata key recording which MCP config revision a session last loaded. */
export const MCP_REVISION_METADATA_KEY = "enhancedSearch.mcpRevision";

export type McpSessionSyncState = "synced" | "stale" | "unknown";

export interface McpSessionSyncInput {
  provider: string;
  revision: string | null;
  changedAt: number | null;
  createdAt: string;
  metadata: Readonly<Record<string, unknown>> | null | undefined;
}

export function mcpSyncMarker(provider: string, revision: string): string {
  return `${provider}:${revision}`;
}

/**
 * Whether a session's loaded MCP config is current. A marker written after a
 * plugin reload is authoritative; otherwise a session created after the last
 * observed config change is assumed to have launched with the current config.
 */
export function mcpSessionSyncState(input: McpSessionSyncInput): McpSessionSyncState {
  const { provider, revision, changedAt, createdAt, metadata } = input;
  const marker = metadata?.[MCP_REVISION_METADATA_KEY];
  if (typeof marker === "string" && marker.startsWith(`${provider}:`)) {
    return revision !== null && marker === mcpSyncMarker(provider, revision) ? "synced" : "stale";
  }
  if (changedAt === null) return "unknown";
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return "unknown";
  return created > changedAt ? "synced" : "stale";
}
