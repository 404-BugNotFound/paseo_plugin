import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const uiPreferences = defineSettings({
  id: "ui",
  scope: "device",
  version: 1,
  schema: z.object({
    autoSelected: z.boolean().default(false),
    includeArchived: z.boolean().default(false),
    defaultExplorer: z.boolean().default(true),
    sort: z.enum(["lastPrompt", "created", "status", "statusChange"]).default("lastPrompt"),
    grouping: z.enum(["project", "status", "none"]).default("project"),
    showBackground: z.boolean().default(false),
    projectFilters: z.array(z.string()).default([]),
    labelFilters: z.array(z.string()).default([]),
    overviewCards: z
      .object({
        overview: z.boolean().default(true),
        usage: z.boolean().default(true),
        subagents: z.boolean().default(true),
        todos: z.boolean().default(true),
        mcp: z.boolean().default(true),
      })
      .default({
        overview: true,
        usage: true,
        subagents: true,
        todos: true,
        mcp: true,
      }),
  }),
});

export const serverPreferences = defineSettings({
  id: "server",
  scope: "host",
  version: 1,
  schema: z.object({
    deepseekApiKey: z.string().default(""),
    deepseekBaseUrl: z.string().default("https://api.deepseek.com"),
  }),
});

export type UiPreferences = z.infer<typeof uiPreferences.schema>;
export const defaultUiPreferences: UiPreferences = uiPreferences.schema.parse({});
export type ServerPreferences = z.infer<typeof serverPreferences.schema>;
