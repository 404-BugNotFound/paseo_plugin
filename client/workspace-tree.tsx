import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import {
  useAgents,
  usePaseo,
  useProject,
  useProjects,
  useRpc,
  useSettings,
  useWorkspace,
  useWorkspaces,
  type PluginSidebarViewProps,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, ProjectIcon, ScrollView, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { revealInFileManagerRpc } from "../shared/contracts";
import { ArchiveFlowProvider, useArchiveFlow, type ArchiveTarget } from "./archive-flow";
import { formatElapsedDuration } from "./duration";
import { useHoverTitleRef } from "./hover-title";
import { COMPACT_BOTTOM_OVERHANG, COMPACT_LIST_BOTTOM_PADDING } from "./layout";
import { makeWorkspaceRef } from "./refs";
import {
  navigateToNewWorkspace,
  openNewWorkspaceRoute,
  openNewWorkspaceScreen,
  selectNewWorkspaceProject,
  subscribeEscapeKey,
  viewportSpaceBelow,
} from "./web";
import { useWorkspaceLabelCatalog } from "./workspace-labels";
import {
  useWorkspaceActivity,
  useWorkspaceActivityActions,
  useWorkspaceActivityUnread,
  type WorkspaceActivityBadge,
} from "./workspace-activity";
import {
  WorkspaceSelectionProvider,
  useWorkspaceSelection,
} from "./workspace-selection";
import {
  defaultUiPreferences,
  uiPreferences,
  type UiPreferences,
} from "../shared/preferences";

type SidebarTheme = PluginSidebarViewProps["theme"];

const STATUS_BUCKET_ORDER = [
  "needs_input",
  "failed",
  "attention",
  "running",
  "waiting",
  "done",
] as const;

const STATUS_BUCKET_LABELS: Record<string, string> = {
  needs_input: "需要输入",
  failed: "失败",
  attention: "待查看",
  running: "运行中",
  waiting: "等待中",
  done: "已完成",
};

/** The plugin view is transparent so the host sidebar surface shows through everywhere. */
interface SidebarMetrics {
  compact: boolean;
  titleFontSize: number;
  sm: number;
  titleLine: number;
  textLine: number;
  metaLine: number;
  rowPadding: number;
  itemGap: number;
  rowHeight: number;
  groupFontSize: number;
  groupLineHeight: number;
  groupHeight: number;
  groupPadding: number;
}

function sidebarMetrics(theme: SidebarTheme, compact = false): SidebarMetrics {
  const base = theme.fontSize?.base ?? 14;
  const sm = theme.fontSize?.sm ?? 12;
  const scale = base / 14;
  const px = (value: number) => Math.round(value * scale);
  if (compact) {
    return {
      compact,
      titleFontSize: Math.max(13, base),
      sm: Math.max(12, sm),
      titleLine: Math.max(px(20), 20),
      textLine: Math.max(px(18), 18),
      metaLine: Math.max(px(16), 16),
      rowPadding: Math.max(px(10), 10),
      itemGap: Math.max(px(4), 4),
      rowHeight: Math.max(px(44), 44),
      groupFontSize: Math.max(14, base),
      groupLineHeight: Math.max(px(22), 22),
      groupHeight: Math.max(px(40), 40),
      groupPadding: Math.max(px(10), 10),
    };
  }
  return {
    compact,
    titleFontSize: Math.max(11, base - 1),
    sm,
    titleLine: px(18),
    textLine: px(16),
    metaLine: px(14),
    rowPadding: px(6),
    itemGap: px(2),
    rowHeight: px(32),
    groupFontSize: base,
    groupLineHeight: px(20),
    groupHeight: px(32),
    groupPadding: px(10),
  };
}

function selectedRowBackground(theme: SidebarTheme): string {
  return theme.appearance === "dark" ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.08)";
}

/**
 * Mouse and pen hover only: touch pointers fire enter/leave on tap.
 * Hover state is tracked with pointerenter/pointerleave instead of Pressable's
 * onHoverIn/onHoverOut, because react-native-web Pressables inside a hovered Pressable
 * dispatch a hover lock that resets the parent's hover (hiding the revealed buttons).
 */
function isHoverPointer(event: { nativeEvent: { pointerType?: string } }): boolean {
  return event.nativeEvent.pointerType !== "touch";
}

/** Mirrors Paseo's compact relative time: "now", "5m", "3h", "2d", "Dec 29". */
function formatCompactTimeAgo(value: string | null, now = Date.now()): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return null;
  const minute = 60_000;
  const hour = 3_600_000;
  const day = 86_400_000;
  const week = 604_800_000;
  const diff = now - time;
  if (diff < minute) return "now";
  if (diff < hour) return `${Math.floor(diff / minute)}m`;
  if (diff < day) return `${Math.floor(diff / hour)}h`;
  if (diff < week) return `${Math.floor(diff / day)}d`;
  const date = new Date(time);
  const month = new Intl.DateTimeFormat("en-US", { month: "short" }).format(date);
  return `${month} ${date.getDate()}`;
}

function timestamp(value: string | null): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function bucketRank(indicator: string): number {
  const index = STATUS_BUCKET_ORDER.indexOf(indicator as (typeof STATUS_BUCKET_ORDER)[number]);
  return index < 0 ? STATUS_BUCKET_ORDER.length : index;
}

function compareWorkspaces(sort: UiPreferences["sort"]) {
  return (a: PluginWorkspaceSnapshot, b: PluginWorkspaceSnapshot): number => {
    const byKey = a.ref.key.localeCompare(b.ref.key);
    if (sort === "created") {
      return timestamp(b.createdAt) - timestamp(a.createdAt) || byKey;
    }
    if (sort === "status") {
      return (
        bucketRank(a.indicator) - bucketRank(b.indicator) ||
        timestamp(b.statusEnteredAt) - timestamp(a.statusEnteredAt) ||
        byKey
      );
    }
    if (sort === "statusChange") {
      return timestamp(b.statusEnteredAt) - timestamp(a.statusEnteredAt) || byKey;
    }
    return (
      timestamp(b.lastPromptAt ?? b.createdAt) - timestamp(a.lastPromptAt ?? a.createdAt) ||
      byKey
    );
  };
}

function matchesPreferences(
  item: PluginWorkspaceSnapshot,
  preferences: UiPreferences,
  hidden: ReadonlySet<string>,
): boolean {
  if (hidden.has(item.ref.key)) return false;
  if (!preferences.showBackground && item.background) return false;
  if (
    preferences.projectFilters.length > 0 &&
    (item.project === null || !preferences.projectFilters.includes(item.project.key))
  ) {
    return false;
  }
  if (
    preferences.labelFilters.length > 0 &&
    !item.labels.some((label) => preferences.labelFilters.includes(label))
  ) {
    return false;
  }
  return true;
}

/**
 * Paseo's "archive conversation" archives the agent on its own and leaves the workspace behind
 * as an empty done row. Such a workspace has no active agent left, has finished, and remembers a
 * prompt from its archived conversation. A workspace that is still being created (running) or has
 * never received a prompt stays listed.
 */
function isArchivedConversationWorkspace(
  item: PluginWorkspaceSnapshot,
  activeWorkspaceKeys: ReadonlySet<string>,
): boolean {
  return (
    !activeWorkspaceKeys.has(item.ref.key) &&
    item.indicator === "done" &&
    item.lastPromptAt !== null
  );
}

/** Keys of workspaces whose conversations have all been archived. */
function useArchivedConversationKeys(): ReadonlySet<string> {
  const activeAgents = useAgents({
    groupBy: (agent) => agent.workspace.key,
  });
  const activeWorkspaceKeys = useMemo(
    () => new Set(activeAgents.map((group) => group.key)),
    [activeAgents],
  );
  const archivedGroups = useWorkspaces({
    where: (item) => isArchivedConversationWorkspace(item, activeWorkspaceKeys),
    groupBy: () => "archived",
  });
  return useMemo(
    () =>
      new Set(archivedGroups.flatMap((group) => group.items.map((reference) => reference.key))),
    [archivedGroups],
  );
}

/**
 * Left-hand status marker: a spinner while the session is running, a dot for a finished session
 * waiting to be viewed, and a red question mark for problem states that need the user's input.
 * Other statuses have no left-hand marker.
 */
function StatusIndicator({
  indicator,
  completed,
  theme,
}: {
  indicator: string;
  completed: boolean;
  theme: SidebarTheme;
}) {
  if (indicator === "running") {
    return (
      <ActivityIndicator
        size="small"
        color={theme.colors.statusSuccess}
        style={{ transform: [{ scale: 0.65 }] }}
      />
    );
  }
  if (indicator === "failed" || indicator === "needs_input") {
    return <Icon name="CircleHelp" size={14} color={theme.colors.statusDanger} />;
  }
  if (completed || indicator === "attention") {
    return (
      <View
        style={{
          width: 6,
          height: 6,
          borderRadius: 3,
          backgroundColor: theme.colors.statusSuccess,
        }}
      />
    );
  }
  return null;
}

/** Paseo's running-status blue, adapted to the active appearance. */
function runningBadgeColor(theme: SidebarTheme): string {
  return theme.appearance === "dark" ? "#5caaf6" : "#268ae0";
}

/** Current time, refreshed once per second while `active` so running durations tick live. */
function useElapsedNow(active: boolean): number {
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

function WorkspaceRunBadge({
  badge,
  theme,
  metrics,
}: {
  badge: WorkspaceActivityBadge;
  theme: SidebarTheme;
  metrics: SidebarMetrics;
}) {
  const running = badge.kind === "running";
  const unread = badge.kind === "unread";
  const now = useElapsedNow(running);
  const elapsedMs =
    badge.kind === "running"
      ? Math.max(0, now - badge.startedAt)
      : badge.kind === "completed"
        ? badge.durationMs
        : null;
  const text = unread || elapsedMs === null ? "未读" : formatElapsedDuration(elapsedMs);
  const color = running ? runningBadgeColor(theme) : theme.colors.statusSuccess;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 3,
        height: metrics.titleLine,
        flexShrink: 0,
      }}
    >
      <Icon
        name={running ? "Circle" : "CircleCheck"}
        size={metrics.compact ? 15 : 12}
        color={color}
      />
      <Text
        numberOfLines={1}
        style={{
          color,
          fontSize: metrics.sm,
          lineHeight: metrics.titleLine,
          fontWeight: "400",
          flexShrink: 0,
        }}
      >
        {text}
      </Text>
    </View>
  );
}

function LabelChips({
  labels,
  theme,
  metrics,
}: {
  labels: readonly string[];
  theme: SidebarTheme;
  metrics: SidebarMetrics;
}) {
  if (labels.length === 0) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 2 }}>
      {labels.map((label) => (
        <Text
          key={label}
          numberOfLines={1}
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: metrics.sm,
            lineHeight: metrics.metaLine,
          }}
        >
          #{label}
        </Text>
      ))}
    </View>
  );
}

function RowActionButton({
  theme,
  name,
  label,
  compact,
  onPress,
}: {
  theme: SidebarTheme;
  name: "Archive" | "EllipsisVertical";
  label: string;
  compact?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={compact ? 8 : 4}
      style={{ padding: compact ? 7 : 3, borderRadius: compact ? 8 : 5 }}
    >
      <Icon name={name} size={compact ? 17 : 14} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

const ESTIMATED_MENU_HEIGHT = 300;
/** Space kept free on the title line while the hover actions are visible. */
const TITLE_ACTION_RESERVE = 40;
const COMPACT_TITLE_ACTION_RESERVE = 58;
/**
 * React Native Web gives every View `position: relative; z-index: 0`, which makes each row and
 * group its own stacking context. While a row menu is open, the row and the container holding
 * it are raised above their later siblings so the menu paints above the rows below it.
 */
const ROW_MENU_Z_INDEX = 60;
const ROW_MENU_ANCESTOR_Z_INDEX = 50;

interface RowMenuLayer {
  openKey: string | null;
  setOpenKey: (key: string | null) => void;
  compact: boolean;
}

const RowMenuLayerContext = createContext<RowMenuLayer | null>(null);

function useRowMenuLayer(): RowMenuLayer {
  const layer = useContext(RowMenuLayerContext);
  if (!layer) throw new Error("useRowMenuLayer must be used inside RowMenuLayerContext");
  return layer;
}

function menuLayerRaisedStyle(raised: boolean): { zIndex: number } | undefined {
  return raised ? { zIndex: ROW_MENU_ANCESTOR_Z_INDEX } : undefined;
}

type MenuIconName =
  | "Copy"
  | "GitBranch"
  | "Pencil"
  | "MailOpen"
  | "Mail"
  | "Pin"
  | "PinOff"
  | "Tag"
  | "FolderOpen"
  | "SquareCheckBig"
  | "Archive"
  | "ChevronLeft"
  | "ChevronRight";

function menuHoverBackground(theme: SidebarTheme): string {
  return theme.appearance === "dark" ? theme.colors.surface1 : theme.colors.surface2;
}

function MenuRow({
  theme,
  icon,
  label,
  trailing,
  onPress,
}: {
  theme: SidebarTheme;
  icon?: MenuIconName;
  label: string;
  trailing?: React.ReactNode;
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const compact = useRowMenuLayer().compact;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onPointerEnter={(event) => {
        if (isHoverPointer(event)) setHovered(true);
      }}
      onPointerLeave={(event) => {
        if (isHoverPointer(event)) setHovered(false);
      }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: compact ? 10 : 8,
        paddingHorizontal: compact ? 10 : 8,
        paddingVertical: compact ? 10 : 6,
        borderRadius: compact ? 8 : 6,
        backgroundColor: hovered ? menuHoverBackground(theme) : undefined,
      }}
    >
      {icon ? (
        <Icon
          name={icon}
          size={compact ? 16 : 14}
          color={theme.colors.foregroundMuted}
        />
      ) : null}
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          color: theme.colors.foreground,
          fontSize: compact ? 14 : 12,
        }}
      >
        {label}
      </Text>
      {trailing}
    </Pressable>
  );
}

function LabelMenuRow({
  theme,
  name,
  assigned,
  onPress,
}: {
  theme: SidebarTheme;
  name: string;
  assigned: boolean;
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const compact = useRowMenuLayer().compact;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${assigned ? "移除" : "添加"}标签 ${name}`}
      onPress={onPress}
      onPointerEnter={(event) => {
        if (isHoverPointer(event)) setHovered(true);
      }}
      onPointerLeave={(event) => {
        if (isHoverPointer(event)) setHovered(false);
      }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: compact ? 10 : 8,
        paddingHorizontal: compact ? 10 : 8,
        paddingVertical: compact ? 9 : 5,
        borderRadius: compact ? 8 : 6,
        backgroundColor: hovered ? menuHoverBackground(theme) : undefined,
      }}
    >
      <View style={{ width: compact ? 16 : 14, alignItems: "center", justifyContent: "center" }}>
        {assigned ? (
          <Icon name="Check" size={compact ? 15 : 13} color={theme.colors.accent} />
        ) : null}
      </View>
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          color: theme.colors.foreground,
          fontSize: compact ? 14 : 12,
        }}
      >
        {name}
      </Text>
    </Pressable>
  );
}

function MenuPlusButton({
  theme,
  disabled,
  onPress,
}: {
  theme: SidebarTheme;
  disabled: boolean;
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const compact = useRowMenuLayer().compact;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="创建并添加标签"
      disabled={disabled}
      onPress={onPress}
      onPointerEnter={(event) => {
        if (isHoverPointer(event)) setHovered(true);
      }}
      onPointerLeave={(event) => {
        if (isHoverPointer(event)) setHovered(false);
      }}
      style={{
        padding: compact ? 8 : 4,
        borderRadius: compact ? 8 : 6,
        opacity: disabled ? 0.4 : 1,
        backgroundColor: hovered && !disabled ? menuHoverBackground(theme) : undefined,
      }}
    >
      <Icon name="Plus" size={compact ? 16 : 14} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

function SelectionCheckbox({ checked, theme }: { checked: boolean; theme: SidebarTheme }) {
  return (
    <View
      style={{
        width: 15,
        height: 15,
        borderRadius: 4,
        borderWidth: 1.5,
        borderColor: checked ? theme.colors.accent : theme.colors.foregroundMuted,
        backgroundColor: checked ? theme.colors.accent : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {checked ? <Icon name="Check" size={11} color={theme.colors.accentForeground} /> : null}
    </View>
  );
}

function WorkspaceRow({
  reference,
  view,
  metrics,
  showProject = false,
}: {
  reference: WorkspaceRef;
  view: PluginSidebarViewProps;
  metrics: SidebarMetrics;
  /** Pinned rows sit outside their project group, so they show the project name below the title. */
  showProject?: boolean;
}) {
  const paseo = usePaseo();
  const toast = useToast();
  const archiveFlow = useArchiveFlow();
  const selection = useWorkspaceSelection();
  const menuLayer = useRowMenuLayer();
  const setOpenMenuKey = menuLayer.setOpenKey;
  const activity = useWorkspaceActivity(reference.key);
  const locallyUnread = useWorkspaceActivityUnread(reference.key);
  const activityActions = useWorkspaceActivityActions();
  const revealInFileManager = useRpc(revealInFileManagerRpc);
  const workspace = useWorkspace(reference, (item) => ({
    title: item.title ?? item.name,
    indicator: item.indicator,
    status: item.status,
    labels: item.labels,
    statusEnteredAt: item.statusEnteredAt,
    pinnedAt: item.pinnedAt,
    branch: item.branch,
    directory: item.directory,
    projectName: item.project === null ? null : item.projectDisplayName ?? item.project.key,
  }));
  const titleHoverRef = useHoverTitleRef(workspace?.title ?? null);
  const [hovered, setHovered] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuUp, setMenuUp] = useState(false);
  const [menuView, setMenuView] = useState<"main" | "labels">("main");
  const [labelDraft, setLabelDraft] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [rowHeight, setRowHeight] = useState(metrics.rowHeight);
  const [busy, setBusy] = useState(false);
  const rowRef = useRef<View>(null);
  const renameActiveRef = useRef(false);
  const labelsQuery = useWorkspaceLabelCatalog(
    workspace !== null && menuOpen && menuView === "labels",
  );
  useEffect(() => {
    if (!menuOpen) return;
    setOpenMenuKey(reference.key);
    return () => setOpenMenuKey(null);
  }, [menuOpen, reference.key, setOpenMenuKey]);
  useEffect(() => {
    if (!menuOpen) return;
    return subscribeEscapeKey(() => {
      setMenuOpen(false);
      setMenuView("main");
      setLabelDraft("");
    });
  }, [menuOpen]);
  if (!workspace) return null;
  const { theme } = view;
  const active = view.active.workspace?.key === reference.key;
  const selecting = selection.state.active;
  const selected = selecting && selection.state.selected.has(reference.key);
  // The tracker records the run start as soon as it observes the running snapshot; fall back to
  // the host's running bucket entry time for the first frames after mount (only trust it when the
  // host status itself is running; client-side activity can show running before the host bucket
  // updates and would carry the previous turn's timestamp).
  const fallbackStartedAt =
    workspace.status === "running"
      ? timestamp(workspace.statusEnteredAt) || Date.now()
      : Date.now();
  // `attention` from the host and a local mark-unread both mean "needs review"; the tracked
  // completion badge carries the run duration when one was observed.
  const indicatorUnread =
    workspace.indicator === "attention" ||
    (locallyUnread &&
      workspace.indicator !== "failed" &&
      workspace.indicator !== "needs_input");
  const runBadge: WorkspaceActivityBadge | null =
    activity ??
    (workspace.indicator === "running"
      ? { kind: "running", startedAt: fallbackStartedAt }
      : indicatorUnread
        ? { kind: "unread" }
        : null);
  const showUnreadDot = activity?.kind === "completed" || indicatorUnread;
  const relativeTime = formatCompactTimeAgo(workspace.statusEnteredAt);
  const showActions = !selecting && !renaming && (hovered || menuOpen || metrics.compact);
  // A workspace with no project is listed under the "聊天" group, so label it the same way.
  const projectLabel = showProject ? workspace.projectName ?? "聊天" : null;

  const closeMenu = () => {
    setMenuOpen(false);
    setMenuView("main");
    setLabelDraft("");
  };
  const toggleMenu = () => {
    if (menuOpen) {
      closeMenu();
      return;
    }
    const spaceBelow = viewportSpaceBelow(rowRef.current);
    const estimatedMenuHeight = metrics.compact ? 420 : ESTIMATED_MENU_HEIGHT;
    setMenuUp(spaceBelow !== null && spaceBelow < estimatedMenuHeight + 8);
    setMenuView("main");
    setLabelDraft("");
    setMenuOpen(true);
  };
  const archive = () => {
    if (busy) return;
    closeMenu();
    setBusy(true);
    void archiveFlow
      .archive([{ reference, name: workspace.title }])
      .catch(() => {})
      .finally(() => setBusy(false));
  };
  const togglePin = () => {
    closeMenu();
    const pinning = workspace.pinnedAt === null;
    void paseo.workspaces
      .ref(reference)
      .setPinned(pinning)
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : pinning ? "置顶失败" : "取消置顶失败");
      });
  };
  const copy = (text: string, message: string) => {
    closeMenu();
    void copyText(text)
      .then(() => toast.show(message))
      .catch(() => toast.error("复制失败"));
  };
  const startRename = () => {
    closeMenu();
    setTitleDraft(workspace.title);
    renameActiveRef.current = true;
    setRenaming(true);
  };
  const cancelRename = () => {
    renameActiveRef.current = false;
    setRenaming(false);
  };
  const commitRename = () => {
    if (!renameActiveRef.current) return;
    renameActiveRef.current = false;
    setRenaming(false);
    const next = titleDraft.trim();
    if (next === workspace.title) return;
    void paseo.workspaces
      .ref(reference)
      .setTitle(next.length > 0 ? next : null)
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "重命名工作区失败");
      });
  };
  const markRead = () => {
    closeMenu();
    activityActions.clearUnread(reference.key);
    void paseo.workspaces
      .ref(reference)
      .clearAttention()
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "标记为已读失败");
      });
  };
  const markUnread = () => {
    closeMenu();
    void paseo.workspaces
      .ref(reference)
      .markUnread()
      .then(() => {
        activityActions.markUnread(reference.key);
      })
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "标记为未读失败");
      });
  };
  const openInFileManager = () => {
    closeMenu();
    void revealInFileManager({ path: workspace.directory })
      .then((result) => {
        if (!result.ok) toast.error(result.error ?? "无法打开文件管理器");
      })
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "无法打开文件管理器");
      });
  };
  const updateLabel = (name: string, assigned: boolean) => {
    void paseo.workspaces
      .ref(reference)
      .setLabel(name, { assigned })
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "更新标签失败");
      });
  };
  const createLabel = () => {
    const name = labelDraft.trim();
    if (!name) return;
    setLabelDraft("");
    void paseo.workspaces
      .ref(reference)
      .setLabel(name, { assigned: true })
      .then(() => labelsQuery.refetch())
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "创建标签失败");
      });
  };
  const branch = workspace.branch;
  const isUnread = workspace.indicator === "attention" || locallyUnread;
  const canMarkRead = isUnread || workspace.indicator === "failed";
  const canMarkUnread = !isUnread && workspace.indicator === "done";
  const catalog = labelsQuery.data ?? [];
  const labelNames: string[] = [];
  for (const label of catalog) {
    if (!labelNames.includes(label.name)) labelNames.push(label.name);
  }
  for (const label of workspace.labels) {
    if (!labelNames.includes(label)) labelNames.push(label);
  }
  const menuSurface =
    theme.appearance === "dark" ? theme.colors.surface2 : theme.colors.surface0;

  return (
    <View
      ref={rowRef}
      onLayout={(event) => setRowHeight(event.nativeEvent.layout.height)}
      onPointerEnter={(event) => {
        if (isHoverPointer(event)) setHovered(true);
      }}
      onPointerLeave={(event) => {
        if (isHoverPointer(event)) {
          setHovered(false);
          closeMenu();
        }
      }}
      style={{
        position: "relative",
        marginBottom: metrics.itemGap,
        ...(menuOpen ? { zIndex: ROW_MENU_Z_INDEX } : null),
      }}
    >
      <Pressable
        accessibilityRole={selecting ? "checkbox" : "button"}
        accessibilityState={selecting ? { checked: selected } : undefined}
        accessibilityLabel={
          selecting
            ? `${selected ? "取消选择" : "选择"}工作区 ${workspace.title}`
            : `打开工作区 ${workspace.title}`
        }
        onPress={() => {
          if (selecting) {
            selection.toggle(reference, workspace.title);
            return;
          }
          activityActions.clearUnread(reference.key);
          view.navigation.openWorkspace(reference);
        }}
        style={{
          minHeight: metrics.rowHeight,
          paddingVertical: metrics.rowPadding,
          paddingLeft: 8,
          paddingRight: 12,
          borderRadius: 8,
          justifyContent: "center",
          backgroundColor: active || selected ? selectedRowBackground(theme) : undefined,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, width: "100%" }}>
          <View
            style={{
              flexShrink: 0,
              width: 16,
              height: metrics.titleLine,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {selecting ? (
              <SelectionCheckbox checked={selected} theme={theme} />
            ) : (
              <StatusIndicator
                indicator={workspace.indicator}
                completed={showUnreadDot}
                theme={theme}
              />
            )}
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "flex-start",
                justifyContent: "space-between",
                gap: 8,
                paddingRight: showActions
                  ? metrics.compact
                    ? COMPACT_TITLE_ACTION_RESERVE
                    : TITLE_ACTION_RESERVE
                  : 0,
              }}
            >
              {renaming ? (
                <TextInput
                  value={titleDraft}
                  onChangeText={setTitleDraft}
                  autoFocus
                  selectTextOnFocus
                  onSubmitEditing={commitRename}
                  onBlur={commitRename}
                  onKeyPress={(event) => {
                    if (event.nativeEvent.key === "Escape") cancelRename();
                  }}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    color: theme.colors.foreground,
                    fontSize: metrics.titleFontSize,
                    fontWeight: "400",
                    lineHeight: metrics.titleLine,
                    padding: 0,
                    margin: 0,
                  }}
                />
              ) : (
                <Text
                  ref={titleHoverRef}
                  numberOfLines={1}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    color: theme.colors.foreground,
                    fontSize: metrics.titleFontSize,
                    fontWeight: "400",
                    lineHeight: metrics.titleLine,
                    opacity: active || selected ? 1 : 0.76,
                  }}
                >
                  {workspace.title}
                </Text>
              )}
              {!renaming && !selecting ? (
                runBadge ? (
                  <WorkspaceRunBadge badge={runBadge} theme={theme} metrics={metrics} />
                ) : relativeTime ? (
                  <Text
                    numberOfLines={1}
                    style={{
                      height: metrics.titleLine,
                      lineHeight: metrics.titleLine,
                      color: theme.colors.foregroundMuted,
                      opacity: 0.75,
                      fontSize: metrics.sm,
                      fontWeight: "400",
                      flexShrink: 0,
                    }}
                  >
                    {relativeTime}
                  </Text>
                ) : null
              ) : null}
            </View>
            {projectLabel ? (
              <Text
                numberOfLines={1}
                style={{
                  color: theme.colors.foregroundMuted,
                  fontSize: metrics.sm,
                  lineHeight: metrics.metaLine,
                  fontWeight: "400",
                  opacity: 0.8,
                }}
              >
                {projectLabel}
              </Text>
            ) : null}
            <LabelChips labels={workspace.labels} theme={theme} metrics={metrics} />
          </View>
        </View>
      </Pressable>
      {showActions ? (
        <View
          style={{
            position: "absolute",
            right: 6,
            top: Math.max(0, metrics.rowPadding - 1),
            height: metrics.titleLine + 2,
            flexDirection: "row",
            alignItems: "center",
            gap: 2,
          }}
        >
          <RowActionButton
            theme={theme}
            name="Archive"
            label="归档工作区"
            compact={metrics.compact}
            onPress={archive}
          />
          <RowActionButton
            theme={theme}
            name="EllipsisVertical"
            label="更多操作"
            compact={metrics.compact}
            onPress={toggleMenu}
          />
        </View>
      ) : null}
      {menuOpen ? (
        <View
          style={{
            position: "absolute",
            right: 6,
            ...(menuUp ? { bottom: rowHeight - 2 } : { top: metrics.rowHeight - 2 }),
            zIndex: 30,
            width: metrics.compact ? 232 : 208,
            padding: metrics.compact ? 6 : 4,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: menuSurface,
            shadowColor: "#000000",
            shadowOpacity: 0.14,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: 4 },
            elevation: 8,
          }}
        >
          {menuView === "labels" ? (
            <>
              <MenuRow
                theme={theme}
                icon="ChevronLeft"
                label="标签"
                onPress={() => setMenuView("main")}
              />
              {labelsQuery.isPending ? (
                <Text
                  style={{
                    paddingHorizontal: metrics.compact ? 10 : 8,
                    paddingVertical: metrics.compact ? 10 : 6,
                    color: theme.colors.foregroundMuted,
                    fontSize: metrics.compact ? 13 : 11,
                  }}
                >
                  加载中…
                </Text>
              ) : null}
              {!labelsQuery.isPending && labelNames.length === 0 ? (
                <Text
                  style={{
                    paddingHorizontal: metrics.compact ? 10 : 8,
                    paddingVertical: metrics.compact ? 10 : 6,
                    color: theme.colors.foregroundMuted,
                    fontSize: metrics.compact ? 13 : 11,
                  }}
                >
                  暂无标签
                </Text>
              ) : null}
              {labelNames.map((name) => {
                const assigned = workspace.labels.includes(name);
                return (
                  <LabelMenuRow
                    key={name}
                    theme={theme}
                    name={name}
                    assigned={assigned}
                    onPress={() => updateLabel(name, !assigned)}
                  />
                );
              })}
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  marginTop: 2,
                  paddingTop: 6,
                  paddingHorizontal: 4,
                  borderTopWidth: 1,
                  borderTopColor: theme.colors.border,
                }}
              >
                <TextInput
                  value={labelDraft}
                  onChangeText={setLabelDraft}
                  placeholder="新标签名称"
                  placeholderTextColor={theme.colors.foregroundMuted}
                  onSubmitEditing={createLabel}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    paddingVertical: metrics.compact ? 8 : 4,
                    paddingHorizontal: metrics.compact ? 10 : 6,
                    borderRadius: metrics.compact ? 8 : 6,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    backgroundColor: menuSurface,
                    color: theme.colors.foreground,
                    fontSize: metrics.compact ? 16 : 12,
                  }}
                />
                <MenuPlusButton
                  theme={theme}
                  disabled={labelDraft.trim().length === 0}
                  onPress={createLabel}
                />
              </View>
            </>
          ) : (
            <>
              <MenuRow
                theme={theme}
                icon="Copy"
                label="复制路径"
                onPress={() => copy(workspace.directory, "已复制路径")}
              />
              {branch ? (
                <MenuRow
                  theme={theme}
                  icon="GitBranch"
                  label="复制分支名称"
                  onPress={() => copy(branch, "已复制分支名称")}
                />
              ) : null}
              <MenuRow theme={theme} icon="Pencil" label="重命名工作区" onPress={startRename} />
              {canMarkRead ? (
                <MenuRow theme={theme} icon="MailOpen" label="标记为已读" onPress={markRead} />
              ) : null}
              {canMarkUnread ? (
                <MenuRow theme={theme} icon="Mail" label="标记为未读" onPress={markUnread} />
              ) : null}
              <MenuRow
                theme={theme}
                icon={workspace.pinnedAt === null ? "Pin" : "PinOff"}
                label={workspace.pinnedAt === null ? "置顶" : "取消置顶"}
                onPress={togglePin}
              />
              <MenuRow
                theme={theme}
                icon="Tag"
                label="标签"
                trailing={
                  <Icon name="ChevronRight" size={13} color={theme.colors.foregroundMuted} />
                }
                onPress={() => setMenuView("labels")}
              />
              {Platform.OS === "web" ? (
                <MenuRow
                  theme={theme}
                  icon="FolderOpen"
                  label="在文件管理器中打开"
                  onPress={openInFileManager}
                />
              ) : null}
              <MenuRow
                theme={theme}
                icon="SquareCheckBig"
                label="选择"
                onPress={() => {
                  closeMenu();
                  selection.enter(reference, workspace.title);
                }}
              />
              <MenuRow theme={theme} icon="Archive" label="归档" onPress={archive} />
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

const GROUP_PREVIEW_LIMIT = 5;

function GroupRows({
  items,
  view,
  metrics,
}: {
  items: readonly WorkspaceRef[];
  view: PluginSidebarViewProps;
  metrics: SidebarMetrics;
}) {
  const [expanded, setExpanded] = useState(false);
  const overflow = items.length > GROUP_PREVIEW_LIMIT;
  const visible = expanded ? items : items.slice(0, GROUP_PREVIEW_LIMIT);
  const hidden = items.length - GROUP_PREVIEW_LIMIT;
  return (
    <>
      {visible.map((reference) => (
        <WorkspaceRow key={reference.key} reference={reference} view={view} metrics={metrics} />
      ))}
      {overflow ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={expanded ? "收起会话列表" : `加载更多会话，还有 ${hidden} 个`}
          onPress={() => setExpanded((value) => !value)}
          style={{
            paddingVertical: metrics.compact ? 10 : 4,
            paddingLeft: 32,
            borderRadius: 6,
          }}
        >
          <Text style={{ color: view.theme.colors.foregroundMuted, fontSize: metrics.sm }}>
            {expanded ? "收起" : `加载更多（还有 ${hidden} 个）`}
          </Text>
        </Pressable>
      ) : null}
    </>
  );
}

function GroupHeader({
  title,
  theme,
  metrics,
  icon,
  trailing,
}: {
  title: string;
  theme: SidebarTheme;
  metrics: SidebarMetrics;
  icon: React.ReactNode;
  trailing?: (hovered: boolean) => React.ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  const titleHoverRef = useHoverTitleRef(title);
  return (
    <View
      onPointerEnter={(event) => {
        if (isHoverPointer(event)) setHovered(true);
      }}
      onPointerLeave={(event) => {
        if (isHoverPointer(event)) setHovered(false);
      }}
      style={{
        position: "relative",
        minHeight: metrics.groupHeight,
        paddingLeft: 8,
        paddingRight: trailing ? 8 : 12,
        marginBottom: metrics.itemGap,
        borderRadius: 8,
        justifyContent: "center",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minWidth: 0,
          paddingRight: trailing ? (metrics.compact ? 36 : 28) : 0,
        }}
      >
        {icon}
        <Text
          ref={titleHoverRef}
          numberOfLines={1}
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: metrics.groupFontSize,
            lineHeight: metrics.groupLineHeight,
            fontWeight: "500",
            minWidth: 0,
            flexShrink: 1,
          }}
        >
          {title}
        </Text>
      </View>
      {trailing ? (
        <View
          style={{
            position: "absolute",
            right: 8,
            top: 0,
            bottom: 0,
            justifyContent: "center",
          }}
        >
          {trailing(hovered)}
        </View>
      ) : null}
    </View>
  );
}

function GroupBlock({
  title,
  theme,
  metrics,
  icon,
  trailing,
  raised,
  children,
}: {
  title: string;
  theme: SidebarTheme;
  metrics: SidebarMetrics;
  icon: React.ReactNode;
  trailing?: (hovered: boolean) => React.ReactNode;
  raised?: boolean;
  children: React.ReactNode;
}) {
  return (
    <View style={{ paddingBottom: metrics.groupPadding, ...menuLayerRaisedStyle(raised === true) }}>
      <GroupHeader title={title} theme={theme} metrics={metrics} icon={icon} trailing={trailing} />
      {children}
    </View>
  );
}

function GroupNewWorkspaceButton({
  theme,
  metrics,
  visible,
  label,
  create,
}: {
  theme: SidebarTheme;
  metrics: SidebarMetrics;
  visible: boolean;
  label: string;
  create: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const interactive = visible || busy;
  const start = () => {
    if (busy) return;
    setBusy(true);
    void create()
      .catch(() => {})
      .finally(() => setBusy(false));
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={start}
      disabled={busy}
      pointerEvents={interactive ? "auto" : "none"}
      hitSlop={metrics.compact ? 8 : 4}
      style={{
        padding: metrics.compact ? 8 : 4,
        borderRadius: metrics.compact ? 8 : 6,
        opacity: interactive ? (busy ? 0.5 : 1) : 0,
      }}
    >
      {busy ? (
        <ActivityIndicator
          size="small"
          color={theme.colors.foregroundMuted}
          style={{ transform: [{ scale: 0.6 }] }}
        />
      ) : (
        <Icon
          name="Plus"
          size={metrics.compact ? 18 : metrics.groupFontSize + 2}
          color={theme.colors.foregroundMuted}
        />
      )}
    </Pressable>
  );
}

function ProjectNewWorkspaceButton({
  project,
  view,
  metrics,
  visible,
}: {
  project: ProjectRef;
  view: PluginSidebarViewProps;
  metrics: SidebarMetrics;
  visible: boolean;
}) {
  const paseo = usePaseo();
  const projectSnapshot = useProject(project);
  const projectName = projectSnapshot?.displayName ?? project.id;
  return (
    <GroupNewWorkspaceButton
      theme={view.theme}
      metrics={metrics}
      visible={visible}
      label="新建工作区"
      create={async () => {
        // Open Paseo's New workspace screen with this project already selected. The plugin API
        // navigates through the host router, so it behaves the same on desktop and phones.
        if (projectSnapshot) {
          try {
            paseo.projects.ref(project).open();
            return;
          } catch {
            // Project unavailable in host state: fall through to the web helpers below.
          }
        }
        if (
          projectSnapshot &&
          (await navigateToNewWorkspace({
            serverId: project.hostId,
            projectId: projectSnapshot.ref.id,
            sourceDirectory: projectSnapshot.rootPath,
            displayName: projectSnapshot.displayName,
          }))
        ) {
          return;
        }
        if (await openNewWorkspaceScreen()) {
          await selectNewWorkspaceProject({ kind: "project", name: projectName });
          return;
        }
        if (await openNewWorkspaceRoute()) return;
        const handle = await paseo.projects.ref(project).createWorkspace();
        view.navigation.openWorkspace(makeWorkspaceRef(project.hostId, handle.id));
      }}
    />
  );
}

function ChatNewWorkspaceButton({
  hostId,
  view,
  metrics,
  visible,
}: {
  hostId: string;
  view: PluginSidebarViewProps;
  metrics: SidebarMetrics;
  visible: boolean;
}) {
  const paseo = usePaseo();
  return (
    <GroupNewWorkspaceButton
      theme={view.theme}
      metrics={metrics}
      visible={visible}
      label="新建聊天工作区"
      create={async () => {
        // Match Paseo's own "聊天" + button: open the New workspace screen with no project.
        // Desktop/web only: the DOM helpers below need a browser document.
        if (await navigateToNewWorkspace({ serverId: hostId, noProject: true })) return;
        if (await openNewWorkspaceScreen()) {
          await selectNewWorkspaceProject({ kind: "noProject" });
          return;
        }
        try {
          // A managed directory workspace belongs to no project, so it lists under 聊天.
          const handle = await paseo.workspaces.create({ source: { kind: "managed_directory" } });
          view.navigation.openWorkspace(makeWorkspaceRef(hostId, handle.id));
        } catch {
          // Hosts without projectless workspaces: leave the user on the New workspace screen.
          await openNewWorkspaceScreen();
        }
      }}
    />
  );
}

function ChatGroup({
  view,
  metrics,
  preferences,
  hidden,
}: {
  view: PluginSidebarViewProps;
  metrics: SidebarMetrics;
  preferences: UiPreferences;
  hidden: ReadonlySet<string>;
}) {
  const workspaces = useWorkspaces({
    where: (item) =>
      item.pinnedAt === null &&
      item.project === null &&
      matchesPreferences(item, preferences, hidden),
    orderBy: compareWorkspaces(preferences.sort),
  });
  const { openKey } = useRowMenuLayer();
  if (workspaces.length === 0) return null;
  const hostId = workspaces[0].hostId;
  const raised = openKey !== null && workspaces.some((reference) => reference.key === openKey);
  return (
    <GroupBlock
      title="聊天"
      raised={raised}
      theme={view.theme}
      metrics={metrics}
      icon={<Icon name="Folder" size={16} color={view.theme.colors.foregroundMuted} />}
      trailing={
        // Phones cannot preselect "No project" through Paseo's link router, so the button is
        // desktop/web only.
        Platform.OS === "web"
          ? (hovered) => (
              <ChatNewWorkspaceButton
                hostId={hostId}
                view={view}
                metrics={metrics}
                visible={hovered || metrics.compact}
              />
            )
          : undefined
      }
    >
      <GroupRows items={workspaces} view={view} metrics={metrics} />
    </GroupBlock>
  );
}

function ProjectGroups({
  view,
  metrics,
  preferences,
  hidden,
}: {
  view: PluginSidebarViewProps;
  metrics: SidebarMetrics;
  preferences: UiPreferences;
  hidden: ReadonlySet<string>;
}) {
  const projectRefs = useProjects({ orderBy: "displayName" });
  const projectByKey = new Map(projectRefs.map((reference) => [reference.key, reference]));
  // Groups appear in the order of their best-ranked workspace, so the selected sort
  // (recent prompt, status, ...) also decides which project comes first.
  const groups = useWorkspaces({
    where: (item) =>
      item.pinnedAt === null &&
      item.project !== null &&
      matchesPreferences(item, preferences, hidden),
    orderBy: compareWorkspaces(preferences.sort),
    groupBy: (item) =>
      item.project
        ? {
            key: item.project.key,
            title: item.projectDisplayName ?? item.project.key,
          }
        : { key: "__no_project__", title: "聊天" },
  });
  if (groups.length === 0) return null;
  const { openKey } = useRowMenuLayer();
  return (
    <>
      {groups.map((group) => {
        const project = projectByKey.get(group.key);
        const title = group.title ?? project?.key ?? group.key;
        const raised =
          openKey !== null && group.items.some((reference) => reference.key === openKey);
        return (
          <GroupBlock
            key={group.key}
            title={title}
            raised={raised}
            theme={view.theme}
            metrics={metrics}
            icon={
              project ? (
                <ProjectIcon project={project} size={16} displayName={title} />
              ) : (
                <Icon name="Folder" size={16} color={view.theme.colors.foregroundMuted} />
              )
            }
            trailing={
              project
                ? (hovered) => (
                    <ProjectNewWorkspaceButton
                      project={project}
                      view={view}
                      metrics={metrics}
                      visible={hovered || metrics.compact}
                    />
                  )
                : undefined
            }
          >
            <GroupRows items={group.items} view={view} metrics={metrics} />
          </GroupBlock>
        );
      })}
    </>
  );
}

function PinnedSection({
  view,
  metrics,
  preferences,
  hidden,
}: {
  view: PluginSidebarViewProps;
  metrics: SidebarMetrics;
  preferences: UiPreferences;
  hidden: ReadonlySet<string>;
}) {
  const pinned = useWorkspaces({
    where: (item) =>
      item.pinnedAt !== null && matchesPreferences(item, preferences, hidden),
    orderBy: (a, b) => timestamp(b.pinnedAt) - timestamp(a.pinnedAt),
  });
  if (pinned.length === 0) return null;
  const { openKey } = useRowMenuLayer();
  const raised = openKey !== null && pinned.some((reference) => reference.key === openKey);
  return (
    <GroupBlock
      title="置顶"
      raised={raised}
      theme={view.theme}
      metrics={metrics}
      icon={<Icon name="Pin" size={16} color={view.theme.colors.foregroundMuted} />}
    >
      {pinned.map((reference) => (
        <WorkspaceRow
          key={reference.key}
          reference={reference}
          view={view}
          metrics={metrics}
          showProject
        />
      ))}
    </GroupBlock>
  );
}


function StatusSections({
  view,
  metrics,
  preferences,
  hidden,
}: {
  view: PluginSidebarViewProps;
  metrics: SidebarMetrics;
  preferences: UiPreferences;
  hidden: ReadonlySet<string>;
}) {
  const groups = useWorkspaces({
    where: (item) => matchesPreferences(item, preferences, hidden),
    orderBy: compareWorkspaces("status"),
    groupBy: (item) => item.indicator,
  });
  if (groups.length === 0) return null;
  const { openKey } = useRowMenuLayer();
  return (
    <>
      {groups.map((group) => (
        <GroupBlock
          key={group.key}
          title={STATUS_BUCKET_LABELS[group.key] ?? group.key}
          raised={openKey !== null && group.items.some((reference) => reference.key === openKey)}
          theme={view.theme}
          metrics={metrics}
          icon={
            <Icon name="Circle" size={16} color={view.theme.colors.foregroundMuted} />
          }
        >
          <GroupRows items={group.items} view={view} metrics={metrics} />
        </GroupBlock>
      ))}
    </>
  );
}

function FlatSection({
  view,
  metrics,
  preferences,
  hidden,
}: {
  view: PluginSidebarViewProps;
  metrics: SidebarMetrics;
  preferences: UiPreferences;
  hidden: ReadonlySet<string>;
}) {
  const workspaces = useWorkspaces({
    where: (item) => matchesPreferences(item, preferences, hidden),
    orderBy: compareWorkspaces(preferences.sort),
  });
  if (workspaces.length === 0) return null;
  const { openKey } = useRowMenuLayer();
  const raised = openKey !== null && workspaces.some((reference) => reference.key === openKey);
  return (
    <View style={menuLayerRaisedStyle(raised)}>
      {workspaces.map((reference) => (
        <WorkspaceRow key={reference.key} reference={reference} view={view} metrics={metrics} />
      ))}
    </View>
  );
}

function SelectionBar({
  view,
  metrics,
}: {
  view: PluginSidebarViewProps;
  metrics: SidebarMetrics;
}) {
  const { theme } = view;
  const selection = useWorkspaceSelection();
  const archiveFlow = useArchiveFlow();
  const [archiving, setArchiving] = useState(false);
  const count = selection.state.selected.size;
  const archiveSelected = () => {
    if (archiving || count === 0) return;
    const targets: ArchiveTarget[] = [...selection.state.selected.values()].map((entry) => ({
      reference: entry.reference,
      name: entry.name,
    }));
    setArchiving(true);
    void archiveFlow
      .archive(targets)
      .then((archived) => {
        if (archived > 0) selection.exit();
      })
      .catch(() => {})
      .finally(() => setArchiving(false));
  };
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: metrics.compact ? 10 : 8,
        marginBottom: metrics.compact ? COMPACT_BOTTOM_OVERHANG : 0,
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
      }}
    >
      <Text
        numberOfLines={1}
        style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: metrics.sm }}
      >
        已选择 {count} 个
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="归档所选工作区"
        disabled={archiving || count === 0}
        onPress={archiveSelected}
        style={{
          paddingHorizontal: 10,
          paddingVertical: metrics.compact ? 8 : 4,
          borderRadius: 6,
          backgroundColor: theme.colors.accent,
          opacity: archiving || count === 0 ? 0.5 : 1,
        }}
      >
        <Text style={{ color: theme.colors.accentForeground, fontSize: metrics.sm, fontWeight: "500" }}>
          {archiving ? "归档中…" : "归档"}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="退出选择模式"
        disabled={archiving}
        onPress={selection.exit}
        style={{
          paddingHorizontal: 10,
          paddingVertical: metrics.compact ? 8 : 4,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: theme.colors.border,
          opacity: archiving ? 0.5 : 1,
        }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: metrics.sm }}>取消</Text>
      </Pressable>
    </View>
  );
}

function WorkspaceTreeContent({ view }: { view: PluginSidebarViewProps }) {
  const settings = useSettings(uiPreferences);
  const preferences = settings.status === "ready" ? settings.values : defaultUiPreferences;
  const compact = view.layout.compact;
  const metrics = sidebarMetrics(view.theme, compact);
  const selection = useWorkspaceSelection();
  const hidden = useArchivedConversationKeys();
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  useEffect(() => {
    if (!selection.state.active) return;
    return subscribeEscapeKey(() => selection.exit());
  }, [selection.state.active, selection.exit]);
  return (
    <RowMenuLayerContext.Provider
      value={{ openKey: openMenuKey, setOpenKey: setOpenMenuKey, compact }}
    >
      <View style={{ flex: 1 }}>
        <ScrollView
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            flexGrow: 1,
            paddingHorizontal: 8,
            paddingBottom: compact
              ? selection.state.active
                ? 16
                : COMPACT_LIST_BOTTOM_PADDING
              : 16,
          }}
        >
          {preferences.grouping === "project" ? (
            <>
              <PinnedSection
                view={view}
                metrics={metrics}
                preferences={preferences}
                hidden={hidden}
              />
              <ChatGroup
                view={view}
                metrics={metrics}
                preferences={preferences}
                hidden={hidden}
              />
              <ProjectGroups
                view={view}
                metrics={metrics}
                preferences={preferences}
                hidden={hidden}
              />
            </>
          ) : null}
          {preferences.grouping === "status" ? (
            <StatusSections
              view={view}
              metrics={metrics}
              preferences={preferences}
              hidden={hidden}
            />
          ) : null}
          {preferences.grouping === "none" ? (
            <FlatSection view={view} metrics={metrics} preferences={preferences} hidden={hidden} />
          ) : null}
        </ScrollView>
        {selection.state.active ? <SelectionBar view={view} metrics={metrics} /> : null}
      </View>
    </RowMenuLayerContext.Provider>
  );
}

export function WorkspaceTree({ view }: { view: PluginSidebarViewProps }) {
  return (
    <ArchiveFlowProvider theme={view.theme}>
      <WorkspaceSelectionProvider>
        <WorkspaceTreeContent view={view} />
      </WorkspaceSelectionProvider>
    </ArchiveFlowProvider>
  );
}
