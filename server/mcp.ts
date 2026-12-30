import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

/** One MCP server in the plugin's global (all-provider) list. */
export interface McpServerSummary {
  name: string;
  /** True when at least one provider that defines this server has it enabled. */
  enabled: boolean;
  /** Providers whose config defines this server. */
  providers: string[];
}

export interface McpFileStatus {
  provider: string;
  path: string;
  exists: boolean;
  error: string | null;
}

export interface McpSnapshot {
  servers: McpServerSummary[];
  scannedAt: string;
  files: McpFileStatus[];
  /** Providers this plugin knows how to scan and toggle. */
  supportedProviders: string[];
  /** Fingerprint of the effective MCP server set per provider. */
  revisions: Record<string, string>;
  /** When a revision last changed, if observed by this plugin. */
  changedAt: Record<string, number | null>;
  /** Server names whose enabled state changed recently and still await running sessions. */
  pendingChanges: Record<string, string[]>;
}

interface ProviderServer {
  name: string;
  provider: string;
  enabled: boolean;
  transport: string;
  detail: string;
  sourcePath: string;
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

const ClaudeConfigSchema = z.object({
  mcpServers: z
    .union([
      z.record(z.string(), McpEntrySchema),
      z.array(McpEntrySchema.extend({ name: z.string() })),
    ])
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

function toProviderServer(
  name: string,
  entry: McpEntry,
  provider: string,
  sourcePath: string,
  disabledByList = false,
): ProviderServer {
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  try {
    return z.record(z.string(), z.unknown()).parse(value);
  } catch {
    throw new Error(`${label} 配置格式无效`);
  }
}

function readJsonRecord(filePath: string, jsonc = false): Record<string, unknown> {
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed: unknown = JSON.parse(jsonc ? stripJsonc(raw) : raw);
  return z.record(z.string(), z.unknown()).parse(parsed);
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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ---------------------------------------------------------------------------
// Provider adapters. One adapter per agent provider that stores MCP servers in
// its own config file. Unknown providers are reported as unsupported instead of
// pretending they have no servers.
// ---------------------------------------------------------------------------

interface McpContext {
  /** The plugin's own data directory; the Claude adapter keeps disabled servers there. */
  storageDir: string;
}

interface McpProviderAdapter {
  id: string;
  /** Candidate config files in priority order; the first existing file wins. */
  files(): string[];
  parse(input: { raw: string; filePath: string; context: McpContext }): ProviderServer[];
  /** Fingerprint of the provider's MCP settings; changes when a session needs a reload. */
  fingerprint?(input: { raw: string; filePath: string; context: McpContext }): string;
  /** Returns true when this provider defines `name` and its setting was updated. */
  setEnabled(input: { name: string; enabled: boolean; context: McpContext }): boolean;
}

function ompConfigPath(): string {
  return path.join(os.homedir(), ".omp", "agent", "mcp.json");
}

function opencodeConfigCandidates(): string[] {
  const dir = path.join(os.homedir(), ".config", "opencode");
  return [path.join(dir, "opencode.jsonc"), path.join(dir, "opencode.json")];
}

function claudeConfigPath(): string {
  return path.join(os.homedir(), ".claude.json");
}

function codexConfigPath(): string {
  return path.join(os.homedir(), ".codex", "config.toml");
}

function effectiveConfigFile(adapter: McpProviderAdapter): string {
  const candidates = adapter.files();
  return candidates.find((filePath) => fs.existsSync(filePath)) ?? candidates[0] ?? "";
}

function digest(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 16);
}

// --- omp -------------------------------------------------------------------

function parseOmp(raw: string, filePath: string): ProviderServer[] {
  const config = OmpConfigSchema.parse(JSON.parse(raw));
  const disabled = new Set(config.disabledServers ?? []);
  return Object.entries(config.mcpServers ?? {}).map(([name, entry]) =>
    toProviderServer(name, entry, "omp", filePath, disabled.has(name)),
  );
}

function ompFingerprint(raw: string): string {
  return digest(JSON.stringify(JSON.parse(raw)));
}

function setOmpEnabled(name: string, enabled: boolean): boolean {
  const filePath = ompConfigPath();
  if (!fs.existsSync(filePath)) return false;
  const record = readJsonRecord(filePath);
  const servers = readRecord(record.mcpServers, "mcpServers");
  if (!(name in servers)) return false;
  writeJsonFile(filePath, toggleListEntry(record, "disabledServers", name, enabled));
  return true;
}

// --- opencode --------------------------------------------------------------
// Older configs keep servers directly under `mcp` with an `enabled` flag.
// The newer schema nests them under `mcp.servers` and disables with `disabled`.

interface OpencodeMcpView {
  version: 1 | 2;
  servers: Record<string, unknown>;
}

function opencodeMcpView(mcp: Record<string, unknown>): OpencodeMcpView {
  const keys = Object.keys(mcp);
  const looksV2 =
    keys.every((key) => key === "servers" || key === "timeout") &&
    (mcp.servers === undefined || isRecord(mcp.servers));
  if (looksV2) {
    return { version: 2, servers: isRecord(mcp.servers) ? mcp.servers : {} };
  }
  const servers: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(mcp)) {
    if (key === "timeout" || !isRecord(value)) continue;
    servers[key] = value;
  }
  return { version: 1, servers };
}

function toOpencodeV2Server(name: string, entry: McpEntry, filePath: string): ProviderServer {
  const remote = entry.type === "remote" || entry.url !== undefined;
  return {
    name,
    provider: "opencode",
    enabled: entry.disabled !== true,
    transport: remote ? "http" : "stdio",
    detail: remote ? (entry.url ?? "") : stdioDetail(entry.command),
    sourcePath: filePath,
  };
}

function parseOpencode(raw: string, filePath: string): ProviderServer[] {
  const parsed: unknown = JSON.parse(stripJsonc(raw));
  if (!isRecord(parsed) || !isRecord(parsed.mcp)) return [];
  const view = opencodeMcpView(parsed.mcp);
  return Object.entries(view.servers).map(([name, value]) => {
    const entry = McpEntrySchema.parse(value);
    if (view.version === 2) return toOpencodeV2Server(name, entry, filePath);
    return toProviderServer(name, entry, "opencode", filePath);
  });
}

function opencodeFingerprint(raw: string): string {
  const parsed: unknown = JSON.parse(stripJsonc(raw));
  return digest(JSON.stringify(isRecord(parsed) ? (parsed.mcp ?? null) : null));
}

function setOpencodeEnabled(name: string, enabled: boolean): boolean {
  const filePath = opencodeConfigCandidates().find((candidate) => fs.existsSync(candidate));
  if (!filePath) return false;
  const record = readJsonRecord(filePath, filePath.endsWith(".jsonc"));
  const mcp = readRecord(record.mcp, "mcp");
  const view = opencodeMcpView(mcp);
  const entry = view.servers[name];
  if (entry === undefined) return false;
  if (view.version === 2) {
    const next = { ...readRecord(entry, `mcp.servers.${name}`), disabled: !enabled };
    writeJsonFile(filePath, { ...record, mcp: { ...mcp, servers: { ...view.servers, [name]: next } } });
    return true;
  }
  const next = { ...readRecord(entry, `mcp.${name}`) };
  if (typeof next.disabled === "boolean" && typeof next.enabled !== "boolean") {
    next.disabled = !enabled;
  } else {
    next.enabled = enabled;
    if (typeof next.disabled === "boolean") next.disabled = !enabled;
  }
  writeJsonFile(filePath, { ...record, mcp: { ...mcp, [name]: next } });
  return true;
}

// --- claude ----------------------------------------------------------------
// The switch is global: disabling removes the server from ~/.claude.json's
// top-level mcpServers and keeps its entry in the plugin data directory
// (claude-mcp-stash.json); enabling restores it and clears any per-project
// disabledMcpServers entries so every project sees the same global state.

function claudeStashPath(storageDir: string): string {
  return path.join(storageDir, "claude-mcp-stash.json");
}

function readClaudeStash(storageDir: string): Record<string, unknown> {
  try {
    const filePath = claudeStashPath(storageDir);
    if (!fs.existsSync(filePath)) return {};
    const raw: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return isRecord(raw) ? raw : {};
  } catch {
    return {};
  }
}

function writeClaudeStash(storageDir: string, stash: Record<string, unknown>): void {
  const filePath = claudeStashPath(storageDir);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(stash, null, 2)}\n`, "utf8");
}

function parseClaude(raw: string, filePath: string, storageDir: string): ProviderServer[] {
  const config = ClaudeConfigSchema.parse(JSON.parse(raw));
  const servers: ProviderServer[] = [];
  const active = new Set<string>();
  const mcpServers = config.mcpServers;
  if (Array.isArray(mcpServers)) {
    for (const { name, ...entry } of mcpServers) {
      active.add(name);
      servers.push(toProviderServer(name, entry, "claude", filePath));
    }
  } else if (mcpServers) {
    for (const [name, entry] of Object.entries(mcpServers)) {
      active.add(name);
      servers.push(toProviderServer(name, entry, "claude", filePath));
    }
  }
  const stash = readClaudeStash(storageDir);
  for (const [name, payload] of Object.entries(stash)) {
    if (active.has(name)) continue;
    const parsed = McpEntrySchema.safeParse(payload);
    if (!parsed.success) continue;
    servers.push(toProviderServer(name, parsed.data, "claude", filePath, true));
  }
  return servers;
}

function claudeFingerprint(raw: string, storageDir: string): string {
  const parsed: unknown = JSON.parse(raw);
  const record = isRecord(parsed) ? parsed : {};
  const projectsRaw = isRecord(record.projects) ? record.projects : {};
  const projectDisables: Array<[string, string[]]> = [];
  for (const [key, value] of Object.entries(projectsRaw)) {
    if (!isRecord(value) || !Array.isArray(value.disabledMcpServers)) continue;
    const disabled = value.disabledMcpServers.filter((entry): entry is string => typeof entry === "string");
    if (disabled.length > 0) projectDisables.push([key, [...disabled].sort()]);
  }
  projectDisables.sort(([left], [right]) => left.localeCompare(right));
  const stashNames = Object.keys(readClaudeStash(storageDir)).sort();
  return digest(
    JSON.stringify({
      mcpServers: record.mcpServers ?? null,
      projects: Object.fromEntries(projectDisables),
      stash: stashNames,
    }),
  );
}

function removeClaudeProjectDisables(record: Record<string, unknown>, name: string): void {
  const projects = record.projects;
  if (!isRecord(projects)) return;
  for (const [key, value] of Object.entries(projects)) {
    if (!isRecord(value) || !Array.isArray(value.disabledMcpServers)) continue;
    const next = value.disabledMcpServers.filter((entry) => entry !== name);
    if (next.length === value.disabledMcpServers.length) continue;
    const project = { ...value };
    if (next.length > 0) project.disabledMcpServers = next;
    else delete project.disabledMcpServers;
    projects[key] = project;
  }
}

function setClaudeEnabled(name: string, enabled: boolean, storageDir: string): boolean {
  const filePath = claudeConfigPath();
  if (!fs.existsSync(filePath)) return false;
  const record = readJsonRecord(filePath);
  const rawServers = record.mcpServers;
  const stash = readClaudeStash(storageDir);
  const isArray = Array.isArray(rawServers);
  const activeRecord = isArray ? {} : readRecord(rawServers, "mcpServers");
  const activeIndex = isArray
    ? (rawServers as unknown[]).findIndex((item) => isRecord(item) && item.name === name)
    : -1;
  const hasActive = isArray ? activeIndex >= 0 : name in activeRecord;
  if (enabled) {
    if (!hasActive) {
      if (!(name in stash)) return false;
      const payload = stash[name];
      if (isArray) {
        const item = isRecord(payload) ? { ...payload, name } : { name };
        (rawServers as unknown[]).push(item);
      } else {
        record.mcpServers = { ...activeRecord, [name]: payload };
      }
      delete stash[name];
      writeClaudeStash(storageDir, stash);
    } else if (name in stash) {
      delete stash[name];
      writeClaudeStash(storageDir, stash);
    }
    removeClaudeProjectDisables(record, name);
    writeJsonFile(filePath, record);
    return true;
  }
  if (!hasActive) return name in stash;
  let removed: unknown;
  if (isArray) {
    const list = rawServers as unknown[];
    const item = list[activeIndex];
    removed = isRecord(item)
      ? (() => {
          const { name: _ignored, ...payload } = item;
          return payload;
        })()
      : {};
    list.splice(activeIndex, 1);
  } else {
    removed = activeRecord[name];
    const next = { ...activeRecord };
    delete next[name];
    record.mcpServers = next;
  }
  stash[name] = removed;
  writeClaudeStash(storageDir, stash);
  writeJsonFile(filePath, record);
  return true;
}

// --- codex -----------------------------------------------------------------

function parseCodex(text: string, filePath: string): ProviderServer[] {
  const servers: ProviderServer[] = [];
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

function codexFingerprint(raw: string): string {
  const picked: string[] = [];
  let inMcp = false;
  for (const line of raw.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) inMcp = /^\s*\[mcp_servers\./.test(line);
    if (inMcp) picked.push(line.trim());
  }
  return digest(picked.join("\n"));
}

function setCodexEnabled(name: string, enabled: boolean): boolean {
  const filePath = codexConfigPath();
  if (!fs.existsSync(filePath)) return false;
  const text = fs.readFileSync(filePath, "utf8");
  const lines = text.split(/\r?\n/);
  const escaped = escapeRegExp(name);
  const headerRe = new RegExp(`^\\s*\\[mcp_servers\\.(?:"${escaped}"|${escaped})\\]\\s*$`);
  const start = lines.findIndex((line) => headerRe.test(line));
  if (start < 0) return false;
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
  return true;
}

const providerAdapters: Record<string, McpProviderAdapter> = {
  omp: {
    id: "omp",
    files: () => [ompConfigPath()],
    parse: ({ raw, filePath }) => parseOmp(raw, filePath),
    fingerprint: ({ raw }) => ompFingerprint(raw),
    setEnabled: ({ name, enabled }) => setOmpEnabled(name, enabled),
  },
  opencode: {
    id: "opencode",
    files: () => opencodeConfigCandidates(),
    parse: ({ raw, filePath }) => parseOpencode(raw, filePath),
    fingerprint: ({ raw }) => opencodeFingerprint(raw),
    setEnabled: ({ name, enabled }) => setOpencodeEnabled(name, enabled),
  },
  claude: {
    id: "claude",
    files: () => [claudeConfigPath()],
    parse: ({ raw, filePath, context }) => parseClaude(raw, filePath, context.storageDir),
    fingerprint: ({ raw, context }) => claudeFingerprint(raw, context.storageDir),
    setEnabled: ({ name, enabled, context }) => setClaudeEnabled(name, enabled, context.storageDir),
  },
  codex: {
    id: "codex",
    files: () => [codexConfigPath()],
    parse: ({ raw, filePath }) => parseCodex(raw, filePath),
    fingerprint: ({ raw }) => codexFingerprint(raw),
    setEnabled: ({ name, enabled }) => setCodexEnabled(name, enabled),
  },
};

export function isSupportedMcpProvider(provider: string): boolean {
  return Object.prototype.hasOwnProperty.call(providerAdapters, provider);
}

// ---------------------------------------------------------------------------
// Revision tracking
// ---------------------------------------------------------------------------

interface McpRevisionRecord {
  revision: string;
  changedAt: number | null;
  /** Enabled state of every server of this provider at `revision`. */
  servers?: Record<string, boolean>;
  /** Server names whose enabled state changed and may still await running sessions. */
  pending?: string[];
}

/**
 * Remembers the last observed effective-config revision per provider in the
 * plugin data directory, so the plugin can tell which open sessions were
 * created after a change and which still need a reload.
 */
export class McpRevisionTracker {
  private readonly filePath: string;
  private records: Record<string, McpRevisionRecord> | null = null;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  private load(): Record<string, McpRevisionRecord> {
    if (this.records) return this.records;
    this.records = {};
    try {
      const raw: unknown = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      const parsed = z
        .record(
          z.string(),
          z.object({
            revision: z.string(),
            changedAt: z.number().nullable(),
            servers: z.record(z.string(), z.boolean()).optional(),
            pending: z.array(z.string()).optional(),
          }),
        )
        .safeParse(raw);
      if (parsed.success) this.records = { ...parsed.data };
    } catch {
      // First run or an unreadable file: start with no history.
    }
    return this.records;
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, `${JSON.stringify(this.records ?? {}, null, 2)}\n`, "utf8");
    } catch {
      // Revision history is best-effort; losing it only drops the "changed at" hint.
    }
  }

  /**
   * Records `revision` (and the enabled state of each server) for `key`.
   * Returns when the revision last changed and which servers' enabled state
   * changed since they were last acknowledged.
   */
  observe(
    key: string,
    revision: string,
    servers: Record<string, boolean>,
    now = Date.now(),
  ): { changedAt: number | null; pending: string[] } {
    const records = this.load();
    const existing = records[key];
    if (!existing) {
      records[key] = { revision, changedAt: null, servers, pending: [] };
      this.save();
      return { changedAt: null, pending: [] };
    }
    if (existing.revision !== revision) {
      const pending = new Set(existing.pending ?? []);
      if (existing.servers) {
        const names = new Set([...Object.keys(existing.servers), ...Object.keys(servers)]);
        for (const name of names) {
          if (Boolean(existing.servers[name]) !== Boolean(servers[name])) pending.add(name);
        }
      }
      existing.revision = revision;
      existing.changedAt = now;
      existing.servers = servers;
      existing.pending = [...pending];
      this.save();
    } else if (!existing.servers) {
      existing.servers = servers;
      this.save();
    }
    return { changedAt: existing.changedAt, pending: existing.pending ?? [] };
  }

  /** Clears pending server names for `key` once no running session awaits them. */
  acknowledge(key: string): void {
    const records = this.load();
    const existing = records[key];
    if (!existing || !existing.pending || existing.pending.length === 0) return;
    existing.pending = [];
    this.save();
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface ScanMcpOptions {
  storageDir: string;
  revisions?: McpRevisionTracker;
}

export function scanMcpServers(options: ScanMcpOptions): McpSnapshot {
  const context: McpContext = { storageDir: options.storageDir };
  const adapters = Object.values(providerAdapters);
  const providerServers: ProviderServer[] = [];
  const files: McpFileStatus[] = [];
  const revisions: Record<string, string> = {};
  const changedAt: Record<string, number | null> = {};
  const pendingChanges: Record<string, string[]> = {};
  for (const adapter of adapters) {
    const filePath = effectiveConfigFile(adapter);
    const status: McpFileStatus = { provider: adapter.id, path: filePath, exists: false, error: null };
    let adapterServers: ProviderServer[] = [];
    let revisionSource = "";
    if (filePath) {
      try {
        if (fs.existsSync(filePath)) {
          status.exists = true;
          const raw = fs.readFileSync(filePath, "utf8");
          adapterServers = adapter.parse({ raw, filePath, context });
          revisionSource = adapter.fingerprint
            ? adapter.fingerprint({ raw, filePath, context })
            : digest(raw);
        }
      } catch (error) {
        status.error = error instanceof Error ? error.message : String(error);
        adapterServers = [];
        revisionSource = "";
      }
    }
    providerServers.push(...adapterServers);
    files.push(status);
    const revision = revisionSource || digest("");
    revisions[adapter.id] = revision;
    const enabledByName: Record<string, boolean> = {};
    for (const server of adapterServers) enabledByName[server.name] = server.enabled;
    const observed = options.revisions?.observe(adapter.id, revision, enabledByName);
    changedAt[adapter.id] = observed?.changedAt ?? null;
    pendingChanges[adapter.id] = observed?.pending ?? [];
  }
  const merged = new Map<string, McpServerSummary>();
  for (const server of providerServers) {
    let summary = merged.get(server.name);
    if (!summary) {
      summary = { name: server.name, enabled: false, providers: [] };
      merged.set(server.name, summary);
    }
    summary.providers.push(server.provider);
    if (server.enabled) summary.enabled = true;
  }
  return {
    servers: [...merged.values()],
    scannedAt: new Date().toISOString(),
    files,
    supportedProviders: adapters.map((adapter) => adapter.id),
    revisions,
    changedAt,
    pendingChanges,
  };
}

export function setMcpServerEnabled(
  name: string,
  enabled: boolean,
  options: { storageDir: string },
): void {
  const context: McpContext = { storageDir: options.storageDir };
  const errors: string[] = [];
  let applied = false;
  for (const adapter of Object.values(providerAdapters)) {
    try {
      if (adapter.setEnabled({ name, enabled, context })) applied = true;
    } catch (error) {
      errors.push(`${adapter.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (errors.length > 0) throw new Error(errors.join("；"));
  if (!applied) throw new Error(`未找到 MCP 服务 ${name}`);
}

export function watchMcpConfigs(onChange: () => void): () => void {
  const dirs = new Map<string, { watcher: fs.FSWatcher; names: Set<string> }>();
  let timer: NodeJS.Timeout | null = null;
  const schedule = () => {
    clearTimeout(timer ?? undefined);
    timer = setTimeout(() => {
      timer = null;
      onChange();
    }, 250);
  };
  for (const adapter of Object.values(providerAdapters)) {
    for (const filePath of adapter.files()) {
      const dir = path.dirname(filePath);
      const name = path.basename(filePath);
      const existing = dirs.get(dir);
      if (existing) {
        existing.names.add(name);
        continue;
      }
      if (!fs.existsSync(dir)) continue;
      try {
        const names = new Set([name]);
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
  }
  return () => {
    clearTimeout(timer ?? undefined);
    for (const { watcher } of dirs.values()) watcher.close();
  };
}
