import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

export interface McpServerInfo {
  name: string;
  provider: string;
  enabled: boolean;
  transport: string;
  detail: string;
  sourcePath: string;
}

export interface McpFileStatus {
  path: string;
  exists: boolean;
  error: string | null;
}

export interface McpSnapshot {
  servers: McpServerInfo[];
  scannedAt: string;
  files: McpFileStatus[];
}

interface McpSource {
  provider: "omp" | "opencode" | "claude" | "codex" | "paseo";
  filePath: string;
}

const McpEntrySchema = z.object({
  command: z.union([z.string(), z.array(z.string())]).optional(),
  args: z.array(z.string()).optional(),
  url: z.string().optional(),
  type: z.string().optional(),
  enabled: z.boolean().optional(),
  disabled: z.boolean().optional(),
});
type McpEntry = z.infer<typeof McpEntrySchema>;

const OmpConfigSchema = z.object({
  mcpServers: z.record(z.string(), McpEntrySchema).optional(),
  disabledServers: z.array(z.string()).optional(),
});

const OpencodeConfigSchema = z.object({
  mcp: z.record(z.string(), McpEntrySchema).optional(),
});

const ClaudeConfigSchema = z.object({
  mcpServers: z
    .union([
      z.record(z.string(), McpEntrySchema),
      z.array(McpEntrySchema.extend({ name: z.string() })),
    ])
    .optional(),
  disabledMcpServers: z.array(z.string()).nullish(),
});

const PaseoConfigSchema = z.object({
  daemon: z
    .object({
      mcpServer: z
        .object({
          enabled: z.boolean().optional(),
          port: z.number().optional(),
        })
        .optional(),
    })
    .optional(),
});

function stripJsonc(text: string): string {
  let out = "";
  let inString = false;
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === "\\") {
        out += text[i + 1] ?? "";
        i += 1;
        continue;
      }
      if (ch === quote) inString = false;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = true;
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, "$1");
}

function redactArg(arg: string): string {
  return /(key|token|secret|password|auth|bearer)/i.test(arg) ? "<redacted>" : arg;
}

function stdioDetail(command: McpEntry["command"], args?: McpEntry["args"]): string {
  const commandText = Array.isArray(command)
    ? command.filter((part): part is string => typeof part === "string").join(" ")
    : typeof command === "string"
      ? command
      : "";
  if (!commandText) return "";
  const argText = Array.isArray(args)
    ? args.filter((part): part is string => typeof part === "string").map(redactArg)
    : [];
  return [commandText, ...argText].join(" ");
}

function toServerInfo(
  name: string,
  entry: McpEntry,
  provider: McpSource["provider"],
  sourcePath: string,
  disabledByList = false,
): McpServerInfo {
  const url = entry.url ?? null;
  return {
    name,
    provider,
    enabled: !disabledByList && entry.enabled !== false && entry.disabled !== true,
    transport: url || entry.type === "remote" ? "http" : "stdio",
    detail: url ?? stdioDetail(entry.command, entry.args),
    sourcePath,
  };
}

function parseOmp(raw: string, filePath: string): McpServerInfo[] {
  const config = OmpConfigSchema.parse(JSON.parse(raw));
  const disabled = new Set(config.disabledServers ?? []);
  return Object.entries(config.mcpServers ?? {}).map(([name, entry]) =>
    toServerInfo(name, entry, "omp", filePath, disabled.has(name)),
  );
}

function parseOpencode(raw: string, filePath: string): McpServerInfo[] {
  const config = OpencodeConfigSchema.parse(JSON.parse(stripJsonc(raw)));
  return Object.entries(config.mcp ?? {}).map(([name, entry]) =>
    toServerInfo(name, entry, "opencode", filePath),
  );
}

function parseClaude(raw: string, filePath: string): McpServerInfo[] {
  const config = ClaudeConfigSchema.parse(JSON.parse(raw));
  const servers = config.mcpServers;
  if (!servers) return [];
  const disabled = new Set(config.disabledMcpServers ?? []);
  if (Array.isArray(servers)) {
    return servers.map(({ name, ...entry }) =>
      toServerInfo(name, entry, "claude", filePath, disabled.has(name)),
    );
  }
  return Object.entries(servers).map(([name, entry]) =>
    toServerInfo(name, entry, "claude", filePath, disabled.has(name)),
  );
}

function parsePaseo(raw: string, filePath: string): McpServerInfo[] {
  const config = PaseoConfigSchema.parse(JSON.parse(raw));
  const server = config.daemon?.mcpServer;
  if (!server) return [];
  return [
    {
      name: "paseo",
      provider: "paseo",
      enabled: server.enabled === true,
      transport: "http",
      detail: typeof server.port === "number" ? `port ${server.port}` : "Paseo MCP server",
      sourcePath: filePath,
    },
  ];
}

function parseCodex(text: string, filePath: string): McpServerInfo[] {
  const servers: McpServerInfo[] = [];
  let current: { name: string; lines: string[] } | null = null;
  const flush = () => {
    if (!current) return;
    const body = current.lines.join("\n");
    const enabled = !/^\s*enabled\s*=\s*false\b/m.test(body);
    const url = /^\s*url\s*=\s*"([^"]+)"/m.exec(body)?.[1] ?? null;
    const command = /^\s*command\s*=\s*"([^"]+)"/m.exec(body)?.[1] ?? "";
    servers.push({
      name: current.name,
      provider: "codex",
      enabled,
      transport: url ? "http" : "stdio",
      detail: url ?? command,
      sourcePath: filePath,
    });
  };
  for (const line of text.split(/\r?\n/)) {
    const section = /^\s*\[mcp_servers\.([^\].]+)\]\s*$/.exec(line);
    if (section) {
      flush();
      current = { name: section[1].replace(/^"|"$/g, ""), lines: [] };
      continue;
    }
    if (/^\s*\[/.test(line)) {
      flush();
      current = null;
      continue;
    }
    if (current) current.lines.push(line);
  }
  flush();
  return servers;
}

function mcpSources(paseoHome: string): McpSource[] {
  const home = os.homedir();
  return [
    { provider: "omp", filePath: path.join(home, ".omp", "agent", "mcp.json") },
    { provider: "opencode", filePath: path.join(home, ".config", "opencode", "opencode.jsonc") },
    { provider: "opencode", filePath: path.join(home, ".config", "opencode", "opencode.json") },
    { provider: "claude", filePath: path.join(home, ".claude.json") },
    { provider: "codex", filePath: path.join(home, ".codex", "config.toml") },
    { provider: "paseo", filePath: path.join(paseoHome, "config.json") },
  ];
}

function readSource(source: McpSource): { servers: McpServerInfo[]; status: McpFileStatus } {
  const status: McpFileStatus = { path: source.filePath, exists: false, error: null };
  try {
    if (!fs.existsSync(source.filePath)) return { servers: [], status };
    status.exists = true;
    const raw = fs.readFileSync(source.filePath, "utf8");
    if (source.provider === "codex") {
      return { servers: parseCodex(raw, source.filePath), status };
    }
    if (source.provider === "omp") return { servers: parseOmp(raw, source.filePath), status };
    if (source.provider === "opencode") return { servers: parseOpencode(raw, source.filePath), status };
    if (source.provider === "claude") return { servers: parseClaude(raw, source.filePath), status };
    return { servers: parsePaseo(raw, source.filePath), status };
  } catch (error) {
    status.error = error instanceof Error ? error.message : String(error);
    return { servers: [], status };
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readJsonRecord(filePath: string, jsonc = false): Record<string, unknown> {
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed: unknown = JSON.parse(jsonc ? stripJsonc(raw) : raw);
  return z.record(z.string(), z.unknown()).parse(parsed);
}

function readRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  try {
    return z.record(z.string(), z.unknown()).parse(value);
  } catch {
    throw new Error(`${label} 配置格式无效`);
  }
}

function writeJsonFile(filePath: string, value: unknown): void {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function toggleListEntry(
  record: Record<string, unknown>,
  key: string,
  name: string,
  enabled: boolean,
): Record<string, unknown> {
  const current = z.array(z.string()).catch([]).parse(record[key]);
  const set = new Set(current);
  if (enabled) set.delete(name);
  else set.add(name);
  const next = Array.from(set);
  const result: Record<string, unknown> = { ...record };
  if (next.length > 0) result[key] = next;
  else delete result[key];
  return result;
}

function setOmpEnabled(name: string, enabled: boolean): void {
  const filePath = path.join(os.homedir(), ".omp", "agent", "mcp.json");
  const record = readJsonRecord(filePath);
  const servers = readRecord(record.mcpServers, "mcpServers");
  if (!(name in servers)) throw new Error(`未找到 MCP 服务 ${name}`);
  writeJsonFile(filePath, toggleListEntry(record, "disabledServers", name, enabled));
}

function setOpencodeEnabled(name: string, enabled: boolean): void {
  const dir = path.join(os.homedir(), ".config", "opencode");
  const jsonc = path.join(dir, "opencode.jsonc");
  const filePath = fs.existsSync(jsonc) ? jsonc : path.join(dir, "opencode.json");
  const record = readJsonRecord(filePath, filePath.endsWith(".jsonc"));
  const servers = readRecord(record.mcp, "mcp");
  const entry = servers[name];
  if (entry === undefined) throw new Error(`未找到 MCP 服务 ${name}`);
  servers[name] = { ...readRecord(entry, `mcp.${name}`), enabled };
  writeJsonFile(filePath, { ...record, mcp: servers });
}

function setClaudeEnabled(name: string, enabled: boolean): void {
  const filePath = path.join(os.homedir(), ".claude.json");
  const record = readJsonRecord(filePath);
  const rawServers = record.mcpServers;
  const hasServer = Array.isArray(rawServers)
    ? rawServers.some((item) => readRecord(item, "mcpServers").name === name)
    : name in readRecord(rawServers, "mcpServers");
  if (!hasServer) throw new Error(`未找到 MCP 服务 ${name}`);
  writeJsonFile(filePath, toggleListEntry(record, "disabledMcpServers", name, enabled));
}

function setCodexEnabled(name: string, enabled: boolean): void {
  const filePath = path.join(os.homedir(), ".codex", "config.toml");
  const text = fs.readFileSync(filePath, "utf8");
  const lines = text.split(/\r?\n/);
  const escaped = escapeRegExp(name);
  const headerRe = new RegExp(`^\\s*\\[mcp_servers\\.(?:"${escaped}"|${escaped})\\]\\s*$`);
  const start = lines.findIndex((line) => headerRe.test(line));
  if (start < 0) throw new Error(`未找到 MCP 服务 ${name}`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\s*\[/.test(lines[i])) {
      end = i;
      break;
    }
  }
  const enabledLine = `enabled = ${enabled ? "true" : "false"}`;
  let replaced = false;
  for (let i = start + 1; i < end; i += 1) {
    if (/^\s*enabled\s*=/.test(lines[i])) {
      lines[i] = enabledLine;
      replaced = true;
      break;
    }
  }
  if (!replaced) lines.splice(start + 1, 0, enabledLine);
  fs.writeFileSync(filePath, lines.join("\n"), "utf8");
}

function setPaseoEnabled(paseoHome: string, enabled: boolean): void {
  const filePath = path.join(paseoHome, "config.json");
  const record = readJsonRecord(filePath);
  const daemon = readRecord(record.daemon, "daemon");
  const mcpServer = readRecord(daemon.mcpServer, "daemon.mcpServer");
  writeJsonFile(filePath, {
    ...record,
    daemon: { ...daemon, mcpServer: { ...mcpServer, enabled } },
  });
}

export function setMcpServerEnabled(
  paseoHome: string,
  provider: string,
  name: string,
  enabled: boolean,
): void {
  if (provider === "omp") return setOmpEnabled(name, enabled);
  if (provider === "opencode") return setOpencodeEnabled(name, enabled);
  if (provider === "claude") return setClaudeEnabled(name, enabled);
  if (provider === "codex") return setCodexEnabled(name, enabled);
  if (provider === "paseo") return setPaseoEnabled(paseoHome, enabled);
  throw new Error(`不支持修改 ${provider} 的 MCP 配置`);
}

export function scanMcpServers(paseoHome: string): McpSnapshot {
  const servers: McpServerInfo[] = [];
  const files: McpFileStatus[] = [];
  for (const source of mcpSources(paseoHome)) {
    const result = readSource(source);
    // The optional opencode.json fallback only reports a file when it exists.
    if (source.provider === "opencode" && !result.status.exists) continue;
    servers.push(...result.servers);
    files.push(result.status);
  }
  return { servers, scannedAt: new Date().toISOString(), files };
}

export function watchMcpConfigs(paseoHome: string, onChange: () => void): () => void {
  const sources = mcpSources(paseoHome);
  const dirs = new Map<string, { watcher: fs.FSWatcher; names: Set<string> }>();
  let timer: NodeJS.Timeout | null = null;
  const schedule = () => {
    clearTimeout(timer ?? undefined);
    timer = setTimeout(() => {
      timer = null;
      onChange();
    }, 250);
  };
  for (const source of sources) {
    const dir = path.dirname(source.filePath);
    const existing = dirs.get(dir);
    if (existing) {
      existing.names.add(path.basename(source.filePath));
      continue;
    }
    if (!fs.existsSync(dir)) continue;
    try {
      const names = new Set([path.basename(source.filePath)]);
      const watcher = fs.watch(dir, (_event, filename) => {
        if (!filename) return;
        if (names.has(String(filename))) schedule();
      });
      watcher.on("error", () => {});
      dirs.set(dir, { watcher, names });
    } catch {
      // A missing or unwatchable directory simply means no hot reload for that source.
    }
  }
  return () => {
    clearTimeout(timer ?? undefined);
    for (const { watcher } of dirs.values()) watcher.close();
  };
}
