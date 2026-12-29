/**
 * The overview is shown by default (including for newly created agents). Only agents the user
 * explicitly hides are tracked here, so new tasks open with the overview already visible.
 */
const closedAgents = new Set<string>();
const listeners = new Set<() => void>();

export function isInspectorOverlayOpen(agentId: string): boolean {
  return !closedAgents.has(agentId);
}

export function toggleInspectorOverlay(agentId: string): void {
  if (closedAgents.has(agentId)) closedAgents.delete(agentId);
  else closedAgents.add(agentId);
  for (const listener of listeners) listener();
}

export function subscribeInspectorOverlay(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
