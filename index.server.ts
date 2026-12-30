import { promises as fs } from "node:fs";
import path from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { spawnProcess } from "@getpaseo/plugin/server";
import { fetchDeepSeekBalance } from "./server/deepseek";
import { McpRevisionTracker, scanMcpServers, setMcpServerEnabled, watchMcpConfigs } from "./server/mcp";
import { createMcpSyncRuntime } from "./server/mcp-sync";
import {
  deepseekBalanceRpc,
  mcpListRpc,
  mcpSetEnabledRpc,
  mcpWatchSubscription,
  revealInFileManagerRpc,
} from "./shared/contracts";
import { serverPreferences } from "./shared/preferences";

function normalizeForComparison(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** Opens a folder in the daemon machine's file manager; detached so the daemon does not wait. */
function openInFileManager(target: string): void {
  const options = { detached: true, stdio: "ignore" as const };
  if (process.platform === "win32") {
    const root = process.env.SystemRoot ?? "C:\\Windows";
    spawnProcess(path.join(root, "explorer.exe"), [target], options).unref();
  } else if (process.platform === "darwin") {
    spawnProcess("open", [target], options).unref();
  } else {
    spawnProcess("xdg-open", [target], options).unref();
  }
}

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(serverPreferences);
  const storageDir = server.dataDir;
  const mcpRevisions = new McpRevisionTracker(path.join(storageDir, "mcp-revisions.json"));
  const scan = () => scanMcpServers({ storageDir, revisions: mcpRevisions });
  const mcpSync = createMcpSyncRuntime({
    paseo: server.paseo,
    scan,
    acknowledge: (provider) => mcpRevisions.acknowledge(provider),
  });
  const mcpSubscribers = new Set<() => void>();
  const stopWatchingMcp = watchMcpConfigs(() => {
    for (const push of mcpSubscribers) void push();
    mcpSync.requestSync();
  });
  server.addHook("agent.turn.after", async ({ agent }) => {
    mcpSync.handleTurnEnded(agent);
  });
  // Catch up on changes made while the plugin or daemon was not running.
  mcpSync.requestSync();

  server.handle(deepseekBalanceRpc, async () => {
    const state = await settings.read();
    const values =
      state.status === "ready"
        ? state.values
        : { deepseekApiKey: "", deepseekBaseUrl: "https://api.deepseek.com" };
    const savedKey = values.deepseekApiKey.trim();
    const envKey = (process.env.DEEPSEEK_API_KEY ?? "").trim();
    const apiKey = savedKey || envKey;
    const source: "settings" | "env" | "none" = savedKey ? "settings" : envKey ? "env" : "none";
    if (!apiKey) {
      return {
        configured: false,
        source: "none" as const,
        isAvailable: null,
        balances: [],
        error: null,
      };
    }
    try {
      const result = await fetchDeepSeekBalance(apiKey, values.deepseekBaseUrl);
      return {
        configured: true,
        source,
        isAvailable: result.isAvailable,
        balances: result.balances,
        error: null,
      };
    } catch (error) {
      return {
        configured: true,
        source,
        isAvailable: null,
        balances: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  server.handle(mcpListRpc, async () => scan());

  server.handle(mcpSetEnabledRpc, async (input) => {
    setMcpServerEnabled(input.name, input.enabled, { storageDir });
    const snapshot = scan();
    mcpSync.requestSync();
    return snapshot;
  });

  server.handle(mcpWatchSubscription, async (_input, context) => {
    const push = async () => {
      if (context.signal.aborted) return;
      try {
        await context.push(scan());
      } catch {
        // The subscriber went away; cleanup runs from the abort signal.
      }
    };
    await push();
    mcpSubscribers.add(push);
    const remove = () => {
      mcpSubscribers.delete(push);
    };
    context.signal.addEventListener("abort", remove, { once: true });
    return remove;
  });

  server.handle(revealInFileManagerRpc, async (input, context) => {
    const target = path.resolve(input.path);
    try {
      // Only open directories that belong to a workspace on this host.
      const result = await context.paseo.workspaces.list({});
      const wanted = normalizeForComparison(target);
      const allowed = result.entries.some(
        (workspace) => normalizeForComparison(workspace.workspaceDirectory) === wanted,
      );
      if (!allowed) {
        return { ok: false, error: "只能打开 Paseo 工作区目录" };
      }
      const stat = await fs.stat(target);
      if (!stat.isDirectory()) {
        return { ok: false, error: "工作区目录不存在" };
      }
      openInFileManager(target);
      return { ok: true, error: null };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  return () => {
    stopWatchingMcp();
    mcpSync.dispose();
  };
}
