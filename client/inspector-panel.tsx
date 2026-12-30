import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import {
  useAgent,
  useAgents,
  usePaseo,
  useRpc,
  useSettings,
  useSubscription,
  useWorkspace,
  useWorkspaceLayout,
  type AgentRef,
  type PluginClientContext,
  type PluginSurfaceProps,
  type PluginWorkspaceLayout,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import {
  deepseekBalanceRpc,
  mcpListRpc,
  mcpSetEnabledRpc,
  mcpWatchSubscription,
  type McpServer,
  type McpSnapshot,
} from "../shared/contracts";
import { mcpSessionSyncState } from "../shared/mcp-sync";
import { defaultUiPreferences, uiPreferences } from "../shared/preferences";
import { formatElapsedDuration } from "./duration";
import { useHoverTitleRef } from "./hover-title";

type PanelTheme = PluginSurfaceProps["theme"];
type PanelLayout = PluginSurfaceProps["layout"];

interface WorkspaceInfo {
  title: string;
  branch: string | null;
  diffStat: { additions: number; deletions: number } | null;
  indicator: string;
}

interface AgentUsageInfo {
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  totalCostUsd?: number;
  contextWindowMaxTokens?: number;
  contextWindowUsedTokens?: number;
}

interface MetricInfo {
  label: string;
  value: string;
  tone?: "default" | "ok" | "warning" | "danger";
}

interface AgentInfo {
  id: string;
  title: string | null;
  provider: string;
  model: string | null;
  status: string;
  lastUsage: AgentUsageInfo | null;
  sessionMetrics: readonly MetricInfo[];
  updatedAt: string;
  lastActivityAt: string;
}

function selectWorkspace(item: {
  title: string | null;
  name: string;
  branch: string | null;
  diffStat: { additions: number; deletions: number } | null;
  indicator: string;
}): WorkspaceInfo {
  return {
    title: item.title ?? item.name,
    branch: item.branch,
    diffStat: item.diffStat,
    indicator: item.indicator,
  };
}

function selectAgent(item: {
  id: string;
  title: string | null;
  provider: string;
  model: string | null;
  status: string;
  lastUsage: AgentUsageInfo | null;
  sessionMetrics: readonly MetricInfo[];
  updatedAt: string;
  lastActivityAt: string;
}): AgentInfo {
  return {
    id: item.id,
    title: item.title,
    provider: item.provider,
    model: item.model,
    status: item.status,
    lastUsage: item.lastUsage,
    sessionMetrics: item.sessionMetrics,
    updatedAt: item.updatedAt,
    lastActivityAt: item.lastActivityAt,
  };
}

function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(value);
}

function formatCurrency(value: string, currency: string): string {
  const numeric = Number(value);
  const text = Number.isFinite(numeric) ? numeric.toFixed(2) : value;
  if (currency === "CNY") return `¥${text}`;
  if (currency === "USD") return `$${text}`;
  return `${currency} ${text}`;
}

type ProviderProblem =
  | string
  | { kind: "expired" }
  | { kind: "rejected"; status: number }
  | { kind: "no_quota"; detail: string };

type ReportStatus =
  | { status: "available" }
  | { status: "unavailable"; problem?: ProviderProblem | null }
  | { status: "error"; error: ProviderProblem }
  | { status: "not_fetched" };

function problemText(problem: ProviderProblem | null | undefined): string {
  if (!problem) return "未知错误";
  if (typeof problem === "string") return problem;
  if (problem.kind === "expired") return "登录已过期";
  if (problem.kind === "rejected") return `请求被拒绝（${problem.status}）`;
  return problem.detail;
}

function reportStatusText(report: ReportStatus): string {
  if (report.status === "unavailable") return problemText(report.problem);
  if (report.status === "error") return problemText(report.error);
  return "未获取";
}

function computeCacheHit(usage: AgentUsageInfo | null): string | null {
  if (!usage) return null;
  const input = usage.inputTokens ?? 0;
  const cached = usage.cachedInputTokens ?? 0;
  const total = input + cached;
  if (total <= 0) return null;
  return `${Math.round((cached / total) * 100)}%`;
}

function cardBackground(theme: PanelTheme): string {
  return theme.appearance === "dark" ? theme.colors.surface1 : theme.colors.surface2;
}

function Card({
  theme,
  title,
  trailing,
  afterTitle,
  children,
}: {
  theme: PanelTheme;
  title: string;
  trailing?: ReactNode;
  afterTitle?: ReactNode;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <View
      style={{
        backgroundColor: cardBackground(theme),
        borderRadius: 12,
        padding: 12,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={collapsed ? `展开${title}` : `收起${title}`}
          onPress={() => setCollapsed((value) => !value)}
          style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1 }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "500" }}>
            {title}
          </Text>
          <Icon
            name={collapsed ? "ChevronDown" : "ChevronUp"}
            size={14}
            color={theme.colors.foregroundMuted}
          />
        </Pressable>
        {afterTitle}
        <View style={{ flex: 1 }} />
        {trailing}
      </View>
      {collapsed ? null : children}
    </View>
  );
}

const REFRESH_SPIN_MS = 800;

/** Runs a refresh task while giving the button at least one full spin for press feedback. */
function useRefreshSpin(): { spinning: boolean; trigger: (task: () => Promise<unknown>) => void } {
  const [spinning, setSpinning] = useState(false);
  const spinningRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );
  const trigger = (task: () => Promise<unknown>) => {
    if (spinningRef.current) return;
    spinningRef.current = true;
    setSpinning(true);
    const startedAt = Date.now();
    const finish = () => {
      const remaining = Math.max(0, REFRESH_SPIN_MS - (Date.now() - startedAt));
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        spinningRef.current = false;
        setSpinning(false);
      }, remaining);
    };
    let promise: Promise<unknown>;
    try {
      promise = task();
    } catch (error) {
      promise = Promise.reject(error);
    }
    void promise
      .catch(() => {})
      .then(finish);
  };
  return { spinning, trigger };
}

function IconButton({
  theme,
  name,
  label,
  onPress,
  spinning = false,
}: {
  theme: PanelTheme;
  name: "RefreshCw";
  label: string;
  onPress: () => void;
  spinning?: boolean;
}) {
  const rotation = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!spinning) return;
    rotation.setValue(0);
    const loop = Animated.loop(
      Animated.timing(rotation, {
        toValue: 1,
        duration: REFRESH_SPIN_MS,
        easing: Easing.linear,
        useNativeDriver: false,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      rotation.setValue(0);
    };
  }, [spinning, rotation]);
  const rotate = rotation.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={spinning}
      hitSlop={6}
      style={{ padding: 4, borderRadius: 6 }}
    >
      <Animated.View style={{ transform: [{ rotate }] }}>
        <Icon name={name} size={14} color={theme.colors.foregroundMuted} />
      </Animated.View>
    </Pressable>
  );
}

const ROW_PREVIEW_LIMIT = 5;

function useExpandable<T>(items: readonly T[]) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? items : items.slice(0, ROW_PREVIEW_LIMIT);
  const hidden = items.length - visible.length;
  return {
    visible,
    expanded,
    hidden,
    overflow: items.length > ROW_PREVIEW_LIMIT,
    toggle: () => setExpanded((value) => !value),
  };
}

function ExpandToggle({
  theme,
  expanded,
  hidden,
  onPress,
}: {
  theme: PanelTheme;
  expanded: boolean;
  hidden: number;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={expanded ? "收起" : `加载更多，还有 ${hidden} 个`}
      onPress={onPress}
      style={{
        paddingVertical: 4,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
      }}
    >
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
        {expanded ? "收起" : `加载更多（还有 ${hidden} 个）`}
      </Text>
      <Icon
        name={expanded ? "ChevronUp" : "ChevronDown"}
        size={12}
        color={theme.colors.foregroundMuted}
      />
    </Pressable>
  );
}

function InfoRow({
  theme,
  icon,
  label,
  value,
  valueColor,
}: {
  theme: PanelTheme;
  icon:
    | "GitBranch"
    | "Folder"
    | "Database"
    | "CircleDollarSign"
    | "Cpu"
    | "Wallet"
    | "Gauge"
    | "Zap";
  label: string;
  value: string;
  valueColor?: string;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Icon name={icon} size={14} color={theme.colors.foregroundMuted} />
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          textAlign: "right",
          color: valueColor ?? theme.colors.foreground,
          fontSize: 12,
        }}
      >
        {value}
      </Text>
    </View>
  );
}

function parseCompactNumber(text: string): number | null {
  const match = /^\s*([0-9]+(?:\.[0-9]+)?)\s*([kKmM]?)\s*$/.exec(text);
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;
  const suffix = match[2].toLowerCase();
  const factor = suffix === "k" ? 1_000 : suffix === "m" ? 1_000_000 : 1;
  return value * factor;
}

/** Reads the output count from the provider metric pair, for example "21.7K ↑ · 19.4K ↓". */
function parseOutputTokensMetric(value: string): number | null {
  for (const part of value.split("·")) {
    if (!part.includes("↓")) continue;
    const parsed = parseCompactNumber(part.replace("↓", "").trim());
    if (parsed !== null) return parsed;
  }
  return null;
}

/** Reads a duration formatted by Paseo, for example "9.7s" or "6m 41s". */
function parseMetricDurationSeconds(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("<")) return null;
  const minutes = /(\d+)\s*m\b/.exec(trimmed);
  const seconds = /(\d+(?:\.\d+)?)\s*s\b/.exec(trimmed);
  if (!minutes && !seconds) return null;
  const total =
    (minutes ? Number.parseInt(minutes[1], 10) * 60 : 0) +
    (seconds ? Number.parseFloat(seconds[1]) : 0);
  return total > 0 ? total : null;
}

function formatSpeed(tokensPerSecond: number): string | null {
  if (!Number.isFinite(tokensPerSecond) || tokensPerSecond <= 0 || tokensPerSecond > 5000) {
    return null;
  }
  const rounded = Math.round(tokensPerSecond);
  return rounded > 0 ? `~${rounded} tok/s` : null;
}

/**
 * Providers report a speed metric directly (OMP/Pi "Speed", OpenCode "Response" and "Whole turn"),
 * while Claude reports only output tokens and model time. Compute the same output-token rate from
 * those two when no speed metric is present.
 */
function turnSpeedFromMetrics(metrics: readonly MetricInfo[]): string | null {
  if (metrics.length === 0) return null;
  const reported = metrics.find((metric) => /tok\s*\/\s*s/i.test(metric.value));
  if (reported) return reported.value.trim() || null;
  const tokens = metrics.find((metric) => /^tokens?$/i.test(metric.label));
  const modelTime = metrics.find((metric) => /model time/i.test(metric.label));
  if (!tokens || !modelTime) return null;
  const outputTokens = parseOutputTokensMetric(tokens.value);
  const seconds = parseMetricDurationSeconds(modelTime.value);
  if (outputTokens === null || seconds === null) return null;
  return formatSpeed(outputTokens / seconds);
}

function useLatestTurnSpeed(agentId: string, agentRunning: boolean): string | null {
  const paseo = usePaseo();
  const query = useQuery({
    queryKey: ["enhanced-search", "turn-speed", agentId],
    enabled: Boolean(agentId),
    queryFn: async () => {
      if (!agentId) return null;
      try {
        let pages = 0;
        for await (const page of paseo.agents.ref(agentId).timeline.pages({
          direction: "tail",
          limit: 120,
        })) {
          pages += 1;
          for (let index = page.entries.length - 1; index >= 0; index -= 1) {
            const metrics = page.entries[index].turnMetrics;
            if (!metrics || metrics.length === 0) continue;
            return turnSpeedFromMetrics(metrics);
          }
          if (pages >= 3) break;
        }
        return null;
      } catch {
        return null;
      }
    },
    staleTime: 8_000,
    refetchInterval: agentRunning ? 5_000 : false,
    retry: false,
  });
  const { refetch } = query;
  useEffect(() => {
    if (!agentRunning && agentId) void refetch();
  }, [agentRunning, agentId, refetch]);
  return query.data ?? null;
}

function OverviewCard({
  theme,
  workspace,
  agent,
  turnSpeed,
}: {
  theme: PanelTheme;
  workspace: WorkspaceInfo | null;
  agent: AgentInfo | null;
  turnSpeed: string | null;
}) {
  const usage = agent?.lastUsage ?? null;
  const metrics = agent?.sessionMetrics ?? [];
  const cacheMetric = metrics.find((metric) => /cache/i.test(metric.label));
  const tokenMetric = metrics.find((metric) => /token/i.test(metric.label));
  const costMetric = metrics.find((metric) => /cost/i.test(metric.label));
  const cacheHit = cacheMetric?.value ?? computeCacheHit(usage) ?? "—";
  const cachePercent = Number.parseInt(cacheHit, 10);
  const contextUsed = usage?.contextWindowUsedTokens;
  const contextMax = usage?.contextWindowMaxTokens;
  const contextPct =
    typeof contextUsed === "number" && typeof contextMax === "number" && contextMax > 0
      ? Math.round((contextUsed / contextMax) * 100)
      : null;
  const contextDetail =
    contextPct !== null && typeof contextUsed === "number" && typeof contextMax === "number"
      ? `${formatTokens(contextUsed)} / ${formatTokens(contextMax)} · ${contextPct}%`
      : tokenMetric?.value ?? "—";
  const cost =
    costMetric?.value ??
    (typeof usage?.totalCostUsd === "number" ? `$${usage.totalCostUsd.toFixed(3)}` : "—");
  const diff = workspace?.diffStat ?? null;
  return (
    <Card theme={theme} title="概览">
      <InfoRow
        theme={theme}
        icon="GitBranch"
        label="分支"
        value={workspace?.branch ?? "非 Git 仓库"}
      />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name="GitCommitHorizontal" size={14} color={theme.colors.foregroundMuted} />
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>改动</Text>
        <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
          {diff ? (
            <>
              <Text style={{ color: theme.colors.statusSuccess, fontSize: 12 }}>
                +{diff.additions}
              </Text>
              <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>
                -{diff.deletions}
              </Text>
            </>
          ) : (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>无改动</Text>
          )}
        </View>
      </View>
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon name="Gauge" size={14} color={theme.colors.foregroundMuted} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>上下文</Text>
          <Text
            numberOfLines={1}
            style={{ flex: 1, textAlign: "right", color: theme.colors.foreground, fontSize: 12 }}
          >
            {contextDetail}
          </Text>
        </View>
        {contextPct !== null ? (
          <View
            style={{
              height: 4,
              borderRadius: 2,
              backgroundColor: theme.colors.border,
              overflow: "hidden",
            }}
          >
            <View
              style={{
                height: 4,
                borderRadius: 2,
                width: `${Math.min(100, Math.max(0, contextPct))}%`,
                backgroundColor:
                  contextPct >= 85
                    ? theme.colors.statusDanger
                    : contextPct >= 65
                      ? theme.colors.statusWarning
                      : theme.colors.accent,
              }}
            />
          </View>
        ) : null}
      </View>
      <InfoRow
        theme={theme}
        icon="Database"
        label="缓存命中"
        value={cacheHit}
        valueColor={
          Number.isFinite(cachePercent) && cachePercent >= 80
            ? theme.colors.statusSuccess
            : theme.colors.foreground
        }
      />
      {tokenMetric ? (
        <InfoRow theme={theme} icon="Cpu" label="Token" value={tokenMetric.value} />
      ) : null}
      <InfoRow theme={theme} icon="Zap" label="吐字速度" value={turnSpeed ?? "—"} />
      <InfoRow theme={theme} icon="CircleDollarSign" label="费用" value={cost} />
    </Card>
  );
}

function UsageCard({ theme, client }: { theme: PanelTheme; client: PluginClientContext }) {
  const getBalance = useRpc(deepseekBalanceRpc);
  const paseo = usePaseo();
  const balanceQuery = useQuery({
    queryKey: ["enhanced-search", "deepseek-balance"],
    queryFn: () => getBalance({}),
    staleTime: 60_000,
    retry: false,
  });
  const reportsQuery = useQuery({
    queryKey: ["enhanced-search", "usage-reports"],
    queryFn: async () => {
      try {
        const result = await paseo.usage.list({});
        return result.reports;
      } catch {
        return [];
      }
    },
    staleTime: 30_000,
    retry: false,
  });
  const { spinning, trigger } = useRefreshSpin();
  const refresh = () => {
    trigger(async () => {
      await Promise.allSettled([balanceQuery.refetch(), reportsQuery.refetch()]);
    });
  };
  const muted = { color: theme.colors.foregroundMuted, fontSize: 12 } as const;
  return (
    <Card
      theme={theme}
      title="用量"
      trailing={
        <IconButton
          theme={theme}
          name="RefreshCw"
          label="刷新用量与余额"
          onPress={refresh}
          spinning={spinning}
        />
      }
    >
      {balanceQuery.isPending ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
          <Text style={muted}>查询 DeepSeek 余额…</Text>
        </View>
      ) : balanceQuery.isError ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>
          DeepSeek 余额查询失败：
          {balanceQuery.error instanceof Error ? balanceQuery.error.message : String(balanceQuery.error)}
        </Text>
      ) : balanceQuery.data?.configured === false ? (
        <View style={{ gap: 4 }}>
          <Text style={muted}>未配置 DeepSeek API Key</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="前往设置填写 DeepSeek API Key"
            onPress={() => client.openSettings("settings")}
          >
            <Text style={{ color: theme.colors.accent, fontSize: 12 }}>前往设置填写 Key</Text>
          </Pressable>
        </View>
      ) : balanceQuery.data?.error ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>
          DeepSeek 余额获取失败：{balanceQuery.data.error}
        </Text>
      ) : balanceQuery.data && balanceQuery.data.balances.length > 0 ? (
        balanceQuery.data.balances.map((balance) => (
          <View key={balance.currency} style={{ gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Icon name="Wallet" size={14} color={theme.colors.foregroundMuted} />
              <Text style={muted}>DeepSeek 余额</Text>
              <Text
                style={{
                  flex: 1,
                  textAlign: "right",
                  color: theme.colors.foreground,
                  fontSize: 12,
                  fontWeight: "600",
                }}
              >
                {formatCurrency(balance.totalBalance, balance.currency)}
              </Text>
            </View>
            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: 11,
                marginLeft: 20,
              }}
            >
              充值 {formatCurrency(balance.toppedUpBalance, balance.currency)} · 赠送{" "}
              {formatCurrency(balance.grantedBalance, balance.currency)}
            </Text>
          </View>
        ))
      ) : balanceQuery.data ? (
        <Text style={muted}>DeepSeek 未返回余额信息</Text>
      ) : null}

      {reportsQuery.data && reportsQuery.data.length > 0 ? (
        <View
          style={{
            gap: 6,
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
            paddingTop: 8,
          }}
        >
          {reportsQuery.data.map((entry) => (
            <View key={entry.id} style={{ gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text
                  numberOfLines={1}
                  style={{ flex: 1, color: theme.colors.foreground, fontSize: 12 }}
                >
                  {entry.sourceLabel}
                </Text>
                <Text
                  numberOfLines={1}
                  style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}
                >
                  {entry.account.label}
                </Text>
              </View>
              {entry.report.status === "available" ? (
                entry.report.windows.slice(0, 2).map((window) => (
                  <Text
                    key={window.id}
                    numberOfLines={1}
                    style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}
                  >
                    {window.label}{" "}
                    {window.summary ??
                      (typeof window.usedPct === "number" ? `${window.usedPct}%` : "")}
                  </Text>
                ))
              ) : (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  {reportStatusText(entry.report)}
                </Text>
              )}
            </View>
          ))}
        </View>
      ) : (
        <Text style={muted}>暂无用量报告</Text>
      )}
    </Card>
  );
}

const SUBAGENT_SEGMENT_SEPARATOR = /\s*·\s*/;
const SUBAGENT_TOKEN_SEGMENT = /^([0-9]+(?:[.,][0-9]+)?)\s*([kKmM]?)\s*tokens?$/i;

const ACTIVE_SUBAGENT_STATUSES: Record<string, true> = {
  running: true,
  in_progress: true,
  initializing: true,
  starting: true,
  needs_input: true,
  waiting: true,
  pending: true,
};

function isSubagentActive(status: string): boolean {
  return ACTIVE_SUBAGENT_STATUSES[status] === true;
}

function subagentRunningColor(theme: PanelTheme): string {
  return theme.appearance === "dark" ? "#5caaf6" : "#268ae0";
}

function subagentStatusTone(status: string, theme: PanelTheme): string {
  if (isSubagentActive(status)) return subagentRunningColor(theme);
  if (status === "failed" || status === "error") return theme.colors.statusDanger;
  if (status === "canceled") return theme.colors.foregroundMuted;
  return theme.colors.statusSuccess;
}

function SubagentStatusIcon({ status, theme }: { status: string; theme: PanelTheme }) {
  const active = isSubagentActive(status);
  const failed = status === "failed" || status === "error";
  const canceled = status === "canceled";
  const name = active ? "CircleDot" : failed ? "CircleX" : canceled ? "CircleSlash" : "CircleCheck";
  return (
    <View style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}>
      <Icon name={name} size={15} color={subagentStatusTone(status, theme)} />
    </View>
  );
}

function useSubagentNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const update = () => setNow(Date.now());
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [active]);
  return active ? Math.max(now, Date.now()) : now;
}

function normalizeModelKey(value: string): string {
  return value
    .trim()
    .replace(/^.*[/\\]/, "")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/\s*\[[^\]]*\]\s*$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function modelContextWindow(
  models: readonly {
    id: string;
    label: string;
    aliases: readonly string[];
    contextWindowMaxTokens: number | null;
  }[],
  modelLabel: string | undefined,
): number | null {
  if (!modelLabel) return null;
  const target = normalizeModelKey(modelLabel);
  if (!target) return null;
  for (const model of models) {
    if (typeof model.contextWindowMaxTokens !== "number" || model.contextWindowMaxTokens <= 0) {
      continue;
    }
    const candidates = [model.id, model.label, ...model.aliases].map(normalizeModelKey);
    if (candidates.includes(target)) return model.contextWindowMaxTokens;
  }
  return null;
}

function useProviderModels(provider: string | null) {
  const paseo = usePaseo();
  return useQuery({
    queryKey: ["enhanced-search", "provider-models", provider],
    enabled: provider !== null,
    queryFn: async () => {
      if (!provider) return [];
      try {
        const result = await paseo.providers.listModels(
          provider as Parameters<typeof paseo.providers.listModels>[0],
        );
        return (result.models ?? []).map((model) => ({
          id: model.id,
          label: model.label,
          aliases: model.aliases ?? [],
          contextWindowMaxTokens: model.contextWindowMaxTokens ?? null,
          defaultThinkingOptionId: model.defaultThinkingOptionId ?? null,
          thinkingOptions: (model.thinkingOptions ?? []).map((option) => ({
            id: option.id,
            label: option.label,
          })),
        }));
      } catch {
        return [];
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
}

function formatThinkingLabel(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const compact = trimmed.replace(/[\s_-]+/g, "").toLowerCase();
  if (compact === "xhigh" || compact === "extrahigh") return "Extra High";
  const words = trimmed
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
  if (!words) return "";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function shortenModelId(modelId: string): string {
  const slash = modelId.lastIndexOf("/");
  return slash >= 0 && slash < modelId.length - 1 ? modelId.slice(slash + 1) : modelId;
}

interface ProviderSubagentSummary {
  label: string;
  meta?: string;
  modelLabel?: string;
  tokens?: number;
}

function parseTokenSegment(part: string): number | null {
  const match = SUBAGENT_TOKEN_SEGMENT.exec(part.trim());
  if (!match) return null;
  const value = Number.parseFloat(match[1].replace(",", "."));
  if (!Number.isFinite(value)) return null;
  const suffix = match[2].toLowerCase();
  const factor = suffix === "m" ? 1_000_000 : suffix === "k" ? 1_000 : 1;
  return Math.round(value * factor);
}

/**
 * Provider subagents carry the task type in `title` and the task title in `description`.
 * The model and thinking level are folded into `subtitle` by the provider (for example
 * "Explore · Opus 4.5 · High · 12k tokens"). The row shows the task title prominently, with
 * "type · model / effort" underneath and the token segment as a right-hand stat.
 * OMP folds the resolved model into the title ("探索 · model (provider)"), which is handled too.
 */
function providerSubagentPresentation(subagent: {
  id: string;
  title: string | null;
  description: string | null;
  subtitle?: string | null;
}): ProviderSubagentSummary {
  const rawTitle = subagent.title?.trim() ?? "";
  const description = subagent.description?.trim() ?? "";
  const subtitle = subagent.subtitle?.trim() ?? "";
  let typeLabel = rawTitle;
  let modelLabel = "";
  let thinkingLabel = "";
  let tokens: number | undefined;
  if (subtitle) {
    const parts = subtitle
      .split(SUBAGENT_SEGMENT_SEPARATOR)
      .map((part) => part.trim())
      .filter(Boolean);
    let rest = parts;
    const first = rest[0];
    const hasTypePrefix =
      first !== undefined && typeLabel.length > 0 && first.toLowerCase() === typeLabel.toLowerCase();
    if (hasTypePrefix) rest = rest.slice(1);
    for (const part of rest) {
      const count = parseTokenSegment(part);
      if (count !== null) {
        if (tokens === undefined) tokens = count;
        continue;
      }
      if (!modelLabel) {
        modelLabel = part;
      } else if (!thinkingLabel) {
        thinkingLabel = part;
      } else {
        thinkingLabel = `${thinkingLabel} · ${part}`;
      }
    }
  } else if (typeLabel) {
    const separatorIndex = typeLabel.indexOf(" · ");
    if (separatorIndex > 0) {
      const head = typeLabel.slice(0, separatorIndex).trim();
      const tail = typeLabel.slice(separatorIndex + 3).trim();
      if (head && tail) {
        typeLabel = head;
        modelLabel = tail;
      }
    }
  }
  const label = description || (modelLabel ? typeLabel : "") || rawTitle || subagent.id;
  const modelPart = [modelLabel, thinkingLabel].filter(Boolean).join(" / ");
  const meta = [typeLabel && typeLabel !== label ? typeLabel : "", modelPart]
    .filter(Boolean)
    .join(" · ");
  return {
    label,
    meta: meta || undefined,
    modelLabel: modelLabel || undefined,
    tokens,
  };
}

function SubagentRow({
  theme,
  status,
  title,
  meta,
  createdAt,
  updatedAt,
  tokens,
  contextPct,
  onPress,
}: {
  theme: PanelTheme;
  status: string;
  title: string;
  meta?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  tokens?: number | null;
  contextPct?: number | null;
  onPress: () => void;
}) {
  const active = isSubagentActive(status);
  const now = useSubagentNow(active);
  const titleHoverRef = useHoverTitleRef(title);
  const created = timestampOf(createdAt);
  const updated = timestampOf(updatedAt);
  const durationMs = active
    ? created > 0
      ? Math.max(0, now - created)
      : null
    : created > 0 && updated > 0
      ? Math.max(0, updated - created)
      : null;
  const durationText = durationMs !== null ? formatElapsedDuration(durationMs) : null;
  const tone = subagentStatusTone(status, theme);
  const tokenText = typeof tokens === "number" && tokens > 0 ? formatTokens(tokens) : null;
  const pctText = typeof contextPct === "number" ? `${contextPct}%` : null;
  const durationColor = active
    ? subagentRunningColor(theme)
    : status === "failed" || status === "error"
      ? theme.colors.statusDanger
      : status === "canceled"
        ? theme.colors.foregroundMuted
        : theme.colors.statusSuccess;
  const showSecondLine = Boolean(meta) || (!active && durationText !== null);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`打开子智能体 ${title}`}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 8,
        paddingVertical: 5,
        paddingHorizontal: 4,
        borderRadius: 6,
      }}
    >
      <View style={{ marginTop: 1 }}>
        <SubagentStatusIcon status={status} theme={theme} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text
            ref={titleHoverRef}
            numberOfLines={1}
            style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: 13 }}
          >
            {title}
          </Text>
          {active ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 0 }}>
              {durationText ? (
                <Text style={{ color: tone, fontSize: 11 }}>{durationText}</Text>
              ) : null}
              {pctText ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  {pctText}
                </Text>
              ) : null}
              {tokenText ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  {tokenText}
                </Text>
              ) : null}
            </View>
          ) : tokenText ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, flexShrink: 0 }}>
              {tokenText}
            </Text>
          ) : null}
        </View>
        {showSecondLine ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 1 }}>
            {meta ? (
              <Text
                numberOfLines={1}
                style={{ flex: 1, minWidth: 0, color: theme.colors.foregroundMuted, fontSize: 11 }}
              >
                {meta}
              </Text>
            ) : (
              <View style={{ flex: 1 }} />
            )}
            {!active && durationText ? (
              <Text style={{ color: durationColor, fontSize: 11, flexShrink: 0 }}>
                {durationText}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

function ChildAgentRow({
  reference,
  theme,
  onPress,
}: {
  reference: AgentRef;
  theme: PanelTheme;
  onPress: () => void;
}) {
  const child = useAgent(reference, (item) => ({
    title: item.title,
    provider: item.provider,
    model: item.model,
    thinkingOptionId: item.thinkingOptionId,
    status: item.status,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    lastUsage: item.lastUsage,
  }));
  const provider = child?.provider ?? null;
  const modelsQuery = useProviderModels(provider);
  if (!child) return null;
  const models = modelsQuery.data ?? [];
  const modelId = child.model?.trim() ?? "";
  const matchedModel = modelId
    ? models.find((model) => model.id === modelId || model.aliases.includes(modelId))
    : undefined;
  const modelLabel = matchedModel?.label?.trim() || (modelId ? shortenModelId(modelId) : "");
  const thinkingId =
    child.thinkingOptionId?.trim() || matchedModel?.defaultThinkingOptionId?.trim() || "";
  const thinkingLabel = thinkingId
    ? matchedModel?.thinkingOptions.find((option) => option.id === thinkingId)?.label?.trim() ||
      formatThinkingLabel(thinkingId)
    : "";
  const usage = child.lastUsage;
  const contextUsed =
    typeof usage?.contextWindowUsedTokens === "number" ? usage.contextWindowUsedTokens : null;
  const contextMax =
    typeof usage?.contextWindowMaxTokens === "number" ? usage.contextWindowMaxTokens : null;
  const contextPct =
    contextUsed !== null && contextMax !== null && contextMax > 0
      ? Math.round((contextUsed / contextMax) * 100)
      : null;
  const meta = [modelLabel, thinkingLabel].filter(Boolean).join(" / ");
  const title = child.title?.trim() || child.provider;
  return (
    <SubagentRow
      theme={theme}
      status={child.status}
      title={title}
      meta={meta || null}
      createdAt={child.createdAt}
      updatedAt={child.updatedAt}
      tokens={contextUsed}
      contextPct={contextPct}
      onPress={onPress}
    />
  );
}

function ProviderSubagentRow({
  theme,
  entry,
  onPress,
}: {
  theme: PanelTheme;
  entry: SubagentEntry;
  onPress: () => void;
}) {
  const modelsQuery = useProviderModels(entry.provider ?? null);
  const contextMax = modelContextWindow(modelsQuery.data ?? [], entry.modelLabel);
  const contextPct =
    entry.tokens !== undefined && contextMax !== null && contextMax > 0
      ? Math.round((entry.tokens / contextMax) * 100)
      : null;
  return (
    <SubagentRow
      theme={theme}
      status={entry.status}
      title={entry.title}
      meta={entry.meta}
      createdAt={entry.createdAt}
      updatedAt={entry.updatedAt}
      tokens={entry.tokens ?? null}
      contextPct={contextPct}
      onPress={onPress}
    />
  );
}

function timestampOf(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

interface SubagentEntry {
  kind: "provider" | "child";
  id: string;
  title: string;
  meta?: string;
  status: string;
  createdAt?: string | null;
  updatedAt: string;
  tokens?: number;
  provider?: string;
  modelLabel?: string;
  reference?: AgentRef;
}

function compareSubagents(left: SubagentEntry, right: SubagentEntry): number {
  const activeDiff =
    Number(isSubagentActive(right.status)) - Number(isSubagentActive(left.status));
  if (activeDiff !== 0) return activeDiff;
  return timestampOf(right.updatedAt) - timestampOf(left.updatedAt);
}

function SubagentsCard({
  theme,
  workspaceLayout,
  agentId,
  agentRunning,
}: {
  theme: PanelTheme;
  workspaceLayout: PluginWorkspaceLayout;
  agentId: string | null;
  agentRunning: boolean;
}) {
  const paseo = usePaseo();
  const childRefs = useAgents({
    where: (item) =>
      agentId !== null && (item.parentAgentId === agentId || item.parentAgent?.id === agentId),
    orderBy: ["lastActivityAt", "desc"],
  });
  const providerQuery = useQuery({
    queryKey: ["enhanced-search", "subagents", agentId],
    enabled: agentId !== null,
    queryFn: async () => {
      if (!agentId) return [];
      try {
        const result = await paseo.agents.ref(agentId).providerSubagents.list({});
        return result.subagents.map((subagent) => {
          const presentation = providerSubagentPresentation(subagent);
          return {
            id: subagent.id,
            provider: subagent.provider,
            title: presentation.label,
            meta: presentation.meta,
            modelLabel: presentation.modelLabel,
            tokens: presentation.tokens,
            status: subagent.status,
            createdAt: subagent.createdAt,
            updatedAt: subagent.updatedAt,
          };
        });
      } catch {
        return [];
      }
    },
    staleTime: 10_000,
    refetchInterval: agentRunning ? 4_000 : false,
    retry: false,
  });
  const childIds = childRefs.map((reference) => reference.id).join(",");
  const childStatusQuery = useQuery({
    queryKey: ["enhanced-search", "child-statuses", agentId, childIds],
    enabled: agentId !== null && childRefs.length > 0,
    queryFn: async () => {
      try {
        const result = await paseo.agents.list({
          filter: { includeBackground: true, includeArchived: true },
          page: { limit: 500 },
        });
        return result.entries.map((entry) => ({
          id: entry.agent.id,
          status: entry.agent.status,
          updatedAt: entry.agent.updatedAt,
        }));
      } catch {
        return [];
      }
    },
    staleTime: 8_000,
    refetchInterval: agentRunning && childRefs.length > 0 ? 8_000 : false,
    retry: false,
  });
  const statusById = new Map(
    (childStatusQuery.data ?? []).map((entry) => [entry.id, entry] as const),
  );
  const entries: SubagentEntry[] = [
    ...(providerQuery.data ?? []).map(
      (subagent): SubagentEntry => ({
        kind: "provider",
        id: subagent.id,
        provider: subagent.provider,
        title: subagent.title,
        meta: subagent.meta,
        modelLabel: subagent.modelLabel,
        tokens: subagent.tokens,
        status: subagent.status,
        createdAt: subagent.createdAt,
        updatedAt: subagent.updatedAt,
      }),
    ),
    ...childRefs.map((reference): SubagentEntry => {
      const status = statusById.get(reference.id);
      return {
        kind: "child",
        id: reference.id,
        title: reference.id,
        status: status?.status ?? "idle",
        updatedAt: status?.updatedAt ?? "",
        reference,
      };
    }),
  ].sort(compareSubagents);
  const { visible, expanded, hidden, overflow, toggle } = useExpandable(entries);
  if (!agentId) {
    return (
      <Card theme={theme} title="子智能体">
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          当前没有聚焦的会话
        </Text>
      </Card>
    );
  }
  const total = entries.length;
  const activeCount = entries.filter((entry) => isSubagentActive(entry.status)).length;
  const openProvider = (subagentId: string) => {
    workspaceLayout.open(
      { panelId: "paseo/subagent", params: { parentAgentId: agentId, subagentId } },
      { placement: { type: "focused" } },
    );
  };
  const openChild = (childId: string) => {
    workspaceLayout.open(
      { panelId: "paseo/agent", params: { agentId: childId } },
      { placement: { type: "focused" } },
    );
  };
  const openFirst = () => {
    const first = visible[0] ?? entries[0];
    if (!first) return;
    if (first.kind === "provider") openProvider(first.id);
    else openChild(first.id);
  };
  return (
    <Card
      theme={theme}
      title="子智能体"
      afterTitle={
        total > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="在主画布中打开子智能体"
            onPress={openFirst}
            hitSlop={6}
            style={{ padding: 2, borderRadius: 5 }}
          >
            <Icon name="ExternalLink" size={13} color={theme.colors.foregroundMuted} />
          </Pressable>
        ) : undefined
      }
      trailing={
        total > 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            {activeCount}/{total}
          </Text>
        ) : undefined
      }
    >
      {total === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          当前会话没有子智能体
        </Text>
      ) : null}
      {visible.map((entry) =>
        entry.kind === "provider" ? (
          <ProviderSubagentRow
            key={`provider:${entry.id}`}
            theme={theme}
            entry={entry}
            onPress={() => openProvider(entry.id)}
          />
        ) : entry.reference ? (
          <ChildAgentRow
            key={`child:${entry.reference.key}`}
            reference={entry.reference}
            theme={theme}
            onPress={() => openChild(entry.id)}
          />
        ) : null,
      )}
      {overflow ? (
        <ExpandToggle theme={theme} expanded={expanded} hidden={hidden} onPress={toggle} />
      ) : null}
    </Card>
  );
}

function TodoCard({
  theme,
  agentId,
  agentRunning,
}: {
  theme: PanelTheme;
  agentId: string | null;
  agentRunning: boolean;
}) {
  const paseo = usePaseo();
  const todoQuery = useQuery({
    queryKey: ["enhanced-search", "todo", agentId],
    enabled: agentId !== null,
    queryFn: async () => {
      if (!agentId) return [];
      try {
        const handle = paseo.agents.ref(agentId);
        let pages = 0;
        for await (const page of handle.timeline.pages({ limit: 200 })) {
          pages += 1;
          const todoEntries = page.entries.filter((entry) => entry.item.type === "todo");
          const latest = todoEntries[todoEntries.length - 1];
          if (latest && latest.item.type === "todo") return [...latest.item.items];
          if (pages >= 3) break;
        }
        return [];
      } catch {
        return [];
      }
    },
    staleTime: 8_000,
    refetchInterval: agentRunning ? 4_000 : false,
    retry: false,
  });
  const items = todoQuery.data ?? [];
  const sortedItems = [...items].sort(
    (left, right) => Number(left.completed) - Number(right.completed),
  );
  const { visible, expanded, hidden, overflow, toggle } = useExpandable(sortedItems);
  if (!agentId) {
    return (
      <Card theme={theme} title="任务清单">
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          当前没有聚焦的会话
        </Text>
      </Card>
    );
  }
  const completed = items.filter((item) => item.completed).length;
  return (
    <Card theme={theme} title={items.length > 0 ? `任务清单 · ${completed}/${items.length}` : "任务清单"}>
      {todoQuery.isPending ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>加载中…</Text>
      ) : null}
      {!todoQuery.isPending && items.length === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          当前会话没有任务清单
        </Text>
      ) : null}
      {visible.map((item, index) => {
        const status = item.status ?? (item.completed ? "completed" : "pending");
        const isCompleted = status === "completed";
        const isActive = status === "in_progress";
        return (
          <View key={item.id ?? index} style={{ flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
            <Icon
              name={isCompleted ? "CheckSquare" : isActive ? "Loader" : "Square"}
              size={14}
              color={isCompleted ? theme.colors.foregroundMuted : isActive ? theme.colors.accent : theme.colors.foregroundMuted}
            />
            <Text
              style={{
                flex: 1,
                color: isCompleted ? theme.colors.foregroundMuted : theme.colors.foreground,
                fontSize: 12,
                lineHeight: 16,
                textDecorationLine: isCompleted ? "line-through" : "none",
              }}
            >
              {item.text}
            </Text>
          </View>
        );
      })}
      {overflow ? (
        <ExpandToggle theme={theme} expanded={expanded} hidden={hidden} onPress={toggle} />
      ) : null}
    </Card>
  );
}

function McpSwitch({
  theme,
  enabled,
  disabled,
  label,
  onPress,
}: {
  theme: PanelTheme;
  enabled: boolean;
  disabled: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: enabled, disabled }}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={{
        width: 30,
        height: 16,
        borderRadius: 8,
        padding: 2,
        justifyContent: "center",
        backgroundColor: enabled ? theme.colors.statusSuccess : theme.colors.border,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <View
        style={{
          width: 12,
          height: 12,
          borderRadius: 6,
          backgroundColor: "#ffffff",
          alignSelf: enabled ? "flex-end" : "flex-start",
        }}
      />
    </Pressable>
  );
}

function McpCard({ theme }: { theme: PanelTheme }) {
  const paseo = usePaseo();
  const [snapshot, setSnapshot] = useState<McpSnapshot | null>(null);
  const [pending, setPending] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const listMcp = useRpc(mcpListRpc);
  const setEnabledRpc = useRpc(mcpSetEnabledRpc);
  const subscription = useSubscription(mcpWatchSubscription, {}, (event) => setSnapshot(event));
  const runningAgentsQuery = useQuery({
    queryKey: ["enhanced-search", "mcp-running-agents"],
    queryFn: async () => {
      try {
        const result = await paseo.agents.list({
          filter: {
            statuses: ["running"],
            includeBackground: false,
            includeArchived: false,
            includeInternal: false,
          },
          page: { limit: 200 },
        });
        return result.entries.map((entry) => ({
          provider: entry.agent.provider,
          createdAt: entry.agent.createdAt,
          metadata: entry.agent.metadata ?? null,
        }));
      } catch {
        return [];
      }
    },
    staleTime: 1_500,
    refetchInterval: 2_000,
    retry: false,
  });
  const { spinning, trigger } = useRefreshSpin();
  const refresh = () => {
    trigger(async () => {
      const next = await listMcp({});
      setSnapshot(next);
    });
  };
  const servers = snapshot?.servers ?? [];
  const enabledCount = servers.filter((server) => server.enabled).length;
  const sortedServers = [...servers].sort(
    (left, right) => Number(right.enabled) - Number(left.enabled),
  );
  const {
    visible,
    expanded,
    hidden,
    overflow,
    toggle: toggleExpand,
  } = useExpandable(sortedServers);
  const waitingProviders = new Set<string>();
  if (snapshot) {
    for (const agent of runningAgentsQuery.data ?? []) {
      if (!snapshot.supportedProviders.includes(agent.provider)) continue;
      const state = mcpSessionSyncState({
        provider: agent.provider,
        revision: snapshot.revisions[agent.provider] ?? null,
        changedAt: snapshot.changedAt[agent.provider] ?? null,
        createdAt: agent.createdAt,
        metadata: agent.metadata,
      });
      if (state === "stale") waitingProviders.add(agent.provider);
    }
  }
  const toggle = (server: McpServer) => {
    if (pending.includes(server.name)) return;
    setError(null);
    setPending((current) => [...current, server.name]);
    void setEnabledRpc({ name: server.name, enabled: !server.enabled })
      .then((next) => {
        setSnapshot(next);
      })
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        setPending((current) => current.filter((name) => name !== server.name));
      });
  };
  const fileErrors = (snapshot?.files ?? []).filter((file) => file.error !== null);
  return (
    <Card
      theme={theme}
      title={servers.length > 0 ? `MCP · ${enabledCount}/${servers.length}` : "MCP"}
      trailing={
        <IconButton
          theme={theme}
          name="RefreshCw"
          label="刷新 MCP 列表"
          onPress={refresh}
          spinning={spinning}
        />
      }
    >
      {subscription.status === "error" ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>
          MCP 监听失败：{subscription.error.message}
        </Text>
      ) : null}
      {error ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{error}</Text>
      ) : null}
      {!snapshot ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>扫描 MCP 配置…</Text>
      ) : (
        <>
          {fileErrors.map((file) => (
            <Text
              key={`${file.provider}:${file.path}`}
              style={{ color: theme.colors.statusDanger, fontSize: 12 }}
            >
              {file.provider} 配置解析失败：{file.error}
            </Text>
          ))}
          {servers.length === 0 && fileErrors.length === 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
              没有配置 MCP 服务
            </Text>
          ) : null}
          {visible.map((server) => {
            const waiting = server.providers.some(
              (provider) =>
                waitingProviders.has(provider) &&
                (snapshot.pendingChanges[provider] ?? []).includes(server.name),
            );
            return (
              <View
                key={server.name}
                style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 2 }}
              >
                <McpSwitch
                  theme={theme}
                  enabled={server.enabled}
                  disabled={pending.includes(server.name)}
                  label={`${server.enabled ? "禁用" : "启用"} MCP 服务 ${server.name}`}
                  onPress={() => toggle(server)}
                />
                <Text
                  numberOfLines={1}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    color: server.enabled ? theme.colors.foreground : theme.colors.foregroundMuted,
                    fontSize: 12,
                  }}
                >
                  {server.name}
                </Text>
                {waiting ? (
                  <Text
                    numberOfLines={1}
                    style={{ flexShrink: 0, color: theme.colors.statusWarning, fontSize: 10 }}
                  >
                    {server.enabled ? "已开启，等待生成结束后生效" : "已关闭，等待生成结束后生效"}
                  </Text>
                ) : null}
              </View>
            );
          })}
          {overflow ? (
            <ExpandToggle theme={theme} expanded={expanded} hidden={hidden} onPress={toggleExpand} />
          ) : null}
        </>
      )}
    </Card>
  );
}

function useInspectorContext(workspaceId: string, agentId: string) {
  const workspaceLayout = useWorkspaceLayout(workspaceId);
  const workspace = useWorkspace(workspaceId, selectWorkspace);
  const agent = useAgent(agentId, selectAgent);
  return { workspaceLayout, workspace, agent };
}

export function InspectorContent({
  theme,
  compact,
  workspaceId,
  agentId,
  client,
  onContentSizeChange,
  onScroll,
}: {
  theme: PanelTheme;
  compact: boolean;
  workspaceId: string;
  agentId: string;
  client: PluginClientContext;
  onContentSizeChange?: (width: number, height: number) => void;
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
}) {
  const { workspaceLayout, workspace, agent } = useInspectorContext(workspaceId, agentId);
  const settings = useSettings(uiPreferences);
  const cards = (settings.status === "ready" ? settings.values : defaultUiPreferences).overviewCards;
  const agentRunning = agent?.status === "running";
  const turnSpeed = useLatestTurnSpeed(agentId, agentRunning);
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: "transparent" }}
      showsVerticalScrollIndicator={false}
      onContentSizeChange={onContentSizeChange}
      onScroll={onScroll}
      scrollEventThrottle={16}
      contentContainerStyle={{
        padding: compact ? 8 : 10,
        gap: 8,
        paddingBottom: 24,
      }}
    >
      {cards.overview ? (
        <OverviewCard theme={theme} workspace={workspace} agent={agent} turnSpeed={turnSpeed} />
      ) : null}
      {cards.usage ? <UsageCard theme={theme} client={client} /> : null}
      {cards.subagents ? (
        <SubagentsCard
          theme={theme}
          workspaceLayout={workspaceLayout}
          agentId={agentId}
          agentRunning={agentRunning}
        />
      ) : null}
      {cards.todos ? (
        <TodoCard theme={theme} agentId={agentId} agentRunning={agentRunning} />
      ) : null}
      {cards.mcp ? <McpCard theme={theme} /> : null}
    </ScrollView>
  );
}
