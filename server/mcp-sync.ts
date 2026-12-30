import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  MCP_REVISION_METADATA_KEY,
  mcpSessionSyncState,
  mcpSyncMarker,
} from "../shared/mcp-sync";
import { isSupportedMcpProvider, type McpSnapshot } from "./mcp";

type PaseoApi = PluginServerContext["paseo"];
type AgentListResult = Awaited<ReturnType<PaseoApi["agents"]["list"]>>;
type AgentSnapshot = AgentListResult["entries"][number]["agent"];

/** Coalesces bursts of config writes into one sync pass. */
const CONFIG_SYNC_DEBOUNCE_MS = 300;
/** Lets Paseo settle an agent's idle state before checking it after a turn. */
const TURN_SETTLE_DELAY_MS = 800;
/** The daemon caps a fetch_agents page at 200 entries. */
const AGENT_PAGE_LIMIT = 200;
const MAX_AGENT_PAGES = 10;

export interface McpSyncRuntimeOptions {
  paseo: PaseoApi;
  scan: () => McpSnapshot;
  /** Clears the pending server names of a provider once no running session awaits them. */
  acknowledge?: (provider: string) => void;
  logError?: (message: string, error: unknown) => void;
}

export interface McpSyncRuntime {
  /** Schedules a pass that reloads supported, idle, stale open sessions. */
  requestSync(): void;
  /** Schedules a reload of this agent once its finished turn has settled to idle. */
  handleTurnEnded(agent: { id: string; provider: string; background?: boolean }): void;
  dispose(): void;
}

function canReloadNow(agent: AgentSnapshot): boolean {
  if (agent.activeTurn != null) return false;
  return agent.status === "idle" || agent.status === "error";
}

function agentIsStale(
  snapshot: McpSnapshot,
  agent: AgentSnapshot,
): { stale: boolean; revision: string | null } {
  const revision = snapshot.revisions[agent.provider] ?? null;
  const changedAt = snapshot.changedAt[agent.provider] ?? null;
  const state = mcpSessionSyncState({
    provider: agent.provider,
    revision,
    changedAt,
    createdAt: agent.createdAt,
    metadata: agent.metadata,
  });
  return { stale: state === "stale", revision };
}

/**
 * Keeps open sessions in step with the provider MCP config files:
 * - a config change reloads idle stale sessions right away;
 * - running sessions are reloaded by the turn-end hook once their turn finishes;
 * - reloads only happen on an idle session, so a running turn is never interrupted.
 */
export function createMcpSyncRuntime(options: McpSyncRuntimeOptions): McpSyncRuntime {
  const { paseo, scan } = options;
  const logError =
    options.logError ??
    ((message: string, error: unknown) => {
      console.error(`[enhanced-search] ${message}`, error);
    });
  const reloading = new Set<string>();
  const pendingTurnChecks = new Map<string, NodeJS.Timeout>();
  let syncTimer: NodeJS.Timeout | null = null;
  let syncRunning = false;
  let syncAgain = false;
  let disposed = false;

  type ReloadOutcome = "reloaded" | "skipped" | "failed";

  async function runSync(): Promise<void> {
    if (disposed) return;
    if (syncRunning) {
      syncAgain = true;
      return;
    }
    syncRunning = true;
    try {
      do {
        syncAgain = false;
        await syncOpenAgents();
      } while (syncAgain && !disposed);
    } finally {
      syncRunning = false;
    }
  }

  function scheduleSync(): void {
    if (disposed) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = null;
      void runSync();
    }, CONFIG_SYNC_DEBOUNCE_MS);
  }

  async function reloadAgent(
    agentId: string,
    provider: string,
    revision: string | null,
  ): Promise<ReloadOutcome> {
    if (disposed || reloading.has(agentId)) return "skipped";
    reloading.add(agentId);
    let outcome: ReloadOutcome = "reloaded";
    try {
      const handle = paseo.agents.ref(agentId);
      await handle.reload();
      if (revision) {
        try {
          await handle.setMetadata({ [MCP_REVISION_METADATA_KEY]: mcpSyncMarker(provider, revision) });
        } catch (error) {
          logError(`Could not record the synced MCP revision of agent ${agentId}`, error);
        }
      }
    } catch (error) {
      outcome = "failed";
      logError(`Could not reload agent ${agentId} for an MCP config change`, error);
    } finally {
      reloading.delete(agentId);
    }
    return outcome;
  }

  function retainIfSkipped(outcome: ReloadOutcome): void {
    // A reload already in flight may have started before this config change; retry once it settles.
    if (outcome === "skipped") scheduleSync();
  }

  const syncAgentGroup = (
    provider: string,
    snapshot: McpSnapshot,
    agents: readonly AgentSnapshot[],
  ): void => {
    for (const agent of agents) {
      const { stale, revision } = agentIsStale(snapshot, agent);
      if (!stale || !canReloadNow(agent)) continue;
      void reloadAgent(agent.id, provider, revision).then(retainIfSkipped);
    }
  };

  const listOpenAgents = async (): Promise<AgentSnapshot[]> => {
    const agents: AgentSnapshot[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_AGENT_PAGES; page += 1) {
      const result = await paseo.agents.list({
        filter: {
          statuses: ["idle", "error", "running", "initializing"],
          includeBackground: false,
          includeArchived: false,
          includeInternal: false,
        },
        page: cursor ? { limit: AGENT_PAGE_LIMIT, cursor } : { limit: AGENT_PAGE_LIMIT },
      });
      for (const entry of result.entries) {
        const agent = entry.agent;
        if (!agent.background && !agent.archivedAt) agents.push(agent);
      }
      if (!result.pageInfo.hasMore || !result.pageInfo.nextCursor) break;
      cursor = result.pageInfo.nextCursor;
    }
    return agents;
  };

  const syncOpenAgents = async (): Promise<void> => {
    let agents: AgentSnapshot[];
    try {
      agents = await listOpenAgents();
    } catch (error) {
      logError("Could not list agents to apply MCP config changes", error);
      return;
    }
    const byProvider = new Map<string, AgentSnapshot[]>();
    for (const agent of agents) {
      if (!isSupportedMcpProvider(agent.provider)) continue;
      const group = byProvider.get(agent.provider);
      if (group) group.push(agent);
      else byProvider.set(agent.provider, [agent]);
    }
    if (byProvider.size === 0) return;
    const snapshot = scan();
    for (const [provider, providerAgents] of byProvider) {
      syncAgentGroup(provider, snapshot, providerAgents);
      const waitingRunning = providerAgents.some(
        (agent) =>
          (agent.status === "running" || agent.status === "initializing") &&
          agentIsStale(snapshot, agent).stale,
      );
      if (!waitingRunning) options.acknowledge?.(provider);
    }
  };

  const syncAgentAfterTurn = async (agentId: string): Promise<void> => {
    if (disposed) return;
    try {
      const handle = paseo.agents.ref(agentId);
      await handle.refresh();
      const agent = handle.current();
      if (!agent || agent.status === "closed" || agent.background) return;
      if (!isSupportedMcpProvider(agent.provider)) return;
      if (!canReloadNow(agent)) return;
      const snapshot = scan();
      const { stale, revision } = agentIsStale(snapshot, agent);
      if (!stale) return;
      const outcome = await reloadAgent(agentId, agent.provider, revision);
      if (outcome === "reloaded" || outcome === "skipped") scheduleSync();
    } catch (error) {
      logError(`Could not apply the MCP config change to agent ${agentId} after its turn`, error);
    }
  };

  return {
    requestSync() {
      scheduleSync();
    },
    handleTurnEnded(agent) {
      if (disposed || agent.background) return;
      if (!isSupportedMcpProvider(agent.provider)) return;
      if (pendingTurnChecks.has(agent.id)) return;
      const timer = setTimeout(() => {
        pendingTurnChecks.delete(agent.id);
        void syncAgentAfterTurn(agent.id);
      }, TURN_SETTLE_DELAY_MS);
      pendingTurnChecks.set(agent.id, timer);
    },
    dispose() {
      disposed = true;
      if (syncTimer) {
        clearTimeout(syncTimer);
        syncTimer = null;
      }
      for (const timer of pendingTurnChecks.values()) clearTimeout(timer);
      pendingTurnChecks.clear();
    },
  };
}
