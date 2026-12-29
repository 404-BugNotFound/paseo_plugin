import type { AgentRef, PluginPaseoApi, WorkspaceRef } from "@getpaseo/plugin/client";
import { makeAgentRef, makeWorkspaceRef } from "./refs";
import { matchesQueryLocally, snippetSegments, type TextSegment } from "./text";

type AgentListResult = Awaited<ReturnType<PluginPaseoApi["agents"]["list"]>>;
type AgentSnapshot = AgentListResult["entries"][number]["agent"];
type WorkspaceSnapshot = Awaited<ReturnType<PluginPaseoApi["workspaces"]["list"]>>["entries"][number];
type AgentHandle = ReturnType<PluginPaseoApi["agents"]["ref"]>;
type TimelineSearchLocation = Awaited<
  ReturnType<AgentHandle["timeline"]["search"]>
>["locations"][number];
type TimelineEntry = Awaited<ReturnType<AgentHandle["timeline"]["refetch"]>>["entries"][number];

const MAX_SNIPPET_GROUPS = 12;
const MAX_SNIPPETS_PER_GROUP = 3;
const SEARCH_CONCURRENCY = 6;

export interface SearchResults {
  query: string;
  hostId: string;
  workspaces: WorkspaceHit[];
  agents: AgentHit[];
  conversations: ConversationHit[];
  searchedAgents: number;
  failedAgents: number;
}

export interface WorkspaceHit {
  ref: WorkspaceRef;
  title: string;
  subtitle: string | null;
  archived: boolean;
}

export interface AgentHit {
  ref: AgentRef;
  title: string;
  subtitle: string | null;
  archived: boolean;
}

export interface ConversationHit {
  ref: AgentRef;
  agentId: string;
  title: string;
  subtitle: string | null;
  archived: boolean;
  totalMatches: number;
  snippets: SnippetHit[];
}

export interface SnippetHit {
  seq: number;
  role: "user" | "assistant";
  count: number;
  messageId: string | null;
  promptSeq: number | null;
  segments: TextSegment[];
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

async function listAllAgents(
  paseo: PluginPaseoApi,
  includeArchived: boolean,
): Promise<AgentSnapshot[]> {
  const agents: AgentSnapshot[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const result = await paseo.agents.list({
      filter: { includeBackground: false, includeArchived },
      page: { limit: 200, ...(cursor ? { cursor } : {}) },
    });
    for (const entry of result.entries) agents.push(entry.agent);
    const next = result.pageInfo.nextCursor ?? null;
    if (!next || next === cursor) break;
    cursor = next;
  }
  return agents;
}

async function listAllWorkspaces(paseo: PluginPaseoApi): Promise<WorkspaceSnapshot[]> {
  const workspaces: WorkspaceSnapshot[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const result = await paseo.workspaces.list({
      includeBackground: true,
      page: { limit: 200, ...(cursor ? { cursor } : {}) },
    });
    workspaces.push(...result.entries);
    const next = result.pageInfo.nextCursor ?? null;
    if (!next || next === cursor) break;
    cursor = next;
  }
  return workspaces;
}

async function searchAgentTimeline(
  paseo: PluginPaseoApi,
  agentId: string,
  query: string,
): Promise<{ epoch: string; locations: TimelineSearchLocation[] } | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await paseo.agents.ref(agentId).timeline.search(query, { timeoutMs: 20000 });
      return { epoch: result.epoch, locations: [...result.locations] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt === 0 && /history changed/i.test(message)) continue;
      return null;
    }
  }
  return null;
}

function entryMessageInfo(entry: TimelineEntry): { text: string | null; messageId: string | null } {
  const item = entry.item;
  if (item.type !== "user_message" && item.type !== "assistant_message") {
    return { text: null, messageId: null };
  }
  return {
    text: typeof item.text === "string" ? item.text : null,
    messageId: "messageId" in item && typeof item.messageId === "string" ? item.messageId : null,
  };
}

function nearestPromptSeq(prompts: readonly number[], seq: number): number | null {
  let low = 0;
  let high = prompts.length - 1;
  let best: number | null = null;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (prompts[mid] <= seq) {
      best = prompts[mid];
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

function recencyMs(agent: AgentSnapshot): number {
  const raw = agent.lastUserMessageAt ?? agent.updatedAt ?? agent.createdAt;
  const parsed = raw ? Date.parse(raw) : 0;
  return Number.isNaN(parsed) ? 0 : parsed;
}

interface MatchedAgent {
  agent: AgentSnapshot;
  epoch: string;
  locations: TimelineSearchLocation[];
  totalMatches: number;
}

export async function searchHost(
  paseo: PluginPaseoApi,
  rawQuery: string,
  includeArchived: boolean,
  signal?: AbortSignal,
): Promise<SearchResults> {
  const query = rawQuery.trim();
  if (!query) {
    return {
      query,
      hostId: "",
      workspaces: [],
      agents: [],
      conversations: [],
      searchedAgents: 0,
      failedAgents: 0,
    };
  }

  const directory = await paseo.hosts.list();
  const hostId = directory.self.serverId;
  if (signal?.aborted) throw new Error("Search aborted");

  const [workspaceSearch, agentSearch, allWorkspaces, archivedWorkspaces, allAgents] =
    await Promise.all([
      paseo.workspaces.list({ filter: { query }, page: { limit: 30 } }),
      paseo.agents.list({
        filter: { query, includeArchived, includeBackground: false },
        page: { limit: 50 },
      }),
      listAllWorkspaces(paseo),
      includeArchived ? paseo.workspaces.listArchived({ limit: 200 }) : Promise.resolve(null),
      listAllAgents(paseo, includeArchived),
    ]);

  const workspaceNames = new Map<
    string,
    { title: string; branch: string | null; archived: boolean }
  >();
  for (const workspace of allWorkspaces) {
    workspaceNames.set(workspace.id, {
      title: workspace.title ?? workspace.name,
      branch: workspace.branch ?? null,
      archived: false,
    });
  }
  for (const workspace of archivedWorkspaces?.workspaces ?? []) {
    if (workspaceNames.has(workspace.workspaceId)) continue;
    workspaceNames.set(workspace.workspaceId, {
      title: workspace.name,
      branch: workspace.branch ?? null,
      archived: true,
    });
  }

  const workspaceHits: WorkspaceHit[] = workspaceSearch.entries.map((workspace) => ({
    ref: makeWorkspaceRef(hostId, workspace.id),
    title: workspace.title ?? workspace.name,
    subtitle: [workspace.projectDisplayName, workspace.branch].filter(Boolean).join(" · ") || null,
    archived: false,
  }));
  if (includeArchived) {
    for (const workspace of archivedWorkspaces?.workspaces ?? []) {
      if (!matchesQueryLocally(query, [workspace.name, workspace.projectName, workspace.branch])) {
        continue;
      }
      workspaceHits.push({
        ref: makeWorkspaceRef(hostId, workspace.workspaceId),
        title: workspace.name,
        subtitle: ["已归档", workspace.projectName, workspace.branch].filter(Boolean).join(" · "),
        archived: true,
      });
    }
  }

  const agentHits: AgentHit[] = agentSearch.entries.map((entry) => {
    const agent = entry.agent;
    const workspace = agent.workspaceId ? workspaceNames.get(agent.workspaceId) : undefined;
    const subtitle = [
      entry.project?.workspaceName ?? workspace?.title ?? null,
      agent.provider,
      agent.model,
    ]
      .filter(Boolean)
      .join(" · ");
    return {
      ref: makeAgentRef(hostId, agent.id),
      title: agent.title ?? agent.provider,
      subtitle: subtitle || null,
      archived: Boolean(agent.archivedAt),
    };
  });

  const outcomes = await mapWithConcurrency(allAgents, SEARCH_CONCURRENCY, async (agent) => {
    if (signal?.aborted) return { agent, match: null };
    const match = await searchAgentTimeline(paseo, agent.id, query);
    return { agent, match };
  });

  const matched: MatchedAgent[] = outcomes
    .filter(
      (outcome): outcome is { agent: AgentSnapshot; match: NonNullable<typeof outcome.match> } =>
        outcome.match !== null && outcome.match.locations.length > 0,
    )
    .map(({ agent, match }) => ({
      agent,
      epoch: match.epoch,
      locations: match.locations,
      totalMatches: match.locations.reduce((sum, location) => sum + (location.count ?? 1), 0),
    }))
    .sort((a, b) => b.totalMatches - a.totalMatches || recencyMs(b.agent) - recencyMs(a.agent));

  const snippetGroups = matched.slice(0, MAX_SNIPPET_GROUPS);
  const promptSeqsByGroup = await mapWithConcurrency(
    snippetGroups,
    SEARCH_CONCURRENCY,
    async (group) => {
      try {
        const result = await paseo.agents
          .ref(group.agent.id)
          .timeline.listPrompts({ timeoutMs: 20000 });
        return result.prompts.map((prompt) => prompt.seq).sort((a, b) => a - b);
      } catch {
        return [] as number[];
      }
    },
  );

  interface SnippetTask {
    groupIndex: number;
    agentId: string;
    epoch: string;
    location: TimelineSearchLocation;
  }
  const tasks: SnippetTask[] = [];
  snippetGroups.forEach((group, groupIndex) => {
    group.locations.slice(0, MAX_SNIPPETS_PER_GROUP).forEach((location) => {
      tasks.push({ groupIndex, agentId: group.agent.id, epoch: group.epoch, location });
    });
  });

  const fetched = await mapWithConcurrency(tasks, SEARCH_CONCURRENCY, async (task) => {
    if (signal?.aborted) return null;
    try {
      const page = await paseo.agents.ref(task.agentId).timeline.refetch({
        direction: "before",
        cursor: { epoch: task.epoch, seq: task.location.seq + 1 },
        limit: 1,
        timeoutMs: 20000,
      });
      const entry =
        page.entries.find((candidate) => candidate.seqEnd === task.location.seq) ??
        page.entries[page.entries.length - 1];
      if (!entry) return null;
      const info = entryMessageInfo(entry);
      if (!info.text) return null;
      const segments = snippetSegments(info.text, query);
      if (segments.length === 0) return null;
      return { ...task, segments, messageId: info.messageId };
    } catch {
      return null;
    }
  });

  const snippetsByGroup = new Map<number, SnippetHit[]>();
  for (const hit of fetched) {
    if (!hit) continue;
    const list = snippetsByGroup.get(hit.groupIndex) ?? [];
    const promptSeq =
      hit.location.role === "user"
        ? hit.location.seq
        : nearestPromptSeq(promptSeqsByGroup[hit.groupIndex] ?? [], hit.location.seq);
    list.push({
      seq: hit.location.seq,
      role: hit.location.role,
      count: hit.location.count ?? 1,
      messageId: hit.messageId,
      promptSeq,
      segments: hit.segments,
    });
    snippetsByGroup.set(hit.groupIndex, list);
  }

  const conversations: ConversationHit[] = matched.map((group, index) => {
    const workspace = group.agent.workspaceId
      ? workspaceNames.get(group.agent.workspaceId)
      : undefined;
    const subtitle = [workspace?.title, group.agent.provider].filter(Boolean).join(" · ");
    return {
      ref: makeAgentRef(hostId, group.agent.id),
      agentId: group.agent.id,
      title: group.agent.title ?? group.agent.provider,
      subtitle: subtitle || null,
      archived: Boolean(group.agent.archivedAt),
      totalMatches: group.totalMatches,
      snippets: snippetsByGroup.get(index) ?? [],
    };
  });

  return {
    query,
    hostId,
    workspaces: workspaceHits,
    agents: agentHits,
    conversations,
    searchedAgents: allAgents.length,
    failedAgents: outcomes.filter((outcome) => outcome.match === null).length,
  };
}

