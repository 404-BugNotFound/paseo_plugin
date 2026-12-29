import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const deepseekBalanceRpc = defineRpc({
  name: "deepseek.balance",
  permissions: ["workspace.read"],
  input: z.object({}),
  output: z.object({
    configured: z.boolean(),
    source: z.enum(["settings", "env", "none"]),
    isAvailable: z.boolean().nullable(),
    balances: z.array(
      z.object({
        currency: z.string(),
        totalBalance: z.string(),
        grantedBalance: z.string(),
        toppedUpBalance: z.string(),
      }),
    ),
    error: z.string().nullable(),
  }),
});

export const mcpServerSchema = z.object({
  name: z.string(),
  provider: z.string(),
  enabled: z.boolean(),
  transport: z.string(),
  detail: z.string(),
  sourcePath: z.string(),
});

export const mcpSnapshotSchema = z.object({
  servers: z.array(mcpServerSchema),
  scannedAt: z.string(),
  files: z.array(
    z.object({
      path: z.string(),
      exists: z.boolean(),
      error: z.string().nullable(),
    }),
  ),
});

export type McpServer = z.infer<typeof mcpServerSchema>;
export type McpSnapshot = z.infer<typeof mcpSnapshotSchema>;

export const mcpListRpc = defineRpc({
  name: "mcp.list",
  permissions: ["workspace.read"],
  input: z.object({}),
  output: mcpSnapshotSchema,
});

export const mcpSetEnabledRpc = defineRpc({
  name: "mcp.set-enabled",
  permissions: ["workspace.write"],
  input: z.object({
    provider: z.string(),
    name: z.string(),
    enabled: z.boolean(),
  }),
  output: mcpSnapshotSchema,
});

export const mcpWatchSubscription = defineSubscription({
  name: "mcp.watch",
  permissions: ["workspace.read"],
  input: z.object({}),
  event: mcpSnapshotSchema,
});

export const revealInFileManagerRpc = defineRpc({
  name: "workspace.reveal-in-file-manager",
  permissions: ["workspace.read"],
  input: z.object({ path: z.string().min(1) }),
  output: z.object({
    ok: z.boolean(),
    error: z.string().nullable(),
  }),
});
