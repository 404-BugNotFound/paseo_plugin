import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";

// Key format matches the app's entityRefs: JSON.stringify([hostId, id]).
export function makeAgentRef(hostId: string, id: string): AgentRef {
  return Object.freeze({ kind: "agent", key: JSON.stringify([hostId, id]), hostId, id });
}

export function makeWorkspaceRef(hostId: string, id: string): WorkspaceRef {
  return Object.freeze({ kind: "workspace", key: JSON.stringify([hostId, id]), hostId, id });
}
