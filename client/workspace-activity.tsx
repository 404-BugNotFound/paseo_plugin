import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { WorkspaceIndicator } from "@getpaseo/plugin";
import { useWorkspace, useWorkspaces, type WorkspaceRef } from "@getpaseo/plugin/client";

/**
 * A workspace that is running a turn, or that finished one and has not been viewed since.
 * `startedAt` comes from the workspace's `statusEnteredAt` (the host keeps it as the time the
 * workspace entered its current status bucket), with the current time as a fallback.
 */
export type WorkspaceActivityBadge =
  | {
      readonly kind: "running";
      readonly startedAt: number;
      /** Identifies the run source so a new turn resets the timer. */
      readonly source?: string | null;
    }
  | {
      readonly kind: "completed";
      readonly startedAt: number;
      readonly endedAt: number;
      readonly durationMs: number;
    }
  /** Marked unread (or attention without a tracked run duration): check icon plus "未读". */
  | { readonly kind: "unread" };

interface WorkspaceActivityActions {
  observe(
    key: string,
    indicator: WorkspaceIndicator,
    status: WorkspaceIndicator,
    statusEnteredAt: string | null,
  ): void;
  markUnread(key: string): void;
  clearUnread(key: string): void;
}

const WorkspaceActivityActionsContext = createContext<WorkspaceActivityActions | null>(null);
const WorkspaceActivityBadgesContext = createContext<ReadonlyMap<
  string,
  WorkspaceActivityBadge
> | null>(null);
const WorkspaceActivityUnreadContext = createContext<ReadonlySet<string> | null>(null);

function parseEnteredAt(value: string | null): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function updateBadges(
  previous: ReadonlyMap<string, WorkspaceActivityBadge>,
  key: string,
  indicator: WorkspaceIndicator,
  status: WorkspaceIndicator,
  statusEnteredAt: string | null,
): ReadonlyMap<string, WorkspaceActivityBadge> {
  const current = previous.get(key);
  const enteredAt = parseEnteredAt(statusEnteredAt) ?? Date.now();
  // `indicator` is the effective status: it can be `running` from client-side agent activity
  // while the host's own status bucket is still `done` (with a stale `statusEnteredAt`). Only the
  // host running bucket's entry time is trustworthy for the elapsed timer.
  const runSource = `${status}:${statusEnteredAt ?? ""}`;

  if (indicator === "running") {
    const hostRunning = status === "running";
    const startedAt = hostRunning ? (parseEnteredAt(statusEnteredAt) ?? Date.now()) : Date.now();
    if (current?.kind === "running" && current.source === runSource) return previous;
    // A different run source means a new turn started (the previous non-running snapshot may
    // have been coalesced away), so reset the timer instead of accumulating across turns.
    const next = new Map(previous);
    next.set(key, { kind: "running", startedAt, source: runSource });
    return next;
  }

  if (current?.kind === "running") {
    const next = new Map(previous);
    // Only an attention state means the turn ended without every agent's result having been
    // viewed (Paseo keeps `attention` while any agent in the workspace still needs review, and
    // only clears each agent's flag when that agent's conversation is actually opened). `done`
    // means the run finished while the user was already looking at it, and failed / needs_input /
    // waiting are not successful completions.
    if (indicator === "attention") {
      const hostAttention = status === "attention";
      const endedAt = hostAttention
        ? Math.max(current.startedAt, enteredAt)
        : Math.max(current.startedAt, Date.now());
      next.set(key, {
        kind: "completed",
        startedAt: current.startedAt,
        endedAt,
        durationMs: endedAt - current.startedAt,
      });
    } else {
      next.delete(key);
    }
    return next;
  }

  if (current?.kind === "completed") {
    if (indicator === "attention") {
      const parsed = status === "attention" ? parseEnteredAt(statusEnteredAt) : null;
      if (parsed !== null && parsed !== current.endedAt) {
        const endedAt = Math.max(current.startedAt, parsed);
        const next = new Map(previous);
        next.set(key, {
          ...current,
          endedAt,
          durationMs: endedAt - current.startedAt,
        });
        return next;
      }
      return previous;
    }
    // Every remaining attention flag in the workspace was cleared (all finished agents viewed or
    // marked read), or the status changed to a non-completed state.
    const next = new Map(previous);
    next.delete(key);
    return next;
  }

  return previous;
}

function WorkspaceActivityObserver({ reference }: { reference: WorkspaceRef }) {
  const actions = useContext(WorkspaceActivityActionsContext);
  const activity = useWorkspace(reference, (item) => ({
    indicator: item.indicator,
    status: item.status,
    statusEnteredAt: item.statusEnteredAt,
  }));
  const indicator = activity?.indicator ?? null;
  const status = activity?.status ?? null;
  const statusEnteredAt = activity?.statusEnteredAt ?? null;

  useEffect(() => {
    if (!actions || indicator === null || status === null) return;
    actions.observe(reference.key, indicator, status, statusEnteredAt);
  }, [actions, reference.key, indicator, status, statusEnteredAt]);

  return null;
}

/**
 * Tracks running/completed state for every workspace on the host and keeps it while the
 * sidebar view stays mounted (for example while the user is searching). Must wrap the sidebar
 * view content, not just the workspace tree, so switching to search results does not drop it.
 */
export function WorkspaceActivityProvider({
  activeWorkspaceKey,
  activeAgentKey,
  children,
}: {
  activeWorkspaceKey: string | null;
  activeAgentKey: string | null;
  children: ReactNode;
}) {
  const references = useWorkspaces();
  const [badges, setBadges] = useState<ReadonlyMap<string, WorkspaceActivityBadge>>(
    () => new Map(),
  );
  const [unreadKeys, setUnreadKeys] = useState<ReadonlySet<string>>(() => new Set());

  const markUnread = useCallback((key: string) => {
    setUnreadKeys((previous) => {
      if (previous.has(key)) return previous;
      const next = new Set(previous);
      next.add(key);
      return next;
    });
  }, []);

  const clearUnread = useCallback((key: string) => {
    setUnreadKeys((previous) => {
      if (!previous.has(key)) return previous;
      const next = new Set(previous);
      next.delete(key);
      return next;
    });
  }, []);

  const actions = useMemo<WorkspaceActivityActions>(
    () => ({
      observe(key, indicator, status, statusEnteredAt) {
        if (indicator === "running" || indicator === "failed" || indicator === "needs_input") {
          clearUnread(key);
        }
        setBadges((previous) => updateBadges(previous, key, indicator, status, statusEnteredAt));
      },
      markUnread,
      clearUnread,
    }),
    [clearUnread, markUnread],
  );

  // Entering a workspace (or its focused agent changing) clears a local unread mark for it. This
  // keeps a mark made on the already-open workspace visible until the user actually returns to
  // that workspace/agent, matching Paseo's unfocus-before-mark-unread behavior.
  const previousActiveRef = useRef({
    workspace: activeWorkspaceKey,
    agent: activeAgentKey,
  });
  useEffect(() => {
    const previous = previousActiveRef.current;
    previousActiveRef.current = { workspace: activeWorkspaceKey, agent: activeAgentKey };
    if (!activeWorkspaceKey) return;
    const entered =
      previous.workspace !== activeWorkspaceKey || previous.agent !== activeAgentKey;
    if (entered) clearUnread(activeWorkspaceKey);
  }, [activeWorkspaceKey, activeAgentKey, clearUnread]);

  const referenceSignature = references.map((reference) => reference.key).join("\u0000");
  useEffect(() => {
    const present = new Set(
      referenceSignature.length > 0 ? referenceSignature.split("\u0000") : [],
    );
    setBadges((previous) => {
      let removed = false;
      for (const key of previous.keys()) {
        if (!present.has(key)) {
          removed = true;
          break;
        }
      }
      if (!removed) return previous;
      const next = new Map<string, WorkspaceActivityBadge>();
      for (const [key, badge] of previous) {
        if (present.has(key)) next.set(key, badge);
      }
      return next;
    });
    setUnreadKeys((previous) => {
      let removed = false;
      for (const key of previous) {
        if (!present.has(key)) {
          removed = true;
          break;
        }
      }
      if (!removed) return previous;
      const next = new Set<string>();
      for (const key of previous) {
        if (present.has(key)) next.add(key);
      }
      return next;
    });
  }, [referenceSignature]);

  return (
    <WorkspaceActivityActionsContext.Provider value={actions}>
      <WorkspaceActivityBadgesContext.Provider value={badges}>
        <WorkspaceActivityUnreadContext.Provider value={unreadKeys}>
          {references.map((reference) => (
            <WorkspaceActivityObserver key={reference.key} reference={reference} />
          ))}
          {children}
        </WorkspaceActivityUnreadContext.Provider>
      </WorkspaceActivityBadgesContext.Provider>
    </WorkspaceActivityActionsContext.Provider>
  );
}

export function useWorkspaceActivity(key: string): WorkspaceActivityBadge | null {
  const badges = useContext(WorkspaceActivityBadgesContext);
  return badges?.get(key) ?? null;
}

export function useWorkspaceActivityUnread(key: string): boolean {
  const unread = useContext(WorkspaceActivityUnreadContext);
  return unread?.has(key) ?? false;
}

export function useWorkspaceActivityActions(): WorkspaceActivityActions {
  const actions = useContext(WorkspaceActivityActionsContext);
  if (!actions) {
    throw new Error("useWorkspaceActivityActions must be used inside WorkspaceActivityProvider");
  }
  return actions;
}
